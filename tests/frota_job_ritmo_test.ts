// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/ritmo-e-orcamento.mjs — o ritmo do transporte
 * e o orçamento da API do GitHub no job da frota (01/12/2026, T6q da
 * SPEC-T6-FROTA-NO-JOB-01-12, com o REDESENHO B4).
 *
 * O QUE ESTES TESTES MEDEM, com relógio falso e respostas de mentira:
 *  - o ritmo é o do transporte (120/min, 7.200/h) e NUNCA nasce com a semente
 *    do diário;
 *  - o orçamento vem do `x-ratelimit-remaining` que o GitHub devolve, não de
 *    um contador próprio: mil chamadas com cota sobrando não fecham nada, e
 *    uma resposta abaixo do piso (150) fecha;
 *  - 403/429 de COTA fecham a janela (ORCAMENTO_DA_API); 403 de permissão e
 *    erro de rede, não;
 *  - os embrulhos devolvem a mesma resposta e o mesmo erro (transparentes);
 *  - `acompanhar` diz QUAL execução bateu na cota, mesmo com várias ao mesmo
 *    tempo.
 *
 * Nenhuma rede, nenhum gh, nenhum sleep real.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  MOTIVO_DO_ORCAMENTO,
  PISO_DA_API,
  RITMO_DO_TRANSPORTE,
  criarOrcamentoDaApi,
  criarRitmoDoTransporte,
  ehErroDeCota,
} from "../scripts/frota/orquestrador/job/ritmo-e-orcamento.mjs";

const T0 = Date.parse("2026-12-01T18:00:00Z");
const RESET_S = Math.floor(T0 / 1000) + 1800;

function relogioFalso() {
  let t = T0;
  const sonos = [];
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      sonos.push(ms);
      t += ms;
    },
    andar: (ms) => {
      t += ms;
    },
    sonos,
  };
}

/** Uma resposta do `apiPeloGh` ({ status, headers: Map, corpo }). */
function resposta(status, cabecalhos = {}, corpo = {}) {
  return {
    status,
    headers: new Map(
      Object.entries(cabecalhos).map(([k, v]) => [k.toLowerCase(), String(v)]),
    ),
    corpo,
  };
}
const comCota = (restante, extra = {}) =>
  resposta(200, {
    "x-ratelimit-limit": 1000,
    "x-ratelimit-remaining": restante,
    "x-ratelimit-reset": RESET_S,
    "x-ratelimit-resource": "core",
    ...extra,
  });

// ------------------------------------------------------------------ ritmo

Deno.test("ritmo do transporte: 120 por minuto e 7.200 por hora", () => {
  assertEquals(RITMO_DO_TRANSPORTE, { porMinuto: 120, porHora: 7200 });
  assert(Object.isFrozen(RITMO_DO_TRANSPORTE));
});

Deno.test("ritmo do transporte: 120 vezes sem esperar; a 121ª espera o minuto", async () => {
  const relogio = relogioFalso();
  const ritmo = criarRitmoDoTransporte({ relogio });
  for (let i = 0; i < 120; i++) await ritmo.vez();
  assertEquals(relogio.sonos, [], "as 120 primeiras cabem no minuto");
  await ritmo.vez();
  assertEquals(relogio.sonos, [60_000], "a 121ª espera a 1ª sair do minuto");
});

Deno.test("ritmo do transporte: nunca nasce com a semente do diário (A1)", () => {
  const relogio = relogioFalso();
  assertThrows(
    () => criarRitmoDoTransporte({ relogio, jaDisparados: [T0 - 1000] }),
    Error,
    "semente",
  );
  assertThrows(() => criarRitmoDoTransporte({}), Error, "relógio");
});

// --------------------------------------------------------------- orçamento

Deno.test("orçamento: começa aberto e o piso padrão é 150", () => {
  assertEquals(PISO_DA_API, 150);
  assertEquals(MOTIVO_DO_ORCAMENTO, "ORCAMENTO_DA_API");
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  assertEquals(o.motivo(), null);
  assertEquals(o.ultimaLeitura(), null);
});

