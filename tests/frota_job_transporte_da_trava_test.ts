// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves indexadas são constantes deste arquivo (colunas da consulta, mapa de lojas de mentira). */
/**
 * scripts/frota/orquestrador/job/transporte-da-trava.mjs — o TRANSPORTE REAL do
 * leitor de trava (01/12/2026, lote "ligar o leitor de trava ao job da frota"):
 * o `consultar` que o leitor (leitor-de-trava.mjs) recebe injetado, falando com
 * `POST /v1/projects/{ref}/database/query/read-only` da Management API, e a
 * ligação dele no `montarDependenciasReais` do job.
 *
 * O QUE ESTES TESTES MEDEM (errar aqui = "livre" falso = migration repetida em
 * banco de cliente, ou o token da org vazando):
 *  - a chamada é UMA só: POST, na URL do ref do CADASTRO, endpoint só-leitura,
 *    corpo `{ query }` com o SQL FIXO do leitor (nada mais passa), sem redirect;
 *  - o ref ecoado é o da URL REAL que respondeu (o da resposta, quando vem), nunca
 *    o ref pedido: uma troca de alvo vira "loja diferente" = `{ lida: false }`;
 *  - o token só existe no cabeçalho Authorization: nem na URL, nem no corpo, nem
 *    em erro, retorno ou diagnóstico, mesmo quando a resposta/erro do servidor o
 *    repete;
 *  - prazo próprio (não depende de o leitor abortar), sinal de fora respeitado;
 *  - resposta torta (status, JSON, forma, tamanho) = erro = `{ lida: false }`;
 *  - orçamento de chamadas por minuto, também com chamadas ao mesmo tempo;
 *  - ligado só com token válido; o ambiente dos filhos segue sem o token.
 *
 * `fetch` é um DUBLÊ: nenhuma rede, nenhum token real. O que NÃO se mede aqui
 * (a Management API de verdade, o papel `supabase_read_only_user` enxergando o
 * pg_locks) está dito no relatório do lote.
 */
import {
  assert,
  assertEquals,
  assertNotEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { montarDependenciasReais } from "../scripts/frota/frota-no-job.mjs";
import { SQL_DA_TRAVA } from "../scripts/frota/orquestrador/job/leitor-de-trava.mjs";
import {
  criarConsultarDaManagementApi,
  criarDiagnosticoDaTrava,
  ligarLeitorDeTrava,
} from "../scripts/frota/orquestrador/job/transporte-da-trava.mjs";

const REF_A = "abcdefghijklmnopqrst";
const REF_B = "tsrqponmlkjihgfedcba";
const CADASTRO = { "loja-a": REF_A, "loja-b": REF_B };
const resolverRef = (projeto) =>
  Object.hasOwn(CADASTRO, projeto) ? CADASTRO[projeto] : undefined;

const TOKEN = "sbp_0123456789abcdef0123456789abcdef01234567";
const URL_A = `https://api.supabase.com/v1/projects/${REF_A}/database/query/read-only`;
const URL_B = `https://api.supabase.com/v1/projects/${REF_B}/database/query/read-only`;

const LIVRE = Object.freeze({
  advisory: 0,
  enxerga: 1,
  ledger: 0,
  ledger_existe: 1,
  replica: 0,
});

const pedido = (o = {}) => ({
  ref: REF_A,
  projeto: "loja-a",
  query: SQL_DA_TRAVA,
  timeoutMs: 250,
  signal: new AbortController().signal,
  ...o,
});
const pedidoDoLeitor = (o = {}) => ({
  ref: REF_A,
  projeto: "loja-a",
  disparo: `${REF_A}#1`,
  ...o,
});

/** Uma resposta de fetch de mentira (só o que o transporte lê). */
const resposta = (corpo, { status = 201, url = "" } = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  url,
  text: async () => (typeof corpo === "string" ? corpo : JSON.stringify(corpo)),
});

function fetchFalso(responder) {
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    chamadas.push({ url, init });
    return responder({ url, init, n: chamadas.length });
  };
  return { fetchImpl, chamadas };
}
const fetchLivre = () => fetchFalso(() => resposta([LIVRE]));

const dormirUm = (ms) => new Promise((r) => setTimeout(r, ms));
/** Rejeição ou undefined; um fetch pendurado vira "PENDURADO" (o teste não trava). */
async function desfecho(promessa, esperaMs = 1500) {
  return Promise.race([
    promessa.then(
      (valor) => ({ valor }),
      (erro) => ({ erro }),
    ),
    dormirUm(esperaMs).then(() => ({ erro: new Error("PENDURADO") })),
  ]);
}

