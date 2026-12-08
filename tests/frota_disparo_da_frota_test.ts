// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são a pasta temporária criada aqui. */
/**
 * scripts/frota/orquestrador/disparo-da-frota.mjs — o orquestrador dispara UM
 * frota.yml por versão, espera, confere o artefato e decide o código de saída
 * (E2, T10, PLANO-E2-UM-DISPARO-POR-VERSAO-01-12). Nada de rede: o gh, a API
 * de dispatch, o relógio e o leitor do artefato (o da T9) são dublês.
 *
 * O QUE ESTES TESTES MEDEM (cada um tem o mutante que o derruba):
 *  - as entradas do frota.yml saem dos números do orquestrador e de mais nada:
 *    o login só vale `sim` com booleano verdadeiro, as `resolucoes` só chegam
 *    de texto validado, e NENHUMA mensagem de recusa repete o valor recebido;
 *  - a prova do canário vem do diário (o maior run SUCESSO do canário) ou da
 *    flag; sem nenhuma das duas nada é disparado;
 *  - outro frota.yml em andamento, ou a lista que não se lê = nada disparado;
 *  - UM POST só, que nunca repete (nem no limite);
 *  - o desfecho do job: só `success` + artefato validado pelo leitor da T9 +
 *    run igual ao disparado + diário do job sem pendência vira PRONTA (0);
 *    qualquer outra coisa não promove, com o código certo (1/2/3/4/5);
 *  - frota.yml cancelado ANTES de o programa começar = "não rodou" (1), nunca
 *    INCERTO; cancelado no meio ou sem prova de que não começou = INCERTO (3);
 *  - o job que sai 2 manda o dono para um COMMIT NOVO na base, nunca para
 *    apagar o run.
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  EM_VOO_DO_JOB_PADRAO,
  MAXIMO_DE_RESOLUCOES,
  PASSO_DA_FROTA,
  PASSO_DA_VARREDURA,
  PASSO_SEM_ARTEFATO,
  PRAZO_DA_FROTA_MS,
  classificarFalhaDoJob,
  conferirArtefato,
  entradasDaFrota,
  frotasAtivas,
  lerCanarioProva,
  lerResolucoes,
  levarAsLojasDaOrgPeloJob,
  lojasSemProvaNoDiario,
  pendentesDoDiarioDoJob,
  programaComecou,
  provaDoCanarioNoDiario,
  resumoDoJobMd,
  varreduraFalhou,
} from "../scripts/frota/orquestrador/disparo-da-frota.mjs";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";

const SHA = "1".repeat(40);
const ANT = "2".repeat(40);
const TOPO = "3".repeat(40);
const RAMO = "claude/app-major-upgrade-wmc8x2";
const C = "canariocanariocanari";
const L2 = "lojadoislojadoisloja";
const RUN = 46_400_000_001;
const PROVA = 46_300_000_005;
const SENTINELA = "SENTINELA-DO-VALOR-DIGITADO";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const MIN = 60_000;

// ---------------------------------------------------------------- dados

const disp = (n, workflow, runId, over = {}) => ({
  id: `${C}#${n}`,
  etapa: "conferir",
  consulta: "9a-x",
  workflow,
  ref: RAMO,
  inputs: { projeto: "ikcous-publicada" },
  situacao: "TERMINOU",
  runId,
  resultado: { estado: "SUCESSO" },
  ...over,
});
const diarioCom = (disparos, ref = C) => ({
  versao: 1,
  sha: SHA,
  lojas: { [ref]: { disparos } },
});
const DIARIO_DO_CANARIO = diarioCom([
  disp(1, "aplicar-migrations.yml", PROVA + 10),
  disp(2, "conferir-banco-da-loja.yml", PROVA),
  disp(3, "publicar-functions.yml", PROVA - 3),
]);

const resp = (status, corpo = null, headers = {}) => ({
  status,
  headers: new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  ),
  corpo,
});

function relogioFalso() {
  let t = T0;
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms}: laço sem fim`);
      t += ms;
    },
    passou: () => t - T0,
  };
}

/** A API de dispatch falsa: um POST cria o run RUN; o GET devolve o run do pedido. */
function apiFalsa(o = {}) {
  const chamadas = [];
  const api = async (p) => {
    chamadas.push(structuredClone(p));
    if (p.metodo === "POST") {
      if (o.postLanca) throw new Error("conexão perdida");
      return (
        o.post ??
        resp(200, {
          workflow_run_id: RUN,
          run_url: `https://api.github.com/repos/o/r/actions/runs/${RUN}`,
          html_url: `https://github.com/o/r/actions/runs/${RUN}`,
        })
      );
    }
    return (
      o.get ??
      resp(200, {
        id: RUN,
        path: ".github/workflows/frota.yml",
        head_branch: RAMO,
        event: "workflow_dispatch",
        head_sha: SHA,
        status: "queued",
      })
    );
  };
  return {
    api,
    chamadas,
    posts: () => chamadas.filter((c) => c.metodo === "POST"),
  };
}

/** lerRun: as fases do run, na ordem (a última repete). */
function lerRunFalso(fases) {
  const fila = [...fases];
  const lidos = [];
  return {
    lerRun: async (id) => {
      lidos.push(id);
      const f = fila.length > 1 ? fila.shift() : fila[0];
      if (f instanceof Error) throw f;
      return {
        databaseId: id,
        url: `https://github.com/o/r/actions/runs/${id}`,
        ...f,
      };
    },
    lidos,
  };
}
const CONCLUIDO = (conclusion) => [
  { status: "queued" },
  { status: "in_progress" },
  { status: "completed", conclusion },
];

/** O texto do `gh run view --log-failed`: `job<TAB>passo<TAB>hora linha`. */
const linhaDoLog = (passo, texto) =>
  `frota\t${passo}\t2026-12-01T15:00:00.0000000Z ${texto}`;
const saidaDoPasso = (passo, codigo) =>
  linhaDoLog(passo, `##[error]Process completed with exit code ${codigo}.`);
const PASSOS_OK = (frota = "success") => [
  {
    name: "Confere as entradas antes de checkout e de segredos",
    status: "completed",
    conclusion: "success",
    number: 1,
  },
  {
    name: `${PASSO_DA_FROTA} (unico passo com o programa e o segredo da org)`,
    status: "completed",
    conclusion: frota,
    number: 5,
  },
];
const JOBS = (steps) => ({
  jobs: [{ name: "frota", status: "completed", conclusion: "failure", steps }],
});

/** O gh falso: lista do frota.yml, `run view --json jobs` e `run view --log-failed`. */
function rodarGhFalso(o = {}) {
  const chamadas = [];
  const rodarGh = async (args) => {
    chamadas.push(args);
    if (args[0] === "api" && /workflows\/frota\.yml\/runs/.test(args[1])) {
      if (o.listaLanca) throw new Error("gh api falhou");
      if (o.listaTorta) return "isto não é json";
      const url = new URL(`https://x/${args[1]}`);
      const pagina = Number(url.searchParams.get("page") ?? 1);
      const por = Number(url.searchParams.get("per_page"));
      const todos = o.frotas ?? [];
      return JSON.stringify({
        total_count: todos.length,
        workflow_runs: todos.slice((pagina - 1) * por, pagina * por),
      });
    }
    if (args[0] === "run" && args[1] === "view" && args.includes("--json")) {
      if (o.jobsLanca) throw new Error("gh run view falhou");
      return JSON.stringify(o.jobs ?? JOBS(PASSOS_OK("failure")));
    }
    if (
      args[0] === "run" &&
      args[1] === "view" &&
      args.includes("--log-failed")
    ) {
      if (o.logLanca) throw new Error("gh run view --log-failed falhou");
      return o.logFalho ?? "";
    }
    throw new Error(`gh inesperado: ${args.join(" ")}`);
  };
  return { rodarGh, chamadas };
}
const frotaRest = (id, status, over = {}) => ({
  id,
  status,
  conclusion: status === "completed" ? "success" : null,
  head_sha: SHA,
  created_at: new Date(T0 - 60 * MIN).toISOString(),
  ...over,
});

const DIARIO_DO_JOB = {
  versao: 1,
  sha: SHA,
  lojas: {
    [L2]: {
      disparos: [disp(1, "aplicar-migrations.yml", 9, { id: `${L2}#1` })],
    },
  },
};
const carregarOk =
  (over = {}) =>
  async () => ({
    valido: true,
    runId: RUN,
    runsDoLivro: [RUN],
    livro: {},
    diario: DIARIO_DO_JOB,
    ...over,
  });

