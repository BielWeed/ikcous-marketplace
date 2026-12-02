// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename, security/detect-object-injection -- teste: os caminhos são pastas temporárias criadas aqui, e as chaves indexadas são refs constantes do próprio teste. */
/**
 * scripts/frota/orquestrador/job/fechar-restaurados.mjs — o que o diário
 * RESTAURADO diz de um disparo cujo run morreu com o job anterior (T6k da
 * SPEC-T6-FROTA-NO-JOB-01-12, invariante 12) e o ponto de entrada que a T6m
 * usa para listar, por loja, os applies restaurados em andamento (B-1).
 *
 * O QUE ESTES TESTES MEDEM (a borda, não só o caminho feliz):
 *  - o mapeamento: livro `completed success` = SUCESSO; `in_progress` e run
 *    ausente = INCERTO/JOB_ANTERIOR_MORREU; toda conclusão sem sucesso = a do
 *    esperar.mjs (FALHOU/<conclusão>); nunca SUCESSO sem `completed success`;
 *  - o limite do espaço de ids: 2^52 é VIRTUAL (mexe), 2^52 - 1 e um id real
 *    de hoje NUNCA se mexem, mesmo com o livro cheio de runs em andamento;
 *  - o que não está EM_VOO (DISPARANDO, TERMINOU) fica byte a byte como estava;
 *  - rodar duas vezes = o mesmo diário (nem o `atualizadoEm` anda);
 *  - leitura que falha ou diário fechado = lança e NADA é gravado (tudo é
 *    decidido antes de gravar); o livro nunca é escrito;
 *  - run do livro que não é o do disparo (outro commit, outro título, outro
 *    workflow) nunca vira SUCESSO;
 *  - livro com 1.000+ runs do workflow (a lista sem faixa de datas estoura);
 *  - o diário fechado continua um diário válido (reabre, `pendentes` coerente);
 *  - a lista da T6m: por loja, só run virtual, em andamento, do mesmo commit
 *    e título; nunca a loja errada; entra mesmo depois de o disparo ser
 *    fechado INCERTO (o caso do B-1: o run segue `in_progress` no livro).
 *
 * Disco de verdade (diário e livro v2 em pastas temporárias); relógio dublê.
 */
import * as fsReal from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { esperarRun } from "../scripts/frota/orquestrador/esperar.mjs";
import {
  MOTIVO_JOB_ANTERIOR_MORREU,
  WORKFLOW_DO_APPLY,
  appliesRestauradosEmAndamento,
  fecharRestaurados,
  lerAppliesEmAndamentoDoLivro,
  lerRunsDoLivro,
} from "../scripts/frota/orquestrador/job/fechar-restaurados.mjs";
import {
  ID_BASE_DO_LIVRO,
  criarLivro,
} from "../scripts/frota/orquestrador/livro.mjs";
import { tituloDoRun } from "../scripts/frota/orquestrador/transporte-local.mjs";
import {
  RUNS_LIDOS_POR_WORKFLOW,
  lerRunsEmFaixas,
} from "../scripts/frota/publicar-release.mjs";

const SHA = "a".repeat(40);
const OUTRO_SHA = "b".repeat(40);
const REF_A = "gnjsrucsmjkajijrakzr";
const REF_B = "cafkrminfnokvgjqtkle";
const REF_C = "abcdefghijklmnopqrst";
const RAMO = "claude/app-major-upgrade-wmc8x2";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const AGORA = { agora: () => T0 + 3600_000 };
const CONFERIR = "conferir-banco-da-loja.yml";
const FUNCTIONS = "publicar-functions.yml";
/** Um id de run do GitHub de hoje (~4,6e10). */
const ID_REAL = 46_000_000_123;

const PASTAS = [];
const LIVROS = [];
function pasta(prefixo) {
  const p = Deno.makeTempDirSync({ prefix: `frota-job-fechar-${prefixo}-` });
  PASTAS.push(p);
  return p;
}
globalThis.addEventListener("unload", () => {
  for (const l of LIVROS) l.encerrar();
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});

/** O diário e o livro restaurados, em pastas próprias. */
function montar() {
  const dirDiario = pasta("diario");
  const dirLivro = pasta("livro");
  const { diario } = abrirDiario({
    pasta: dirDiario,
    sha: SHA,
    pid: 100,
    host: "restauracao",
    usuario: "teste",
    processoVivo: () => false,
    relogio: { agora: () => T0 },
  });
  let t = T0;
  const caminhoLivro = path.join(dirLivro, "livro.json");
  const livro = criarLivro({
    caminho: caminhoLivro,
    relogio: { agora: () => (t += 1000) },
  });
  LIVROS.push(livro);
  return { dirDiario, dirLivro, caminhoLivro, diario, livro };
}