Deno.test("orçamento: não tem contador próprio — mil chamadas com cota sobrando não fecham", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  const api = o.envolverApi(async () => comCota(4000));
  for (let i = 0; i < 1000; i++) await api({ metodo: "GET", caminho: "x" });
  assertEquals(o.motivo(), null, "o contador antigo (800/h) fecharia aqui");
});

Deno.test("orçamento: restante no piso segue; abaixo do piso fecha, com restante e reset", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  let restante = 150;
  const api = o.envolverApi(async () => comCota(restante));
  await api({ metodo: "GET", caminho: "x" });
  assertEquals(o.motivo(), null, "150 = o piso: ainda não é abaixo");
  assertEquals(o.ultimaLeitura().restante, 150);
  restante = 149;
  await api({ metodo: "GET", caminho: "x" });
  const m = o.motivo();
  assertEquals(m.motivo, "ORCAMENTO_DA_API");
  assertEquals(m.restante, 149);
  assertEquals(m.cota, false, "abaixo do piso não é a cota recusando");
  assert(m.detalhe.includes("149"), m.detalhe);
  assert(m.detalhe.includes("150"), m.detalhe);
  assert(m.detalhe.includes(new Date(RESET_S * 1000).toISOString()), m.detalhe);
});

Deno.test("orçamento: fechado fica fechado, mesmo que o reset devolva a cota", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  let restante = 10;
  const api = o.envolverApi(async () => comCota(restante));
  await api({ metodo: "GET", caminho: "x" });
  restante = 5000;
  await api({ metodo: "GET", caminho: "x" });
  assertEquals(o.motivo().restante, 10, "o primeiro motivo vale");
});

Deno.test("orçamento: o piso é configurável e precisa ser inteiro positivo", async () => {
  const o = criarOrcamentoDaApi({ piso: 500, relogio: relogioFalso() });
  await o.envolverApi(async () => comCota(499))({
    metodo: "GET",
    caminho: "x",
  });
  assertEquals(o.motivo().motivo, "ORCAMENTO_DA_API");
  for (const piso of [0, -1, 1.5, "150", null, Number.NaN])
    assertThrows(
      () => criarOrcamentoDaApi({ piso, relogio: relogioFalso() }),
      Error,
      "piso",
    );
});

Deno.test("orçamento: cota de OUTRO recurso (search, graphql) não decide a janela", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  await o.envolverApi(async () =>
    comCota(3, { "x-ratelimit-resource": "search" }),
  )({ metodo: "GET", caminho: "x" });
  assertEquals(o.motivo(), null);
});

Deno.test("orçamento: cabeçalho ausente ou torto não abre nem fecha (vale a última leitura)", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  let r = comCota(900);
  const api = o.envolverApi(async () => r);
  await api({ metodo: "GET", caminho: "x" });
  r = resposta(200, {});
  await api({ metodo: "GET", caminho: "x" });
  r = comCota("muitas");
  await api({ metodo: "GET", caminho: "x" });
  assertEquals(o.motivo(), null);
  assertEquals(o.ultimaLeitura().restante, 900);
});

Deno.test("orçamento: 403 de cota primária (remaining 0) fecha a janela", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  const r403 = resposta(
    403,
    { "x-ratelimit-remaining": 0, "x-ratelimit-reset": RESET_S },
    { message: "API rate limit exceeded for installation ID 1." },
  );
  const api = o.envolverApi(async () => r403);
  const devolvida = await api({ metodo: "POST", caminho: "x" });
  assertStrictEquals(devolvida, r403, "o embrulho devolve a MESMA resposta");
  const m = o.motivo();
  assertEquals(m.motivo, "ORCAMENTO_DA_API");
  assertEquals(m.cota, true);
  assertEquals(m.http, 403);
});

