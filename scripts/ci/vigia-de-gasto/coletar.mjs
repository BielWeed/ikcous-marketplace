// A COLETA do vigia de gasto do Supabase (02/12/2026): o programa que o workflow
// .github/workflows/vigia-de-gasto.yml roda uma vez por dia. Lê a API de gestão do
// Supabase (SÓ LEITURA, SÓ GET), monta o estado dos últimos dias, chama as regras
// (regras.mjs) e a mensagem (mensagem.mjs) e deixa as saídas: resumo do run,
// `vermelho=true|false`, o arquivo de estado (artefato) e o arquivo de aviso (para
// o passo que abre a issue, avisar.mjs). O desenho está em
// DESENHO-VIGIA-DE-GASTO-SUPABASE-02-12.md; o teste é
// tests/ci_vigia_de_gasto_coletar_test.ts (servidor falso local, nenhuma rede real).
//
// O SEGREDO: o token vem SÓ de `process.env.SUPABASE_ACCESS_TOKEN_VIGIA`, nunca de
// arquivo e nunca de outro nome de variável (um fallback para o segredo das lojas
// daria a este vigia o alcance dos bancos). Só vai no cabeçalho `Authorization` de
// um GET para a API do Supabase; nunca entra em URL, log, resumo, estado ou aviso.
// Antes de gravar qualquer saída o programa confere que o valor do token (e o da
// chave da cifra) NÃO está nela, e confere de novo no workflow (varredura antes do
// upload).
//
// O REPOSITÓRIO É PÚBLICO (08/12/2026): log, resumo, issue e artefato são lidos por
// qualquer um. Nenhum número nem ref de loja sai em claro: o log tem frases fixas
// e o veredito; a mensagem (mensagem.mjs) diz só o tipo do alarme; o estado e os
// valores do último aviso saem cifrados (cofre.mjs, segredo VIGIA_CHAVE_ESTADO).
// Nada de corpo de resposta nem de mensagem de erro de rede (pode trazer endereço).
//
// O ÚLTIMO AVISO: o passo anterior do workflow deixa num arquivo a issue aberta do
// vigia (gh issue list). A coleta abre o marcador cifrado dela, compara os valores
// de agora e manda `piorou` no aviso; o job da issue só cola o marcador novo.
//
// NÃO É "TUDO CERTO" QUANDO NÃO LEU: segredo ou chave ausente, lista de projetos que não
// veio, configuração inválida ou erro inesperado viram um resultado VERMELHO de
// "vigia cego" (alarme, com issue) e o programa sai com código 1. Leitura de UMA
// loja que falhou (401/403/429/5xx, rede, corpo ilegível) é uma entrada de `falhas`
// (status null quando não houve resposta ou ela não se leu), que as regras tornam
// vermelho; aí o programa termina com 0, porque a coleta rodou (o job precisa
// ficar "bem-sucedido" para o estado dele ser o ponto de partida do dia seguinte).
//
// OS PEDIDOS: um por endpoint, projeto e dia, com um limitador global por minuto
// (janela deslizante). Só o 429 é repetido. Limites da documentação
// (https://supabase.com/docs/reference/api/start, lida em 08/12/2026): 120 por
// minuto por usuário, escopo e endpoint, 30 nos de logs de analytics; o cabeçalho
// `X-RateLimit-Reset` traz os SEGUNDOS até a janela zerar (`Retry-After` não é
// documentado, mas é lido se vier, e um número grande no reset é lido como epoch).
// A primeira rodada real recebeu 429 mesmo com 100 por minuto, daí 25. A espera
// pausa o limitador INTEIRO (todos os trabalhadores), a repetição volta para a
// fila, e há três tetos: 120 s por espera, 4 tentativas por pedido e 40 min por
// rodada (o job tem 60). Passado o prazo, o que faltou vira falha e o programa
// termina normalmente. Redirecionamento é falha (`redirect: "manual"`), para o
// cabeçalho de autorização nunca ser seguido para outro endereço.
//
// SUPOSIÇÕES NÃO VERIFICADAS (só a prova real T0 do vigia as confirma):
//  - os nomes de coluna dos logs em ClickHouse (`log_attributes[
//    'response.headers.content_length']` e `...cf_cache_status`, `source =
//    'edge_logs'`) e o `source` das funções (`function_edge_logs`);
//  - o limite real de pedidos por minuto do endpoint de logs que usamos (a
//    documentação dá 30 para `logs.all`);
//  - o que a API devolve para um dia que a retenção já apagou (vazio ou erro): a
//    coleta aguenta os dois.
//
// A RETENÇÃO DOS LOGS (documentação do Supabase, lida em 08/12/2026): 7 dias no
// plano Pro (1 no Free). Por isso DIAS_DE_REPOSICAO = 6. O dia mais antigo (ontem
// menos 6) começou há mais de 7 dias na hora da rodada, então pode vir INCOMPLETO.
//
// AS PERMISSÕES DO TOKEN (só leitura): `organization_projects_read`,
// `analytics_logs_read` e `infra_add_ons_read`.
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- as chaves vêm de refs/dias validados (RE_REF, AAAA-MM-DD) e os caminhos de arquivo são fixos do workflow ou injetados pelo teste, nunca entrada externa. */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  avisadoNaIssue,
  chavesDoAlarme,
  ehCofre,
  issueDaLista,
  piorou,
  tiposDoAlarme,
} from "./avisar.mjs";
import {
  NOME_DA_CHAVE,
  abrirEstado,
  abrirMarcador,
  fecharEstado,
  fecharMarcador,
  lerChave,
} from "./cofre.mjs";
import {
  cicloPorDia,
  diasParaColetar,
  lerEstadoAnterior,
  mesclarEstado,
} from "./estado.mjs";
import {
  juntarPaginasDeProjetos,
  lerAdicionais,
  lerJson,
  lerLogsDeFuncoes,
  lerLogsDeSaida,
  lerPaginaDeProjetos,
  sinalDeSaidaSemBytes,
} from "./leitura.mjs";
import { formatarResultado, fraseDaColeta } from "./mensagem.mjs";
import { avaliar, cicloDoMes, somarDias } from "./regras.mjs";