const inputsDe = (workflow, n) => {
  if (workflow === CONFERIR)
    return { consulta: `235a-${n}`, projeto: "loja-x", expected_sha: SHA };
  if (workflow === WORKFLOW_DO_APPLY)
    return {
      projeto: "loja-x",
      expected_sha: SHA,
      migracoes: `2026120100000${n}_x.sql`,
    };
  return { projeto: "loja-x", functions: "send-otp-email", expected_sha: SHA };
};

/**
 * Anota no diário um disparo EM_VOO da `ref` com o run `runId`.
 * O run do livro é criado à parte (`nascerNoLivro`).
 */
function emVoo(diario, ref, workflow, n, runId) {
  const id = diario.anotarDisparo(ref, {
    etapa: workflow === WORKFLOW_DO_APPLY ? "aplicar" : "conferir",
    consulta: workflow === CONFERIR ? `235a-${n}` : null,
    disparo: { workflow, ref: RAMO, inputs: inputsDe(workflow, n) },
  });
  diario.anotarRun(id, runId);
  return id;
}

/** O run virtual nasce `in_progress` no livro; com `conclusion`, termina. */
function nascerNoLivro(
  livro,
  workflow,
  n,
  { conclusion = null, headSha = SHA, titulo = null } = {},
) {
  const inputs = inputsDe(workflow, n);
  const run = livro.registrar({
    workflow,
    displayTitle: titulo ?? tituloDoRun(workflow, inputs),
    headSha,
    inputs,
  });
  if (conclusion !== null)
    livro.concluir(run.databaseId, { conclusion, log: "VEREDITO: ok\n" });
  return run.databaseId;
}

/** Um disparo EM_VOO já ligado a um run virtual do livro (o caminho do transporte). */
function disparoVirtual(c, ref, workflow, n, opcoes = {}) {
  const runId = nascerNoLivro(c.livro, workflow, n, opcoes);
  return { id: emVoo(c.diario, ref, workflow, n, runId), runId };
}

const disparoDe = (diario, id) =>
  diario.estado().lojas[id.split("#")[0]].disparos.find((d) => d.id === id);
const bytesDoDiario = (c) =>
  Deno.readTextFileSync(path.join(c.dirDiario, "diario.json"));
/** O livro inteiro como está no disco: índice + cada log. */
function retratoDoLivro(c) {
  const logs = path.join(c.dirLivro, "logs");
  const arquivos = fsReal.existsSync(logs)
    ? fsReal.readdirSync(logs).sort()
    : [];
  return JSON.stringify({
    indice: Deno.readTextFileSync(c.caminhoLivro),
    logs: arquivos.map((a) => [a, Deno.readTextFileSync(path.join(logs, a))]),
  });
}
const fechar = (c, extra = {}) =>
  fecharRestaurados({
    diario: c.diario,
    livro: c.livro,
    relogio: AGORA,
    ...extra,
  });

// ------------------------------------------------------------ o mapeamento

Deno.test("T6k: run `completed success` no livro = SUCESSO (conferir, apply e functions)", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion: "success" });
  const b = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1, {
    conclusion: "success",
  });
  const f = disparoVirtual(c, REF_B, FUNCTIONS, 1, { conclusion: "success" });
  const r = await fechar(c);
  assertEquals(r.fechados.length, 3);
  assertEquals(r.deixados, []);
  for (const { id } of [a, b, f]) {
    const d = disparoDe(c.diario, id);
    assertEquals(d.situacao, "TERMINOU");
    assertEquals(d.resultado, {
      estado: "SUCESSO",
      motivo: null,
      conclusao: "success",
    });
  }
  // SUCESSO não pede ninguém
  assertEquals(c.diario.pendentes(), []);
});

Deno.test("T6k: run `in_progress` no livro = INCERTO/JOB_ANTERIOR_MORREU (o motivo do plano)", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  assertEquals(MOTIVO_JOB_ANTERIOR_MORREU, "JOB_ANTERIOR_MORREU");
  const r = await fechar(c);
  assertEquals(r.fechados.length, 1);
  assertEquals(r.fechados[0].porque, "EM_ANDAMENTO_NO_LIVRO");
  const d = disparoDe(c.diario, a.id);
  assertEquals(d.situacao, "TERMINOU");
  assertEquals(d.resultado, {
    estado: "INCERTO",
    motivo: "JOB_ANTERIOR_MORREU",
    conclusao: null,
  });
  // INCERTO é pendente: resolve a D11 (T6m) ou um humano, nunca a frota sozinha
  const [p] = c.diario.pendentes();
  assertEquals(p.id, a.id);
  assertEquals(p.oQueFazer, "RESOLVER_A_MAO");
});

