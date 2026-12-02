/* eslint-disable security/detect-object-injection -- as chaves indexadas são refs de 20 letras do diário (conferidos por quem o gravou), nomes fixos deste arquivo e índices de laço. */
/**
 * disparo-da-frota.mjs — o orquestrador dispara UM frota.yml por versão, espera
 * o run, confere o artefato pelo MESMO leitor da T9 e decide o código de saída
 * (01/12/2026, tarefa T10 do PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * QUANDO: o orquestrar-release.mjs chega aqui só com o canário (IKCOUS, pelo
 * caminho antigo, com `_IKCOUS`) e as lojas fora da org já PRONTAS, sem pausa
 * do login, e com pelo menos uma loja da org para o job. Nada aqui promove,
 * publica o front, nem recebe um `promover`: este arquivo só LÊ o GitHub (gh) e
 * faz UM POST de dispatch.
 *
 * AS ENTRADAS do frota.yml (T7) saem de números do orquestrador, e de mais
 * nada. `login_conferido=sim` só com o booleano verdadeiro (a flag
 * --depois-do-canario numa release que muda o login); `resolucoes` só chega de
 * texto validado que o DONO digitou em --resolucoes (o orquestrador nunca as
 * escreve nem as repete: o motivo fica de fora de todo log, resumo e diário);
 * `canario_prova` é o maior run de sucesso do canário no diário (ou o da flag
 * --canario-prova); `em_voo` padrão 5 (a medição da T0: 2 núcleos).
 *
 * UMA VEZ SÓ: o disparo do frota.yml GRAVA nas lojas por dentro, então nunca
 * repete (disparar.mjs: disparoGrava). Rodar o comando de novo é seguro porque,
 * antes de disparar, a lista de frota.yml do GitHub é lida: qualquer um em
 * andamento ou na fila (de qualquer versão) recusa (2) sem disparar — o job
 * seguinte restauraria o diário do anterior, e o grupo de concorrência o
 * deixaria esperando. A lista que não se lê também recusa.
 *
 * O DESFECHO decide o código de saída e NUNCA promove sem as três provas
 * juntas: o run terminou `success`, o artefato passou no leitor da T9 (run,
 * árvore do motor, manifesto, hashes) e é do MESMO run que este processo
 * disparou, e o diário que veio dentro dele não tem pendência. O resto:
 *   PRONTA 0             as três provas;
 *   PARADA 1             o job saiu 1 (janela dos 270 min, FROTA_DIVIDIDA, uma
 *                        loja parou), ou NÃO rodou (frota.yml cancelado ou
 *                        recusado ANTES de o programa começar: nada foi aplicado,
 *                        pode disparar de novo), ou o disparo foi recusado;
 *   USO 2                o job recusou a entrada ou a restauração (código 2)
 *                        antes de tocar loja: RERUN_SEM_ARTEFATO,
 *                        OUTRO_FROTA_ATIVO, empates… — a saída é um commit novo
 *                        na base, e o run NÃO se apaga (é a prova);
 *   INCERTO 3            código 3 do job; run cancelado/estourado no meio;
 *                        success sem artefato que valha; prazo de 330 min sem
 *                        resposta; nada que se leia: o job pode ter tocado loja;
 *   PAUSA_POS_CANARIO 4  o job pausou depois do canário (o login);
 *   VAZAMENTO 5          a varredura achou o valor de um segredo: nada subiu. Vale
 *                        também a SUSPEITA: o passo da varredura vermelho no
 *                        `--json jobs`, porque o `--log-failed` às vezes vem com
 *                        `UNKNOWN STEP` no lugar do nome do passo e o código 5 se perde.
 * Código de saída que não se lê = INCERTO (3), nunca PRONTA.
 *
 * O 0 TAMBÉM PROVA AS LOJAS: o diário do artefato tem de ter um passo concluído
 * com SUCESSO (o último que valeu) em CADA loja COM TRABALHO que o orquestrador
 * entregou ao job (`refsAProvar`, o subconjunto de `refsDoJob` que o ensaio de
 * antes do disparo mostrou pedindo a release). Loja que falta ou cujo último
 * passo não foi sucesso = INCERTO (3, motivo LOJAS_SEM_PROVA), nunca 0: o job
 * saiu verde, então não há prova de que parou, só de que não provou a loja (a
 * escolha é a mesma do artefato que não vale). O diário só guarda disparos, e
 * a loja que NÃO precisava de passo (já na versão, ou adormecida por decisão)
 * não tem linha nele: por isso ela fica FORA de `refsAProvar` — sem isso, toda
 * release com uma loja assim terminaria em 3 (02/12/2026). A dispensa vale só
 * para a AUSÊNCIA: se o job tocou numa loja dispensada, o último passo dela
 * continua tendo de ser sucesso. Sem `refsAProvar`, a prova é de TODAS as de
 * `refsDoJob` (a falha segura). A ficha de cada loja é lida de qualquer jeito
 * pelo portão do passo 4 (publicar-release.mjs, prontidão de todas as `lojas`).
 *
 * COMO O CÓDIGO DO JOB SE LÊ: a API do GitHub não devolve o código de saída; o
 * `gh run view --log-failed` o traz por passo ("job<TAB>passo<TAB>hora …##[error]
 * Process completed with exit code N."). Os nomes dos passos são os do
 * frota.yml (o teste "AJUSTAR-1" de tests/frota_disparo_da_frota_test.ts os confere
 * contra o arquivo de verdade, e numa cópia com cada passo renomeado). Do texto do log só passam
 * para a mensagem as palavras de uma lista fechada (TOKENS): o resto pode trazer
 * o que o dono digitou e nunca é repetido.
 *
 * "NÃO COMEÇOU" SÓ COM PROVA POSITIVA (obrigação (b) da T7): frota.yml cancelado
 * antes de o programa começar é "não rodou" (1), não INCERTO. A prova é de
 * `gh run view --json jobs`: nenhum job (ou todos concluídos sem passo nenhum,
 * o runner nunca os pegou), ou o passo da frota `pending`/`skipped`. Cancelado
 * no meio, com o passo já iniciado, ou sem jobs legíveis = INCERTO.
 */

import { COMOS_DO_RESOLVER, pedeResolver, semEfeito } from "./diario.mjs";
import { WORKFLOW_DA_FROTA, criarRitmo, dispararRun } from "./disparar.mjs";
import { REPO_DA_FROTA, criarDisjuntor, esperarRun } from "./esperar.mjs";
import { ehIdDoLivro } from "./livro.mjs";
import { semChaves } from "./resumo.mjs";
import { STATUS_QUE_TRAVAM } from "./trava-mutua.mjs";

