/* eslint-disable security/detect-non-literal-fs-filename -- cada caminho é <pasta temporária deste módulo>/<nome lido do readdir> que já passou pela lista branca; link simbólico é recusado antes de abrir. */
/* eslint-disable security/detect-object-injection -- as chaves são nomes da lista branca do artefato (diario.json, livro.json, logs/<id>.log) e campos fixos do REST. */
/**
 * livro-da-frota.mjs — o release junta o livro.json do ÚLTIMO frota.yml com
 * sucesso, e só se a ORIGEM dele estiver provada (01/12/2026, tarefa T9 do
 * PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * POR QUE EXISTE: no E2 a prova de banco de cada loja nasce dentro do job do
 * frota.yml, como run virtual no livro (livro.mjs), e o livro sobe como
 * artefato do run. O portão (publicar-release.mjs, evidenciaDaProva), rodando
 * no PC do dono, só aceita prova que seja run; esta peça baixa o artefato e
 * entrega o livro à evidência combinada (evidencia-combinada.mjs, T4), que o
 * junta à lista real do GitHub sem o portão mudar uma linha.
 *
 * A CONFIANÇA NÃO VEM DO CONTEÚDO. O artefato sai de um run que executa código
 * do repositório: quem controla esse código escreve o livro que quiser. O que
 * se confere, então, é de ONDE ele veio e QUE código o produziu — todas estas,
 * e a falha de qualquer uma é "o livro não entra" (as provas virtuais somem e
 * a loja cai em SEM_EVIDENCIA; nunca em "pronta"):
 *   1. o run é do `frota.yml` (path .github/workflows/frota.yml; um sufixo
 *      `@<ref>` que o GitHub põe nos runs de ramo que não é o padrão se tira,
 *      como disparar.mjs), event `workflow_dispatch`, head_branch = a BASE
 *      (canais.ramoDaRelease), head_sha = a VERSÃO, status `completed`,
 *      conclusion `success` e run_attempt 1 (D7: re-run é recusado pelo job);
 *   2. a árvore de `frota.yml` + `scripts/frota/orquestrador/` +
 *      `scripts/frota/frota-no-job.mjs` é IGUAL na versão e no topo da base,
 *      lido ao vivo — o motor que produziu a prova é o que o portão conhece;
 *   3. o artefato é o do PRÓPRIO run (listado em `actions/runs/<id>/artifacts`,
 *      workflow_run.id = o run), com o nome exato `frota-<sha>-run<id>-t1`,
 *      não expirado, dentro do teto de tamanho, único;
 *   4. o conteúdo é só a lista branca (diario.json, livro.json, logs/<id>.log,
 *      manifesto.json; nenhum link simbólico) e o manifesto bate: cabeçalho
 *      {versao 1, sha, runId, attempt 1, escritores}, e o sha256 e os bytes de
 *      cada arquivo. O manifesto guarda contra arquivo cortado ou trocado no
 *      caminho; NÃO contra quem o escreveu (basta: só run da base chega aqui);
 *   5. cada ESCRITOR do manifesto (os runs anteriores cujo livro este
 *      restaurou) é, ele mesmo, um frota.yml desta versão na base, terminado e
 *      criado antes. Eles formam runsDoLivro: os frota.yml cujos applies
 *      estão DENTRO do livro e que, por isso, a evidência combinada não conta
 *      como apply de fora. Proveniência do artefato, nunca digitada.
 *      A TENTATIVA do escritor (lida do GitHub, nunca do manifesto, que diz o
 *      attempt de quando ele ESCREVEU: sempre 1): run_attempt 1 entra em
 *      runsDoLivro; run_attempt inteiro > 1 (alguém fez Re-run depois de ele
 *      terminar; o run seguinte restaurou dele e o artefato cita os dois) NÃO
 *      derruba o livro, mas fica FORA de runsDoLivro (`foraDoLivro`): conta como
 *      apply sem loja (regra d da T4), com o `updatedAt` da tentativa 2, e toda
 *      prova anterior ao fim dela perde o valor. Recusar travaria a versão para
 *      sempre; assim só fica mais conservador. Tentativa que não se lê
 *      (ausente, 0, texto, fracionário) = recusa, falha fechada.
 *
 * QUAL RUN VALE: o MAIS NOVO (created_at) dos que passam em (1). O livro
 * ACUMULA (cada run restaura o anterior): o último contém os anteriores, ou
 * deliberadamente não os carrega (modo desconfiado), e misturar livros traria
 * de volta prova que o run mais novo escolheu não levar. Sem volta ao mais
 * velho: o mais novo sem artefato válido (expirado, adulterado) = sem livro —
 * o run que ficou de fora conta como apply na evidência combinada (regra d) e
 * vence as provas anteriores a ele. Um frota.yml mais novo que FALHOU não tira
 * o sucesso do livro: ele só fica fora de runsDoLivro, e a regra (d) o trata
 * como um apply possível depois da prova. Empate de created_at entre os mais
 * novos = recusa.
 *
 * TETO DE ESCRITORES: `ESCRITORES_MAXIMOS = 50` (de job/artefato.mjs, o mesmo
 * da restauração) é mais ESTREITO que o gravador do manifesto (T6s), que não
 * tem teto. Manifesto com mais de 50 escritores = MANIFESTO_ILEGIVEL: o livro
 * é recusado (falha fechada, as
 * provas virtuais somem e a loja cai em SEM_EVIDENCIA), nunca cortado em 50.
 * O teto também limita as chamadas `actions/runs/<id>` de uma leitura.
 *
 * FALHA FECHADA, em dois graus:
 *   - recusa por ORIGEM ou CONTEÚDO ({ valido: false, motivo }): o livro não
 *     entra; a evidência combinada segue com o livro vazio e runsDoLivro
 *     vazio (todo frota.yml conta como apply sem alvo);
 *   - o que NÃO se lê (gh falha, resposta que não é JSON, lista com item
 *     torto, topo ilegível): ERRO. Nunca vira "nenhum sucesso": o portão
 *     recebe SEM_EVIDENCIA ("não lida") em toda prova, inclusive a real.
 *
 * SÓ LEITURA: o gh só lê (api GET e run download); o livro devolvido só
 * expõe listarRuns e logDoRun. A pasta do download é temporária e privada, e
 * VIVE TANTO QUANTO A FONTE: no livro v2 o log de cada run mora em
 * logs/<id>.log e o livro o lê quando o portão pede (não mais dentro do
 * índice). Ela é apagada quando a recusa vem (na hora), quando alguém chama
 * `liberar()` (o carregarLivroDaFrota devolve uma; a fonte também), ou, no
 * pior caso, quando o processo sai.
 *
 * FORMATO: o livro lido é o do livro.mjs (versão 2: índice + logs em arquivo +
 * `escritores`). Livro de outra versão (a 1, por exemplo) = LIVRO_ILEGIVEL. Os
 * `escritores` de DENTRO do livro têm de ser os mesmos do manifesto (sem sobrar
 * nem faltar): um manifesto que conta uma proveniência e um livro que conta
 * outra = ESCRITORES_NAO_BATEM. O leitor do manifesto, os nomes da lista
 * branca e o teto de escritores são os de job/artefato.mjs (T6s/T6j, leitor
 * ÚNICO); o nome do artefato é o de job/restauracao.mjs (T6i), copiado aqui.
 */