Deno.test("T6k: EM_VOO com id virtual SEM run no livro = INCERTO/JOB_ANTERIOR_MORREU, nunca SUCESSO", async () => {
  const c = montar();
  // livro vazio; o id é virtual (o diário aponta para um run que o livro não tem)
  const id = emVoo(c.diario, REF_A, CONFERIR, 1, ID_BASE_DO_LIVRO + 12345);
  const r = await fechar(c);
  assertEquals(
    r.fechados.map((f) => f.porque),
    ["SEM_RUN_NO_LIVRO"],
  );
  assertEquals(disparoDe(c.diario, id).resultado, {
    estado: "INCERTO",
    motivo: "JOB_ANTERIOR_MORREU",
    conclusao: null,
  });
});

Deno.test("T6k: toda conclusão sem sucesso sai como o esperar.mjs diz (FALHOU/<conclusão>), nunca SUCESSO", async () => {
  const conclusoes = [
    "failure",
    "cancelled",
    "timed_out",
    "startup_failure",
    "action_required",
    "neutral",
    "skipped",
    "stale",
  ];
  for (const conclusion of conclusoes) {
    const c = montar();
    const a = disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion });
    await fechar(c);
    const esperado = await esperarRun({
      id: a.runId,
      etapa: "conferir",
      lerRun: async () => ({
        databaseId: a.runId,
        status: "completed",
        conclusion,
      }),
      relogio: { agora: () => 0, dormir: async () => {} },
    });
    const d = disparoDe(c.diario, a.id);
    assertEquals(d.resultado, {
      estado: esperado.estado,
      motivo: null,
      conclusao: conclusion,
    });
    assertEquals(d.resultado.estado, "FALHOU", conclusion);
    // FALHOU para a loja até um humano dizer como foi (D-1)
    assertEquals(c.diario.pendentes().length, 0);
  }
});

Deno.test("T6k: id do GitHub REAL (< 2^52) nunca se mexe, nem com run `in_progress` no livro e id vizinho do limite", async () => {
  const c = montar();
  // o livro tem runs em andamento e concluídos: nenhum deles é o id real
  nascerNoLivro(c.livro, CONFERIR, 9);
  nascerNoLivro(c.livro, WORKFLOW_DO_APPLY, 9, { conclusion: "success" });
  const real = emVoo(c.diario, REF_A, WORKFLOW_DO_APPLY, 1, ID_REAL);
  const vizinho = emVoo(c.diario, REF_B, CONFERIR, 1, ID_BASE_DO_LIVRO - 1);
  const antes = bytesDoDiario(c);
  const r = await fechar(c);
  assertEquals(r.fechados, []);
  assertEquals(
    r.deixados.map((x) => [x.id, x.porque]),
    [
      [real, "ID_REAL_DO_GITHUB"],
      [vizinho, "ID_REAL_DO_GITHUB"],
    ],
  );
  assertEquals(bytesDoDiario(c), antes);
  assertEquals(disparoDe(c.diario, real).situacao, "EM_VOO");
  assertEquals(disparoDe(c.diario, vizinho).situacao, "EM_VOO");
});

Deno.test("T6k: o limite é 2^52 INCLUSIVE: o id 2^52 é do livro (mexe), 2^52 - 1 é do GitHub (não mexe)", async () => {
  const c = montar();
  const noLimite = emVoo(c.diario, REF_A, CONFERIR, 1, ID_BASE_DO_LIVRO);
  const abaixo = emVoo(c.diario, REF_B, CONFERIR, 2, ID_BASE_DO_LIVRO - 1);
  const r = await fechar(c);
  assertEquals(
    r.fechados.map((f) => f.id),
    [noLimite],
  );
  assertEquals(
    r.deixados.map((f) => f.id),
    [abaixo],
  );
  assertEquals(disparoDe(c.diario, noLimite).resultado.estado, "INCERTO");
  assertEquals(disparoDe(c.diario, abaixo).situacao, "EM_VOO");
});

Deno.test("T6k: só o EM_VOO se mexe: DISPARANDO e TERMINOU (qualquer fim) ficam byte a byte como estavam", async () => {
  const c = montar();
  // o livro diz `in_progress` e `success` para runs que o diário já deu como terminados
  const ja = disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion: "success" });
  c.diario.anotarFim(ja.id, { estado: "INCERTO", motivo: "PRAZO" });
  const ja2 = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  c.diario.anotarFim(ja2.id, {
    estado: "FALHOU",
    conclusao: "failure",
  });
  const ja3 = disparoVirtual(c, REF_B, FUNCTIONS, 1, { conclusion: "success" });
  c.diario.anotarFim(ja3.id, { estado: "SUCESSO", conclusao: "success" });
  // caiu sem id: o diário pede o humano, não esta função
  c.diario.anotarDisparo(REF_B, {
    etapa: "conferir",
    consulta: "235a-7",
    disparo: { workflow: CONFERIR, ref: RAMO, inputs: inputsDe(CONFERIR, 7) },
  });
  const antes = bytesDoDiario(c);
  const r = await fechar(c);
  assertEquals(r, { fechados: [], deixados: [] });
  assertEquals(bytesDoDiario(c), antes);
});

