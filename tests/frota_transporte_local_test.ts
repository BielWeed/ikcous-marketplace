// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves vêm de constantes do próprio arquivo e os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrador/transporte-local.mjs — o transporte que roda os
 * passos de cada loja DENTRO do job da frota (E2 T3, PLANO-E2-UM-DISPARO-POR-
 * VERSAO-01-12; interface na §4 da SPEC-T6-FROTA-NO-JOB-01-12).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - cada recusa do dispatch é um 422 em que NADA é registrado no livro e
 *    NADA é disparado (um teste por recusa, e um por ref da lista fixa);
 *  - o filho de cada passo é o MESMO arquivo que o YAML roda, com o ambiente
 *    de chaves EXATAS (nada do ambiente do job vaza: GH_TOKEN,
 *    CONFERIR_BANCO_API_BASE, o GITHUB_STEP_SUMMARY do job);
 *  - o prazo mata o GRUPO de processos e conclui timed_out; o semáforo dos
 *    deploys; o log recusado vira failure saneado; nenhum run fica
 *    in_progress quando o filho morre (salvo o apply morto pelo encerrar,
 *    que fica EM ANDAMENTO por decisão da hub de 02/12, e o apply que SAI COM
 *    0 mas cujo log é grande demais ou recusado por segredo: o banco já mudou,
 *    então fica EM ANDAMENTO/INCERTO e não failure — T6w);
 *  - o lerRun espera até 15 s e responde 404 para id que não é deste
 *    processo.
 *
 * Spawn, relógio e livro são DUBLÊS: nenhum processo real, nenhuma rede,
 * nenhum supabase/gh. O disco é uma pasta temporária (a cópia da pasta
 * supabase/ de cada deploy). Os "tokens" daqui são inventados.
 */
import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { aceitasPeloWorkflow } from "../scripts/frota/functions-da-loja.mjs";
import { exigirSemSegredo } from "../scripts/frota/orquestrador/diario.mjs";
import {
  INPUTS_POR_WORKFLOW,
  REPO_DA_FROTA,
  WORKFLOWS_DISPARAVEIS,
  dispararRun,
} from "../scripts/frota/orquestrador/disparar.mjs";
import {
  PRAZOS_POR_ETAPA_MS,
  esperarRun,
} from "../scripts/frota/orquestrador/esperar.mjs";
import {
  AMBIENTE_BASE_DO_FILHO,
  ENTRADAS_DO_FILHO,
  MAXIMO_DE_FUNCTIONS_POR_DEPLOY,
  PRAZOS_DO_TRANSPORTE_MS,
  PRAZO_MINIMO_POR_FUNCTION_MS,
  REFS_NUNCA_TOCADAS,
  WORKFLOWS_DO_TRANSPORTE,
  ambienteDoFilho,
  criarTransporteLocal,
  tituloDoRun,
} from "../scripts/frota/orquestrador/transporte-local.mjs";

const require = createRequire(import.meta.url);
const { validarCadastro } = require("../scripts/frota/lojas.cjs");
const { carregarOrgCentral } = require("../scripts/frota/org-central.cjs");

const SHA = "a".repeat(40);
const OUTRO_SHA = "b".repeat(40);
const RAMO = "claude/app-major-upgrade-wmc8x2";
const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const FUNCTIONS = "publicar-functions.yml";
const DA_ORG = carregarOrgCentral().segredoDoGitHub;
// inventado, sem o formato de nenhum token real (o varredor do livro não o pega
// pelo padrão: só o transporte, pelo VALOR exato)
const TOKEN = "token-da-org-inventado-0123456789";
const IKCOUS = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const ALMEIDA = "cuemaffjmhkebhmghbap";
const BRAND_MELIZ = "htblgvlosaihdgckokld";
const SPACE = "bgwpxpcbffxazrxjduns";
const AMBIENTE_DO_JOB = Object.freeze({
  PATH: "/usr/bin:/bin",
  HOME: "/home/runner",
  GH_TOKEN: "ghs_inventadoInventadoInventado0000",
  GITHUB_TOKEN: "ghs_inventadoInventadoInventado1111",
  CONFERIR_BANCO_API_BASE: "http://127.0.0.1:9",
  GITHUB_STEP_SUMMARY:
    "/home/runner/work/_temp/_runner_file_commands/step_summary_job",
  GITHUB_OUTPUT: "/home/runner/work/_temp/_runner_file_commands/set_output_job",
  SUPABASE_ACCESS_TOKEN_LOJAS: "o-do-job-nunca-vai-ao-filho",
  SUPABASE_ACCESS_TOKEN: "o-do-job-nunca-vai-ao-filho",
  RUNNER_TEMP: "/home/runner/work/_temp",
});

/** Uma loja da org (assinante com o segredo da org), sem nome de loja de teste. */
const daOrg = (ref, extra = {}) => ({
  ref,
  classe: "assinante",
  apelido: "Loja",
  segredoDoToken: DA_ORG,
  functionsNomeadas: false,
  ...extra,
});

/** Um cadastro válido (lojas.cjs validarCadastro) com as lojas de cada cenário. */
const CADASTRO = validarCadastro({
  lojas: {
    loja: {
      ref: IKCOUS,
      classe: "legado",
      apelido: "loja",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN",
    },
    "loja-norte": daOrg("nnnnnnnnnnnnnnnnnnnn", { apelido: "Norte" }),
    "loja-sul": daOrg("ssssssssssssssssssss", { apelido: "Sul" }),
    "loja-propria": {
      ref: "pppppppppppppppppppp",
      classe: "assinante",
      apelido: "Propria",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_PROPRIA",
      functionsNomeadas: false,
    },
    // os refs da lista fixa, cadastrados com o segredo DA ORG e nome neutro:
    // só a lista fixa por ref os segura
    "ikcous-publicada": daOrg(IKCOUS, { apelido: "CAF" }),
    "loja-leste": daOrg(SAVY, { apelido: "Leste" }),
    "loja-oeste": daOrg(ALMEIDA, { apelido: "Oeste" }),
    "loja-centro": daOrg(BRAND_MELIZ, { apelido: "Centro" }),
    "loja-litoral": daOrg(SPACE, { apelido: "Litoral" }),
    // cliente real com "Almeida" no NOME (ref comum): o nome não a recusa
    "almeida-store": daOrg("tttttttttttttttttttt", {
      apelido: "Almeida Store",
    }),
  },
});

// ------------------------------------------------------------------ dublês

/** O relógio falso: agora(), dormir(ms) e agendar(ms, fn) → cancelar. */
function relogioFalso(t0 = Date.parse("2026-12-01T12:00:00Z")) {
  const r = {
    t: t0,
    timers: [],
    agora: () => r.t,
    dormir: (ms) => new Promise((ok) => r.agendar(ms, ok)),
    agendar(ms, fn) {
      const timer = { quando: r.t + ms, fn, vivo: true };
      r.timers.push(timer);
      return () => {
        timer.vivo = false;
      };
    },
    /** Anda `ms` e dispara, em ordem, os timers vencidos. */
    async avancar(ms) {
      const fim = r.t + ms;
      for (;;) {
        const proximo = r.timers
          .filter((x) => x.vivo && x.quando <= fim)
          .sort((a, b) => a.quando - b.quando)[0];
        if (!proximo) break;
        r.t = proximo.quando;
        proximo.vivo = false;
        proximo.fn();
        await escoar();
      }
      r.t = fim;
      await escoar();
    },
  };
  return r;
}

/** Deixa as promessas pendentes andarem. */
const escoar = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((ok) => setTimeout(ok, 0));
};

/** O filho falso: stdout/stderr, 'close' com (código, sinal), 'error'. */
class FilhoFalso extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.fechado = false;
  }
  escrever(texto, fluxo = "stdout") {
    this[fluxo].emit("data", new TextEncoder().encode(texto));
  }
  terminar(codigo = 0, sinal = null) {
    if (this.fechado) return;
    this.fechado = true;
    this.emit("exit", codigo, sinal);
    this.emit("close", codigo, sinal);
  }
}

/** O spawn espião: guarda cada chamada; `falhar` faz o próximo lançar. */
function spawnEspiao() {
  let pid = 1000;
  const s = (comando, args, opcoes) => {
    if (s.lancar) throw new Error(s.lancar);
    const filho = new FilhoFalso(++pid);
    s.chamadas.push({ comando, args, opcoes, filho });
    return filho;
  };
  s.chamadas = [];
  s.lancar = null;
  return s;
}

/** O livro falso: a API de criarLivro (T2) em memória, com a varredura real. */
function livroFalso() {
  let proximo = 2 ** 52 + 1;
  const l = {
    runs: new Map(),
    registros: [],
    conclusoes: [],
    recusarConcluir: null,
    registrar(run) {
      exigirSemSegredo(run, "livro");
      const quando = new Date().toISOString();
      const r = {
        databaseId: proximo++,
        workflow: run.workflow,
        displayTitle: run.displayTitle,
        headSha: run.headSha,
        inputs: { ...run.inputs },
        status: "in_progress",
        conclusion: "",
        createdAt: quando,
        updatedAt: quando,
      };
      l.runs.set(r.databaseId, { ...r, log: null });
      l.registros.push(run);
      return { ...r };
    },
    concluir(id, { conclusion, log }) {
      const r = l.runs.get(id);
      if (!r) throw new Error(`livro: run ${id} não está no livro`);
      if (r.status !== "in_progress")
        throw new Error(`livro: run ${id} já terminou`);
      if (l.recusarConcluir) l.recusarConcluir(log);
      exigirSemSegredo({ log }, "livro");
      r.status = "completed";
      r.conclusion = conclusion;
      r.log = log;
      r.updatedAt = new Date().toISOString();
      l.conclusoes.push({ id, conclusion, log });
      const { log: _l, ...copia } = r;
      return copia;
    },
  };
  return l;
}