/** O contexto completo de uma chamada; `o` troca o que o caso quer testar. */
function montar(o = {}) {
  const api = apiFalsa(o.api);
  const rr = lerRunFalso(o.fases ?? CONCLUIDO("success"));
  const gh = rodarGhFalso(o.gh);
  const relogio = relogioFalso();
  const linhas = [];
  const carregamentos = [];
  const contexto = {
    sha: SHA,
    shaAnterior: ANT,
    ramo: RAMO,
    canario: C,
    login: [],
    depoisDoCanario: false,
    emVoo: null,
    resolucoes: null,
    canarioProva: null,
    diarioEstado: DIARIO_DO_CANARIO,
    quantas: 3,
    refsDoJob: [L2],
    api: api.api,
    lerRun: rr.lerRun,
    relogio,
    rodarGh: gh.rodarGh,
    portao: {
      topoDoRamo: async () => TOPO,
      arvoreIgual: async () => true,
    },
    carregarLivroDaFrota: async (opcoes) => {
      carregamentos.push(opcoes);
      return (o.carregar ?? carregarOk())(opcoes);
    },
    log: (l) => linhas.push(String(l)),
    ...(o.contexto ?? {}),
  };
  return { contexto, api, rr, gh, relogio, linhas, carregamentos };
}

// ---------------------------------------------------------------- entradas

Deno.test("entradasDaFrota: só texto, só os seis inputs, o login só vale sim com o booleano verdadeiro", () => {
  const base = {
    sha: SHA,
    shaAnterior: ANT,
    canarioProva: PROVA,
    loginConferido: false,
    emVoo: 5,
    resolucoes: "[]",
  };
  const entradas = entradasDaFrota(base);
  assertEquals(entradas, {
    sha: SHA,
    sha_anterior: ANT,
    canario_prova: String(PROVA),
    login_conferido: "nao",
    resolucoes: "[]",
    em_voo: "5",
  });
  for (const v of Object.values(entradas)) assertEquals(typeof v, "string");
  assertEquals(
    entradasDaFrota({ ...base, loginConferido: true }).login_conferido,
    "sim",
  );
  assertEquals(
    entradasDaFrota({ ...base, canarioProva: String(PROVA) }).canario_prova,
    String(PROVA),
  );
  // texto parecido com sim NUNCA vira sim (só o booleano)
  for (const v of ["sim", "true", 1, "Sim", "nao", null, undefined])
    assertThrows(
      () => entradasDaFrota({ ...base, loginConferido: v }),
      Error,
      "login",
    );
  assertEquals(EM_VOO_DO_JOB_PADRAO, 5);
});

Deno.test("entradasDaFrota: recusa sha torto, sha_anterior igual ao sha, prova fora de run real, em_voo fora de 1..10 — e a mensagem NUNCA repete o valor", () => {
  const base = {
    sha: SHA,
    shaAnterior: ANT,
    canarioProva: PROVA,
    loginConferido: false,
    emVoo: 5,
    resolucoes: "[]",
  };
  const tortos = [
    { sha: SENTINELA },
    { sha: "A".repeat(40) },
    { shaAnterior: SENTINELA },
    { shaAnterior: SHA },
    { canarioProva: SENTINELA },
    { canarioProva: 0 },
    { canarioProva: "012" },
    { canarioProva: 2 ** 52 },
    { canarioProva: 1.5 },
    { canarioProva: -3 },
    { emVoo: 0 },
    { emVoo: 11 },
    { emVoo: SENTINELA },
    { emVoo: 2.5 },
    { resolucoes: SENTINELA },
    { resolucoes: undefined },
  ];
  for (const t of tortos) {
    let msg = null;
    try {
      entradasDaFrota({ ...base, ...t });
    } catch (e) {
      msg = String(e.message);
    }
    assert(msg !== null, `aceitou ${JSON.stringify(t)}`);
    assert(!msg.includes(SENTINELA), `ecoou o valor: ${msg}`);
  }
});

Deno.test("lerResolucoes: lista JSON de até 20 {id, como, motivo} com chaves exatas; recusa torta sem repetir o motivo", () => {
  const um = [
    { id: `${C}#1`, como: "rodou", motivo: "conferi o run 123 no Actions" },
  ];
  assertEquals(lerResolucoes(JSON.stringify(um)), JSON.stringify(um));
  assertEquals(lerResolucoes("[]"), "[]");
  assertEquals(lerResolucoes(""), "[]");
  assertEquals(MAXIMO_DE_RESOLUCOES, 20);
  const vinte = Array.from({ length: 20 }, (_, i) => ({
    id: `${C}#${i + 1}`,
    como: "nao-rodou",
    motivo: "x",
  }));
  assertEquals(JSON.parse(lerResolucoes(JSON.stringify(vinte))).length, 20);
  const casos = [
    JSON.stringify([
      ...vinte,
      { id: `${C}#21`, como: "rodou", motivo: SENTINELA },
    ]),
    `[{"id":"${C}#1","como":"rodou"}]`,
    `[{"id":"${C}#1","como":"rodou","motivo":"${SENTINELA}","extra":1}]`,
    `[{"id":"${C}#1","como":"talvez","motivo":"${SENTINELA}"}]`,
    `[{"id":"${SENTINELA}","como":"rodou","motivo":"x"}]`,
    `[{"id":"${C}#1","como":"rodou","motivo":"${"m".repeat(501)}${SENTINELA}"}]`,
    `[{"id":"${C}#1","como":"rodou","motivo":""}]`,
    `[{"id":"${C}#1","como":"rodou","motivo":"a"},{"id":"${C}#1","como":"rodou","motivo":"${SENTINELA}"}]`,
    `{"id":"${C}#1","como":"rodou","motivo":"${SENTINELA}"}`,
    `[${SENTINELA}`,
    `"${SENTINELA}"`,
  ];
  for (const c of casos) {
    let msg = null;
    try {
      lerResolucoes(c);
    } catch (e) {
      msg = String(e.message);
    }
    assert(msg !== null, `aceitou ${c.slice(0, 60)}`);
    assert(!msg.includes(SENTINELA), `ecoou o valor: ${msg}`);
    assertStringIncludes(msg, "--resolucoes");
  }
  assertThrows(() => lerResolucoes(undefined), Error, "--resolucoes");
});

Deno.test("lerCanarioProva: inteiro positivo em decimal, sem zero à esquerda, fora do espaço do livro", () => {
  assertEquals(lerCanarioProva("46300000005"), 46300000005);
  for (const v of [
    "0",
    "012",
    "-1",
    "1.5",
    "abc",
    "",
    String(2 ** 52),
    "9".repeat(16),
    SENTINELA,
  ]) {
    let msg = null;
    try {
      lerCanarioProva(v);
    } catch (e) {
      msg = String(e.message);
    }
    assert(msg !== null, `aceitou ${v}`);
    assert(!msg.includes(SENTINELA));
    assertStringIncludes(msg, "--canario-prova");
  }
});

// ---------------------------------------------------------------- a prova do canário

Deno.test("provaDoCanarioNoDiario: o MAIOR run SUCESSO de conferir/publicar-functions do canário; apply, falha, backfill e outras lojas não valem", () => {
  assertEquals(provaDoCanarioNoDiario(DIARIO_DO_CANARIO, C), { runId: PROVA });
  // o apply tem run MAIOR e não vale; o publicar-functions menor perde para o conferir
  const depois = diarioCom([
    disp(1, "conferir-banco-da-loja.yml", 100),
    disp(2, "publicar-functions.yml", 300),
    disp(3, "aplicar-migrations.yml", 900),
    disp(4, "conferir-banco-da-loja.yml", 500, {
      resultado: { estado: "FALHOU" },
    }),
    disp(5, "conferir-banco-da-loja.yml", 600, {
      situacao: "EM_VOO",
      resultado: null,
    }),
    disp(6, "conferir-banco-da-loja.yml", 700, {
      inputs: { gravar_ledger: "x-y", confirmar: "GRAVAR" },
    }),
    disp(7, "conferir-banco-da-loja.yml", 800, { runId: null }),
    disp(8, "conferir-banco-da-loja.yml", 2 ** 52 + 5),
    disp(9, "conferir-banco-da-loja.yml", 250, {
      resolucao: { como: "nao-rodou" },
    }),
  ]);
  assertEquals(provaDoCanarioNoDiario(depois, C), { runId: 300 });
  // run de OUTRA loja nunca prova o canário
  assertEquals(
    provaDoCanarioNoDiario(
      {
        ...depois,
        lojas: {
          ...depois.lojas,
          [L2]: {
            disparos: [
              disp(1, "conferir-banco-da-loja.yml", 9999, { id: `${L2}#1` }),
            ],
          },
        },
      },
      C,
    ),
    { runId: 300 },
  );
  for (const ruim of [
    diarioCom([]),
    diarioCom([disp(1, "aplicar-migrations.yml", 5)]),
    diarioCom([disp(1, "conferir-banco-da-loja.yml", 5)], L2),
    { versao: 1, sha: SHA, lojas: {} },
    {},
    null,
  ]) {
    const r = provaDoCanarioNoDiario(ruim, C);
    assertEquals(r.runId, undefined, JSON.stringify(ruim));
    assert(typeof r.problema === "string" && r.problema.length > 0);
  }
});