export const BASE_DA_API = "https://api.supabase.com";
export const NOME_DO_SEGREDO = "SUPABASE_ACCESS_TOKEN_VIGIA";
/** Abaixo dos 30 por minuto dos endpoints de logs. */
export const PEDIDOS_POR_MINUTO = 25;
export const CONCORRENCIA = 2;
export const TEMPO_LIMITE_MS = 20_000;
export const TENTATIVAS_NO_429 = 4;
export const ESPERA_SEM_CABECALHO_MS = 60_000;
export const ESPERA_MAXIMA_MS = 120_000;
export const PRAZO_DA_RODADA_MS = 40 * 60_000;
/** Quantos dias antes de ontem a rodada ainda tenta ler (os logs duram 7 dias). */
export const DIAS_DE_REPOSICAO = 6;
const POR_PAGINA = 100;
const MAXIMO_DE_PAGINAS = 100;
const MAXIMO_DO_CORPO = 5_000_000;
const RE_SLUG = /^[a-z]{20}$/;
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;

// ---------- as consultas (ClickHouse; ver SUPOSIÇÕES) ----------

/** Saída de dados de um dia: uma linha por `cf_cache_status` (contrato de leitura.mjs). */
export const SQL_SAIDA = [
  "select",
  "  log_attributes['response.headers.cf_cache_status'] as cf_cache_status,",
  "  sum(toUInt64OrZero(log_attributes['response.headers.content_length'])) as bytes,",
  "  count() as pedidos",
  "from logs",
  "where source = 'edge_logs'",
  "group by cf_cache_status",
  "limit 100",
].join("\n");

