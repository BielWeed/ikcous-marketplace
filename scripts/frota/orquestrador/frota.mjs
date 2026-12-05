/**
 * frota.mjs — leva a release à frota inteira: ensaio do portão, o canário
 * sozinho, depois uma janela de lojas em voo, e para no primeiro problema
 * (29/11/2026, tarefa 13 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * A ORDEM (nada pula etapa):
 *   1. o INVENTÁRIO (inventario.mjs) sem problema e com um canário; senão
 *      nada começa (INVENTARIO_INVALIDO) — nem o ensaio;
 *   2. UM ensaio do portão (`ensaiar`: o publicar-release.mjs sem --promover,
 *      o que ele já faz), antes de tocar em qualquer loja. Verde = todo
 *      bloqueio é da prontidão de uma loja do inventário (`origem:
 *      "prontidao"`, o banco e as functions que esta frota anda) e toda loja
 *      do inventário foi sondada (ativa, ou fora do ar por decisão). Qualquer
 *      outro bloqueio (candidato, inventário da Vercel, identidade, topo do
 *      ramo, loja sem canal…), código fora de 0/1 ou ensaio que lança =
 *      VERMELHO: nada começa (ENSAIO_VERMELHO);
 *   3. o CANÁRIO (a loja `canario: true`, hoje a IKCOUS) SOZINHO até PRONTA,
 *      pela loja.mjs. Parado ou em PAUSA_POS_CANARIO = a frota não segue:
 *      devolve o estado dele e o comando de conserto (comandosDaParada), que
 *      nunca é executado aqui. Release que muda o LOGIN
 *      (`pausarDepoisDoCanario` = as functions dele): o canário PRONTA também
 *      PAUSA a frota (PAUSA_POS_CANARIO, CONFERIR_LOGIN) — um humano entra com
 *      código por e-mail no canário antes de qualquer outra loja (runbook,
 *      passo 3), e quem roda de novo diz que conferiu (--depois-do-canario);
 *   4. as outras, até `emVoo` ao mesmo tempo (padrão e teto 10), cada uma
 *      pela loja.mjs. A 1ª loja que não termina PRONTA FECHA A JANELA: nenhuma
 *      loja nova abre, e as em voo terminam o passo em curso e param antes do
 *      próximo disparo (loja.mjs `deveParar`; depois de um apply, a ficha "a"
 *      dele ainda roda). A frota fica DIVIDIDA, e a resposta diz quem está em
 *      qual versão.
 *      QUARENTENA (LOTE Q, Q3; só com `politica.quarentena.ativa === true`,
 *      desligada hoje): a loja que PARA por causa LOCAL (disjuntor-geral.mjs,
 *      LOCAIS) não fecha a janela: fica PARADA e vai para `quarentena` na
 *      resposta, e a frota segue com as outras. A CADA parada nova o
 *      `avaliarDisjuntorGeral` decide de novo, com todas as paradas até ali;
 *      se ele ABRIR (teto, mesmo erro em 2+ lojas, motivo sistêmico ou
 *      desconhecido, canário/IKCOUS/Savy) a janela fecha como sempre, e o
 *      motivo vai em `disjuntorGeral`. FALHA SEGURA: exceção ou resposta que
 *      não é `{ aberto: false }` = a janela fecha. Desligada, ausente ou torta
 *      a chave: nada disso roda e o resultado é o de sempre, sem as chaves
 *      novas. O canário nunca passa por aqui (qualquer falha dele fecha).
 *
 * MODO EXTERNO (`ensaio: "externo"`, o job da frota, E2): o canário foi
 * publicado ANTES, fora desta execução, e chega só a prova dele
 * (`canarioProvado`). Ele nunca é publicado de novo: a prova (desta versão,
 * do canário do inventário, PRONTA) E o ensaio lendo o canário pronto (sondado,
 * sem bloqueio dele, no ar) substituem o passo 3; a pausa do login só sai com
 * `loginConferido: true`. Faltou qualquer um = CANARIO_PAROU, sem disparo.
 *
 * POR QUE 10 (MEDICAO-TAREFA-7.md, 29/11/2026): um disparo de uma loja é em
 * série (dispatch ~2 s + fila ~4 s + o run + até 20 s da consulta), ~45–60 s
 * num conferir curto, ou 60–80 disparos/h por loja. O ritmo é UM para a frota
 * (30/min, 400/h: disparar.mjs): com 5 lojas já se pedem ~300–400/h, e com 10,
 * ~600–800/h — o teto de 400/h passa a mandar e mais loja em voo não ganha
 * tempo, só espera o ritmo. Acima de 10 só cresce o que fica no meio quando a
 * janela fecha.
 *
 * O RITMO E O DISJUNTOR são um só para todas as lojas (um orçamento de
 * disparos do GitHub para a frota inteira; a API que falha numa espera vale
 * para todas), e o ritmo nasce com os disparos da última hora do diário. O
 * DIÁRIO também é um (diario.mjs): rodar de novo continua de
 * onde parou — a loja.mjs lê o diário de cada loja (run em voo é esperado,
 * apply nunca se repete) e a prontidão diz o que já está pronto.
 *
 * O QUE DEVOLVE ({ estado, sha, emVoo, canario, ensaio, parada, lojas,
 * recusadas, problemas }; no modo externo também `provaDoCanario` = { ref,
 * sha, estado, runId } aceita, ou null):
 *   PRONTA              todas as lojas ativas do inventário terminaram PRONTA;
 *   INVENTARIO_INVALIDO o inventário tem problema: nada foi lido nem disparado;
 *   ENSAIO_VERMELHO     o ensaio não liberou: nada foi lido nem disparado;
 *   CANARIO_PAROU       o canário parou: nenhuma outra loja começou;
 *   PAUSA_POS_CANARIO   o canário pausou (functions sem prova de boot), ou
 *                       ficou PRONTA numa release que muda o login: idem;
 *   FROTA_DIVIDIDA      o canário ficou pronto e alguma outra não.
 * `lojas` = [{ ref, titulo, canario, estado, motivo, detalhe, versao, passos
 * }] na ordem do inventário; estado PRONTA, PARADA, PAUSA_POS_CANARIO, ERRO
 * (a loja.mjs lançou), NAO_ABERTA (a janela fechou antes dela), FORA_DO_AR
 * (adormecida/encerrada no ensaio: não recebe esta release) ou RECUSADA (loja
 * de teste); versao RELEASE (pronta nesta execução), PARCIAL (o diário desta
 * release tem apply ou publicação de function dela) ou ANTERIOR (nada dela foi
 * gravado por esta release; o que NAO_SAIU não conta, nem o que um humano
 * provou pelo --resolver que não rodou); `resolver` = as linhas do --resolver
 * dos disparos dela que só um humano destrava (diario.mjs pedeResolver). `parada` = a loja que parou a frota, com os
 * `comandos` de conserto (texto; nada executado).
 *
 * Nada aqui promove, publica o front ou faz deploy: os disparos são os da
 * loja.mjs (conferir, aplicar, publicar functions).
 */