import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { ARQUIVO_DO_DIARIO } from "./diario.mjs";
import { REPO_DA_FROTA } from "./esperar.mjs";
import { criarEvidenciaCombinada } from "./evidencia-combinada.mjs";
import {
  ARQUIVO_DO_MANIFESTO,
  ESCRITORES_MAXIMOS,
  TAMANHO_MAXIMO_DO_ARTEFATO,
  lerManifesto,
  mesmosEscritores,
} from "./job/artefato.mjs";
import {
  ARQUIVO_DO_LIVRO,
  PASTA_DOS_LOGS,
  criarLivro,
  ehIdDoLivro,
} from "./livro.mjs";

export const CAMINHO_DO_FROTA = ".github/workflows/frota.yml";
/** O MOTOR que produz a prova: se a árvore disto muda entre a versão e o topo, a prova não vale. */
export const CAMINHOS_DO_MOTOR_DA_FROTA = Object.freeze([
  CAMINHO_DO_FROTA,
  "scripts/frota/orquestrador",
  "scripts/frota/frota-no-job.mjs",
]);
/** O nome que o job dá ao artefato da tentativa 1 (job/restauracao.mjs, T6i). */
export const nomeDoArtefatoDaFrota = (sha, runId) =>
  `frota-${sha}-run${runId}-t1`;
