/**
 * livro.mjs — o livro de runs VIRTUAIS da frota (01/12/2026, tarefa T2 do
 * PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * POR QUE EXISTE: no E2 os passos de cada loja (conferir, aplicar, functions)
 * rodam dentro de UM job (o transporte local), sem abrir run no GitHub. O
 * portão (publicar-release.mjs, evidenciaDaProva) só aceita prova que seja um
 * run: título, headSha, estado, horário e o log com o VEREDITO. Cada passo
 * local vira então um "run virtual" gravado neste livro, e o livro responde
 * `listarRuns` e `logDoRun` com a MESMA assinatura e o MESMO formato das
 * leituras reais de dependenciasReais (publicar-release.mjs) — quem consome
 * não sabe nem precisa saber de onde o run veio.
 *
 * O CICLO DE UM RUN VIRTUAL:
 *   registrar(run)              nasce `in_progress` (conclusion "", como o gh
 *                               devolve um run em andamento), com o headSha
 *                               que o chamador diz (obrigatório; o forçado ao
 *                               da API vem na T6) — vai ao disco antes de voltar;
 *   concluir(id, {conclusion, log})  `completed`, a conclusão e o log. Uma vez
 *                               só: a conclusão de um run nunca se troca.
 *
 * O ID VIRTUAL: inteiro positivo SEGURO a partir de 2^52 (ID_BASE_DO_LIVRO).
 * Não é texto nem negativo porque quem consome o id exige inteiro positivo
 * seguro: esperarRun (esperar.mjs, `Number.isSafeInteger(id) && id > 0` e
 * `lido.databaseId !== id`), o diário (diario.mjs anotarRun), o dispararRun
 * (disparar.mjs) e a ordenação de lerRunsEmFaixas (`Number(databaseId)`); o
 * logDoRun real faz `String(Number(id))`. Um id "livro-…" quebraria o
 * transporte local que a loja.mjs usa INTACTA. Os ids do GitHub hoje estão em
 * ~4,6e10 (dez/2026); 2^52 ≈ 4,5e15 é 100 mil vezes isso. O id é
 * max(maior do livro + 1, 2^52 + agora_ms × 1000): crescente dentro do livro
 * (mesmo com o relógio voltando, e na retomada) e diferente entre livros de
 * execuções em milissegundos distintos. `ehIdDoLivro` diz de que lado um id
 * está — quem junta livro e GitHub (T4) recusa id do GitHub nesse espaço.
 *
 * OS FILTROS são os do real por construção: `listarRuns` passa pela MESMA
 * lerRunsEmFaixas de publicar-release.mjs, com uma busca que faz sobre o livro
 * o que a do GitHub faz (`--created` inclusivo por segundo, `--status`, do
 * mais novo ao mais antigo, no máximo 1000). Com menos de 1000 runs do
 * workflow: a história inteira; com 1000 ou mais: a faixa [desde, ate] por
 * segundo, os 1000 mais novos, e com `emAndamento` os não terminados de antes
 * do `desde` — e sem faixa, JANELA_ESTOUROU, como o real.
 *
 * SEM SEGREDO: todo run (título, inputs, log) passa por exigirSemSegredo
 * (diario.mjs: JWT, sbp_, sb_secret_, ghp_/ghs_/gho_/ghu_/ghr_, github_pat_,
 * APP_USR-, e nome de campo de segredo) ANTES de qualquer escrita; o livro
 * lido do disco passa pela mesma varredura (o índice ao abrir, cada log no
 * logDoRun).
 *
 * O DISCO (versão 2, T6a da SPEC-T6-FROTA-NO-JOB-01-12, D1): o livro.json é
 * só o ÍNDICE; o log de cada run terminado mora em `logs/<id>.log`, ao lado
 * do livro.json, e o índice guarda `logArquivo` ("logs/<id>.log", sempre
 * este nome: nunca um caminho lido do disco), `logSha256` e `logBytes`. Por
 * quê: com o log dentro do json, cada escrita regravava todos os logs e
 * 1.500 runs × 4 KB levavam 75–83 s (83,09 s medidos na T6a, histórico); com
 * o índice, ~540 B por run. O índice inteiro AINDA é regravado a cada escrita:
 * é quadrático em bytes, com constante ~10× menor que a do v1 (que carregava
 * o log dentro do índice). O livro.json é JSON compacto com UM RUN POR LINHA
 * (diff, grep e depuração do artefato funcionam; o JSON.parse é o mesmo).
 *   - concluir: o log vai INTEIRO a um temporário (fsync) + rename para
 *     logs/<id>.log, e só DEPOIS o índice começa a ser escrito (também
 *     temporário com fsync + rename). A queda entre os dois deixa o run em
 *     andamento no índice (o arquivo que sobrou não vale nada sem o índice, e
 *     o próximo concluir o substitui); a memória só anda depois do índice.
 *   - log acima de LIMITE_DO_LOG (1 MiB, em BYTES utf-8) = erro
 *     LOG_GRANDE_DEMAIS e nada gravado. Cortar mudaria a prova (a linha do
 *     VEREDITO pode estar no fim); quem decide o que fazer é o transporte
 *     (conclui `failure` com o log saneado).
 *   - logDoRun confere bytes e sha256 do arquivo contra o índice: adulterado,
 *     cortado, aumentado ou ausente = LIVRO_ILEGIVEL, nunca o texto errado.
 *   - livro.json da versão 1 (log dentro) = LIVRO_ILEGIVEL: não há v1 em
 *     produção (D9), e migrar ao abrir escreveria no disco só por ler.
 * Arquivo ausente = livro vazio (e ler não cria nada); arquivo que não se lê
 * ou fora do formato = erro LIVRO_ILEGIVEL, nunca livro vazio (um livro vazio
 * por engano apagaria a evidência de um apply).
 *
 * ANTES DE CRESCER: se um release passar de ~2.000 runs (mais de ~400 lojas),
 * o índice regravado inteiro a cada escrita grava ~1 GB com fsync a 1.500
 * runs (2 escritas por run × ~540 B × a soma 1..n ≈ 1,2 GB). A correção é um índice
 * SÓ DE ACRÉSCIMO (uma linha por evento), o que muda o formato e é decisão da
 * T6b/T9: não se faz agora.
 *
 * OS ESCRITORES (T6b, D9 da SPEC-T6): o livro guarda, ao lado dos runs, a lista
 * de QUEM O ESCREVEU: `escritores: [{ runId, attempt, desde }]`, um por run do
 * `frota.yml` (o do job que abriu o livro e os dos jobs anteriores, de onde o
 * livro foi restaurado). É dela que sai o `runsDoLivro` da evidência combinada
 * (T4-b) e o `escritores` do manifesto do artefato (T6s, job/artefato.mjs) que a
 * T9 (livro-da-frota.mjs) confere — os dois leem EXATAMENTE este formato: chaves
 * runId, attempt, desde; runId e attempt inteiros positivos seguros; desde
 * texto. O livro é mais estrito que os dois: o `desde` é um horário ISO (o
 * instante em que entrou) e o runId NUNCA está no espaço de ids do livro
 * (`ehIdDoLivro`): esse espaço é dos runs virtuais, e um escritor com id dele
 * faria um run virtual passar por um `frota.yml` do GitHub (a T9 também o
 * recusa). O id de um run que o livro já guardou está nesse espaço: é recusado.
 *   - registrarEscritor({ runId, attempt }) é IDEMPOTENTE: o mesmo par de novo
 *     devolve o que já estava (com o `desde` de origem) e não toca o disco.
 *     (runId, attempt) é a identidade: outra tentativa do mesmo run é outro
 *     escritor. Vai ao disco (índice com fsync + rename) antes de voltar.
 *   - o livro lido do disco passa pelas MESMAS recusas (formato, id do livro,
 *     repetição); o índice sem o campo `escritores` — o que a T6a gravava — não
 *     é um livro v2 (não há livro em produção: nada a migrar).
 *   - o livro NÃO limita quantos escritores há (a T9 lê no máximo 50; quem
 *     restaura e quem junta decidem o que fazer com mais que isso).
 *
 * UMA INSTÂNCIA POR ARQUIVO (T2/T6b): o livro é da execução que o abriu (o job
 * da frota); duas instâncias escrevendo no mesmo arquivo perdem runs uma da
 * outra. A trava é em memória, por caminho (resolvido: `./a/../livro.json` e
 * `livro.json` são o mesmo; no Windows a caixa das letras não conta): a 2ª
 * `criarLivro` no mesmo caminho, neste processo, lança LIVRO_EM_USO. Ela NÃO vê
 * outro processo, nem o mesmo arquivo por outro nome (link, junção): quem
 * garante isso é o job, que tem um processo só e o `trava.json` do diário.
 * Abrir que FALHA (livro ilegível) não prende o caminho. `encerrar()` solta o
 * caminho e é idempotente; depois dele a instância não escreve mais (registrar,
 * concluir e registrarEscritor lançam LIVRO_ENCERRADO — o caminho pode já ser
 * de outra instância), mas ainda lê o que tinha. Quem encerra duas vezes nunca
 * solta o caminho de uma instância que veio depois.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import * as fsNode from "node:fs";
import path from "node:path";
import {
  RUNS_LIDOS_POR_WORKFLOW,
  lerRunsEmFaixas,
} from "../publicar-release.mjs";
import { exigirSemSegredo } from "./diario.mjs";

export const VERSAO_DO_LIVRO = 2;
export const ARQUIVO_DO_LIVRO = "livro.json";
/** As chaves de um escritor (as da T6s e da T9), em ordem alfabética. */
const CHAVES_DO_ESCRITOR = "attempt,desde,runId";
/** As chaves do índice da versão 2, em ordem alfabética. */
const CHAVES_DO_INDICE = "escritores,runs,versao";
/** A pasta dos logs, ao lado do livro.json (o artefato leva as duas). */
export const PASTA_DOS_LOGS = "logs";
/** O teto do log de um run, em bytes utf-8 (D1): acima = LOG_GRANDE_DEMAIS. */
export const LIMITE_DO_LOG = 1024 * 1024;
const RE_SHA256 = /^[0-9a-f]{64}$/;
/** Os campos de um run no índice: nem um a mais (um `log` inline é v1). */
const CAMPOS_DO_RUN = [
  "conclusion",
  "createdAt",
  "databaseId",
  "displayTitle",
  "headSha",
  "inputs",
  "logArquivo",
  "logBytes",
  "logSha256",
  "status",
  "updatedAt",
  "workflow",
].join(",");
/** O único nome que o log do run `id` tem (relativo à pasta do livro). */
const arquivoDoLog = (id) => `${PASTA_DOS_LOGS}/${id}.log`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** O primeiro id virtual: nenhum id de run do GitHub chega perto (≈4,6e10 hoje). */
export const ID_BASE_DO_LIVRO = 2 ** 52;
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_WORKFLOW = /^[a-z0-9][a-z0-9._-]*\.ya?ml$/;
const RE_INPUT = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/** As conclusões que o GitHub dá a um run terminado (esperar.mjs as lê). */
const CONCLUSOES = new Set([
  "success",
  "failure",
  "cancelled",
  "timed_out",
  "startup_failure",
  "action_required",
  "neutral",
  "skipped",
  "stale",
]);