import { normalizarQuarentena } from "../conferir-frota.mjs";
import { ehLojaDeTeste } from "../publicar-release.mjs";
import { COMOS_DO_RESOLVER, pedeResolver, semEfeito } from "./diario.mjs";
import {
  CAUSAS,
  avaliarDisjuntorGeral,
  refsProtegidosDe,
  tetoDeParadas,
  totalDeLojasDoJob,
} from "./disjuntor-geral.mjs";
import { criarRitmo } from "./disparar.mjs";
import { REPO_DA_FROTA, criarDisjuntor } from "./esperar.mjs";
import { atualizarBancoDaLoja } from "./loja.mjs";

export const JANELA_PADRAO = 10;
export const JANELA_MAXIMA = 10;

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_REF = /^[a-z]{20}$/;
const RE_FUNCAO = /^[a-z][a-z0-9-]+$/;
/** Os disparos que GRAVAM na loja (banco ou functions): a loja deixou a versão anterior. */
const WORKFLOWS_QUE_GRAVAM = new Set([
  "aplicar-migrations.yml",
  "publicar-functions.yml",
]);

const HORA_MS = 3_600_000;

/**
 * Os disparos da última hora que o diário tem (de todas as lojas, também de
 * uma execução anterior), para semear o ritmo: rodar de novo logo depois de
 * gastar a cota não começa do zero. O instante é o do FIM anotado (depois do
 * POST: a semente sai da janela mais tarde que o disparo real, o lado
 * seguro); sem fim (em voo, ou caído no meio), agora. O que NAO_SAIU nunca
 * chegou à API e não conta. Função pura.
 */
export function disparosDaUltimaHora(estadoDoDiario, agora) {
  const instantes = [];
  for (const l of Object.values(estadoDoDiario?.lojas ?? {}))
    for (const d of l?.disparos ?? []) {
      if (d?.resultado?.estado === "NAO_SAIU") continue;
      const fim = Date.parse(d?.terminouEm ?? "");
      const t = Number.isFinite(fim) ? fim : agora;
      if (t > agora - HORA_MS) instantes.push(t);
    }
  return instantes;
}

function exigir(condicao, mensagem) {
  if (!condicao) throw new Error(`atualizarFrota: ${mensagem}`);
}

/** A loja é de teste? Por REF, a mesma regra do inventário e da loja.mjs (o nome não decide). */
function lojaDeTeste(l) {
  return ehLojaDeTeste({ ref: l?.ref, refDasFunctions: l?.refDasFunctions });
}

/**
 * O `estado` com que o job põe em `ensaio.lojasForaDoAr` a loja que NÃO
 * respondeu ao ensaio (a adormecida por decisão traz outro). É o mesmo valor
 * de ESTADO_DE_FORA em job/ensaio-do-job.mjs (que não se importa aqui: a
 * importação fecharia um ciclo); o teste confere os dois.
 */
const ESTADO_DE_FORA_DO_ENSAIO = "FORA_DO_ENSAIO";

/**
 * O ensaio do portão libera a frota? `ensaio` = o retorno de publicarRelease
 * sem --promover; `inventario` = montarInventario. → { verde, problemas,
 * lojas: Map ref → a loja do ensaio (com `shasServidos`), foraDoAr: Set de
 * refs, deForaDoEnsaio: Set dos refs de `lojasForaDoAr` com estado
 * FORA_DO_ENSAIO (as que não responderam; subconjunto de foraDoAr) }. Função
 * pura.
 */
export function avaliarEnsaio(ensaio, inventario) {
  const problemas = [];
  const lojas = new Map();
  const foraDoAr = new Set();
  const deForaDoEnsaio = new Set();
  if (ensaio === null || typeof ensaio !== "object")
    return {
      verde: false,
      problemas: ["o ensaio do portão não devolveu resultado"],
      lojas,
      foraDoAr,
      deForaDoEnsaio,
    };
  const refs = new Set((inventario?.lojas ?? []).map((l) => l.ref));
  const bloqueios = Array.isArray(ensaio.bloqueios) ? ensaio.bloqueios : null;
  if (ensaio.codigo !== 0 && ensaio.codigo !== 1)
    problemas.push(
      `o ensaio do portão terminou com o código ${String(ensaio.codigo)} (só 0 pronto ou 1 bloqueado se leem)`,
    );
  if (bloqueios === null)
    problemas.push("o ensaio do portão não trouxe a lista de bloqueios");
  else if (ensaio.codigo === 1 && bloqueios.length === 0)
    problemas.push("o ensaio diz bloqueado e não diz por quê");
  else if (ensaio.codigo === 0 && bloqueios.length > 0)
    problemas.push("o ensaio diz pronto e traz bloqueio");
  for (const b of bloqueios ?? []) {
    if (b?.origem !== "prontidao" || !refs.has(b?.ref))
      problemas.push(`${b?.alvo ?? "?"}: ${b?.motivo ?? "?"}`);
  }
  for (const l of Array.isArray(ensaio.lojas) ? ensaio.lojas : [])
    if (typeof l?.ref === "string") lojas.set(l.ref, l);
  for (const l of Array.isArray(ensaio.lojasForaDoAr)
    ? ensaio.lojasForaDoAr
    : [])
    if (typeof l?.ref === "string") {
      foraDoAr.add(l.ref);
      if (l.estado === ESTADO_DE_FORA_DO_ENSAIO) deForaDoEnsaio.add(l.ref);
    }
  for (const l of inventario?.lojas ?? []) {
    if (foraDoAr.has(l.ref)) {
      if (l.canario)
        problemas.push(
          `o canário ${l.titulo} (${l.ref}) está fora do ar no ensaio: a release não tem por onde começar`,
        );
      continue;
    }
    const doEnsaio = lojas.get(l.ref);
    if (!doEnsaio || !Array.isArray(doEnsaio.shasServidos))
      problemas.push(
        `${l.titulo} (${l.ref}) não foi sondada pelo ensaio (sem os SHAs que ela serve, a prontidão não tem base)`,
      );
  }
  return {
    verde: problemas.length === 0,
    problemas,
    lojas,
    foraDoAr,
    deForaDoEnsaio,
  };
}