function relogio(inicio = 1_800_000_000_000) {
  const r = { t: inicio, agora: () => r.t };
  return r;
}

const tudoQueOFetchRecebeu = (chamadas) =>
  JSON.stringify(
    chamadas.map(({ url, init }) => ({
      url,
      metodo: init?.method,
      corpo: init?.body,
      redirect: init?.redirect,
      // tudo, MENOS o valor do cabeçalho Authorization
      headers: Object.fromEntries(
        Object.entries(init?.headers ?? {}).filter(
          ([k]) => k.toLowerCase() !== "authorization",
        ),
      ),
    })),
  );

// ── a chamada ──────────────────────────────────────────────────────────────

Deno.test("a chamada: UM POST na URL só-leitura do ref do cadastro, corpo { query } fixo, sem redirect, token só no Authorization", async () => {
  const f = fetchLivre();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  const r = await consultar(pedido());
  assertEquals(f.chamadas.length, 1, "uma chamada por consulta, sem retry");
  const { url, init } = f.chamadas[0];
  assertEquals(url, URL_A);
  assertEquals(init.method, "POST");
  assertEquals(init.redirect, "error");
  assertEquals(JSON.parse(init.body), { query: SQL_DA_TRAVA });
  assertEquals(init.headers.Authorization, `Bearer ${TOKEN}`);
  assert(init.signal instanceof AbortSignal);
  assertEquals(r, { ref: REF_A, projeto: "loja-a", linhas: [LIVRE] });
});

Deno.test("o token aparece SÓ no cabeçalho Authorization: nem na URL, nem no corpo, nem em outro cabeçalho", async () => {
  const f = fetchLivre();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  await consultar(pedido());
  await consultar(pedido({ ref: REF_B, projeto: "loja-b" }));
  assert(!tudoQueOFetchRecebeu(f.chamadas).includes(TOKEN));
  assert(!tudoQueOFetchRecebeu(f.chamadas).includes("sbp_"));
  assertEquals(
    f.chamadas.map((c) => c.url),
    [URL_A, URL_B],
  );
});

Deno.test("o endpoint é o SÓ-LEITURA e nunca o de escrita (`/database/query` sem `/read-only`)", async () => {
  const f = fetchLivre();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  await consultar(pedido());
  const caminho = new URL(f.chamadas[0].url).pathname;
  assert(caminho.endsWith("/database/query/read-only"));
  assertNotEquals(caminho.split("/").at(-1), "query");
});

Deno.test("só o SQL FIXO do leitor passa: escrita, SELECT diferente, vazio e dois statements são recusados SEM chamar a rede", async () => {
  const f = fetchLivre();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  for (const query of [
    "DELETE FROM supabase_migrations.schema_migrations",
    "INSERT INTO supabase_migrations.schema_migrations VALUES (1)",
    "SELECT 1",
    `${SQL_DA_TRAVA}; DROP TABLE x`,
    `${SQL_DA_TRAVA} `,
    "",
    undefined,
    null,
    42,
  ]) {
    const d = await desfecho(consultar(pedido({ query })));
    assert(d.erro !== undefined, `recusa: ${String(query).slice(0, 30)}`);
    assertNotEquals(d.erro.message, "PENDURADO");
  }
  assertEquals(f.chamadas.length, 0);
});

Deno.test("ref que não é o do CADASTRO para o projeto, projeto desconhecido e entrada torta: recusados SEM chamar a rede", async () => {
  const f = fetchLivre();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  for (const p of [
    pedido({ ref: REF_B }), // projeto loja-a com o ref da loja-b
    pedido({ projeto: "loja-b" }), // o inverso
    pedido({ projeto: "loja-zzz" }),
    pedido({ ref: "../../etc" }),
    pedido({ ref: `${REF_A}/../x` }),
    pedido({ ref: REF_A.toUpperCase() }),
    pedido({ ref: undefined }),
    pedido({ projeto: undefined }),
    null,
    undefined,
    "texto",
  ]) {
    const d = await desfecho(consultar(p));
    assert(d.erro !== undefined);
    assertNotEquals(d.erro.message, "PENDURADO");
  }
  assertEquals(f.chamadas.length, 0);
});

// ── o eco do ref real da URL ───────────────────────────────────────────────

Deno.test("o ref ecoado é o da URL REAL da resposta: resposta de OUTRO ref ecoa o outro (o leitor recusa)", async () => {
  const f = fetchFalso(() => resposta([LIVRE], { url: URL_B }));
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  const r = await consultar(pedido()); // pediu a loja-a
  assertEquals(r.ref, REF_B, "o eco vem de onde a resposta de fato veio");
  assertEquals(r.projeto, "loja-a");
});

