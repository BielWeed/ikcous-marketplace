// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/prova-do-canario.mjs — a prova composta do
 * canário, toda lida no GitHub (01/12/2026, tarefa T6g da
 * SPEC-T6-FROTA-NO-JOB-01-12, D4 e B3 do REDESENHO).
 *
 * O QUE ESTES TESTES MEDEM, com leituras de mentira (nenhuma rede):
 *  - o caminho feliz devolve { ref, sha, estado: "PRONTA", runId } e essa
 *    prova passa em `recusaDaProvaDoCanario` (frota.mjs) sem recusa;
 *  - cada campo do run de prova errado recusa (path, branch, evento, sha,
 *    loja, vencido, conclusion, status, id);
 *  - lote da versão sem ficha "a" POSITIVA recusa;
 *  - versão que muda functions sem um publicar-functions.yml do canário com
 *    sucesso nesta versão recusa;
 *  - B3: QUALQUER publicar-functions.yml do canário criado depois do run de
 *    prova (de outro SHA, em andamento, com título que não se lê) recusa;
 *  - leitura que falha ou vem torta recusa (falha fechada);
 *  - a mensagem de recusa nunca carrega o texto de um erro nem um título
 *    vindo do GitHub (valores-marca).
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { recusaDaProvaDoCanario } from "../scripts/frota/orquestrador/frota.mjs";
import {
  CANARIO_DO_JOB,
  FUNCTIONS_DO_APELIDO_COBRANCA,
  RAMO_DA_PROVA,
  provarCanario,
} from "../scripts/frota/orquestrador/job/prova-do-canario.mjs";
import {
  FOLGA_DO_RELOGIO_MS,
  VIDA_MAXIMA_DE_UM_RUN_MS,
} from "../scripts/frota/publicar-release.mjs";

const SHA = "a1".repeat(20);
const SHA_ANTERIOR = "b2".repeat(20);
const OUTRO_SHA = "c3".repeat(20);
const HORA = 3_600_000;
const AGORA = Date.parse("2026-12-01T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const ID_PROVA = 46254443286;
const ID_FUNCTIONS = 46254440001;
const MARCA = "ghp_MARCASEGREDO0123456789abcdef";
const CONSULTAS = [
  "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado",
  "239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado",
];

/** O run de prova como a API REST o devolve (GET repos/…/actions/runs/<id>). */
function runDeProva(campos = {}) {
  return {
    id: ID_PROVA,
    path: ".github/workflows/conferir-banco-da-loja.yml",
    status: "completed",
    conclusion: "success",
    head_sha: SHA,
    head_branch: RAMO_DA_PROVA,
    event: "workflow_dispatch",
    display_title: `conferir ${CONSULTAS[0]} em ikcous-publicada`,
    created_at: iso(AGORA - 1 * HORA),
    updated_at: iso(AGORA - 1 * HORA + 60_000),
    ...campos,
  };
}

/** O publicar-functions do canário nesta versão, antes da prova. */
function runDeFunctions(campos = {}) {
  return {
    id: ID_FUNCTIONS,
    path: ".github/workflows/publicar-functions.yml",
    status: "completed",
    conclusion: "success",
    head_sha: SHA,
    head_branch: RAMO_DA_PROVA,
    event: "workflow_dispatch",
    display_title: "publicar functions em ikcous-publicada: send-otp-email",
    created_at: iso(AGORA - 2 * HORA),
    updated_at: iso(AGORA - 2 * HORA + 120_000),
    ...campos,
  };
}

/** A linha do `gh run list` (a forma de listarRuns de publicar-release.mjs). */
const daLista = (r) => ({
  databaseId: r.id,
  displayTitle: r.display_title,
  headSha: r.head_sha,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  conclusion: r.conclusion,
  status: r.status,
});

function cenario({
  prova = runDeProva(),
  runsRest = [runDeFunctions()],
  listaDeFunctions,
  lotes = CONSULTAS.map((consulta) => ({ consulta })),
  fichas = {},
  functions = [{ nome: "send-otp-email", motivo: "index.ts" }],
  ...resto
} = {}) {
  const chamadas = { lerRun: [], listarRuns: [], evidencia: [], fdr: [] };
  const porId = new Map([[prova.id, prova], ...runsRest.map((r) => [r.id, r])]);
  const lista =
    listaDeFunctions ??
    [...runsRest, prova]
      .filter((r) => r.path === ".github/workflows/publicar-functions.yml")
      .map(daLista);
  const opcoes = {
    sha: SHA,
    shaAnterior: SHA_ANTERIOR,
    runIdProva: ID_PROVA,
    validadeHoras: 6,
    agora: AGORA,
    lerRun: async (id) => {
      chamadas.lerRun.push(id);
      const r = porId.get(id);
      if (!r) throw Object.assign(new Error("HTTP 404"), { status: 404 });
      return structuredClone(r);
    },
    listarRuns: async (workflow, op) => {
      chamadas.listarRuns.push({ workflow, ...op });
      if (workflow !== "publicar-functions.yml")
        throw new Error(`workflow inesperado ${workflow}`);
      // como o GitHub: a busca é por data de CRIAÇÃO (`desde`); os ainda não
      // terminados de antes dela só vêm com `emAndamento`
      return structuredClone(
        lista.filter((r) => {
          const t = Date.parse(r.createdAt);
          if (!Number.isFinite(t) || !Number.isFinite(op?.desde)) return true;
          return t >= op.desde || (op.emAndamento && r.status !== "completed");
        }),
      );
    },
    lotesDaVersao: lotes,
    evidenciaDaProva: async (args) => {
      chamadas.evidencia.push(args);
      if (Object.hasOwn(fichas, args.consulta)) {
        const f = fichas[args.consulta];
        return typeof f === "function" ? f() : f;
      }
      return {
        ok: true,
        estado: "POSITIVA",
        motivo: "run 1: 3 linhas, todas ok=true",
      };
    },
    functionsDaRelease: async (a, b) => {
      chamadas.fdr.push([a, b]);
      return functions;
    },
    ...resto,
  };
  return { opcoes, chamadas };
}

async function recusa(opcoes, motivo) {
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, false, `devia recusar (${motivo}): ${JSON.stringify(r)}`);
  assertEquals(r.motivo, motivo, r.detalhe);
  assert(!("prova" in r), "recusa nunca traz prova");
  assert(!String(r.detalhe).includes(MARCA), "a recusa ecoou a marca");
  return r;
}