/**
 * Quantas lojas NÃO responderam ao ensaio e o teto delas (plano C7, A7). Só
 * contam as lojas do JOB: do inventário, que não são de teste e não estão
 * adormecidas por decisão (o ensaio devolveu `foraDoAr` e `deForaDoEnsaio`:
 * adormecida = foraDoAr sem ser deForaDoEnsaio). O total é o mesmo que o
 * numerador usa (as de fora entram nele: são lojas do job que não abriram).
 * `quarentena` = normalizarQuarentena: com a chave desligada ou ausente
 * valem os padrão 3 lojas e 5 %. → { quantas, teto, total }.
 */
function lojasSemRespostaNoEnsaio(avaliado, inventario, quarentena) {
  const doJob = (inventario?.lojas ?? []).filter(
    (l) =>
      !lojaDeTeste(l) &&
      (!avaliado.foraDoAr.has(l.ref) || avaliado.deForaDoEnsaio.has(l.ref)),
  );
  const quantas = doJob.filter((l) =>
    avaliado.deForaDoEnsaio.has(l.ref),
  ).length;
  return {
    quantas,
    total: doJob.length,
    teto: tetoDeParadas(quarentena, doJob.length),
  };
}

/**
 * A prova do canário publicado ANTES (ensaio externo) libera a frota desta
 * versão? `prova` = { ref, sha, estado, runId? }; `canarioDoInventario` = o
 * ref do canário do inventário (a prova tem de ser DELE). `runId`, se vier, é
 * o id (inteiro positivo) do run que provou o canário, para auditoria; sem ele
 * a prova ainda é aceita (por ora). → null (a prova vale) ou { motivo, detalhe
 * } (recusada). Função pura: ela só confere a FORMA.
 *
 * QUEM MONTA A PROVA (T6, o job) tem de montá-la SÓ de um run real lido no
 * GitHub: conclusion success, head_sha = o sha desta versão, e o run é da loja
 * do canário — nunca do que alguém digitou. E o job RECALCULA
 * pausarDepoisDoCanario a partir da release (nunca a recebe pronta de fora):
 * é isso que impede o job de furar a pausa do login.
 */
export function recusaDaProvaDoCanario(prova, sha, canarioDoInventario) {
  if (
    prova === null ||
    typeof prova !== "object" ||
    !RE_REF.test(String(prova.ref)) ||
    !RE_SHA.test(String(prova.sha)) ||
    typeof prova.estado !== "string" ||
    (prova.runId !== undefined &&
      !(Number.isSafeInteger(prova.runId) && prova.runId > 0))
  )
    return {
      motivo: "PROVA_AUSENTE",
      // o que veio não se ecoa: é entrada do job, e não se sabe o que traz
      detalhe:
        'sem a prova do canário publicado antes ({ ref de 20 letras, sha de 40, estado: "PRONTA", runId inteiro positivo se vier }): nenhuma loja começa',
    };
  if (prova.sha !== sha)
    return {
      motivo: "PROVA_DE_OUTRO_SHA",
      detalhe: `a prova do canário ${prova.ref} é do sha ${prova.sha}, e a versão desta frota é ${sha}: o canário não recebeu ESTA versão, nenhuma loja começa`,
    };
  if (prova.estado !== "PRONTA")
    return {
      motivo: "PROVA_NAO_PRONTA",
      detalhe: `o canário ${prova.ref} não terminou PRONTA: nenhuma loja começa`,
    };
  if (prova.ref !== canarioDoInventario)
    return {
      motivo: "PROVA_DE_OUTRA_LOJA",
      detalhe: `a prova é da loja ${prova.ref}, e o canário do inventário é ${canarioDoInventario}: nenhuma loja começa`,
    };
  return null;
}

/**
 * No modo externo o canário não roda pela loja.mjs, então o ENSAIO é a única
 * leitura dele nesta execução: a prova diz que ele ficou PRONTA, o ensaio diz
 * se ele AINDA está (um humano pode ter voltado as functions dele, ou faltar
 * migration). `ensaio` = o retorno de publicarRelease sem --promover. → null
 * (o ensaio lê o canário pronto: sondado, sem bloqueio nenhum dele, no ar) ou
 * { motivo: "CANARIO_NAO_PRONTO_NO_ENSAIO", detalhe }. Vale esteja o canário
 * na lista do inventário ou não. Função pura.
 */