/** O id é do livro (e nunca de um run do GitHub)? */
export const ehIdDoLivro = (id) =>
  Number.isSafeInteger(id) && id >= ID_BASE_DO_LIVRO;

/**
 * Erro com `codigo` (LIVRO_ILEGIVEL, LOG_GRANDE_DEMAIS, RUN_DESCONHECIDO,
 * RUN_EM_ANDAMENTO, RUN_JA_CONCLUIDO, ESCRITOR_INVALIDO,
 * ESCRITOR_COM_ID_DO_LIVRO, LIVRO_EM_USO, LIVRO_ENCERRADO).
 */
function recusa(codigo, mensagem) {
  return Object.assign(new Error(`livro: ${mensagem}`), { codigo });
}

/** O run no formato do `gh run list --json` que dependenciasReais lê. */
const daLista = (r) => ({
  databaseId: r.databaseId,
  displayTitle: r.displayTitle,
  headSha: r.headSha,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  conclusion: r.conclusion,
  status: r.status,
});

/** O run inteiro (sem o log nem o índice dele), cópia: quem recebe não mexe no livro. */
const copia = (r) => ({
  ...daLista(r),
  workflow: r.workflow,
  inputs: { ...r.inputs },
});

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const instanteValido = (v) =>
  typeof v === "string" && Number.isFinite(Date.parse(v));

