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
 * lido do disco passa pela mesma varredura.
 *
 * O DISCO: livro.json inteiro num temporário (fsync) + rename, como o diário;
 * a queda no meio deixa o livro anterior inteiro, e a memória só anda depois
 * do disco. Arquivo ausente = livro vazio (e ler não cria nada); arquivo que
 * não se lê ou fora do formato = erro LIVRO_ILEGIVEL, nunca livro vazio (um
 * livro vazio por engano apagaria a evidência de um apply).
 *
 * UM ESCRITOR POR ARQUIVO: o livro é da execução que o abriu (o job da frota);
 * duas instâncias escrevendo no mesmo arquivo perdem runs uma da outra.
 */

import * as fsNode from "node:fs";
import path from "node:path";
import {
  RUNS_LIDOS_POR_WORKFLOW,
  lerRunsEmFaixas,
} from "../publicar-release.mjs";
import { exigirSemSegredo } from "./diario.mjs";

export const VERSAO_DO_LIVRO = 1;
export const ARQUIVO_DO_LIVRO = "livro.json";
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

/** Erro com `codigo` (LIVRO_ILEGIVEL, RUN_DESCONHECIDO, RUN_EM_ANDAMENTO, RUN_JA_CONCLUIDO). */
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

/** O run inteiro (sem o log), cópia: quem recebe não mexe no livro. */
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

/** Um run lido do disco está inteiro e coerente? (texto do defeito, ou null) */
function defeitoDoRun(r) {
  if (!ehObjeto(r)) return "run não é objeto";
  if (!ehIdDoLivro(r.databaseId)) return `id ${r.databaseId} fora do livro`;
  if (!RE_WORKFLOW.test(String(r.workflow))) return "workflow inválido";
  if (typeof r.displayTitle !== "string" || r.displayTitle === "")
    return "título vazio";
  if (!RE_SHA.test(String(r.headSha))) return "headSha inválido";
  if (!inputsValidos(r.inputs)) return "inputs inválidos";
  if (!instanteValido(r.createdAt) || !instanteValido(r.updatedAt))
    return "horário inválido";
  if (r.status === "in_progress")
    return r.conclusion === "" && r.log === null
      ? null
      : "run em andamento com conclusão ou log";
  if (r.status === "completed")
    return CONCLUSOES.has(r.conclusion) && typeof r.log === "string"
      ? null
      : "run terminado sem conclusão ou log";
  return `status ${r.status} desconhecido`;
}

/** Grava `texto` em `destino` de uma vez: temporário com fsync + rename. */
function gravarInteiro(fs, destino, texto, temporario) {
  const fd = fs.openSync(temporario, "w");
  try {
    try {
      fs.writeSync(fd, texto);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporario, destino);
  } finally {
    // depois do rename o temporário já não existe; depois de uma falha, a sobra sai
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
  if (
    !ehObjeto(estado) ||
    estado.versao !== VERSAO_DO_LIVRO ||
    !Array.isArray(estado.runs)
  )
    throw recusa(
      "LIVRO_ILEGIVEL",
      `${caminho} não é um livro da versão ${VERSAO_DO_LIVRO}`,
    );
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

/**
 * Abre o livro em `caminho` (o arquivo pode não existir: livro vazio).
 * `relogio` = { agora() ms }; `fs` e `pid` existem só para os testes.
 * Devolve { registrar, concluir, listarRuns, logDoRun }.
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
  let estado = lerDoDisco(fs, caminho) ?? {
    versao: VERSAO_DO_LIVRO,
    runs: [],
  };
  let seq = 0;

  const agora = () => {
    const t = relogio.agora();
    if (!Number.isSafeInteger(t) || t < 0)
      throw new Error(`livro: relógio inválido (${String(t)})`);
    return t;
  };
  /** Grava `novo` (varrido) e só então ele passa a ser o livro. */
  const gravar = (novo) => {
    exigirSemSegredo(novo, "livro");
    fs.mkdirSync(path.dirname(caminho), { recursive: true });
    gravarInteiro(
      fs,
      caminho,
      `${JSON.stringify(novo, null, 2)}\n`,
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
        log: null,
      };
      const novo = structuredClone(estado);
      novo.runs.push(run);
      gravar(novo);
      return copia(run);
    },

    /** Termina o run `id` com `conclusion` (as do GitHub) e o `log` (texto). */
    concluir(id, { conclusion, log } = {}) {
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
      const novo = structuredClone(estado);
      const run = novo.runs.find((r) => r.databaseId === atual.databaseId);
      run.status = "completed";
      run.conclusion = conclusion;
      run.updatedAt = new Date(agora()).toISOString();
      run.log = log;
      gravar(novo);
      return copia(run);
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

    /** Mesma assinatura de dependenciasReais().logDoRun: (id) → Promise do log. */
    async logDoRun(id) {
      const r = acharRun(id);
      if (r.status !== "completed")
        throw recusa(
          "RUN_EM_ANDAMENTO",
          `run ${r.databaseId} ainda não terminou: o log só existe no fim`,
        );
      return r.log;
    },
  };
}