export function recusaDoCanarioNoEnsaio(ensaio, refDoCanario) {
  const recusa = (porque) => ({
    motivo: "CANARIO_NAO_PRONTO_NO_ENSAIO",
    detalhe: `o canário ${refDoCanario} tem a prova, mas o ensaio desta execução não o lê pronto (${porque}): nenhuma loja começa`,
  });
  const bloqueios = Array.isArray(ensaio?.bloqueios) ? ensaio.bloqueios : [];
  const doCanario = bloqueios.filter((b) => b?.ref === refDoCanario);
  if (doCanario.length)
    return recusa(
      doCanario.map((b) => String(b?.motivo ?? "?").slice(0, 200)).join("; "),
    );
  const foraDoAr = Array.isArray(ensaio?.lojasForaDoAr)
    ? ensaio.lojasForaDoAr
    : [];
  if (foraDoAr.some((l) => l?.ref === refDoCanario))
    return recusa("está fora do ar no ensaio");
  const lojas = Array.isArray(ensaio?.lojas) ? ensaio.lojas : [];
  if (
    !lojas.some(
      (l) => l?.ref === refDoCanario && Array.isArray(l?.shasServidos),
    )
  )
    return recusa("o ensaio não o sondou");
  return null;
}

/** Um disparo como linha para colar, com o repositório explícito (nunca executada). */
const linhaDoDisparo = (d) =>
  [
    `gh workflow run ${d.workflow} --repo "${REPO_DA_FROTA}" --ref "${d.ref}"`,
    ...Object.entries(d.inputs ?? {}).map(([k, v]) => `-f "${k}=${v}"`),
  ].join(" ");

/**
 * O comando de conserto de uma loja que parou, como TEXTO para um humano: o
 * motivo, o disparo que o passo pede (quando há), o caminho de volta das
 * functions (quando há) e, quando o diário tem disparo dela que só um humano
 * destrava (`resolver`: as linhas do --resolver, uma por disparo), esses
 * comandos — sem eles, rodar a frota de novo só repete a parada. Nada aqui é
 * executado.
 */
export function comandosDaParada(r, { resolver = [] } = {}) {
  const linhas = [
    `# ${r.ref}: ${r.estado} ${r.motivo ?? ""} — ${String(r.detalhe ?? "").replace(/\s+/g, " ")}`,
  ];
  if (Array.isArray(r.manuais) && r.manuais.length)
    linhas.push(
      `# publicar à mão e provar (sem prova de boot automática): ${r.manuais.join(", ")}`,
    );
  const disparos = Array.isArray(r.evidencia?.disparos)
    ? r.evidencia.disparos
    : [];
  if (disparos.length) {
    linhas.push(
      "# o disparo que o passo pede (rodar só depois de entender a parada):",
    );
    for (const d of disparos) linhas.push(linhaDoDisparo(d));
  }
  if (r.comandoDeVolta?.linhas?.length) {
    linhas.push(`# caminho de volta de ${r.function ?? "a function"}:`);
    linhas.push(...r.comandoDeVolta.linhas);
  }
  if (resolver.length) {
    linhas.push(
      "# destravar: conferir o run no Actions e dizer como foi (o comando só anota no diário, não dispara nada):",
      '# rodou = conta como feito; nao-rodou = pode disparar de novo; falhou-corrigido = refaz (apply: só com a ficha "a" provando)',
      ...resolver,
    );
    linhas.push(
      "# depois de resolver, rodar a frota de novo: ela continua de onde parou (sem resolver, ela para aqui de novo)",
    );
    return linhas;
  }
  linhas.push(
    "# depois do conserto, rodar a frota de novo: ela continua de onde parou",
  );
  return linhas;
}

/** A quarentena da `politica` está LIGADA? Qualquer dúvida (ausente, torta, lançou) = não. */
function quarentenaDaPolitica(politica) {
  try {
    if (politica === null || typeof politica !== "object") return false;
    return normalizarQuarentena(politica.quarentena).ativa === true;
  } catch {
    return false;
  }
}

/**
 * A parada de uma loja como o `avaliarDisjuntorGeral` a lê. A etapa vem de
 * `passo.etapa`; sem `passo` (a RETOMADA, loja.mjs: FALHA_ANTERIOR e o 1º caso
 * de RESOLVER_A_MAO) vem do workflow do disparo que falhou
 * (`evidencia.disparo.workflow`) ou do 1º pendente (`evidencia.pendentes[0]`).
 * Sem nenhuma das três a parada fica "sem etapa" (o lado seguro: o mesmo
 * código em 2 lojas abre). O valor segue CRU: um que não é texto o disjuntor
 * lê como entrada torta e abre.
 */
function paradaParaODisjuntor(ref, r) {
  const ev = r.evidencia;
  return {
    ref,
    motivo: r.motivo,
    passo: r.passo ?? null,
    evidencia: {
      workflow:
        ev?.workflow ?? ev?.disparo?.workflow ?? ev?.pendentes?.[0]?.workflow,
    },
  };
}

/**
 * O veredito do disjuntor que FECHOU a janela, só com o que se lê (texto e
 * números) e com a `causa` só se for uma da lista fechada do disjuntor (o
 * alerta ao dono a traduz): resposta que não é um "aberto" com causa conhecida
 * vira RESPOSTA_TORTA.
 */
function resumoDoDisjuntor(decisao) {
  const aberto =
    decisao !== null && typeof decisao === "object" && decisao.aberto === true;
  const motivo =
    aberto && typeof decisao.motivo === "string"
      ? decisao.motivo
      : "o disjuntor geral não deu uma resposta que se entenda: a janela fecha";
  return {
    aberto: true,
    causa:
      aberto && CAUSAS.includes(decisao.causa)
        ? decisao.causa
        : "RESPOSTA_TORTA",
    motivo,
    ...(Number.isSafeInteger(decisao?.locais)
      ? { locais: decisao.locais }
      : {}),
    ...(Number.isSafeInteger(decisao?.teto) ? { teto: decisao.teto } : {}),
  };
}