// ---------------------------------------------------------------- outro frota.yml ativo

Deno.test("frotasAtivas: lista os frota.yml que NÃO terminaram (fila, rodando, esperando), de qualquer versão", async () => {
  const gh = rodarGhFalso({
    frotas: [
      frotaRest(5, "queued"),
      frotaRest(4, "in_progress", { head_sha: ANT }),
      frotaRest(3, "waiting"),
      frotaRest(2, "completed"),
      frotaRest(1, "completed", { conclusion: "failure" }),
    ],
  });
  const r = await frotasAtivas({ rodarGh: gh.rodarGh });
  assertEquals(
    r.map((x) => x.id),
    [5, 4, 3],
  );
  assertStringIncludes(
    gh.chamadas[0][1],
    `repos/${REPO_DA_FROTA}/actions/workflows/frota.yml/runs`,
  );
  assertEquals(
    await frotasAtivas({
      rodarGh: rodarGhFalso({ frotas: [frotaRest(1, "completed")] }).rodarGh,
    }),
    [],
  );
});

Deno.test("frotasAtivas: lê as páginas até acabar; lista que não se lê LANÇA (nunca 'nenhum ativo')", async () => {
  const muitos = Array.from({ length: 130 }, (_, i) =>
    frotaRest(1000 - i, "completed"),
  );
  muitos.push(frotaRest(1, "queued"));
  const r = await frotasAtivas({
    rodarGh: rodarGhFalso({ frotas: muitos }).rodarGh,
  });
  assertEquals(
    r.map((x) => x.id),
    [1],
  );
  await assertRejects(
    () => frotasAtivas({ rodarGh: rodarGhFalso({ listaLanca: true }).rodarGh }),
    Error,
  );
  await assertRejects(
    () => frotasAtivas({ rodarGh: rodarGhFalso({ listaTorta: true }).rodarGh }),
    Error,
    "frota.yml",
  );
  for (const torto of [
    { id: "x", status: "queued" },
    { id: 5 },
    { id: 5, status: 3 },
  ]) {
    await assertRejects(
      () =>
        frotasAtivas({
          rodarGh: async () => JSON.stringify({ workflow_runs: [torto] }),
        }),
      Error,
      "frota.yml",
    );
  }
});

// ---------------------------------------------------------------- o programa começou?

Deno.test("programaComecou: só diz FALSE com prova positiva (sem job, job sem passo nenhum, ou o passo da frota nunca iniciado); o resto é TRUE", () => {
  const passo = (conclusion, status = "completed") => ({
    name: `${PASSO_DA_FROTA} (unico passo)`,
    status,
    conclusion,
    number: 5,
  });
  const job = (steps, conclusion = "cancelled") => ({
    name: "frota",
    status: "completed",
    conclusion,
    steps,
  });
  // prova de que NÃO começou
  assertEquals(programaComecou({ jobs: [] }), false);
  assertEquals(programaComecou({ jobs: [job([])] }), false);
  assertEquals(
    programaComecou({ jobs: [job([passo(null, "pending")])] }),
    false,
  );
  assertEquals(programaComecou({ jobs: [job([passo("skipped")])] }), false);
  assertEquals(
    programaComecou({
      jobs: [
        job([
          {
            name: "Confere as entradas",
            status: "completed",
            conclusion: "cancelled",
            number: 1,
          },
          passo("skipped"),
        ]),
      ],
    }),
    false,
  );
  // sem prova: começou (lado seguro)
  assertEquals(programaComecou({ jobs: [job([passo("cancelled")])] }), true);
  assertEquals(
    programaComecou({ jobs: [job([passo(null, "in_progress")], "failure")] }),
    true,
  );
  assertEquals(
    programaComecou({ jobs: [job([passo("failure")], "failure")] }),
    true,
  );
  assertEquals(
    programaComecou({ jobs: [job([passo("success")], "success")] }),
    true,
  );
  // job concluído SEM nenhum passo (nem o "Set up job"): o runner nunca o pegou — vale para falha de environment/startup também
  assertEquals(programaComecou({ jobs: [job([], "failure")] }), false);
  // job que não terminou (ou dois jobs, um com passo): não se afirma
  assertEquals(
    programaComecou({
      jobs: [
        { name: "frota", status: "in_progress", conclusion: null, steps: [] },
      ],
    }),
    true,
  );
  assertEquals(
    programaComecou({ jobs: [job([]), job([passo("cancelled")])] }),
    true,
  );
  // passo com outro nome na lista, sem o da frota: não se afirma
  assertEquals(
    programaComecou({
      jobs: [
        job([
          {
            name: "Outro passo",
            status: "completed",
            conclusion: "success",
            number: 2,
          },
        ]),
      ],
    }),
    true,
  );
  // ilegível
  for (const torto of [
    null,
    undefined,
    {},
    { jobs: "x" },
    { jobs: [null] },
    { jobs: [{ steps: "x" }] },
  ])
    assertEquals(programaComecou(torto), true, JSON.stringify(torto));
});

// ---------------------------------------------------------------- classificar a falha

const CLASSE = (o) =>
  classificarFalhaDoJob({
    conclusao: "failure",
    jobs: JOBS(PASSOS_OK("failure")),
    logFalho: "",
    url: "https://github.com/o/r/actions/runs/1",
    ...o,
  });

Deno.test("classificarFalhaDoJob: cada código de saída do job vira o estado do orquestrador (1 PARADA, 2 USO, 3 INCERTO, 4 PAUSA, 5 VAZAMENTO)", () => {
  const casos = [
    [1, "PARADA"],
    [2, "USO"],
    [3, "INCERTO"],
    [4, "PAUSA_POS_CANARIO"],
    [5, "VAZAMENTO"],
  ];
  for (const [codigo, estado] of casos) {
    const r = CLASSE({
      logFalho: saidaDoPasso(`${PASSO_DA_FROTA} (unico passo)`, codigo),
    });
    assertEquals(r.estado, estado, `código ${codigo}`);
    assert(r.linhas.length > 0);
  }
  // código fora da lista, sem código legível e sem log: INCERTO (o job pode ter tocado loja)
  for (const log of [
    saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 137),
    "",
    "nada legível aqui\n",
    saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 0),
  ]) {
    assertEquals(CLASSE({ logFalho: log }).estado, "INCERTO", log);
  }
});

Deno.test("classificarFalhaDoJob: a varredura que achou segredo (5) VENCE o frota que saiu 0 ou 1 — nada sobe, e o dono é avisado do token", () => {
  const log = [
    saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 0),
    saidaDoPasso(`${PASSO_DA_VARREDURA} antes de subir`, 5),
  ].join("\n");
  const r = CLASSE({ logFalho: log, jobs: JOBS(PASSOS_OK("success")) });
  assertEquals(r.estado, "VAZAMENTO");
  assertStringIncludes(r.linhas.join("\n"), "token");
  const r1 = CLASSE({
    logFalho: [
      saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 1),
      saidaDoPasso(`${PASSO_DA_VARREDURA} antes de subir`, 5),
    ].join("\n"),
  });
  assertEquals(r1.estado, "VAZAMENTO");
  // 3 (livro que recusa segredo) com a varredura limpa continua INCERTO
  assertEquals(
    CLASSE({ logFalho: saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 3) }).estado,
    "INCERTO",
  );
});

Deno.test("classificarFalhaDoJob: frota verde mas o artefato não subiu (passo da guarda) = INCERTO: as lojas andaram, sem prova de quanto", () => {
  const r = CLASSE({
    jobs: JOBS(PASSOS_OK("success")),
    logFalho: saidaDoPasso(PASSO_SEM_ARTEFATO, 1),
  });
  assertEquals(r.estado, "INCERTO");
  assertStringIncludes(r.linhas.join("\n"), "artefato");
});