/** Uma pasta de repositório falsa (só o que a cópia do deploy lê) e a pasta da frota. */
function pastas() {
  const raiz = Deno.makeTempDirSync({ prefix: "transporte-raiz-" });
  fs.mkdirSync(path.join(raiz, "supabase", "functions", "criar-pagamento"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(raiz, "supabase", "functions", "_shared"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(raiz, "supabase", "migrations"), { recursive: true });
  fs.mkdirSync(path.join(raiz, "supabase", ".temp"), { recursive: true });
  fs.writeFileSync(
    path.join(raiz, "supabase", "config.toml"),
    'project_id = "x"\n',
  );
  fs.writeFileSync(
    path.join(raiz, "supabase", "functions", "criar-pagamento", "index.ts"),
    "// criar\n",
  );
  fs.writeFileSync(
    path.join(raiz, "supabase", "functions", "_shared", "a.ts"),
    "// a\n",
  );
  fs.writeFileSync(
    path.join(raiz, "supabase", "migrations", "20261201000000_x.sql"),
    "select 1;\n",
  );
  fs.writeFileSync(path.join(raiz, "supabase", ".temp", "lixo"), "x\n");
  const pasta = Deno.makeTempDirSync({ prefix: "transporte-frota-" });
  return { raiz, pasta };
}

/** Monta um transporte com dublês; `extra` sobrescreve qualquer opção. */
function montar(extra = {}) {
  const { raiz, pasta } = pastas();
  const relogio = relogioFalso();
  const spawn = spawnEspiao();
  const livro = livroFalso();
  const mortes = [];
  const ecos = [];
  const t = criarTransporteLocal({
    sha: SHA,
    ramo: RAMO,
    raizDoRepo: raiz,
    pasta,
    livro,
    tokenDaOrg: TOKEN,
    relogio,
    spawn,
    prazosPorEtapa: PRAZOS_DO_TRANSPORTE_MS,
    deploysEmParalelo: 5,
    limiteDoLog: 1024 * 1024,
    cadastro: CADASTRO,
    ambienteBase: AMBIENTE_DO_JOB,
    matarGrupo: (pid, sinal) => mortes.push({ pid, sinal }),
    eco: (texto) => ecos.push(texto),
    ...extra,
  });
  return { t, raiz, pasta, relogio, spawn, livro, mortes, ecos };
}

const caminhoDispatch = (wf) =>
  `repos/${REPO_DA_FROTA}/actions/workflows/${wf}/dispatches`;
const disparar = (t, wf, inputs, ref = RAMO) =>
  t.api({
    metodo: "POST",
    caminho: caminhoDispatch(wf),
    corpo: { ref, inputs, return_run_details: true },
  });
const conferirEm = (projeto, extra = {}) => ({
  consulta: "235a-x",
  projeto,
  expected_sha: SHA,
  ...extra,
});
const aplicarEm = (projeto, extra = {}) => ({
  projeto,
  expected_sha: SHA,
  migracoes: "20261201000000_x.sql",
  ...extra,
});
const functionsEm = (projeto, extra = {}) => ({
  projeto,
  functions: "criar-pagamento",
  expected_sha: SHA,
  ...extra,
});

/** A recusa é 422 e nada foi registrado nem disparado. */
async function exigirRecusa(m, wf, inputs, trecho, ref = RAMO) {
  const r = await disparar(m.t, wf, inputs, ref);
  assertEquals(r.status, 422, JSON.stringify(r.corpo));
  assert(
    String(r.corpo?.message).includes(trecho),
    `a mensagem devia citar "${trecho}": ${r.corpo?.message}`,
  );
  assertEquals(m.livro.registros.length, 0, "nada registrado no livro");
  assertEquals(m.spawn.chamadas.length, 0, "nenhum filho disparado");
  assertEquals(m.t.emAndamento(), 0);
}

// ---------------------------------------------------------------- exports

Deno.test("WORKFLOWS_DO_TRANSPORTE são os três do banco e das functions, congelados, nunca rodar-na-nuvem", () => {
  assertEquals(
    [...WORKFLOWS_DO_TRANSPORTE].sort(),
    [APLICAR, CONFERIR, FUNCTIONS].sort(),
  );
  assert(Object.isFrozen(WORKFLOWS_DO_TRANSPORTE));
  assert(!WORKFLOWS_DO_TRANSPORTE.includes("rodar-na-nuvem.yml"));
  for (const wf of WORKFLOWS_DO_TRANSPORTE)
    assert(WORKFLOWS_DISPARAVEIS.includes(wf));
});

Deno.test("REFS_NUNCA_TOCADAS: IKCOUS, Savy e as três lojas de teste por ref, congelada", () => {
  assertEquals(
    Object.keys(REFS_NUNCA_TOCADAS).sort(),
    [ALMEIDA, BRAND_MELIZ, IKCOUS, SAVY, SPACE].sort(),
  );
  assert(Object.isFrozen(REFS_NUNCA_TOCADAS));
});

Deno.test("tituloDoRun é o run-name de cada YAML (com os padrões do workflow_dispatch)", () => {
  const raiz = path.resolve(
    path.dirname(
      new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    ),
    "..",
  );
  const runName = (wf) => {
    const texto = fs.readFileSync(
      path.join(raiz, ".github", "workflows", wf),
      "utf8",
    );
    const m = /^run-name: "(.*)"$/m.exec(texto);
    assert(m, `${wf} sem run-name`);
    return m[1];
  };
  const expandir = (modelo, inputs) =>
    modelo.replace(/\$\{\{ inputs\.([a-z_]+) \}\}/g, (_, k) => inputs[k]);
  const casos = [
    [CONFERIR, conferirEm("loja-norte")],
    [APLICAR, aplicarEm("loja-norte")],
    [
      FUNCTIONS,
      functionsEm("loja-norte", {
        functions: "criar-pagamento webhook-mercadopago",
      }),
    ],
  ];
  for (const [wf, inputs] of casos)
    assertEquals(tituloDoRun(wf, inputs), expandir(runName(wf), inputs));
  // input ausente = o padrão do YAML (consulta: backups; projeto: loja)
  assertEquals(
    tituloDoRun(CONFERIR, { projeto: "loja-norte" }),
    "conferir backups em loja-norte",
  );
  assertEquals(tituloDoRun(APLICAR, {}), "aplicar em loja: ");
  assertThrows(() => tituloDoRun("rodar-na-nuvem.yml", {}), Error, "fora");
});

// ---------------------------------------------------------- ambienteDoFilho

Deno.test("ambienteDoFilho: chaves EXATAS por tipo, e nada do ambiente do job vaza", () => {
  const passos = "/tmp/frota/passos/9/resumo-do-passo.md";
  const conferir = ambienteDoFilho("conferir", {
    tokenDaOrg: TOKEN,
    entradas: {
      PROJETO: "loja-norte",
      CONSULTA: "235a-x",
      GITHUB_SHA: SHA,
      GITHUB_STEP_SUMMARY: passos,
    },
    base: AMBIENTE_DO_JOB,
  });
  assertEquals(conferir, {
    PATH: AMBIENTE_DO_JOB.PATH,
    HOME: AMBIENTE_DO_JOB.HOME,
    [DA_ORG]: TOKEN,
    PROJETO: "loja-norte",
    CONSULTA: "235a-x",
    GITHUB_SHA: SHA,
    GITHUB_STEP_SUMMARY: passos,
  });
  const aplicar = ambienteDoFilho("aplicar", {
    tokenDaOrg: TOKEN,
    entradas: {
      PROJETO: "loja-norte",
      MIGRACOES: "a.sql",
      PERMITIR_REAPLICAR: "false",
      GITHUB_STEP_SUMMARY: passos,
    },
    base: AMBIENTE_DO_JOB,
  });
  assertEquals(
    Object.keys(aplicar).sort(),
    [
      "GITHUB_STEP_SUMMARY",
      "HOME",
      "MIGRACOES",
      "PATH",
      "PERMITIR_REAPLICAR",
      "PROJETO",
      DA_ORG,
    ].sort(),
  );
  assertEquals(aplicar[DA_ORG], TOKEN);
  const functions = ambienteDoFilho("functions", {
    tokenDaOrg: TOKEN,
    entradas: {
      PROJETO: "loja-norte",
      PEDIDAS: "criar-pagamento",
      EXPECTED_SHA: SHA,
      GITHUB_SHA: SHA,
      GITHUB_STEP_SUMMARY: passos,
      SUPABASE_WORKDIR: "/tmp/frota/passos/9/workdir",
    },
    base: AMBIENTE_DO_JOB,
  });
  assertEquals(
    Object.keys(functions).sort(),
    [
      "EXPECTED_SHA",
      "GITHUB_SHA",
      "GITHUB_STEP_SUMMARY",
      "HOME",
      "PATH",
      "PEDIDAS",
      "PROJETO",
      "SUPABASE_ACCESS_TOKEN",
      "SUPABASE_WORKDIR",
    ].sort(),
  );
  assertEquals(functions.SUPABASE_ACCESS_TOKEN, TOKEN);
  const cli = ambienteDoFilho("cli", {
    tokenDaOrg: TOKEN,
    entradas: {},
    base: AMBIENTE_DO_JOB,
  });
  assertEquals(cli, {
    PATH: AMBIENTE_DO_JOB.PATH,
    HOME: AMBIENTE_DO_JOB.HOME,
    SUPABASE_ACCESS_TOKEN: TOKEN,
  });
  for (const amb of [conferir, aplicar, functions, cli]) {
    for (const proibida of [
      "GH_TOKEN",
      "GITHUB_TOKEN",
      "CONFERIR_BANCO_API_BASE",
      "GITHUB_OUTPUT",
      "RUNNER_TEMP",
    ])
      assert(!Object.hasOwn(amb, proibida), `${proibida} vazou`);
    assert(
      amb.GITHUB_STEP_SUMMARY === undefined ||
        amb.GITHUB_STEP_SUMMARY === passos,
      "o resumo do JOB vazou",
    );
  }
  assertEquals(AMBIENTE_BASE_DO_FILHO, ["PATH", "HOME"]);
  assert(Object.isFrozen(ENTRADAS_DO_FILHO));
});

Deno.test("ambienteDoFilho recusa entrada que falta, entrada a mais, tipo desconhecido, token vazio e PATH ausente", () => {
  const ok = {
    PROJETO: "p",
    CONSULTA: "c",
    GITHUB_SHA: SHA,
    GITHUB_STEP_SUMMARY: "/x",
  };
  assertThrows(
    () =>
      ambienteDoFilho("conferir", {
        tokenDaOrg: TOKEN,
        entradas: { ...ok, GH_TOKEN: "x" },
        base: AMBIENTE_DO_JOB,
      }),
    Error,
    "GH_TOKEN",
  );
  assertThrows(
    () =>
      ambienteDoFilho("conferir", {
        tokenDaOrg: TOKEN,
        entradas: { ...ok, CONFERIR_BANCO_API_BASE: "x" },
        base: AMBIENTE_DO_JOB,
      }),
    Error,
    "CONFERIR_BANCO_API_BASE",
  );
  const { CONSULTA: _c, ...semConsulta } = ok;
  assertThrows(
    () =>
      ambienteDoFilho("conferir", {
        tokenDaOrg: TOKEN,
        entradas: semConsulta,
        base: AMBIENTE_DO_JOB,
      }),
    Error,
    "CONSULTA",
  );
  assertThrows(
    () =>
      ambienteDoFilho("rodar-na-nuvem", {
        tokenDaOrg: TOKEN,
        entradas: {},
        base: AMBIENTE_DO_JOB,
      }),
    Error,
    "tipo",
  );
  assertThrows(
    () =>
      ambienteDoFilho("cli", {
        tokenDaOrg: "",
        entradas: {},
        base: AMBIENTE_DO_JOB,
      }),
    Error,
    "token",
  );
  assertThrows(
    () =>
      ambienteDoFilho("cli", {
        tokenDaOrg: "com espaço",
        entradas: {},
        base: AMBIENTE_DO_JOB,
      }),
    Error,
    "token",
  );
  assertThrows(
    () =>
      ambienteDoFilho("cli", {
        tokenDaOrg: TOKEN,
        entradas: {},
        base: { HOME: "/h" },
      }),
    Error,
    "PATH",
  );
});

// ------------------------------------------------------------------ recusas

Deno.test("recusa 422: workflow fora da lista do transporte (rodar-na-nuvem, deploy do front)", async () => {
  await exigirRecusa(montar(), "rodar-na-nuvem.yml", { ref: RAMO }, "fora");
  await exigirRecusa(montar(), "deploy.yml", { projeto: "loja-norte" }, "fora");
});

Deno.test("recusa 422: ref do dispatch diferente do ramo", async () => {
  await exigirRecusa(
    montar(),
    CONFERIR,
    conferirEm("loja-norte"),
    "ramo",
    "main",
  );
});

Deno.test("recusa 422: expected_sha diferente do sha do job (e ausente)", async () => {
  await exigirRecusa(
    montar(),
    APLICAR,
    aplicarEm("loja-norte", { expected_sha: OUTRO_SHA }),
    "expected_sha",
  );
  const { expected_sha: _e, ...sem } = aplicarEm("loja-norte");
  await exigirRecusa(montar(), APLICAR, sem, "expected_sha");
});

Deno.test("recusa 422: lojas.cjs validar falha (loja desconhecida; classe legado)", async () => {
  await exigirRecusa(
    montar(),
    CONFERIR,
    conferirEm("loja-que-nao-existe"),
    "lojas.cjs validar",
  );
  await exigirRecusa(
    montar(),
    CONFERIR,
    conferirEm("loja"),
    "lojas.cjs validar",
  );
});

Deno.test("recusa 422: segredo da loja diferente do segredo da org (TOKEN_FORA_DA_ORG)", async () => {
  await exigirRecusa(
    montar(),
    FUNCTIONS,
    functionsEm("loja-propria"),
    "TOKEN_FORA_DA_ORG",
  );
});

for (const [nome, projeto, ref] of [
  ["IKCOUS (pelo nome de sempre)", "ikcous-publicada", IKCOUS],
  ["Savy", "loja-leste", SAVY],
  ["Almeida", "loja-oeste", ALMEIDA],
  ["Brand Meliz", "loja-centro", BRAND_MELIZ],
  ["Space", "loja-litoral", SPACE],
]) {
  Deno.test(`recusa 422: ${nome} pela LISTA FIXA de ref (${ref}), mesmo com o segredo da org e nome neutro`, async () => {
    for (const [wf, inputs] of [
      [CONFERIR, conferirEm(projeto)],
      [APLICAR, aplicarEm(projeto)],
      [FUNCTIONS, functionsEm(projeto)],
    ])
      await exigirRecusa(montar(), wf, inputs, ref);
  });
}

Deno.test("cliente real com 'Almeida' no nome (ref comum, segredo da org) NÃO é recusada: o nome não decide, o ref sim (era o defeito de 02/12)", async () => {
  const m = montar();
  const r = await disparar(m.t, APLICAR, aplicarEm("almeida-store"));
  assertEquals(r.status, 200, JSON.stringify(r.corpo));
  assertEquals(m.spawn.chamadas.length, 1, "o filho partiu");
});

Deno.test("recusa 422: input fora de INPUTS_POR_WORKFLOW (permitir_reaplicar, ikcous_original)", async () => {
  await exigirRecusa(
    montar(),
    APLICAR,
    aplicarEm("loja-norte", { permitir_reaplicar: "true" }),
    "permitir_reaplicar",
  );
  await exigirRecusa(
    montar(),
    CONFERIR,
    conferirEm("loja-norte", { ikcous_original: "true" }),
    "ikcous_original",
  );
  assert(!INPUTS_POR_WORKFLOW[APLICAR].includes("permitir_reaplicar"));
});

Deno.test("recusa 422: publicar-functions sem o input obrigatório functions", async () => {
  const { functions: _f, ...sem } = functionsEm("loja-norte");
  await exigirRecusa(montar(), FUNCTIONS, sem, "functions");
});

Deno.test("recusa 422: input com cara de segredo nunca chega ao livro", async () => {
  await exigirRecusa(
    montar(),
    CONFERIR,
    conferirEm("loja-norte", {
      consulta: "sbp_0123456789abcdef0123456789abcdef01234567",
    }),
    "segredo",
  );
});

Deno.test("caminho que não é dispatch nem run deste repositório = 404, nada criado", async () => {
  const m = montar();
  const outro = await m.t.api({
    metodo: "POST",
    caminho: `repos/outro/repo/actions/workflows/${CONFERIR}/dispatches`,
    corpo: { ref: RAMO, inputs: conferirEm("loja-norte") },
  });
  assertEquals(outro.status, 404);
  const cancelar = await m.t.api({
    metodo: "POST",
    caminho: `repos/${REPO_DA_FROTA}/actions/runs/1/cancel`,
  });
  assertEquals(cancelar.status, 404);
  assertEquals(m.livro.registros.length, 0);
  assertEquals(m.spawn.chamadas.length, 0);
});

// ----------------------------------------------------------- caminho feliz

Deno.test("conferir: registra com o título do run-name, roda conferir-banco.cjs com o ambiente exato, 200 com o id", async () => {
  const m = montar();
  const r = await disparar(m.t, CONFERIR, conferirEm("loja-norte"));
  assertEquals(r.status, 200);
  const id = r.corpo.workflow_run_id;
  assertEquals(r.corpo, { workflow_run_id: id, run_url: null, html_url: null });
  assertEquals(m.livro.registros, [
    {
      workflow: CONFERIR,
      displayTitle: "conferir 235a-x em loja-norte",
      headSha: SHA,
      inputs: conferirEm("loja-norte"),
    },
  ]);
  assertEquals(m.spawn.chamadas.length, 1);
  const c = m.spawn.chamadas[0];
  assertEquals(c.comando, "node");
  assertEquals(c.args, ["scripts/publicacao/conferir-banco.cjs"]);
  assertEquals(c.opcoes.cwd, m.raiz);
  assertEquals(
    c.opcoes.detached,
    true,
    "grupo de processos próprio (o kill do prazo é no grupo)",
  );
  const resumo = path.join(m.pasta, "passos", String(id), "resumo-do-passo.md");
  assertEquals(c.opcoes.env, {
    PATH: AMBIENTE_DO_JOB.PATH,
    HOME: AMBIENTE_DO_JOB.HOME,
    [DA_ORG]: TOKEN,
    PROJETO: "loja-norte",
    CONSULTA: "235a-x",
    GITHUB_SHA: SHA,
    GITHUB_STEP_SUMMARY: resumo,
  });
  assert(fs.existsSync(resumo), "o resumo do passo existe desde o início");
  assertEquals(m.t.emAndamento(), 1);
  // o GET do run é o que o dispararRun confere
  const g = await m.t.api({
    metodo: "GET",
    caminho: `repos/${REPO_DA_FROTA}/actions/runs/${id}`,
  });
  assertEquals(g.status, 200);
  assertEquals(g.corpo.id, id);
  assertEquals(g.corpo.path, `.github/workflows/${CONFERIR}`);
  assertEquals(g.corpo.head_branch, RAMO);
  assertEquals(g.corpo.event, "workflow_dispatch");
  assertEquals(g.corpo.head_sha, SHA);
  // o filho termina: stdout+stderr no livro, success
  fs.appendFileSync(resumo, "## resumo\n");
  c.filho.escrever("VEREDITO-CONSULTA ok\n");
  c.filho.escrever("aviso no stderr\n", "stderr");
  c.filho.terminar(0);
  await escoar();
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].conclusion, "success");
  assert(m.livro.conclusoes[0].log.includes("VEREDITO-CONSULTA ok"));
  assert(m.livro.conclusoes[0].log.includes("aviso no stderr"));
  assert(
    m.ecos.join("\n").includes("## resumo"),
    "o resumo do passo é ecoado no log do job",
  );
  assertEquals(m.t.emAndamento(), 0);
  const run = await m.t.lerRun(id);
  assertEquals(run.databaseId, id);
  assertEquals(run.status, "completed");
  assertEquals(run.conclusion, "success");
  assertEquals(run.headSha, SHA);
  assertEquals(run.displayTitle, "conferir 235a-x em loja-norte");
  assertEquals(run.url, null);
  assertEquals(Object.keys(run).sort(), [
    "conclusion",
    "createdAt",
    "databaseId",
    "displayTitle",
    "headSha",
    "status",
    "updatedAt",
    "url",
  ]);
});