/**
 * Leva a release à frota. `release` = o da loja.mjs ({ sha, canais, contexto,
 * functions, shaAnterior }); `inventario` = montarInventario; `ensaiar()` →
 * o ensaio do portão (publicarRelease sem --promover); `emVoo` = lojas ao
 * mesmo tempo depois do canário (1..JANELA_MAXIMA); o resto vai a cada loja
 * (atualizarBancoDaLoja) igual para todas — o MESMO `ritmo`, `disjuntor` e
 * `diario`. `pausarDepoisDoCanario` = null, ou as functions de login que a
 * release muda (a frota para depois do canário PRONTA). `comandoDeResolver(id)`
 * = a linha que destrava o disparo `id` do diário (o orquestrar-release.mjs
 * passa a dele, com o --sha e a --saida desta execução); vai nos comandos da
 * parada e em `resolver` de cada loja. `atualizarLoja` só muda em teste. Uso
 * errado lança antes de qualquer leitura.
 *
 * `ensaio: "externo"` (o job da frota, E2): o canário JÁ foi publicado antes,
 * fora desta execução, e chega só a PROVA dele (`canarioProvado` = { ref,
 * sha, estado: "PRONTA" }). O canário nunca é publicado de novo; sem a prova,
 * prova de outro sha, de outra loja ou não PRONTA = CANARIO_PAROU antes do
 * ensaio, sem nenhum disparo. A pausa do login (`pausarDepoisDoCanario`)
 * também para antes do ensaio (PAUSA_POS_CANARIO): o job não fura a pausa;
 * só `loginConferido: true` (um humano entrou no canário) a libera, e nunca
 * dispensa a prova. O inventário continua com o canário (`inventario.canario`:
 * a prova tem de ser dele), mas a loja dele pode faltar em `lojas` (o job a
 * tira). Sem `ensaio`, `canarioProvado` e `loginConferido` não se passam.
 *
 * `politica` (opcional) = o politica.json lido (lerPolitica): dele saem a
 * `quarentena` e as lojas que nunca dormem. Sem ele, ou com a quarentena
 * desligada, a 1ª loja que não fica PRONTA fecha a janela (o de sempre).
 * `avaliarDisjuntor` só muda em teste.
 */