export { WORKFLOW_DA_FROTA };
export const EM_VOO_DO_JOB_PADRAO = 5;
/** O tempo-limite do job (frota.yml: timeout-minutes 330). Passou: INCERTO. */
export const PRAZO_DA_FROTA_MS = 330 * 60_000;
/** Os limites das resoluções (os da T6c: o job recusa o que passar). */
export const MAXIMO_DE_RESOLUCOES = 20;
export const MAXIMO_DO_MOTIVO = 500;
/** O começo do nome dos passos do .github/workflows/frota.yml que o log cita. */
export const PASSO_DA_FROTA = "Publica a versao em todas as lojas";
export const PASSO_DA_VARREDURA = "Varre o artefato atras de segredo";
export const PASSO_SEM_ARTEFATO = "Falha se a frota terminou sem artefato";
/** Os estados do desfecho; o orquestrar-release.mjs os põe no CODIGO dele. */
export const ESTADOS_DO_JOB = Object.freeze({
  PRONTA: "PRONTA",
  PARADA: "PARADA",
  USO: "USO",
  INCERTO: "INCERTO",
  PAUSA_POS_CANARIO: "PAUSA_POS_CANARIO",
  VAZAMENTO: "VAZAMENTO",
});
const E = ESTADOS_DO_JOB;

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_PROVA = /^[1-9][0-9]{0,14}$/;
const RE_EM_VOO = /^([1-9]|10)$/;
const RE_ID_DA_RESOLUCAO = /^[a-z]{20}#[1-9][0-9]*$/;
const CHAVES_DA_RESOLUCAO = ["como", "id", "motivo"];
const CONFERIR = "conferir-banco-da-loja.yml";
const PUBLICAR_FUNCTIONS = "publicar-functions.yml";
const POR_PAGINA = 100;
const PAGINAS_MAXIMAS = 10;
/** As palavras do log do job que podem aparecer na mensagem (lista fechada). */
const TOKENS = Object.freeze([
  "FROTA_DIVIDIDA",
  "JANELA_DO_JOB",
  "RAMO_ANDOU",
  "SINAL_DE_PARAR",
  "ORCAMENTO_DA_API",
  "INVENTARIO_INVALIDO",
  "CANARIO_PAROU",
  "PAUSA_POS_CANARIO",
  "ENSAIO_VERMELHO",
  "LIVRO_ILEGIVEL",
  "REFRESCO_NEGATIVO",
  "FALHA_ANTERIOR",
  "RESOLVER_A_MAO",
  "DESCONFIADO",
  "RERUN_SEM_ARTEFATO",
  "OUTRO_FROTA_ATIVO",
  "EMPATE_DE_CRIACAO",
  "TENTATIVA_ILEGIVEL",
  "ARTEFATO_DUPLICADO",
  "LISTA_ILEGIVEL",
  "DATA_ILEGIVEL",
  "RUN_ATUAL_AUSENTE",
  "RUN_ATUAL_ALHEIO",
  "CONTEXTO_INVALIDO",
]);
/** As recusas da restauração (T6i): o job sai 2 e a saída é um commit novo na base. */
const RECUSAS_DA_RESTAURACAO = new Set([
  "RERUN_SEM_ARTEFATO",
  "OUTRO_FROTA_ATIVO",
  "EMPATE_DE_CRIACAO",
  "TENTATIVA_ILEGIVEL",
  "ARTEFATO_DUPLICADO",
  "LISTA_ILEGIVEL",
  "DATA_ILEGIVEL",
  "RUN_ATUAL_AUSENTE",
  "RUN_ATUAL_ALHEIO",
]);

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Erro de entrada: diz o campo e a regra, NUNCA o valor recebido. */
function recusa(campo, regra) {
  return new Error(`${campo}: ${regra}`);
}

// ------------------------------------------------------------ as entradas

/**
 * `--resolucoes '<json>'`: a lista que o DONO digitou. Valida a forma (a mesma
 * da T6c, que o job confere de novo) e devolve o TEXTO como veio, para ir ao
 * dispatch sem mudar uma vírgula; "" vira "[]". Lança sem ecoar nada do que
 * veio (o motivo é texto livre).
 */
export function lerResolucoes(texto) {
  const campo = "--resolucoes";
  if (typeof texto !== "string")
    throw recusa(campo, "precisa ser um texto JSON (uma lista)");
  if (texto === "") return "[]";
  let lido;
  try {
    lido = JSON.parse(texto);
  } catch {
    // a mensagem do JSON.parse cita o texto lido: fica de fora de propósito
    throw recusa(campo, "não é JSON que se leia");
  }
  if (!Array.isArray(lido)) throw recusa(campo, "precisa ser uma lista JSON");
  if (lido.length > MAXIMO_DE_RESOLUCOES)
    throw recusa(campo, `no máximo ${MAXIMO_DE_RESOLUCOES} itens`);
  const vistos = new Set();
  lido.forEach((item, i) => {
    const onde = `${campo}[${i}]`;
    if (!ehObjeto(item))
      throw recusa(onde, "cada item precisa ser um objeto {id, como, motivo}");
    if (Object.keys(item).sort().join(",") !== CHAVES_DA_RESOLUCAO.join(","))
      throw recusa(onde, "as chaves precisam ser exatamente id, como e motivo");
    const { id, como, motivo } = item;
    if (typeof id !== "string" || !RE_ID_DA_RESOLUCAO.test(id))
      throw recusa(
        `${onde}.id`,
        "precisa ser <ref de 20 letras>#<n> (o id do disparo no resumo)",
      );
    if (vistos.has(id))
      throw recusa(`${onde}.id`, "repetido em outro item da lista");
    vistos.add(id);
    if (typeof como !== "string" || !COMOS_DO_RESOLVER.includes(como))
      throw recusa(
        `${onde}.como`,
        `precisa ser ${COMOS_DO_RESOLVER.join(", ")}`,
      );
    if (
      typeof motivo !== "string" ||
      motivo.trim() === "" ||
      motivo.length > MAXIMO_DO_MOTIVO
    )
      throw recusa(
        `${onde}.motivo`,
        `precisa ser um texto de 1 a ${MAXIMO_DO_MOTIVO} caracteres`,
      );
  });
  return texto;
}

/** `--canario-prova <id>`: o id de um run real do GitHub (inteiro positivo, 15 dígitos no máximo). */
export function lerCanarioProva(texto) {
  const campo = "--canario-prova";
  if (typeof texto !== "string" || !RE_PROVA.test(texto))
    throw recusa(
      campo,
      "precisa ser o número do run do GitHub que provou o canário (só dígitos, sem zero à esquerda)",
    );
  const n = Number(texto);
  if (!Number.isSafeInteger(n) || ehIdDoLivro(n))
    throw recusa(campo, "não é id de run do GitHub");
  return n;
}

/**
 * Os seis inputs do frota.yml, todos texto. Lança (sem repetir o valor) se algo
 * não cabe na regra do workflow. `loginConferido` TEM de ser o booleano:
 * texto "sim" nunca vira `sim`.
 */