Deno.test("caminho feliz: prova { ref, sha, PRONTA, runId } aceita por recusaDaProvaDoCanario", async () => {
  const { opcoes, chamadas } = cenario();
  const r = await provarCanario(opcoes);
  assertEquals(r, {
    ok: true,
    prova: {
      ref: CANARIO_DO_JOB.ref,
      sha: SHA,
      estado: "PRONTA",
      runId: ID_PROVA,
    },
  });
  assertEquals(recusaDaProvaDoCanario(r.prova, SHA, CANARIO_DO_JOB.ref), null);
  // o run de prova é lido pelo id recebido
  assertEquals(chamadas.lerRun[0], ID_PROVA);
  // a ficha "a" de CADA lote, no projeto do canário, nesta versão
  assertEquals(
    chamadas.evidencia.map((e) => e.consulta),
    CONSULTAS,
  );
  for (const e of chamadas.evidencia) {
    assertEquals(e.projeto, "ikcous-publicada");
    assertEquals(e.projetosNoMesmoBanco, ["loja"]);
    assertEquals(e.ref, CANARIO_DO_JOB.ref);
    assertEquals(e.sha, SHA);
    assertEquals(e.validadeHoras, 6);
    assertEquals(e.agora, AGORA);
  }
  assertEquals(chamadas.fdr, [[SHA, SHA_ANTERIOR]]);
  // a lista de functions pega os em andamento e chega até depois de agora
  const l = chamadas.listarRuns[0];
  assertEquals(l.emAndamento, true);
  assert(l.ate >= AGORA);
  assert(l.desde <= Date.parse(runDeProva().created_at));
  // a janela alcança um deploy antigo REEXECUTADO (o created_at não muda no
  // re-run): o mesmo critério do evidenciaDaProva
  assertEquals(
    l.desde,
    AGORA - 6 * HORA - VIDA_MAXIMA_DE_UM_RUN_MS - FOLGA_DO_RELOGIO_MS,
  );
});

Deno.test("caminho feliz: o run de prova pode ser o próprio publicar-functions do canário", async () => {
  const prova = runDeFunctions({
    id: ID_PROVA,
    created_at: iso(AGORA - HORA),
    updated_at: iso(AGORA - HORA + 60_000),
  });
  const { opcoes } = cenario({ prova, runsRest: [] });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
  assertEquals(recusaDaProvaDoCanario(r.prova, SHA, CANARIO_DO_JOB.ref), null);
});

Deno.test("caminho feliz: versão sem functions e sem lote não pede run de functions nem ficha", async () => {
  const { opcoes, chamadas } = cenario({
    runsRest: [],
    functions: [],
    lotes: [],
  });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
  assertEquals(chamadas.evidencia.length, 0);
});