Deno.test("URL real fora do esperado (outro host, outro caminho, outro esquema): o eco NÃO é o ref pedido", async () => {
  for (const url of [
    `https://evil.example/v1/projects/${REF_A}/database/query/read-only`,
    `https://api.supabase.com/v1/projects/${REF_A}/database/query`,
    `http://api.supabase.com/v1/projects/${REF_A}/database/query/read-only`,
    `https://api.supabase.com.evil.example/v1/projects/${REF_A}/database/query/read-only`,
    `https://api.supabase.com/v1/projects/${REF_A}/database/query/read-only/extra`,
    `https://api.supabase.com/v1/projects/${REF_A}/database/query/read-only?x=1`,
    "isto não é uma URL",
  ]) {
    const f = fetchFalso(() => resposta([LIVRE], { url }));
    const consultar = criarConsultarDaManagementApi({
      token: TOKEN,
      fetchImpl: f.fetchImpl,
      resolverRef,
    });
    const r = await consultar(pedido());
    assertNotEquals(r.ref, REF_A, url);
  }
});

Deno.test("sem `url` na resposta, o eco sai da URL que foi para o fetch (a mesma do ref do cadastro)", async () => {
  const f = fetchFalso(() => resposta([LIVRE], { url: "" }));
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  const r = await consultar(pedido({ ref: REF_B, projeto: "loja-b" }));
  assertEquals(r.ref, REF_B);
  assertEquals(f.chamadas[0].url, URL_B);
});

// ── resposta torta ─────────────────────────────────────────────────────────

Deno.test("resposta torta vira erro: status fora de 2xx, não-JSON, não-array, corpo grande demais, text() que falha", async () => {
  const casos = [
    resposta([LIVRE], { status: 401 }),
    resposta([LIVRE], { status: 403 }),
    resposta([LIVRE], { status: 429 }),
    resposta([LIVRE], { status: 500 }),
    resposta([LIVRE], { status: 301 }),
    resposta("<html>nao e json</html>"),
    resposta(""),
    resposta({ message: "erro" }),
    resposta("null"),
    resposta(JSON.stringify([LIVRE]) + " ".repeat(200_000)),
    { status: 201, url: "", text: async () => Promise.reject(new Error("x")) },
    { status: 201, url: "", text: async () => 12345 },
    null,
    undefined,
  ];
  for (const c of casos) {
    const f = fetchFalso(() => c);
    const consultar = criarConsultarDaManagementApi({
      token: TOKEN,
      fetchImpl: f.fetchImpl,
      resolverRef,
    });
    const d = await desfecho(consultar(pedido()));
    assert(
      d.erro !== undefined,
      `devia recusar: ${JSON.stringify(c)?.slice(0, 60)}`,
    );
    assertNotEquals(d.erro.message, "PENDURADO");
  }
});

Deno.test("fetch que lança ou rejeita vira erro (nunca devolve linhas)", async () => {
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
    resolverRef,
  });
  const d = await desfecho(consultar(pedido()));
  assert(d.erro !== undefined);
  assert(d.valor === undefined);
});

// ── segredo ────────────────────────────────────────────────────────────────

Deno.test("erro do transporte NUNCA repete o token, a URL, o corpo nem a mensagem do fetch, mesmo se o servidor/fetch os repetirem", async () => {
  const casos = [
    // o fetch rejeita com o cabeçalho na mensagem (como um erro de proxy faria)
    () => {
      throw new Error(`falhou com Authorization: Bearer ${TOKEN} em ${URL_A}`);
    },
    // um 401 que devolve o cabeçalho no corpo
    () =>
      resposta(`{"message":"invalid token Bearer ${TOKEN}"}`, { status: 401 }),
    // 200 com lixo que traz o token
    () => resposta(`isto nao e json ${TOKEN}`),
    // text() que falha com o token
    () => ({
      status: 201,
      url: "",
      text: async () => {
        throw new Error(`corpo ${TOKEN}`);
      },
    }),
  ];
  for (const c of casos) {
    const f = fetchFalso(c);
    const consultar = criarConsultarDaManagementApi({
      token: TOKEN,
      fetchImpl: f.fetchImpl,
      resolverRef,
    });
    const d = await desfecho(consultar(pedido()));
    assert(d.erro !== undefined);
    const tudo = `${d.erro.message}\n${d.erro.stack ?? ""}\n${String(d.erro.cause ?? "")}\n${JSON.stringify(d.erro, Object.getOwnPropertyNames(d.erro))}`;
    assert(!tudo.includes(TOKEN), "o token não pode estar no erro");
    assert(!tudo.includes("Bearer"), "nem o cabeçalho");
    assert(!tudo.includes(REF_A), "nem o ref/URL (o erro é só um código)");
  }
});

