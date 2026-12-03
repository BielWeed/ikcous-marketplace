/* eslint-disable security/detect-object-injection -- as chaves indexadas são as de listas fechadas deste arquivo (tipos, workflows, padrões dos inputs) ou de inputs já conferidos contra INPUTS_POR_WORKFLOW, nunca de entrada remota. */
/**
 * transporte-local.mjs — roda os passos de cada loja DENTRO do job da frota,
 * sem abrir run no GitHub (01/12/2026, tarefa T3 do
 * PLANO-E2-UM-DISPARO-POR-VERSAO-01-12; interface na §4 da
 * SPEC-T6-FROTA-NO-JOB-01-12, com o REDESENHO de 02/12).
 *
 * POR QUE EXISTE: a loja.mjs dispara cada passo (conferir, aplicar, publicar
 * functions) por `dispararRun` e espera por `esperarRun`, e as duas só sabem
 * falar com a API do GitHub. Este transporte responde a MESMA conversa — o
 * `api({metodo, caminho, corpo})` do apiPeloGh e o `lerRun(id)` do
 * lerRunPeloGh —, só que cada "run" é um processo filho no próprio runner,
 * registrado como run VIRTUAL no livro (livro.mjs). A loja.mjs fica intacta.
 *
 * O DISPATCH (POST repos/<REPO_DA_FROTA>/actions/workflows/<wf>/dispatches).
 * Recusa com 422 — nada registrado, nada disparado; o dispararRun lê como
 * RECUSADO — quando:
 *   - o workflow não é de WORKFLOWS_DO_TRANSPORTE (nunca rodar-na-nuvem, nunca
 *     o deploy do front);
 *   - o `ref` não é o ramo do job, ou o `expected_sha` não é o sha do job;
 *   - vem input fora de INPUTS_POR_WORKFLOW (o `permitir_reaplicar` do apply
 *     nunca passa), falta o obrigatório do YAML, ou algum tem cara de segredo;
 *   - `lojas.cjs validar <projeto> --assinante` falha (loja desconhecida ou
 *     legado), no próprio processo e com o mesmo cadastro;
 *   - o ref da loja está em REFS_NUNCA_TOCADAS — IKCOUS, Savy e as três lojas
 *     de teste, por REF: vale mesmo que alguém troque o segredo delas para o
 *     da org ou as cadastre com outro nome (B5 do redesenho de 02/12);
 *   - o segredo da loja não é o da org (TOKEN_FORA_DA_ORG): o filho só recebe
 *     o token da org, então loja com segredo próprio não roda aqui.
 * Passou: `livro.registrar` (o run nasce in_progress, título = o run-name do
 * YAML, headSha = o sha do job), o filho parte e a resposta é 200
 * `{workflow_run_id, run_url: null, html_url: null}`.
 *
 * OS FILHOS são o MESMO arquivo que o YAML roda, da raiz do checkout:
 *   conferir-banco-da-loja.yml  node scripts/publicacao/conferir-banco.cjs
 *   aplicar-migrations.yml      node scripts/publicacao/aplicar-migrations.cjs
 *   publicar-functions.yml      bash scripts/publicacao/publicar-functions-da-loja.sh loja
 * — nunca `supabase functions deploy` cru (B1). O ambiente de cada um é
 * montado do ZERO por ambienteDoFilho, com chaves exatas: PATH e HOME do job,
 * o token da org pelo nome que o script lê e as entradas do passo. Nada mais
 * do ambiente do job chega ao filho: nem GH_TOKEN, nem
 * CONFERIR_BANCO_API_BASE, nem o GITHUB_STEP_SUMMARY do job — o de cada filho
 * é `passos/<id>/resumo-do-passo.md` (o "No ar ANTES" das functions, âncora
 * do desfazer), ecoado no log do job quando o filho termina.
 *
 * O DEPLOY DAS FUNCTIONS empacota pelo Docker da CLI (T0: 5 em voo enchem os
 * 2 núcleos). Por isso: um semáforo (`deploysEmParalelo`, padrão 5, teto 10)
 * só para os filhos de functions — o deploy que não cabe fica registrado,
 * em andamento, esperando vaga —, e cada deploy ganha uma pasta de trabalho
 * PRÓPRIA (`passos/<id>/workdir`, com cópia de supabase/config.toml e
 * supabase/functions/), apontada por SUPABASE_WORKDIR: o `--workdir` da CLI
 * 3.x pelo ambiente (o .sh não recebe flag; a CLI lê a variável "exatamente
 * como dada, sem procurar nos diretórios acima"). Dois deploys juntos nunca
 * escrevem na mesma supabase/.temp.
 *
 * PRAZO por etapa (A5), contado do DISPARO (o registrar; a espera na fila
 * do semáforo está dentro dele) e, no pior caso, 1 min abaixo do de
 * esperar.mjs — assim o transporte conclui antes de o esperarRun desistir:
 * conferir 10, aplicar 25, functions 20 min, e nas functions pelo menos 60 s
 * por function pedida (no máximo as 13 da lista fechada; mais = 422). Deploy
 * que ainda esperava vaga conclui `timed_out` sem partir. Filho vivo: SIGKILL
 * no GRUPO de processos do filho (ele
 * parte com `detached: true`, líder do próprio grupo; o bash e a CLI morrem
 * juntos) e o run conclui `timed_out`.
 *
 * A CONCLUSÃO sai do código de saída (0 = success, o resto = failure). O log
 * (stdout+stderr) vai inteiro para `livro.concluir`. Se ele passar de
 * `limiteDoLog`, contiver o VALOR do token da org, ou o livro o recusar (a
 * varredura de segredo, ou qualquer outro motivo), o run conclui `failure`
 * com o log saneado "log recusado: <motivo>" — nunca fica in_progress porque
 * o filho morreu. As exceções são do APLICAR, e todas pela mesma razão: o
 * banco pode ter mudado, e `failure`/`timed_out` seriam lidos como FALHOU
 * ("não deu certo"). Elas ficam EM ANDAMENTO no livro e a T6 as resolve pela
 * atomicidade do ledger (D11): o filho morto pelo `encerrar` (decisão da hub,
 * 02/12), o apply morto pelo prazo e o que sai por um sinal que não foi nosso
 * (revisão Opus de 02/12: a Management API segue a transação no servidor
 * depois do SIGKILL do cliente) e — T6w, 01/12 — o apply que SAIU COM 0 (o
 * banco já mudou) cujo log é grande demais, tem segredo ou o livro recusa: o
 * motivo vai ao log do job (`deixarIncerto`), nunca o conteúdo do log. O mesmo
 * vale (T6w-b) para o apply cujo filho emitiu o evento 'error' e depois fechou
 * com 0: o processo saiu com 0, então o banco pode ter mudado. O apply que sai
 * com código != 0 segue `failure`, como o conferir e as functions (também com
 * 'error').
 *
 * O `lerRun` espera até 15 s o filho terminar antes de responder (o
 * esperarRun consulta a cada 20 s: sem isso cada passo somaria 20 s). Id que
 * não foi disparado por ESTE transporte (desconhecido, ou restaurado do livro
 * de um job anterior) lança com `status: 404`: vira INCERTO/API_RECUSOU na
 * hora, nunca uma espera até o prazo.
 *
 * O que este arquivo NÃO faz: mudar o livro (o `logs/<id>.log` com sha256 no
 * índice é do livro.mjs desde a T6a; o teto de 1 MiB dele recusa com
 * LOG_GRANDE_DEMAIS, que cai no "log recusado" acima), escrever
 * `logs/<id>.log` por conta própria ou sem varredura, repetir passo,
 * promover, publicar o front, ou ler o token do ambiente (quem lê é a T6, uma
 * vez, e passa o VALOR em `tokenDaOrg`; ele nunca vai a mensagem nenhuma).
 */