/** Chamadas de função de um dia: UMA linha com `chamadas` (contrato de leitura.mjs). */
export const SQL_FUNCOES = [
  "select count() as chamadas",
  "from logs",
  "where source = 'function_edge_logs'",
].join("\n");

// ---------- o token ----------

/**
 * O token do vigia. Só `env.SUPABASE_ACCESS_TOKEN_VIGIA`: sem fallback para outro
 * nome. `null` se faltar, estiver vazio ou tiver espaço/quebra de linha (cabeçalho
 * torto não é um token).
 */
export function lerToken(env) {
  const valor = env?.[NOME_DO_SEGREDO];
  if (typeof valor !== "string") return null;
  const token = valor.trim();
  return token !== "" && !/\s/.test(token) ? token : null;
}

// ---------- o limitador de pedidos por minuto ----------

/**
 * Janela deslizante: nunca mais que `porMinuto` pedidos COMEÇAM em qualquer
 * intervalo de 60 s. `agora` e `dormir` são injetáveis (o teste usa relógio falso).
 * Devolve `esperarVez()`, que resolve quando o pedido pode sair. As chamadas são
 * atendidas em ordem, uma de cada vez, então os trabalhadores concorrentes não
 * furam a janela. `esperarVez.pausar(ms)` (o 429) segura TODOS por esse tempo.
 */
export function criarLimitador({
  porMinuto,
  agora = Date.now,
  dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)),
}) {
  if (!Number.isInteger(porMinuto) || porMinuto < 1) {
    throw new TypeError("`porMinuto` tem de ser um inteiro maior que zero");
  }
  const inicios = [];
  let liberaEm = 0;
  let fila = Promise.resolve();
  function esperarVez() {
    const minha = fila.then(async () => {
      for (;;) {
        const t = agora();
        if (t < liberaEm) {
          await dormir(liberaEm - t);
          continue;
        }
        while (inicios.length > 0 && t - inicios[0] >= 60_000) inicios.shift();
        if (inicios.length < porMinuto) {
          inicios.push(t);
          return;
        }
        await dormir(inicios[0] + 60_000 - t);
      }
    });
    fila = minha.catch(() => undefined);
    return minha;
  }
  esperarVez.pausar = (ms) => {
    liberaEm = Math.max(liberaEm, agora() + ms);
  };
  return esperarVez;
}

// ---------- os pedidos ----------

const deuCerto = (status) =>
  Number.isInteger(status) && status >= 200 && status < 300;

/**
 * Quanto esperar depois de um 429, em ms, ou `null` (não esperar: vira falha) se o
 * cabeçalho pede mais que o teto ou não se lê. `Retry-After` (segundos ou data) vem
 * antes de `X-RateLimit-Reset` (segundos, ou epoch em segundos ou ms); sem nenhum,
 * 60 s.
 */
export function esperaDo429(cabecalhos, agoraMs) {
  const retry = cabecalhos?.get("retry-after") ?? null;
  const reset = cabecalhos?.get("x-ratelimit-reset") ?? null;
  const texto = (retry ?? reset)?.trim();
  if (texto === undefined) return ESPERA_SEM_CABECALHO_MS;
  let ms = Number.NaN;
  // um texto como "1.2.3" passa aqui, vira NaN e cai no `return null` abaixo
  if (/^[\d.]+$/.test(texto)) {
    const n = Number(texto);
    if (retry === null && n >= 1e12) ms = n - agoraMs;
    else if (retry === null && n >= 1e9) ms = n * 1000 - agoraMs;
    else ms = n * 1000;
  } else if (retry !== null && /^[A-Za-z]{3}, /.test(texto)) {
    ms = Date.parse(texto) - agoraMs;
  }
  if (!Number.isFinite(ms)) return null;
  if (ms > ESPERA_MAXIMA_MS) return null;
  return Math.max(1_000, ms);
}

const SEM_RESPOSTA = { status: null, texto: null, cabecalhos: null };