Deno.test("o token é validado na LIGAÇÃO (lança ao criar), sem repetir o valor na mensagem", () => {
  for (const token of [
    undefined,
    null,
    42,
    "",
    "com espaço",
    "linha\nnova",
    "ç",
  ]) {
    let msg = null;
    try {
      criarConsultarDaManagementApi({ token, fetchImpl: async () => null });
    } catch (e) {
      msg = String(e.message);
    }
    assert(msg !== null, `devia recusar: ${String(token)}`);
    if (typeof token === "string" && token.length > 2)
      assert(!msg.includes(token));
  }
});

// ── prazo e cancelamento ───────────────────────────────────────────────────

Deno.test("prazo PRÓPRIO: um fetch que ignora o signal e nunca responde é cortado no timeoutMs, e o signal é abortado", async () => {
  let sinal = null;
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: (_url, init) => {
      sinal = init.signal;
      return new Promise(() => {}); // nunca resolve, ignora o abort
    },
    resolverRef,
  });
  const t0 = Date.now();
  const d = await desfecho(consultar(pedido({ timeoutMs: 40 })), 1500);
  assert(d.erro !== undefined);
  assertNotEquals(
    d.erro.message,
    "PENDURADO",
    "o transporte tem de cortar sozinho",
  );
  assert(Date.now() - t0 < 1000);
  assert(sinal.aborted, "o signal do fetch é abortado no prazo");
});

Deno.test("prazo cobre também a LEITURA do corpo (text() pendurado)", async () => {
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: async () => ({
      status: 201,
      url: "",
      text: () => new Promise(() => {}),
    }),
    resolverRef,
  });
  const d = await desfecho(consultar(pedido({ timeoutMs: 40 })), 1500);
  assert(d.erro !== undefined);
  assertNotEquals(d.erro.message, "PENDURADO");
});

Deno.test("timeoutMs fora da régua (0, negativo, texto, enorme, ausente) cai no prazo padrão, nunca em 'sem prazo'", async () => {
  for (const timeoutMs of [0, -5, "10", 1e12, undefined, Number.NaN]) {
    const f = fetchLivre();
    const consultar = criarConsultarDaManagementApi({
      token: TOKEN,
      fetchImpl: f.fetchImpl,
      resolverRef,
    });
    const r = await consultar(pedido({ timeoutMs }));
    assertEquals(r.ref, REF_A);
  }
});

Deno.test("o signal de FORA (o prazo do leitor) aborta a chamada: já abortado nem chama a rede; abortado no meio derruba", async () => {
  const f = fetchLivre();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
  });
  const ja = new AbortController();
  ja.abort();
  const d1 = await desfecho(consultar(pedido({ signal: ja.signal })));
  assert(d1.erro !== undefined);
  assertEquals(f.chamadas.length, 0);

  let sinalDoFetch = null;
  const consultar2 = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: (_u, init) => {
      sinalDoFetch = init.signal;
      return new Promise(() => {});
    },
    resolverRef,
  });
  const meio = new AbortController();
  const p = desfecho(
    consultar2(pedido({ signal: meio.signal, timeoutMs: 100_000 })),
  );
  await dormirUm(20);
  meio.abort();
  const d2 = await p;
  assert(d2.erro !== undefined);
  assertNotEquals(d2.erro.message, "PENDURADO");
  assert(sinalDoFetch.aborted);
});

// ── orçamento de chamadas ──────────────────────────────────────────────────

Deno.test("orçamento: acima do teto por minuto a chamada é recusada ANTES da rede; a janela de 60 s devolve a cota", async () => {
  const f = fetchLivre();
  const rel = relogio();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
    agora: rel.agora,
    porMinuto: 3,
  });
  for (let i = 0; i < 3; i++) await consultar(pedido());
  const d = await desfecho(consultar(pedido()));
  assert(d.erro !== undefined);
  assertEquals(f.chamadas.length, 3);
  rel.t += 59_999;
  assert((await desfecho(consultar(pedido()))).erro !== undefined);
  rel.t += 1; // 60 s depois da 1ª
  const ok = await desfecho(consultar(pedido()));
  assert(ok.erro === undefined, "a janela deslizou");
  assertEquals(f.chamadas.length, 4);
});