// ---------------------------------------------- a mistura de loja, run e commit

Deno.test("T6k: cada loja fecha pelo SEU run (duas lojas, desfechos diferentes, mesmo workflow)", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion: "success" });
  const b = disparoVirtual(c, REF_B, CONFERIR, 2); // em andamento
  const cc = disparoVirtual(c, REF_C, CONFERIR, 3, { conclusion: "failure" });
  await fechar(c);
  assertEquals(disparoDe(c.diario, a.id).resultado.estado, "SUCESSO");
  assertEquals(disparoDe(c.diario, b.id).resultado.estado, "INCERTO");
  assertEquals(disparoDe(c.diario, cc.id).resultado, {
    estado: "FALHOU",
    motivo: null,
    conclusao: "failure",
  });
});

Deno.test("T6k: run do livro de OUTRO commit nunca vira SUCESSO (INCERTO)", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, CONFERIR, 1, {
    conclusion: "success",
    headSha: OUTRO_SHA,
  });
  const r = await fechar(c);
  assertEquals(r.fechados[0].porque, "RUN_DO_LIVRO_NAO_E_DO_DISPARO");
  assertEquals(disparoDe(c.diario, a.id).resultado.estado, "INCERTO");
});

Deno.test("T6k: run do livro com OUTRO título (outros inputs) nunca vira SUCESSO (INCERTO)", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1, {
    conclusion: "success",
    titulo: "aplicar em loja-x: 20261299999999_outro.sql",
  });
  await fechar(c);
  assertEquals(disparoDe(c.diario, a.id).resultado, {
    estado: "INCERTO",
    motivo: "JOB_ANTERIOR_MORREU",
    conclusao: null,
  });
});

Deno.test("T6k: o id existe no livro mas em OUTRO workflow = o run não é desse disparo (INCERTO)", async () => {
  const c = montar();
  // o livro tem um conferir `success`; o diário diz que o id é de um apply
  const runId = nascerNoLivro(c.livro, CONFERIR, 1, { conclusion: "success" });
  const id = emVoo(c.diario, REF_A, WORKFLOW_DO_APPLY, 1, runId);
  const r = await fechar(c);
  assertEquals(r.fechados[0].porque, "SEM_RUN_NO_LIVRO");
  assertEquals(disparoDe(c.diario, id).resultado.estado, "INCERTO");
});

Deno.test("T6k: workflow fora do transporte local com id virtual = INCERTO (nunca lê o livro por ele)", async () => {
  const c = montar();
  const id = c.diario.anotarDisparo(REF_A, {
    etapa: "conferir",
    disparo: {
      workflow: "rodar-na-nuvem.yml",
      ref: RAMO,
      inputs: { ref: RAMO },
    },
  });
  c.diario.anotarRun(id, ID_BASE_DO_LIVRO + 5);
  await fechar(c);
  assertEquals(disparoDe(c.diario, id).resultado.estado, "INCERTO");
});

// ---------------------------------------------------------- idempotência e atomicidade

Deno.test("T6k: rodar duas vezes = o mesmo diário (a 2ª não acha nada, nem o atualizadoEm anda)", async () => {
  const c = montar();
  disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion: "success" });
  disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  emVoo(c.diario, REF_B, FUNCTIONS, 1, ID_REAL);
  const um = await fechar(c);
  assertEquals(um.fechados.length, 2);
  const depoisDeUma = bytesDoDiario(c);
  const dois = await fechar(c);
  assertEquals(dois.fechados, []);
  assertEquals(bytesDoDiario(c), depoisDeUma);
  // e a conta do fim: um fim por disparo (nunca duplicado)
  const fins = Object.values(c.diario.estado().lojas)
    .flatMap((l) => l.disparos)
    .filter((d) => d.situacao === "TERMINOU");
  assertEquals(fins.length, 2);
});