/** Os inputs de um dispatch: texto por nome simples (é o que o GitHub aceita). */
function inputsValidos(inputs) {
  return (
    ehObjeto(inputs) &&
    Object.entries(inputs).every(
      ([k, v]) => RE_INPUT.test(k) && typeof v === "string",
    )
  );
}

/** Os livros abertos neste processo, pelo caminho resolvido (a trava de UMA instância por arquivo). */
const EM_USO = new Set();
const chaveDoCaminho = (caminho) => {
  const absoluto = path.resolve(caminho);
  // Windows: o disco não distingue a caixa das letras
  return path.sep === "\\" ? absoluto.toLowerCase() : absoluto;
};

/** Um escritor (lido do disco, ou já montado) está inteiro e coerente? (texto do defeito, ou null) */
function defeitoDoEscritor(e) {
  if (!ehObjeto(e)) return "escritor não é objeto";
  if (Object.keys(e).sort().join(",") !== CHAVES_DO_ESCRITOR)
    return "campos do escritor fora de { runId, attempt, desde }";
  if (!Number.isSafeInteger(e.runId) || e.runId <= 0)
    return "runId do escritor não é inteiro positivo seguro";
  if (ehIdDoLivro(e.runId))
    return `runId ${e.runId} do escritor está no espaço de ids do livro`;
  if (!Number.isSafeInteger(e.attempt) || e.attempt < 1)
    return "attempt do escritor não é inteiro ≥ 1";
  if (!instanteValido(e.desde)) return "desde do escritor não é um horário";
  return null;
}

