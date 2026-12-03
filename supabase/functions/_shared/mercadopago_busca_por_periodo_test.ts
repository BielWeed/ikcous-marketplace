// @ts-nocheck
/**
 * `buscarOrdersAprovadasDoPeriodo` (02/12/2026) — a pergunta ao Mercado Pago "quais cobranças aprovadas foram
 * criadas neste período?" (GET /v1/orders por data de criação), feita pela varredura horária.
 *
 * O que este arquivo fixa:
 *   (1) o pedido: rota /v1/orders, begin_date/end_date em ISO com a margem de relógio dos dois lados,
 *       status=processed, type=online, page_size=100, ordem de criação decrescente, `page` de 1 a 3,
 *       só GET, `redirect: "manual"` (o Authorization não acompanha redirecionamento), sem external_reference;
 *   (2) a paginação: para quando a lista está completa, nunca passa da 3ª página (devolve `completa: false`),
 *       página repetida (API que ignora `page`) não duplica nem fica em laço;
 *   (3) o refiltro do NOSSO lado: só status "processed" e type "online" saem (o filtro do servidor nunca foi
 *       medido na API viva);
 *   (4) falha NUNCA vira lista vazia: 4xx, 5xx, 429, redirecionamento, rede, timeout, corpo torto ou sem lista
 *       devolvem `{ ok: false }`; falha numa página depois da 1ª devolve o que já veio com `completa: false`;
 *   (5) faixa maior que 30 dias (o máximo da API) é recusada ANTES de chamar; datas ilegíveis também;
 *   (6) o prazo: sem tempo sobrando para uma chamada inteira, não começa página nova;
 *   (7) o corpo da resposta (e-mail e CPF do pagador) nunca vai ao log.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { buscarOrdersAprovadasDoPeriodo, MARGEM_RELOGIO_BUSCA_MS } from "./mercadopago.ts";

globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const TOKEN = "APP_USR-token-ficticio-da-busca-por-periodo";
const HORA = 3_600_000;
const T0 = Date.UTC(2026, 11, 2, 15, 0, 0);
const DESDE = T0 - 3 * HORA;
const ATE = T0;

/** Captura console.* durante `fn` e devolve tudo que foi logado. */
async function comLogsCapturados<T>(fn: () => Promise<T>): Promise<{ resultado: T; logs: string[] }> {
  const reais = { log: console.log, warn: console.warn, error: console.error };
  const logs: string[] = [];
  const guardar = (...a: unknown[]) => {
    logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x) ?? String(x))).join(" "));
  };
  console.log = guardar;
  console.warn = guardar;
  console.error = guardar;
  try {
    return { resultado: await fn(), logs };
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

function order(n: number, mudar: Record<string, unknown> = {}) {
  return {
    id: `ORD${String(n).padStart(26, "0")}`,
    type: "online",
    status: "processed",
    status_detail: "accredited",
    external_reference: `3f2b8c1e-7a4d-4e6b-9c1a-${String(n).padStart(12, "0")}`,
    total_amount: "50.00",
    total_paid_amount: "50.00",
    created_date: "2026-12-02T14:00:00.000Z",
    last_updated_date: "2026-12-02T14:01:00.000Z",
    payer: { email: "pagadora@exemplo.com", identification: { number: "12345678900" } },
    ...mudar,
  };
}
function lote(de: number, ate: number) {
  return Array.from({ length: ate - de + 1 }, (_, i) => order(de + i));
}

type Passo = { status?: number; corpo?: unknown; crua?: string } | "timeout" | "rede";

/** `fetch` dublê que responde por NÚMERO DE PÁGINA (o `page` da URL) e conta as chamadas. */
function mpPorPagina(paginas: Record<number, Passo>, padrao?: Passo) {
  const chamadas: Array<{ url: URL; metodo: string; autorizacao: string; redirect?: string }> = [];
  const porPagina = new Map<number, Passo>(Object.entries(paginas).map(([chave, passo]) => [Number(chave), passo]));
  const fetchImpl = (url: string | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url));
    const cab = (init?.headers ?? {}) as Record<string, string>;
    chamadas.push({ url: u, metodo: init?.method ?? "GET", autorizacao: cab.Authorization ?? "", redirect: init?.redirect });
    const numero = Number(u.searchParams.get("page") ?? "1");
    const passo = porPagina.get(numero) ?? padrao ?? { status: 200, corpo: { data: [], paging: { total: "0" } } };
    if (passo === "rede") return Promise.reject(new TypeError("falha de rede (dublê)"));
    if (passo === "timeout") {
      return new Promise<Response>((_r, rejeitar) => {
        init?.signal?.addEventListener("abort", () => rejeitar(new DOMException("abortado", "AbortError")));
      });
    }
    const corpo = passo.crua ?? JSON.stringify(passo.corpo ?? {});
    return Promise.resolve(new Response(corpo, { status: passo.status ?? 200 }));
  };
  return { fetchImpl, chamadas };
}