import { Buffer } from "node:buffer";
import { spawn as spawnReal } from "node:child_process";
import * as fsNode from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { REFS_DE_LOJA_DE_TESTE } from "../publicar-release.mjs";
import { exigirSemSegredo } from "./diario.mjs";
import { INPUTS_POR_WORKFLOW, REPO_DA_FROTA } from "./disparar.mjs";
import { PRAZOS_POR_ETAPA_MS, RELOGIO_REAL } from "./esperar.mjs";

const require = createRequire(import.meta.url);
const lojasCjs = require("../lojas.cjs");
const orgCentralCjs = require("../org-central.cjs");

const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const FUNCTIONS = "publicar-functions.yml";

/** Os únicos workflows que o transporte local roda: o banco e as functions. */
export const WORKFLOWS_DO_TRANSPORTE = Object.freeze([
  CONFERIR,
  APLICAR,
  FUNCTIONS,
]);

/** O tipo do filho de cada workflow (as chaves de ENTRADAS_DO_FILHO). */
const TIPO_DO_WORKFLOW = Object.freeze({
  [CONFERIR]: "conferir",
  [APLICAR]: "aplicar",
  [FUNCTIONS]: "functions",
});

/** O comando de cada tipo: o MESMO arquivo que o `run:` do YAML chama. */
const COMANDO_DO_TIPO = Object.freeze({
  conferir: Object.freeze(["node", ["scripts/publicacao/conferir-banco.cjs"]]),
  aplicar: Object.freeze([
    "node",
    ["scripts/publicacao/aplicar-migrations.cjs"],
  ]),
  functions: Object.freeze([
    "bash",
    ["scripts/publicacao/publicar-functions-da-loja.sh", "loja"],
  ]),
});

/**
 * Os padrões dos inputs no `workflow_dispatch` de cada YAML: input ausente vale
 * o padrão, como no GitHub (o `${{ inputs.x }}` do run-name e do `env:`).
 */
const PADROES_DOS_INPUTS = Object.freeze({
  [CONFERIR]: Object.freeze({
    consulta: "backups",
    projeto: "loja",
    expected_sha: "",
    gravar_ledger: "nao",
    confirmar: "",
  }),
  [APLICAR]: Object.freeze({
    migracoes: "",
    projeto: "loja",
    expected_sha: "",
  }),
  [FUNCTIONS]: Object.freeze({
    projeto: "ikcous-publicada",
    expected_sha: "",
  }),
});

/** `required: true` SEM padrão no YAML: o GitHub recusa o dispatch sem ele. */
const INPUTS_OBRIGATORIOS = Object.freeze({
  [CONFERIR]: Object.freeze([]),
  [APLICAR]: Object.freeze([]),
  [FUNCTIONS]: Object.freeze(["functions"]),
});

/**
 * As lojas que o job da frota NUNCA toca, por REF do projeto Supabase (B5 do
 * redesenho de 02/12; a T6d reusa esta lista — uma fonte só). IKCOUS e Savy
 * têm passos próprios; Almeida, Brand Meliz e Space são lojas de TESTE
 * (decisão do dono de 03/10/2026, fora da política desde c5eb0197a de
 * 16/10/2026 — os refs vêm do politica.json de antes daquele commit). O ref
 * vale mesmo com o segredo trocado para o da org ou com outro nome no
 * cadastro. É a ÚNICA régua: o filtro por nome saiu em 02/12/2026 (uma
 * cliente real chamada "Almeida Modas" era barrada por ele). Os três refs de
 * teste moram em REFS_DE_LOJA_DE_TESTE (publicar-release.mjs, onde
 * `ehLojaDeTeste` os lê); aqui eles se juntam à IKCOUS e à Savy.
 */
export const REFS_NUNCA_TOCADAS = Object.freeze({
  cafkrminfnokvgjqtkle: "IKCOUS",
  gnjsrucsmjkajijrakzr: "Savy",
  ...REFS_DE_LOJA_DE_TESTE,
});

/**
 * Prazo de cada etapa, do DISPARO (A5). No pior caso, MARGEM_ATE_O_ESPERAR_MS
 * abaixo do de esperar.mjs (15/30/25 min), para o transporte concluir antes de
 * o esperarRun desistir.
 */