Deno.test("D4 (1): cada campo do run de prova errado recusa", async () => {
  const casos = [
    [
      "outro path",
      { path: ".github/workflows/aplicar-migrations.yml" },
      "PROVA_RUN_ALHEIO",
    ],
    ["frota.yml", { path: ".github/workflows/frota.yml" }, "PROVA_RUN_ALHEIO"],
    ["outra branch", { head_branch: "main" }, "PROVA_RUN_ALHEIO"],
    ["outro evento", { event: "push" }, "PROVA_RUN_ALHEIO"],
    ["outro sha", { head_sha: OUTRO_SHA }, "PROVA_DE_OUTRO_SHA"],
    [
      "outra loja",
      { display_title: `conferir ${CONSULTAS[0]} em savy` },
      "PROVA_DE_OUTRA_LOJA",
    ],
    [
      "loja de nome parecido",
      { display_title: `conferir ${CONSULTAS[0]} em ikcous-publicada-2` },
      "PROVA_DE_OUTRA_LOJA",
    ],
    [
      "o alias legado do mesmo banco não é o canário",
      { display_title: `conferir ${CONSULTAS[0]} em loja` },
      "PROVA_DE_OUTRA_LOJA",
    ],
    [
      "título de functions num conferir",
      { display_title: "publicar functions em ikcous-publicada: x" },
      "PROVA_DE_OUTRA_LOJA",
    ],
    ["vencido", { created_at: iso(AGORA - 6 * HORA - 1000) }, "PROVA_VENCIDA"],
    ["data ilegível", { created_at: "ontem" }, "PROVA_VENCIDA"],
    [
      "criado no futuro além da folga do relógio",
      { created_at: iso(AGORA + 2 * HORA) },
      "PROVA_VENCIDA",
    ],
    ["conclusion failure", { conclusion: "failure" }, "PROVA_SEM_SUCESSO"],
    ["conclusion null", { conclusion: null }, "PROVA_SEM_SUCESSO"],
    [
      "em andamento",
      { status: "in_progress", conclusion: null },
      "PROVA_SEM_SUCESSO",
    ],
    ["id de outro run", { id: ID_PROVA + 1 }, "PROVA_RUN_ALHEIO"],
  ];
  for (const [nome, campos, motivo] of casos) {
    const { opcoes, chamadas } = cenario({ prova: runDeProva(campos) });
    // o id do caso "id de outro run" ainda é servido no ID_PROVA
    if (campos.id) {
      opcoes.lerRun = async () => runDeProva(campos);
    }
    const r = await recusa(opcoes, motivo).catch((e) => {
      throw new Error(`${nome}: ${e.message}`);
    });
    assert(r.detalhe.length > 0, nome);
    assertEquals(
      chamadas.evidencia.length,
      0,
      `${nome}: leu ficha depois de recusar`,
    );
  }
});

Deno.test("D4 (1): o título do publicar-functions é o run-name real ('… em ikcous-publicada: <functions>')", async () => {
  for (const [titulo, ok] of [
    ["publicar functions em ikcous-publicada: send-otp-email", true],
    ["publicar functions em ikcous-publicada: ", true],
    ["publicar functions em savy: send-otp-email", false],
    ["publicar functions em ikcous-publicada-2: x", false],
    ["publicar functions em ikcous-publicada", false],
    [`conferir ${CONSULTAS[0]} em ikcous-publicada`, false],
  ]) {
    const prova = runDeFunctions({
      id: ID_PROVA,
      display_title: titulo,
      created_at: iso(AGORA - HORA),
      updated_at: iso(AGORA - HORA + 60_000),
    });
    // a lista de functions fica só com o run de functions de antes (o de
    // prova, se não for do canário, não pode cair no B3 deste teste)
    const { opcoes } = cenario({
      prova,
      listaDeFunctions: [daLista(runDeFunctions())],
    });
    const r = await provarCanario(opcoes);
    assertEquals(r.ok, ok, `${titulo}: ${JSON.stringify(r)}`);
    if (!ok) assertEquals(r.motivo, "PROVA_DE_OUTRA_LOJA", titulo);
  }
});

Deno.test("D4 (1): runIdProva fora da forma (não inteiro, zero, negativo, texto, espaço do livro) recusa sem ler nada", async () => {
  for (const id of [
    0,
    -5,
    1.5,
    "46254443286",
    null,
    undefined,
    2 ** 52,
    Number.MAX_SAFE_INTEGER,
  ]) {
    const { opcoes, chamadas } = cenario({ runIdProva: id });
    await recusa(opcoes, "PROVA_RUN_INVALIDO");
    assertEquals(chamadas.lerRun.length, 0, `leu o run ${id}`);
  }
});

Deno.test("D4 (1): entradas da versão fora da forma recusam", async () => {
  for (const campos of [
    { sha: "abc" },
    { shaAnterior: "abc" },
    { shaAnterior: SHA },
    { validadeHoras: 0 },
    { validadeHoras: Number.NaN },
    { agora: Number.NaN },
  ]) {
    const { opcoes, chamadas } = cenario(campos);
    await recusa(opcoes, "ENTRADA_INVALIDA");
    assertEquals(chamadas.lerRun.length, 0);
  }
});

Deno.test('D4 (2): lote da versão sem ficha "a" POSITIVA recusa', async () => {
  for (const ficha of [
    {
      ok: false,
      estado: "NEGATIVA",
      motivo: "run 9: 1 linha(s) ok=false de 3",
    },
    { ok: false, estado: "SEM_EVIDENCIA", motivo: "sem run" },
    { ok: false, estado: "JANELA_ESTOUROU", motivo: "x" },
    { ok: true, estado: "NEGATIVA" },
    { ok: false, estado: "POSITIVA" },
    null,
    () => {
      throw new Error(MARCA);
    },
  ]) {
    const { opcoes } = cenario({ fichas: { [CONSULTAS[1]]: ficha } });
    const r = await recusa(opcoes, "LOTE_SEM_FICHA_POSITIVA");
    assert(r.detalhe.includes(CONSULTAS[1]), r.detalhe);
  }
});

Deno.test("D4 (2): lista de lotes torta recusa (nunca 'nenhum lote')", async () => {
  for (const lotes of [
    null,
    undefined,
    "241a",
    [{}],
    [{ consulta: "" }],
    [{ consulta: 7 }],
    () => {
      throw new Error(MARCA);
    },
  ]) {
    const { opcoes } = cenario();
    // direto nas opções: `undefined` no cenário cairia no valor padrão
    opcoes.lotesDaVersao = lotes;
    await recusa(opcoes, "LOTES_ILEGIVEIS");
  }
});

