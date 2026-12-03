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
 *    o LIMITE do GitHub (429, ou 403 com x-ratelimit-remaining=0, retry-after
 *    ou "rate limit" na mensagem) é passageiro, não abre o disjuntor e espera
 *    o que a resposta pede (cortado no prazo); 403 de permissão segue
 *    API_RECUSOU;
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
  ESPERA_DO_LIMITE_SEM_CABECALHO_MS,
  ESPERA_REABERTURA_DISJUNTOR_MS,
  INTERVALO_MS,
  JANELA_MINIMA_DISJUNTOR_MS,
  PRAZOS_POR_ETAPA_MS,
  REPO_DA_FROTA,
  SONDAS_MEIO_ABERTO_PARA_TRAVAR,
  codigoHttpDoErro,
  criarDisjuntor,
  esperarRun,
  lerRunPeloGh,
  limiteDoGitHub,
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

Deno.test("API: erros >= 500 (ou de rede) SEGUIDOS por >= 60 s + 2 sondas falhas abrem o disjuntor = INCERTO/DISJUNTOR, e ele para de consultar", async () => {
  assertEquals(ERROS_SEGUIDOS_PARA_ABRIR, 3);
  const { r, api } = await esperar([
    run("in_progress"), // T=0s
    erro(502), // T=20s (1ª falha)
    erro(null), // T=40s (2ª falha)
    erro(504), // T=60s (3ª falha, 40s)
    erro(503), // T=80s (4ª falha, 60s -> MEIO_ABERTO)
    erro(502), // T=140s (sonda 1 falha)
    erro(504), // T=200s (sonda 2 falha -> ABERTO)
    run("completed", "success"),
  ]);
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "DISJUNTOR");
  assertEquals(api.chamadas.length, 7, "não consulta depois de abrir");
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

Deno.test("API: 403 de LIMITE (mensagem do gh) é passageiro como o 429: não abre o disjuntor nem vira API_RECUSOU", async () => {
  const limite = () => {
    const e = new Error(
      "HTTP 403: API rate limit exceeded for user ID 1. (https://api.github.com/repos/x/y/actions/runs/1)",
    );
    e.status = 403;
    return e;
  };
  const { r, api } = await esperar([
    limite(),
    limite(),
    limite(),
    limite(),
    run("completed", "success"),
  ]);
  assertEquals(r.estado, "SUCESSO");
  assertEquals(api.chamadas.length, 5);
  const secundario = new Error(
    "HTTP 403: You have exceeded a secondary rate limit.",
  );
  secundario.status = 403;
  const s = await esperar([secundario, run("completed", "success")]);
  assertEquals(s.r.estado, "SUCESSO");
});

Deno.test("API: limite espera o que o GitHub pede (retry-after / reset), nunca menos de 20 s; se passa do prazo = INCERTO/LIMITE na hora", async () => {
  const comCabecalho = (headers) => {
    const e = new Error("HTTP 403: Forbidden");
    e.status = 403;
    e.headers = new Map(Object.entries(headers));
    return e;
  };
  const a = await esperar([
    comCabecalho({ "retry-after": "90" }),
    run("completed", "success"),
  ]);
  assertEquals(a.relogio.sonos, [90_000]);
  const curto = await esperar([
    comCabecalho({ "retry-after": "5" }),
    run("completed", "success"),
  ]);
  assertEquals(
    curto.relogio.sonos,
    [INTERVALO_MS],
    "nunca menos que o intervalo",
  );
  const b = await esperar([
    comCabecalho({
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": String(T0 / 1000 + 300),
    }),
    run("completed", "success"),
  ]);
  assertEquals(b.relogio.sonos, [300_000]);
  const c = await esperar(
    [comCabecalho({ "retry-after": "3600" }), run("completed", "success")],
    { prazoMs: 100_000 },
  );
  assertEquals(c.relogio.sonos, [], "não dorme até o prazo à toa");
  assertEquals(c.r.estado, "INCERTO");
  assertEquals(c.r.motivo, "LIMITE");
  assertEquals(c.r.esperarMs, 3_600_000);
  assertEquals(
    c.api.chamadas.length,
    1,
    "nunca consulta antes do que o limite pede",
  );
  // 403 sem limite (permissão) continua API_RECUSOU
  const d = await esperar([
    comCabecalho({ "x-ratelimit-remaining": "4000" }),
    run("completed", "success"),
  ]);
  assertEquals(d.r.motivo, "API_RECUSOU");
});

Deno.test("limiteDoGitHub: limite primário, secundário e 429 contra 403 de permissão", () => {
  const h = (o) => new Map(Object.entries(o));
  const agora = T0;
  assertEquals(
    limiteDoGitHub({ status: 403, headers: h({ "retry-after": "30" }) }, agora),
    { esperarMs: 30_000 },
  );
  assertEquals(
    limiteDoGitHub(
      {
        status: 429,
        headers: h({
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(T0 / 1000 + 10),
        }),
      },
      agora,
    ),
    { esperarMs: 10_000 },
  );
  assertEquals(limiteDoGitHub({ status: 429, headers: h({}) }, agora), {
    esperarMs: ESPERA_DO_LIMITE_SEM_CABECALHO_MS,
  });
  assertEquals(
    limiteDoGitHub(
      { status: 403, mensagem: "You have exceeded a secondary rate limit" },
      agora,
    ),
    { esperarMs: 60_000 },
  );
  // reset no passado: espera mínima, nunca zero (sono de 0 = laço quente)
  assertEquals(
    limiteDoGitHub(
      {
        status: 403,
        headers: h({
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(T0 / 1000 - 5),
        }),
      },
      agora,
    ),
    { esperarMs: 1_000 },
  );
  for (const x of [
    { status: 403, mensagem: "Resource not accessible by integration" },
    { status: 403, headers: h({ "x-ratelimit-remaining": "12" }) },
    { status: 404, headers: h({ "x-ratelimit-remaining": "0" }) },
    { status: 500, mensagem: "rate limit" },
    { status: null, mensagem: "rate limit" },
  ])
    assertEquals(limiteDoGitHub(x, agora), null, JSON.stringify(x.mensagem));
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

Deno.test("disjuntor compartilhado: falhas de esperas DIFERENTES somam, o sucesso zera (inclusive MEIO_ABERTO), e ABERTO definitivo não fecha", () => {
  const rel = relogioControlado();
  const d = criarDisjuntor({ limite: 3, relogio: rel });
  d.falhou(); // T=0
  rel.avancar(20_000);
  d.falhou(); // T=20s
  d.deuCerto(); // zera contagem e primeiraFalhaEm
  rel.avancar(20_000);
  d.falhou(); // T=40s (nova primeiraFalhaEm)
  rel.avancar(20_000);
  d.falhou(); // T=60s (20s)
  assertEquals(d.aberto(), false);
  rel.avancar(20_000);
  d.falhou(); // T=80s (40s < 60s -> ainda FECHADO)
  assertEquals(d.situacao(), "FECHADO");
  assertEquals(d.aberto(), false);
  rel.avancar(20_000);
  d.falhou(); // T=100s (60s -> MEIO_ABERTO)
  assertEquals(d.situacao(), "MEIO_ABERTO");
  assertEquals(d.aberto(), false);
  rel.avancar(60_000);
  d.falhou(); // T=160s (sonda 1 falha)
  assertEquals(d.situacao(), "MEIO_ABERTO");
  rel.avancar(60_000);
  d.falhou(); // T=220s (sonda 2 falha -> ABERTO definitivo)
  assertEquals(d.situacao(), "ABERTO");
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

Deno.test("lerRunPeloGh: o repositório é FIXO (--repo REPO_DA_FROTA), nunca o padrão do diretório onde o gh roda", async () => {
  const chamadas = [];
  await lerRunPeloGh(async (args) => {
    chamadas.push(args);
    return JSON.stringify(run("completed", "success"));
  })(ID);
  const args = chamadas[0];
  assertEquals(REPO_DA_FROTA, "BielWeed/ikcous-marketplace");
  assertEquals(args.filter((a) => a === "--repo").length, 1);
  assertEquals(args[args.indexOf("--repo") + 1], REPO_DA_FROTA);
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

// ------------- caça de mutantes (2ª rodada, 02/12): Retry-After, reset e prazos

const cabecalhos = (o) => new Map(Object.entries(o));
/** Como o GitHub escreve uma data HTTP (IMF-fixdate): "Sun, 29 Nov 2026 18:01:30 GMT". */
const dataHttp = (ms) => new Date(ms).toUTCString();

Deno.test("limiteDoGitHub: Retry-After que NÃO é número inteiro nunca vira NaN — cai na espera padrão de 60 s (a frota não martela a API)", () => {
  for (const retryAfter of [
    "banana",
    "-5",
    "30s",
    "1e3",
    "3.5",
    "",
    " ",
    "Wed, 99 Foo 2026 25:61:61 GMT",
    // datas LEGÍVEIS para o Date.parse mas fora do formato HTTP, e no futuro:
    // só a regra do formato impede de valer (e de dormir anos)
    "2999-12-31T00:00:00Z",
    "Dec 31 2999",
    "12/31/2999",
  ]) {
    const r = limiteDoGitHub(
      { status: 403, headers: cabecalhos({ "retry-after": retryAfter }) },
      T0,
    );
    assert(r !== null, JSON.stringify(retryAfter));
    assert(
      Number.isFinite(r.esperarMs),
      `NaN com ${JSON.stringify(retryAfter)}`,
    );
    assertEquals(
      r.esperarMs,
      ESPERA_DO_LIMITE_SEM_CABECALHO_MS,
      JSON.stringify(retryAfter),
    );
  }
});

Deno.test("limiteDoGitHub: Retry-After em DATA HTTP válida espera até lá (segundos até a data); data que já passou = espera padrão", () => {
  const h = (retryAfter, extra = {}) =>
    cabecalhos({ "retry-after": retryAfter, ...extra });
  assertEquals(
    limiteDoGitHub({ status: 403, headers: h(dataHttp(T0 + 90_000)) }, T0),
    { esperarMs: 90_000 },
  );
  assertEquals(
    limiteDoGitHub({ status: 429, headers: h(dataHttp(T0 + 5_000)) }, T0),
    { esperarMs: 5_000 },
  );
  // a data manda mais que o reset (o retry-after é o primeiro da doc)
  assertEquals(
    limiteDoGitHub(
      {
        status: 403,
        headers: h(dataHttp(T0 + 90_000), {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(T0 / 1000 + 600),
        }),
      },
      T0,
    ),
    { esperarMs: 90_000 },
  );
  // data no passado ou no próprio instante: não vira "volte já" (laço quente)
  for (const passada of [T0 - 60_000, T0]) {
    assertEquals(
      limiteDoGitHub({ status: 403, headers: h(dataHttp(passada)) }, T0),
      { esperarMs: ESPERA_DO_LIMITE_SEM_CABECALHO_MS },
      dataHttp(passada),
    );
  }
  // data distante: devolve o que ela pede; quem decide o teto é quem chama
  // (disparar: ESPERA_MAXIMA_DO_LIMITE_MS; esperar: o prazo da etapa)
  assertEquals(
    limiteDoGitHub({ status: 403, headers: h(dataHttp(T0 + 7_200_000)) }, T0),
    { esperarMs: 7_200_000 },
  );
});

Deno.test("limiteDoGitHub: x-ratelimit-reset só vale com remaining=0 — 429 com reset no futuro e cota sobrando espera os 60 s padrão", () => {
  const reset = String(T0 / 1000 + 300);
  for (const remaining of ["5", "4000", null]) {
    const headers = cabecalhos({
      ...(remaining === null ? {} : { "x-ratelimit-remaining": remaining }),
      "x-ratelimit-reset": reset,
    });
    assertEquals(
      limiteDoGitHub({ status: 429, headers }, T0),
      { esperarMs: ESPERA_DO_LIMITE_SEM_CABECALHO_MS },
      `remaining=${remaining}`,
    );
  }
  // e com remaining=0 o reset vale (a mesma situação, com a cota esgotada)
  assertEquals(
    limiteDoGitHub(
      {
        status: 429,
        headers: cabecalhos({
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": reset,
        }),
      },
      T0,
    ),
    { esperarMs: 300_000 },
  );
});

Deno.test("esperarRun: Retry-After torto ou em data não faz o laço martelar — dorme 60 s (texto) e até a data (data HTTP), nunca 0 nem NaN", async () => {
  const comRetryAfter = (valor) => {
    const e = new Error("HTTP 403: Forbidden");
    e.status = 403;
    e.headers = new Map([["retry-after", valor]]);
    return e;
  };
  const texto = await esperar([
    comRetryAfter("daqui a pouco"),
    run("completed", "success"),
  ]);
  assertEquals(texto.r.estado, "SUCESSO");
  assertEquals(texto.relogio.sonos, [ESPERA_DO_LIMITE_SEM_CABECALHO_MS]);
  assertEquals(texto.api.chamadas.length, 2, "nenhuma consulta de martelo");
  const data = await esperar([
    comRetryAfter(dataHttp(T0 + 90_000)),
    run("completed", "success"),
  ]);
  assertEquals(data.relogio.sonos, [90_000]);
  assertEquals(data.api.chamadas.length, 2);
});

Deno.test("prazos: conferir 15 min, aplicar 30 min, functions 25 min (os números em si, não só 'cada etapa tem o seu')", async () => {
  assertEquals(PRAZOS_POR_ETAPA_MS.conferir, 15 * 60_000);
  assertEquals(PRAZOS_POR_ETAPA_MS.aplicar, 30 * 60_000);
  assertEquals(PRAZOS_POR_ETAPA_MS.functions, 25 * 60_000);
  assert(Object.isFrozen(PRAZOS_POR_ETAPA_MS));
  // esperarRun sem prazoMs usa o da etapa: o run que não termina dá PRAZO no minuto certo
  for (const [etapa, minutos] of [
    ["conferir", 15],
    ["aplicar", 30],
    ["functions", 25],
  ]) {
    const relogio = relogioFalso();
    const api = apiFalsa([run("in_progress")]);
    const r = await esperarRun({ id: ID, etapa, lerRun: api.lerRun, relogio });
    assertEquals(r.motivo, "PRAZO", etapa);
    assertEquals(relogio.passou(), minutos * 60_000, etapa);
  }
});

// ------------- Escala 300 (A3): disjuntor com janela mínima e MEIO_ABERTO

/** Relógio falso cujo tempo pode ser avançado ou recuado (salto NTP) manualmente. */
function relogioControlado(inicial = T0) {
  let t = inicial;
  const sonos = [];
  return {
    agora: () => t,
    definir: (novo) => {
      t = novo;
    },
    avancar: (ms) => {
      t += ms;
    },
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      sonos.push(ms);
      t += ms;
    },
    sonos,
    passou: () => t - inicial,
  };
}

/** Relógio virtual concorrente: avança até o próximo despertar quando todas dormem. */
function relogioVirtualEsperar(inicial = T0) {
  let t = inicial;
  const dormindo = [];
  let agendado = false;
  const tique = () => {
    agendado = false;
    if (!dormindo.length) return;
    t = Math.max(t, Math.min(...dormindo.map((d) => d.ate)));
    const acordam = dormindo.filter((d) => d.ate <= t);
    for (const d of acordam) dormindo.splice(dormindo.indexOf(d), 1);
    for (const d of acordam) d.ok();
    if (dormindo.length) agendar();
  };
  const agendar = () => {
    if (!agendado) {
      agendado = true;
      setTimeout(tique, 0);
    }
  };
  return {
    agora: () => t,
    dormir: (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      return new Promise((ok) => {
        dormindo.push({ ate: t + ms, ok });
        agendar();
      });
    },
  };
}

Deno.test("A3: constantes do disjuntor exportadas (60 s janela, 60 s reabertura, 2 sondas)", () => {
  assertEquals(JANELA_MINIMA_DISJUNTOR_MS, 60_000);
  assertEquals(ESPERA_REABERTURA_DISJUNTOR_MS, 60_000);
  assertEquals(SONDAS_MEIO_ABERTO_PARA_TRAVAR, 2);
});

Deno.test("A3: rajada de 10 falhas em 6 s ou queda de 40 s no Wi-Fi NÃO abre o disjuntor", async () => {
  const rel = relogioControlado();
  const d = criarDisjuntor({ relogio: rel });
  assertEquals(d.situacao(), "FECHADO");
  for (let i = 0; i < 10; i++) {
    d.falhou();
    rel.avancar(600); // 10 falhas em 6 s
  }
  assertEquals(d.situacao(), "FECHADO");
  assertEquals(d.aberto(), false);

  // 1 loja em voo (como disparo-da-frota.mjs): 3 falhas em 40 s e a API volta = SUCESSO
  const { r } = await esperar([
    run("in_progress"),
    erro(502), // T=20s (primeiraFalhaEm=20s)
    erro(null), // T=40s (20s de falha)
    erro(504), // T=60s (40s de falha < 60s)
    run("completed", "success"), // T=80s: API voltou
  ]);
  assertEquals(r.estado, "SUCESSO");
});

Deno.test("A3: duração mede a partir de primeiraFalhaEm, NUNCA ultimaBoaEm (API ociosa por 5 min + 3 falhas em 4 s segue FECHADO)", () => {
  const rel = relogioControlado();
  const d = criarDisjuntor({ relogio: rel });
  d.deuCerto(); // T=0
  rel.avancar(5 * 60_000); // 5 min sem nenhuma consulta
  d.falhou(); // T=300s (primeiraFalhaEm=300s)
  rel.avancar(2_000);
  d.falhou(); // T=302s (2s desde a 1ª falha)
  rel.avancar(2_000);
  d.falhou(); // T=304s (4s desde a 1ª falha, mas 304s desde ultimaBoaEm!)
  assertEquals(d.situacao(), "FECHADO");
  assertEquals(d.aberto(), false);
  // 60 s após primeiraFalhaEm (T=360s): entra em MEIO_ABERTO
  rel.avancar(56_000);
  d.falhou();
  assertEquals(d.situacao(), "MEIO_ABERTO");
  assertEquals(d.aberto(), false);
});

Deno.test("A3: salto de relógio para trás (NTP) reancora primeiraFalhaEm e cooldown sem travar nem abrir antes da hora", () => {
  const rel = relogioControlado(T0 + 1_000_000);
  const d = criarDisjuntor({ relogio: rel });
  d.falhou(); // T0+1000s
  // NTP recua o relógio 5 minutos
  rel.definir(T0 + 700_000);
  d.falhou(); // reancora primeiraFalhaEm = T0+700s
  rel.avancar(20_000);
  d.falhou(); // T0+720s (20s após o novo âncora)
  assertEquals(d.situacao(), "FECHADO");
  // 60 s após o novo âncora (T0+760s), entra em MEIO_ABERTO (não espera 5 min!)
  rel.avancar(40_000);
  d.falhou();
  assertEquals(d.situacao(), "MEIO_ABERTO");
  // agora NTP recua 1 hora durante MEIO_ABERTO: cooldown nunca passa de 60 s
  rel.definir(T0 + 760_000 - 3_600_000);
  const dec = d.tentarConsultar();
  assertEquals(dec.acao, "ESPERAR");
  assert(
    dec.esperarMs > 0 && dec.esperarMs <= 60_000,
    `cooldown explodiu: ${dec.esperarMs}`,
  );
});

Deno.test("A3: FECHADO -> MEIO_ABERTO (cooldown 60 s + 1 sonda sucesso) -> FECHADO (fecha sozinho quando API volta)", async () => {
  const relogio = relogioControlado();
  const disjuntor = criarDisjuntor({ relogio });
  const api = apiFalsa([
    erro(502), // T=0s (1)
    erro(502), // T=20s (2)
    erro(502), // T=40s (3)
    erro(502), // T=60s (4 -> MEIO_ABERTO, cooldown 60s até T=120s)
    run("completed", "success"), // T=120s (sonda 1 -> SUCESSO -> FECHADO!)
  ]);
  const r = await esperarRun({
    id: ID,
    etapa: "aplicar",
    lerRun: api.lerRun,
    relogio,
    disjuntor,
  });
  assertEquals(r.estado, "SUCESSO");
  assertEquals(disjuntor.situacao(), "FECHADO");
  assertEquals(disjuntor.aberto(), false);
  assertEquals(relogio.sonos, [20_000, 20_000, 20_000, 60_000]);
  assertEquals(api.chamadas.length, 5);
});

Deno.test("A3: FECHADO -> MEIO_ABERTO -> ABERTO definitivo após 2 sondas falhas (~3 min contínuos); aberto não fecha com deuCerto", async () => {
  const relogio = relogioControlado();
  const disjuntor = criarDisjuntor({ relogio });
  const api = apiFalsa([
    run("in_progress"), // T=0s (boa)
    erro(502), // T=20s (1ª falha)
    erro(null), // T=40s (2ª)
    erro(504), // T=60s (3ª, 40s)
    erro(503), // T=80s (4ª, 60s -> MEIO_ABERTO, cooldown 60s até T=140s)
    erro(502), // T=140s (sonda 1 falha -> cooldown 60s até T=200s)
    erro(502), // T=200s (sonda 2 falha -> ABERTO definitivo!)
    run("completed", "success"), // nunca alcançada
  ]);
  const r = await esperarRun({
    id: ID,
    etapa: "aplicar",
    lerRun: api.lerRun,
    relogio,
    disjuntor,
  });
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "DISJUNTOR");
  assertEquals(disjuntor.situacao(), "ABERTO");
  assertEquals(disjuntor.aberto(), true);
  assertEquals(api.chamadas.length, 7, "não consulta depois de travar ABERTO");
  assertEquals(r.run.status, "in_progress", "mantém o último estado visto");
  assertEquals(relogio.sonos, [20_000, 20_000, 20_000, 20_000, 60_000, 60_000]);
  disjuntor.deuCerto();
  assertEquals(disjuntor.aberto(), true, "ABERTO definitivo não fecha sozinho");
  assertEquals(disjuntor.situacao(), "ABERTO");
});

Deno.test("A3: 5 esperas concorrentes em MEIO_ABERTO — rajada atrasada de FECHADO não queima sondas e só 1 sonda sai por vez", async () => {
  const relogio = relogioVirtualEsperar();
  const disjuntor = criarDisjuntor({ relogio });
  let emVooEmMeioAberto = 0;
  let maxEmVooEmMeioAberto = 0;
  const chamadasEm120s = [];
  const chamadasEm180s = [];
  const lerRun = async (id) => {
    const t = relogio.agora();
    const estavaMeioAberto = disjuntor.situacao() === "MEIO_ABERTO";
    if (estavaMeioAberto) {
      emVooEmMeioAberto += 1;
      maxEmVooEmMeioAberto = Math.max(maxEmVooEmMeioAberto, emVooEmMeioAberto);
    }
    try {
      // cede microtasks para provar que outras esperas em voo não entram juntas na sonda
      await Promise.resolve();
      await Promise.resolve();
      if (t < T0 + 120_000) throw erro(502);
      if (t === T0 + 120_000) {
        chamadasEm120s.push(id);
        throw erro(503); // sonda 1 falha -> volta ao cooldown de 60 s (até T=180s)
      }
      if (t === T0 + 180_000) chamadasEm180s.push(id);
      return run("completed", "success", { databaseId: id });
    } finally {
      if (estavaMeioAberto) emVooEmMeioAberto -= 1;
    }
  };
  const ids = [101, 102, 103, 104, 105];
  const resultados = await Promise.all(
    ids.map((id) =>
      esperarRun({ id, etapa: "aplicar", lerRun, relogio, disjuntor }),
    ),
  );
  for (const r of resultados) assertEquals(r.estado, "SUCESSO");
  assertEquals(
    maxEmVooEmMeioAberto,
    1,
    "em MEIO_ABERTO apenas 1 sonda pode consultar por vez",
  );
  assertEquals(chamadasEm120s.length, 1, "em T=120s sai apenas 1 sonda");
  assertEquals(chamadasEm180s.length, 1, "em T=180s sai apenas 1 sonda");
  assertEquals(disjuntor.situacao(), "FECHADO");
});

Deno.test("A3: finally libera sondaEmVoo quando a sonda sai por 404 (API_RECUSOU) ou 429 (LIMITE) — sem deadlock", async () => {
  for (const falhaDaSonda of [erro(404), erro(429)]) {
    const rel = relogioControlado();
    const d = criarDisjuntor({ relogio: rel });
    // leva para MEIO_ABERTO em T+60s e avança até T+120s (sonda liberada)
    d.falhou();
    rel.avancar(20_000);
    d.falhou();
    rel.avancar(40_000);
    d.falhou();
    assertEquals(d.situacao(), "MEIO_ABERTO");
    rel.avancar(60_000);

    // 1ª espera faz a sonda e sai com 404 (ou 429 com prazo curto)
    const r1 = await esperarRun({
      id: ID,
      etapa: "conferir",
      prazoMs: 30_000,
      lerRun: async () => {
        throw falhaDaSonda;
      },
      relogio: rel,
      disjuntor: d,
    });
    assertEquals(r1.estado, "INCERTO");

    // 2ª espera precisa conseguir sondar (sondaEmVoo foi liberado no finally!)
    const r2 = await esperarRun({
      id: ID + 1,
      etapa: "conferir",
      lerRun: async (id) => run("completed", "success", { databaseId: id }),
      relogio: rel,
      disjuntor: d,
    });
    assertEquals(r2.estado, "SUCESSO", `deadlock após ${falhaDaSonda.status}`);
    assertEquals(d.situacao(), "FECHADO");
  }
});

Deno.test("A3: prazo esgota durante o cooldown de MEIO_ABERTO — devolve INCERTO/PRAZO sem dormir(0) nem consultar no cooldown", async () => {
  const relogio = relogioControlado();
  const disjuntor = criarDisjuntor({ relogio });
  const api = apiFalsa([erro(502)]);
  const r = await esperarRun({
    id: ID,
    etapa: "conferir",
    prazoMs: 90_000, // 20 + 20 + 20 (=60s -> MEIO_ABERTO) + 30s até o prazo
    lerRun: api.lerRun,
    relogio,
    disjuntor,
  });
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "PRAZO");
  assertEquals(relogio.sonos, [20_000, 20_000, 20_000, 30_000]);
  assertEquals(api.chamadas.length, 4, "nenhuma consulta durante o cooldown");
});

Deno.test("A3: fallback para dublê mínimo de disjuntor sem tentarConsultar/situacao ({ aberto, falhou, deuCerto })", async () => {
  let falhas = 0;
  let abriu = false;
  const dubleMinimo = {
    aberto: () => abriu,
    falhou: () => {
      falhas += 1;
      if (falhas >= 2) abriu = true;
    },
    deuCerto: () => {
      falhas = 0;
    },
  };
  const ok = await esperar([erro(502), run("completed", "success")], {
    disjuntor: dubleMinimo,
  });
  assertEquals(ok.r.estado, "SUCESSO");
  const travou = await esperar(
    [erro(502), erro(503), run("completed", "success")],
    {
      disjuntor: dubleMinimo,
    },
  );
  assertEquals(travou.r.estado, "INCERTO");
  assertEquals(travou.r.motivo, "DISJUNTOR");
  assertEquals(travou.api.chamadas.length, 2);
});