export async function atualizarFrota({
  release,
  inventario,
  ensaiar,
  emVoo = JANELA_PADRAO,
  deps,
  provaDeBoot,
  diario,
  api,
  lerRun,
  relogio,
  repo,
  ritmo,
  disjuntor,
  pausarDepoisDoCanario = null,
  comandoDeResolver,
  atualizarLoja = atualizarBancoDaLoja,
  politica,
  avaliarDisjuntor = avaliarDisjuntorGeral,
  ensaio: modoDoEnsaio,
  canarioProvado,
  loginConferido,
  aoConcluirLoja,
  devePararExterno,
}) {
  exigir(
    modoDoEnsaio === undefined || modoDoEnsaio === "externo",
    `ensaio, se vier, é "externo" (veio ${JSON.stringify(modoDoEnsaio)})`,
  );
  const externo = modoDoEnsaio === "externo";
  exigir(
    externo || (canarioProvado === undefined && loginConferido === undefined),
    'canarioProvado e loginConferido só valem com ensaio: "externo" (o canário publicado antes)',
  );
  exigir(
    loginConferido === undefined || typeof loginConferido === "boolean",
    `loginConferido, se vier, é true ou false (veio ${JSON.stringify(loginConferido)})`,
  );
  exigir(
    pausarDepoisDoCanario === null ||
      (Array.isArray(pausarDepoisDoCanario) &&
        pausarDepoisDoCanario.length > 0 &&
        pausarDepoisDoCanario.every((n) => RE_FUNCAO.test(String(n)))),
    `pausarDepoisDoCanario precisa ser null ou a lista das functions de login (veio ${JSON.stringify(pausarDepoisDoCanario)})`,
  );
  exigir(
    Number.isInteger(emVoo) && emVoo >= 1 && emVoo <= JANELA_MAXIMA,
    `emVoo precisa ser um inteiro de 1 a ${JANELA_MAXIMA} (veio ${JSON.stringify(emVoo)})`,
  );
  exigir(RE_SHA.test(String(release?.sha)), "release sem sha");
  exigir(typeof ensaiar === "function", "sem ensaiar (o ensaio do portão)");
  exigir(
    inventario !== null &&
      typeof inventario === "object" &&
      Array.isArray(inventario.lojas),
    "sem inventário",
  );
  exigir(
    typeof diario?.estado === "function",
    "sem diário (abrirDiario().diario)",
  );
  exigir(typeof relogio?.agora === "function", "sem relógio");
  exigir(typeof atualizarLoja === "function", "atualizarLoja inválido");
  exigir(
    comandoDeResolver === undefined || typeof comandoDeResolver === "function",
    "comandoDeResolver, se vier, é uma função",
  );
  exigir(
    aoConcluirLoja === undefined || typeof aoConcluirLoja === "function",
    "aoConcluirLoja, se vier, é uma função",
  );
  exigir(
    devePararExterno === undefined || typeof devePararExterno === "function",
    "devePararExterno, se vier, é uma função",
  );
  // UM orçamento de disparos e UM disjuntor para a frota inteira
  const ritmoDaFrota =
    ritmo ??
    criarRitmo({
      relogio,
      jaDisparados: disparosDaUltimaHora(diario.estado(), relogio.agora()),
    });
  const disjuntorDaFrota = disjuntor ?? criarDisjuntor({ relogio });

  const { sha } = release;
  const linhaDoResolver =
    comandoDeResolver ??
    ((id) =>
      `node scripts/frota/orquestrar-release.mjs --resolver ${id} --como-foi <${COMOS_DO_RESOLVER.join("|")}> --motivo "<o que foi conferido no Actions>" --sha ${sha} --saida "<a pasta desta execução>"`);
  /** As linhas do --resolver dos disparos da loja que só um humano destrava. */
  const resolverDa = (ref) =>
    // eslint-disable-next-line security/detect-object-injection -- `ref` vem do inventário (ref de 20 letras validado pelo cadastro).
    (diario.estado().lojas?.[ref]?.disparos ?? [])
      .filter(pedeResolver)
      .map((d) => linhaDoResolver(d.id));
  const registro = new Map();
  /** A prova do canário aceita (modo externo), para auditoria no resultado. */
  let provaDoCanario = null;
  const resposta = (estado, extra = {}) => ({
    estado,
    sha,
    emVoo,
    canario: inventario.canario ?? null,
    ensaio: null,
    parada: null,
    problemas: [],
    recusadas: inventario.recusadas ?? [],
    lojas: inventario.lojas.map((l) => {
      const r = registro.get(l.ref) ?? { estado: "NAO_ABERTA" };
      return {
        ref: l.ref,
        titulo: l.titulo,
        canario: l.canario === true,
        estado: r.estado,
        motivo: r.motivo ?? null,
        detalhe: r.detalhe ?? null,
        versao: versaoDa(l.ref, r),
        passos: r.passos ?? [],
        resolver: resolverDa(l.ref),
      };
    }),
    ...(externo ? { provaDoCanario } : {}),
    ...extra,
  });
  /** RELEASE, PARCIAL ou ANTERIOR — pelo resultado e pelo diário da release. */
  const versaoDa = (ref, r) => {
    if (r.estado === "PRONTA") return "RELEASE";
    // eslint-disable-next-line security/detect-object-injection -- `ref` vem do inventário (ref de 20 letras validado pelo cadastro).
    const ds = diario.estado().lojas?.[ref]?.disparos ?? [];
    // o que não deixou efeito (NAO_SAIU, ou provado pelo --resolver) não conta
    return ds.some((d) => WORKFLOWS_QUE_GRAVAM.has(d.workflow) && !semEfeito(d))
      ? "PARCIAL"
      : "ANTERIOR";
  };

  // 1. o inventário
  const doInventario = [...(inventario.problemas ?? [])];
  if (!inventario.canario)
    doInventario.push("o inventário não tem canário: nada começa");
  if (doInventario.length)
    return resposta("INVENTARIO_INVALIDO", { problemas: doInventario });

  // 1b. ensaio externo: a PROVA do canário publicado antes, e a pausa do
  // login — os dois antes do ensaio e de qualquer loja (nada é lido)
  /** O canário publicado antes, como a loja.mjs o devolveria (PRONTA). */
  let canarioJaPublicado = null;
  if (externo) {
    const recusa = recusaDaProvaDoCanario(
      canarioProvado,
      sha,
      inventario.canario,
    );
    if (recusa) {
      const ref = inventario.canario;
      return resposta("CANARIO_PAROU", {
        problemas: [recusa.detalhe],
        parada: {
          ref,
          estado: "CANARIO_PAROU",
          motivo: recusa.motivo,
          detalhe: recusa.detalhe,
          comandos: [
            `# ${ref}: CANARIO_PAROU ${recusa.motivo} — ${recusa.detalhe}`,
            "# a frota só anda depois do canário PRONTA NESTA versão: publicar o canário primeiro (o caminho de sempre) e conferir que ele terminou PRONTA",
            "# depois, disparar a frota de novo com a prova do canário desta versão (ref, sha, estado PRONTA)",
          ],
        },
      });
    }
    provaDoCanario = {
      ref: canarioProvado.ref,
      sha: canarioProvado.sha,
      estado: canarioProvado.estado,
      runId: canarioProvado.runId ?? null,
    };
    const doRun =
      provaDoCanario.runId === null
        ? "sem o id do run"
        : `run ${provaDoCanario.runId}`;
    canarioJaPublicado = {
      estado: "PRONTA",
      ref: inventario.canario,
      motivo: "PUBLICADO_ANTES",
      detalhe: `o canário recebeu esta versão antes, fora desta execução (a prova dele, ${doRun}): não é publicado de novo`,
      runId: provaDoCanario.runId,
      passos: [],
    };
    if (pausarDepoisDoCanario && loginConferido !== true) {
      // A7: o job não fura a pausa; só um humano que entrou no canário libera
      if (inventario.lojas.some((l) => l.ref === inventario.canario))
        registro.set(inventario.canario, canarioJaPublicado);
      const quais = pausarDepoisDoCanario.join(", ");
      const nome =
        inventario.lojas.find((l) => l.ref === inventario.canario)?.titulo ??
        inventario.canario;
      return resposta("PAUSA_POS_CANARIO", {
        parada: {
          ref: inventario.canario,
          estado: "PAUSA_POS_CANARIO",
          motivo: "CONFERIR_LOGIN",
          detalhe: `a release muda ${quais} (o login): o canário ${nome} já recebeu a release; um humano entra nele com código por e-mail antes de qualquer outra loja`,
          comandos: [
            `# ${inventario.canario}: PAUSA_POS_CANARIO CONFERIR_LOGIN — a release muda ${quais}`,
            `# 1. entrar na loja ${nome} com código por e-mail, em janela anônima: o código chega e o login entra`,
            "# 2. deu certo: disparar a frota de novo com login conferido (loginConferido: true) e a MESMA prova do canário",
            "# 3. não deu: NÃO seguir — voltar as functions do canário (runbook producao-unica-fonte, Rollback)",
          ],
        },
      });
    }
  }

  // 2. UM ensaio do portão, antes de qualquer loja
  let ensaio;
  try {
    ensaio = await ensaiar();
  } catch (e) {
    const falha = `o ensaio do portão lançou: ${String(e?.message ?? e).slice(0, 300)}`;
    return resposta("ENSAIO_VERMELHO", {
      ensaio: { verde: false, problemas: [falha] },
      problemas: [falha],
    });
  }
  const avaliado = avaliarEnsaio(ensaio, inventario);
  const resumoDoEnsaio = {
    verde: avaliado.verde,
    problemas: avaliado.problemas,
  };
  // modo externo: a prova só vale se o ensaio lê o canário PRONTO agora (o
  // bloqueio dele não pode passar como "prontidão que a frota anda": ele não
  // roda mais aqui). Ensaio que nem é objeto fica para o veredito abaixo.
  const doCanarioNoEnsaio =
    externo && ensaio !== null && typeof ensaio === "object"
      ? recusaDoCanarioNoEnsaio(ensaio, inventario.canario)
      : null;
  if (doCanarioNoEnsaio)
    return resposta("CANARIO_PAROU", {
      ensaio: resumoDoEnsaio,
      problemas: [doCanarioNoEnsaio.detalhe],
      parada: {
        ref: inventario.canario,
        estado: "CANARIO_PAROU",
        motivo: doCanarioNoEnsaio.motivo,
        detalhe: doCanarioNoEnsaio.detalhe,
        comandos: [
          `# ${inventario.canario}: CANARIO_PAROU ${doCanarioNoEnsaio.motivo} — ${doCanarioNoEnsaio.detalhe}`,
          "# o canário deixou de estar pronto depois da prova (functions voltadas, migration faltando, fora do ar): consertar o canário pelo caminho de sempre até PRONTA",
          "# depois, disparar a frota de novo com a prova NOVA do canário (o run que o deixou PRONTA de novo)",
        ],
      },
    });
  if (!avaliado.verde)
    return resposta("ENSAIO_VERMELHO", {
      ensaio: resumoDoEnsaio,
      problemas: avaliado.problemas,
    });
  // plano C7, A7 (SEMPRE, com a quarentena ligada ou não): lojas que não
  // responderam ao ensaio passam do teto = sinal de problema geral (rede,
  // sondagem, versão), e a frota nem começa. Antes só parava com TODAS de fora.
  const semResposta = lojasSemRespostaNoEnsaio(
    avaliado,
    inventario,
    normalizarQuarentena(politica?.quarentena),
  );
  if (semResposta.quantas > semResposta.teto) {
    const frase = `${semResposta.quantas} lojas não responderam: sinal de problema geral (da rede, da sondagem ou da versão), não de uma loja só. Passam do teto ${semResposta.teto} de ${semResposta.total} lojas do job; a frota não começa`;
    return resposta("ENSAIO_VERMELHO", {
      ensaio: { verde: false, problemas: [frase] },
      problemas: [frase],
    });
  }

  /** Roda UMA loja pela loja.mjs; a exceção vira ERRO (a janela fecha). */
  const rodarUma = async (l, deveParar) => {
    const doEnsaio = avaliado.lojas.get(l.ref);
    try {
      return await atualizarLoja({
        loja: {
          ref: l.ref,
          projeto: l.projeto,
          apelido: l.apelido,
          titulo: l.titulo,
          // a marca decide as functions: uma por vez no canário, em lote nas outras
          canario: l.canario === true,
          shasServidos: doEnsaio.shasServidos,
        },
        canal: l.canal,
        release,
        deps,
        provaDeBoot,
        diario,
        api,
        ritmo: ritmoDaFrota,
        lerRun,
        relogio,
        disjuntor: disjuntorDaFrota,
        repo,
        deveParar,
      });
    } catch (e) {
      return {
        estado: "ERRO",
        ref: l.ref,
        motivo: "ERRO",
        detalhe: String(e?.message ?? e).slice(0, 300),
        passos: [],
      };
    }
  };
  const comParada = (r) => ({
    ref: r.ref,
    estado: r.estado,
    motivo: r.motivo ?? null,
    detalhe: r.detalhe ?? null,
    comandos: comandosDaParada(r, { resolver: resolverDa(r.ref) }),
  });

  // as lojas que não entram: de teste (nunca lidas) e fora do ar por decisão
  const fila = [];
  for (const l of inventario.lojas) {
    if (lojaDeTeste(l))
      registro.set(l.ref, {
        estado: "RECUSADA",
        motivo: "LOJA_DE_TESTE",
        detalhe: `${l.titulo ?? l.ref} é loja de teste (Almeida, Brand Meliz, Space; ref ${l.ref}): não entra em nada automático`,
      });
    else if (avaliado.foraDoAr.has(l.ref))
      registro.set(l.ref, {
        estado: "FORA_DO_AR",
        detalhe:
          "fora do ar por decisão no ensaio: não recebe esta release; ao acordar, recebe tudo",
      });
    else if (l.ref !== inventario.canario) fila.push(l);
  }
  const canario = inventario.lojas.find((l) => l.ref === inventario.canario);
  // no ensaio externo a loja do canário pode faltar na lista (o job a tira)
  if (
    (!canario && !externo) ||
    (canario !== undefined && registro.has(canario.ref))
  )
    return resposta("CANARIO_PAROU", {
      ensaio: resumoDoEnsaio,
      problemas: ["o canário não pode rodar (loja de teste ou fora do ar)"],
    });

  const parouExterno = () => {
    if (!devePararExterno) return false;
    try {
      return Boolean(devePararExterno());
    } catch {
      // falha fechada: erro no sinalizador externo para de abrir lojas novas
      return true;
    }
  };
  let fechada = false;
  let primeira = null;
  const quarentenaLigada = quarentenaDaPolitica(politica);
  /** As lojas que pararam e a frota deixou para trás (só com a quarentena ligada). */
  const emQuarentena = [];
  /** As paradas, na forma que o disjuntor geral lê (uma por loja em quarentena). */
  const paradasDoDisjuntor = [];
  /** O motivo do disjuntor que FECHOU a janela, ou null. */
  let disjuntorGeral = null;
  let concluidas = 0;
  const totalAtivas = (!externo && canario ? 1 : 0) + fila.length;
  /** Notifica o observador (progresso/checkpoint); erro nunca derruba a frota. */
  const notificarConclusao = async (l, r) => {
    concluidas += 1;
    if (!aoConcluirLoja) return;
    const indice = concluidas;
    const lojaResumo = {
      ref: l.ref,
      titulo: l.titulo,
      canario: l.canario === true,
      estado: r.estado,
      motivo: r.motivo ?? null,
      detalhe: r.detalhe ?? null,
      versao: versaoDa(l.ref, r),
      passos: r.passos ?? [],
      resolver: resolverDa(l.ref),
    };
    const parcial = resposta("EM_ANDAMENTO", {
      ensaio: resumoDoEnsaio,
      parada: primeira
        ? comParada(primeira)
        : l.ref === inventario.canario && r.estado !== "PRONTA"
          ? comParada(r)
          : null,
      ...(quarentenaLigada
        ? { quarentena: [...emQuarentena], disjuntorGeral }
        : {}),
    });
    try {
      await aoConcluirLoja({
        indice,
        total: totalAtivas,
        loja: lojaResumo,
        parcial,
      });
    } catch {
      // observador externo (checkpoint/log) nunca derruba a frota
    }
  };

  // 3. o canário, SOZINHO, até PRONTA — no ensaio externo ele já foi (a
  // prova), e NÃO é publicado de novo
  const rc = externo
    ? canarioJaPublicado
    : await rodarUma(canario, parouExterno);
  if (canario) registro.set(canario.ref, rc);
  if (!externo && canario) await notificarConclusao(canario, rc);
  if (rc.estado !== "PRONTA")
    return resposta(
      rc.estado === "PAUSA_POS_CANARIO" ? "PAUSA_POS_CANARIO" : "CANARIO_PAROU",
      { ensaio: resumoDoEnsaio, parada: comParada(rc) },
    );
  // no ensaio externo a pausa já foi decidida antes do ensaio (loginConferido)
  if (pausarDepoisDoCanario && !externo) {
    const quais = pausarDepoisDoCanario.join(", ");
    const nome = canario.titulo ?? canario.ref;
    return resposta("PAUSA_POS_CANARIO", {
      ensaio: resumoDoEnsaio,
      parada: {
        ref: canario.ref,
        estado: "PAUSA_POS_CANARIO",
        motivo: "CONFERIR_LOGIN",
        detalhe: `a release muda ${quais} (o login): o canário ${nome} recebeu a release inteira; um humano entra nele com código por e-mail antes de qualquer outra loja`,
        comandos: [
          `# ${canario.ref}: PAUSA_POS_CANARIO CONFERIR_LOGIN — a release muda ${quais}`,
          `# 1. entrar na loja ${nome} com código por e-mail, em janela anônima: o código chega e o login entra`,
          "# 2. deu certo: rodar a frota de novo com --depois-do-canario (as outras lojas seguem)",
          "# 3. não deu: NÃO seguir — voltar as functions do canário (runbook producao-unica-fonte, Rollback)",
        ],
      },
    });
  }

  // 4. a janela: até `emVoo` lojas; a 1ª que não fica PRONTA fecha tudo — ou,
  // com a quarentena ligada, a que para por causa LOCAL e cabe no disjuntor
  // geral fica de lado e a frota segue
  const deveParar = () => fechada || parouExterno();
  /**
   * A loja `l` parou com `r`: a frota SEGUE sem ela? Só com a quarentena
   * ligada, só para PARADA, e só se o disjuntor geral disser `aberto: false`
   * (de verdade). Qualquer outra coisa, inclusive o disjuntor lançar, é a
   * janela fechar, como sempre. Síncrona entre o `await` da loja e o registro:
   * duas lojas em voo nunca decidem ao mesmo tempo.
   */
  const seguePelaQuarentena = (l, r) => {
    if (!quarentenaLigada) return false;
    if (r?.estado !== "PARADA") {
      // ERRO (a loja lançou), pausa… : a quarentena não cobre; fecha sem consultar
      disjuntorGeral = {
        aberto: true,
        causa: "NAO_CONSULTADO",
        motivo: `a loja ${l.ref} parou com o estado ${String(r?.estado).slice(0, 40)}, que a quarentena não cobre: a janela fecha`,
      };
      return false;
    }
    try {
      const nova = paradaParaODisjuntor(l.ref, r);
      const paradas = [...paradasDoDisjuntor, nova];
      // o denominador: as lojas do JOB; a que ainda não abriu não tem registro
      // e conta como NAO_ABERTA (senão o total encolhe e o teto aperta). As que
      // não responderam ao ensaio estão FORA_DO_AR no registro, mas SÃO do job
      // (o mesmo total do teto do ensaio, A7): entram de volta e dividem o teto
      const total =
        totalDeLojasDoJob(
          inventario.lojas.map(
            (x) => registro.get(x.ref)?.estado ?? "NAO_ABERTA",
          ),
        ) + semResposta.quantas;
      const decisao = avaliarDisjuntor({
        paradas,
        totalDeLojas: total,
        foraDoEnsaio: semResposta.quantas,
        quarentena: politica.quarentena,
        refsProtegidos: refsProtegidosDe(politica),
        refDoCanario: inventario.canario,
      });
      if (
        decisao !== null &&
        typeof decisao === "object" &&
        decisao.aberto === false
      ) {
        paradasDoDisjuntor.push(nova);
        emQuarentena.push(comParada(r));
        return true;
      }
      disjuntorGeral = resumoDoDisjuntor(decisao);
    } catch (e) {
      disjuntorGeral = {
        aberto: true,
        causa: "EXCECAO",
        motivo: `o disjuntor geral lançou (${String(e?.message ?? e).slice(0, 200)}): a janela fecha`,
      };
    }
    return false;
  };
  const trabalhar = async () => {
    while (!fechada && !parouExterno() && fila.length) {
      const l = fila.shift();
      const r = await rodarUma(l, deveParar);
      registro.set(l.ref, r);
      if (r.estado !== "PRONTA") {
        // com a janela já fechada (ou parada externa), não consulta quarentena:
        // só a 1ª parada que fechou fica em `primeira`
        if (parouExterno() || fechada || !seguePelaQuarentena(l, r)) {
          fechada = true;
          primeira ??= r;
        }
      }
      await notificarConclusao(l, r);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(emVoo, fila.length) }, trabalhar),
  );

  const dividida = inventario.lojas.some((l) => {
    const e = registro.get(l.ref)?.estado ?? "NAO_ABERTA";
    return e !== "PRONTA" && e !== "FORA_DO_AR" && e !== "RECUSADA";
  });
  return resposta(dividida ? "FROTA_DIVIDIDA" : "PRONTA", {
    ensaio: resumoDoEnsaio,
    parada: primeira ? comParada(primeira) : null,
    // só com a quarentena ligada: desligada, o resultado é o de sempre
    ...(quarentenaLigada ? { quarentena: emQuarentena, disjuntorGeral } : {}),
  });
}