Deno.test("orçamento: 429 e 403 de limite secundário também fecham", async () => {
  for (const r of [
    resposta(429, {}, { message: "Too Many Requests" }),
    resposta(
      403,
      { "x-ratelimit-remaining": 4000 },
      { message: "You have exceeded a secondary rate limit." },
    ),
    resposta(403, { "retry-after": 60 }, { message: "slow down" }),
  ]) {
    const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
    await o.envolverApi(async () => r)({ metodo: "GET", caminho: "x" });
    assertEquals(o.motivo()?.motivo, "ORCAMENTO_DA_API", JSON.stringify(r));
    assertEquals(o.motivo().cota, true);
  }
});

Deno.test("orçamento: 403 de PERMISSÃO não é cota e não fecha nada", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  await o.envolverApi(async () =>
    resposta(
      403,
      { "x-ratelimit-remaining": 3000 },
      { message: "Resource not accessible by integration" },
    ),
  )({ metodo: "GET", caminho: "x" });
  assertEquals(o.motivo(), null);
});

Deno.test("orçamento: o erro da api passa igual; com cota na mensagem, fecha", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  const rede = new Error("gh api GET x: connection reset");
  await assertRejects(
    () =>
      o.envolverApi(async () => {
        throw rede;
      })({ metodo: "GET", caminho: "x" }),
    Error,
    "connection reset",
  );
  assertEquals(o.motivo(), null, "rede não é cota");
  const cota = new Error("gh api GET x: HTTP 403: API rate limit exceeded");
  cota.status = 403;
  const pego = await assertRejects(() =>
    o.envolverApi(async () => {
      throw cota;
    })({ metodo: "GET", caminho: "x" }),
  );
  assertStrictEquals(pego, cota, "o MESMO erro sobe");
  assertEquals(o.motivo().cota, true);
});

Deno.test("orçamento: envolverGh (gh sem cabeçalho) fecha só no erro de cota e repassa tudo", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  const vistos = [];
  const gh = o.envolverGh(async (args, opcoes) => {
    vistos.push([args, opcoes]);
    return "saida-do-gh";
  });
  assertEquals(await gh(["run", "list"], { timeout: 5 }), "saida-do-gh");
  assertEquals(vistos, [[["run", "list"], { timeout: 5 }]]);
  const permissao = o.envolverGh(async () => {
    throw new Error("gh api falhou: HTTP 404: Not Found");
  });
  await assertRejects(() => permissao(["api", "x"]), Error, "404");
  assertEquals(o.motivo(), null);
  const cota = o.envolverGh(async () => {
    throw new Error(
      "gh run falhou: HTTP 403: API rate limit exceeded for installation ID 9",
    );
  });
  await assertRejects(() => cota(["run", "view", "1"]), Error, "rate limit");
  assertEquals(o.motivo().motivo, "ORCAMENTO_DA_API");
  assertEquals(o.motivo().cota, true);
});

Deno.test("orçamento: erro com a mensagem de limite mas sem o código HTTP também fecha (do lado seguro)", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  await assertRejects(() =>
    o.envolverGh(async () => {
      throw new Error("gh run falhou: API rate limit exceeded");
    })(["run", "list"]),
  );
  assertEquals(o.motivo()?.cota, true);
  assertEquals(o.motivo().http, null);
});

Deno.test("orçamento: acompanhar diz QUAL execução bateu na cota, com duas ao mesmo tempo", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  const bom = o.envolverApi(async () => comCota(4000));
  const ruim = o.envolverApi(async () =>
    resposta(403, { "x-ratelimit-remaining": 0 }, { message: "rate limit" }),
  );
  let soltar;
  const portao = new Promise((ok) => {
    soltar = ok;
  });
  const [a, b] = await Promise.all([
    o.acompanhar(async () => {
      await portao;
      await bom({ metodo: "GET", caminho: "a" });
      return "A";
    }),
    o.acompanhar(async () => {
      await ruim({ metodo: "GET", caminho: "b" });
      soltar();
      return "B";
    }),
  ]);
  assertEquals(a, { valor: "A", erro: null, cota: null });
  assertEquals(b.valor, "B");
  assertEquals(b.cota?.motivo, "ORCAMENTO_DA_API");
  assertEquals(o.motivo().cota, true, "a janela fecha para todos");
});