export const PRAZOS_DO_TRANSPORTE_MS = Object.freeze({
  conferir: 10 * 60_000,
  aplicar: 25 * 60_000,
  functions: 20 * 60_000,
});
/** T0 (01/12): com 10 em voo uma function levou até 7 s; 60 s não dispara por contenção. */
export const PRAZO_MINIMO_POR_FUNCTION_MS = 60_000;
/** T0: a CPU de 2 núcleos enche com ~5 empacotamentos; acima de 10 não ganha nada. */
export const DEPLOYS_EM_PARALELO_PADRAO = 5;
export const DEPLOYS_EM_PARALELO_TETO = 10;
/** D1 da spec: 1 MiB de log por run virtual. */
export const LIMITE_DO_LOG_PADRAO = 1024 * 1024;
/** O lerRun espera o filho por até isto (o esperarRun consulta a cada 20 s). */
export const ESPERA_DO_LERRUN_MS = 15_000;
/** Depois do SIGKILL do encerrar, quanto se espera o filho fechar. */
const ESPERA_DEPOIS_DO_KILL_MS = 10_000;
/** "cobranca" no publicar-functions são as cinco financeiras. */
const FUNCTIONS_DA_COBRANCA = 5;
/**
 * A lista fechada da loja assinante no publicar-functions-da-loja.sh: as cinco
 * financeiras e as oito nomeadas (o teste confere contra o `case` do .sh).
 */
export const MAXIMO_DE_FUNCTIONS_POR_DEPLOY = 13;
/**
 * Quanto o prazo do transporte fica, no pior caso, abaixo do de esperar.mjs:
 * o lerRun espera 15 s e o esperarRun consulta a cada 20 s — o run tem de já
 * estar concluído quando o esperarRun fizer a última consulta.
 */
const MARGEM_ATE_O_ESPERAR_MS = 60_000;

/** As chaves do ambiente do job que todo filho herda (e só estas). */
export const AMBIENTE_BASE_DO_FILHO = Object.freeze(["PATH", "HOME"]);

/**
 * As entradas de cada tipo de filho — o `env:` do passo do YAML, sem o token
 * (que entra pelo nome que o script lê). `cli` é o das leituras que a própria
 * T6 faz pela CLI (ledger, functions list, download, secrets list): só o token.
 */
export const ENTRADAS_DO_FILHO = Object.freeze({
  conferir: Object.freeze([
    "PROJETO",
    "CONSULTA",
    "GITHUB_SHA",
    "GITHUB_STEP_SUMMARY",
  ]),
  aplicar: Object.freeze([
    "PROJETO",
    "MIGRACOES",
    "PERMITIR_REAPLICAR",
    "GITHUB_STEP_SUMMARY",
  ]),
  functions: Object.freeze([
    "PROJETO",
    "PEDIDAS",
    "EXPECTED_SHA",
    "GITHUB_SHA",
    "GITHUB_STEP_SUMMARY",
    "SUPABASE_WORKDIR",
  ]),
  cli: Object.freeze([]),
});

/** O NOME do segredo da org (org-central.json): o que o cadastro dá às lojas da org. */
const segredoDaOrgCentral = () =>
  orgCentralCjs.carregarOrgCentral().segredoDoGitHub;

/**
 * O nome da variável do token em cada tipo: conferir-banco.cjs e
 * aplicar-migrations.cjs leem `process.env[loja.segredoDoToken]` (= o segredo
 * da org); o .sh das functions e a CLI leem SUPABASE_ACCESS_TOKEN.
 */
const nomeDoToken = (tipo) =>
  tipo === "conferir" || tipo === "aplicar"
    ? segredoDaOrgCentral()
    : "SUPABASE_ACCESS_TOKEN";

function exigirToken(token) {
  if (typeof token !== "string" || !/^[\x21-\x7e]{8,}$/.test(token))
    throw new Error(
      "transporte-local: token da org ausente ou fora do formato (texto sem espaço nem quebra de linha)",
    );
}

/**
 * O ambiente EXATO do filho do `tipo` (conferir, aplicar, functions, cli):
 * PATH e HOME de `base` (o ambiente do job), o token da org pelo nome que o
 * script lê, e as `entradas` — exatamente as de ENTRADAS_DO_FILHO[tipo], nem
 * uma a mais, nem uma a menos. Montado do zero: nada mais de `base` passa.
 */
export function ambienteDoFilho(
  tipo,
  { tokenDaOrg, entradas = {}, base = process.env } = {},
) {
  if (!Object.hasOwn(ENTRADAS_DO_FILHO, String(tipo)))
    throw new Error(
      `ambienteDoFilho: tipo desconhecido ${JSON.stringify(tipo)} (${Object.keys(ENTRADAS_DO_FILHO).join(", ")})`,
    );
  exigirToken(tokenDaOrg);
  if (entradas === null || typeof entradas !== "object")
    throw new Error("ambienteDoFilho: entradas precisa ser um objeto");
  const aceitas = ENTRADAS_DO_FILHO[tipo];
  for (const k of Object.keys(entradas))
    if (!aceitas.includes(k))
      throw new Error(
        `ambienteDoFilho: a entrada ${k} não é do filho ${tipo} (${aceitas.join(", ") || "nenhuma"})`,
      );
  const env = {};
  for (const k of AMBIENTE_BASE_DO_FILHO) {
    const v = base?.[k];
    if (typeof v !== "string" || v === "")
      throw new Error(`ambienteDoFilho: ${k} ausente no ambiente do job`);
    env[k] = v;
  }
  env[nomeDoToken(tipo)] = tokenDaOrg;
  for (const k of aceitas) {
    const v = entradas[k];
    if (typeof v !== "string")
      throw new Error(`ambienteDoFilho: falta a entrada ${k} do filho ${tipo}`);
    if (/[\0\r\n]/.test(v))
      throw new Error(`ambienteDoFilho: a entrada ${k} tem quebra de linha`);
    env[k] = v;
  }
  return env;
}