Deno.test("T6k: o diário reabre do disco igual (retomada) e o fechamento passou pela validação do diário", async () => {
  const c = montar();
  disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  disparoVirtual(c, REF_B, CONFERIR, 1, { conclusion: "success" });
  await fechar(c);
  const esperado = c.diario.estado();
  c.diario.fechar();
  const { diario: reaberto, retomada } = abrirDiario({
    pasta: c.dirDiario,
    sha: SHA,
    pid: 200,
    host: "restauracao",
    usuario: "teste",
    processoVivo: () => false,
    relogio: { agora: () => T0 + 1 },
  });
  assert(retomada);
  assertEquals(reaberto.estado().lojas, esperado.lojas);
  assertEquals(reaberto.pendentes().length, 1);
  reaberto.fechar();
});

Deno.test("T6k: leitura do livro que falha = lança e NADA é gravado (tudo é decidido antes de gravar)", async () => {
  const c = montar();
  // loja A (conferir) lê bem; loja B (functions) tem a leitura estourada
  disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion: "success" });
  disparoVirtual(c, REF_B, FUNCTIONS, 1, { conclusion: "success" });
  const antes = bytesDoDiario(c);
  const livroQueFalha = {
    listarRuns: (workflow, opcoes) => {
      if (workflow === FUNCTIONS)
        throw Object.assign(new Error("livro: ilegível"), {
          codigo: "LIVRO_ILEGIVEL",
        });
      return c.livro.listarRuns(workflow, opcoes);
    },
  };
  const e = await assertRejects(() =>
    fecharRestaurados({
      diario: c.diario,
      livro: livroQueFalha,
      relogio: AGORA,
    }),
  );
  assertEquals(e.codigo, "LIVRO_ILEGIVEL");
  assertEquals(bytesDoDiario(c), antes);
  // com o livro bom, a passada seguinte fecha os dois
  const r = await fechar(c);
  assertEquals(r.fechados.length, 2);
});

Deno.test("T6k: disco que falha NO MEIO da gravação = lança; o que já foi gravado vale e a passada seguinte termina sem duplicar", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion: "success" });
  const b = disparoVirtual(c, REF_B, CONFERIR, 2, { conclusion: "success" });
  let chamadas = 0;
  const diarioQueFalha = {
    estado: () => c.diario.estado(),
    anotarFim: (id, fim) => {
      if (++chamadas === 2) throw new Error("disco cheio");
      return c.diario.anotarFim(id, fim);
    },
  };
  await assertRejects(
    () =>
      fecharRestaurados({
        diario: diarioQueFalha,
        livro: c.livro,
        relogio: AGORA,
      }),
    Error,
    "disco cheio",
  );
  assertEquals(disparoDe(c.diario, a.id).situacao, "TERMINOU");
  assertEquals(disparoDe(c.diario, b.id).situacao, "EM_VOO");
  const r = await fechar(c);
  assertEquals(
    r.fechados.map((f) => f.id),
    [b.id],
  );
  assertEquals(disparoDe(c.diario, b.id).resultado.estado, "SUCESSO");
});

Deno.test("T6k: diário já fechado = lança (nada gravado)", async () => {
  const c = montar();
  disparoVirtual(c, REF_A, CONFERIR, 1, { conclusion: "success" });
  const antes = bytesDoDiario(c);
  c.diario.fechar();
  await assertRejects(() => fechar(c), Error, "diário fechado");
  assertEquals(bytesDoDiario(c), antes);
});

Deno.test("T6k: nunca escreve no livro (o run em andamento continua em andamento) e funciona com o livro encerrado", async () => {
  const c = montar();
  disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  disparoVirtual(c, REF_B, CONFERIR, 1, { conclusion: "success" });
  const antes = retratoDoLivro(c);
  c.livro.encerrar();
  await fechar(c);
  assertEquals(retratoDoLivro(c), antes);
  const [run] = await c.livro.listarRuns(WORKFLOW_DO_APPLY, {
    desde: T0,
    ate: T0 + 3600_000,
  });
  assertEquals(run.status, "in_progress");
});

Deno.test("T6k: entradas tortas = lança, nada lido", async () => {
  const c = montar();
  await assertRejects(
    () => fecharRestaurados({ diario: {}, livro: c.livro, relogio: AGORA }),
    Error,
    "diário sem estado/anotarFim",
  );
  await assertRejects(
    () => fecharRestaurados({ diario: c.diario, livro: {}, relogio: AGORA }),
    Error,
    "livro sem listarRuns",
  );
  await assertRejects(
    () =>
      fecharRestaurados({
        diario: c.diario,
        livro: c.livro,
        relogio: { agora: () => Number.NaN },
      }),
    Error,
    "relógio inválido",
  );
});

// ------------------------------------------------- livro com 1.000+ runs do workflow

