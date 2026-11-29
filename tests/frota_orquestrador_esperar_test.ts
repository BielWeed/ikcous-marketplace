// @ts-nocheck
/**
 * scripts/frota/orquestrador/esperar.mjs — esperar UM run do GitHub Actions
 * terminar, sem nunca chutar o resultado (29/11/2026, tarefa 8 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - consulta a cada 20 s; o run que termina em sucesso é SUCESSO, qualquer
 *    outra conclusão é FALHOU (com a conclusão), conclusão vazia/desconhecida
 *    num run terminado é INCERTO;
 *  - prazo por etapa (conferir, aplicar, functions): esgotou sem terminar =
 *    INCERTO/PRAZO (o run pode ainda terminar: nunca FALHOU, nunca repetir);
 *    a última consulta acontece NO prazo, e o run que termina ali conta;
 *  - API: 5xx e erro de rede são passageiros (tenta de novo); 3 seguidos
 *    abrem o DISJUNTOR (INCERTO/DISJUNTOR) e um sucesso no meio zera a
 *    conta; 4xx (401, 403, 404) = INCERTO/API_RECUSOU na hora, sem insistir;
 *    429 é passageiro e não abre o disjuntor;
 *  - disjuntor compartilhado entre várias esperas: aberto, nenhuma espera
 *    nova consulta a API;
 *  - a API devolve OUTRO run = INCERTO/OUTRO_RUN;
 *  - uso errado (id que não é inteiro positivo, etapa desconhecida) recusa
 *    antes de consultar;
 *  - lerRunPeloGh só roda `gh run view <id> --json …` e tira o código HTTP do
 *    erro do gh.
 *
 * Relógio e gh são dublês: nenhuma rede, nenhum sleep de verdade.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ERROS_SEGUIDOS_PARA_ABRIR,
  INTERVALO_MS,
  PRAZOS_POR_ETAPA_MS,
  codigoHttpDoErro,
  criarDisjuntor,
  esperarRun,
  lerRunPeloGh,
} from "../scripts/frota/orquestrador/esperar.mjs";

const ID = 46293016478;
const T0 = Date.parse("2026-11-29T18:00:00Z");

function relogioFalso() {
  let t = T0;
  const sonos = [];
  return {
    agora: () => t,
    dormir: async (ms) => {
      // sono de 0 ms com o relógio parado seria um laço sem fim: falha alto
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      sonos.push(ms);
      t += ms;
    },
    sonos,
    passou: () => t - T0,
  };
}

/** Uma resposta da API: run (objeto) ou erro (status HTTP; null = rede). */
const run = (status, conclusion = "", extra = {}) => ({
  databaseId: ID,
  status,
  conclusion,
  ...extra,
});
const erro = (status) => {
  const e = new Error(status ? `HTTP ${status}` : "rede caiu");
  e.status = status;
  return e;
};

/** lerRun falso: devolve os itens na ordem; o último se repete. */
function apiFalsa(itens) {
  const fila = [...itens];
  const chamadas = [];
  const lerRun = async (id) => {
    chamadas.push(id);
    const item = fila.length > 1 ? fila.shift() : fila[0];
    if (item instanceof Error) throw item;
    return structuredClone(item);
  };
  return { lerRun, chamadas };
}

async function esperar(itens, opcoes = {}) {
  const relogio = relogioFalso();
  const api = apiFalsa(itens);
  const r = await esperarRun({
    id: ID,
    etapa: "aplicar",
    lerRun: api.lerRun,
    relogio,
    ...opcoes,
  });
  return { r, relogio, api };
}

// ------------------------------------------------------------ o caminho

Deno.test("esperarRun: consulta a cada 20 s até terminar; sucesso = SUCESSO com o run", async () => {
  const { r, relogio, api } = await esperar([
    run("queued"),
    run("in_progress"),
    run("in_progress"),
    run("completed", "success"),
  ]);
  assertEquals(r.estado, "SUCESSO");
  assertEquals(r.run.conclusion, "success");
  assertEquals(r.consultas, 4);
  assertEquals(api.chamadas, [ID, ID, ID, ID]);
  assertEquals(relogio.sonos, [INTERVALO_MS, INTERVALO_MS, INTERVALO_MS]);
  assertEquals(INTERVALO_MS, 20_000);
  assertEquals(r.esperouMs, 60_000);
});