Deno.test("aplicar: roda aplicar-migrations.cjs com o token pelo NOME do segredo da org e PERMITIR_REAPLICAR=false", async () => {
  const m = montar();
  const r = await disparar(m.t, APLICAR, aplicarEm("loja-norte"));
  assertEquals(r.status, 200);
  const c = m.spawn.chamadas[0];
  assertEquals(
    [c.comando, ...c.args],
    ["node", "scripts/publicacao/aplicar-migrations.cjs"],
  );
  assertEquals(c.opcoes.env, {
    PATH: AMBIENTE_DO_JOB.PATH,
    HOME: AMBIENTE_DO_JOB.HOME,
    [DA_ORG]: TOKEN,
    PROJETO: "loja-norte",
    MIGRACOES: "20261201000000_x.sql",
    PERMITIR_REAPLICAR: "false",
    GITHUB_STEP_SUMMARY: path.join(
      m.pasta,
      "passos",
      String(r.corpo.workflow_run_id),
      "resumo-do-passo.md",
    ),
  });
  assertEquals(
    m.livro.registros[0].displayTitle,
    "aplicar em loja-norte: 20261201000000_x.sql",
  );
  c.filho.terminar(1);
  await escoar();
  assertEquals(
    m.livro.conclusoes[0].conclusion,
    "failure",
    "código ≠ 0 = failure",
  );
});