export const POR_PAGINA = 100;
/** 10 páginas = 1.000 runs de UMA versão: acima disso algo está errado, e não se adivinha. */
export const PAGINAS_MAXIMAS = 10;
export { ESCRITORES_MAXIMOS, TAMANHO_MAXIMO_DO_ARTEFATO };

const EVENTO = "workflow_dispatch";
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_RAMO = /^[A-Za-z0-9._/-]+$/;
const RE_LOG = /^([1-9][0-9]*)\.log$/;
const NA_RAIZ = new Set([ARQUIVO_DO_DIARIO, ARQUIVO_DO_LIVRO]);

/** Recusa por origem ou conteúdo: sobe até o carregarLivroDaFrota e vira { valido: false }. */
class Recusa extends Error {
  constructor(motivo, detalhe) {
    super(`livro da frota: ${motivo}`);
    this.motivo = motivo;
    this.detalhe = detalhe;
  }
}
const recusar = (motivo, detalhe) => {
  throw new Recusa(motivo, detalhe);
};

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
/** Id de run do GitHub: inteiro positivo seguro, fora do espaço do livro (≥ 2^52). */
const ehIdDeRun = (id) =>
  Number.isSafeInteger(id) && id > 0 && !ehIdDoLivro(id);
const inteiroNaoNegativo = (v) => Number.isSafeInteger(v) && v >= 0;
const caminhoDo = (run) => String(run.path ?? "").replace(/@.*$/, "");
const instante = (v) =>
  typeof v === "string" && v !== "" ? Date.parse(v) : Number.NaN;
const sha256 = (conteudo) =>
  createHash("sha256").update(conteudo).digest("hex");

function validarEntradas({ sha, ramo, rodarGh, topoDoRamo, arvoreIgual }) {
  if (typeof sha !== "string" || !RE_SHA.test(sha))
    throw new Error(
      "livro da frota: SHA da versão inválido (40 hex minúsculos)",
    );
  if (
    typeof ramo !== "string" ||
    !RE_RAMO.test(ramo) ||
    ramo.split("/").includes("..")
  )
    throw new Error("livro da frota: ramo da base inválido");
  if (typeof rodarGh !== "function")
    throw new Error("livro da frota: sem o gh");
  if (typeof topoDoRamo !== "function")
    throw new Error("livro da frota: sem a leitura do topo do ramo");
  if (typeof arvoreIgual !== "function")
    throw new Error("livro da frota: sem a comparação de árvores");
}

// ------------------------------------------------------------ o GitHub (só leitura)

/** GET pelo `gh api`: o JSON da resposta. O que não for JSON é erro, nunca "vazio". */
async function lerApi(rodarGh, caminho) {
  const saida = await rodarGh(["api", caminho], { timeout: 120_000 });
  try {
    return JSON.parse(saida);
  } catch {
    throw new Error(
      `livro da frota: o GitHub respondeu algo que não é JSON (${caminho.split("?")[0]})`,
    );
  }
}