Deno.test("orçamento com 50 chamadas AO MESMO TEMPO e teto 10: só 10 chegam à rede", async () => {
  const f = fetchFalso(async () => {
    await dormirUm(5);
    return resposta([LIVRE]);
  });
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
    agora: relogio().agora,
    porMinuto: 10,
  });
  const todas = await Promise.all(
    Array.from({ length: 50 }, () => desfecho(consultar(pedido()))),
  );
  assertEquals(f.chamadas.length, 10);
  assertEquals(todas.filter((x) => x.erro === undefined).length, 10);
  assertEquals(todas.filter((x) => x.erro !== undefined).length, 40);
});

Deno.test("o teto padrão por minuto fica bem abaixo dos 120/min da Management API (a conta é da org inteira)", async () => {
  const f = fetchLivre();
  const consultar = criarConsultarDaManagementApi({
    token: TOKEN,
    fetchImpl: f.fetchImpl,
    resolverRef,
    agora: relogio().agora,
  });
  await Promise.all(
    Array.from({ length: 200 }, () => desfecho(consultar(pedido()))),
  );
  assert(
    f.chamadas.length > 0 && f.chamadas.length <= 60,
    String(f.chamadas.length),
  );
});

Deno.test("teto por minuto inválido na ligação lança (0, negativo, fracionário, acima de 120)", () => {
  for (const porMinuto of [0, -1, 1.5, 121, "5", Number.NaN]) {
    let lancou = false;
    try {
      criarConsultarDaManagementApi({
        token: TOKEN,
        fetchImpl: async () => null,
        porMinuto,
      });
    } catch {
      lancou = true;
    }
    assert(lancou, `devia recusar porMinuto=${String(porMinuto)}`);
  }
});

// ── o leitor ligado (a ponta a ponta, com o dublê de fetch) ────────────────

function leitorLigado(fetchImpl, extra = {}) {
  const avisos = [];
  const lerTrava = ligarLeitorDeTrava({
    token: TOKEN,
    fetchImpl,
    resolverRef,
    dormir: async () => {},
    esperaEntreLeiturasMs: 0,
    timeoutMs: 250,
    diagnostico: (d) => avisos.push(d),
    ...extra,
  });
  return { lerTrava, avisos };
}

Deno.test("leitor ligado: banco sem trava em duas leituras = lida e livre; 2 chamadas, as duas na URL da loja certa", async () => {
  const f = fetchLivre();
  const { lerTrava } = leitorLigado(f.fetchImpl);
  assertEquals(await lerTrava(pedidoDoLeitor()), { lida: true, livre: true });
  assertEquals(
    f.chamadas.map((c) => c.url),
    [URL_A, URL_A],
  );
});

Deno.test("leitor ligado: trava presente = lida e NÃO livre", async () => {
  const f = fetchFalso(() => resposta([{ ...LIVRE, advisory: 1 }]));
  const { lerTrava } = leitorLigado(f.fetchImpl);
  assertEquals(await lerTrava(pedidoDoLeitor()), { lida: true, livre: false });
});

Deno.test("leitor ligado: resposta que veio de OUTRO ref = não lida (a troca de alvo não passa calada)", async () => {
  const f = fetchFalso(() => resposta([LIVRE], { url: URL_B }));
  const { lerTrava, avisos } = leitorLigado(f.fetchImpl);
  assertEquals(await lerTrava(pedidoDoLeitor()), { lida: false });
  assertEquals(avisos.at(-1).motivo, "LOJA_DIFERENTE");
});

Deno.test("leitor ligado: falha de leitura (401, 500, rede, JSON torto, prazo) = não lida, e NADA no retorno nem no diagnóstico repete o token", async () => {
  const falhas = [
    () => resposta(`{"message":"Bearer ${TOKEN}"}`, { status: 401 }),
    () => resposta("boom", { status: 500 }),
    () => {
      throw new Error(`rede ${TOKEN}`);
    },
    () => resposta(`lixo ${TOKEN}`),
    () => resposta([{ ...LIVRE, ledger_existe: 0 }]),
    () => resposta([LIVRE, LIVRE]),
    () => resposta([]),
    () => new Promise(() => {}),
  ];
  for (const f of falhas) {
    const dub = fetchFalso(f);
    const { lerTrava, avisos } = leitorLigado(dub.fetchImpl, { timeoutMs: 40 });
    const r = await lerTrava(pedidoDoLeitor());
    assertEquals(r, { lida: false });
    const tudo = JSON.stringify({ r, avisos });
    assert(!tudo.includes(TOKEN));
    assert(!tudo.includes("Bearer"));
  }
});