const pagina = (data: unknown[], total: number | string | undefined) => ({
  status: 200,
  corpo: { data, ...(total === undefined ? {} : { paging: { total: String(total), total_pages: "1", offset: "0", limit: "100" } }) },
});

async function buscar(mp: ReturnType<typeof mpPorPagina>, extra: Record<string, unknown> = {}) {
  return await comLogsCapturados(() =>
    buscarOrdersAprovadasDoPeriodo({
      token: TOKEN,
      desdeMs: DESDE,
      ateMs: ATE,
      fetchImpl: mp.fetchImpl,
      tempoLimiteMs: 200,
      ...extra,
    })
  );
}

// ── (1) o pedido ─────────────────────────────────────────────────────────

Deno.test("(1) o pedido: rota, datas com a margem, filtros, página, ordem, só GET, redirect manual", async () => {
  const mp = mpPorPagina({ 1: pagina(lote(1, 2), 2) });
  const { resultado } = await buscar(mp);
  assertEquals(resultado.ok, true);
  assertEquals(mp.chamadas.length, 1);
  const c = mp.chamadas[0];
  assertEquals(`${c.url.origin}${c.url.pathname}`, "https://api.mercadopago.com/v1/orders");
  assertEquals(c.metodo, "GET");
  assertEquals(c.redirect, "manual");
  assertEquals(c.autorizacao, `Bearer ${TOKEN}`);
  const p = c.url.searchParams;
  assertEquals(p.get("begin_date"), new Date(DESDE - MARGEM_RELOGIO_BUSCA_MS).toISOString());
  assertEquals(p.get("end_date"), new Date(ATE + MARGEM_RELOGIO_BUSCA_MS).toISOString());
  assertEquals(p.get("status"), "processed");
  assertEquals(p.get("type"), "online");
  assertEquals(p.get("page_size"), "100");
  assertEquals(p.get("sort_by"), "created_date");
  assertEquals(p.get("sort_order"), "desc");
  assertEquals(p.get("page"), "1");
  assertEquals(p.has("external_reference"), false, "a busca é por período, não por pedido");
  assertEquals([...p.keys()].sort(), [
    "begin_date", "end_date", "page", "page_size", "sort_by", "sort_order", "status", "type",
  ]);
});

Deno.test("(1) as datas vão em ISO com 'Z' (nunca o formato cru do banco)", async () => {
  const mp = mpPorPagina({ 1: pagina([], 0) });
  await buscar(mp);
  for (const nome of ["begin_date", "end_date"]) {
    assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(mp.chamadas[0].url.searchParams.get(nome)));
  }
});

// ── (2) paginação ────────────────────────────────────────────────────────

Deno.test("(2) lista que cabe numa página (paging.total <= recebidas): 1 chamada, completa", async () => {
  const mp = mpPorPagina({ 1: pagina(lote(1, 40), 40) });
  const { resultado } = await buscar(mp);
  assertEquals(mp.chamadas.length, 1);
  assertEquals(resultado.ok && resultado.completa, true);
  assertEquals(resultado.orders.length, 40);
});

Deno.test("(2) página vazia é lista completa, não falha", async () => {
  const mp = mpPorPagina({ 1: pagina([], 0) });
  const { resultado } = await buscar(mp);
  assertEquals(resultado, { ok: true, orders: [], completa: true, paginas: 1, parouPorFaltaDeTempo: false });
});