/** Um livro de mentira com a MESMA leitura em faixas do real (e o mesmo erro sem faixa). */
function livroDeMuitosRuns(quantos, { alvo }) {
  const runs = [];
  for (let i = 0; i < quantos; i++) {
    const quando = new Date(T0 + (i + 1) * 10_000).toISOString();
    runs.push({
      databaseId: alvo + i, // o alvo é o MAIS ANTIGO e o único que o disparo cita
      workflow: CONFERIR,
      displayTitle:
        i === 0
          ? tituloDoRun(CONFERIR, inputsDe(CONFERIR, 1))
          : `conferir 235a-${i + 100} em loja-${i}`,
      headSha: SHA,
      createdAt: quando,
      updatedAt: quando,
      conclusion: i === 0 ? "success" : "",
      status: i === 0 ? "completed" : "in_progress",
    });
  }
  const segundo = (r) => Math.floor(Date.parse(r.createdAt) / 1000) * 1000;
  return {
    listarRuns(workflow, { desde, ate, emAndamento = false } = {}) {
      const doWorkflow = runs.filter((r) => r.workflow === workflow);
      const buscar = async ({ created, status } = {}) => {
        let lista = doWorkflow;
        if (created !== undefined) {
          const [de, fim] = created.split("..").map((s) => Date.parse(s));
          lista = lista.filter((r) => segundo(r) >= de && segundo(r) <= fim);
        }
        if (status !== undefined)
          lista = lista.filter((r) => r.status === status);
        return [...lista]
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .slice(0, RUNS_LIDOS_POR_WORKFLOW)
          .map((r) => ({ ...r }));
      };
      return lerRunsEmFaixas({ desde, ate, emAndamento, buscar });
    },
  };
}

Deno.test("T6k: livro com 1.200 runs do workflow (o teto do GitHub): acha o run mais antigo pela janela", async () => {
  const c = montar();
  const alvo = ID_BASE_DO_LIVRO + 1_000_000;
  const livro = livroDeMuitosRuns(1200, { alvo });
  const id = emVoo(c.diario, REF_A, CONFERIR, 1, alvo);
  // controle: sem faixa de datas a lista estoura (é o que o livro/GitHub fazem)
  await assertRejects(
    () => livro.listarRuns(CONFERIR),
    Error,
    "JANELA_ESTOUROU",
  );
  const r = await fecharRestaurados({
    diario: c.diario,
    livro,
    relogio: AGORA,
  });
  assertEquals(
    r.fechados.map((f) => f.porque),
    ["CONCLUIDO_NO_LIVRO"],
  );
  assertEquals(disparoDe(c.diario, id).resultado.estado, "SUCESSO");
  // a leitura pública também devolve tudo, ordenada, sem cortar
  const todos = await lerRunsDoLivro(livro, CONFERIR, AGORA);
  assertEquals(todos.length, 1200);
});

// --------------------------------------------- o ponto de entrada da T6m (B-1)

Deno.test("T6m-entrada: lista, POR LOJA, só o apply virtual em andamento da própria loja", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  const b = disparoVirtual(c, REF_B, WORKFLOW_DO_APPLY, 2);
  // ruído que NÃO entra: conferir em andamento, apply já terminado, apply de id real,
  // functions em andamento
  disparoVirtual(c, REF_A, CONFERIR, 1);
  disparoVirtual(c, REF_C, WORKFLOW_DO_APPLY, 3, { conclusion: "success" });
  emVoo(c.diario, REF_C, WORKFLOW_DO_APPLY, 4, ID_REAL);
  disparoVirtual(c, REF_B, FUNCTIONS, 1);
  const retrato = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  assertEquals(retrato.length, 2); // só os dois applies em andamento do livro
  await fechar(c); // a hora certa: depois do fechamento nada restaurado fica EM_VOO
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario: c.diario.estado(),
    runsDoLivro: retrato,
  });
  assertEquals(Object.keys(lista).sort(), [REF_A, REF_B].sort());
  assertEquals(
    lista[REF_A].map((x) => x.disparoId),
    [a.id],
  );
  assertEquals(lista[REF_A][0].runId, a.runId);
  assertEquals(lista[REF_A][0].projeto, "loja-x");
  assertEquals(lista[REF_A][0].migracoes, "20261201000001_x.sql");
  assertEquals(
    lista[REF_B].map((x) => x.disparoId),
    [b.id],
  );
  assertEquals(lista[REF_B][0].runId, b.runId);
});

Deno.test("T6m-entrada: o caso do B-1 — o apply fechado INCERTO pela T6k continua na lista (o run segue in_progress no livro)", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  const retrato = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  await fechar(c);
  assertEquals(disparoDe(c.diario, a.id).resultado.estado, "INCERTO");
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario: c.diario.estado(),
    runsDoLivro: retrato,
  });
  assertEquals(lista[REF_A].length, 1);
  assertEquals(lista[REF_A][0].situacao, "TERMINOU");
  assertEquals(lista[REF_A][0].estado, "INCERTO");
  assertEquals(lista[REF_A][0].resolvido, false);
  // e numa execução SEGUINTE (o diário já traz o INCERTO fechado; o livro, o run em andamento)
  const depois = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  assertEquals(
    Object.keys(
      appliesRestauradosEmAndamento({
        estadoDoDiario: c.diario.estado(),
        runsDoLivro: depois,
      }),
    ),
    [REF_A],
  );
});