Deno.test("leitor ligado: NUNCA lança, nem com pedido torto, e o retorno é só { lida } ou { lida, livre }", async () => {
  const { lerTrava } = leitorLigado(fetchLivre().fetchImpl);
  for (const p of [
    null,
    undefined,
    {},
    "x",
    pedidoDoLeitor({ ref: REF_B }),
    pedidoDoLeitor({ projeto: "loja-zzz" }),
    pedidoDoLeitor({ disparo: "" }),
  ]) {
    const r = await lerTrava(p);
    assertEquals(r, { lida: false });
  }
});

Deno.test("leitor ligado com duas lojas ao mesmo tempo: cada leitura vai na URL da sua loja e não se mistura", async () => {
  const f = fetchFalso(({ url }) =>
    resposta([url === URL_A ? LIVRE : { ...LIVRE, ledger: 1 }]),
  );
  const { lerTrava } = leitorLigado(f.fetchImpl);
  const [a, b] = await Promise.all([
    lerTrava(pedidoDoLeitor()),
    lerTrava(pedidoDoLeitor({ ref: REF_B, projeto: "loja-b", disparo: "x#1" })),
  ]);
  assertEquals(a, { lida: true, livre: true });
  assertEquals(b, { lida: true, livre: false });
});

Deno.test("leitor ligado com orçamento curto e muitos INCERTOs ao mesmo tempo: a rede nunca passa do teto e o resto fica não lido (lado seguro)", async () => {
  const f = fetchLivre();
  const { lerTrava } = leitorLigado(f.fetchImpl, {
    agora: relogio().agora,
    porMinuto: 5,
  });
  const rs = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      lerTrava(pedidoDoLeitor({ disparo: `${REF_A}#${i + 1}` })),
    ),
  );
  assert(f.chamadas.length <= 5, String(f.chamadas.length));
  for (const r of rs) {
    assert(
      (r.lida === false && Object.keys(r).length === 1) ||
        (r.lida === true && typeof r.livre === "boolean"),
    );
  }
  // 5 chamadas não fecham nenhum par de 2 leituras para os 12: ninguém sai "livre" sem as 2
  assert(rs.filter((r) => r.livre === true).length <= 2);
});

// ── a ligação no job (montarDependenciasReais) ─────────────────────────────

const envDoJob = (muda = {}) => {
  const env = {
    GH_TOKEN: "MARCA-TOKEN-DO-GITHUB_0001",
    SUPABASE_ACCESS_TOKEN_LOJAS: TOKEN,
    PATH: "/usr/bin:/bin",
    HOME: "/home/runner",
    ...muda,
  };
  return Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined),
  );
};

Deno.test("job: com o token da org no ambiente, `deps.lerTrava` existe e é uma função", () => {
  const d = montarDependenciasReais(envDoJob(), { rodar: async () => "" });
  assertEquals(typeof d.lerTrava, "function");
});

Deno.test("job: SEM o token (ausente, vazio, com espaço, curto) `lerTrava` fica de fora, como era", () => {
  for (const t of [
    undefined,
    "",
    "com espaco no meio 12345",
    "curto",
    "linha\nnova1234",
  ]) {
    const d = montarDependenciasReais(
      envDoJob({ SUPABASE_ACCESS_TOKEN_LOJAS: t }),
      { rodar: async () => "" },
    );
    assertEquals(d.lerTrava, undefined, `token ${JSON.stringify(t)}`);
  }
});

Deno.test("job: um `lerTrava` entregue de fora prevalece (o real não o substitui)", () => {
  const meu = async () => ({ lida: false });
  const d = montarDependenciasReais(envDoJob(), {
    rodar: async () => "",
    lerTrava: meu,
  });
  assert(d.lerTrava === meu);
});