Deno.test("D4 (2): lotesDaVersao pode ser uma leitura (função) que devolve a lista", async () => {
  const { opcoes, chamadas } = cenario({
    lotes: async () => [{ consulta: CONSULTAS[0] }],
  });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
  assertEquals(
    chamadas.evidencia.map((e) => e.consulta),
    [CONSULTAS[0]],
  );
});

const NAO_DESTA = "FUNCTIONS_DO_CANARIO_NAO_SAO_DESTA_VERSAO";

Deno.test("D4 (3): versão que muda functions: o publicar-functions MAIS RECENTE do canário antes da prova decide", async () => {
  const casos = [
    ["nenhum run", [], "FUNCTIONS_SEM_RUN_NO_CANARIO"],
    [
      "só de outra loja",
      [
        runDeFunctions({
          display_title: "publicar functions em savy: send-otp-email",
        }),
      ],
      "FUNCTIONS_SEM_RUN_NO_CANARIO",
    ],
    [
      "desta versão mas fora da validade",
      [
        runDeFunctions({
          created_at: iso(AGORA - 7 * HORA),
          updated_at: iso(AGORA - 7 * HORA + 60_000),
        }),
      ],
      "FUNCTIONS_SEM_RUN_NO_CANARIO",
    ],
    [
      "o mais recente é de outro SHA",
      [runDeFunctions({ head_sha: OUTRO_SHA })],
      NAO_DESTA,
    ],
    [
      "o mais recente falhou",
      [runDeFunctions({ conclusion: "failure" })],
      NAO_DESTA,
    ],
    [
      "o mais recente foi cancelado",
      [runDeFunctions({ conclusion: "cancelled" })],
      NAO_DESTA,
    ],
    [
      "o mais recente não diz a loja (conta como do canário) e é de outro SHA",
      [
        runDeFunctions(),
        runDeFunctions({
          id: ID_FUNCTIONS + 5,
          head_sha: OUTRO_SHA,
          display_title: "Publicar edge functions (Supabase)",
          created_at: iso(AGORA - 90 * 60_000),
          updated_at: iso(AGORA - 85 * 60_000),
        }),
      ],
      NAO_DESTA,
    ],
  ];
  for (const [nome, runs, motivo] of casos) {
    const { opcoes } = cenario({ runsRest: runs });
    await recusa(opcoes, motivo).catch((e) => {
      throw new Error(`${nome}: ${e.message}`);
    });
  }
});

Deno.test("D4 (3): novo OK → ANTIGO republicado → prova = recusa (o canário serve a versão antiga)", async () => {
  const novo = runDeFunctions({
    created_at: iso(AGORA - 3 * HORA),
    updated_at: iso(AGORA - 3 * HORA + 120_000),
  });
  const antigo = runDeFunctions({
    id: ID_FUNCTIONS + 1,
    head_sha: SHA_ANTERIOR,
    created_at: iso(AGORA - 2 * HORA),
    updated_at: iso(AGORA - 2 * HORA + 120_000),
  });
  const { opcoes } = cenario({ runsRest: [novo, antigo] });
  const r = await recusa(opcoes, NAO_DESTA);
  assert(r.detalhe.includes(String(ID_FUNCTIONS + 1)), r.detalhe);
});

Deno.test("D4 (3): novo → novo (outra function, mesmo SHA) → prova = aceita", async () => {
  const a = runDeFunctions({
    created_at: iso(AGORA - 3 * HORA),
    updated_at: iso(AGORA - 3 * HORA + 120_000),
  });
  const b = runDeFunctions({
    id: ID_FUNCTIONS + 2,
    display_title: "publicar functions em ikcous-publicada: calculate-shipping",
    created_at: iso(AGORA - 2 * HORA),
    updated_at: iso(AGORA - 2 * HORA + 120_000),
  });
  const { opcoes, chamadas } = cenario({ runsRest: [a, b] });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
  // o conferido no GitHub é o mais recente
  assert(chamadas.lerRun.includes(ID_FUNCTIONS + 2), String(chamadas.lerRun));
});

Deno.test("D4 (3): empate de created_at com run de OUTRO SHA = recusa; com outro deste SHA com sucesso, os dois cobrem", async () => {
  const a = runDeFunctions();
  const b = runDeFunctions({ id: ID_FUNCTIONS + 3, head_sha: OUTRO_SHA });
  const c1 = cenario({ runsRest: [a, b] });
  await recusa(c1.opcoes, NAO_DESTA);
  // mesmo commit, sucesso: a ordem entre os dois não muda o que o canário serve
  const c = runDeFunctions({ id: ID_FUNCTIONS + 3 });
  const c2 = cenario({ runsRest: [a, c] });
  const r = await provarCanario(c2.opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
});

Deno.test("D4 (3): o mais recente em andamento = recusa", async () => {
  const novo = runDeFunctions({
    created_at: iso(AGORA - 3 * HORA),
    updated_at: iso(AGORA - 3 * HORA + 120_000),
  });
  const emAndamento = runDeFunctions({
    id: ID_FUNCTIONS + 4,
    status: "in_progress",
    conclusion: null,
    created_at: iso(AGORA - 2 * HORA),
    updated_at: iso(AGORA - 2 * HORA),
  });
  const { opcoes } = cenario({ runsRest: [novo, emAndamento] });
  // o B3 vem antes e já pega todo run do canário ainda em andamento
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, false, JSON.stringify(r));
  assert(
    ["CANARIO_MEXIDO_DEPOIS_DA_PROVA", NAO_DESTA].includes(r.motivo),
    r.motivo,
  );
});