Deno.test("(2) 250 no total: 3 páginas (100 + 100 + 50), completa na 3ª", async () => {
  const mp = mpPorPagina({ 1: pagina(lote(1, 100), 250), 2: pagina(lote(101, 200), 250), 3: pagina(lote(201, 250), 250) });
  const { resultado } = await buscar(mp);
  assertEquals(mp.chamadas.map((c) => c.url.searchParams.get("page")), ["1", "2", "3"]);
  assertEquals(resultado.ok && resultado.completa, true);
  assertEquals(resultado.orders.length, 250);
});

Deno.test("(2) para na página em que a soma alcança o total (não pede a seguinte)", async () => {
  const mp = mpPorPagina({ 1: pagina(lote(1, 100), 150), 2: pagina(lote(101, 150), 150) });
  const { resultado } = await buscar(mp);
  assertEquals(mp.chamadas.length, 2);
  assertEquals(resultado.ok && resultado.completa, true);
});

Deno.test("(2) NUNCA passa da 3ª página: 350 no total devolve 300 e completa:false", async () => {
  const mp = mpPorPagina(
    { 1: pagina(lote(1, 100), 350), 2: pagina(lote(101, 200), 350), 3: pagina(lote(201, 300), 350) },
    pagina(lote(301, 350), 350),
  );
  const { resultado, logs } = await buscar(mp);
  assertEquals(mp.chamadas.length, 3, "nunca uma 4ª chamada");
  assertEquals(resultado.ok, true);
  assertEquals(resultado.completa, false);
  assertEquals(resultado.orders.length, 300);
  assert(logs.join("\n").includes("incompleta"));
});

Deno.test("(2) paging.total em número vale; sem paging e página cheia a lista fica incompleta", async () => {
  const comNumero = mpPorPagina({ 1: { status: 200, corpo: { data: lote(1, 5), paging: { total: 5 } } } });
  assertEquals((await buscar(comNumero)).resultado.completa, true);
  const semPaging = mpPorPagina({}, pagina(lote(1, 100), undefined));
  // a 2ª página repete a 1ª (ids iguais): a API que ignora `page` não pode virar laço nem duplicar.
  const { resultado } = await buscar(semPaging);
  assertEquals(resultado.ok, true);
  assertEquals(resultado.completa, false);
  assertEquals(resultado.orders.length, 100);
  assert(semPaging.chamadas.length <= 3);
});

Deno.test("(2) sem paging e página curta (menos de 20) é a última: completa", async () => {
  const mp = mpPorPagina({ 1: pagina(lote(1, 19), undefined) });
  const { resultado } = await buscar(mp);
  assertEquals(mp.chamadas.length, 1);
  assertEquals(resultado.completa, true);
});

Deno.test("(2) página repetida (a API ignora `page`): não duplica order e para sem insistir", async () => {
  const mp = mpPorPagina({}, pagina(lote(1, 100), 500));
  const { resultado } = await buscar(mp);
  assertEquals(resultado.ok, true);
  assertEquals(resultado.completa, false);
  assertEquals(resultado.orders.length, 100, "as mesmas 100, uma vez só");
  assertEquals(mp.chamadas.length, 2, "a 2ª página não trouxe nada novo: para ali");
});

// ── (3) o refiltro do nosso lado ─────────────────────────────────────────

Deno.test("(3) só 'processed' E 'online' saem; o resto (que o filtro do servidor pode ter deixado passar) fica de fora", async () => {
  const bruto = [
    order(1),
    order(2, { status: "created" }),
    order(3, { status: "canceled" }),
    order(4, { status: "action_required" }),
    order(5, { type: "qr" }),
    order(6, { type: "point" }),
    order(7, { type: undefined }),
    order(8, { status: "Processed" }),
    null,
    "texto",
    42,
    order(9),
  ];
  const mp = mpPorPagina({ 1: pagina(bruto, bruto.length) });
  const { resultado } = await buscar(mp);
  assertEquals(resultado.ok, true);
  assertEquals(resultado.orders.map((o) => o.id), [order(1).id, order(9).id]);
  assertEquals(resultado.completa, true, "a completude conta o que o servidor mandou, não o que sobrou do refiltro");
});