Deno.test("(b) frota.yml cancelado ANTES de o programa começar = NÃO RODOU (1, nada aplicado, pode disparar de novo) — nunca INCERTO", () => {
  for (const jobs of [
    { jobs: [] },
    JOBS([]),
    JOBS([
      {
        name: `${PASSO_DA_FROTA} (x)`,
        status: "pending",
        conclusion: null,
        number: 5,
      },
    ]),
    JOBS([
      {
        name: `${PASSO_DA_FROTA} (x)`,
        status: "completed",
        conclusion: "skipped",
        number: 5,
      },
    ]),
  ]) {
    const r = CLASSE({ conclusao: "cancelled", jobs, logFalho: "" });
    assertEquals(r.estado, "PARADA", JSON.stringify(jobs));
    assertEquals(r.motivo, "NAO_RODOU");
    assertStringIncludes(r.linhas.join("\n"), "NÃO rodou");
    assertStringIncludes(r.linhas.join("\n"), "nada foi aplicado");
  }
  // cancelado NO MEIO (o passo da frota rodou), ou sem jobs legíveis: INCERTO
  for (const jobs of [JOBS(PASSOS_OK("cancelled")), null, "ilegivel"]) {
    const r = CLASSE({ conclusao: "cancelled", jobs, logFalho: "" });
    assertEquals(r.estado, "INCERTO", JSON.stringify(jobs));
    assertStringIncludes(r.linhas.join("\n"), "cancel");
  }
  // timed_out nunca é "não rodou"
  assertEquals(
    CLASSE({ conclusao: "timed_out", jobs: JOBS(PASSOS_OK("cancelled")) })
      .estado,
    "INCERTO",
  );
  // prova de "não começou" vale para startup_failure/environment recusado também
  assertEquals(
    CLASSE({ conclusao: "startup_failure", jobs: { jobs: [] } }).estado,
    "PARADA",
  );
  assertEquals(
    CLASSE({ conclusao: "failure", jobs: JOBS([]) }).motivo,
    "NAO_RODOU",
  );
});

Deno.test("(d) o job que sai 2 por RERUN_SEM_ARTEFATO, OUTRO_FROTA_ATIVO ou empate: a saída é um COMMIT NOVO na base; a mensagem NÃO manda apagar o run", () => {
  for (const token of [
    "RERUN_SEM_ARTEFATO",
    "OUTRO_FROTA_ATIVO",
    "EMPATE_DE_CRIACAO",
    "TENTATIVA_ILEGIVEL",
    "ARTEFATO_DUPLICADO",
  ]) {
    const r = CLASSE({
      logFalho: [
        linhaDoLog(`${PASSO_DA_FROTA} (x)`, `restauração recusada: ${token}`),
        saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 2),
      ].join("\n"),
    });
    assertEquals(r.estado, "USO", token);
    const texto = r.linhas.join("\n");
    assertStringIncludes(texto, token);
    assertStringIncludes(texto, "commit novo");
    assert(!/gh run delete/i.test(texto), `mandou apagar o run: ${texto}`);
    assertStringIncludes(texto, "NÃO apague");
  }
  // 2 sem token conhecido: sem a saída do commit novo inventada, mas também sem apagar run
  const r = CLASSE({ logFalho: saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 2) });
  assertEquals(r.estado, "USO");
  assert(!/gh run delete/i.test(r.linhas.join("\n")));
});

Deno.test("classificarFalhaDoJob: só tokens da lista chegam à mensagem — texto livre do log (que pode trazer o motivo do dono) nunca é ecoado", () => {
  const r = CLASSE({
    logFalho: [
      linhaDoLog(`${PASSO_DA_FROTA} (x)`, `motivo digitado: ${SENTINELA}`),
      linhaDoLog(`${PASSO_DA_FROTA} (x)`, "FROTA_DIVIDIDA JANELA_DO_JOB"),
      saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 1),
    ].join("\n"),
  });
  const texto = r.linhas.join("\n");
  assert(!texto.includes(SENTINELA));
  assertStringIncludes(texto, "FROTA_DIVIDIDA");
  assertStringIncludes(texto, "JANELA_DO_JOB");
});

// ---------------------------------------------------------------- o artefato

Deno.test("pendentesDoDiarioDoJob: disparo em voo, ou INCERTO/LIMITE/FALHOU/RECUSADO sem resolução, é pendência; SUCESSO e o já resolvido não", () => {
  const diario = {
    sha: SHA,
    lojas: {
      [L2]: {
        disparos: [
          disp(1, "aplicar-migrations.yml", 1, { id: `${L2}#1` }),
          disp(2, "aplicar-migrations.yml", 2, {
            id: `${L2}#2`,
            resultado: { estado: "INCERTO" },
          }),
          disp(3, "aplicar-migrations.yml", 3, {
            id: `${L2}#3`,
            resultado: { estado: "FALHOU" },
          }),
          disp(4, "aplicar-migrations.yml", 4, {
            id: `${L2}#4`,
            situacao: "EM_VOO",
            resultado: null,
          }),
          disp(5, "aplicar-migrations.yml", 5, {
            id: `${L2}#5`,
            resultado: { estado: "INCERTO" },
            resolucao: { como: "rodou" },
          }),
          disp(6, "aplicar-migrations.yml", 6, {
            id: `${L2}#6`,
            situacao: "DISPARANDO",
            runId: null,
            resultado: null,
          }),
        ],
      },
    },
  };
  assertEquals(pendentesDoDiarioDoJob(diario), [
    `${L2}#2`,
    `${L2}#3`,
    `${L2}#4`,
    `${L2}#6`,
  ]);
  assertEquals(pendentesDoDiarioDoJob({ sha: SHA, lojas: {} }), []);
  assertEquals(pendentesDoDiarioDoJob(DIARIO_DO_JOB), []);
});

Deno.test("conferirArtefato: só o leitor da T9 diz que vale — recusa dele, run diferente, diário ausente, de outra versão ou com pendência = NÃO vale", async () => {
  const base = {
    runId: RUN,
    sha: SHA,
    ramo: RAMO,
    rodarGh: async () => "",
    topoDoRamo: async () => TOPO,
    arvoreIgual: async () => true,
    relogio: { agora: () => T0 },
    refsDoJob: [L2],
  };
  const bom = await conferirArtefato({ ...base, carregar: carregarOk() });
  assertEquals(bom.ok, true);
  assertEquals(bom.diario, DIARIO_DO_JOB);
  const nao = async (carregar, motivo) => {
    const r = await conferirArtefato({ ...base, carregar });
    assertEquals(r.ok, false, motivo);
    assertStringIncludes(r.motivo, motivo);
    return r;
  };
  await nao(
    async () => ({ valido: false, motivo: "MANIFESTO_NAO_BATE" }),
    "MANIFESTO_NAO_BATE",
  );
  await nao(
    async () => ({ valido: false, motivo: "MOTOR_DIFERENTE" }),
    "MOTOR_DIFERENTE",
  );
  await nao(carregarOk({ runId: RUN + 1 }), "RUN_DIFERENTE");
  await nao(carregarOk({ diario: null }), "SEM_DIARIO");
  await nao(
    carregarOk({ diario: { ...DIARIO_DO_JOB, sha: ANT } }),
    "DIARIO_DE_OUTRA_VERSAO",
  );
  await nao(carregarOk({ diario: { versao: 1, sha: SHA } }), "SEM_DIARIO");
  await nao(
    carregarOk({
      diario: diarioCom([
        disp(1, "aplicar-migrations.yml", 4, {
          resultado: { estado: "INCERTO" },
        }),
      ]),
    }),
    "PENDENCIA_NO_DIARIO",
  );
  await nao(async () => {
    throw new Error("gh caiu");
  }, "NAO_LIDO");
  await nao(async () => null, "NAO_LIDO");
  // o leitor recebe exatamente o que a T9 pede, com a versão e a base DESTE disparo
  let visto = null;
  await conferirArtefato({
    ...base,
    carregar: async (o) => {
      visto = o;
      return carregarOk()();
    },
  });
  assertEquals(visto.sha, SHA);
  assertEquals(visto.ramo, RAMO);
  assertEquals(typeof visto.rodarGh, "function");
  assertEquals(typeof visto.topoDoRamo, "function");
  assertEquals(typeof visto.arvoreIgual, "function");
});

// ---------------------------------------------------------------- levar: o caminho inteiro