/**
 * Lê TODAS as páginas de uma lista do REST (até PAGINAS_MAXIMAS). `completa` é
 * falso se o teto de páginas acabou antes da lista: o que não se leu inteiro
 * não vira resposta.
 */
async function lerPaginas(rodarGh, base, campo) {
  const itens = [];
  for (let pagina = 1; pagina <= PAGINAS_MAXIMAS; pagina++) {
    const corpo = await lerApi(
      rodarGh,
      `${base}${base.includes("?") ? "&" : "?"}per_page=${POR_PAGINA}&page=${pagina}`,
    );
    if (!ehObjeto(corpo) || !Array.isArray(corpo[campo]))
      throw new Error(
        `livro da frota: a lista de ${campo} do GitHub não se lê (${base.split("?")[0]})`,
      );
    if (!corpo[campo].every(ehObjeto))
      throw new Error(
        `livro da frota: a lista de ${campo} do GitHub tem item que não é objeto`,
      );
    itens.push(...corpo[campo]);
    if (corpo[campo].length < POR_PAGINA) return { itens, completa: true };
    if (
      Number.isSafeInteger(corpo.total_count) &&
      itens.length >= corpo.total_count
    )
      return { itens, completa: true };
  }
  return { itens, completa: false };
}

/** O run é um frota.yml desta versão, disparado à mão na base? (path, evento, ramo, commit) */
const ehDaVersao = (run, sha, ramo) =>
  caminhoDo(run) === CAMINHO_DO_FROTA &&
  run.event === EVENTO &&
  run.head_branch === ramo &&
  run.head_sha === sha;

/** O run é um frota.yml desta versão que TERMINOU COM SUCESSO na primeira tentativa? */
const ehSucessoDaVersao = (run, sha, ramo) =>
  ehDaVersao(run, sha, ramo) &&
  run.status === "completed" &&
  run.conclusion === "success" &&
  run.run_attempt === 1;

/** O mais novo dos sucessos (created_at); o empate entre os mais novos é recusa. */
function escolherRun(runs, sha, ramo) {
  const candidatos = [];
  const ids = new Set();
  for (const r of runs) {
    if (!ehIdDeRun(r.id))
      throw new Error(
        "livro da frota: a lista de runs do frota.yml tem um id que não é de run do GitHub",
      );
    if (ids.has(r.id)) continue; // a lista andou entre duas páginas
    ids.add(r.id);
    if (ehSucessoDaVersao(r, sha, ramo)) candidatos.push(r);
  }
  if (candidatos.length === 0) recusar("SEM_RUN_COM_SUCESSO");
  const comData = candidatos.map((r) => ({
    r,
    criado: instante(r.created_at),
  }));
  if (comData.some((c) => !Number.isFinite(c.criado))) recusar("DATA_ILEGIVEL");
  comData.sort((a, b) => b.criado - a.criado);
  if (comData.length > 1 && comData[0].criado === comData[1].criado)
    recusar("EMPATE_DE_CRIACAO", { runs: [comData[0].r.id, comData[1].r.id] });
  return { run: comData[0].r, criadoEm: comData[0].criado };
}

/** O artefato (REST, já com o nome certo) é o do run `runId`, vivo e do mesmo commit? */
function artefatoValido(a, runId, agora, sha, ramo) {
  if (!Number.isSafeInteger(a.id) || a.id <= 0) return false;
  if (a.expired !== false) return false;
  const expira = instante(a.expires_at);
  if (!Number.isFinite(expira) || expira <= agora) return false;
  const wr = a.workflow_run;
  if (!ehObjeto(wr) || wr.id !== runId) return false;
  if (wr.head_sha != null && wr.head_sha !== sha) return false;
  if (wr.head_branch != null && wr.head_branch !== ramo) return false;
  return true;
}