export function entradasDaFrota({
  sha,
  shaAnterior,
  canarioProva,
  loginConferido,
  emVoo,
  resolucoes,
}) {
  const campo = "frota.yml";
  if (typeof sha !== "string" || !RE_SHA.test(sha))
    throw recusa(
      `${campo} sha`,
      "precisa ter 40 caracteres hexadecimais minúsculos",
    );
  if (typeof shaAnterior !== "string" || !RE_SHA.test(shaAnterior))
    throw recusa(
      `${campo} sha_anterior`,
      "precisa ter 40 caracteres hexadecimais minúsculos",
    );
  if (shaAnterior === sha)
    throw recusa(`${campo} sha_anterior`, "precisa ser diferente do sha");
  const prova =
    typeof canarioProva === "number" || typeof canarioProva === "string"
      ? String(canarioProva)
      : "";
  if (!RE_PROVA.test(prova) || ehIdDoLivro(Number(prova)))
    throw recusa(
      `${campo} canario_prova`,
      "precisa ser o número de um run real do GitHub",
    );
  if (typeof loginConferido !== "boolean")
    throw recusa(`${campo} login_conferido`, "precisa ser verdadeiro ou falso");
  const voo =
    typeof emVoo === "number" || typeof emVoo === "string" ? String(emVoo) : "";
  if (!RE_EM_VOO.test(voo))
    throw recusa(`${campo} em_voo`, "precisa ser um inteiro de 1 a 10");
  const lista = lerResolucoes(resolucoes);
  return {
    sha,
    sha_anterior: shaAnterior,
    canario_prova: prova,
    login_conferido: loginConferido ? "sim" : "nao",
    resolucoes: lista,
    em_voo: voo,
  };
}

/**
 * O run que prova o canário, do diário DESTA execução: o de MAIOR id entre os
 * conferir e publicar-functions do canário que terminaram SUCESSO (os ids do
 * GitHub só crescem, então o maior é o mais novo, e nunca fica antes de um
 * publicar-functions do canário: a recusa B3 do job). Apply não prova nada
 * (a ficha "a" é o conferir), nem backfill do ledger, nem run em voo, falho ou
 * já resolvido à mão. → { runId } ou { problema }. O job confere o resto (D4).
 */
export function provaDoCanarioNoDiario(diarioEstado, canario) {
  const lojas = ehObjeto(diarioEstado?.lojas) ? diarioEstado.lojas : {};
  const disparos =
    typeof canario === "string" &&
    Object.hasOwn(lojas, canario) &&
    Array.isArray(lojas[canario]?.disparos)
      ? lojas[canario].disparos
      : [];
  const ids = disparos
    .filter(
      (d) =>
        ehObjeto(d) &&
        (d.workflow === CONFERIR || d.workflow === PUBLICAR_FUNCTIONS) &&
        d.situacao === "TERMINOU" &&
        d.resultado?.estado === "SUCESSO" &&
        !semEfeito(d) &&
        !Object.hasOwn(d.inputs ?? {}, "gravar_ledger") &&
        Number.isSafeInteger(d.runId) &&
        d.runId > 0 &&
        !ehIdDoLivro(d.runId),
    )
    .map((d) => d.runId);
  if (ids.length === 0)
    return {
      problema:
        "o diário desta execução não tem nenhum conferir ou publicar-functions do canário que terminou com sucesso",
    };
  return { runId: Math.max(...ids) };
}

// ------------------------------------------------------------ o GitHub (só leitura)

/** O JSON de `gh api`; o que não for JSON é erro. */
async function lerJson(rodarGh, args, o) {
  const saida = await rodarGh(args, { timeout: 120_000 });
  try {
    return JSON.parse(saida);
  } catch {
    throw new Error(`frota.yml: ${o} não veio em JSON`);
  }
}

/** Um item da lista de runs: valida e devolve o que o orquestrador usa. */
function lerRunDaLista(r) {
  if (
    !ehObjeto(r) ||
    !Number.isSafeInteger(r.id) ||
    r.id <= 0 ||
    typeof r.status !== "string"
  )
    throw new Error("frota.yml: item da lista de runs que não se lê");
  return {
    id: r.id,
    status: r.status,
    headSha: r.head_sha ?? null,
    criadoEm: r.created_at ?? null,
  };
}

/**
 * Uma lista de runs do frota.yml, página por página: `completa` é verdadeiro
 * só quando a lista acabou de verdade (página curta que fecha com o
 * `total_count`, ou o total já lido). Página curta com `total_count` MAIOR que
 * o lido é resposta cortada, e não fecha a lista. `itens` são os runs lidos.
 */
async function lerListaDeRuns({ rodarGh, filtro = "", paginasMaximas }) {
  const itens = [];
  let maiorTotal = null;
  for (let pagina = 1; pagina <= paginasMaximas; pagina++) {
    const corpo = await lerJson(
      rodarGh,
      [
        "api",
        `repos/${REPO_DA_FROTA}/actions/workflows/${WORKFLOW_DA_FROTA}/runs?${filtro}per_page=${POR_PAGINA}&page=${pagina}`,
      ],
      "a lista de runs",
    );
    if (!ehObjeto(corpo) || !Array.isArray(corpo.workflow_runs))
      throw new Error("frota.yml: a lista de runs do GitHub não se lê");
    itens.push(...corpo.workflow_runs.map(lerRunDaLista));
    const total = Number.isSafeInteger(corpo.total_count)
      ? corpo.total_count
      : null;
    // o GitHub, depois do corte de 1.000 sob filtro, devolve a página seguinte com
    // total_count 0 e nenhum item: total que ENCOLHE no meio da leitura é lista cortada
    // (nunca "completa com o que já se leu")
    if (total !== null && maiorTotal !== null && total < maiorTotal)
      return { itens, completa: false };
    // e total que NÃO SE LÊ (nulo, ausente, texto, fracionário) depois de um legível também: a
    // página curta dele nunca fecha a lista (o negativo, da página 2 em diante, cai na guarda de
    // cima: -1 < maiorTotal)
    if (total === null && maiorTotal !== null)
      return { itens, completa: false };
    // itens a MAIS que o total (inclusive na página 1: total -1, 0 ou 5 com 100 itens) nunca é
    // resposta válida: sem esta guarda o `itens.length >= total` de baixo fecharia a lista na hora.
    // 0 itens com total 0 é lista vazia legítima e continua passando
    if (total !== null && itens.length > total)
      return { itens, completa: false };
    if (total !== null) maiorTotal = total;
    if (total !== null && itens.length >= total)
      return { itens, completa: true };
    if (corpo.workflow_runs.length < POR_PAGINA)
      return { itens, completa: total === null };
  }
  return { itens, completa: false };
}