/** Os inputs efetivos: o que veio, e o padrão do YAML no que faltou. */
const efetivos = (workflow, inputs) => ({
  ...PADROES_DOS_INPUTS[workflow],
  ...inputs,
});

/**
 * O título do run: o `run-name` do YAML de cada workflow, com os padrões do
 * workflow_dispatch no input ausente. A T9 usa o mesmo.
 */
export function tituloDoRun(workflow, inputs = {}) {
  if (!WORKFLOWS_DO_TRANSPORTE.includes(workflow))
    throw new Error(
      `tituloDoRun: workflow fora do transporte local: ${String(workflow)}`,
    );
  const i = efetivos(workflow, inputs ?? {});
  if (workflow === CONFERIR) return `conferir ${i.consulta} em ${i.projeto}`;
  if (workflow === APLICAR) return `aplicar em ${i.projeto}: ${i.migracoes}`;
  return `publicar functions em ${i.projeto}: ${i.functions ?? ""}`;
}

/** Quantas functions o pedido tem (o prazo é pelo menos 60 s por function). */
function quantasFunctions(pedidas) {
  const texto = String(pedidas ?? "").trim();
  if (texto.replace(/\s+/g, "") === "cobranca") return FUNCTIONS_DA_COBRANCA;
  return new Set(texto.split(/[\s,]+/).filter(Boolean)).size;
}

/** SIGKILL no GRUPO do filho (ele é o líder: partiu com `detached: true`). */
function matarGrupoReal(pid, sinal) {
  try {
    process.kill(-pid, sinal);
  } catch (e) {
    if (e?.code !== "ESRCH") throw e;
  }
}

const ecoReal = (texto) =>
  process.stdout.write(texto.endsWith("\n") ? texto : `${texto}\n`);

const resposta = (status, corpo) => ({ status, headers: new Map(), corpo });
const recusar = (message) => resposta(422, { message });
const NAO_ACHADO = () => resposta(404, { message: "Not Found" });

/**
 * Monta o transporte. `livro` = criarLivro (registrar, concluir); `relogio` =
 * { agora(), dormir(ms), agendar?(ms, fn) → cancelar } (sem `agendar`, o
 * setTimeout de verdade); `spawn` = o do node:child_process. Opcionais para
 * os testes: `cadastro` (lojas.cjs), `ambienteBase` (o ambiente do job),
 * `matarGrupo(pid, sinal)`, `eco(texto)` (o log do job), `fs`.
 */