async function escolherArtefato(rodarGh, runId, sha, ramo, agora) {
  const { itens, completa } = await lerPaginas(
    rodarGh,
    `repos/${REPO_DA_FROTA}/actions/runs/${runId}/artifacts`,
    "artifacts",
  );
  if (!completa) recusar("LISTA_GRANDE_DEMAIS", { run: runId });
  const nome = nomeDoArtefatoDaFrota(sha, runId);
  const doNome = itens.filter((a) => a.name === nome);
  if (doNome.length === 0) recusar("SEM_ARTEFATO", { run: runId });
  const validos = doNome.filter((a) =>
    artefatoValido(a, runId, agora, sha, ramo),
  );
  if (validos.length === 0) recusar("ARTEFATO_EXPIRADO", { run: runId });
  if (validos.length > 1) recusar("ARTEFATO_DUPLICADO", { run: runId });
  const tam = validos[0].size_in_bytes;
  if (!inteiroNaoNegativo(tam) || tam > TAMANHO_MAXIMO_DO_ARTEFATO)
    recusar("ARTEFATO_GRANDE_DEMAIS", { run: runId });
  return nome;
}

// ------------------------------------------------------------ a pasta baixada

/** Os arquivos do artefato: nome relativo ("logs/1.log") → caminho; só a lista branca, sem link. */
function inventariarPasta(dir, nomeDoArtefato) {
  let raiz = dir;
  // `gh run download --name` extrai direto na pasta; se um dia aninhar em <nome>/, serve também
  const entradas = readdirSync(dir);
  if (entradas.length === 1 && entradas[0] === nomeDoArtefato) {
    // (lstat: um link para pasta NÃO é pasta aqui, e a volta abaixo o recusa)
    if (lstatSync(path.join(dir, nomeDoArtefato)).isDirectory())
      raiz = path.join(dir, nomeDoArtefato);
  }
  const arquivos = new Map();
  let manifesto = null;
  for (const nome of readdirSync(raiz).sort()) {
    const abs = path.join(raiz, nome);
    // lstat não segue link: um link simbólico (ou junção) NÃO é arquivo comum
    // nem pasta aqui, e cai em ARTEFATO_ESTRANHO em qualquer das quatro portas
    const st = lstatSync(abs);
    if (nome === ARQUIVO_DO_MANIFESTO) {
      if (!st.isFile()) recusar("ARTEFATO_ESTRANHO");
      manifesto = abs;
    } else if (NA_RAIZ.has(nome)) {
      if (!st.isFile()) recusar("ARTEFATO_ESTRANHO");
      arquivos.set(nome, abs);
    } else if (nome === PASTA_DOS_LOGS) {
      if (!st.isDirectory()) recusar("ARTEFATO_ESTRANHO");
      for (const log of readdirSync(abs).sort()) {
        const absLog = path.join(abs, log);
        const stLog = lstatSync(absLog);
        const m = RE_LOG.exec(log);
        if (
          !stLog.isFile() ||
          m === null ||
          !Number.isSafeInteger(Number(m[1]))
        )
          recusar("ARTEFATO_ESTRANHO");
        arquivos.set(`${PASTA_DOS_LOGS}/${log}`, absLog);
      }
    } else {
      recusar("ARTEFATO_ESTRANHO");
    }
  }
  return { raiz, arquivos, manifesto };
}

/** Os arquivos da pasta são exatamente os do manifesto, com o mesmo hash e tamanho. */
function conferirArquivos(manifesto, arquivos) {
  const listados = Object.keys(manifesto.arquivos);
  if (!listados.includes(ARQUIVO_DO_LIVRO)) recusar("MANIFESTO_NAO_BATE");
  if (
    listados.length !== arquivos.size ||
    !listados.every((n) => arquivos.has(n))
  )
    recusar("MANIFESTO_NAO_BATE");
  for (const nome of listados) {
    const conteudo = readFileSync(arquivos.get(nome));
    const esperado = manifesto.arquivos[nome];
    if (
      conteudo.length !== esperado.bytes ||
      sha256(conteudo) !== esperado.sha256
    )
      recusar("MANIFESTO_NAO_BATE");
  }
}