Deno.test("functions: roda publicar-functions-da-loja.sh loja (nunca deploy cru), com --workdir próprio por deploy", async () => {
  const m = montar();
  const r1 = await disparar(m.t, FUNCTIONS, functionsEm("loja-norte"));
  const r2 = await disparar(m.t, FUNCTIONS, functionsEm("loja-sul"));
  assertEquals([r1.status, r2.status], [200, 200]);
  const [c1, c2] = m.spawn.chamadas;
  assertEquals(
    [c1.comando, ...c1.args],
    ["bash", "scripts/publicacao/publicar-functions-da-loja.sh", "loja"],
  );
  for (const c of m.spawn.chamadas) {
    assert(
      !c.args.some((a) => /functions\s+deploy|^deploy$/.test(a)),
      "nunca supabase functions deploy cru",
    );
    assert(c.comando !== "supabase");
  }
  const id1 = r1.corpo.workflow_run_id;
  const wd1 = path.join(m.pasta, "passos", String(id1), "workdir");
  assertEquals(c1.opcoes.env, {
    PATH: AMBIENTE_DO_JOB.PATH,
    HOME: AMBIENTE_DO_JOB.HOME,
    SUPABASE_ACCESS_TOKEN: TOKEN,
    PROJETO: "loja-norte",
    PEDIDAS: "criar-pagamento",
    EXPECTED_SHA: SHA,
    GITHUB_SHA: SHA,
    GITHUB_STEP_SUMMARY: path.join(
      m.pasta,
      "passos",
      String(id1),
      "resumo-do-passo.md",
    ),
    SUPABASE_WORKDIR: wd1,
  });
  assertEquals(c1.opcoes.cwd, m.raiz, "o .sh roda da raiz do repositório");
  assert(
    c1.opcoes.env.SUPABASE_WORKDIR !== c2.opcoes.env.SUPABASE_WORKDIR,
    "workdir próprio por deploy",
  );
  // a cópia tem o que o deploy lê (config.toml e functions/), sem .temp
  assert(fs.existsSync(path.join(wd1, "supabase", "config.toml")));
  assert(
    fs.existsSync(
      path.join(wd1, "supabase", "functions", "criar-pagamento", "index.ts"),
    ),
  );
  assert(
    fs.existsSync(path.join(wd1, "supabase", "functions", "_shared", "a.ts")),
  );
  assert(
    !fs.existsSync(path.join(wd1, "supabase", ".temp")),
    "a .temp do checkout não vai para o workdir",
  );
  assertEquals(
    m.livro.registros[0].displayTitle,
    "publicar functions em loja-norte: criar-pagamento",
  );
});

// ---------------------------------------------------------------- semáforo

Deno.test("semáforo: no máximo deploysEmParalelo filhos de functions; o próximo parte quando um termina", async () => {
  const m = montar({ deploysEmParalelo: 2 });
  const ids = [];
  for (const p of ["loja-norte", "loja-sul", "loja-norte"]) {
    const r = await disparar(m.t, FUNCTIONS, functionsEm(p));
    assertEquals(r.status, 200);
    ids.push(r.corpo.workflow_run_id);
  }
  // conferir e aplicar não esperam o semáforo da CPU
  await disparar(m.t, CONFERIR, conferirEm("loja-sul"));
  assertEquals(
    m.spawn.chamadas.length,
    3,
    "2 deploys + 1 conferir; o 3º deploy espera",
  );
  assertEquals(m.t.emAndamento(), 3);
  // o 3º está registrado e em andamento (o run existe), só não partiu
  assertEquals(
    (
      await m.t.api({
        metodo: "GET",
        caminho: `repos/${REPO_DA_FROTA}/actions/runs/${ids[2]}`,
      })
    ).status,
    200,
  );
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals(m.spawn.chamadas.length, 4);
  assertEquals(
    m.spawn.chamadas[3].opcoes.env.SUPABASE_WORKDIR,
    path.join(m.pasta, "passos", String(ids[2]), "workdir"),
  );
});

Deno.test("deploysEmParalelo: padrão 5, teto 10, inteiro positivo", () => {
  assertThrows(
    () => montar({ deploysEmParalelo: 11 }),
    Error,
    "deploysEmParalelo",
  );
  assertThrows(
    () => montar({ deploysEmParalelo: 0 }),
    Error,
    "deploysEmParalelo",
  );
  assertThrows(
    () => montar({ deploysEmParalelo: 2.5 }),
    Error,
    "deploysEmParalelo",
  );
  const m = montar({ deploysEmParalelo: undefined });
  assert(m.t);
});

// ------------------------------------------------------------------- prazo

Deno.test("prazo vencido: mata o GRUPO de processos e conclui timed_out (o run nunca fica in_progress)", async () => {
  const m = montar();
  const r = await disparar(m.t, CONFERIR, conferirEm("loja-norte"));
  const c = m.spawn.chamadas[0];
  await m.relogio.avancar(PRAZOS_DO_TRANSPORTE_MS.conferir - 1);
  assertEquals(m.mortes, [], "antes do prazo, ninguém morre");
  await m.relogio.avancar(1);
  assertEquals(m.mortes, [{ pid: c.filho.pid, sinal: "SIGKILL" }]);
  c.filho.escrever("parcial\n");
  c.filho.terminar(null, "SIGKILL");
  await escoar();
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].conclusion, "timed_out");
  assert(m.livro.conclusoes[0].log.includes("parcial"));
  assert(m.livro.conclusoes[0].log.includes("prazo"));
  assertEquals(
    (await m.t.lerRun(r.corpo.workflow_run_id)).conclusion,
    "timed_out",
  );
});

Deno.test("prazo do aplicar mata o grupo, mas o apply morto fica EM ANDAMENTO (pode ter gravado: INCERTO, nunca FALHOU)", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  await m.relogio.avancar(PRAZOS_DO_TRANSPORTE_MS.aplicar);
  assertEquals(m.mortes.length, 1);
  m.spawn.chamadas[0].filho.escrever("aplicando 20261201000000_x.sql\n");
  m.spawn.chamadas[0].filho.terminar(null, "SIGKILL");
  await escoar();
  assertEquals(m.livro.conclusoes, [], "nada concluído");
  assertEquals(m.livro.runs.get(id).status, "in_progress");
  assertEquals(
    m.t.emAndamento(),
    0,
    "o filho morreu; o run é que segue em aberto",
  );
  const run = await m.t.lerRun(id);
  assertEquals([run.status, run.conclusion], ["in_progress", ""]);
  assert(
    m.ecos.join("\n").includes(String(id)),
    "o log do job diz qual apply ficou em aberto",
  );
});

Deno.test("aplicar morto por SINAL ALHEIO (não foi o transporte) = EM ANDAMENTO, nada concluído", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.terminar(null, "SIGTERM");
  await escoar();
  assertEquals(m.mortes, [], "ninguém do transporte matou");
  assertEquals(m.livro.conclusoes, []);
  assertEquals(m.livro.runs.get(id).status, "in_progress");
  assertEquals((await m.t.lerRun(id)).status, "in_progress");
});

Deno.test("conferir e functions mortos por sinal alheio continuam failure (só o apply pode ter gravado)", async () => {
  const m = montar();
  await disparar(m.t, CONFERIR, conferirEm("loja-norte"));
  await disparar(m.t, FUNCTIONS, functionsEm("loja-sul"));
  for (const c of m.spawn.chamadas) c.filho.terminar(null, "SIGTERM");
  await escoar();
  assertEquals(
    m.livro.conclusoes.map((c) => c.conclusion),
    ["failure", "failure"],
  );
});

Deno.test("o apply em aberto pelo prazo: o esperarRun de verdade dá INCERTO/PRAZO, nunca FALHOU", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const espera = esperarRun({
    id,
    etapa: "aplicar",
    lerRun: m.t.lerRun,
    relogio: m.relogio,
  });
  await m.relogio.avancar(PRAZOS_DO_TRANSPORTE_MS.aplicar);
  m.spawn.chamadas[0].filho.terminar(null, "SIGKILL");
  await escoar();
  await m.relogio.avancar(PRAZOS_POR_ETAPA_MS.aplicar);
  const w = await espera;
  assertEquals([w.estado, w.motivo], ["INCERTO", "PRAZO"]);
});

Deno.test("prazo conta do DISPARO: o 6º deploy, que esperou 19 min no semáforo, morre aos 20 min do disparo (antes de o esperarRun desistir)", async () => {
  const m = montar({ deploysEmParalelo: 5 });
  const ids = [];
  for (let i = 0; i < 6; i++)
    ids.push(
      (
        await disparar(
          m.t,
          FUNCTIONS,
          functionsEm(i % 2 ? "loja-sul" : "loja-norte"),
        )
      ).corpo.workflow_run_id,
    );
  assertEquals(m.spawn.chamadas.length, 5, "o 6º espera vaga");
  const espera = esperarRun({
    id: ids[5],
    etapa: "functions",
    lerRun: m.t.lerRun,
    relogio: m.relogio,
  });
  // um deploy termina aos 19 min: o 6º parte com 1 min de prazo restante
  await m.relogio.avancar(19 * 60_000);
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals(m.spawn.chamadas.length, 6);
  const sexto = m.spawn.chamadas[5].filho;
  await m.relogio.avancar(60_000 - 1);
  assert(!m.mortes.some((x) => x.pid === sexto.pid), "ainda dentro do prazo");
  await m.relogio.avancar(1);
  assert(
    m.mortes.some((x) => x.pid === sexto.pid),
    "morto aos 20 min do DISPARO, não aos 39 da partida",
  );
  for (const c of m.spawn.chamadas.slice(1)) c.filho.terminar(null, "SIGKILL");
  await escoar();
  await m.relogio.avancar(60_000);
  const w = await espera;
  assertEquals([w.estado, w.conclusao], ["FALHOU", "timed_out"]);
  assert(w.esperouMs < PRAZOS_POR_ETAPA_MS.functions);
});