Deno.test("esperarRun: run terminado sem sucesso = FALHOU com a conclusão (cada uma)", async () => {
  for (const c of [
    "failure",
    "cancelled",
    "timed_out",
    "startup_failure",
    "action_required",
    "neutral",
    "skipped",
    "stale",
  ]) {
    const { r } = await esperar([run("completed", c)]);
    assertEquals(r.estado, "FALHOU", c);
    assertEquals(r.conclusao, c);
  }
});

Deno.test("esperarRun: run terminado com conclusão vazia ou desconhecida = INCERTO, nunca FALHOU nem SUCESSO", async () => {
  for (const c of ["", null, undefined, "SUCCESS", "talvez"]) {
    const { r } = await esperar([run("completed", c)]);
    assertEquals(r.estado, "INCERTO", String(c));
    assertEquals(r.motivo, "CONCLUSAO_DESCONHECIDA");
  }
});

// ---------------------------------------------------------------- prazos

Deno.test("prazos: cada etapa tem o seu, e o run que não termina no prazo é INCERTO/PRAZO (nunca FALHOU)", async () => {
  assertEquals(Object.keys(PRAZOS_POR_ETAPA_MS).sort(), [
    "aplicar",
    "conferir",
    "functions",
  ]);
  for (const [etapa, prazo] of Object.entries(PRAZOS_POR_ETAPA_MS)) {
    const relogio = relogioFalso();
    const api = apiFalsa([run("in_progress")]);
    const r = await esperarRun({ id: ID, etapa, lerRun: api.lerRun, relogio });
    assertEquals(r.estado, "INCERTO", etapa);
    assertEquals(r.motivo, "PRAZO");
    assertEquals(
      relogio.passou(),
      prazo,
      `${etapa}: espera exatamente o prazo`,
    );
    assertEquals(r.run.status, "in_progress", "devolve o último estado visto");
  }
});

Deno.test("prazos: a última consulta é NO prazo, e o run que termina nela conta; o sono final é encurtado até o prazo", async () => {
  const prazoMs = 50_000; // 20 + 20 + 10
  const relogio = relogioFalso();
  const api = apiFalsa([
    run("in_progress"),
    run("in_progress"),
    run("in_progress"),
    run("completed", "success"),
  ]);
  const r = await esperarRun({
    id: ID,
    etapa: "conferir",
    prazoMs,
    lerRun: api.lerRun,
    relogio,
  });
  assertEquals(relogio.sonos, [20_000, 20_000, 10_000]);
  assertEquals(r.estado, "SUCESSO");
  assertEquals(r.consultas, 4);
});

// ------------------------------------------------------- API e disjuntor

Deno.test("API: 5xx e erro de rede são passageiros; um sucesso no meio zera a conta do disjuntor", async () => {
  const { r } = await esperar([
    erro(502),
    erro(null),
    run("in_progress"),
    erro(503),
    erro(500),
    run("completed", "success"),
  ]);
  assertEquals(r.estado, "SUCESSO");
  assertEquals(r.consultas, 6);
});

Deno.test("API: 3 erros >= 500 (ou de rede) SEGUIDOS abrem o disjuntor = INCERTO/DISJUNTOR, e ele para de consultar", async () => {
  assertEquals(ERROS_SEGUIDOS_PARA_ABRIR, 3);
  const { r, api } = await esperar([
    run("in_progress"),
    erro(502),
    erro(null),
    erro(504),
    run("completed", "success"),
  ]);
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "DISJUNTOR");
  assertEquals(api.chamadas.length, 4, "não consulta depois de abrir");
  assertEquals(r.run.status, "in_progress", "o último estado VISTO");
});

Deno.test("API: 4xx (401, 403, 404, 422) = INCERTO/API_RECUSOU na hora, sem tentar de novo", async () => {
  for (const s of [401, 403, 404, 422]) {
    const { r, api } = await esperar([erro(s), run("completed", "success")]);
    assertEquals(r.estado, "INCERTO", String(s));
    assertEquals(r.motivo, "API_RECUSOU");
    assertEquals(r.http, s);
    assertEquals(api.chamadas.length, 1);
  }
});