Deno.test("levar: caminho feliz — 1 POST de frota.yml com os seis inputs, espera, artefato validado, PRONTA", async () => {
  const m = montar();
  const r = await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(r.estado, "PRONTA", r.linhas.join("\n"));
  assertEquals(r.runId, RUN);
  assertEquals(m.api.posts().length, 1);
  const post = m.api.posts()[0];
  assertEquals(
    post.caminho,
    `repos/${REPO_DA_FROTA}/actions/workflows/frota.yml/dispatches`,
  );
  assertEquals(post.corpo.ref, RAMO);
  assertEquals(post.corpo.inputs, {
    sha: SHA,
    sha_anterior: ANT,
    canario_prova: String(PROVA),
    login_conferido: "nao",
    resolucoes: "[]",
    em_voo: "5",
  });
  assertEquals(m.carregamentos.length, 1);
  assertEquals(r.diario, DIARIO_DO_JOB);
  assertStringIncludes(m.linhas.join("\n"), String(RUN));
  // o resumo escrito para a pasta diz o run e o desfecho
  const md = resumoDoJobMd(r);
  assertStringIncludes(md, String(RUN));
  assertStringIncludes(md, "PRONTA");
});

Deno.test("levar: a prova do canário vem da flag quando ela existe (e vence o diário); sem nenhuma das duas NADA é disparado", async () => {
  const comFlag = montar({ contexto: { canarioProva: 777 } });
  await levarAsLojasDaOrgPeloJob(comFlag.contexto);
  assertEquals(comFlag.api.posts()[0].corpo.inputs.canario_prova, "777");
  const sem = montar({ contexto: { diarioEstado: diarioCom([]) } });
  const r = await levarAsLojasDaOrgPeloJob(sem.contexto);
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "SEM_PROVA_DO_CANARIO");
  assertStringIncludes(r.linhas.join("\n"), "--canario-prova");
  assertEquals(sem.api.chamadas.length, 0);
  assertEquals(sem.gh.chamadas.length, 0, "nem a lista do GitHub foi lida");
});

Deno.test("levar: login_conferido=sim só com `login` não vazio E depoisDoCanario; em_voo padrão 5, explícito vale; resolucoes só as da flag", async () => {
  const casos = [
    [{ login: [], depoisDoCanario: true }, "nao"],
    [{ login: ["send-otp-email"], depoisDoCanario: false }, "nao"],
    [{ login: ["send-otp-email"], depoisDoCanario: true }, "sim"],
    [{ login: [], depoisDoCanario: false }, "nao"],
  ];
  for (const [ctx, esperado] of casos) {
    const m = montar({ contexto: ctx });
    await levarAsLojasDaOrgPeloJob(m.contexto);
    assertEquals(
      m.api.posts()[0].corpo.inputs.login_conferido,
      esperado,
      JSON.stringify(ctx),
    );
  }
  const m = montar({ contexto: { emVoo: 8 } });
  await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(m.api.posts()[0].corpo.inputs.em_voo, "8");
  assertEquals(m.api.posts()[0].corpo.inputs.resolucoes, "[]");
  // resolucoes da flag vão como vieram, e o motivo NUNCA aparece no log do orquestrador
  const lista = JSON.stringify([
    { id: `${L2}#1`, como: "rodou", motivo: SENTINELA },
  ]);
  const r = montar({ contexto: { resolucoes: lista } });
  const res = await levarAsLojasDaOrgPeloJob(r.contexto);
  assertEquals(r.api.posts()[0].corpo.inputs.resolucoes, lista);
  const tudo = [
    ...r.linhas,
    ...res.linhas,
    resumoDoJobMd(res),
    JSON.stringify(res),
  ].join("\n");
  assert(!tudo.includes(SENTINELA), "o motivo da resolução vazou para a saída");
  assertStringIncludes(tudo, "1 resolu");
});

Deno.test("levar: outro frota.yml em andamento, ou a lista que não se lê, recusa (2) SEM disparar", async () => {
  const ativo = montar({
    gh: { frotas: [frotaRest(900, "in_progress", { head_sha: ANT })] },
  });
  const r = await levarAsLojasDaOrgPeloJob(ativo.contexto);
  assertEquals(r.estado, "USO");
  assertEquals(r.motivo, "OUTRO_FROTA_ATIVO");
  assertStringIncludes(r.linhas.join("\n"), "900");
  assertEquals(ativo.api.chamadas.length, 0);
  for (const gh of [{ listaLanca: true }, { listaTorta: true }]) {
    const m = montar({ gh });
    const x = await levarAsLojasDaOrgPeloJob(m.contexto);
    assertEquals(x.estado, "USO");
    assertEquals(x.motivo, "NAO_LEU_AS_FROTAS");
    assertEquals(m.api.chamadas.length, 0);
  }
  // concluído não bloqueia
  const ok = montar({ gh: { frotas: [frotaRest(900, "completed")] } });
  assertEquals((await levarAsLojasDaOrgPeloJob(ok.contexto)).estado, "PRONTA");
});

Deno.test("levar: entrada do orquestrador torta (sha_anterior ausente) = USO sem disparar e sem ecoar o valor", async () => {
  const m = montar({ contexto: { shaAnterior: SENTINELA } });
  const r = await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(r.estado, "USO");
  assertEquals(m.api.chamadas.length, 0);
  assert(!r.linhas.join("\n").includes(SENTINELA));
});

Deno.test("levar: o dispatch — RECUSADO e LIMITE = PARADA (nada nasceu), INCERTO = INCERTO; em NENHUM caso há 2º POST, e a espera nem começa", async () => {
  const casos = [
    [
      {
        post: resp(422, {
          message: "Workflow does not have 'workflow_dispatch' trigger",
        }),
      },
      "PARADA",
    ],
    [
      {
        post: resp(
          403,
          { message: "API rate limit exceeded" },
          {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(Math.floor(T0 / 1000) + 5),
          },
        ),
      },
      "PARADA",
    ],
    [{ post: resp(502, { message: "Bad Gateway" }) }, "INCERTO"],
    [{ postLanca: true }, "INCERTO"],
    [{ post: resp(200, {}) }, "INCERTO"],
  ];
  for (const [api, estado] of casos) {
    const m = montar({ api });
    const r = await levarAsLojasDaOrgPeloJob(m.contexto);
    assertEquals(r.estado, estado, JSON.stringify(api).slice(0, 80));
    assertEquals(m.api.posts().length, 1);
    assertEquals(m.rr.lidos.length, 0, "não esperou run nenhum");
    assertEquals(m.carregamentos.length, 0);
  }
  // o INCERTO manda conferir o Actions e NÃO rodar de novo antes
  const inc = await levarAsLojasDaOrgPeloJob(
    montar({ api: { postLanca: true } }).contexto,
  );
  assertStringIncludes(inc.linhas.join("\n"), "Actions");
});

Deno.test("levar: o run nasceu em outro commit (RAMO_ANDOU) = INCERTO com o id do run, e não espera", async () => {
  const m = montar({
    api: {
      get: resp(200, {
        id: RUN,
        path: ".github/workflows/frota.yml",
        head_branch: RAMO,
        event: "workflow_dispatch",
        head_sha: ANT,
      }),
    },
  });
  const r = await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.runId, RUN);
  assertEquals(m.rr.lidos.length, 0);
});

Deno.test("levar: espera até 330 min pelo run do disparo — passou do prazo = INCERTO (não dispara outro, não promove)", async () => {
  assertEquals(PRAZO_DA_FROTA_MS, 330 * MIN);
  const m = montar({ fases: [{ status: "in_progress" }] });
  const r = await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "PRAZO");
  assert(
    m.relogio.passou() >= 330 * MIN && m.relogio.passou() < 331 * MIN,
    `esperou ${m.relogio.passou() / MIN} min`,
  );
  assertEquals(m.api.posts().length, 1);
  assertEquals(m.carregamentos.length, 0);
  assertStringIncludes(r.linhas.join("\n"), "NÃO dispare outro");
  // a leitura do run falha de vez (404): INCERTO também
  const e = montar({
    fases: [Object.assign(new Error("HTTP 404"), { status: 404 })],
  });
  assertEquals((await levarAsLojasDaOrgPeloJob(e.contexto)).estado, "INCERTO");
});

Deno.test("levar: success + artefato que NÃO passa no leitor da T9 (ou é de outro run, ou o diário tem pendência) = INCERTO — nunca PRONTA", async () => {
  const ruins = [
    async () => ({ valido: false, motivo: "MANIFESTO_NAO_BATE" }),
    carregarOk({ runId: RUN + 7 }),
    carregarOk({ diario: null }),
    carregarOk({
      diario: diarioCom([
        disp(1, "aplicar-migrations.yml", 4, {
          resultado: { estado: "INCERTO" },
        }),
      ]),
    }),
    async () => {
      throw new Error("sem rede");
    },
  ];
  for (const carregar of ruins) {
    const m = montar({ carregar });
    const r = await levarAsLojasDaOrgPeloJob(m.contexto);
    assertEquals(r.estado, "INCERTO");
    assertStringIncludes(r.linhas.join("\n"), "NÃO promov");
    assertEquals(m.carregamentos.length, 1);
  }
});