Deno.test("D4 (3): versão SEM functions não olha o mais recente (o antigo republicado antes da prova passa)", async () => {
  const antigo = runDeFunctions({ head_sha: SHA_ANTERIOR });
  const { opcoes } = cenario({ runsRest: [antigo], functions: [] });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
});

Deno.test("D4 (3): novo → REEXECUÇÃO do antigo (criado 4 h ou 30 h antes) que termina antes da prova → prova = recusa", async () => {
  for (const criado of [AGORA - 4 * HORA, AGORA - 30 * HORA]) {
    const novo = runDeFunctions({
      created_at: iso(AGORA - 3 * HORA),
      updated_at: iso(AGORA - 3 * HORA + 120_000),
    });
    // re-run: o created_at é o ORIGINAL; o updated_at é quando a 2ª tentativa
    // terminou — depois do novo e antes da prova
    const antigoReexecutado = runDeFunctions({
      id: ID_FUNCTIONS - 50,
      head_sha: SHA_ANTERIOR,
      created_at: iso(criado),
      updated_at: iso(AGORA - 1.5 * HORA),
    });
    const { opcoes } = cenario({ runsRest: [novo, antigoReexecutado] });
    const r = await recusa(opcoes, NAO_DESTA).catch((e) => {
      throw new Error(
        `criado ${(AGORA - criado) / HORA} h antes: ${e.message}`,
      );
    });
    assert(r.detalhe.includes(String(ID_FUNCTIONS - 50)), r.detalhe);
  }
});