/** O escritor no formato do manifesto (T6s) e do leitor da T9, cópia. */
const copiaDoEscritor = (e) => ({
  runId: e.runId,
  attempt: e.attempt,
  desde: e.desde,
});

/** Um run lido do índice está inteiro e coerente? (texto do defeito, ou null) */
function defeitoDoRun(r) {
  if (!ehObjeto(r)) return "run não é objeto";
  if (Object.keys(r).sort().join(",") !== CAMPOS_DO_RUN)
    return "campos do run fora do índice da versão 2";
  if (!ehIdDoLivro(r.databaseId)) return `id ${r.databaseId} fora do livro`;
  if (!RE_WORKFLOW.test(String(r.workflow))) return "workflow inválido";
  if (typeof r.displayTitle !== "string" || r.displayTitle === "")
    return "título vazio";
  if (!RE_SHA.test(String(r.headSha))) return "headSha inválido";
  if (!inputsValidos(r.inputs)) return "inputs inválidos";
  if (!instanteValido(r.createdAt) || !instanteValido(r.updatedAt))
    return "horário inválido";
  if (r.status === "in_progress")
    return r.conclusion === "" &&
      r.logArquivo === null &&
      r.logSha256 === null &&
      r.logBytes === null
      ? null
      : "run em andamento com conclusão ou log";
  if (r.status === "completed")
    return CONCLUSOES.has(r.conclusion) &&
      r.logArquivo === arquivoDoLog(r.databaseId) &&
      RE_SHA256.test(String(r.logSha256)) &&
      Number.isSafeInteger(r.logBytes) &&
      r.logBytes >= 0 &&
      r.logBytes <= LIMITE_DO_LOG
      ? null
      : "run terminado sem conclusão ou com o índice do log fora do formato";
  return `status ${r.status} desconhecido`;
}

/**
 * Grava `bytes` (Buffer) em `destino` de uma vez: temporário com fsync +
 * rename. A pasta só é criada quando falta (ENOENT): um mkdir por escrita
 * custava ~0,6 ms cada no Windows.
 */