export function criarTransporteLocal({
  sha,
  ramo,
  raizDoRepo,
  pasta,
  livro,
  tokenDaOrg,
  relogio = RELOGIO_REAL,
  spawn = spawnReal,
  prazosPorEtapa = PRAZOS_DO_TRANSPORTE_MS,
  deploysEmParalelo = DEPLOYS_EM_PARALELO_PADRAO,
  limiteDoLog = LIMITE_DO_LOG_PADRAO,
  cadastro = lojasCjs.carregarLojas(),
  ambienteBase = process.env,
  matarGrupo = matarGrupoReal,
  eco = ecoReal,
  fs = fsNode,
} = {}) {
  const exigir = (cond, msg) => {
    if (!cond) throw new Error(`criarTransporteLocal: ${msg}`);
  };
  exigir(/^[0-9a-f]{40}$/.test(String(sha)), "sha inválido (40 hex)");
  exigir(typeof ramo === "string" && ramo !== "", "ramo ausente");
  exigir(
    typeof raizDoRepo === "string" && raizDoRepo !== "",
    "raizDoRepo ausente",
  );
  exigir(typeof pasta === "string" && pasta !== "", "pasta ausente");
  exigir(
    typeof livro?.registrar === "function" &&
      typeof livro?.concluir === "function",
    "livro sem registrar/concluir",
  );
  exigirToken(tokenDaOrg);
  exigir(typeof relogio?.agora === "function", "relógio sem agora()");
  exigir(typeof spawn === "function", "spawn ausente");
  exigir(typeof matarGrupo === "function", "matarGrupo ausente");
  exigir(typeof eco === "function", "eco ausente");
  for (const etapa of Object.keys(PRAZOS_POR_ETAPA_MS)) {
    const p = prazosPorEtapa?.[etapa];
    // o pior caso: nas functions, a lista fechada inteira a 60 s cada; o prazo
    // conta do disparo, então a fila do semáforo já está dentro dele
    const pior =
      etapa === "functions"
        ? Math.max(
            p,
            MAXIMO_DE_FUNCTIONS_POR_DEPLOY * PRAZO_MINIMO_POR_FUNCTION_MS,
          )
        : p;
    exigir(
      Number.isFinite(p) &&
        p > 0 &&
        pior + MARGEM_ATE_O_ESPERAR_MS <= PRAZOS_POR_ETAPA_MS[etapa],
      `prazo de ${etapa} precisa ser positivo e, no pior caso, ${MARGEM_ATE_O_ESPERAR_MS} ms abaixo do de esperar.mjs (${PRAZOS_POR_ETAPA_MS[etapa]} ms): ${String(p)}`,
    );
  }
  exigir(
    Number.isInteger(deploysEmParalelo) &&
      deploysEmParalelo >= 1 &&
      deploysEmParalelo <= DEPLOYS_EM_PARALELO_TETO,
    `deploysEmParalelo precisa ser inteiro de 1 a ${DEPLOYS_EM_PARALELO_TETO}: ${String(deploysEmParalelo)}`,
  );
  exigir(
    Number.isSafeInteger(limiteDoLog) && limiteDoLog > 0,
    `limiteDoLog precisa ser inteiro positivo: ${String(limiteDoLog)}`,
  );
  const segredoDaOrg = segredoDaOrgCentral();
  const agendar =
    typeof relogio.agendar === "function"
      ? (ms, fn) => relogio.agendar(ms, fn)
      : (ms, fn) => {
          const h = setTimeout(fn, ms);
          return () => clearTimeout(h);
        };
  /** Só os caminhos do repositório da frota; o resto é 404. */
  const PREFIXO = `repos/${REPO_DA_FROTA}/actions/`;

  /** id → o estado de cada run disparado por ESTE transporte. */
  const runs = new Map();
  /** Os deploys de functions esperando vaga no semáforo. */
  const fila = [];
  let deploysAtivos = 0;
  let fechado = false;
  let motivoDoFechamento = "";

  /** Espera `promessa` por até `ms` (o timer sai quando ela resolve). */
  const esperarAte = (promessa, ms) =>
    new Promise((ok) => {
      let cancelar = () => {};
      const fim = () => {
        cancelar();
        ok();
      };
      cancelar = agendar(ms, fim);
      promessa.then(fim, fim);
    });

  /** Promessa que resolve quando o run deixa de ter filho vivo ou fila. */
  const terminou = (e) =>
    e.terminou ? Promise.resolve() : new Promise((ok) => e.esperas.push(ok));
  const marcarTerminado = (e) => {
    e.terminou = true;
    for (const ok of e.esperas.splice(0)) ok();
  };

  /** Por que este dispatch não roda aqui? (texto da recusa, ou null) */
  function motivoDaRecusa(workflow, corpo) {
    if (!WORKFLOWS_DO_TRANSPORTE.includes(workflow))
      return `workflow fora do transporte local: ${lojasCjs.textoSeguro(workflow)} (só ${WORKFLOWS_DO_TRANSPORTE.join(", ")})`;
    if (corpo === null || typeof corpo !== "object" || Array.isArray(corpo))
      return "corpo do dispatch inválido";
    if (corpo.ref !== ramo)
      return `ref ${lojasCjs.textoSeguro(corpo.ref)} diferente do ramo do job (${ramo})`;
    const inputs = corpo.inputs ?? {};
    if (inputs === null || typeof inputs !== "object" || Array.isArray(inputs))
      return "inputs inválidos: precisa ser um objeto";
    const aceitos = INPUTS_POR_WORKFLOW[workflow];
    for (const [k, v] of Object.entries(inputs)) {
      if (!aceitos.includes(k))
        return `o input ${lojasCjs.textoSeguro(k)} não é dos que o transporte manda ao ${workflow} (${aceitos.join(", ")})`;
      if (typeof v !== "string")
        return `o input ${lojasCjs.textoSeguro(k)} precisa ser texto`;
    }
    for (const k of INPUTS_OBRIGATORIOS[workflow])
      if (typeof inputs[k] !== "string" || inputs[k].trim() === "")
        return `falta o input obrigatório ${k} do ${workflow}`;
    if (workflow === FUNCTIONS) {
      const n = quantasFunctions(inputs.functions);
      if (n > MAXIMO_DE_FUNCTIONS_POR_DEPLOY)
        return `o publicar-functions pede ${n} functions; o máximo é ${MAXIMO_DE_FUNCTIONS_POR_DEPLOY} (a lista fechada da loja assinante)`;
    }
    if (inputs.expected_sha !== sha)
      return `expected_sha ${lojasCjs.textoSeguro(inputs.expected_sha, 40)} diferente do sha do job (${sha})`;
    try {
      exigirSemSegredo(
        { inputs, titulo: tituloDoRun(workflow, inputs) },
        "dispatch",
      );
    } catch (e) {
      return `input com cara de segredo: ${String(e?.message ?? e).slice(0, 200)}`;
    }
    const { projeto } = efetivos(workflow, inputs);
    const erros = [];
    const codigo = lojasCjs.cli(["validar", projeto, "--assinante"], {
      saida: { out: () => {}, err: (m) => erros.push(String(m)) },
      cadastro,
      env: {},
    });
    if (codigo !== 0)
      return `lojas.cjs validar ${lojasCjs.textoSeguro(projeto)} falhou: ${erros
        .join(" ")
        .replace(/^::error::/, "")
        .slice(0, 300)}`;
    const loja = lojasCjs.lojaDoProjeto(projeto, cadastro);
    for (const ref of new Set([loja.ref, loja.refDasFunctions]))
      if (Object.hasOwn(REFS_NUNCA_TOCADAS, ref))
        return `${projeto} é ${REFS_NUNCA_TOCADAS[ref]} (ref ${ref}, na lista fixa): o job da frota nunca a toca`;
    if (loja.segredoDoToken !== segredoDaOrg)
      return `TOKEN_FORA_DA_ORG: ${projeto} usa o segredo ${loja.segredoDoToken}, não o da org (${segredoDaOrg}); o filho só recebe o token da org`;
    return null;
  }

  /** O run para quem lê: o formato do `gh run view --json` do lerRunPeloGh. */
  const formatoDoLerRun = (r) => ({
    databaseId: r.databaseId,
    status: r.status,
    conclusion: r.conclusion,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    headSha: r.headSha,
    displayTitle: r.displayTitle,
    url: null,
  });

  /** Tira do texto o valor do token (defesa: ele nunca vai a mensagem). */
  const semToken = (texto) => String(texto).split(tokenDaOrg).join("[token]");

  /**
   * O apply saiu com 0 mas o log não pôde ser guardado (grande demais, com
   * segredo, ou o livro o recusou): o banco JÁ mudou, então concluir `failure`
   * diria o contrário do que houve. O run fica EM ANDAMENTO (o esperarRun lê
   * INCERTO/PRAZO e a T6 resolve pelo ledger, D11). O motivo vai ao log do
   * job; o conteúdo do log nunca vai a lugar nenhum (T6w).
   */
  function deixarIncerto(e, motivo) {
    eco(
      `transporte-local: o apply do run ${e.id} saiu com código 0 (o banco pode ter mudado) mas o log não foi guardado — ${semToken(motivo).slice(0, 300)}; o run fica EM ANDAMENTO no livro: resolver pelo ledger da loja (D11)`,
    );
  }

  /**
   * Conclui o run no livro. Log grande demais, com o valor do token, ou que o
   * livro recusa: `failure` com "log recusado: <motivo>". Se nem isso o livro
   * aceita, a memória fica `failure` (o livro em disco segue in_progress e a
   * restauração o lê como INCERTO: falha fechada) e o job é avisado.
   * Exceção (T6w, `bancoMudou`): o apply que saiu com 0 nunca conclui
   * `failure` por causa do log — fica EM ANDAMENTO (deixarIncerto).
   */
  function concluir(e, conclusion, log, { bancoMudou = false } = {}) {
    let motivo = null;
    if (e.bytes > limiteDoLog)
      motivo = `o log tem ${e.bytes} bytes, acima do limite de ${limiteDoLog}`;
    else if (log.includes(tokenDaOrg))
      motivo = "o log tem o valor do token da org";
    if (motivo && bancoMudou) {
      deixarIncerto(e, motivo);
      return;
    }
    const tentar = (c, l) => {
      e.run = livro.concluir(e.id, { conclusion: c, log: l });
    };
    try {
      if (motivo) tentar("failure", `log recusado: ${motivo}`);
      else tentar(conclusion, log);
    } catch (erro) {
      const msg = semToken(String(erro?.message ?? erro)).slice(0, 300);
      if (bancoMudou) {
        deixarIncerto(e, `o livro recusou a conclusão: ${msg}`);
        return;
      }
      try {
        tentar("failure", `log recusado: ${msg}`);
      } catch (erro2) {
        e.run = {
          ...e.run,
          status: "completed",
          conclusion: "failure",
          updatedAt: new Date(relogio.agora()).toISOString(),
        };
        eco(
          `transporte-local: o livro recusou a conclusão do run ${e.id} (${semToken(String(erro2?.message ?? erro2)).slice(0, 200)}); ele segue em andamento no disco`,
        );
      }
    }
  }

  /** Guarda o pedaço de saída (até o limite + 1 byte; o total sempre conta). */
  function coletar(e, pedaco) {
    if (e.fechou) return;
    const buf = Buffer.from(pedaco);
    e.bytes += buf.length;
    const cabe = limiteDoLog + 1 - e.guardados;
    if (cabe > 0) {
      const parte = buf.length > cabe ? buf.subarray(0, cabe) : buf;
      e.partes.push(parte);
      e.guardados += parte.length;
    }
  }

  /** Ecoa no log do job o resumo do passo (o "No ar ANTES" e o publicado). */
  function ecoarResumo(e) {
    let texto;
    try {
      texto = fs.readFileSync(e.resumo, "utf8");
    } catch {
      return;
    }
    if (texto.trim() === "") return;
    try {
      if (texto.includes(tokenDaOrg)) throw new Error("tem o valor do token");
      exigirSemSegredo({ texto }, "resumo do passo");
    } catch (erro) {
      eco(
        `--- resumo do passo ${e.id} não ecoado: ${semToken(String(erro?.message ?? erro)).slice(0, 200)} ---`,
      );
      return;
    }
    eco(`--- resumo do passo ${e.id} (${e.run.displayTitle}) ---\n${texto}`);
  }

  /** Libera buffers de saída, referência ao filho e o workdir (best-effort). */
  function liberarRecursosDoRun(e) {
    e.partes.length = 0;
    e.filho = null;
    try {
      fs.rmSync?.(e.workdir, { recursive: true, force: true });
    } catch {
      /* limpeza best-effort: erro de disco (ex.: EBUSY) não derruba o fechamento */
    }
  }

  /** O filho fechou (ou nem partiu): libera a vaga, ecoa, conclui. */
  function aoFechar(e, { codigo = null, sinal = null } = {}) {
    if (e.fechou) return;
    e.fechou = true;
    if (e.vivo) e.vivo = false;
    e.cancelarPrazo?.();
    if (e.contaNoSemaforo) {
      e.contaNoSemaforo = false;
      deploysAtivos -= 1;
      puxarDaFila();
    }
    ecoarResumo(e);
    // O apply morto no meio — pelo NOSSO prazo, ou por um sinal que não foi
    // nosso — pode ter gravado: a Management API segue a transação no
    // servidor depois do SIGKILL do cliente, e o ledger vai na mesma
    // transação. Nunca `timed_out`/`failure` (o esperarRun leria FALHOU, "não
    // deu certo"): fica EM ANDAMENTO, o esperarRun dá INCERTO/PRAZO e a T6
    // resolve pelo ledger (D11) — a mesma decisão do apply morto pelo encerrar.
    if (e.tipo === "aplicar" && (e.motivoDoKill === "prazo" || sinal))
      e.deixarEmAndamento = true;
    if (e.deixarEmAndamento)
      eco(
        `transporte-local: o apply do run ${e.id} morreu (${e.motivoDoKill ?? `sinal ${String(sinal)}`}) e fica EM ANDAMENTO no livro: pode ter gravado; resolver pelo ledger da loja (D11)`,
      );
    else if (e.erro && e.tipo === "aplicar" && codigo === 0 && !sinal)
      // T6w-b: o 'error' do filho seguido de um close com 0 — o processo
      // SAIU com 0, o banco pode ter mudado: o mesmo caso do log recusado
      deixarIncerto(
        e,
        `o filho emitiu o evento 'error' (${e.erro}) antes de fechar com 0`,
      );
    else {
      let conclusion;
      let nota = "";
      if (e.motivoDoKill === "prazo") {
        conclusion = "timed_out";
        nota = `prazo de ${Math.round(e.prazoMs / 1000)} s vencido: o grupo de processos do filho foi morto (SIGKILL)`;
      } else if (e.motivoDoKill === "encerrar") {
        conclusion = "cancelled";
        nota = `transporte encerrado (${motivoDoFechamento}): o grupo de processos do filho foi morto (SIGKILL)`;
      } else if (e.erro) {
        conclusion = "failure";
        nota = `o filho falhou: ${e.erro}`;
      } else if (codigo === 0 && !sinal) {
        conclusion = "success";
      } else {
        conclusion = "failure";
        nota = `o filho saiu com ${sinal ? `o sinal ${sinal}` : `o código ${String(codigo)}`}`;
      }
      const log =
        Buffer.concat(e.partes).toString("utf8") +
        (nota ? `\n[transporte-local] ${nota}\n` : "");
      // saída 0 do apply = o banco já mudou (T6w): o log recusado não o faz failure
      concluir(e, conclusion, log, {
        bancoMudou: e.tipo === "aplicar" && conclusion === "success",
      });
    }
    liberarRecursosDoRun(e);
    marcarTerminado(e);
  }

  /** O passo morre antes de o filho partir (pasta, cópia, spawn): failure. */
  function falharAntes(e, mensagem) {
    e.erro = semToken(mensagem).slice(0, 300);
    aoFechar(e, {});
  }

  function matar(e, motivo) {
    e.motivoDoKill = motivo;
    try {
      matarGrupo(e.filho.pid, "SIGKILL");
    } catch {
      try {
        e.filho.kill?.("SIGKILL");
      } catch {
        /* o filho já não existe */
      }
    }
  }

  /** As entradas do filho de cada tipo (o `env:` do passo do YAML). */
  function entradasDo(e) {
    const i = efetivos(e.workflow, e.inputs);
    if (e.tipo === "conferir")
      return {
        PROJETO: i.projeto,
        CONSULTA: i.consulta,
        GITHUB_SHA: sha,
        GITHUB_STEP_SUMMARY: e.resumo,
      };
    if (e.tipo === "aplicar")
      return {
        PROJETO: i.projeto,
        MIGRACOES: i.migracoes,
        // o padrão do YAML (boolean false); nunca vem do dispatch
        PERMITIR_REAPLICAR: "false",
        GITHUB_STEP_SUMMARY: e.resumo,
      };
    return {
      PROJETO: i.projeto,
      PEDIDAS: i.functions,
      EXPECTED_SHA: i.expected_sha,
      GITHUB_SHA: sha,
      GITHUB_STEP_SUMMARY: e.resumo,
      SUPABASE_WORKDIR: e.workdir,
    };
  }

  /** A pasta de trabalho do deploy: config.toml e functions/, nada da .temp. */
  function prepararWorkdir(e) {
    const destino = path.join(e.workdir, "supabase");
    fs.mkdirSync(destino, { recursive: true });
    fs.copyFileSync(
      path.join(raizDoRepo, "supabase", "config.toml"),
      path.join(destino, "config.toml"),
    );
    fs.cpSync(
      path.join(raizDoRepo, "supabase", "functions"),
      path.join(destino, "functions"),
      { recursive: true },
    );
  }

  function iniciar(e) {
    if (e.tipo === "functions") {
      deploysAtivos += 1;
      e.contaNoSemaforo = true;
      try {
        prepararWorkdir(e);
      } catch (erro) {
        falharAntes(
          e,
          `a pasta de trabalho do deploy não se montou: ${String(erro?.message ?? erro)}`,
        );
        return;
      }
    }
    let env;
    try {
      env = ambienteDoFilho(e.tipo, {
        tokenDaOrg,
        entradas: entradasDo(e),
        base: ambienteBase,
      });
    } catch (erro) {
      falharAntes(e, String(erro?.message ?? erro));
      return;
    }
    const [comando, args] = COMANDO_DO_TIPO[e.tipo];
    let filho;
    try {
      filho = spawn(comando, [...args], {
        cwd: raizDoRepo,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (erro) {
      falharAntes(e, `o filho não partiu: ${String(erro?.message ?? erro)}`);
      return;
    }
    e.filho = filho;
    e.vivo = true;
    filho.stdout?.on("data", (b) => coletar(e, b));
    filho.stderr?.on("data", (b) => coletar(e, b));
    filho.on("error", (erro) => {
      e.erro = semToken(String(erro?.message ?? erro)).slice(0, 300);
      // sem pid o processo nem existiu: o 'close' pode não vir
      if (filho.pid === undefined) aoFechar(e, {});
    });
    filho.on("close", (codigo, sinal) => aoFechar(e, { codigo, sinal }));
  }

  /**
   * O prazo venceu (contado do DISPARO): filho vivo morre no grupo; deploy
   * que ainda esperava vaga conclui `timed_out` sem nunca ter partido.
   */
  function vencerPrazo(e) {
    if (e.fechou || e.terminou) return;
    if (e.vivo) {
      matar(e, "prazo");
      return;
    }
    const i = fila.indexOf(e);
    if (i < 0) return;
    fila.splice(i, 1);
    e.fechou = true;
    concluir(
      e,
      "timed_out",
      `[transporte-local] prazo de ${Math.round(e.prazoMs / 1000)} s vencido com o deploy ainda esperando vaga no semáforo: nada rodou\n`,
    );
    liberarRecursosDoRun(e);
    marcarTerminado(e);
  }

  function puxarDaFila() {
    while (!fechado && fila.length > 0 && deploysAtivos < deploysEmParalelo)
      iniciar(fila.shift());
  }

  function prazoDo(workflow, inputs) {
    const tipo = TIPO_DO_WORKFLOW[workflow];
    if (tipo !== "functions") return prazosPorEtapa[tipo];
    return Math.max(
      prazosPorEtapa.functions,
      quantasFunctions(efetivos(workflow, inputs).functions) *
        PRAZO_MINIMO_POR_FUNCTION_MS,
    );
  }

  async function disparar(workflow, corpo) {
    if (fechado)
      return recusar(
        `transporte encerrado (${motivoDoFechamento}): nenhum passo novo abre`,
      );
    const motivo = motivoDaRecusa(workflow, corpo);
    if (motivo) return recusar(motivo);
    const inputs = { ...(corpo.inputs ?? {}) };
    // registrar que lança (disco) chega a quem disparou como resposta perdida:
    // um run pode ter sido gravado, e o dispararRun o trata como INCERTO
    const run = livro.registrar({
      workflow,
      displayTitle: tituloDoRun(workflow, inputs),
      headSha: sha,
      inputs,
    });
    const id = run.databaseId;
    const passo = path.join(pasta, "passos", String(id));
    const e = {
      id,
      workflow,
      tipo: TIPO_DO_WORKFLOW[workflow],
      inputs,
      run,
      resumo: path.join(passo, "resumo-do-passo.md"),
      workdir: path.join(passo, "workdir"),
      prazoMs: prazoDo(workflow, inputs),
      filho: null,
      vivo: false,
      fechou: false,
      terminou: false,
      esperas: [],
      partes: [],
      bytes: 0,
      guardados: 0,
      erro: null,
      motivoDoKill: null,
      deixarEmAndamento: false,
      contaNoSemaforo: false,
      cancelarPrazo: null,
    };
    runs.set(id, e);
    try {
      fs.mkdirSync(passo, { recursive: true });
      fs.writeFileSync(e.resumo, "");
    } catch (erro) {
      falharAntes(
        e,
        `a pasta do passo não se montou: ${String(erro?.message ?? erro)}`,
      );
      return resposta(200, {
        workflow_run_id: id,
        run_url: null,
        html_url: null,
      });
    }
    // o prazo conta do DISPARO (o esperarRun começa a contar logo depois): o
    // tempo na fila do semáforo sai da folga do passo, nunca a estende
    e.cancelarPrazo = agendar(e.prazoMs, () => vencerPrazo(e));
    if (e.tipo === "functions" && deploysAtivos >= deploysEmParalelo)
      fila.push(e);
    else iniciar(e);
    return resposta(200, {
      workflow_run_id: id,
      run_url: null,
      html_url: null,
    });
  }

  return {
    /** O contrato do apiPeloGh: ({metodo, caminho, corpo}) → {status, headers, corpo}. */
    async api({ metodo, caminho, corpo } = {}) {
      const c = String(caminho ?? "");
      if (!c.startsWith(PREFIXO)) return NAO_ACHADO();
      const resto = c.slice(PREFIXO.length);
      const d = /^workflows\/([^/]+)\/dispatches$/.exec(resto);
      if (metodo === "POST" && d) return disparar(d[1], corpo);
      const r = /^runs\/(\d{1,20})$/.exec(resto);
      if (metodo === "GET" && r) {
        const e = runs.get(Number(r[1]));
        if (!e) return NAO_ACHADO();
        return resposta(200, {
          id: e.id,
          path: `.github/workflows/${e.workflow}`,
          head_branch: ramo,
          event: "workflow_dispatch",
          head_sha: sha,
          status: e.run.status,
          conclusion: e.run.conclusion === "" ? null : e.run.conclusion,
        });
      }
      return NAO_ACHADO();
    },

    /** O contrato do lerRunPeloGh: (id) → o run; 404 se não é deste processo. */
    async lerRun(id) {
      const e = runs.get(Number(id));
      if (!e)
        throw Object.assign(
          new Error(
            `run ${String(id)} não é deste transporte (desconhecido ou restaurado de outro job): HTTP 404`,
          ),
          { status: 404 },
        );
      if (!e.terminou) await esperarAte(terminou(e), ESPERA_DO_LERRUN_MS);
      return formatoDoLerRun(e.run);
    },

    /**
     * Para de aceitar dispatch, espera `esperaMs` os filhos terminarem e mata
     * o grupo de quem sobrar: conferir e functions concluem `cancelled`; o
     * apply morto fica EM ANDAMENTO no livro (decisão da hub de 02/12: vira
     * INCERTO e a T6 resolve pela atomicidade do ledger, D11). O deploy que
     * esperava vaga conclui `cancelled` sem ter partido.
     */
    async encerrar({ motivo = "encerrado", esperaMs = 0 } = {}) {
      if (!Number.isFinite(esperaMs) || esperaMs < 0)
        throw new Error(`encerrar: esperaMs inválido (${String(esperaMs)})`);
      fechado = true;
      motivoDoFechamento = lojasCjs.textoSeguro(motivo, 60);
      const cancelados = [];
      for (const e of fila.splice(0)) {
        e.cancelarPrazo?.();
        e.fechou = true;
        concluir(
          e,
          "cancelled",
          `[transporte-local] transporte encerrado (${motivoDoFechamento}) antes de o deploy partir: nada rodou\n`,
        );
        liberarRecursosDoRun(e);
        marcarTerminado(e);
        cancelados.push(e.id);
      }
      const vivos = [...runs.values()].filter((e) => e.vivo);
      if (vivos.length > 0)
        await esperarAte(Promise.all(vivos.map(terminou)), esperaMs);
      const restantes = vivos.filter((e) => e.vivo);
      for (const e of restantes) {
        if (e.tipo === "aplicar") e.deixarEmAndamento = true;
        matar(e, "encerrar");
      }
      if (restantes.length > 0)
        await esperarAte(
          Promise.all(restantes.map(terminou)),
          ESPERA_DEPOIS_DO_KILL_MS,
        );
      const aplicarEmAndamento = [];
      for (const e of restantes) {
        if (e.deixarEmAndamento) {
          aplicarEmAndamento.push(e.id);
          continue;
        }
        if (!e.fechou) {
          // o SIGKILL não fechou o filho: o run não fica in_progress por isso
          e.cancelarPrazo?.();
          e.fechou = true;
          e.vivo = false;
          concluir(
            e,
            "cancelled",
            `${Buffer.concat(e.partes).toString("utf8")}\n[transporte-local] transporte encerrado (${motivoDoFechamento}); o filho não fechou depois do SIGKILL\n`,
          );
          liberarRecursosDoRun(e);
          marcarTerminado(e);
        }
        cancelados.push(e.id);
      }
      return { motivo: motivoDoFechamento, cancelados, aplicarEmAndamento };
    },

    /** Quantos filhos estão vivos agora (a fila do semáforo não conta). */
    emAndamento: () => [...runs.values()].filter((e) => e.vivo).length,
  };
}