Deno.test("levar: run que terminou failure/cancelled lê os passos e o log só dos passos que falharam, e devolve o estado do código de saída", async () => {
  const m = montar({
    fases: CONCLUIDO("failure"),
    gh: { logFalho: saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 1) },
  });
  const r = await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(r.estado, "PARADA");
  assertEquals(
    m.carregamentos.length,
    0,
    "o artefato de run vermelho não é lido pela T9",
  );
  const lidas = m.gh.chamadas.filter((c) => c[0] === "run");
  assert(lidas.some((c) => c.includes("--json") && c.includes("jobs")));
  assert(lidas.some((c) => c.includes("--log-failed")));
  for (const c of lidas) {
    assertEquals(c[2], String(RUN));
    assertEquals(c[c.indexOf("--repo") + 1], REPO_DA_FROTA);
  }
  // cancelado antes de começar
  const cancelado = montar({
    fases: CONCLUIDO("cancelled"),
    gh: { jobs: { jobs: [] } },
  });
  const c = await levarAsLojasDaOrgPeloJob(cancelado.contexto);
  assertEquals(c.estado, "PARADA");
  assertEquals(c.motivo, "NAO_RODOU");
  // não se consegue ler os passos nem o log: INCERTO (o job pode ter tocado loja)
  const cego = montar({
    fases: CONCLUIDO("failure"),
    gh: { jobsLanca: true, logLanca: true },
  });
  assertEquals(
    (await levarAsLojasDaOrgPeloJob(cego.contexto)).estado,
    "INCERTO",
  );
});

Deno.test("levar: nunca promove — o contexto nem recebe promover, e o que o orquestrador usa para ler (portão) não é chamado", async () => {
  const m = montar();
  await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(
    Object.keys(m.contexto).filter((k) => /promov/i.test(k)),
    [],
  );
});

// ---------------------------------------------------------------- AJUSTAR-2: o vazamento que o log não nomeia

const PASSOS_COM_VARREDURA = (varredura, frota = "success") => [
  ...PASSOS_OK(frota),
  {
    name: `${PASSO_DA_VARREDURA} antes de subir`,
    status: "completed",
    conclusion: varredura,
    number: 6,
  },
];
/** O `--log-failed` quando o gh não sabe o nome do passo: `UNKNOWN STEP` no lugar dele. */
const saidaSemNomeDoPasso = (codigo) =>
  `frota\tUNKNOWN STEP\t2026-12-01T15:00:00.0000000Z ##[error]Process completed with exit code ${codigo}.`;

Deno.test("AJUSTAR-2: varreduraFalhou lê só o passo da varredura com conclusion failure do `--json jobs`", () => {
  assertEquals(varreduraFalhou(JOBS(PASSOS_COM_VARREDURA("failure"))), true);
  for (const v of ["success", "skipped", "cancelled", null]) {
    assertEquals(varreduraFalhou(JOBS(PASSOS_COM_VARREDURA(v))), false, `${v}`);
  }
  // outro passo vermelho (o da frota) não é a varredura
  assertEquals(varreduraFalhou(JOBS(PASSOS_OK("failure"))), false);
  // o que não se lê nunca vira alarme por aqui (o resto da classificação cuida)
  for (const torto of [
    null,
    undefined,
    "x",
    {},
    { jobs: "x" },
    { jobs: [null] },
  ])
    assertEquals(varreduraFalhou(torto), false, JSON.stringify(torto));
});

Deno.test("AJUSTAR-2: o gh imprime UNKNOWN STEP sem o nome do passo — a varredura vermelha no `--json jobs` ainda é VAZAMENTO (5) com o alarme, nunca INCERTO genérico", () => {
  const jobs = JOBS(PASSOS_COM_VARREDURA("failure"));
  for (const logFalho of [
    saidaSemNomeDoPasso(5),
    saidaSemNomeDoPasso(1),
    "",
    "nada legível\n",
  ]) {
    const r = CLASSE({ jobs, logFalho });
    assertEquals(r.estado, "VAZAMENTO", logFalho);
    const texto = r.linhas.join("\n");
    assertStringIncludes(texto, "token");
    assertStringIncludes(texto, "ANTES de qualquer outra coisa");
    assertStringIncludes(texto, "NÃO rode a frota de novo");
  }
  // cancelado/estourado com a varredura vermelha: o alarme vence o INCERTO do tempo
  for (const conclusao of ["cancelled", "timed_out"])
    assertEquals(CLASSE({ conclusao, jobs }).estado, "VAZAMENTO", conclusao);
  // a leitura legível do 5 continua com o motivo de sempre; sem ela a mensagem diz que é SUSPEITA
  assertEquals(
    CLASSE({
      jobs,
      logFalho: saidaDoPasso(`${PASSO_DA_VARREDURA} antes de subir`, 5),
    }).motivo,
    "VARREDURA_ACHOU_SEGREDO",
  );
  const sus = CLASSE({ jobs, logFalho: saidaSemNomeDoPasso(5) });
  assertEquals(sus.motivo, "VARREDURA_FALHOU");
  assertStringIncludes(sus.linhas.join("\n"), "SUSPEITA");
  // varredura verde (ou ausente) com o frota em 3 e o log sem nome do passo: o INCERTO de sempre
  for (const j of [
    JOBS(PASSOS_COM_VARREDURA("success")),
    JOBS(PASSOS_OK("failure")),
  ])
    assertEquals(
      CLASSE({ jobs: j, logFalho: saidaSemNomeDoPasso(3) }).estado,
      "INCERTO",
    );
});

Deno.test("AJUSTAR-2: no caminho inteiro (levar) o run vermelho com a varredura vermelha e o log em UNKNOWN STEP volta VAZAMENTO e o alarme chega ao log", async () => {
  const m = montar({
    fases: CONCLUIDO("failure"),
    gh: {
      jobs: JOBS(PASSOS_COM_VARREDURA("failure")),
      logFalho: saidaSemNomeDoPasso(5),
    },
  });
  const r = await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(r.estado, "VAZAMENTO", r.linhas.join("\n"));
  assertStringIncludes(r.linhas.join("\n"), "ANTES de qualquer outra coisa");
  assertEquals(m.carregamentos.length, 0);
});

// ---------------------------------------------------------------- N1: cancelado nunca é "o job parou"

Deno.test("N1: run CANCELADO com `exit code 1` no log = INCERTO (3), nunca PARADA (1): cancelar mata o programa no meio, e o 1 do log não é o do job", () => {
  const log = saidaDoPasso(`${PASSO_DA_FROTA} (x)`, 1);
  const r = CLASSE({
    conclusao: "cancelled",
    jobs: JOBS(PASSOS_OK("cancelled")),
    logFalho: log,
  });
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "CANCELADO_NO_MEIO");
  // o mesmo log num run `failure` continua sendo a parada do job
  assertEquals(CLASSE({ logFalho: log }).estado, "PARADA");
  // e os outros códigos num run cancelado também não passam por cima do cancelamento
  for (const codigo of [2, 3, 4])
    assertEquals(
      CLASSE({
        conclusao: "cancelled",
        jobs: JOBS(PASSOS_OK("cancelled")),
        logFalho: saidaDoPasso(`${PASSO_DA_FROTA} (x)`, codigo),
      }).estado,
      "INCERTO",
      `código ${codigo}`,
    );
});

// ---------------------------------------------------------------- AJUSTAR-3: o diário tem de provar as lojas entregues ao job

const diarioDeLojas = (porLoja) => ({
  versao: 1,
  sha: SHA,
  lojas: Object.fromEntries(
    Object.entries(porLoja).map(([ref, disparos]) => [ref, { disparos }]),
  ),
});
const OK_DA = (ref, n = 1, workflow = "conferir-banco-da-loja.yml") =>
  disp(n, workflow, 9, { id: `${ref}#${n}` });
const L3 = "lojatresloja3lojatr";
const LOJA_X = "lojaxlojaxlojaxlojax";