function gravarInteiro(fs, destino, bytes, temporario) {
  let fd;
  try {
    fd = fs.openSync(temporario, "w");
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;
    fs.mkdirSync(path.dirname(temporario), { recursive: true });
    fd = fs.openSync(temporario, "w");
  }
  let publicado = false;
  try {
    try {
      let escritos = 0;
      while (escritos < bytes.length)
        escritos += fs.writeSync(fd, bytes, escritos, bytes.length - escritos);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporario, destino);
    publicado = true;
  } finally {
    // depois de uma falha, a sobra do temporário sai
    if (!publicado)
      try {
        fs.unlinkSync(temporario);
      } catch {
        /* já não existe */
      }
  }
}

/** Lê o livro do disco: o estado, ou null se o arquivo não existe. */
function lerDoDisco(fs, caminho) {
  let texto;
  try {
    texto = fs.readFileSync(caminho, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    throw e;
  }
  let estado;
  try {
    estado = JSON.parse(texto);
  } catch (e) {
    throw recusa(
      "LIVRO_ILEGIVEL",
      `${caminho} não se lê (${String(e?.message).slice(0, 120)}): pode ter evidência de run descrita nele — conferir à mão, nunca apagar sem olhar`,
    );
  }
  if (ehObjeto(estado) && estado.versao === 1)
    throw recusa(
      "LIVRO_ILEGIVEL",
      `${caminho} é um livro da versão 1 (o log dentro do json): não se lê nem se migra — não há v1 em produção; conferir à mão de onde ele veio`,
    );
  if (
    !ehObjeto(estado) ||
    estado.versao !== VERSAO_DO_LIVRO ||
    Object.keys(estado).sort().join(",") !== CHAVES_DO_INDICE ||
    !Array.isArray(estado.runs) ||
    !Array.isArray(estado.escritores)
  )
    throw recusa(
      "LIVRO_ILEGIVEL",
      `${caminho} não é um livro da versão ${VERSAO_DO_LIVRO} (versao, escritores e runs, e só eles)`,
    );
  const jaEscritos = new Set();
  for (const e of estado.escritores) {
    const defeito = defeitoDoEscritor(e);
    if (defeito) throw recusa("LIVRO_ILEGIVEL", `${caminho}: ${defeito}`);
    const chave = `${e.runId}#${e.attempt}`;
    if (jaEscritos.has(chave))
      throw recusa("LIVRO_ILEGIVEL", `${caminho}: escritor ${chave} repetido`);
    jaEscritos.add(chave);
  }
  const ids = new Set();
  for (const r of estado.runs) {
    const defeito = defeitoDoRun(r);
    if (defeito) throw recusa("LIVRO_ILEGIVEL", `${caminho}: ${defeito}`);
    if (ids.has(r.databaseId))
      throw recusa("LIVRO_ILEGIVEL", `${caminho}: id ${r.databaseId} repetido`);
    ids.add(r.databaseId);
  }
  try {
    exigirSemSegredo(estado, "livro");
  } catch (e) {
    throw recusa("LIVRO_ILEGIVEL", `${caminho}: ${e.message}`);
  }
  return estado;
}

/** O segundo (em ms) em que o run foi criado: a busca por `created` é por segundo. */
const segundoDoRun = (r) => Math.floor(Date.parse(r.createdAt) / 1000) * 1000;

/** Do mais novo ao mais antigo (o id desempata), como a lista do GitHub. */
const doMaisNovo = (a, b) =>
  Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
  b.databaseId - a.databaseId;

/** O json de cada run, feito uma vez: os runs do índice nunca se alteram no lugar. */
const jsonDoRun = new WeakMap();
const serializar = (r) => {
  let texto = jsonDoRun.get(r);
  if (texto === undefined) {
    texto = JSON.stringify(r);
    jsonDoRun.set(r, texto);
  }
  return texto;
};

/**
 * O texto do livro.json: JSON compacto com UM RUN POR LINHA e o `runs` por
 * último (a primeira linha abre o objeto e o array, a última os fecha). Cada
 * run é serializado uma vez só (reserializar o livro inteiro a cada escrita
 * era a parte quadrática de CPU: ~4,4 s a 1.500 runs).
 */
function textoDoIndice({ runs, ...resto }) {
  const cabeca = JSON.stringify(resto).slice(0, -1);
  const virgula = cabeca.length > 1 ? "," : "";
  const corpo =
    runs.length === 0 ? "" : `\n${runs.map(serializar).join(",\n")}\n`;
  return `${cabeca}${virgula}"runs":[${corpo}]}\n`;
}

/**
 * Abre o livro em `caminho` (o arquivo pode não existir: livro vazio).
 * `relogio` = { agora() ms }; `fs` e `pid` existem só para os testes.
 * Devolve { registrar, concluir, registrarEscritor, escritores, listarRuns,
 * logDoRun, encerrar }. Lança LIVRO_EM_USO se o caminho já está aberto neste
 * processo (e LIVRO_ILEGIVEL se o arquivo não se lê: nesse caso o caminho
 * continua livre).
 */
export function criarLivro({
  caminho,
  relogio = { agora: () => Date.now() },
  fs = fsNode,
  pid = process.pid,
}) {
  if (typeof caminho !== "string" || caminho === "")
    throw new Error("livro: caminho ausente");
  if (typeof relogio?.agora !== "function")
    throw new Error("livro: relógio ausente");
  const chave = chaveDoCaminho(caminho);
  if (EM_USO.has(chave))
    throw recusa(
      "LIVRO_EM_USO",
      `${caminho} já está aberto neste processo: uma instância por arquivo (duas escrevendo perdem runs uma da outra) — encerrar() a primeira antes de reabrir`,
    );
  let estado = lerDoDisco(fs, caminho) ?? {
    versao: VERSAO_DO_LIVRO,
    escritores: [],
    runs: [],
  };
  // só depois de o arquivo ter sido lido: abrir que falha não prende o caminho
  EM_USO.add(chave);
  let aberto = true;
  const exigirAberto = () => {
    if (!aberto)
      throw recusa(
        "LIVRO_ENCERRADO",
        `${caminho}: esta instância foi encerrada e não escreve mais (o caminho pode já ser de outra)`,
      );
  };
  const pastaDoLivro = path.dirname(caminho);
  let seq = 0;

  const agora = () => {
    const t = relogio.agora();
    if (!Number.isSafeInteger(t) || t < 0)
      throw new Error(`livro: relógio inválido (${String(t)})`);
    return t;
  };
  /**
   * Grava o índice `novo` e só então ele passa a ser o livro. Quem chama já
   * varreu o run novo ou mudado; o resto do índice já estava varrido (lido do
   * disco ou gravado por aqui) — varrer tudo a cada escrita era quadrático.
   */
  const gravar = (novo) => {
    gravarInteiro(
      fs,
      caminho,
      Buffer.from(textoDoIndice(novo), "utf8"),
      `${caminho}.tmp-${pid}-${++seq}`,
    );
    estado = novo;
  };
  const acharRun = (id) => {
    const n = Number(id);
    const r = ehIdDoLivro(n)
      ? estado.runs.find((x) => x.databaseId === n)
      : undefined;
    if (!r)
      throw recusa("RUN_DESCONHECIDO", `run ${String(id)} não está no livro`);
    return r;
  };

  return {
    /**
     * Registra um run virtual que começa agora: { workflow, displayTitle,
     * headSha, inputs? }. Devolve o run (cópia), já gravado.
     */
    registrar({ workflow, displayTitle, headSha, inputs = {} } = {}) {
      exigirAberto();
      if (!RE_SHA.test(String(headSha)))
        throw new Error(
          `livro: headSha inválido (${JSON.stringify(headSha ?? null)}): o run virtual precisa do commit que rodou`,
        );
      if (!RE_WORKFLOW.test(String(workflow)))
        throw new Error(`livro: workflow inválido (${String(workflow)})`);
      if (typeof displayTitle !== "string" || displayTitle === "")
        throw new Error("livro: run sem título");
      if (!inputsValidos(inputs))
        throw new Error("livro: inputs inválidos (texto por nome simples)");
      const t = agora();
      const maior = estado.runs.reduce(
        (m, r) => Math.max(m, r.databaseId),
        ID_BASE_DO_LIVRO,
      );
      const databaseId = Math.max(maior + 1, ID_BASE_DO_LIVRO + t * 1000);
      if (!Number.isSafeInteger(databaseId))
        throw new Error(
          `livro: id virtual fora dos inteiros seguros (${databaseId})`,
        );
      const quando = new Date(t).toISOString();
      const run = {
        databaseId,
        workflow,
        displayTitle,
        headSha,
        inputs: { ...inputs },
        status: "in_progress",
        conclusion: "",
        createdAt: quando,
        updatedAt: quando,
        logArquivo: null,
        logSha256: null,
        logBytes: null,
      };
      exigirSemSegredo(run, "livro");
      // os runs do índice nunca se alteram no lugar: o índice novo reaproveita
      // os objetos dos outros (copiar tudo a cada escrita era quadrático)
      gravar({ ...estado, runs: [...estado.runs, run] });
      return copia(run);
    },

    /**
     * Termina o run `id` com `conclusion` (as do GitHub) e o `log` (texto,
     * até LIMITE_DO_LOG bytes; acima = LOG_GRANDE_DEMAIS e nada gravado). O
     * log vai a logs/<id>.log (fsync + rename) ANTES de o índice ser escrito.
     */
    concluir(id, { conclusion, log } = {}) {
      exigirAberto();
      if (!CONCLUSOES.has(conclusion))
        throw new Error(
          `livro: conclusão desconhecida (${String(conclusion)})`,
        );
      if (typeof log !== "string")
        throw new Error("livro: log ausente (texto; vazio vale)");
      const atual = acharRun(id);
      if (atual.status !== "in_progress")
        throw recusa(
          "RUN_JA_CONCLUIDO",
          `run ${atual.databaseId} já terminou (${atual.conclusion}): a conclusão não se troca`,
        );
      const bytes = Buffer.from(log, "utf8");
      if (bytes.length > LIMITE_DO_LOG)
        throw recusa(
          "LOG_GRANDE_DEMAIS",
          `o log do run ${atual.databaseId} tem ${bytes.length} bytes, acima do teto de ${LIMITE_DO_LOG}: cortar mudaria a prova`,
        );
      const nome = arquivoDoLog(atual.databaseId);
      const run = {
        ...atual,
        status: "completed",
        conclusion,
        updatedAt: new Date(agora()).toISOString(),
        logArquivo: nome,
        logSha256: sha256(bytes),
        logBytes: bytes.length,
      };
      exigirSemSegredo({ ...run, log }, "livro");
      // 1º o log, inteiro e no disco (fsync + rename); só então o índice
      const destino = path.join(pastaDoLivro, nome);
      gravarInteiro(fs, destino, bytes, `${destino}.tmp-${pid}-${++seq}`);
      gravar({
        ...estado,
        runs: estado.runs.map((r) => (r === atual ? run : r)),
      });
      return copia(run);
    },

    /**
     * Registra QUEM escreve este livro: { runId, attempt } (o `frota.yml` do
     * job que o abriu, ou o de um job anterior de onde ele foi restaurado).
     * Idempotente: o mesmo par de novo devolve o que já estava, com o `desde`
     * de origem, sem escrever. runId tem de ser inteiro positivo seguro FORA do
     * espaço de ids do livro; attempt, inteiro ≥ 1; nenhum outro campo. Devolve
     * { runId, attempt, desde } (cópia), já gravado.
     */
    registrarEscritor(entrada) {
      exigirAberto();
      if (
        !ehObjeto(entrada) ||
        Object.keys(entrada).sort().join(",") !== "attempt,runId"
      )
        throw recusa(
          "ESCRITOR_INVALIDO",
          "o escritor é { runId, attempt } e nada mais",
        );
      const { runId, attempt } = entrada;
      if (!Number.isSafeInteger(runId) || runId <= 0)
        throw recusa(
          "ESCRITOR_INVALIDO",
          "runId do escritor precisa ser inteiro positivo seguro",
        );
      if (ehIdDoLivro(runId))
        throw recusa(
          "ESCRITOR_COM_ID_DO_LIVRO",
          `runId ${runId} está no espaço de ids do livro (runs virtuais): não é um run do frota.yml`,
        );
      if (!Number.isSafeInteger(attempt) || attempt < 1)
        throw recusa(
          "ESCRITOR_INVALIDO",
          "attempt do escritor precisa ser inteiro ≥ 1",
        );
      const ja = estado.escritores.find(
        (e) => e.runId === runId && e.attempt === attempt,
      );
      if (ja) return copiaDoEscritor(ja);
      const novo = {
        runId,
        attempt,
        desde: new Date(agora()).toISOString(),
      };
      gravar({ ...estado, escritores: [...estado.escritores, novo] });
      return copiaDoEscritor(novo);
    },

    /** Os escritores, na ordem em que entraram (cópia). */
    escritores() {
      return estado.escritores.map(copiaDoEscritor);
    },

    /**
     * Mesma assinatura e mesmo retorno de dependenciasReais().listarRuns:
     * (workflow, { desde, ate, emAndamento }) → Promise dos runs no formato
     * do `gh run list --json databaseId,displayTitle,headSha,createdAt,
     * updatedAt,conclusion,status`, do mais novo ao mais antigo.
     */
    async listarRuns(workflow, { desde, ate, emAndamento = false } = {}) {
      const doWorkflow = estado.runs
        .filter((r) => r.workflow === workflow)
        .map(daLista);
      const buscar = async ({ created, status } = {}) => {
        let lista = doWorkflow;
        if (created !== undefined) {
          const [de, fim] = String(created)
            .split("..")
            .map((s) => Date.parse(s));
          if (!Number.isFinite(de) || !Number.isFinite(fim))
            throw new Error(`livro: faixa de busca inválida ${created}`);
          lista = lista.filter((r) => {
            const s = segundoDoRun(r);
            return s >= de && s <= fim;
          });
        }
        if (status !== undefined)
          lista = lista.filter((r) => r.status === status);
        return [...lista]
          .sort(doMaisNovo)
          .slice(0, RUNS_LIDOS_POR_WORKFLOW)
          .map((r) => ({ ...r }));
      };
      return lerRunsEmFaixas({ desde, ate, emAndamento, buscar });
    },

    /**
     * Mesma assinatura de dependenciasReais().logDoRun: (id) → Promise do
     * log. O arquivo tem de bater com o índice (bytes e sha256) e passar pela
     * varredura de segredo; senão LIVRO_ILEGIVEL, nunca o texto errado.
     */
    async logDoRun(id) {
      const r = acharRun(id);
      if (r.status !== "completed")
        throw recusa(
          "RUN_EM_ANDAMENTO",
          `run ${r.databaseId} ainda não terminou: o log só existe no fim`,
        );
      // o caminho sai do id, nunca do texto do índice (já conferido igual a ele)
      const arquivo = path.join(pastaDoLivro, arquivoDoLog(r.databaseId));
      const ilegivel = (porque) =>
        recusa(
          "LIVRO_ILEGIVEL",
          `${arquivo}: ${porque} — a evidência do run ${r.databaseId} não se afirma; conferir à mão, nunca apagar sem olhar`,
        );
      let bytes;
      try {
        // o tamanho antes de ler: um arquivo trocado por um enorme não se carrega
        if (fs.statSync(arquivo).size !== r.logBytes)
          throw ilegivel(
            `o tamanho não bate com o índice (${r.logBytes} bytes)`,
          );
        bytes = fs.readFileSync(arquivo);
      } catch (e) {
        if (e?.codigo === "LIVRO_ILEGIVEL") throw e;
        throw ilegivel(`o log não se lê (${String(e?.code ?? e?.message)})`);
      }
      if (bytes.length !== r.logBytes || sha256(bytes) !== r.logSha256)
        throw ilegivel("o log não bate com o sha256 do índice (adulterado)");
      const log = bytes.toString("utf8");
      try {
        exigirSemSegredo({ log }, "livro");
      } catch (e) {
        throw ilegivel(e.message);
      }
      return log;
    },

    /**
     * Solta o caminho (uma instância por arquivo). Idempotente: encerrar de
     * novo não faz nada — e nunca solta o caminho de uma instância que abriu
     * depois. Depois dele esta instância não escreve mais.
     */
    encerrar() {
      if (!aberto) return;
      aberto = false;
      EM_USO.delete(chave);
    },
  };
}