/** Um GET. Nunca lança por causa da rede: sem resposta, tudo `null`. */
async function umPedido(ctx, caminho) {
  try {
    const r = await ctx.fetchFn(`${ctx.base}${caminho}`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${ctx.token}`,
        accept: "application/json",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(ctx.tempoLimiteMs),
    });
    const texto = await r.text();
    return {
      status: r.status,
      texto: texto.length > MAXIMO_DO_CORPO ? null : texto,
      cabecalhos: r.headers,
    };
  } catch {
    return SEM_RESPOSTA;
  }
}

/**
 * O pedido na fila do limitador, repetido só no 429. Passado o prazo da rodada nada
 * mais é pedido (`ctx.estourou`).
 */
async function pedir(ctx, caminho) {
  const agora = ctx.agora ?? Date.now;
  const prazo = ctx.prazo ?? Number.POSITIVE_INFINITY;
  const semTempo = () => agora() >= prazo;
  for (let tentativa = 1; ; tentativa++) {
    if (!semTempo()) await ctx.limitador();
    if (semTempo()) {
      ctx.estourou = true;
      return SEM_RESPOSTA;
    }
    const r = await umPedido(ctx, caminho);
    if (r.status !== 429) return r;
    const espera = esperaDo429(r.cabecalhos, agora());
    if (espera === null) return r;
    if (agora() + espera >= prazo) {
      ctx.estourou = true;
      return r;
    }
    ctx.limitador.pausar?.(espera);
    if (tentativa >= TENTATIVAS_NO_429) return r;
  }
}

/** O caminho de uma consulta de logs de UM dia (janela de exatamente 24 h, UTC). */
export function caminhoDosLogs(ref, dia, sql) {
  const ini = encodeURIComponent(`${dia}T00:00:00Z`);
  const fim = encodeURIComponent(`${somarDias(dia, 1)}T00:00:00Z`);
  return `/v1/projects/${ref}/analytics/endpoints/logs?sql=${encodeURIComponent(sql)}&iso_timestamp_start=${ini}&iso_timestamp_end=${fim}`;
}

/**
 * Lê UMA etapa: GET, status, JSON e leitura do formato. Falha (status HTTP, ou
 * `null` se a resposta não veio ou não se leu) vai para `falhas` e devolve `null`.
 */
async function lerEtapa(ctx, falhas, ref, etapa, caminho, lerCorpo) {
  const r = await pedir(ctx, caminho);
  if (!deuCerto(r.status)) {
    falhas.push({ ref, etapa, status: r.status });
    return null;
  }
  const json =
    r.texto === null ? { erro: "corpo grande demais" } : lerJson(r.texto);
  const lido = json.erro ? json : lerCorpo(json.valor);
  if (lido.erro) {
    falhas.push({ ref, etapa, status: null });
    return null;
  }
  return lido;
}

/** A lista COMPLETA de projetos da org (de 100 em 100), ou `{ erro: "projetos" }`. */
export async function listarProjetos(ctx, slug) {
  const paginas = [];
  let offset = 0;
  for (let i = 0; i < MAXIMO_DE_PAGINAS; i++) {
    const r = await pedir(
      ctx,
      `/v1/organizations/${slug}/projects?limit=${POR_PAGINA}&offset=${offset}`,
    );
    if (!deuCerto(r.status) || r.texto === null) return { erro: "projetos" };
    const json = lerJson(r.texto);
    if (json.erro) return { erro: "projetos" };
    const pagina = lerPaginaDeProjetos(json.valor);
    if (pagina.erro) return { erro: "projetos" };
    paginas.push(pagina);
    offset += pagina.projetos.length;
    if (offset >= pagina.total || pagina.projetos.length === 0) break;
  }
  const juntas = juntarPaginasDeProjetos(paginas);
  return juntas.erro ? { erro: "projetos" } : { projetos: juntas.projetos };
}

/**
 * Lê os `dias` (saída de dados e funções) de todos os projetos e os adicionais
 * (uma vez por projeto). UM pedido por endpoint, projeto e dia (mais as repetições
 * do 429), com `CONCORRENCIA` projetos por vez.
 *
 * @returns `{ lidos: { [dia]: { [ref]: registro } }, adicionais, falhas,
 *   saidas, diasComLog }`. Só há registro de (dia, loja) se a saída E as funções
 *   vieram (zero é gravado como zero). `saidas` são as saídas de `ontem` (para o
 *   sinal de "saída sem bytes"). `diasComLog` são os dias em que alguma loja
 *   teve ao menos uma linha de log.
 */
export async function coletarDados(ctx, { projetos, dias, ontem }) {
  const lidos = {};
  const adicionais = {};
  const falhas = [];
  const saidas = [];
  const diasComLog = new Set();
  const fila = projetos.map((p) => p.ref);
  const trabalhador = async () => {
    for (let ref = fila.shift(); ref; ref = fila.shift()) {
      for (const dia of dias) {
        const saida = await lerEtapa(
          ctx,
          falhas,
          ref,
          "logs",
          caminhoDosLogs(ref, dia, SQL_SAIDA),
          lerLogsDeSaida,
        );
        const funcoes = await lerEtapa(
          ctx,
          falhas,
          ref,
          "funcoes",
          caminhoDosLogs(ref, dia, SQL_FUNCOES),
          lerLogsDeFuncoes,
        );
        if (saida && dia === ontem) saidas.push({ ref, ...saida });
        if (saida?.pedidos > 0 || funcoes?.funcoes > 0) diasComLog.add(dia);
        if (saida && funcoes) {
          lidos[dia] ??= {};
          lidos[dia][ref] = {
            bytesSemCache: saida.bytesSemCache,
            bytesComCache: saida.bytesComCache,
            funcoes: funcoes.funcoes,
          };
        }
      }
      const add = await lerEtapa(
        ctx,
        falhas,
        ref,
        "addons",
        `/v1/projects/${ref}/billing/addons`,
        lerAdicionais,
      );
      if (add) adicionais[ref] = add.adicionais;
    }
  };
  await Promise.all(Array.from({ length: CONCORRENCIA }, trabalhador));
  return { lidos, adicionais, falhas, saidas, diasComLog };
}

// ---------- a rodada ----------

/** Resultado de "vigia cego" para quando a coleta nem chegou a ler. */
function resultadoSemColeta({ hoje, ontem, ciclo, motivo }) {
  return {
    veredito: "vermelho",
    hoje,
    ontem,
    ciclo,
    nLojas: 0,
    limiteUsd: 0,
    extra: null,
    saida: null,
    alarmes: [
      {
        regra: "cego",
        nivel: "vermelho",
        motivos: [{ tipo: "coleta-falhou", motivo }],
      },
    ],
  };
}

/** Um inteiro de 1 a 31 vindo do ambiente, ou `undefined` se não veio; `null` se for inválido. */
function lerDiaDoCiclo(texto) {
  if (texto === undefined || texto === "") return undefined;
  return /^\d{1,2}$/.test(texto) && Number(texto) >= 1 && Number(texto) <= 31
    ? Number(texto)
    : null;
}

/** Um número vindo do ambiente (pode ser negativo, para forçar o vermelho), `undefined` se não veio, `null` se inválido. */
function lerLimite(texto) {
  if (texto === undefined || texto === "") return undefined;
  const n = Number(texto);
  return texto.trim() !== "" && Number.isFinite(n) ? n : null;
}

/** Os valores do último aviso, abertos do marcador cifrado da issue aberta. */
export function valoresDoUltimoAviso(textoDaIssue, chave) {
  let aberta;
  try {
    aberta = issueDaLista(JSON.parse(textoDaIssue));
  } catch {
    return {};
  }
  const cofre = aberta ? avisadoNaIssue(aberta)?.cofre : null;
  return cofre ? abrirMarcador(cofre, chave) : {};
}

/**
 * Junta ao resultado o que o aviso precisa: os tipos (públicos), se piorou contra o
 * último aviso e os valores de agora cifrados. Sem issue aberta (ou sem marcador
 * que se abra) nada foi avisado: qualquer alarme é piora. Sem a chave não há como
 * comparar nem cifrar: o job do aviso decide só pelos tipos.
 */
function fecharRodada(
  { coletou, resultado, estado, motivo },
  { chave, issue },
) {
  const chaves = chavesDoAlarme(resultado);
  const tipos = tiposDoAlarme(resultado);
  const anteriores = valoresDoUltimoAviso(issue, chave);
  const cofre =
    chave && tipos.length > 0 ? fecharMarcador(chaves, chave) : null;
  return {
    coletou,
    resultado,
    mensagem: formatarResultado(resultado),
    estado,
    chaves,
    tipos,
    piorou: chave !== null && piorou(chaves, anteriores),
    cofre: ehCofre(cofre) ? cofre : null,
    motivo,
  };
}

/**
 * Uma rodada inteira. Não imprime nada e não grava nada: devolve o que o
 * `main` grava.
 *
 * @param entrada
 *  - `env`: o ambiente (só `SUPABASE_ACCESS_TOKEN_VIGIA`, `VIGIA_CHAVE_ESTADO`,
 *    `VIGIA_CICLO_DIA` e `VIGIA_LIMITE_USD_POR_LOJA` são lidos aqui);
 *  - `hoje`: "AAAA-MM-DD" (UTC); `slug`: o slug da org (ou `null`);
 *  - `historico`: `{ situacao: "primeira" | "baixado" | "erro", texto? }`, o
 *    arquivo de estado da rodada anterior;
 *  - `issue`: o texto da saída de `gh issue list` com a issue aberta (ou `null`);
 *  - `base`, `fetchFn`, `agora`, `limitador`, `tempoLimiteMs`, `prazoMs`: a rede e o
 *    relógio (injetáveis).
 * @returns `{ coletou, resultado, mensagem, estado, chaves, tipos, piorou, cofre,
 *   motivo }`; `estado` é o arquivo novo, EM CLARO (`null` se nada foi lido), e
 *   `chaves` são os valores EM CLARO: nenhum dos dois pode ser gravado assim.
 */
export async function rodar({
  env,
  hoje,
  slug,
  historico,
  issue = null,
  base = BASE_DA_API,
  fetchFn = fetch,
  agora = Date.now,
  limitador = criarLimitador({ porMinuto: PEDIDOS_POR_MINUTO, agora }),
  tempoLimiteMs = TEMPO_LIMITE_MS,
  prazoMs = PRAZO_DA_RODADA_MS,
}) {
  const ontem = somarDias(hoje, -1);
  const chave = lerChave(env);
  const fechar = (parte) => fecharRodada(parte, { chave, issue });
  const cego = (motivo, ciclo = cicloDoMes(ontem)) =>
    fechar({
      coletou: false,
      resultado: resultadoSemColeta({ hoje, ontem, ciclo, motivo }),
      estado: null,
      motivo,
    });

  // --- a configuração e o segredo: sem eles não há o que ler ---
  const diaDoCiclo = lerDiaDoCiclo(env.VIGIA_CICLO_DIA);
  const limite = lerLimite(env.VIGIA_LIMITE_USD_POR_LOJA);
  if (diaDoCiclo === null || limite === null) return cego("configuracao");
  const credencial = lerToken(env);
  if (credencial === null) return cego("sem-token");
  // sem a chave o estado não pode ser guardado sem publicar números
  if (chave === null) return cego("sem-chave");
  if (typeof slug !== "string" || !RE_SLUG.test(slug)) return cego("org");
  const ciclo = cicloPorDia(diaDoCiclo ?? 1, ontem);

  // --- o histórico que não baixou: parar SEM ler e sem gravar estado novo ---
  // (um estado novo, só com ontem, substituiria o histórico bom e o perderia; a
  // rodada seguinte parte do último estado bom e repõe o dia que faltou)
  if (historico.situacao === "erro") return cego("historico", ciclo);

  // --- a lista de projetos ---
  const ctx = {
    base,
    token: credencial,
    fetchFn,
    limitador,
    tempoLimiteMs,
    agora,
    prazo: agora() + prazoMs,
    estourou: false,
  };
  const listados = await listarProjetos(ctx, slug);
  if (listados.erro) return cego("projetos", ciclo);
  const { projetos } = listados;

  // --- o histórico da rodada anterior ---
  let anterior = null;
  let estadoIlegivel = false;
  if (historico.situacao === "baixado") {
    const aberto = abrirEstado(historico.texto ?? "", chave, hoje);
    const lido = aberto.erro ? aberto : lerEstadoAnterior(aberto.texto);
    if (lido.erro) {
      estadoIlegivel = true; // as regras dizem "estado ilegível" (cego)
    } else {
      anterior = lido;
    }
  }

  // --- a leitura ---
  // sem histórico, o ciclo é lido para trás até onde os logs alcançam (senão a
  // soma do primeiro ciclo sairia por baixo)
  const limiteDosLogs = somarDias(ontem, -DIAS_DE_REPOSICAO);
  const desde = anterior
    ? anterior.desde
    : ciclo.inicio > limiteDosLogs
      ? ciclo.inicio
      : limiteDosLogs;
  const dias = diasParaColetar({
    ontem,
    desde,
    diasDoEstado: anterior?.dias ?? {},
    reposicao: DIAS_DE_REPOSICAO,
  });
  const dados = await coletarDados(ctx, { projetos, dias, ontem });
  let { lidos } = dados;
  let comecoSemHistorico = ontem;
  if (!anterior) {
    // a retenção só apaga o lado ANTIGO: a soma começa no primeiro dia que ainda
    // tinha log e foi lido. O que vem antes não é gravado (não é zero, é sem
    // dado) nem esperado depois (não pode ser mais relido); a mensagem o diz.
    comecoSemHistorico =
      dias.find((d) => dados.diasComLog.has(d) && Object.hasOwn(lidos, d)) ??
      ontem;
    lidos = Object.fromEntries(
      Object.entries(lidos).filter(([d]) => d >= comecoSemHistorico),
    );
  }
  const estado = mesclarEstado({
    anterior,
    ontem,
    ciclo,
    lidos,
    comecoSemHistorico,
  });
  const falhas = [...dados.falhas];
  const sinal = sinalDeSaidaSemBytes(dados.saidas);
  if (sinal) falhas.push(sinal);
  if (ctx.estourou) falhas.push({ ref: null, etapa: "prazo", status: null });

  const resultado = avaliar({
    hoje,
    estado: estadoIlegivel ? null : estado,
    projetos,
    adicionais: dados.adicionais,
    falhas,
    ciclo,
    desde: estado.desde,
    ...(limite === undefined ? {} : { limiteUsdPorLoja: limite }),
  });
  // o ciclo começou antes do primeiro dia que há: a soma é parcial, e isso é dito
  if (estado.desde > ciclo.inicio) resultado.contadoDesde = estado.desde;
  return fechar({ coletou: true, resultado, estado, motivo: null });
}

// ---------- o programa ----------

/** O texto do arquivo de aviso (o que o passo da issue lê). Nada em claro de loja. */
export function textoDoAviso({ mensagem, tipos, piorou: houvePiora, cofre }) {
  return `${JSON.stringify({
    versao: 2,
    veredito: mensagem.veredito,
    titulo: mensagem.titulo,
    corpo: mensagem.corpoDaIssue,
    tipos,
    piorou: houvePiora,
    cofre,
  })}\n`;
}

/**
 * Grava as saídas (o estado, cifrado). Antes, confere que nenhum segredo está nelas.
 * Devolve `false` (e não grava nada) se estiver.
 */
export function gravarSaidas({ saida, env, rodada }) {
  const segredos = [lerToken(env), env[NOME_DA_CHAVE]?.trim()].filter(Boolean);
  const arquivos = [];
  if (rodada.estado) {
    arquivos.push([
      join(saida, "estado.json"),
      fecharEstado(rodada.estado, lerChave(env)),
    ]);
  }
  arquivos.push([join(saida, "aviso.json"), textoDoAviso(rodada)]);
  const textos = [
    JSON.stringify(rodada.estado),
    ...arquivos.map(([, t]) => t),
    rodada.mensagem.resumo,
  ];
  if (textos.some((t) => segredos.some((v) => t.includes(v)))) return false;
  mkdirSync(saida, { recursive: true });
  for (const [caminho, texto] of arquivos) writeFileSync(caminho, texto);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${rodada.mensagem.resumo}\n`);
  }
  if (env.GITHUB_OUTPUT) {
    const vermelho = rodada.mensagem.veredito === "vermelho";
    appendFileSync(env.GITHUB_OUTPUT, `vermelho=${vermelho}\n`);
  }
  return true;
}