/**
 * Os frota.yml que NÃO terminaram (fila, rodando, esperando), de qualquer
 * versão e ramo: o grupo de concorrência é um só, e o job da T6i recusa
 * qualquer outro em andamento. LANÇA se a lista não se lê, tem item torto ou
 * não foi lida até o fim: o que não se leu nunca vira "nenhum ativo".
 *
 * ANTES DE CRESCER: o histórico do frota.yml só cresce (um run por disparo, com
 * retenção de meses), e a lista inteira passava de 1.000 em algum dia: o run
 * 1.001 travava toda execução para sempre. Agora a PRIMEIRA PÁGINA sem filtro
 * (os 100 mais novos, uma chamada) fecha a conta quando a lista inteira cabe
 * nela; senão se lê cada estado de "não terminou" (a mesma lista da trava mútua,
 * em ordem de ciclo de vida), que é pequena. Com filtro o GitHub devolve no
 * máximo 1.000 por consulta: um estado com mais que isso LANÇA. O estado que a
 * lista não conhece só aparece na foto (os 100 mais novos) e ali TRAVA também.
 * → [{ id, status, headSha, criadoEm }].
 */
export async function frotasAtivas({ rodarGh }) {
  const foto = await lerListaDeRuns({ rodarGh, paginasMaximas: 1 });
  const achados = new Map();
  const juntar = (itens) => {
    for (const r of itens) if (r.status !== "completed") achados.set(r.id, r);
  };
  juntar(foto.itens);
  if (foto.completa) return [...achados.values()];
  for (const status of STATUS_QUE_TRAVAM) {
    const lida = await lerListaDeRuns({
      rodarGh,
      filtro: `status=${status}&`,
      paginasMaximas: PAGINAS_MAXIMAS,
    });
    if (!lida.completa)
      throw new Error(
        `frota.yml: mais de ${PAGINAS_MAXIMAS * POR_PAGINA} runs em ${status}: não se lê inteira`,
      );
    juntar(lida.itens);
  }
  return [...achados.values()];
}

// ------------------------------------------------------------ o que o job fez

/**
 * O programa da frota NÃO começou? Só TRUE-de-não-começou (devolve false) com
 * prova positiva, lida de `gh run view --json jobs`: nenhum job; ou todos
 * concluídos sem passo nenhum (o runner nunca os pegou: recusa de environment,
 * cancelado na fila, falha de partida); ou o passo da frota `pending`/`skipped`.
 * Qualquer outra coisa, inclusive o que não se lê, devolve true (começou, ou
 * pode ter começado): o lado seguro, que vira INCERTO.
 */
export function programaComecou(jobsJson) {
  if (!ehObjeto(jobsJson) || !Array.isArray(jobsJson.jobs)) return true;
  const jobs = jobsJson.jobs;
  if (jobs.length === 0) return false;
  if (!jobs.every((j) => ehObjeto(j) && Array.isArray(j.steps))) return true;
  const passos = jobs.flatMap((j) => j.steps);
  if (!passos.every(ehObjeto)) return true;
  const daFrota = passos.find(
    (p) => typeof p.name === "string" && p.name.startsWith(PASSO_DA_FROTA),
  );
  if (daFrota)
    return !(daFrota.status === "pending" || daFrota.conclusion === "skipped");
  return !(passos.length === 0 && jobs.every((j) => j.status === "completed"));
}

/**
 * O passo da varredura do frota.yml terminou `failure` no `gh run view --json
 * jobs`? É a leitura que não depende do `--log-failed` (que pode vir sem o nome
 * do passo). O que não se lê é false: o resto da classificação cuida dele.
 */
export function varreduraFalhou(jobsJson) {
  if (!ehObjeto(jobsJson) || !Array.isArray(jobsJson.jobs)) return false;
  return jobsJson.jobs.some(
    (j) =>
      ehObjeto(j) &&
      Array.isArray(j.steps) &&
      j.steps.some(
        (p) =>
          ehObjeto(p) &&
          typeof p.name === "string" &&
          p.name.startsWith(PASSO_DA_VARREDURA) &&
          p.conclusion === "failure",
      ),
  );
}

/** Os códigos de saída e as palavras da lista fechada, por passo, do `--log-failed`. */
function lerLogFalho(texto) {
  const lido = {
    frota: { codigos: [], tokens: new Set() },
    varredura: { codigos: [] },
    semArtefato: { codigos: [] },
  };
  for (const linha of String(texto ?? "").split(/\r?\n/)) {
    const partes = linha.split("\t");
    if (partes.length < 3) continue;
    const passo = partes[1];
    const resto = partes.slice(2).join("\t");
    const m = /Process completed with exit code (\d+)/.exec(resto);
    const codigo = m ? Number(m[1]) : null;
    if (passo.startsWith(PASSO_DA_FROTA)) {
      if (codigo !== null) lido.frota.codigos.push(codigo);
      // palavra inteira da lista fechada (o mesmo que \bPALAVRA\b, sem montar regex)
      const palavras = new Set(resto.split(/[^A-Za-z0-9_]+/));
      for (const t of TOKENS) if (palavras.has(t)) lido.frota.tokens.add(t);
    } else if (passo.startsWith(PASSO_DA_VARREDURA)) {
      if (codigo !== null) lido.varredura.codigos.push(codigo);
    } else if (passo.startsWith(PASSO_SEM_ARTEFATO)) {
      if (codigo !== null) lido.semArtefato.codigos.push(codigo);
    }
  }
  return lido;
}

const SEM_PROMOVER =
  "Nada foi promovido e nada vai ser: o front só sobe pelo publicar-release.mjs (passo 4 do runbook), com o portão lendo a prova de cada loja.";

/**
 * O desfecho de um frota.yml que terminou SEM sucesso: `conclusao` do run,
 * `jobs` (o `gh run view --json jobs`, ou null se não se leu), `logFalho` (o
 * `--log-failed`, ou "") e `url`. → { estado, motivo, linhas }. Função pura.
 */