Deno.test("B3: reexecução do antigo (criado 30 h antes) que termina DEPOIS do início da prova = recusa", async () => {
  const antigoReexecutado = runDeFunctions({
    id: ID_FUNCTIONS - 51,
    head_sha: SHA_ANTERIOR,
    created_at: iso(AGORA - 30 * HORA),
    updated_at: iso(AGORA - 30 * 60_000),
  });
  for (const functions of [[{ nome: "send-otp-email" }], []]) {
    const { opcoes } = cenario({
      runsRest: [runDeFunctions(), antigoReexecutado],
      functions,
    });
    await recusa(opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
  }
});

Deno.test("D4 (3): outro run do canário com data de fim ilegível depois do escolhido = recusa", async () => {
  for (const updated_at of ["?", undefined, null]) {
    const antigo = runDeFunctions({
      id: ID_FUNCTIONS - 52,
      head_sha: SHA_ANTERIOR,
      created_at: iso(AGORA - 4 * HORA),
      updated_at,
    });
    const { opcoes } = cenario({ runsRest: [runDeFunctions(), antigo] });
    const r = await provarCanario(opcoes);
    assertEquals(r.ok, false, `${updated_at}: ${JSON.stringify(r)}`);
  }
});

Deno.test("D4 (3): reexecução com sucesso de um deploy DESTA versão depois do escolhido não muda o canário = aceita", async () => {
  const a = runDeFunctions({
    id: ID_FUNCTIONS - 53,
    created_at: iso(AGORA - 4 * HORA),
    updated_at: iso(AGORA - 1.5 * HORA),
  });
  const { opcoes } = cenario({ runsRest: [runDeFunctions(), a] });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
});

Deno.test("D4 (3): o mais recente é conferido no GitHub (ramo e evento) antes de valer", async () => {
  // a lista diz sucesso nesta versão, mas o run é de outro ramo
  const { opcoes } = cenario({
    runsRest: [runDeFunctions({ head_branch: "fork/qualquer" })],
  });
  await recusa(opcoes, NAO_DESTA);
  // e o GitHub não acha o run que a lista trouxe
  const c2 = cenario();
  const lerProva = c2.opcoes.lerRun;
  c2.opcoes.lerRun = async (id) => {
    if (id === ID_FUNCTIONS) throw new Error(MARCA);
    return lerProva(id);
  };
  await recusa(c2.opcoes, NAO_DESTA);
});

Deno.test("D4 (3): lista que não alcança o começo da janela (1000 runs, o mais antigo depois do começo) = LISTA_ILEGIVEL", async () => {
  // 1000 runs da Savy na última hora e meia antes da prova: o corte do
  // GitHub esconderia um run mais antigo do canário
  const daSavy = Array.from({ length: 1000 }, (_, i) => ({
    databaseId: ID_FUNCTIONS + 100 + i,
    displayTitle: "publicar functions em savy: send-push",
    headSha: SHA,
    createdAt: iso(AGORA - 2 * HORA + i * 1000),
    updatedAt: iso(AGORA - 2 * HORA + i * 1000 + 500),
    conclusion: "success",
    status: "completed",
  }));
  const { opcoes } = cenario({ listaDeFunctions: daSavy });
  await recusa(opcoes, "LISTA_ILEGIVEL");
});

const F = "send-otp-email";
const G = "calculate-shipping";
const tituloDe = (lista) => `publicar functions em ikcous-publicada: ${lista}`;
const mudamFG = [
  { nome: F, motivo: "index.ts" },
  { nome: G, motivo: "index.ts" },
];

Deno.test("D4 (3) cobertura: a versão muda f e g e o canário recebeu só f deste SHA = recusa", async () => {
  const { opcoes } = cenario({
    runsRest: [runDeFunctions({ display_title: tituloDe(F) })],
    functions: mudamFG,
  });
  const r = await recusa(opcoes, NAO_DESTA);
  assert(r.detalhe.includes(G), r.detalhe);
  assert(!r.detalhe.includes(`${F},`), r.detalhe);
});

Deno.test("D4 (3) cobertura: `cobranca` expande nas cinco do Mercado Pago e cobre", async () => {
  for (const lista of ["cobranca", " cobranca ", "cobranca "]) {
    const { opcoes } = cenario({
      runsRest: [runDeFunctions({ display_title: tituloDe(lista) })],
      functions: FUNCTIONS_DO_APELIDO_COBRANCA.map((nome) => ({ nome })),
    });
    const r = await provarCanario(opcoes);
    assertEquals(r.ok, true, `${lista}: ${JSON.stringify(r)}`);
  }
  // `cobranca` junto com outro nome NÃO é o apelido (a regra do YAML)
  const { opcoes } = cenario({
    runsRest: [runDeFunctions({ display_title: tituloDe(`cobranca,${F}`) })],
    functions: [{ nome: "criar-pagamento" }],
  });
  await recusa(opcoes, NAO_DESTA);
});

Deno.test("D4 (3) cobertura: título torto ou cortado de um run deste SHA = recusa", async () => {
  for (const titulo of [
    tituloDe(`${F};rm`),
    tituloDe("Send-Otp-Email"),
    tituloDe("send_otp_email"),
    tituloDe("send-otp-em"),
    tituloDe(""),
    "publicar functions em ikcous-publicada:",
  ]) {
    const { opcoes } = cenario({
      runsRest: [runDeFunctions({ display_title: titulo })],
    });
    await recusa(opcoes, NAO_DESTA).catch((e) => {
      throw new Error(`${titulo}: ${e.message}`);
    });
  }
});

Deno.test("D4 (3) cobertura: f,g deste SHA → ANTIGO (g) → só f deste SHA → prova = recusa", async () => {
  const fg = runDeFunctions({
    id: ID_FUNCTIONS - 60,
    display_title: tituloDe(`${F},${G}`),
    created_at: iso(AGORA - 4 * HORA),
    updated_at: iso(AGORA - 4 * HORA + 120_000),
  });
  const antigoG = runDeFunctions({
    id: ID_FUNCTIONS - 61,
    head_sha: SHA_ANTERIOR,
    display_title: tituloDe(G),
    created_at: iso(AGORA - 3 * HORA),
    updated_at: iso(AGORA - 3 * HORA + 120_000),
  });
  const soF = runDeFunctions({ display_title: tituloDe(F) });
  const { opcoes } = cenario({
    runsRest: [fg, antigoG, soF],
    functions: mudamFG,
  });
  const r = await recusa(opcoes, NAO_DESTA);
  assert(r.detalhe.includes(G), r.detalhe);
});

Deno.test("D4 (3) cobertura: f e g em dois runs deste SHA depois do alheio → prova = aceita", async () => {
  const alheio = runDeFunctions({
    id: ID_FUNCTIONS - 62,
    head_sha: SHA_ANTERIOR,
    display_title: tituloDe(`${F},${G}`),
    created_at: iso(AGORA - 4 * HORA),
    updated_at: iso(AGORA - 4 * HORA + 120_000),
  });
  const soF = runDeFunctions({
    id: ID_FUNCTIONS - 63,
    display_title: tituloDe(F),
    created_at: iso(AGORA - 3 * HORA),
    updated_at: iso(AGORA - 3 * HORA + 120_000),
  });
  const soG = runDeFunctions({ display_title: tituloDe(G) });
  const { opcoes, chamadas } = cenario({
    runsRest: [alheio, soF, soG],
    functions: mudamFG,
  });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
  // os dois que cobrem são conferidos no GitHub; o alheio não é lido
  assert(chamadas.lerRun.includes(ID_FUNCTIONS - 63), String(chamadas.lerRun));
  assert(chamadas.lerRun.includes(ID_FUNCTIONS), String(chamadas.lerRun));
  assert(!chamadas.lerRun.includes(ID_FUNCTIONS - 62), String(chamadas.lerRun));
});

Deno.test("D4 (3) cobertura: deploy FALHO ou CANCELADO deste SHA que termina depois do que cobre = recusa", async () => {
  for (const conclusion of ["failure", "cancelled", "timed_out"]) {
    const cobre = runDeFunctions({
      id: ID_FUNCTIONS - 64,
      created_at: iso(AGORA - 3 * HORA),
      updated_at: iso(AGORA - 3 * HORA + 120_000),
    });
    const falho = runDeFunctions({ conclusion });
    const { opcoes } = cenario({ runsRest: [cobre, falho] });
    await recusa(opcoes, NAO_DESTA).catch((e) => {
      throw new Error(`${conclusion}: ${e.message}`);
    });
  }
});

Deno.test("D4 (3) cobertura: o título relido no GitHub tem de ser o mesmo da lista", async () => {
  const { opcoes } = cenario();
  const ler = opcoes.lerRun;
  opcoes.lerRun = async (id) => {
    const r = await ler(id);
    if (id === ID_FUNCTIONS) r.display_title = tituloDe(`${F},${G}`);
    return r;
  };
  await recusa(opcoes, NAO_DESTA);
});

Deno.test("D4 (3): functions da release com nome fora da forma = FUNCTIONS_ILEGIVEIS", async () => {
  for (const functions of [
    [{ nome: "Send Otp" }],
    [{}],
    [5],
    [{ nome: `${MARCA}` }],
  ]) {
    const { opcoes } = cenario({ functions });
    await recusa(opcoes, "FUNCTIONS_ILEGIVEIS");
  }
  // o nome também pode vir como texto
  const { opcoes } = cenario({ functions: [F] });
  const r = await provarCanario(opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
});

// O bloco do apelido mora no script que de fato decide a lista de deploy
// (a T1-bis o tirou do YAML para scripts/publicacao/publicar-functions-da-loja.sh).
Deno.test("o espelho de `cobranca` é o do publicar-functions-da-loja.sh (não divergem)", async () => {
  const yml = await Deno.readTextFile(
    new URL(
      "../scripts/publicacao/publicar-functions-da-loja.sh",
      import.meta.url,
    ),
  );
  const m =
    /if \[ "\$\(echo "\$PEDIDAS" \| tr -d '\[:space:\]'\)" = "cobranca" \]; then\s*\n\s*PEDIDAS="([^"]+)"/.exec(
      yml,
    );
  assert(
    m,
    "o bloco do apelido cobranca sumiu do publicar-functions-da-loja.sh",
  );
  assertEquals(m[1].split(/\s+/), [...FUNCTIONS_DO_APELIDO_COBRANCA]);
  // e cada uma existe no repositório
  for (const n of FUNCTIONS_DO_APELIDO_COBRANCA) {
    await Deno.stat(
      new URL(`../supabase/functions/${n}/index.ts`, import.meta.url),
    );
  }
});