Deno.test("AJUSTAR-3: lojasSemProvaNoDiario — lista igual = nada falta; loja ausente, sem disparo que valha ou com o último passo que não foi SUCESSO = falta", () => {
  const ok = diarioDeLojas({ [L2]: [OK_DA(L2)], [L3]: [OK_DA(L3)] });
  assertEquals(lojasSemProvaNoDiario(ok, [L2, L3]), {
    ausentes: [],
    naoProntas: [],
  });
  // o diário pode ter MAIS lojas que as entregues: só as entregues se conferem
  assertEquals(lojasSemProvaNoDiario(ok, [L2]), {
    ausentes: [],
    naoProntas: [],
  });
  // ausente: a loja nem está no diário
  assertEquals(lojasSemProvaNoDiario(ok, [L2, LOJA_X]), {
    ausentes: [LOJA_X],
    naoProntas: [],
  });
  // ausente: entrada sem disparos, ou só com disparo que não deixou efeito (nao-rodou, NAO_SAIU)
  const vazio = diarioDeLojas({
    [L2]: [OK_DA(L2)],
    [L3]: [],
    [LOJA_X]: [
      disp(1, "conferir-banco-da-loja.yml", null, {
        id: `${LOJA_X}#1`,
        resultado: { estado: "NAO_SAIU" },
      }),
    ],
  });
  assertEquals(lojasSemProvaNoDiario(vazio, [L2, L3, LOJA_X]), {
    ausentes: [L3, LOJA_X],
    naoProntas: [],
  });
  // não pronta: o ÚLTIMO disparo que valeu não foi SUCESSO (FALHOU resolvido como "rodou")
  const falhou = diarioDeLojas({
    [L2]: [
      OK_DA(L2),
      disp(2, "aplicar-migrations.yml", 10, {
        id: `${L2}#2`,
        resultado: { estado: "FALHOU" },
        resolucao: {
          como: "rodou",
          motivo: "conferido",
          quem: "x",
          quando: "y",
        },
      }),
    ],
  });
  assertEquals(lojasSemProvaNoDiario(falhou, [L2]), {
    ausentes: [],
    naoProntas: [L2],
  });
  // falhou-corrigido depois do sucesso não conta (sem efeito): vale o SUCESSO de antes
  const corrigido = diarioDeLojas({
    [L2]: [
      OK_DA(L2),
      disp(2, "aplicar-migrations.yml", 10, {
        id: `${L2}#2`,
        resultado: { estado: "FALHOU" },
        resolucao: {
          como: "falhou-corrigido",
          motivo: "x",
          quem: "x",
          quando: "y",
        },
      }),
    ],
  });
  assertEquals(lojasSemProvaNoDiario(corrigido, [L2]), {
    ausentes: [],
    naoProntas: [],
  });
  // diário torto: tudo ausente, nunca "nada falta"
  for (const torto of [null, {}, { lojas: [] }, { lojas: "x" }])
    assertEquals(
      lojasSemProvaNoDiario(torto, [L2]).ausentes,
      [L2],
      JSON.stringify(torto),
    );
  // refs que parecem propriedades do objeto não passam por "estar no diário"
  assertEquals(
    lojasSemProvaNoDiario(ok, ["__proto__", "constructor"]).ausentes,
    ["__proto__", "constructor"],
  );
});

Deno.test("AJUSTAR-3: conferirArtefato — o artefato válido que NÃO prova as lojas entregues ao job não vale; sem a lista das lojas também não (nunca pula a conferência em silêncio)", async () => {
  const base = {
    runId: RUN,
    sha: SHA,
    ramo: RAMO,
    rodarGh: async () => "",
    topoDoRamo: async () => TOPO,
    arvoreIgual: async () => true,
    relogio: { agora: () => T0 },
  };
  const diario = diarioDeLojas({ [L2]: [OK_DA(L2)], [L3]: [OK_DA(L3)] });
  const igual = await conferirArtefato({
    ...base,
    refsDoJob: [L2, L3],
    carregar: carregarOk({ diario }),
  });
  assertEquals(igual.ok, true);
  const falta = await conferirArtefato({
    ...base,
    refsDoJob: [L2, L3, LOJA_X],
    carregar: carregarOk({ diario }),
  });
  assertEquals(falta.ok, false);
  assertEquals(falta.motivo, "LOJAS_SEM_PROVA");
  assertEquals(falta.ausentes, [LOJA_X]);
  for (const refsDoJob of [undefined, null, [], "x", [1], [L2, 7]]) {
    const r = await conferirArtefato({
      ...base,
      refsDoJob,
      carregar: carregarOk(),
    });
    assertEquals(r.ok, false, JSON.stringify(refsDoJob));
    assertEquals(r.motivo, "SEM_LISTA_DAS_LOJAS");
  }
});

Deno.test("AJUSTAR-3: levar — job `success`, artefato válido, mas uma loja entregue a ele ficou de fora do diário: INCERTO (3) com o alarme e a loja nomeada, nunca PRONTA", async () => {
  const diario = diarioDeLojas({ [L2]: [OK_DA(L2)] });
  const m = montar({
    carregar: carregarOk({ diario }),
    contexto: { refsDoJob: [L2, L3, LOJA_X], quantas: 3 },
  });
  const r = await levarAsLojasDaOrgPeloJob(m.contexto);
  assertEquals(r.estado, "INCERTO", r.linhas.join("\n"));
  assertEquals(r.motivo, "LOJAS_SEM_PROVA");
  const texto = r.linhas.join("\n");
  assertStringIncludes(texto, L3);
  assertStringIncludes(texto, LOJA_X);
  assert(
    !texto.includes(`${L2},`),
    "a loja provada não entra na lista de faltas",
  );
  assertStringIncludes(texto, "NÃO promova");
  // a saída que a mensagem dá é `--sem-job`, nunca "rodar o mesmo comando" (daria o mesmo 3)
  assertStringIncludes(
    texto,
    "Se essas lojas já estavam na versão antes do job (`--sem-job` ou workflows manuais), confira com `--sem-job`: o caminho antigo as confere pela prontidão e devolve 0 sem disparar nada; o portão do passo 4 lê a ficha de cada loja por conta própria",
  );
  assert(!/mesmo comando/i.test(texto), "não manda rodar o mesmo comando");
  assert(!/de novo/i.test(texto), "não manda rodar de novo");
  assert(
    r.diario === undefined,
    "o diário que não prova tudo não segue como prova",
  );
  assertEquals(m.api.posts().length, 1);
  // a loja que está no diário mas sem passo concluído com sucesso: o mesmo
  const falhou = diarioDeLojas({
    [L2]: [
      OK_DA(L2),
      disp(2, "aplicar-migrations.yml", 10, {
        id: `${L2}#2`,
        resultado: { estado: "FALHOU" },
        resolucao: { como: "rodou", motivo: "x", quem: "x", quando: "y" },
      }),
    ],
  });
  const n = montar({
    carregar: carregarOk({ diario: falhou }),
    contexto: { refsDoJob: [L2] },
  });
  const r2 = await levarAsLojasDaOrgPeloJob(n.contexto);
  assertEquals(r2.estado, "INCERTO");
  assertEquals(r2.motivo, "LOJAS_SEM_PROVA");
  assertStringIncludes(r2.linhas.join("\n"), L2);
  // lista com muitas faltas: a mensagem corta a lista e diz quantas são
  const muitas = Array.from({ length: 30 }, (_, i) =>
    `loja${"abcdefghij"[i % 10]}${"abcdefghij"[Math.floor(i / 10)]}`.padEnd(
      20,
      "z",
    ),
  );
  const g = montar({
    carregar: carregarOk({ diario }),
    contexto: { refsDoJob: [L2, ...muitas] },
  });
  const r3 = await levarAsLojasDaOrgPeloJob(g.contexto);
  assertEquals(r3.estado, "INCERTO");
  const textoCortado = r3.linhas.join("\n");
  assertStringIncludes(textoCortado, "30 loja(s)");
  assertStringIncludes(textoCortado, muitas[9]);
  assertStringIncludes(textoCortado, "e mais 20");
  assert(!textoCortado.includes(muitas[10]), "a lista cortou em 10 refs");
});

Deno.test("AJUSTAR-3: levar sem a lista das lojas entregues ao job (ou vazia) = USO (2) e NADA é disparado — o job não se solta sem como provar o resultado", async () => {
  for (const refsDoJob of [undefined, null, [], [7]]) {
    const m = montar({ contexto: { refsDoJob } });
    const r = await levarAsLojasDaOrgPeloJob(m.contexto);
    assertEquals(r.estado, "USO", JSON.stringify(refsDoJob));
    assertEquals(r.motivo, "SEM_LISTA_DAS_LOJAS");
    assertEquals(m.api.posts().length, 0);
  }
});

// ---------------------------------------------------------------- 02/12: só as lojas COM trabalho têm de estar no diário