Deno.test("API: 429 (limite) é passageiro e não abre o disjuntor", async () => {
  const { r } = await esperar([
    erro(429),
    erro(429),
    erro(429),
    erro(429),
    run("completed", "success"),
  ]);
  assertEquals(r.estado, "SUCESSO");
});

Deno.test("disjuntor compartilhado: aberto por uma espera, a próxima nem consulta a API", async () => {
  const disjuntor = criarDisjuntor();
  const primeira = await esperar([erro(500)], { disjuntor });
  assertEquals(primeira.r.motivo, "DISJUNTOR");
  assert(disjuntor.aberto());
  const segunda = await esperar([run("completed", "success")], { disjuntor });
  assertEquals(segunda.r.estado, "INCERTO");
  assertEquals(segunda.r.motivo, "DISJUNTOR");
  assertEquals(segunda.api.chamadas.length, 0);
});

Deno.test("disjuntor compartilhado: falhas de esperas DIFERENTES somam, e o sucesso de qualquer uma zera", () => {
  const d = criarDisjuntor({ limite: 3 });
  d.falhou();
  d.falhou();
  d.deuCerto();
  d.falhou();
  d.falhou();
  assertEquals(d.aberto(), false);
  d.falhou();
  assertEquals(d.aberto(), true);
  d.deuCerto();
  assertEquals(d.aberto(), true, "aberto fica aberto: quem fecha é um humano");
});

Deno.test("API: devolver OUTRO run (id diferente) é INCERTO/OUTRO_RUN", async () => {
  const { r } = await esperar([
    run("completed", "success", { databaseId: ID + 1 }),
  ]);
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "OUTRO_RUN");
});

Deno.test("esperarRun: id que não é inteiro positivo ou etapa desconhecida recusam ANTES de consultar", async () => {
  for (const [id, etapa] of [
    [0, "aplicar"],
    [-1, "aplicar"],
    [1.5, "aplicar"],
    ["46293016478", "aplicar"],
    [Number.NaN, "aplicar"],
    [ID, "promover"],
    [ID, undefined],
  ]) {
    const api = apiFalsa([run("completed", "success")]);
    await assertRejects(
      () =>
        esperarRun({ id, etapa, lerRun: api.lerRun, relogio: relogioFalso() }),
      Error,
      undefined,
      `${id} ${etapa}`,
    );
    assertEquals(api.chamadas.length, 0);
  }
});

// ------------------------------------------------------------- o gh real

Deno.test("codigoHttpDoErro: tira o código das mensagens do gh; sem código = null (rede)", () => {
  assertEquals(
    codigoHttpDoErro(
      new Error(
        "failed to get run: HTTP 404: Not Found (https://api.github.com/repos/x/y/actions/runs/1)",
      ),
    ),
    404,
  );
  assertEquals(codigoHttpDoErro(new Error("gh: Bad Gateway (HTTP 502)")), 502);
  assertEquals(
    codigoHttpDoErro(new Error("connect ECONNRESET 140.82.112.6:443")),
    null,
  );
  assertEquals(codigoHttpDoErro({ status: 503 }), 503);
});

Deno.test("lerRunPeloGh: só `gh run view <id> --json …`, devolve o JSON; erro do gh vira erro com status", async () => {
  const chamadas = [];
  const ler = lerRunPeloGh(async (args) => {
    chamadas.push(args);
    return JSON.stringify(run("completed", "success"));
  });
  const r = await ler(ID);
  assertEquals(r.databaseId, ID);
  assertEquals(chamadas.length, 1);
  assertEquals(chamadas[0].slice(0, 3), ["run", "view", String(ID)]);
  assert(chamadas[0].includes("--json"));
  assert(!chamadas[0].some((a) => /rerun|cancel|workflow|--log/.test(a)));

  const falha = lerRunPeloGh(async () => {
    throw new Error("failed to get run: HTTP 502: Bad Gateway");
  });
  let e = null;
  try {
    await falha(ID);
  } catch (x) {
    e = x;
  }
  assert(e);
  assertEquals(e.status, 502);
  assertStringIncludes(e.message, "502");
});