Deno.test("B3: publicar-functions do canário de OUTRO SHA criado depois da prova recusa", async () => {
  const depois = runDeFunctions({
    id: ID_PROVA + 10,
    head_sha: OUTRO_SHA,
    created_at: iso(AGORA - 30 * 60_000),
    updated_at: iso(AGORA - 25 * 60_000),
  });
  const { opcoes } = cenario({ runsRest: [runDeFunctions(), depois] });
  const r = await recusa(opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
  assert(r.detalhe.includes(String(ID_PROVA + 10)), r.detalhe);
});

Deno.test("B3: publicar-functions do canário DESTA versão criado depois da prova também recusa", async () => {
  const depois = runDeFunctions({
    id: ID_PROVA + 11,
    created_at: iso(AGORA - 30 * 60_000),
    updated_at: iso(AGORA - 25 * 60_000),
  });
  const { opcoes } = cenario({ runsRest: [runDeFunctions(), depois] });
  await recusa(opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
});

Deno.test("B3: publicar-functions do canário EM ANDAMENTO depois da prova recusa", async () => {
  for (const status of ["queued", "in_progress", "waiting"]) {
    const depois = runDeFunctions({
      id: ID_PROVA + 12,
      head_sha: OUTRO_SHA,
      status,
      conclusion: null,
      created_at: iso(AGORA - 10 * 60_000),
      updated_at: iso(AGORA - 10 * 60_000),
    });
    const { opcoes } = cenario({ runsRest: [runDeFunctions(), depois] });
    await recusa(opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
  }
});

Deno.test("B3: publicar-functions do canário criado ANTES mas ainda em andamento, ou terminado depois do início da prova, recusa", async () => {
  const emAndamento = runDeFunctions({
    id: ID_FUNCTIONS - 1,
    head_sha: OUTRO_SHA,
    status: "queued",
    conclusion: null,
    created_at: iso(AGORA - 3 * HORA),
    updated_at: iso(AGORA - 3 * HORA),
  });
  const c1 = cenario({ runsRest: [runDeFunctions(), emAndamento] });
  await recusa(c1.opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
  // terminou depois do início da prova: a prova pode ter lido o meio do deploy
  const terminouDepois = runDeFunctions({
    updated_at: iso(AGORA - 30 * 60_000),
  });
  const c2 = cenario({ runsRest: [terminouDepois] });
  await recusa(c2.opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
});

Deno.test("B3: publicar-functions depois da prova com título que não diz a loja conta (falha fechada); de outra loja, não", async () => {
  const semTitulo = {
    databaseId: ID_PROVA + 13,
    displayTitle: "Publicar edge functions (Supabase)",
    headSha: OUTRO_SHA,
    createdAt: iso(AGORA - 20 * 60_000),
    updatedAt: iso(AGORA - 15 * 60_000),
    conclusion: "success",
    status: "completed",
  };
  const c1 = cenario({
    listaDeFunctions: [daLista(runDeFunctions()), semTitulo],
  });
  await recusa(c1.opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
  const datacorrompida = {
    ...semTitulo,
    displayTitle: "publicar functions em ikcous-publicada: x",
    createdAt: "?",
  };
  const c3 = cenario({
    listaDeFunctions: [daLista(runDeFunctions()), datacorrompida],
  });
  await recusa(c3.opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
  const daSavy = {
    ...semTitulo,
    displayTitle: "publicar functions em savy: send-otp-email",
  };
  const c2 = cenario({
    listaDeFunctions: [daLista(runDeFunctions()), daSavy],
  });
  const r = await provarCanario(c2.opcoes);
  assertEquals(r.ok, true, JSON.stringify(r));
});

Deno.test("B3 vale também na versão SEM functions: publicar-functions do canário depois da prova recusa", async () => {
  const depois = runDeFunctions({
    id: ID_PROVA + 14,
    head_sha: OUTRO_SHA,
    created_at: iso(AGORA - 30 * 60_000),
    updated_at: iso(AGORA - 25 * 60_000),
  });
  const { opcoes } = cenario({ runsRest: [depois], functions: [] });
  await recusa(opcoes, "CANARIO_MEXIDO_DEPOIS_DA_PROVA");
});

Deno.test("falha fechada: lista do GitHub que não se lê, ou torta, recusa", async () => {
  const estouro = Object.assign(new Error(`JANELA_ESTOUROU: ${MARCA}`), {
    code: "JANELA_ESTOUROU",
  });
  for (const listar of [
    async () => {
      throw new Error(MARCA);
    },
    async () => {
      throw estouro;
    },
    async () => null,
    async () => ({ runs: [] }),
    async () => [null],
    async () => ["x"],
  ]) {
    const { opcoes } = cenario({ listarRuns: listar });
    await recusa(opcoes, "LISTA_ILEGIVEL");
  }
});

Deno.test("falha fechada: run de prova que não se lê recusa", async () => {
  for (const ler of [
    async () => {
      throw new Error(MARCA);
    },
    async () => null,
    async () => "texto",
  ]) {
    const { opcoes } = cenario({ lerRun: ler });
    await recusa(opcoes, "PROVA_RUN_ILEGIVEL");
  }
});

Deno.test("falha fechada: functionsDaRelease que lança ou não devolve lista recusa", async () => {
  for (const fdr of [
    async () => {
      throw new Error(MARCA);
    },
    async () => null,
    async () => "send-otp-email",
  ]) {
    const { opcoes } = cenario({ functionsDaRelease: fdr });
    await recusa(opcoes, "FUNCTIONS_ILEGIVEIS");
  }
});

Deno.test("a recusa não ecoa título nem erro vindos do GitHub", async () => {
  const { opcoes } = cenario({
    prova: runDeProva({ display_title: `conferir ${MARCA} em savy` }),
  });
  await recusa(opcoes, "PROVA_DE_OUTRA_LOJA");
  const c2 = cenario({ prova: runDeProva({ head_sha: MARCA }) });
  await recusa(c2.opcoes, "PROVA_DE_OUTRO_SHA");
  const c3 = cenario({ prova: runDeProva({ head_branch: MARCA }) });
  await recusa(c3.opcoes, "PROVA_RUN_ALHEIO");
  const c4 = cenario({ prova: runDeProva({ conclusion: MARCA }) });
  await recusa(c4.opcoes, "PROVA_SEM_SUCESSO");
});

Deno.test("sem leitura injetada = erro de programação (lança), nunca prova", async () => {
  for (const falta of [
    "lerRun",
    "listarRuns",
    "evidenciaDaProva",
    "functionsDaRelease",
  ]) {
    const { opcoes } = cenario();
    Reflect.deleteProperty(opcoes, falta);
    let lancou = false;
    try {
      await provarCanario(opcoes);
    } catch {
      lancou = true;
    }
    assert(lancou, `sem ${falta} não lançou`);
  }
});

Deno.test("o canário do job é o do cadastro: canais-de-backend.json e lojas.json", async () => {
  const canais = JSON.parse(
    await Deno.readTextFile(
      new URL("../scripts/frota/canais-de-backend.json", import.meta.url),
    ),
  );
  const lojas = JSON.parse(
    await Deno.readTextFile(
      new URL("../scripts/frota/lojas.json", import.meta.url),
    ),
  );
  const c = canais.canais[CANARIO_DO_JOB.ref];
  assertEquals(c.canario, true);
  assertEquals(c.migrations, CANARIO_DO_JOB.projeto);
  assertEquals(c.functions, CANARIO_DO_JOB.projeto);
  assertEquals(c.projetosNoMesmoBanco, [
    ...CANARIO_DO_JOB.projetosNoMesmoBanco,
  ]);
  assertEquals(lojas.lojas[CANARIO_DO_JOB.projeto].ref, CANARIO_DO_JOB.ref);
  assertEquals(canais.ramoDaRelease, RAMO_DA_PROVA);
  // um canário só
  assertEquals(
    Object.values(canais.canais).filter((x) => x.canario === true).length,
    1,
  );
});