/** A issue aberta que o passo anterior deixou; `null` se ele não conseguiu ler. */
function lerIssue(caminho) {
  return existsSync(caminho) ? readFileSync(caminho, "utf8") : null;
}

function lerHistorico(env, caminho) {
  if (env.VIGIA_HISTORICO === "erro") return { situacao: "erro" };
  if (existsSync(caminho)) {
    return { situacao: "baixado", texto: readFileSync(caminho, "utf8") };
  }
  // pedido "baixado" sem arquivo é erro; sem o pedido, é a primeira rodada
  return { situacao: env.VIGIA_HISTORICO === "baixado" ? "erro" : "primeira" };
}

/** Lê o slug da org de scripts/frota/org-central.json (validado estrito); `null` se ainda não existe. */
function slugDaOrg() {
  const require = createRequire(import.meta.url);
  try {
    return require("../../frota/org-central.cjs").carregarOrgCentral().slug;
  } catch {
    return null;
  }
}

/** O programa do workflow. Devolve o código de saída (0 = coletou, 1 = não pôde coletar). */
export async function main(env = process.env, opcoes = {}) {
  const saida = opcoes.saida ?? "vigia-saida";
  const caminhoDoHistorico =
    opcoes.historico ?? join("vigia-estado-anterior", "estado.json");
  const hoje = opcoes.hoje ?? new Date().toISOString().slice(0, 10);
  if (!RE_DIA.test(hoje)) return 1;
  const issue = lerIssue(
    opcoes.issue ?? join("vigia-issue-aberta", "issue.json"),
  );
  let rodada;
  try {
    rodada = await rodar({
      env,
      hoje,
      slug: "slug" in opcoes ? opcoes.slug : slugDaOrg(),
      historico: lerHistorico(env, caminhoDoHistorico),
      issue,
      ...(opcoes.rede ?? {}),
    });
  } catch {
    // erro inesperado: nunca verde, e a mensagem do erro não é impressa
    const ontem = somarDias(hoje, -1);
    const resultado = resultadoSemColeta({
      hoje,
      ontem,
      ciclo: cicloDoMes(ontem),
      motivo: "inesperado",
    });
    rodada = fecharRodada(
      { coletou: false, resultado, estado: null, motivo: "inesperado" },
      { chave: lerChave(env), issue },
    );
  }
  const gravou = gravarSaidas({ saida, env, rodada });
  if (!gravou) {
    console.error(
      "::error::O valor do segredo apareceu numa saída do vigia: nada foi gravado.",
    );
    return 1;
  }
  // o log de um repositório público: só o veredito
  console.log(`Vigia de gasto: veredito ${rodada.resultado.veredito}.`);
  if (!rodada.coletou) {
    console.error(
      `::error::Vigia de gasto cego. ${fraseDaColeta(rodada.motivo)}`,
    );
    return 1;
  }
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await main();
}