/**
 * O diario.json do artefato, já conferido pelo manifesto: o objeto, ou null se
 * o artefato não o traz ou ele não é um objeto JSON. Nunca recusa o livro: o
 * portão decide só pelo livro, e quem quer o diário trata o null como falha.
 */
function lerDiarioDoArtefato(arquivos) {
  const abs = arquivos.get(ARQUIVO_DO_DIARIO);
  if (abs === undefined) return null;
  try {
    const d = JSON.parse(readFileSync(abs, "utf8"));
    return ehObjeto(d) ? d : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ os escritores

/**
 * Cada escritor do manifesto é um frota.yml DESTA versão na base, terminado e
 * criado ANTES do run do artefato. Qualquer um que não se confirme derruba o
 * artefato: proveniência que não se afirma inteira não vale.
 */
async function confirmarEscritores(
  rodarGh,
  escritores,
  runId,
  criadoEm,
  sha,
  ramo,
) {
  const ids = [...new Set(escritores.map((e) => e.runId))]
    .filter((id) => id !== runId)
    .sort((a, b) => a - b);
  const dentro = [];
  const fora = [];
  for (const id of ids) {
    let run;
    try {
      run = await lerApi(rodarGh, `repos/${REPO_DA_FROTA}/actions/runs/${id}`);
    } catch (e) {
      // run apagado (retenção): não se confirma. Qualquer outra falha é erro.
      if (/HTTP 404/.test(String(e?.message)))
        recusar("ESCRITOR_NAO_CONFIRMADO", { run: id });
      throw e;
    }
    // tentativa 1 = escritor normal; inteiro > 1 = Re-run depois de terminar, fora do
    // livro (ver o cabeçalho); o resto (ausente, 0, texto, 1.5) = recusa
    const reRun = Number.isSafeInteger(run?.run_attempt) && run.run_attempt > 1;
    if (
      !ehObjeto(run) ||
      run.id !== id ||
      !ehDaVersao(run, sha, ramo) ||
      run.status !== "completed" ||
      !(run.run_attempt === 1 || reRun) ||
      !(instante(run.created_at) < criadoEm)
    )
      recusar("ESCRITOR_NAO_CONFIRMADO", { run: id });
    (reRun ? fora : dentro).push(id);
  }
  return { dentro, fora };
}

// ------------------------------------------------------------ carregar

const LIVRO_SO_LEITURA = (livro) => ({
  listarRuns: (workflow, opcoes) => livro.listarRuns(workflow, opcoes),
  logDoRun: (id) => livro.logDoRun(id),
});

const apagarPastaPadrao = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // sobra a pasta temporária; a decisão do portão não depende dela
  }
};

/**
 * As pastas que ainda vivem (o livro v2 lê os logs delas quando o portão
 * pede): quem não chamou `liberar()` tem a pasta apagada quando o processo
 * sai. Um gancho só, por processo.
 */
const PASTAS_VIVAS = new Set();
let ganchoDeSaida = false;
function guardarPasta(liberar) {
  PASTAS_VIVAS.add(liberar);
  if (!ganchoDeSaida) {
    ganchoDeSaida = true;
    process.once("exit", () => {
      for (const l of [...PASTAS_VIVAS]) l();
    });
  }
}

/**
 * Acha o último frota.yml com sucesso desta versão, confere a origem e baixa o
 * livro. Devolve
 *   { valido: true, runId, runsDoLivro: [ids], foraDoLivro: [ids dos escritores
 *     que viraram re-run], livro: { listarRuns, logDoRun }, liberar }
 *   { valido: false, motivo, detalhe? }   — o livro não entra (ver o cabeçalho)
 * ou LANÇA o que não se leu (gh, JSON, lista, topo).
 * `liberar()` solta o livro e apaga a pasta baixada (idempotente): depois dela
 * o livro não lê mais os logs. Quem não a chama tem a pasta apagada na saída
 * do processo. `topoDoRamo(ramo)` e `arvoreIgual(a, b, caminhos)` são os de
 * dependenciasReais.
 */