Deno.test("prazo conta do DISPARO: o deploy que nem partiu até o prazo conclui timed_out sem filho", async () => {
  const m = montar({ deploysEmParalelo: 1 });
  await disparar(m.t, FUNCTIONS, functionsEm("loja-norte"));
  const naFila = (await disparar(m.t, FUNCTIONS, functionsEm("loja-sul"))).corpo
    .workflow_run_id;
  await m.relogio.avancar(PRAZOS_DO_TRANSPORTE_MS.functions);
  const c = m.livro.conclusoes.find((x) => x.id === naFila);
  assertEquals(c?.conclusion, "timed_out");
  assert(c.log.includes("nada rodou"));
  // o 1º morre no prazo; a vaga que abre não faz o da fila partir
  m.spawn.chamadas[0].filho.terminar(null, "SIGKILL");
  await escoar();
  assertEquals(m.spawn.chamadas.length, 1);
  assertEquals(m.livro.conclusoes.length, 2);
});

Deno.test("functions: mais que a lista fechada (13) = 422; o prazo máximo cabe no do esperarRun", async () => {
  const raiz = path.resolve(
    path.dirname(
      new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    ),
    "..",
  );
  const sh = fs.readFileSync(
    path.join(raiz, "scripts", "publicacao", "publicar-functions-da-loja.sh"),
    "utf8",
  );
  const { financeiras, nomeadas } = aceitasPeloWorkflow(sh);
  assertEquals(
    MAXIMO_DE_FUNCTIONS_POR_DEPLOY,
    new Set([...financeiras, ...nomeadas]).size,
  );
  const nomes = Array.from(
    { length: MAXIMO_DE_FUNCTIONS_POR_DEPLOY + 1 },
    (_, i) => `f${i}-x`,
  ).join(" ");
  await exigirRecusa(
    montar(),
    FUNCTIONS,
    functionsEm("loja-norte", { functions: nomes }),
    "functions",
  );
  // a trava do construtor conta o pior caso (13 × 60 s) contra o esperarRun
  assert(
    MAXIMO_DE_FUNCTIONS_POR_DEPLOY * PRAZO_MINIMO_POR_FUNCTION_MS <
      PRAZOS_POR_ETAPA_MS.functions,
  );
  assertThrows(
    () =>
      montar({
        prazosPorEtapa: {
          ...PRAZOS_DO_TRANSPORTE_MS,
          functions: PRAZOS_POR_ETAPA_MS.functions - 1,
        },
      }),
    Error,
    "functions",
  );
});

Deno.test("prazo das functions: pelo menos 60 s por function pedida", async () => {
  const m = montar({
    prazosPorEtapa: { ...PRAZOS_DO_TRANSPORTE_MS, functions: 60_000 },
  });
  await disparar(
    m.t,
    FUNCTIONS,
    functionsEm("loja-norte", {
      functions: "criar-pagamento,webhook-mercadopago reconciliar-pagamentos",
    }),
  );
  await m.relogio.avancar(2 * PRAZO_MINIMO_POR_FUNCTION_MS);
  assertEquals(m.mortes, [], "3 functions = 3 min, não 1");
  await m.relogio.avancar(PRAZO_MINIMO_POR_FUNCTION_MS);
  assertEquals(m.mortes.length, 1);
  // "cobranca" são as cinco financeiras
  const m2 = montar({
    prazosPorEtapa: { ...PRAZOS_DO_TRANSPORTE_MS, functions: 60_000 },
  });
  await disparar(
    m2.t,
    FUNCTIONS,
    functionsEm("loja-norte", { functions: "cobranca" }),
  );
  await m2.relogio.avancar(5 * PRAZO_MINIMO_POR_FUNCTION_MS - 1);
  assertEquals(m2.mortes, []);
  await m2.relogio.avancar(1);
  assertEquals(m2.mortes.length, 1);
});

Deno.test("prazos: os padrões são 10/25/20 min, e cada um fica ABAIXO do de esperar.mjs", () => {
  assertEquals(PRAZOS_DO_TRANSPORTE_MS, {
    conferir: 10 * 60_000,
    aplicar: 25 * 60_000,
    functions: 20 * 60_000,
  });
  for (const etapa of ["conferir", "aplicar", "functions"]) {
    assert(PRAZOS_DO_TRANSPORTE_MS[etapa] < PRAZOS_POR_ETAPA_MS[etapa]);
    assertThrows(
      () =>
        montar({
          prazosPorEtapa: {
            ...PRAZOS_DO_TRANSPORTE_MS,
            [etapa]: PRAZOS_POR_ETAPA_MS[etapa],
          },
        }),
      Error,
      etapa,
    );
  }
  assertEquals(PRAZO_MINIMO_POR_FUNCTION_MS, 60_000);
});

// -------------------------------------------------------------------- log

// T6w (01/12/2026): o apply que SAIU COM 0 já mudou o banco. Se o log dele é
// grande demais ou o livro o recusa (segredo), concluir `failure` diria "o
// banco não mudou" — o contrário do que houve. Ele fica EM ANDAMENTO (o
// esperarRun lê INCERTO/PRAZO e a T6 resolve pelo ledger, D11), com o motivo no
// log do job e NUNCA o conteúdo do log. Só o apply: conferir e functions não
// mudam o banco e seguem `failure`, e o apply que saiu com código != 0 também.

// um valor FALSO, com a forma de um token Supabase: sbp_ + 40 hex inventados
const SEGREDO_FALSO = `sbp_${"feedface".repeat(5)}`;
const UM_MIB = 1024 * 1024;

/** Tudo que o transporte devolve ou grava sobre o run: nada disso leva o log. */
async function tudoQueSaiu(m, id) {
  const get = await m.t.api({
    metodo: "GET",
    caminho: `repos/${REPO_DA_FROTA}/actions/runs/${id}`,
  });
  return JSON.stringify([
    [...m.livro.runs.values()],
    m.livro.conclusoes,
    m.livro.registros,
    m.ecos,
    await m.t.lerRun(id),
    get.corpo,
  ]);
}

/** O apply fica em aberto: nada concluído, o run segue in_progress. */
async function exigirEmAberto(m, id) {
  assertEquals(m.livro.conclusoes, [], "nada concluído");
  assertEquals(m.livro.runs.get(id).status, "in_progress");
  const run = await m.t.lerRun(id);
  assertEquals([run.status, run.conclusion], ["in_progress", ""]);
  assertEquals(
    m.t.emAndamento(),
    0,
    "o filho fechou; o run é que segue aberto",
  );
}

Deno.test("apply com saída 0 e log com SEGREDO: o livro recusa, mas o banco já mudou — fica EM ANDAMENTO, nunca failure, e o segredo não vai a lugar nenhum", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const c = m.spawn.chamadas[0];
  c.filho.escrever(`aplicando; ${SEGREDO_FALSO} vazou\n`);
  c.filho.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  const ecos = m.ecos.join("\n");
  assert(ecos.includes(String(id)), "o log do job diz qual apply ficou aberto");
  assert(ecos.includes("segredo"), `o motivo (segredo): ${ecos}`);
  assert(
    !(await tudoQueSaiu(m, id)).includes("feedface"),
    "o conteúdo do log não aparece em campo nenhum",
  );
});

Deno.test("apply com saída 0 e o VALOR do token da org no log (sem o padrão de segredo): EM ANDAMENTO, sem o valor em lugar nenhum", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.escrever(`eco ${TOKEN}\n`, "stderr");
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  assert(m.ecos.join("\n").includes("token"), "o motivo está no log do job");
  assert(!(await tudoQueSaiu(m, id)).includes(TOKEN));
});

Deno.test("apply com saída 0 e log de 1 MiB + 1 byte: EM ANDAMENTO com o motivo (tamanho); o conteúdo não é gravado", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.escrever("x".repeat(UM_MIB + 1));
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  const ecos = m.ecos.join("\n");
  assert(ecos.includes(String(UM_MIB + 1)), `o tamanho no motivo: ${ecos}`);
  assert(ecos.includes(String(UM_MIB)), "e o limite");
  assert(!(await tudoQueSaiu(m, id)).includes("xxxxxxxx"));
  assertEquals(m.mortes, [], "ninguém matou o filho: ele saiu sozinho");
});

Deno.test("apply com saída 0 e 1 MiB + 1 byte em PEDAÇOS (cada um pequeno): também fica EM ANDAMENTO", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const f = m.spawn.chamadas[0].filho;
  for (let i = 0; i < 16; i++) f.escrever("y".repeat(UM_MIB / 16));
  f.escrever("z", "stderr");
  f.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
});

Deno.test("apply com saída 0 e log de EXATAMENTE 1 MiB: ainda cabe (limite inclusivo) — conclui success com o log inteiro", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.escrever("x".repeat(UM_MIB));
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].conclusion, "success");
  assertEquals(m.livro.conclusoes[0].log.length, UM_MIB);
  assertEquals((await m.t.lerRun(id)).conclusion, "success");
  assertEquals(m.ecos, [], "nada a avisar");
});

// T6w-b: o limite é em BYTES (o que o livro grava), nunca em caracteres. "é"
// tem 2 bytes em UTF-8: um log pode ter menos caracteres que o limite e mais
// bytes. Mata o mutante que conta `toString().length` em vez de `buf.length`.
Deno.test("apply com saída 0 e log de 'é' (2 bytes): o limite conta BYTES, não caracteres — MiB + 2 bytes com menos de MiB caracteres fica EM ANDAMENTO", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const letras = UM_MIB / 2 + 1;
  assert(letras < UM_MIB, "menos caracteres que o limite");
  m.spawn.chamadas[0].filho.escrever("é".repeat(letras));
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  assert(
    m.ecos.join("\n").includes(String(UM_MIB + 2)),
    "o motivo diz os BYTES (MiB + 2), não os caracteres",
  );
});

Deno.test("apply com saída 0 e 'é' x (MiB/2) = EXATAMENTE MiB bytes: cabe (limite inclusivo em bytes) — success com o log inteiro", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.escrever("é".repeat(UM_MIB / 2));
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].conclusion, "success");
  assertEquals(m.livro.conclusoes[0].log.length, UM_MIB / 2);
  assertEquals((await m.t.lerRun(id)).conclusion, "success");
  assertEquals(m.ecos, []);
});