export function classificarFalhaDoJob({ conclusao, jobs, logFalho, url }) {
  const onde = url ? ` (${url})` : "";
  if (programaComecou(jobs) === false)
    return {
      estado: E.PARADA,
      motivo: "NAO_RODOU",
      linhas: [
        `O frota.yml NÃO rodou${onde}: terminou ${conclusao ?? "sem conclusão"} ANTES de o programa da frota começar (nenhum job chegou a executar o passo dela), então nada foi aplicado em loja nenhuma.`,
        "Pode disparar de novo: rode o MESMO comando outra vez (ele continua de onde parou).",
        SEM_PROMOVER,
      ],
    };
  const log = lerLogFalho(logFalho);
  const tokens = [...log.frota.tokens];
  const doJob = tokens.length ? ` Palavras do log: ${tokens.join(", ")}.` : "";
  const ultimo = (lista) => (lista.length ? lista[lista.length - 1] : null);
  const codVarredura = ultimo(log.varredura.codigos);
  const codFrota = ultimo(log.frota.codigos);
  // O gh nem sempre dá o nome do passo no `--log-failed` (`UNKNOWN STEP`): o
  // passo da varredura vermelho no `--json jobs` vale como a leitura do 5, ao
  // menos como SUSPEITA — o INCERTO genérico engoliria o alarme do token.
  const achouSegredo = codVarredura === 5 || codFrota === 5;
  if (achouSegredo || varreduraFalhou(jobs))
    return {
      estado: E.VAZAMENTO,
      motivo: achouSegredo ? "VARREDURA_ACHOU_SEGREDO" : "VARREDURA_FALHOU",
      linhas: [
        achouSegredo
          ? `A varredura do artefato achou o valor de um segredo (código 5)${onde}: o artefato NÃO subiu e nada foi guardado.${doJob}`
          : `A varredura do artefato FALHOU${onde} e o log não deu o código dela: SUSPEITA de vazamento do valor de um segredo, tratada como se fosse (código 5). O artefato NÃO subiu.${doJob}`,
        "O token da org (SUPABASE_ACCESS_TOKEN_LOJAS) pode estar exposto: avise o dono ANTES de qualquer outra coisa e NÃO rode a frota de novo até ele decidir.",
        "As lojas que o job já andou ficam como estão, e a próxima execução entra no modo desconfiado (sem diário).",
        SEM_PROMOVER,
      ],
    };
  if (conclusao === "timed_out")
    return {
      estado: E.INCERTO,
      motivo: "TEMPO_ESGOTADO",
      linhas: [
        `O frota.yml estourou o tempo-limite${onde}: o programa pode ter parado no meio de um apply (lojas aplicadas sem ficha, diário não guardado).${doJob}`,
        "Conferir o run no Actions antes de qualquer coisa; NÃO dispare outro enquanto não souber o que ficou.",
        SEM_PROMOVER,
      ],
    };
  if (conclusao === "cancelled")
    return {
      estado: E.INCERTO,
      motivo: "CANCELADO_NO_MEIO",
      linhas: [
        `O frota.yml foi cancelado${onde} com o programa já iniciado (ou sem prova de que não iniciou): um apply pode ter gravado numa loja.${doJob}`,
        "Nunca se cancela este run: para parar a frota, crie a tag frota-parar-<12 primeiros hex do sha> (o job a lê a cada loja). Conferir o Actions antes de disparar outro.",
        SEM_PROMOVER,
      ],
    };
  if (codFrota === 1)
    return {
      estado: E.PARADA,
      motivo: "FROTA_PAROU",
      linhas: [
        `O job parou (código 1: a janela dos 270 min fechou ou uma loja parou)${onde}.${doJob}`,
        "O resumo do job (aba Summary do run) diz quais lojas terminaram, quais ficaram NAO_ABERTA e o conserto de cada uma; as que não terminaram ficam como estavam.",
        "Depois do conserto, rode o MESMO comando outra vez: um frota.yml novo restaura o diário deste e continua de onde parou.",
        SEM_PROMOVER,
      ],
    };
  if (codFrota === 2) {
    const restauracao = tokens.filter((t) => RECUSAS_DA_RESTAURACAO.has(t));
    return {
      estado: E.USO,
      motivo: restauracao[0] ?? "ENTRADA_RECUSADA",
      linhas: [
        `O job recusou a entrada ou a restauração ANTES de tocar em loja (código 2)${onde}.${doJob}`,
        ...(restauracao.length
          ? [
              `A recusa (${restauracao.join(", ")}) não se desfaz com outro disparo da mesma versão: a saída é um commit novo na base (o sha muda e a frota recomeça limpa). NÃO apague o run: ele é a prova que o portão lê.`,
            ]
          : [
              "Ver o motivo no log do run (passo da frota). NÃO apague o run: ele é a prova que o portão lê.",
            ]),
        SEM_PROMOVER,
      ],
    };
  }
  if (codFrota === 3)
    return {
      estado: E.INCERTO,
      motivo: "JOB_INCERTO",
      linhas: [
        `O job terminou INCERTO (código 3: um disparo sem desfecho, ou o livro recusou um log)${onde}.${doJob}`,
        "As lojas podem ter sido aplicadas: conferir o resumo do job (aba Summary do run) e resolver cada passo incerto com --resolucoes antes de disparar de novo.",
        SEM_PROMOVER,
      ],
    };
  if (codFrota === 4)
    return {
      estado: E.PAUSA_POS_CANARIO,
      motivo: "PAUSA_NO_JOB",
      linhas: [
        `O job pausou depois do canário (código 4): a release muda o login e o job não achou o login conferido${onde}.`,
        "Entrar no canário com código por e-mail, em janela anônima; deu certo: rodar de novo com --depois-do-canario; não deu: voltar as functions do canário (runbook, Rollback).",
        SEM_PROMOVER,
      ],
    };
  const semArtefato = log.semArtefato.codigos.length > 0;
  return {
    estado: E.INCERTO,
    motivo: semArtefato ? "SEM_ARTEFATO" : "CODIGO_ILEGIVEL",
    linhas: [
      semArtefato
        ? `O frota.yml terminou verde mas o artefato não subiu${onde}: as lojas andaram e não há diário nem livro para provar quanto.`
        : `O frota.yml terminou ${conclusao ?? "sem conclusão"}${onde} e o código de saída do programa não se leu: o job pode ter tocado em lojas.`,
      "Conferir o run no Actions. A próxima execução da versão entra no modo desconfiado (sem diário): lê o ledger de cada loja e refaz as fichas.",
      SEM_PROMOVER,
    ],
  };
}

/** Os disparos do diário do job que ainda esperam alguém (em voo, sem id, INCERTO/FALHOU sem resolução). */
export function pendentesDoDiarioDoJob(diario) {
  const lojas = ehObjeto(diario?.lojas) ? diario.lojas : {};
  return Object.values(lojas).flatMap((l) =>
    (Array.isArray(l?.disparos) ? l.disparos : [])
      .filter((d) => d?.situacao !== "TERMINOU" || pedeResolver(d))
      .map((d) => d.id),
  );
}

/** A lista das lojas entregues ao job: array não vazio de textos. */
const listaDeRefsValida = (refs) =>
  Array.isArray(refs) &&
  refs.length > 0 &&
  refs.every((r) => typeof r === "string");

/**
 * As lojas que o diário tem de provar: `refsAProvar`, ou todas as de `refsDoJob`
 * quando ele não vem (a falha segura). Pode ser VAZIA (nenhuma loja tinha
 * trabalho), mas só de textos que estão em `refsDoJob`: qualquer outra coisa
 * (não é lista, ref que o job não recebeu) = null, e quem chama recusa.
 * `refsDoJob` já passou por listaDeRefsValida.
 */