Deno.test("job: o leitor real usa o token do AMBIENTE do job, só no Authorization, e a URL da loja do cadastro", async () => {
  const f = fetchLivre();
  const d = montarDependenciasReais(envDoJob(), {
    rodar: async () => "",
    trava: { fetchImpl: f.fetchImpl, resolverRef, dormir: async () => {} },
  });
  const r = await d.lerTrava(pedidoDoLeitor());
  assertEquals(r, { lida: true, livre: true });
  assertEquals(f.chamadas[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert(!tudoQueOFetchRecebeu(f.chamadas).includes(TOKEN));
});

Deno.test("job: com o leitor ligado, o ambiente dos FILHOS (gh) continua sem o token da org", async () => {
  const chamadas = [];
  const d = montarDependenciasReais(envDoJob({ OUTRA: "valor" }), {
    rodar: async (cmd, args, opcoes) => {
      chamadas.push({ cmd, args, opcoes });
      return "";
    },
  });
  assertEquals(typeof d.lerTrava, "function");
  await d.rodarGh(["api", "x"], {});
  assertEquals(chamadas[0].cmd, "gh");
  assert(!("SUPABASE_ACCESS_TOKEN_LOJAS" in chamadas[0].opcoes.env));
  assert(!JSON.stringify(chamadas[0].opcoes.env).includes(TOKEN));
  assertEquals(chamadas[0].opcoes.env.OUTRA, "valor");
});

Deno.test("job: montar as dependências NÃO fala com a rede (só cria funções)", () => {
  const f = fetchLivre();
  montarDependenciasReais(envDoJob(), {
    rodar: async () => "",
    trava: { fetchImpl: f.fetchImpl },
  });
  assertEquals(f.chamadas.length, 0);
});

Deno.test("job: `trava.token` de fora NÃO troca o token do ambiente (o token só vem do env do job)", async () => {
  const f = fetchLivre();
  const d = montarDependenciasReais(envDoJob(), {
    rodar: async () => "",
    trava: {
      fetchImpl: f.fetchImpl,
      resolverRef,
      dormir: async () => {},
      token: "OUTRO-TOKEN-QUE-NAO-DEVIA-VALER-123",
    },
  });
  await d.lerTrava(pedidoDoLeitor());
  assertEquals(f.chamadas[0].init.headers.Authorization, `Bearer ${TOKEN}`);
});

// ── o diagnóstico no log do job (por que a trava não foi lida) ──────────────

/** O log do job de mentira: guarda cada linha como chegou. */
const logFalso = () => {
  const linhas = [];
  return { linhas, escrever: (t) => linhas.push(t) };
};
/** Um 403 de verdade: o servidor repete o token no corpo, e o fetch lança com ele na mensagem. */
const resposta403 = () =>
  resposta(
    { message: `forbidden: missing database_read for ${TOKEN}` },
    { status: 403 },
  );
const montarComLog = (f, log, extra = {}) =>
  montarDependenciasReais(envDoJob(), {
    rodar: async () => "",
    escreverLog: log.escrever,
    trava: {
      fetchImpl: f.fetchImpl,
      resolverRef,
      dormir: async () => {},
      ...extra,
    },
  });

Deno.test("diagnóstico: o token da org sem `database_read` (403) deixa UMA linha com o código e o ref, e nada do token", async () => {
  const f = fetchFalso(() => resposta403());
  const log = logFalso();
  const d = montarComLog(f, log);
  const r = await d.lerTrava(pedidoDoLeitor());
  assertEquals(r, { lida: false });
  assertEquals(log.linhas.length, 1);
  assert(log.linhas[0].includes("CONSULTA_FALHOU"), log.linhas[0]);
  assert(log.linhas[0].includes(REF_A), log.linhas[0]);
  assert(log.linhas[0].length <= 160, "a linha é curta");
  // o log INTEIRO, sem exceção: nem o token, nem o corpo do 403, nem a URL
  const tudo = log.linhas.join("\n");
  assert(!tudo.includes(TOKEN));
  assert(!tudo.includes("sbp_"));
  assert(!tudo.includes("forbidden"));
  assert(!tudo.includes("database_read"));
  assert(!tudo.includes("https://"));
  assert(!tudo.includes("Bearer"));
});

Deno.test("diagnóstico: o fetch que LANÇA com o token na mensagem também só deixa o código", async () => {
  const f = fetchFalso(() => {
    throw new Error(`ECONNRESET Authorization: Bearer ${TOKEN}`);
  });
  const log = logFalso();
  const d = montarComLog(f, log);
  assertEquals(await d.lerTrava(pedidoDoLeitor()), { lida: false });
  assertEquals(log.linhas.length, 1);
  assert(log.linhas[0].includes("CONSULTA_FALHOU"));
  assert(!log.linhas.join("\n").includes(TOKEN));
  assert(!log.linhas.join("\n").includes("ECONNRESET"));
});

Deno.test("diagnóstico: o código do motivo muda com a causa (loja diferente, resposta torta, prazo)", async () => {
  const casos = [
    ["LOJA_DIFERENTE", fetchFalso(() => resposta([LIVRE], { url: URL_B })), {}],
    ["RESPOSTA_TORTA", fetchFalso(() => resposta([{ lixo: 1 }])), {}],
    ["PRAZO", fetchFalso(() => new Promise(() => {})), { timeoutMs: 20 }],
  ];
  for (const [codigo, f, extra] of casos) {
    const log = logFalso();
    const d = montarComLog(f, log, extra);
    assertEquals(await d.lerTrava(pedidoDoLeitor()), { lida: false }, codigo);
    assertEquals(log.linhas.length, 1, codigo);
    assert(log.linhas[0].includes(codigo), `${codigo}: ${log.linhas[0]}`);
    assert(log.linhas[0].includes(REF_A), codigo);
  }
});

Deno.test("diagnóstico: leitura OK (livre) e trava presente NÃO deixam linha nenhuma", async () => {
  const log = logFalso();
  const livre = montarComLog(fetchLivre(), log);
  assertEquals(await livre.lerTrava(pedidoDoLeitor()), {
    lida: true,
    livre: true,
  });
  const ocupada = montarComLog(
    fetchFalso(() => resposta([{ ...LIVRE, advisory: 1 }])),
    log,
  );
  assertEquals(await ocupada.lerTrava(pedidoDoLeitor()), {
    lida: true,
    livre: false,
  });
  assertEquals(log.linhas, []);
});

Deno.test("diagnóstico: 300 leituras falhando na mesma loja = UMA linha por (código, ref) por execução", async () => {
  const f = fetchFalso(() => resposta403());
  const log = logFalso();
  const d = montarComLog(f, log);
  for (let i = 0; i < 300; i++)
    assertEquals(
      await d.lerTrava(pedidoDoLeitor({ disparo: `${REF_A}#${i + 1}` })),
      { lida: false },
    );
  assertEquals(log.linhas.length, 1);
  // outra loja, mesma falha: sua própria linha (uma por loja, não uma por pedido)
  await d.lerTrava(pedidoDoLeitor({ ref: REF_B, projeto: "loja-b" }));
  await d.lerTrava(pedidoDoLeitor({ ref: REF_B, projeto: "loja-b" }));
  assertEquals(log.linhas.length, 2);
  assert(log.linhas[1].includes(REF_B));
  // outro código na mesma loja: linha própria (o operador vê a causa mudar)
  const g = fetchFalso(() => resposta([{ lixo: 1 }]));
  const d2 = montarComLog(g, log);
  await d2.lerTrava(pedidoDoLeitor());
  assertEquals(log.linhas.length, 3);
  assert(log.linhas[2].includes("RESPOSTA_TORTA"));
});

Deno.test("diagnóstico: a execução NOVA (montar de novo) começa sem memória: a linha volta uma vez", async () => {
  const log = logFalso();
  for (let i = 0; i < 2; i++) {
    const d = montarComLog(
      fetchFalso(() => resposta403()),
      log,
    );
    await d.lerTrava(pedidoDoLeitor());
    await d.lerTrava(pedidoDoLeitor());
  }
  assertEquals(log.linhas.length, 2);
});

Deno.test("diagnóstico: quem escreve o log pode lançar e o resultado da leitura não muda", async () => {
  const d = montarDependenciasReais(envDoJob(), {
    rodar: async () => "",
    escreverLog: () => {
      throw new Error("disco cheio");
    },
    trava: {
      fetchImpl: fetchFalso(() => resposta403()).fetchImpl,
      resolverRef,
      dormir: async () => {},
    },
  });
  assertEquals(await d.lerTrava(pedidoDoLeitor()), { lida: false });
});

Deno.test("diagnóstico: sem `escreverLog` (quem chama direto) a leitura segue muda, como era", async () => {
  const d = montarDependenciasReais(envDoJob(), {
    rodar: async () => "",
    trava: {
      fetchImpl: fetchFalso(() => resposta403()).fetchImpl,
      resolverRef,
      dormir: async () => {},
    },
  });
  assertEquals(await d.lerTrava(pedidoDoLeitor()), { lida: false });
});

Deno.test("criarDiagnosticoDaTrava: só escreve falha, com código e ref/projeto de forma conhecida; o resto vira marca neutra", () => {
  const log = logFalso();
  const diag = criarDiagnosticoDaTrava(log.escrever);
  // os desfechos que NÃO são falha de leitura
  diag({ motivo: "LIVRE", ref: REF_A, projeto: "loja-a", disparo: "x" });
  diag({ motivo: "TRAVA_PRESENTE", ref: REF_A, projeto: "loja-a" });
  assertEquals(log.linhas, []);
  // lixo no lugar do ref/projeto/código nunca vai ao log (um token no ref, p. ex.)
  diag({ motivo: `PRAZO ${TOKEN}`, ref: TOKEN, projeto: `x ${TOKEN}` });
  diag({ motivo: undefined, ref: undefined, projeto: undefined });
  diag(undefined);
  diag(null);
  assert(log.linhas.length >= 1);
  const tudo = log.linhas.join("\n");
  assert(!tudo.includes(TOKEN));
  assert(!tudo.includes("sbp_"));
  for (const l of log.linhas) assert(!l.includes("\n") && l.length <= 160, l);
});