Deno.test("refsAProvar: lojasSemProvaNoDiario — loja dispensada SEM linha no diário não é falta; dispensada que o job tocou e deixou sem sucesso é; a obrigatória ausente continua sendo", () => {
  const diario = diarioDeLojas({ [L2]: [OK_DA(L2)] });
  // L3 e LOJA_X não têm trabalho: ausentes do diário, e tudo bem
  assertEquals(lojasSemProvaNoDiario(diario, [L2, L3, LOJA_X], [L2]), {
    ausentes: [],
    naoProntas: [],
  });
  // lista vazia a provar: nada é obrigatório
  assertEquals(lojasSemProvaNoDiario(diario, [L2, L3], []), {
    ausentes: [],
    naoProntas: [],
  });
  // a obrigatória que falta continua falta (só ela)
  assertEquals(lojasSemProvaNoDiario(diario, [L2, L3, LOJA_X], [L3]), {
    ausentes: [L3],
    naoProntas: [],
  });
  // a dispensada que o job tocou: o último passo tem de ser sucesso
  const falhou = diarioDeLojas({
    [L2]: [OK_DA(L2)],
    [L3]: [
      disp(1, "aplicar-migrations.yml", 9, {
        id: `${L3}#1`,
        resultado: { estado: "FALHOU" },
      }),
    ],
  });
  assertEquals(lojasSemProvaNoDiario(falhou, [L2, L3], [L2]).naoProntas, [L3]);
  // sem o 3º argumento = todas obrigatórias (o comportamento de antes)
  assertEquals(lojasSemProvaNoDiario(diario, [L2, L3]).ausentes, [L3]);
  // o ref `__proto__` na lista a provar não vira "obrigatória" por herança
  assertEquals(
    lojasSemProvaNoDiario(diario, [L2, "__proto__"], [L2]).ausentes,
    [],
  );
});

Deno.test("refsAProvar: conferirArtefato — subconjunto vale (inclusive vazio); lista que não é lista de textos entregues ao job é recusada, nunca vira 'prova nada'", async () => {
  const base = {
    runId: RUN,
    sha: SHA,
    ramo: RAMO,
    rodarGh: async () => "",
    topoDoRamo: async () => TOPO,
    arvoreIgual: async () => true,
    relogio: { agora: () => T0 },
  };
  const diario = diarioDeLojas({ [L2]: [OK_DA(L2)] });
  for (const refsAProvar of [[L2], [], undefined]) {
    const r = await conferirArtefato({
      ...base,
      refsDoJob: [L2],
      refsAProvar,
      carregar: carregarOk({ diario }),
    });
    assertEquals(r.ok, true, JSON.stringify(refsAProvar));
  }
  // subconjunto: a loja com trabalho que falta é recusada, a dispensada ausente não
  const falta = await conferirArtefato({
    ...base,
    refsDoJob: [L2, L3, LOJA_X],
    refsAProvar: [L2, L3],
    carregar: carregarOk({ diario }),
  });
  assertEquals(falta.motivo, "LOJAS_SEM_PROVA");
  assertEquals(falta.ausentes, [L3]);
  for (const refsAProvar of [null, "x", [7], [LOJA_X], [L2, "outra"]]) {
    const r = await conferirArtefato({
      ...base,
      refsDoJob: [L2],
      refsAProvar,
      carregar: carregarOk({ diario }),
    });
    assertEquals(r.ok, false, JSON.stringify(refsAProvar));
    assertEquals(r.motivo, "LISTA_A_PROVAR_INVALIDA");
  }
});

Deno.test("refsAProvar: levar — das 3 entregues só 1 tem trabalho e o diário só tem essa: PRONTA; a lista a provar vazia também vale; a inválida é USO (2) e NADA é disparado", async () => {
  const diario = diarioDeLojas({ [L2]: [OK_DA(L2)] });
  const ok = montar({
    carregar: carregarOk({ diario }),
    contexto: { refsDoJob: [L2, L3, LOJA_X], refsAProvar: [L2], quantas: 3 },
  });
  const r = await levarAsLojasDaOrgPeloJob(ok.contexto);
  assertEquals(r.estado, "PRONTA", r.linhas.join("\n"));
  const vazia = montar({
    carregar: carregarOk({ diario: diarioDeLojas({}) }),
    contexto: { refsDoJob: [L2, L3], refsAProvar: [], quantas: 2 },
  });
  const rv = await levarAsLojasDaOrgPeloJob(vazia.contexto);
  assertEquals(rv.estado, "PRONTA", rv.linhas.join("\n"));
  assertEquals(vazia.api.posts().length, 1);
  // a obrigatória que falta: INCERTO, e a mensagem conta só as que tinham trabalho
  const falta = montar({
    carregar: carregarOk({ diario }),
    contexto: { refsDoJob: [L2, L3, LOJA_X], refsAProvar: [L2, L3] },
  });
  const rf = await levarAsLojasDaOrgPeloJob(falta.contexto);
  assertEquals(rf.estado, "INCERTO");
  assertEquals(rf.motivo, "LOJAS_SEM_PROVA");
  const texto = rf.linhas.join("\n");
  assertStringIncludes(texto, L3);
  assert(!texto.includes(LOJA_X), "a dispensada não é nomeada como falta");
  assertStringIncludes(texto, "1 das 2 loja(s) que tinham trabalho");
  // lista a provar inválida: nada sai
  for (const refsAProvar of [null, "x", [7], [LOJA_X]]) {
    const m = montar({
      contexto: { refsDoJob: [L2], refsAProvar },
    });
    const ri = await levarAsLojasDaOrgPeloJob(m.contexto);
    assertEquals(ri.estado, "USO", JSON.stringify(refsAProvar));
    assertEquals(ri.motivo, "LISTA_A_PROVAR_INVALIDA");
    assertEquals(m.api.posts().length, 0);
  }
});

/** Os nomes (começo do `name:`) que faltam como PASSO (`- name:`) no texto do frota.yml. */
const passosQueFaltam = (yml) =>
  [PASSO_DA_FROTA, PASSO_DA_VARREDURA, PASSO_SEM_ARTEFATO].filter(
    (nome) =>
      !yml.split("\n").some((l) => l.trim().startsWith(`- name: ${nome}`)),
  );
const FROTA_YML = new URL("../.github/workflows/frota.yml", import.meta.url);

Deno.test("AJUSTAR-1: os nomes dos passos que o orquestrador procura no log são o COMEÇO do `- name:` de um passo do .github/workflows/frota.yml de verdade (a T7)", () => {
  const yml = Deno.readTextFileSync(FROTA_YML);
  assertEquals(passosQueFaltam(yml), []);
  // o nome do JOB também começa por "Publica a versao em todas as lojas": só o `- name:` (passo) vale
  assert(/^ {4}name: Publica a versao em todas as lojas/m.test(yml));
});

Deno.test("AJUSTAR-1 (mutante): num COPIA do frota.yml com um passo renomeado o teste cai, e acusa justo o nome que sumiu — o arquivo real nunca é tocado", () => {
  const real = Deno.readTextFileSync(FROTA_YML);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "frota-yml-"));
  try {
    for (const nome of [
      PASSO_DA_FROTA,
      PASSO_DA_VARREDURA,
      PASSO_SEM_ARTEFATO,
    ]) {
      const alvo = `- name: ${nome}`;
      assertEquals(
        real.split(alvo).length,
        2,
        `${nome}: uma vez só no arquivo`,
      );
      const copia = path.join(pasta, "frota.yml");
      fs.writeFileSync(copia, real.replace(alvo, `- name: Renomeado ${nome}`));
      assertEquals(passosQueFaltam(fs.readFileSync(copia, "utf8")), [nome]);
    }
    // o nome só como meio do texto, ou como `name:` de job (sem o traço), não é passo
    assertEquals(
      passosQueFaltam(
        `    name: ${PASSO_DA_FROTA}\n      - name: x ${PASSO_DA_VARREDURA}\n`,
      ),
      [PASSO_DA_FROTA, PASSO_DA_VARREDURA, PASSO_SEM_ARTEFATO],
    );
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
  // o arquivo real segue como estava
  assertEquals(passosQueFaltam(Deno.readTextFileSync(FROTA_YML)), []);
});

Deno.test("resumoDoJobMd: sem chaves (JWT, sbp_, ghp_ viram [chave removida]) e com o run, o estado e as linhas", () => {
  const md = resumoDoJobMd({
    estado: "INCERTO",
    motivo: "PRAZO",
    runId: RUN,
    linhas: [
      `token sbp_${"a".repeat(30)} e eyJabc.def.ghi e ghp_${"b".repeat(30)}`,
    ],
  });
  assertStringIncludes(md, String(RUN));
  assertStringIncludes(md, "INCERTO");
  assertStringIncludes(md, "[chave removida]");
  assert(
    !/sbp_a{5}/.test(md) && !md.includes("eyJabc") && !/ghp_b{5}/.test(md),
  );
});