Deno.test("apply com saída 0 e um 'é' PARTIDO entre dois pedaços: o log sai íntegro (os bytes se juntam antes de virar texto)", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const f = m.spawn.chamadas[0].filho;
  const bytes = new TextEncoder().encode("aé!");
  f.stdout.emit("data", bytes.subarray(0, 2)); // "a" + o 1º byte do "é"
  f.stdout.emit("data", bytes.subarray(2)); // o 2º byte do "é" + "!"
  f.terminar(0);
  await escoar();
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].log, "aé!");
  assertEquals((await m.t.lerRun(id)).conclusion, "success");
});

// T6w-b: o token da org pode chegar PARTIDO (dois pedaços do stdout, ou um do
// stdout e outro do stderr): a busca é no log INTEIRO, nunca só no último
// pedaço. Mata o mutante que checa só `partes.at(-1)`. Nem a metade aparece.
Deno.test("apply com saída 0 e o token da org PARTIDO entre dois pedaços do stdout: EM ANDAMENTO, e nem a metade dele aparece em lugar nenhum", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const meio = Math.floor(TOKEN.length / 2);
  const f = m.spawn.chamadas[0].filho;
  f.escrever(`aplicando ${TOKEN.slice(0, meio)}`);
  f.escrever(`${TOKEN.slice(meio)} fim\n`);
  f.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  const tudo = await tudoQueSaiu(m, id);
  assert(!tudo.includes(TOKEN), "o token inteiro");
  assert(!tudo.includes(TOKEN.slice(0, meio)), "a 1ª metade");
  assert(!tudo.includes(TOKEN.slice(meio)), "a 2ª metade");
  assert(m.ecos.join("\n").includes("token"), "o motivo está no log do job");
});

Deno.test("apply com saída 0 e o token da org PARTIDO entre o stdout e o stderr: EM ANDAMENTO, sem nenhuma das metades", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const meio = 10;
  const f = m.spawn.chamadas[0].filho;
  f.escrever(`a ${TOKEN.slice(0, meio)}`);
  f.escrever(`${TOKEN.slice(meio)} b\n`, "stderr");
  f.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  const tudo = await tudoQueSaiu(m, id);
  assert(!tudo.includes(TOKEN));
  assert(!tudo.includes(TOKEN.slice(0, meio)), "a 1ª metade");
  assert(!tudo.includes(TOKEN.slice(meio)), "a 2ª metade");
});

Deno.test("apply com saída 0 e um segredo com a forma sbp_ PARTIDO entre dois pedaços: o livro o recusa e o run fica EM ANDAMENTO", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const f = m.spawn.chamadas[0].filho;
  f.escrever(`x ${SEGREDO_FALSO.slice(0, 7)}`);
  f.escrever(`${SEGREDO_FALSO.slice(7)}\n`);
  f.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  assert(!(await tudoQueSaiu(m, id)).includes("feedface"));
});

Deno.test("apply com saída 0 e o livro recusando o concluir por OUTRO motivo: EM ANDAMENTO (nada de failure por cima de um banco que mudou)", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  let tentativas = 0;
  m.livro.recusarConcluir = () => {
    tentativas++;
    throw new Error("livro: o disco não gravou");
  };
  m.spawn.chamadas[0].filho.escrever("aplicado\n");
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  assertEquals(tentativas, 1, "uma tentativa só: não tenta failure depois");
  const ecos = m.ecos.join("\n");
  assert(ecos.includes(String(id)));
  assert(ecos.includes("o disco não gravou"), `o motivo: ${ecos}`);
});

Deno.test("apply EM ANDAMENTO por log recusado: o esperarRun de verdade dá INCERTO/PRAZO, nunca FALHOU nem SUCESSO", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const espera = esperarRun({
    id,
    etapa: "aplicar",
    lerRun: m.t.lerRun,
    relogio: m.relogio,
  });
  m.spawn.chamadas[0].filho.escrever(`${SEGREDO_FALSO}\n`);
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  await m.relogio.avancar(PRAZOS_POR_ETAPA_MS.aplicar);
  const w = await espera;
  assertEquals([w.estado, w.motivo], ["INCERTO", "PRAZO"]);
});

Deno.test("apply EM ANDAMENTO por log recusado: o encerrar não o conclui nem o mata, e o resto do job segue", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.escrever("x".repeat(UM_MIB + 1));
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  // a próxima loja roda normalmente
  const id2 = (await disparar(m.t, APLICAR, aplicarEm("loja-sul"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[1].filho.terminar(0);
  await escoar();
  assertEquals(m.livro.runs.get(id2).conclusion, "success");
  const fim = await m.t.encerrar({ motivo: "fim", esperaMs: 0 });
  assertEquals(fim.cancelados, []);
  assertEquals(m.mortes, []);
  assertEquals(m.livro.runs.get(id).status, "in_progress");
  assertEquals(m.livro.conclusoes.length, 1, "só a da outra loja");
});

Deno.test("apply com código != 0 continua failure (o filho falhou; o banco não mudou): log grande ou com segredo vira 'log recusado' saneado", async () => {
  for (const [codigo, escrita, motivo] of [
    [1, "x".repeat(UM_MIB + 1), "bytes"],
    [1, `vazou ${SEGREDO_FALSO}\n`, "segredo"],
    [2, `eco ${TOKEN}\n`, "token"],
    [1, "falhou simples\n", null],
  ]) {
    const m = montar();
    const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
      .workflow_run_id;
    m.spawn.chamadas[0].filho.escrever(escrita);
    m.spawn.chamadas[0].filho.terminar(codigo);
    await escoar();
    assertEquals(m.livro.conclusoes.length, 1, `código ${codigo}`);
    assertEquals(m.livro.conclusoes[0].conclusion, "failure");
    assertEquals((await m.t.lerRun(id)).conclusion, "failure");
    if (motivo) {
      assert(m.livro.conclusoes[0].log.startsWith("log recusado: "));
      assert(m.livro.conclusoes[0].log.includes(motivo));
    }
    const tudo = await tudoQueSaiu(m, id);
    assert(!tudo.includes("feedface") && !tudo.includes(TOKEN));
  }
});

// T6w-b: o evento 'error' do filho seguido de 'close' com 0. Para o apply é o
// mesmo caso do log recusado: o processo SAIU com 0, o banco pode ter mudado, e
// concluir `failure` diria o contrário. Fica EM ANDAMENTO (D11).
Deno.test("apply cujo filho emite 'error' e depois fecha com 0: o banco já mudou — fica EM ANDAMENTO, nunca failure; o motivo vai ao log do job e o conteúdo do log, nunca", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const f = m.spawn.chamadas[0].filho;
  f.escrever("CONTEUDO-DO-LOG-QUE-NAO-SAI\n");
  f.emit("error", new Error("EPIPE qualquer"));
  f.terminar(0);
  await escoar();
  await exigirEmAberto(m, id);
  const ecos = m.ecos.join("\n");
  assert(ecos.includes(String(id)), "o log do job diz qual apply ficou aberto");
  assert(ecos.includes("error"), `o motivo (o evento error): ${ecos}`);
  assert(ecos.includes("EPIPE qualquer"), "e o que o filho disse");
  assert(
    !(await tudoQueSaiu(m, id)).includes("CONTEUDO-DO-LOG-QUE-NAO-SAI"),
    "o conteúdo do log não aparece em campo nenhum",
  );
  assertEquals(m.mortes, [], "ninguém matou o filho: ele saiu sozinho");
});

Deno.test("apply com 'error' e saída 0: o esperarRun de verdade dá INCERTO, nunca FALHOU nem SUCESSO", async () => {
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  const espera = esperarRun({
    id,
    etapa: "aplicar",
    lerRun: m.t.lerRun,
    relogio: m.relogio,
  });
  m.spawn.chamadas[0].filho.emit("error", new Error("EPIPE qualquer"));
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  await m.relogio.avancar(PRAZOS_POR_ETAPA_MS.aplicar);
  const w = await espera;
  assertEquals([w.estado, w.motivo], ["INCERTO", "PRAZO"]);
});

Deno.test("apply com 'error' e código != 0, ou 'error' antes de o filho existir: continua failure (o filho falhou; o banco não mudou)", async () => {
  // código != 0: o processo falhou, nada gravou
  const m = montar();
  const id = (await disparar(m.t, APLICAR, aplicarEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.emit("error", new Error("EPIPE qualquer"));
  m.spawn.chamadas[0].filho.terminar(1);
  await escoar();
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].conclusion, "failure");
  assert(m.livro.conclusoes[0].log.includes("o filho falhou: EPIPE qualquer"));
  assertEquals((await m.t.lerRun(id)).conclusion, "failure");
  assertEquals(m.ecos, []);
  // sem pid: o processo nem existiu (spawn ENOENT) — nada rodou
  const n = montar();
  await disparar(n.t, APLICAR, aplicarEm("loja-norte"));
  const filho = n.spawn.chamadas[0].filho;
  filho.pid = undefined;
  filho.emit("error", new Error("spawn node ENOENT"));
  filho.terminar(0); // o 'close' que chegue depois não muda nada
  await escoar();
  assertEquals(n.livro.conclusoes.length, 1);
  assertEquals(n.livro.conclusoes[0].conclusion, "failure");
  assert(n.livro.conclusoes[0].log.includes("ENOENT"));
  assertEquals(n.ecos, []);
  // o spawn que lança (nem chegou a partir)
  const o = montar();
  o.spawn.lancar = "spawn node EACCES";
  await disparar(o.t, APLICAR, aplicarEm("loja-norte"));
  assertEquals(o.livro.conclusoes.length, 1);
  assertEquals(o.livro.conclusoes[0].conclusion, "failure");
  assertEquals(o.ecos, []);
});

Deno.test("conferir e functions com 'error' e saída 0 continuam failure (só o apply pode ter gravado)", async () => {
  for (const [wf, inputs] of [
    [CONFERIR, conferirEm("loja-norte")],
    [FUNCTIONS, functionsEm("loja-norte")],
  ]) {
    const m = montar();
    const id = (await disparar(m.t, wf, inputs)).corpo.workflow_run_id;
    m.spawn.chamadas[0].filho.emit("error", new Error("EPIPE qualquer"));
    m.spawn.chamadas[0].filho.terminar(0);
    await escoar();
    assertEquals(m.livro.conclusoes.length, 1, wf);
    assertEquals(m.livro.conclusoes[0].conclusion, "failure", wf);
    assert(m.livro.conclusoes[0].log.includes("o filho falhou: EPIPE"));
    assertEquals((await m.t.lerRun(id)).conclusion, "failure", wf);
    assertEquals(m.ecos, [], wf);
  }
});

Deno.test("conferir e functions com saída 0 e log grande ou com segredo continuam failure (não mudam o banco)", async () => {
  for (const [wf, inputs] of [
    [CONFERIR, conferirEm("loja-norte")],
    [FUNCTIONS, functionsEm("loja-norte")],
  ]) {
    for (const escrita of [
      "x".repeat(UM_MIB + 1),
      `vazou ${SEGREDO_FALSO}\n`,
      `eco ${TOKEN}\n`,
    ]) {
      const m = montar();
      const id = (await disparar(m.t, wf, inputs)).corpo.workflow_run_id;
      m.spawn.chamadas[0].filho.escrever(escrita);
      m.spawn.chamadas[0].filho.terminar(0);
      await escoar();
      assertEquals(m.livro.conclusoes.length, 1, wf);
      assertEquals(m.livro.conclusoes[0].conclusion, "failure", wf);
      assert(m.livro.conclusoes[0].log.startsWith("log recusado: "));
      assertEquals(m.ecos, []);
      assert(!(await tudoQueSaiu(m, id)).includes("feedface"));
    }
  }
});

Deno.test("log com o VALOR do token da org (sem o padrão de segredo) também é recusado", async () => {
  const m = montar();
  await disparar(m.t, CONFERIR, conferirEm("loja-norte"));
  m.spawn.chamadas[0].filho.escrever(`eco ${TOKEN}\n`, "stderr");
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals(m.livro.conclusoes[0].conclusion, "failure");
  assert(m.livro.conclusoes[0].log.startsWith("log recusado: "));
  assert(!m.livro.conclusoes[0].log.includes(TOKEN));
});

Deno.test("log acima do limiteDoLog: conclui failure com 'log recusado' (tamanho)", async () => {
  const m = montar({ limiteDoLog: 64 });
  await disparar(m.t, CONFERIR, conferirEm("loja-norte"));
  m.spawn.chamadas[0].filho.escrever("x".repeat(200));
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals(m.livro.conclusoes[0].conclusion, "failure");
  assert(m.livro.conclusoes[0].log.startsWith("log recusado: "));
  assert(m.livro.conclusoes[0].log.includes("64"));
});

Deno.test("o livro recusa o concluir por outro motivo: ainda assim conclui failure saneado", async () => {
  const m = montar();
  await disparar(m.t, CONFERIR, conferirEm("loja-norte"));
  let vez = 0;
  m.livro.recusarConcluir = () => {
    if (vez++ === 0) throw new Error("livro: o run tem 2 MiB");
  };
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].conclusion, "failure");
  assertEquals(
    m.livro.conclusoes[0].log,
    "log recusado: livro: o run tem 2 MiB",
  );
});