Deno.test("orçamento: acompanhar devolve o erro da execução em vez de lançar", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  const e = new Error("quebrou");
  const r = await o.acompanhar(async () => {
    throw e;
  });
  assertStrictEquals(r.erro, e);
  assertEquals(r.valor, undefined);
  assertEquals(r.cota, null);
});

Deno.test("orçamento: embrulho de algo que não é função lança na montagem", () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  assertThrows(() => o.envolverApi(null), Error, "função");
  assertThrows(() => o.envolverGh("gh"), Error, "função");
});

// ------------------------------------------------------------ rate_limit

/** A resposta do GET rate_limit (doc REST "Rate limit", 2022-11-28). */
const rateLimit = (core) =>
  resposta(200, {}, { resources: { core, search: { remaining: 1 } } });

Deno.test("lerRateLimit: lê resources.core pela api e atualiza a última leitura", async () => {
  const relogio = relogioFalso();
  const o = criarOrcamentoDaApi({ relogio });
  const pedidos = [];
  const api = async (p) => {
    pedidos.push(p);
    return rateLimit({
      limit: 1000,
      remaining: 420,
      reset: RESET_S,
      used: 580,
    });
  };
  relogio.andar(5_000);
  const u = await o.lerRateLimit(api);
  assertEquals(pedidos, [{ metodo: "GET", caminho: "rate_limit" }]);
  assertEquals(u.restante, 420);
  assertEquals(u.limite, 1000);
  assertEquals(u.resetMs, RESET_S * 1000);
  assertEquals(u.em, T0 + 5_000);
  assertEquals(u.fonte, "rate_limit");
  assertEquals(o.ultimaLeitura(), u);
  assertEquals(o.motivo(), null);
});

Deno.test("lerRateLimit: abaixo do piso fecha (ORCAMENTO_DA_API)", async () => {
  const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
  await o.lerRateLimit(async () =>
    rateLimit({ limit: 1000, remaining: 90, reset: RESET_S }),
  );
  assertEquals(o.motivo().motivo, "ORCAMENTO_DA_API");
  assertEquals(o.motivo().restante, 90);
});

Deno.test("lerRateLimit: resposta que não é 200 ou corpo torto LANÇA e não mexe na última leitura", async () => {
  for (const r of [
    resposta(500, {}, { message: "boom" }),
    resposta(200, {}, {}),
    resposta(
      200,
      {},
      { resources: { core: { remaining: "muitas", reset: 1 } } },
    ),
    resposta(200, {}, { resources: { core: { remaining: 5 } } }),
    null,
  ]) {
    const o = criarOrcamentoDaApi({ relogio: relogioFalso() });
    await assertRejects(
      () => o.lerRateLimit(async () => r),
      Error,
      "rate_limit",
    );
    assertEquals(o.ultimaLeitura(), null, JSON.stringify(r));
    assertEquals(o.motivo(), null, "falhar a leitura não fecha sozinho");
  }
});

Deno.test("ehErroDeCota: 403/429 de limite sim; permissão, 404 e rede não", () => {
  const com = (msg, status) => {
    const e = new Error(msg);
    if (status) e.status = status;
    return e;
  };
  assertEquals(
    ehErroDeCota(com("HTTP 403: API rate limit exceeded"), T0),
    true,
  );
  assertEquals(ehErroDeCota(com("too many", 429), T0), true);
  assertEquals(ehErroDeCota(com("gh: API rate limit exceeded"), T0), true);
  assertEquals(
    ehErroDeCota(com("HTTP 403: Resource not accessible"), T0),
    false,
  );
  assertEquals(ehErroDeCota(com("HTTP 404: Not Found"), T0), false);
  assertEquals(ehErroDeCota(com("connection reset"), T0), false);
});