Deno.test("(3) corpo com a lista em `results` ou na raiz também é reconhecido (os mesmos nomes da busca por pedido)", async () => {
  for (const corpo of [{ results: lote(1, 2), paging: { total: "2" } }, lote(1, 2)]) {
    const mp = mpPorPagina({ 1: { status: 200, corpo } });
    const { resultado } = await buscar(mp);
    assertEquals(resultado.ok && resultado.orders.length, 2);
  }
});

// ── (4) falha nunca vira lista vazia ─────────────────────────────────────

const FALHAS: Array<[string, Passo]> = [
  ["400", { status: 400, corpo: { message: "bad" } }],
  ["401", { status: 401 }],
  ["403", { status: 403 }],
  ["404", { status: 404 }],
  ["429", { status: 429 }],
  ["500", { status: 500 }],
  ["502", { status: 502 }],
  ["503", { status: 503 }],
  ["redirecionamento 302", { status: 302 }],
  ["erro de rede", "rede"],
  ["timeout", "timeout"],
  ["200 com JSON torto", { status: 200, crua: "{torto" }],
  ["200 com corpo vazio", { status: 200, crua: "" }],
  ["200 com objeto sem lista", { status: 200, corpo: { outra: [] } }],
  ["200 com número", { status: 200, crua: "7" }],
  ["200 com null", { status: 200, crua: "null" }],
  ["200 com `data` que não é lista", { status: 200, corpo: { data: "x" } }],
];
for (const [nome, passo] of FALHAS) {
  Deno.test(`(4) ${nome} na 1ª página: { ok: false } — nunca lista vazia`, async () => {
    const mp = mpPorPagina({ 1: passo });
    const { resultado } = await buscar(mp, { tempoLimiteMs: 40 });
    assertEquals(resultado, { ok: false });
    assertEquals(mp.chamadas.length, 1, "falhou: não insiste");
  });
}

Deno.test("(4) a 2ª página falha depois da 1ª boa: devolve o que já veio com completa:false (nunca perde nem inventa)", async () => {
  for (const falha of [{ status: 429 }, { status: 500 }, "rede", { status: 200, crua: "{torto" }] as Passo[]) {
    const mp = mpPorPagina({ 1: pagina(lote(1, 100), 250), 2: falha }, falha);
    const { resultado } = await buscar(mp, { tempoLimiteMs: 40 });
    assertEquals(resultado.ok, true);
    assertEquals(resultado.completa, false);
    assertEquals(resultado.orders.length, 100);
    assertEquals(mp.chamadas.length, 2);
  }
});

// ── (5) a faixa e as datas ───────────────────────────────────────────────

Deno.test("(5) faixa de mais de 30 dias é recusada ANTES de chamar", async () => {
  const mp = mpPorPagina({ 1: pagina([], 0) });
  const { resultado } = await buscar(mp, { desdeMs: T0 - 31 * 24 * HORA });
  assertEquals(resultado, { ok: false });
  assertEquals(mp.chamadas.length, 0);
});

Deno.test("(5) a margem de relógio conta na faixa: 30 dias exatos mais a margem estouram; 29 dias passam", async () => {
  const mp = mpPorPagina({ 1: pagina([], 0) });
  assertEquals((await buscar(mp, { desdeMs: T0 - 30 * 24 * HORA })).resultado, { ok: false });
  assertEquals(mp.chamadas.length, 0);
  assertEquals((await buscar(mp, { desdeMs: T0 - 29 * 24 * HORA })).resultado.ok, true);
  assertEquals(mp.chamadas.length, 1);
});

Deno.test("(5) datas ilegíveis, invertidas ou iguais: { ok: false } sem chamar", async () => {
  for (const extra of [
    { desdeMs: Number.NaN }, { ateMs: Number.NaN }, { desdeMs: undefined }, { ateMs: undefined },
    { desdeMs: "2026-12-02" }, { desdeMs: T0, ateMs: T0 - 1 }, { desdeMs: T0, ateMs: T0 },
  ]) {
    const mp = mpPorPagina({ 1: pagina([], 0) });
    const { resultado } = await buscar(mp, extra);
    assertEquals(resultado, { ok: false }, JSON.stringify(extra));
    assertEquals(mp.chamadas.length, 0);
  }
});