Deno.test("o filho que nem parte (spawn lança ou 'error'): failure no livro, nada in_progress", async () => {
  const m = montar();
  m.spawn.lancar = "spawn node ENOENT";
  const r = await disparar(m.t, CONFERIR, conferirEm("loja-norte"));
  assertEquals(r.status, 200, "o run foi registrado: ele existe e falhou");
  assertEquals(m.livro.conclusoes.length, 1);
  assertEquals(m.livro.conclusoes[0].conclusion, "failure");
  assert(m.livro.conclusoes[0].log.includes("ENOENT"));
  m.spawn.lancar = null;
  await disparar(m.t, CONFERIR, conferirEm("loja-sul"));
  const c = m.spawn.chamadas[0];
  c.filho.emit("error", new Error("spawn bash EACCES"));
  c.filho.terminar(-2);
  await escoar();
  assertEquals(
    m.livro.conclusoes.length,
    2,
    "uma conclusão só, mesmo com error e close",
  );
  assertEquals(m.livro.conclusoes[1].conclusion, "failure");
  assertEquals(m.t.emAndamento(), 0);
});

// ------------------------------------------------------------------ lerRun

Deno.test("lerRun espera até 15 s o filho terminar antes de responder", async () => {
  const m = montar();
  const id = (await disparar(m.t, CONFERIR, conferirEm("loja-norte"))).corpo
    .workflow_run_id;
  const c = m.spawn.chamadas[0];
  // o filho termina dentro dos 15 s: a resposta já vem completed
  const p1 = m.t.lerRun(id);
  await m.relogio.avancar(5_000);
  c.filho.terminar(0);
  await escoar();
  assertEquals((await p1).status, "completed");
  // outro que não termina: depois de 15 s, responde in_progress
  const id2 = (await disparar(m.t, CONFERIR, conferirEm("loja-sul"))).corpo
    .workflow_run_id;
  let respondeu = null;
  m.t.lerRun(id2).then((r) => (respondeu = r));
  await m.relogio.avancar(14_999);
  assertEquals(respondeu, null, "ainda esperando");
  await m.relogio.avancar(1);
  assertEquals(respondeu?.status, "in_progress");
  assertEquals(respondeu?.conclusion, "");
});

Deno.test("lerRun e GET do run: id desconhecido ou restaurado (do livro, de outro processo) = 404", async () => {
  const m = montar();
  // um run que está no livro mas não foi disparado por ESTE transporte
  const restaurado = m.livro.registrar({
    workflow: CONFERIR,
    displayTitle: "conferir x em loja-norte",
    headSha: SHA,
    inputs: {},
  });
  for (const id of [restaurado.databaseId, 12345, 2 ** 52 + 999]) {
    const e = await assertRejects(() => m.t.lerRun(id));
    assertEquals(e.status, 404);
    const g = await m.t.api({
      metodo: "GET",
      caminho: `repos/${REPO_DA_FROTA}/actions/runs/${id}`,
    });
    assertEquals(g.status, 404);
  }
});

// ---------------------------------------------------------------- encerrar

Deno.test("encerrar: para de aceitar, espera, mata o grupo; conferir/functions = cancelled; o APPLY morto fica EM ANDAMENTO", async () => {
  const m = montar({ deploysEmParalelo: 1 });
  const idConferir = (await disparar(m.t, CONFERIR, conferirEm("loja-norte")))
    .corpo.workflow_run_id;
  const idAplicar = (await disparar(m.t, APLICAR, aplicarEm("loja-sul"))).corpo
    .workflow_run_id;
  const idFunctions = (
    await disparar(m.t, FUNCTIONS, functionsEm("loja-norte"))
  ).corpo.workflow_run_id;
  const idNaFila = (await disparar(m.t, FUNCTIONS, functionsEm("loja-sul")))
    .corpo.workflow_run_id;
  assertEquals(m.spawn.chamadas.length, 3, "o 2º deploy espera na fila");
  let fim = null;
  m.t
    .encerrar({ motivo: "JANELA_FECHOU", esperaMs: 30_000 })
    .then((r) => (fim = r));
  await escoar();
  // a fila nunca parte: conclui cancelled sem filho
  assertEquals(
    m.livro.conclusoes.find((c) => c.id === idNaFila)?.conclusion,
    "cancelled",
  );
  // depois de encerrar, nenhum dispatch novo
  const tarde = await disparar(m.t, CONFERIR, conferirEm("loja-sul"));
  assertEquals(tarde.status, 422);
  assert(tarde.corpo.message.includes("encerrado"));
  assertEquals(m.spawn.chamadas.length, 3);
  // ninguém morre antes da espera
  await m.relogio.avancar(29_999);
  assertEquals(m.mortes, []);
  await m.relogio.avancar(1);
  assertEquals(
    m.mortes.map((x) => x.sinal),
    ["SIGKILL", "SIGKILL", "SIGKILL"],
  );
  for (const c of m.spawn.chamadas) c.filho.terminar(null, "SIGKILL");
  await escoar();
  assert(fim, "encerrar terminou");
  assertEquals(
    m.livro.conclusoes.find((c) => c.id === idConferir)?.conclusion,
    "cancelled",
  );
  assertEquals(
    m.livro.conclusoes.find((c) => c.id === idFunctions)?.conclusion,
    "cancelled",
  );
  assertEquals(
    m.livro.conclusoes.find((c) => c.id === idAplicar),
    undefined,
    "o apply morto NÃO é concluído",
  );
  assertEquals(
    m.livro.runs.get(idAplicar).status,
    "in_progress",
    "fica EM ANDAMENTO no livro (vira INCERTO, D11)",
  );
  assertEquals(fim.aplicarEmAndamento, [idAplicar]);
  assertEquals(m.t.emAndamento(), 0);
});

Deno.test("encerrar: o filho que termina sozinho durante a espera conclui pelo código, sem kill", async () => {
  const m = montar();
  await disparar(m.t, APLICAR, aplicarEm("loja-norte"));
  let fim = null;
  m.t.encerrar({ motivo: "FIM", esperaMs: 30_000 }).then((r) => (fim = r));
  await m.relogio.avancar(1_000);
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assert(fim);
  assertEquals(m.mortes, []);
  assertEquals(m.livro.conclusoes[0].conclusion, "success");
  assertEquals(fim.aplicarEmAndamento, []);
});

// ------------------------------------- o contrato com quem consome (loja.mjs)

Deno.test("contrato: o dispararRun e o esperarRun de verdade conversam com o transporte (DISPARADO→SUCESSO, RECUSADO, 404→API_RECUSOU)", async () => {
  const m = montar();
  const ritmo = { vez: async () => {} };
  const d = await dispararRun({
    disparo: {
      workflow: CONFERIR,
      ref: RAMO,
      inputs: conferirEm("loja-norte"),
    },
    api: m.t.api,
    relogio: m.relogio,
    ritmo,
  });
  assertEquals(d.estado, "DISPARADO", JSON.stringify(d));
  const espera = esperarRun({
    id: d.runId,
    etapa: "conferir",
    lerRun: m.t.lerRun,
    relogio: m.relogio,
  });
  m.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals((await espera).estado, "SUCESSO");
  const recusado = await dispararRun({
    disparo: {
      workflow: APLICAR,
      ref: RAMO,
      inputs: aplicarEm("ikcous-publicada"),
    },
    api: m.t.api,
    relogio: m.relogio,
    ritmo,
  });
  assertEquals(recusado.estado, "RECUSADO");
  assertEquals(recusado.http, 422);
  const restaurado = m.livro.registrar({
    workflow: APLICAR,
    displayTitle: "aplicar em loja-norte: x",
    headSha: SHA,
    inputs: {},
  });
  const w = await esperarRun({
    id: restaurado.databaseId,
    etapa: "aplicar",
    lerRun: m.t.lerRun,
    relogio: m.relogio,
  });
  assertEquals([w.estado, w.motivo, w.http], ["INCERTO", "API_RECUSOU", 404]);
});