function refsAProvarDe(refsDoJob, refsAProvar) {
  if (refsAProvar === undefined) return refsDoJob;
  const entregues = new Set(refsDoJob);
  return Array.isArray(refsAProvar) &&
    refsAProvar.every((r) => typeof r === "string" && entregues.has(r))
    ? refsAProvar
    : null;
}

/**
 * Das lojas que o orquestrador entregou ao job (`refsDoJob`), quais o diário do
 * artefato NÃO prova. O diário só guarda disparos por loja (o resumo por loja
 * não vai no artefato), então "provada" = tem ao menos um disparo que deixou
 * efeito (os `semEfeito` não contam) e o ÚLTIMO deles terminou SUCESSO.
 * `ausentes`: nenhum disparo que valha (a loja nem entrou no diário);
 * `naoProntas`: o último passo dela não foi SUCESSO. Diário torto = todas
 * ausentes. Função pura.
 *
 * `refsAProvar` (padrão: todas as de `refsDoJob`) são as que TÊM de aparecer no
 * diário. As outras (já na versão, adormecidas por decisão) não têm trabalho e
 * por isso não têm linha: a AUSÊNCIA delas não é falta; mas se o job tocou
 * nelas, o último passo continua tendo de ser sucesso (`naoProntas`).
 */
export function lojasSemProvaNoDiario(
  diario,
  refsDoJob,
  refsAProvar = refsDoJob,
) {
  const lojas = ehObjeto(diario?.lojas) ? diario.lojas : {};
  const obrigatorias = new Set(refsAProvar);
  const ausentes = [];
  const naoProntas = [];
  for (const ref of refsDoJob) {
    const disparos =
      Object.hasOwn(lojas, ref) && Array.isArray(lojas[ref]?.disparos)
        ? lojas[ref].disparos.filter((d) => ehObjeto(d) && !semEfeito(d))
        : [];
    if (disparos.length === 0) {
      if (obrigatorias.has(ref)) ausentes.push(ref);
      continue;
    }
    const ultimo = disparos[disparos.length - 1];
    if (
      ultimo.situacao !== "TERMINOU" ||
      ultimo.resultado?.estado !== "SUCESSO"
    )
      naoProntas.push(ref);
  }
  return { ausentes, naoProntas };
}

/**
 * O artefato do run `runId` vale? Só o leitor da T9 diz (`carregar` =
 * carregarLivroDaFrota: run do frota.yml na base, árvore do motor igual à do
 * topo, nome exato do artefato, manifesto e hashes). Aqui se confere o que ele
 * não decide: que o run que ele escolheu É o que este processo disparou, que o
 * diário veio, é desta versão, não tem pendência E PROVA cada loja que o
 * orquestrador entregou ao job E que tinha trabalho (`refsAProvar`, padrão
 * todas as de `refsDoJob`; lojasSemProvaNoDiario): o job pode terminar verde
 * deixando uma de fora (lista da org ao vivo cortada, loja fora do ar). Sem a
 * lista das lojas não se compara nada, e então não vale.
 * → { ok, diario, motivo }.
 */
export async function conferirArtefato({
  runId,
  sha,
  ramo,
  carregar,
  rodarGh,
  topoDoRamo,
  arvoreIgual,
  relogio,
  refsDoJob,
  refsAProvar,
}) {
  if (!listaDeRefsValida(refsDoJob))
    return { ok: false, motivo: "SEM_LISTA_DAS_LOJAS" };
  const aProvar = refsAProvarDe(refsDoJob, refsAProvar);
  if (aProvar === null) return { ok: false, motivo: "LISTA_A_PROVAR_INVALIDA" };
  let r;
  try {
    r = await carregar({
      sha,
      ramo,
      rodarGh,
      topoDoRamo,
      arvoreIgual,
      relogio,
    });
  } catch (e) {
    return {
      ok: false,
      motivo: "NAO_LIDO",
      detalhe: String(e?.message ?? e).slice(0, 200),
    };
  }
  if (!ehObjeto(r)) return { ok: false, motivo: "NAO_LIDO" };
  if (r.valido !== true)
    return { ok: false, motivo: `LEITOR_RECUSOU:${r.motivo ?? "?"}` };
  if (r.runId !== runId) return { ok: false, motivo: "RUN_DIFERENTE" };
  if (!ehObjeto(r.diario) || !ehObjeto(r.diario.lojas))
    return { ok: false, motivo: "SEM_DIARIO" };
  if (r.diario.sha !== sha)
    return { ok: false, motivo: "DIARIO_DE_OUTRA_VERSAO" };
  const pendentes = pendentesDoDiarioDoJob(r.diario);
  if (pendentes.length)
    return { ok: false, motivo: "PENDENCIA_NO_DIARIO", pendentes };
  const faltas = lojasSemProvaNoDiario(r.diario, refsDoJob, aProvar);
  if (faltas.ausentes.length || faltas.naoProntas.length)
    return { ok: false, motivo: "LOJAS_SEM_PROVA", ...faltas };
  return { ok: true, diario: r.diario, runId };
}

// ------------------------------------------------------------ levar a versão às lojas da org

/** "N loja(s) <rótulo> (ref, ref, … e mais M)", cortada em 10 refs; "" se não há nenhuma. */
function listaCortada(rotulo, refs) {
  if (refs.length === 0) return [];
  const vistas = refs.slice(0, 10).join(", ");
  const resto = refs.length > 10 ? ` e mais ${refs.length - 10}` : "";
  return [`${refs.length} loja(s) ${rotulo} (${vistas}${resto})`];
}

/** As linhas do diário do job que o humano lê (contagem por workflow; nada de log nem de motivo). */
function resumoDoDiario(diario) {
  const porWorkflow = new Map();
  let lojas = 0;
  for (const l of Object.values(diario?.lojas ?? {})) {
    const ds = Array.isArray(l?.disparos) ? l.disparos : [];
    if (ds.length) lojas += 1;
    for (const d of ds)
      porWorkflow.set(d.workflow, (porWorkflow.get(d.workflow) ?? 0) + 1);
  }
  const partes = [...porWorkflow.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([w, n]) => `${w} ${n}`);
  return `O diário do job registra ${lojas} loja(s) com passo disparado${partes.length ? ` (${partes.join("; ")})` : ""} e nenhuma pendência.`;
}