export async function carregarLivroDaFrota(opcoes) {
  validarEntradas(opcoes ?? {});
  const {
    sha,
    ramo,
    rodarGh,
    topoDoRamo,
    arvoreIgual,
    relogio = { agora: () => Date.now() },
    criarPasta = () => mkdtempSync(path.join(os.tmpdir(), "frota-livro-")),
    apagarPasta = apagarPastaPadrao,
  } = opcoes;
  try {
    // 1. o run: o mais novo dos sucessos desta versão na base
    const lista = await lerPaginas(
      rodarGh,
      `repos/${REPO_DA_FROTA}/actions/workflows/frota.yml/runs?event=${EVENTO}&branch=${encodeURIComponent(ramo)}&head_sha=${sha}&status=success`,
      "workflow_runs",
    );
    // o que não se leu inteiro não decide qual é o último
    if (!lista.completa) recusar("LISTA_GRANDE_DEMAIS");
    const { run, criadoEm } = escolherRun(lista.itens, sha, ramo);

    // 2. o motor: a árvore da versão é a do topo da base, lido ao vivo
    const topo = String(await topoDoRamo(ramo)).trim();
    if (!RE_SHA.test(topo))
      throw new Error(`livro da frota: topo do ramo ${ramo} ilegível`);
    if (!(await arvoreIgual(sha, topo, [...CAMINHOS_DO_MOTOR_DA_FROTA])))
      recusar("MOTOR_DIFERENTE");

    // 3. o artefato do PRÓPRIO run
    const agora = relogio.agora();
    const nome = await escolherArtefato(rodarGh, run.id, sha, ramo, agora);

    // 4. baixa, confere e lê. A pasta VIVE enquanto a fonte viver (o livro lê
    // os logs dela); em qualquer recusa ou erro ela some na hora.
    const dir = criarPasta();
    let livro = null;
    let guardada = false;
    try {
      await rodarGh(
        [
          "run",
          "download",
          String(run.id),
          "--repo",
          REPO_DA_FROTA,
          "--name",
          nome,
          "--dir",
          dir,
        ],
        { timeout: 180_000 },
      );
      const { raiz, arquivos, manifesto: abs } = inventariarPasta(dir, nome);
      if (abs === null) recusar("MANIFESTO_ILEGIVEL");
      let manifesto;
      try {
        manifesto = lerManifesto(abs, { sha, runId: run.id });
      } catch (e) {
        if (
          e?.codigo === "MANIFESTO_ILEGIVEL" ||
          e?.codigo === "MANIFESTO_NAO_BATE"
        )
          recusar(e.codigo);
        throw e;
      }
      conferirArquivos(manifesto, arquivos);
      const { dentro: escritores, fora: foraDoLivro } =
        await confirmarEscritores(
          rodarGh,
          manifesto.escritores,
          run.id,
          criadoEm,
          sha,
          ramo,
        );
      try {
        livro = criarLivro({
          caminho: path.join(raiz, ARQUIVO_DO_LIVRO),
          relogio,
        });
      } catch (e) {
        if (e?.codigo === "LIVRO_ILEGIVEL") recusar("LIVRO_ILEGIVEL");
        throw e;
      }
      // a proveniência que o livro conta é a que o manifesto conta
      if (!mesmosEscritores(livro.escritores(), manifesto.escritores))
        recusar("ESCRITORES_NAO_BATEM");
      const liberar = () => {
        PASTAS_VIVAS.delete(liberar);
        livro.encerrar();
        apagarPasta(dir);
      };
      guardarPasta(liberar);
      guardada = true;
      return {
        valido: true,
        runId: run.id,
        runsDoLivro: [run.id, ...escritores],
        foraDoLivro,
        livro: LIVRO_SO_LEITURA(livro),
        liberar,
        // o diario.json que o manifesto acabou de provar (hash e bytes): quem
        // DISPARA o job (orquestrar-release, T10) o lê daqui, validado pelo
        // mesmo leitor, sem baixar o artefato duas vezes. O portão não o usa.
        diario: lerDiarioDoArtefato(arquivos),
      };
    } finally {
      if (!guardada) {
        livro?.encerrar();
        apagarPasta(dir);
      }
    }
  } catch (e) {
    if (e instanceof Recusa)
      return {
        valido: false,
        motivo: e.motivo,
        ...(e.detalhe ? { detalhe: e.detalhe } : {}),
      };
    throw e;
  }
}