Deno.test("(5) timestamps finitos fora do limite de Date (±8.64e15, inclusive com a margem): { ok: false } sem lançar RangeError", async () => {
  const LIMITE_DATE_MS = 8.64e15;
  for (const extra of [
    { desdeMs: LIMITE_DATE_MS - 60_000, ateMs: LIMITE_DATE_MS },
    { desdeMs: -LIMITE_DATE_MS, ateMs: -LIMITE_DATE_MS + 60_000 },
    { desdeMs: 1e20, ateMs: 1e20 + 60_000 },
    { desdeMs: -1e20, ateMs: -1e20 + 60_000 },
  ]) {
    const mp = mpPorPagina({ 1: pagina([], 0) });
    const { resultado } = await buscar(mp, extra);
    assertEquals(resultado, { ok: false }, JSON.stringify(extra));
    assertEquals(mp.chamadas.length, 0);
  }
});

// ── (6) o prazo ──────────────────────────────────────────────────────────

Deno.test("(6) sem tempo sobrando para uma chamada inteira, nem começa: { ok: false } sem chamar", async () => {
  const mp = mpPorPagina({ 1: pagina(lote(1, 5), 5) });
  const { resultado } = await buscar(mp, { tempoLimiteMs: 6_000, tempoRestante: () => 5_999 });
  assertEquals(resultado, { ok: false });
  assertEquals(mp.chamadas.length, 0);
});

Deno.test("(6) o tempo acaba entre as páginas: para, devolve o que veio com completa:false e diz que foi o prazo", async () => {
  const mp = mpPorPagina({ 1: pagina(lote(1, 100), 250), 2: pagina(lote(101, 200), 250), 3: pagina(lote(201, 250), 250) });
  let consultas = 0;
  const { resultado, logs } = await buscar(mp, { tempoLimiteMs: 100, tempoRestante: () => (++consultas <= 1 ? 10_000 : 50) });
  assertEquals(mp.chamadas.length, 1);
  assertEquals(resultado.ok, true);
  assertEquals(resultado.completa, false);
  assertEquals(resultado.parouPorFaltaDeTempo, true);
  assertEquals(resultado.orders.length, 100);
  assert(logs.join("\n").includes("falta de tempo"));
});

Deno.test("(6) o teto de UMA chamada é curto por padrão (6 s, não os 15 s do resto do arquivo)", async () => {
  const origem = await Deno.readTextFile(new URL("./mercadopago.ts", import.meta.url));
  assert(/TETO_DA_BUSCA_POR_PERIODO_MS\s*=\s*6_000/.test(origem));
});

// ── (7) nunca loga o corpo ───────────────────────────────────────────────

Deno.test("(7) o corpo da resposta (e-mail e CPF do pagador) nunca vai ao log, em nenhum caminho", async () => {
  const caminhos: Array<Record<number, Passo>> = [
    { 1: { status: 500, corpo: { payer: { email: "pagadora@exemplo.com", cpf: "12345678900" } } } },
    { 1: { status: 200, crua: '{"payer":{"email":"pagadora@exemplo.com","cpf":"12345678900"}' } },
    { 1: { status: 200, corpo: { payer: { email: "pagadora@exemplo.com", cpf: "12345678900" } } } },
    { 1: pagina(lote(1, 100), 350), 2: pagina(lote(101, 200), 350), 3: pagina(lote(201, 300), 350) },
    { 1: pagina(lote(1, 100), 250), 2: { status: 429, corpo: { email: "pagadora@exemplo.com" } } },
  ];
  for (const paginas of caminhos) {
    const mp = mpPorPagina(paginas);
    const { logs } = await buscar(mp);
    const todo = logs.join("\n");
    assert(!todo.includes("pagadora@exemplo.com"), todo);
    assert(!todo.includes("12345678900"), todo);
    assert(!todo.includes(TOKEN), "o token também nunca");
  }
});