/**
 * Dispara o frota.yml UMA vez, espera o run (até 330 min) e decide o desfecho.
 * `c`: sha, shaAnterior, ramo, canario, login (as functions de login que a
 * release muda), depoisDoCanario, emVoo (null = 5), resolucoes (texto validado
 * ou null), canarioProva (número ou null), diarioEstado (o diário DESTA
 * execução, onde está a prova do canário), refsDoJob (os refs das lojas da org
 * que o orquestrador entregou ao job), refsAProvar (o subconjunto delas que
 * tinha trabalho: o diário do artefato tem de prová-las; sem ele, todas as de
 * refsDoJob; pode ser vazio) e quantas (só para a mensagem; o padrão é o
 * tamanho de refsDoJob),
 * api, lerRun, relogio, rodarGh, portao ({ topoDoRamo, arvoreIgual }),
 * carregarLivroDaFrota (o da T9) e log. → { estado, motivo, runId, linhas,
 * diario? }. Não lança por causa do GitHub: o que não se lê vira INCERTO.
 */
export async function levarAsLojasDaOrgPeloJob(c) {
  const log = c.log ?? (() => {});
  const resultado = (estado, motivo, linhas, extra = {}) => ({
    estado,
    motivo,
    runId: extra.runId ?? null,
    htmlUrl: extra.htmlUrl ?? null,
    conclusao: extra.conclusao ?? null,
    linhas,
    ...(extra.diario ? { diario: extra.diario } : {}),
  });

  // 1. a prova do canário: a flag, ou o diário. Sem as duas, nada sai.
  let provaId;
  if (c.canarioProva !== null && c.canarioProva !== undefined)
    provaId = c.canarioProva;
  else {
    const p = provaDoCanarioNoDiario(c.diarioEstado, c.canario);
    if (p.problema !== undefined)
      return resultado(E.PARADA, "SEM_PROVA_DO_CANARIO", [
        `O canário está PRONTA, mas não achei o run que o provou: ${p.problema}.`,
        "Informe o número do run do GitHub que deixou o canário pronto nesta versão com --canario-prova <id> (o job confere tudo de novo: título, commit, ramo, ficha a e publicar-functions).",
        "Nada foi disparado.",
      ]);
    provaId = p.runId;
  }

  // 1b. sem a lista das lojas entregues ao job não há como provar o resultado
  if (!listaDeRefsValida(c.refsDoJob))
    return resultado(E.USO, "SEM_LISTA_DAS_LOJAS", [
      "Faltou a lista das lojas entregues ao frota.yml: sem ela o diário do job não tem contra o que ser conferido, e o orquestrador não dispara o que não sabe provar. Nada foi disparado.",
    ]);

  // 1c. as que o diário tem de provar: subconjunto das entregues (ou todas)
  const aProvar = refsAProvarDe(c.refsDoJob, c.refsAProvar);
  if (aProvar === null)
    return resultado(E.USO, "LISTA_A_PROVAR_INVALIDA", [
      "A lista das lojas que o diário do job tem de provar não é uma lista de refs que estejam entre as entregues ao frota.yml: sem ela não se sabe contra o que conferir o resultado. Nada foi disparado.",
    ]);

  // 2. as entradas (nenhuma é digitada pelo orquestrador: `resolucoes` só da flag)
  let inputs;
  try {
    inputs = entradasDaFrota({
      sha: c.sha,
      shaAnterior: c.shaAnterior,
      canarioProva: provaId,
      loginConferido:
        c.depoisDoCanario === true &&
        Array.isArray(c.login) &&
        c.login.length > 0,
      emVoo: c.emVoo ?? EM_VOO_DO_JOB_PADRAO,
      resolucoes: c.resolucoes ?? "[]",
    });
  } catch (e) {
    return resultado(E.USO, "ENTRADA", [
      `Entrada do frota.yml recusada antes de disparar: ${String(e.message).slice(0, 300)}. Nada foi disparado.`,
    ]);
  }

  // 3. outro frota.yml em andamento ou na fila: não se dispara por cima
  let ativos;
  try {
    ativos = await frotasAtivas({ rodarGh: c.rodarGh });
  } catch (e) {
    return resultado(E.USO, "NAO_LEU_AS_FROTAS", [
      `A lista de frota.yml do GitHub não se leu (${String(e?.message ?? e).slice(0, 200)}): sem ela não dá para saber se já há um em andamento, então nada foi disparado.`,
    ]);
  }
  if (ativos.length)
    return resultado(E.USO, "OUTRO_FROTA_ATIVO", [
      `Já existe frota.yml em andamento ou na fila: ${ativos.map((a) => `run ${a.id} (${a.status})`).join(", ")}. Nada foi disparado: outro por cima só ficaria esperando e o job dele recusaria.`,
      `Acompanhar com: gh run watch ${ativos[0].id} --repo ${REPO_DA_FROTA}. Quando terminar, rode este comando de novo.`,
    ]);

  // 4. UM disparo, que nunca repete (disparoGrava)
  let d;
  try {
    d = await dispararRun({
      disparo: { workflow: WORKFLOW_DA_FROTA, ref: c.ramo, inputs },
      api: c.api,
      relogio: c.relogio,
      ritmo: criarRitmo({ relogio: c.relogio }),
    });
  } catch (e) {
    return resultado(E.USO, "DISPARO_INVALIDO", [
      `O disparo do frota.yml foi recusado antes de sair (${String(e?.message ?? e).slice(0, 200)}). Nada foi disparado.`,
    ]);
  }
  const dados = { runId: d.runId ?? null, htmlUrl: d.htmlUrl ?? null };
  if (d.estado === "RECUSADO")
    return resultado(
      E.PARADA,
      "DISPARO_RECUSADO",
      [
        `O GitHub recusou o disparo do frota.yml (HTTP ${d.http ?? "?"}: ${String(d.detalhe ?? "").slice(0, 200)}). Nada nasceu e repetir não muda a resposta.`,
        "Conferir o frota.yml na base (o workflow tem de existir no ramo e aceitar workflow_dispatch) e as permissões do gh.",
      ],
      dados,
    );
  if (d.estado === "LIMITE")
    return resultado(
      E.PARADA,
      "LIMITE_DO_GITHUB",
      [
        `O limite do GitHub recusou o disparo (esperar ${Math.ceil((d.esperarMs ?? 0) / 1000)} s). Nada nasceu; o frota.yml nunca repete sozinho. Rode este comando de novo depois.`,
      ],
      dados,
    );
  if (d.estado !== "DISPARADO")
    return resultado(
      E.INCERTO,
      d.motivo ?? "DISPARO_INCERTO",
      [
        `O disparo do frota.yml terminou INCERTO (${d.motivo ?? d.estado}${d.detalhe ? `: ${String(d.detalhe).slice(0, 200)}` : ""}): um run PODE ter nascido${d.runId ? ` (run ${d.runId})` : ""}.`,
        `Conferir no Actions (gh run list --workflow ${WORKFLOW_DA_FROTA} --repo ${REPO_DA_FROTA}) antes de disparar outro: este comando não repete o disparo, e o próximo vai recusar enquanto houver um frota.yml em andamento.`,
      ],
      dados,
    );
  log(
    `frota.yml disparado: run ${d.runId}${d.htmlUrl ? ` (${d.htmlUrl})` : ""} para ${c.quantas ?? c.refsDoJob.length} loja(s) da org, em voo ${inputs.em_voo}, login conferido: ${inputs.login_conferido}, ${JSON.parse(inputs.resolucoes).length} resolução(ões) do dono (o texto não é repetido aqui).`,
  );

  // 5. espera o run, até o tempo-limite do job
  let ultimoStatus = null;
  const lerRun = async (id) => {
    const r = await c.lerRun(id);
    if (r?.status !== ultimoStatus) {
      ultimoStatus = r?.status;
      log(`frota.yml run ${id}: ${ultimoStatus ?? "?"}`);
    }
    return r;
  };
  const w = await esperarRun({
    id: d.runId,
    // o prazo é o da frota (330 min), não o da etapa: só a chave é emprestada
    etapa: "conferir",
    prazoMs: PRAZO_DA_FROTA_MS,
    lerRun,
    relogio: c.relogio,
    disjuntor: criarDisjuntor(),
  });
  const url = w.run?.url ?? d.htmlUrl ?? null;
  const extras = { ...dados, htmlUrl: url, conclusao: w.conclusao ?? null };
  if (w.estado === "INCERTO")
    return resultado(
      E.INCERTO,
      w.motivo ?? "ESPERA_INCERTA",
      [
        `Não sei como o frota.yml (run ${d.runId}) terminou: ${w.motivo ?? "sem resposta"}${w.motivo === "PRAZO" ? " (330 min sem terminar)" : ""}${url ? ` — ${url}` : ""}.`,
        "O job pode estar rodando ou ter terminado depois: NÃO dispare outro. Acompanhar no Actions; quando terminar, rode este comando de novo (ele confere o artefato).",
        SEM_PROMOVER,
      ],
      extras,
    );

  // 6. terminou verde: só vale com o artefato validado pelo leitor da T9
  if (w.estado === "SUCESSO") {
    const a = await conferirArtefato({
      runId: d.runId,
      sha: c.sha,
      ramo: c.ramo,
      carregar: c.carregarLivroDaFrota,
      rodarGh: c.rodarGh,
      topoDoRamo: c.portao.topoDoRamo,
      arvoreIgual: c.portao.arvoreIgual,
      relogio: c.relogio,
      refsDoJob: c.refsDoJob,
      refsAProvar: aProvar,
    });
    if (!a.ok && a.motivo === "LOJAS_SEM_PROVA")
      return resultado(
        E.INCERTO,
        "LOJAS_SEM_PROVA",
        [
          `O frota.yml terminou verde (run ${d.runId}) e o artefato é válido, mas o diário dele NÃO prova ${a.ausentes.length + a.naoProntas.length} das ${aProvar.length === c.refsDoJob.length ? `${c.refsDoJob.length} loja(s) entregues a ele` : `${aProvar.length} loja(s) que tinham trabalho a fazer (as outras ${c.refsDoJob.length - aProvar.length} das ${c.refsDoJob.length} entregues já estavam na versão ou fora do ar e não entram nesta conta)`}: ${[...listaCortada("sem nenhum passo no diário", a.ausentes), ...listaCortada("com o último passo sem sucesso", a.naoProntas)].join("; ")}.`,
          "Essas lojas podem estar na versão anterior (o job as deixou de fora: lista da org ao vivo cortada, loja fora do ar) ou num meio-termo: ninguém provou. NÃO promova.",
          "Conferir o resumo do job (aba Summary do run). Se essas lojas já estavam na versão antes do job (`--sem-job` ou workflows manuais), confira com `--sem-job`: o caminho antigo as confere pela prontidão e devolve 0 sem disparar nada; o portão do passo 4 lê a ficha de cada loja por conta própria. Escolhi INCERTO (3), nunca PRONTA (0), porque o job saiu verde: não há prova de que parou, só de que não provou.",
          SEM_PROMOVER,
        ],
        extras,
      );
    if (!a.ok)
      return resultado(
        E.INCERTO,
        "ARTEFATO_NAO_VALE",
        [
          `O frota.yml terminou verde (run ${d.runId}), mas o artefato dele NÃO passou na conferência (${a.motivo}${a.pendentes ? `: ${a.pendentes.join(", ")}` : ""}${a.detalhe ? `: ${a.detalhe}` : ""}): as lojas podem ter andado sem prova que o portão aceite.`,
          "NÃO promova. Conferir o run no Actions; o motivo diz se foi o motor que mudou na base (MOTOR_DIFERENTE), artefato expirado ou adulterado, ou um passo do diário que pede resolução (--resolucoes).",
          SEM_PROMOVER,
        ],
        extras,
      );
    return resultado(
      E.PRONTA,
      "FROTA_PRONTA",
      [
        `O frota.yml (run ${d.runId}) terminou PRONTA${url ? ` — ${url}` : ""}: o artefato passou no leitor do portão (run, motor, manifesto e hashes).`,
        resumoDoDiario(a.diario),
        "PRONTA aqui não promove nada: o portão ainda confere a ficha de cada loja no passo 4.",
      ],
      { ...extras, diario: a.diario },
    );
  }

  // 7. terminou sem sucesso: lê os passos e o log só dos passos que falharam
  let jobs = null;
  try {
    jobs = JSON.parse(
      await c.rodarGh(
        [
          "run",
          "view",
          String(d.runId),
          "--repo",
          REPO_DA_FROTA,
          "--json",
          "jobs",
        ],
        { timeout: 120_000 },
      ),
    );
  } catch {
    jobs = null;
  }
  let logFalho = "";
  try {
    logFalho = String(
      await c.rodarGh(
        [
          "run",
          "view",
          String(d.runId),
          "--repo",
          REPO_DA_FROTA,
          "--log-failed",
        ],
        { timeout: 180_000 },
      ),
    );
  } catch {
    logFalho = "";
  }
  const f = classificarFalhaDoJob({
    conclusao: w.conclusao,
    jobs,
    logFalho,
    url,
  });
  return resultado(f.estado, f.motivo, f.linhas, extras);
}

/** O Markdown que vai para a pasta de saída: o desfecho do frota.yml, sem chave nenhuma. */
export function resumoDoJobMd(r) {
  const linhas = [
    "# frota.yml — desfecho do disparo",
    "",
    `Run: ${r.runId ?? "nenhum"}${r.htmlUrl ? ` · ${r.htmlUrl}` : ""}`,
    "",
    `**Estado: ${r.estado}**${r.motivo ? ` (${r.motivo})` : ""}`,
    "",
    ...(Array.isArray(r.linhas) ? r.linhas : []).map((l) => `- ${l}`),
  ];
  return `${semChaves(linhas.join("\n"))}\n`;
}