Deno.test("T6m-entrada: disparo resolvido à mão continua listado (marcado `resolvido`) — o run segue em andamento", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  const retrato = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  await fechar(c);
  const estado = c.diario.estado();
  // o humano resolveu (a forma antiga basta para marcar a resolução no diário)
  c.diario.resolverIncerto(a.id, { comoFoi: "conferi o Actions" });
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario: c.diario.estado(),
    runsDoLivro: retrato,
  });
  assertEquals(lista[REF_A][0].resolvido, true);
  assertEquals(estado.lojas[REF_A].disparos[0].resolucao, undefined);
});

Deno.test("T6m-entrada: run de outro commit, de outro título ou concluído NÃO entra; não fechar é o lado seguro", async () => {
  const c = montar();
  // a ligação do diário existe, mas o run do livro não é o do disparo
  const x = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1, {
    headSha: OUTRO_SHA,
  });
  const y = disparoVirtual(c, REF_B, WORKFLOW_DO_APPLY, 2, {
    titulo: "aplicar em loja-y: 20261299999999_outro.sql",
  });
  const retrato = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  assertEquals(retrato.length, 2);
  await fechar(c); // sem isto o {} abaixo seria só "EM_VOO fora da lista"
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario: c.diario.estado(),
    runsDoLivro: retrato,
  });
  assertEquals(lista, {});
  assert(x.id !== y.id);
  // o mesmo run, agora CONCLUÍDO no retrato (como se o livro o tivesse fechado): sai
  const z = disparoVirtual(c, REF_C, WORKFLOW_DO_APPLY, 3);
  const concluido = (await lerAppliesEmAndamentoDoLivro(c.livro, AGORA)).map(
    (r) => (r.databaseId === z.runId ? { ...r, status: "completed" } : r),
  );
  const l2 = appliesRestauradosEmAndamento({
    estadoDoDiario: c.diario.estado(),
    runsDoLivro: concluido,
  });
  assertEquals(Object.keys(l2), []);
});

Deno.test("T6m-entrada: run do retrato sem disparo no diário (ou de id real, escrito à mão) nunca entra", () => {
  const estadoDoDiario = {
    versao: 1,
    sha: SHA,
    lojas: {
      [REF_A]: {
        disparos: [
          {
            id: `${REF_A}#1`,
            workflow: WORKFLOW_DO_APPLY,
            inputs: inputsDe(WORKFLOW_DO_APPLY, 1),
            situacao: "EM_VOO",
            runId: ID_REAL, // o diário cita um run REAL
            resultado: null,
          },
        ],
      },
    },
  };
  const run = (databaseId, n) => ({
    databaseId,
    status: "in_progress",
    headSha: SHA,
    displayTitle: tituloDoRun(
      WORKFLOW_DO_APPLY,
      inputsDe(WORKFLOW_DO_APPLY, n),
    ),
  });
  // um retrato (mal montado) com o id real em andamento, e outro virtual que
  // nenhuma loja do diário citou
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario,
    runsDoLivro: [run(ID_REAL, 1), run(ID_BASE_DO_LIVRO + 7, 1)],
  });
  assertEquals(lista, {});
});

Deno.test("T6m-entrada: a fronteira do espaço do livro (2^52 entra, 2^52 - 1 não) vale também na lista", () => {
  const disparo = (ref, runId) => ({
    id: `${ref}#1`,
    workflow: WORKFLOW_DO_APPLY,
    inputs: inputsDe(WORKFLOW_DO_APPLY, 1),
    situacao: "TERMINOU",
    runId,
    resultado: { estado: "INCERTO", motivo: "JOB_ANTERIOR_MORREU" },
  });
  const run = (databaseId) => ({
    databaseId,
    status: "in_progress",
    headSha: SHA,
    displayTitle: tituloDoRun(
      WORKFLOW_DO_APPLY,
      inputsDe(WORKFLOW_DO_APPLY, 1),
    ),
  });
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario: {
      sha: SHA,
      lojas: {
        [REF_A]: { disparos: [disparo(REF_A, ID_BASE_DO_LIVRO)] },
        [REF_B]: { disparos: [disparo(REF_B, ID_BASE_DO_LIVRO - 1)] },
      },
    },
    runsDoLivro: [run(ID_BASE_DO_LIVRO), run(ID_BASE_DO_LIVRO - 1)],
  });
  assertEquals(Object.keys(lista), [REF_A]);
});