// ------------------------------------------------ limpeza ao encerrar o run

Deno.test("limpeza ao fechar (sucesso e erro): remove workdir do disco, esvazia partes e preserva lerRun", async () => {
  for (const [rotulo, codigo, conclusaoEsperada] of [
    ["sucesso", 0, "success"],
    ["erro", 1, "failure"],
  ]) {
    const m = montar();
    const id = (await disparar(m.t, FUNCTIONS, functionsEm("loja-norte"))).corpo
      .workflow_run_id;
    const c = m.spawn.chamadas[0];
    const wd = path.join(m.pasta, "passos", String(id), "workdir");
    assert(
      fs.existsSync(wd),
      `${rotulo}: workdir existe enquanto o filho está vivo`,
    );
    c.filho.escrever("chunk-1\n");
    c.filho.escrever("chunk-2\n", "stderr");

    const origConcat = Buffer.concat;
    let partesVistas = null;
    let tamanhoNoConcat = 0;
    Buffer.concat = (lista, total) => {
      partesVistas = lista;
      tamanhoNoConcat = lista.length;
      return origConcat(lista, total);
    };
    try {
      c.filho.terminar(codigo);
      await escoar();
    } finally {
      Buffer.concat = origConcat;
    }

    assert(
      !fs.existsSync(wd),
      `${rotulo}: workdir foi removido do disco após aoFechar`,
    );
    assert(
      tamanhoNoConcat >= 2,
      `${rotulo}: Buffer.concat leu os pedaços antes de esvaziar`,
    );
    assertEquals(
      partesVistas.length,
      0,
      `${rotulo}: e.partes foi esvaziado após aoFechar`,
    );
    // dado tardio depois de fechado não volta a encher e.partes
    c.filho.escrever("tardio\n");
    assertEquals(partesVistas.length, 0);
    // lerRun e GET seguem lendo o resultado intacto (e permanece no Map runs)
    const lido = await m.t.lerRun(id);
    assertEquals(lido.status, "completed", rotulo);
    assertEquals(lido.conclusion, conclusaoEsperada, rotulo);
    const get = await m.t.api({
      metodo: "GET",
      caminho: `repos/${REPO_DA_FROTA}/actions/runs/${id}`,
    });
    assertEquals(get.status, 200);
    assertEquals(get.corpo.conclusion, conclusaoEsperada);
  }
});

Deno.test("limpeza ao fechar (deixarEmAndamento e deixarIncerto): limpa workdir e partes sem perder lerRun", async () => {
  const removidos = [];
  const fsEspiao = {
    ...fs,
    rmSync(caminho, opcoes) {
      removidos.push({ caminho, opcoes });
      return fs.rmSync(caminho, opcoes);
    },
  };
  const m = montar({ fs: fsEspiao });

  // 1) apply morto por sinal alheio -> ramo deixarEmAndamento
  const idAndamento = (await disparar(m.t, APLICAR, aplicarEm("loja-norte")))
    .corpo.workflow_run_id;
  m.spawn.chamadas[0].filho.escrever("parcial-apply\n");
  m.spawn.chamadas[0].filho.terminar(null, "SIGTERM");
  await escoar();
  assert(
    removidos.some(
      (r) =>
        r.caminho ===
          path.join(m.pasta, "passos", String(idAndamento), "workdir") &&
        r.opcoes?.recursive === true &&
        r.opcoes?.force === true,
    ),
    "deixarEmAndamento chama rmSync best-effort",
  );
  assertEquals((await m.t.lerRun(idAndamento)).status, "in_progress");

  // 2) apply com evento 'error' + saída 0 -> ramo deixarIncerto direto em aoFechar
  const idIncertoErro = (await disparar(m.t, APLICAR, aplicarEm("loja-sul")))
    .corpo.workflow_run_id;
  const f2 = m.spawn.chamadas[1].filho;
  f2.escrever("erro-e-zero\n");
  f2.emit("error", new Error("EPIPE"));
  f2.terminar(0);
  await escoar();
  assert(
    removidos.some(
      (r) =>
        r.caminho ===
        path.join(m.pasta, "passos", String(idIncertoErro), "workdir"),
    ),
    "deixarIncerto (error+0) chama rmSync best-effort",
  );
  assertEquals((await m.t.lerRun(idIncertoErro)).status, "in_progress");

  // 3) apply saída 0 com token vazado -> ramo deixarIncerto dentro de concluir
  const idIncertoLog = (await disparar(m.t, APLICAR, aplicarEm("loja-norte")))
    .corpo.workflow_run_id;
  const f3 = m.spawn.chamadas[2].filho;
  f3.escrever(`eco ${TOKEN}\n`);
  const origConcat = Buffer.concat;
  let partesVistas = null;
  Buffer.concat = (lista, total) => {
    partesVistas = lista;
    return origConcat(lista, total);
  };
  try {
    f3.terminar(0);
    await escoar();
  } finally {
    Buffer.concat = origConcat;
  }
  assertEquals(
    partesVistas.length,
    0,
    "deixarIncerto (log recusado) esvazia e.partes",
  );
  assertEquals((await m.t.lerRun(idIncertoLog)).status, "in_progress");
});

Deno.test("limpeza no encerrar() (normal e fallback quando filho ignora SIGKILL): remove workdir, esvazia partes e preserva lerRun", async () => {
  // Caso A: filho fecha após SIGKILL
  const m1 = montar();
  const id1 = (await disparar(m1.t, FUNCTIONS, functionsEm("loja-norte"))).corpo
    .workflow_run_id;
  const wd1 = path.join(m1.pasta, "passos", String(id1), "workdir");
  assert(fs.existsSync(wd1));
  m1.spawn.chamadas[0].filho.escrever("parcial-kill\n");
  const p1 = m1.t.encerrar({ motivo: "FIM", esperaMs: 0 });
  await m1.relogio.avancar(0);
  assertEquals(m1.mortes.length, 1, "encerrar mandou SIGKILL no filho");
  m1.spawn.chamadas[0].filho.terminar(null, "SIGKILL");
  await p1;
  assert(!fs.existsSync(wd1), "workdir removido após encerrar normal");
  assertEquals((await m1.t.lerRun(id1)).conclusion, "cancelled");

  // Caso B: filho NÃO fecha após SIGKILL (cai no fallback de encerrar)
  const m2 = montar();
  const id2 = (await disparar(m2.t, FUNCTIONS, functionsEm("loja-sul"))).corpo
    .workflow_run_id;
  const wd2 = path.join(m2.pasta, "passos", String(id2), "workdir");
  assert(fs.existsSync(wd2));
  m2.spawn.chamadas[0].filho.escrever("parcial-travado\n");

  const origConcat = Buffer.concat;
  let partesVistas = null;
  let tamanhoNoConcat = 0;
  Buffer.concat = (lista, total) => {
    partesVistas = lista;
    tamanhoNoConcat = lista.length;
    return origConcat(lista, total);
  };
  try {
    const p2 = m2.t.encerrar({ motivo: "FIM", esperaMs: 0 });
    await m2.relogio.avancar(0);
    assertEquals(
      m2.mortes.length,
      1,
      "encerrar mandou SIGKILL no filho travado",
    );
    // avança ESPERA_DEPOIS_DO_KILL_MS (10 s) sem o filho emitir close
    await m2.relogio.avancar(10_000);
    await p2;
  } finally {
    Buffer.concat = origConcat;
  }
  assert(
    !fs.existsSync(wd2),
    "workdir removido mesmo no fallback de encerrar()",
  );
  assert(tamanhoNoConcat >= 1);
  assertEquals(
    partesVistas.length,
    0,
    "e.partes esvaziado no fallback de encerrar()",
  );
  assertEquals((await m2.t.lerRun(id2)).conclusion, "cancelled");
});

Deno.test("limpeza best-effort: erro EBUSY em fs.rmSync (ou fs sem rmSync) não derruba aoFechar", async () => {
  // 1) rmSync lança EBUSY
  let tentativas = 0;
  const fsComEbusy = {
    ...fs,
    rmSync() {
      tentativas++;
      throw Object.assign(new Error("EBUSY: resource busy or locked"), {
        code: "EBUSY",
      });
    },
  };
  const m = montar({ fs: fsComEbusy });
  const id = (await disparar(m.t, FUNCTIONS, functionsEm("loja-norte"))).corpo
    .workflow_run_id;
  m.spawn.chamadas[0].filho.escrever("ok\n");
  const origConcat = Buffer.concat;
  let partesVistas = null;
  Buffer.concat = (lista, total) => {
    partesVistas = lista;
    return origConcat(lista, total);
  };
  try {
    m.spawn.chamadas[0].filho.terminar(0);
    await escoar();
  } finally {
    Buffer.concat = origConcat;
  }
  assertEquals(tentativas, 1, "tentou apagar o workdir");
  assertEquals(
    partesVistas.length,
    0,
    "e.partes foi esvaziado mesmo com EBUSY",
  );
  assertEquals((await m.t.lerRun(id)).conclusion, "success");
  assertEquals(m.t.emAndamento(), 0);

  // 2) fs stub sem rmSync (optional chaining)
  const { rmSync: _ignorar, ...fsSemRmSync } = fs;
  const m2 = montar({ fs: fsSemRmSync });
  const id2 = (await disparar(m2.t, FUNCTIONS, functionsEm("loja-sul"))).corpo
    .workflow_run_id;
  m2.spawn.chamadas[0].filho.terminar(0);
  await escoar();
  assertEquals((await m2.t.lerRun(id2)).conclusion, "success");
});

// ------------------------------------------------------------- construção

Deno.test("criarTransporteLocal recusa uso errado antes de qualquer coisa", () => {
  assertThrows(() => montar({ sha: "abc" }), Error, "sha");
  assertThrows(() => montar({ ramo: "" }), Error, "ramo");
  assertThrows(() => montar({ tokenDaOrg: "" }), Error, "token");
  assertThrows(() => montar({ livro: {} }), Error, "livro");
  assertThrows(() => montar({ spawn: null }), Error, "spawn");
  assertThrows(() => montar({ limiteDoLog: 0 }), Error, "limiteDoLog");
});