// ------------------------------------------------------------ a fonte (o que o portão consome)

const LIVRO_VAZIO = {
  listarRuns: async () => [],
  logDoRun: async (id) => {
    throw Object.assign(
      new Error(`livro da frota: o run ${String(id)} não está no livro`),
      {
        codigo: "RUN_DESCONHECIDO",
      },
    );
  },
};

/** Uma linha para o humano: o livro entrou, ou por que não entrou. */
export function descreverLivroDaFrota(d) {
  if (d?.valido === true)
    return `livro da frota: juntado do frota.yml run ${d.runId} (${d.runsDoLivro.length - 1} escritor(es) anterior(es)${
      d.foraDoLivro?.length > 0
        ? `; ${d.foraDoLivro.length} re-executado(s) ficaram fora do livro e contam como apply sem loja`
        : ""
    })`;
  const onde =
    d?.detalhe && typeof d.detalhe === "object"
      ? ` ${JSON.stringify(d.detalhe)}`
      : "";
  return `livro da frota: NÃO juntado (${d?.motivo ?? "desconhecido"})${onde}: as provas do job não valem, só as de runs do GitHub`;
}

/**
 * A fonte de evidência do portão com o livro do último frota.yml: a evidência
 * combinada (T4) sobre o livro baixado (ou o livro VAZIO, se a origem não foi
 * provada: aí todo frota.yml conta como apply de fora). Mesma assinatura de
 * dependenciasReais().listarRuns/logDoRun. A leitura é preguiçosa e feita UMA
 * vez por processo (várias lojas e lotes dividem o download); falha de rede
 * não fica guardada (a próxima leitura tenta de novo), recusa fica.
 * Devolve { listarRuns, logDoRun, diagnostico }.
 */
export function criarFonteDaFrota({
  carregar = carregarLivroDaFrota,
  ...opcoes
} = {}) {
  validarEntradas(opcoes);
  const relogio = opcoes.relogio ?? { agora: () => Date.now() };
  let promessa = null;
  const preparar = () => {
    if (promessa === null) {
      const p = (async () => {
        const r = await carregar({ ...opcoes, relogio });
        // o diário não é diagnóstico: o portão guarda e imprime só o resto
        const { livro, liberar, diario: _diario, ...diagnostico } = r;
        const combinada = criarEvidenciaCombinada({
          livro: r.valido ? livro : LIVRO_VAZIO,
          sha: opcoes.sha,
          rodarGh: opcoes.rodarGh,
          relogio,
          runsDoLivro: r.valido ? r.runsDoLivro : [],
        });
        return { diagnostico, combinada, liberar };
      })();
      promessa = p;
      p.catch(() => {
        if (promessa === p) promessa = null;
      });
    }
    return promessa;
  };
  return {
    listarRuns: async (workflow, janela) =>
      (await preparar()).combinada.listarRuns(workflow, janela),
    logDoRun: async (id) => (await preparar()).combinada.logDoRun(id),
    diagnostico: async () => (await preparar()).diagnostico,
    /**
     * Solta o livro e apaga a pasta baixada (idempotente). Sem leitura feita
     * não há nada a soltar; depois dela os logs do livro não se leem mais.
     */
    liberar: async () => {
      if (promessa === null) return;
      let pronta;
      try {
        pronta = await promessa;
      } catch {
        return;
      }
      pronta.liberar?.();
    },
  };
}