Deno.test("T6m-entrada: é pura (não muda o diário nem o retrato) e a lista vazia dá {}", async () => {
  const c = montar();
  disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  const retrato = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  await fechar(c);
  const estado = c.diario.estado();
  const copiaDoEstado = structuredClone(estado);
  const copiaDoRetrato = structuredClone(retrato);
  const congelar = (o) => {
    if (o !== null && typeof o === "object") {
      Object.freeze(o);
      for (const v of Object.values(o)) congelar(v);
    }
  };
  congelar(estado);
  congelar(retrato);
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario: estado,
    runsDoLivro: retrato,
  });
  assertEquals(Object.keys(lista), [REF_A]);
  assertEquals(estado, copiaDoEstado);
  assertEquals(retrato, copiaDoRetrato);
  assertEquals(
    appliesRestauradosEmAndamento({ estadoDoDiario: estado, runsDoLivro: [] }),
    {},
  );
  assertEquals(
    appliesRestauradosEmAndamento({
      estadoDoDiario: { sha: SHA, lojas: {} },
      runsDoLivro: retrato,
    }),
    {},
  );
});

Deno.test("T6m-entrada: entrada torta lança", () => {
  assertThrows(
    () =>
      appliesRestauradosEmAndamento({ estadoDoDiario: null, runsDoLivro: [] }),
    Error,
    "estado do diário ausente",
  );
  assertThrows(
    () =>
      appliesRestauradosEmAndamento({
        estadoDoDiario: { sha: SHA, lojas: {} },
        runsDoLivro: "nada",
      }),
    Error,
    "runsDoLivro precisa ser uma lista",
  );
});

Deno.test("T6m-entrada: o retrato só tem applies VIRTUAIS em andamento (conferir, functions e concluídos ficam de fora)", async () => {
  const c = montar();
  const a = nascerNoLivro(c.livro, WORKFLOW_DO_APPLY, 1);
  nascerNoLivro(c.livro, WORKFLOW_DO_APPLY, 2, { conclusion: "success" });
  nascerNoLivro(c.livro, WORKFLOW_DO_APPLY, 3, { conclusion: "failure" });
  nascerNoLivro(c.livro, CONFERIR, 1);
  nascerNoLivro(c.livro, FUNCTIONS, 1);
  const retrato = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  assertEquals(
    retrato.map((r) => r.databaseId),
    [a],
  );
});

Deno.test("T6m-entrada: disparo de conferir/functions com run virtual em andamento NÃO é apply: fora da lista (mesmo num retrato mal montado)", () => {
  const disparo = (workflow, n) => ({
    id: `${REF_A}#${n}`,
    workflow,
    inputs: inputsDe(workflow, 1),
    situacao: "EM_VOO",
    runId: ID_BASE_DO_LIVRO + n,
    resultado: null,
  });
  const run = (workflow, n) => ({
    databaseId: ID_BASE_DO_LIVRO + n,
    status: "in_progress",
    headSha: SHA,
    displayTitle: tituloDoRun(workflow, inputsDe(workflow, 1)),
  });
  const lista = appliesRestauradosEmAndamento({
    estadoDoDiario: {
      sha: SHA,
      lojas: {
        [REF_A]: {
          disparos: [disparo(CONFERIR, 1), disparo(FUNCTIONS, 2)],
        },
      },
    },
    runsDoLivro: [run(CONFERIR, 1), run(FUNCTIONS, 2)],
  });
  assertEquals(lista, {});
});

Deno.test("T6m-entrada (ajuste da revisão): disparo ainda EM_VOO no diário NÃO entra na lista (o retrato tirado tarde pegaria os do job novo)", async () => {
  const c = montar();
  const a = disparoVirtual(c, REF_A, WORKFLOW_DO_APPLY, 1);
  const retrato = await lerAppliesEmAndamentoDoLivro(c.livro, AGORA);
  // sem `fecharRestaurados`: o disparo está EM_VOO (é o que o job NOVO tem em mãos)
  assertEquals(disparoDe(c.diario, a.id).situacao, "EM_VOO");
  assertEquals(
    appliesRestauradosEmAndamento({
      estadoDoDiario: c.diario.estado(),
      runsDoLivro: retrato,
    }),
    {},
  );
  // fechado pela T6k, entra
  await fechar(c);
  assertEquals(
    Object.keys(
      appliesRestauradosEmAndamento({
        estadoDoDiario: c.diario.estado(),
        runsDoLivro: retrato,
      }),
    ),
    [REF_A],
  );
});
