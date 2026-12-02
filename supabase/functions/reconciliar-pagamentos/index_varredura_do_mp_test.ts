// @ts-nocheck
/**
 * reconciliar-pagamentos — a VARREDURA do Mercado Pago dentro da rodada (02/12/2026).
 *
 * A varredura (`_shared/varredura-do-mercado-pago.ts`) pergunta ao MP, uma vez por hora, o que ele recebeu e o app
 * não conhece. Este arquivo fixa o que a RODADA faz com ela:
 *   (1) no minuto 5 UTC a rodada chama a varredura UMA vez (com a chave da lojista); no minuto 15 a varredura não
 *       pergunta nada; loja sem chave ou na chave da plataforma não pergunta nada;
 *   (2) ela roda ANTES da checagem da chave (ordem das chamadas ao MP);
 *   (3) a varredura NUNCA muda a resposta: varredura que lança (síncrono e assíncrono), que trava ou que acha
 *       anomalia deixa o corpo e as etapas IDÊNTICOS aos de uma rodada sem ela, e o batimento sai igual;
 *   (4) a invariante `confirmados + ignorados + falhas === verificados` continua valendo;
 *   (5) só roda se sobrar tempo no orçamento da rodada (o da varredura MAIS o da checagem: a varredura nunca
 *       tira o lugar da checagem);
 *   (6) anomalia achada NÃO marca etapa como falha (o vigia leria "Pix parado").
 *
 * NENHUMA chamada real: `fetch` global bloqueado, banco em memória, token de mentira.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";
import { bancoDaChecagem } from "../_shared/checagem-da-chave-mp_fixtures.ts";
import {
  CHAVE_CIFRA_TESTE,
  CHAVE_SERVICE_ROLE_FALSA,
  registroMpDeTeste,
  TOKEN_LOJISTA_FALSO,
} from "../_shared/credenciais-mp_fixtures.ts";
import { ORCAMENTO_DA_VARREDURA_MS } from "../_shared/varredura-do-mercado-pago.ts";
import { ORCAMENTO_DA_CHECAGEM_MS } from "../_shared/checagem-da-chave-mp.ts";

globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const SEGREDO = "segredo-ficticio-da-varredura-na-rodada";
Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
Deno.env.set("MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE);
Deno.env.delete("MP_ACCESS_TOKEN");

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const PORTA = "saude_da_reconciliacao_registrar";
const MINUTO_5 = Date.UTC(2026, 11, 2, 15, 5, 0);
const MINUTO_15 = Date.UTC(2026, 11, 2, 15, 15, 0);
const APP = "874202490252970";
const uuid = (n: number) => `3f2b8c1e-7a4d-4e6b-9c1a-${String(n).padStart(12, "0")}`;
const ordId = (n: number) => `ORD${String(n).padStart(26, "0")}`;

function orderDoMp(n: number) {
  return {
    id: ordId(n),
    type: "online",
    status: "processed",
    status_detail: "accredited",
    external_reference: uuid(n),
    total_amount: "50.00",
    total_paid_amount: "50.00",
    last_updated_date: new Date(MINUTO_5 - 2 * HORA).toISOString(),
    integration_data: { application_id: APP },
    payer: { email: "pagadora@exemplo.com", identification: { number: "12345678900" } },
  };
}

function requisicao() {
  return new Request("http://localhost/reconciliar-pagamentos", {
    method: "POST",
    headers: { "x-reconciliacao-secret": SEGREDO },
  });
}

async function bancoDeLojista(opcoes: Record<string, unknown> = {}) {
  return bancoDaChecagem({
    registroMp: await registroMpDeTeste(),
    chaveDoClient: CHAVE_SERVICE_ROLE_FALSA,
    ...opcoes,
  });
}

/**
 * O Mercado Pago da rodada: roteia por caminho e registra a ORDEM das chamadas.
 *   /v1/orders?...   → a busca por período da varredura (as orders de `orders`, na 1ª janela; a 2ª vem vazia)
 *   /v1/orders/ORD.. → a reconsulta de um candidato da fila (status `reconsulta`)
 *   /users/me        → a checagem da chave (status `chave`)
 */
function mpDaRodada(opcoes: { orders?: unknown[]; reconsulta?: number; chave?: number } = {}) {
  const chamadas: Array<{ caminho: string; autorizacao: string }> = [];
  let buscas = 0;
  const fetchImpl = (url: string | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url));
    const cab = (init?.headers ?? {}) as Record<string, string>;
    const tipo = u.pathname === "/users/me" ? "/users/me" : u.pathname === "/v1/orders" ? "/v1/orders" : "/v1/orders/{id}";
    chamadas.push({ caminho: tipo, autorizacao: cab.Authorization ?? "" });
    if (tipo === "/users/me") return Promise.resolve(new Response(JSON.stringify({ id: 1 }), { status: opcoes.chave ?? 200 }));
    if (tipo === "/v1/orders/{id}") return Promise.resolve(new Response("{}", { status: opcoes.reconsulta ?? 500 }));
    const lista = buscas++ === 0 ? (opcoes.orders ?? []) : [];
    return Promise.resolve(new Response(JSON.stringify({ data: lista, paging: { total: String(lista.length) } }), { status: 200 }));
  };
  return { fetchImpl, chamadas, doTipo: (t: string) => chamadas.filter((c) => c.caminho === t) };
}

type Rodada = {
  mp?: ReturnType<typeof mpDaRodada>;
  varredura?: Record<string, unknown>;
  checagem?: Record<string, unknown>;
  pushes?: unknown[];
  agora?: () => number;
};

async function rodar(banco: ReturnType<typeof bancoDaChecagem>, r: Rodada = {}) {
  const mp = r.mp ?? mpDaRodada();
  const reais = { log: console.log, warn: console.warn, error: console.error };
  const logs: string[] = [];
  const guardar = (...a: unknown[]) => {
    logs.push(a.map((x) => (typeof x === "string" ? x : x instanceof Error ? `${x.name}: ${x.message}` : JSON.stringify(x) ?? String(x))).join(" "));
  };
  console.log = guardar;
  console.warn = guardar;
  console.error = guardar;
  try {
    const resposta = await handler(requisicao(), {
      supabase: banco.supabase,
      fetchImpl: mp.fetchImpl,
      enviarPush: () => Promise.resolve(),
      enviarComprovante: () => Promise.resolve(),
      enviarAvisoAtrasado: () => Promise.resolve(),
      enviarPushContado: (a: { aviso: unknown }) => {
        r.pushes?.push(a.aviso);
        return Promise.resolve(1);
      },
      vendedorId: "123456",
      ...(r.agora ? { agora: r.agora } : {}),
      checagemDaChave: { desligada: true, ...(r.checagem ?? {}) },
      varredura: { agora: () => MINUTO_5, tempoLimiteDaChamadaMs: 200, ...(r.varredura ?? {}) },
    });
    return { status: resposta.status, corpo: await resposta.json(), logs, mp };
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

/** A mesma rodada SEM varredura: a régua de "a resposta não mudou". */
async function semVarredura(opcoes: Record<string, unknown> = {}, r: Rodada = {}) {
  return rodar(await bancoDeLojista(opcoes), { ...r, varredura: { desligada: true } });
}

// ── (1) quando chama ─────────────────────────────────────────────────────

Deno.test("(1) minuto 5 UTC: a rodada chama a varredura UMA vez, com a chave da lojista", async () => {
  const chamadas: any[] = [];
  const varrer = (args: any) => {
    chamadas.push(args);
    return Promise.resolve({ rodou: true, ok: true });
  };
  await rodar(await bancoDeLojista(), { varredura: { varrer } });
  assertEquals(chamadas.length, 1);
  assertEquals(chamadas[0].origem, "lojista");
  assertEquals(chamadas[0].token, TOKEN_LOJISTA_FALSO);
  assertEquals(typeof chamadas[0].enviarPushContado, "function");
  assertEquals(typeof chamadas[0].tempoRestante, "function");
});

Deno.test("(1) minuto 5 UTC pela varredura de verdade: pergunta ao MP as 2 janelas, só com a chave da lojista", async () => {
  const mp = mpDaRodada();
  const r = await rodar(await bancoDeLojista(), { mp });
  assertEquals(r.status, 200);
  assertEquals(mp.doTipo("/v1/orders").length, 2);
  for (const c of mp.chamadas) assertEquals(c.autorizacao, `Bearer ${TOKEN_LOJISTA_FALSO}`);
});

Deno.test("(1) minuto 15 UTC: a varredura não pergunta nada ao MP, e a rodada responde IGUAL à de sem varredura", async () => {
  const base = await semVarredura();
  const mp = mpDaRodada();
  const r = await rodar(await bancoDeLojista(), { mp, varredura: { agora: () => MINUTO_15 } });
  assertEquals(r.status, 200);
  assertEquals(mp.chamadas.length, 0);
  assertEquals(r.corpo, base.corpo);
});

Deno.test("(1) loja SEM chave ou na chave da plataforma: a varredura não pergunta nada", async () => {
  const mp = mpDaRodada();
  await rodar(await bancoDeLojista({ registroMp: null }), { mp });
  assertEquals(mp.chamadas.length, 0);
  Deno.env.set("MP_ACCESS_TOKEN", "token-da-plataforma-falso");
  try {
    const mp2 = mpDaRodada();
    await rodar(await bancoDeLojista({ registroMp: null }), { mp: mp2 });
    assertEquals(mp2.chamadas.length, 0, "a chave da plataforma veria as vendas de OUTRAS lojas");
  } finally {
    Deno.env.delete("MP_ACCESS_TOKEN");
  }
});

Deno.test("(1) o relógio da RODADA (que pode ser relativo, começando em 0) não decide a hora da varredura", async () => {
  const mp = mpDaRodada();
  // relógio da rodada em 0 (minuto 0), relógio de calendário da varredura no minuto 15: não pergunta.
  await rodar(await bancoDeLojista(), { mp, agora: () => 0, varredura: { agora: () => MINUTO_15 } });
  assertEquals(mp.chamadas.length, 0);
});

// ── (2) a ordem: antes da checagem da chave ──────────────────────────────

Deno.test("(2) a varredura roda ANTES da checagem da chave (as perguntas de /v1/orders vêm antes de /users/me)", async () => {
  const mp = mpDaRodada({ chave: 200 });
  await rodar(await bancoDeLojista(), {
    mp,
    checagem: { desligada: false, pausaEntreAsDuasMs: 0, tempoLimiteDaChamadaMs: 50, agora: () => MINUTO_5 },
  });
  assertEquals(mp.chamadas.map((c) => c.caminho), ["/v1/orders", "/v1/orders", "/users/me"]);
});

// ── (3) NUNCA muda a resposta ────────────────────────────────────────────

Deno.test("(3) varredura que LANÇA (síncrono e assíncrono): corpo e etapas IDÊNTICOS aos de uma rodada sem varredura, batimento igual", async () => {
  const base = await semVarredura();
  assertEquals(base.corpo.degradado, false);
  for (
    const varrer of [
      () => {
        throw new Error("boom síncrono (dublê)");
      },
      () => Promise.reject(new Error("boom assíncrono (dublê)")),
    ]
  ) {
    const banco = await bancoDeLojista();
    const r = await rodar(banco, { varredura: { varrer } });
    assertEquals(r.status, base.status);
    assertEquals(r.corpo, base.corpo);
    assertEquals(banco.rpcs.filter((c) => c.nome === PORTA).map((g) => g.args), [{ p_degradado: false, p_etapas_com_falha: [] }]);
    assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`, "o batimento continua sendo a última coisa");
    assert(r.logs.some((l) => l.includes("varredura")), "a falha fica no log, só o nome");
  }
});

Deno.test("(3) varredura que TRAVA para sempre: a rodada espera só o teto da varredura e responde IGUAL", async () => {
  const base = await semVarredura();
  const banco = await bancoDeLojista();
  const inicio = performance.now();
  const r = await rodar(banco, { varredura: { varrer: () => new Promise(() => {}), orcamentoMs: 60 } });
  assert(performance.now() - inicio < 2_000, "não pode ficar presa na varredura");
  assertEquals(r.corpo, base.corpo);
  assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`);
  assert(r.logs.some((l) => l.includes("prazo da varredura")));
});

Deno.test("(3) varredura que acha anomalia e AVISA: o corpo e as etapas continuam IDÊNTICOS (anomalia não é falha de etapa)", async () => {
  const base = await semVarredura();
  const banco = await bancoDeLojista();
  const pushes: unknown[] = [];
  // a order 1 casa com um pedido do banco (dá o application_id da loja); a order 2 não tem pedido: anomalia.
  const bancoComPedido = banco;
  const original = bancoComPedido.supabase.from;
  bancoComPedido.supabase.from = (tabela: string) => {
    const q = original(tabela);
    if (tabela !== "marketplace_orders") return q;
    q.then = (resolver: (v: unknown) => unknown, rejeitar?: (e: unknown) => unknown) =>
      Promise.resolve({
        data: [{ id: uuid(1), gateway_payment_id: ordId(1), payment_status: "pago", paid_at: new Date(MINUTO_5 - 2 * HORA).toISOString() }],
        error: null,
      }).then(resolver, rejeitar);
    return q;
  };
  const mp = mpDaRodada({ orders: [orderDoMp(1), orderDoMp(2)] });
  const r = await rodar(bancoComPedido, { mp, pushes });
  assertEquals(pushes.length, 1, "a anomalia foi avisada");
  assertEquals(r.status, base.status);
  assertEquals(r.corpo, base.corpo);
  assertEquals(bancoComPedido.rpcs.filter((c) => c.nome === PORTA).map((g) => g.args), [{ p_degradado: false, p_etapas_com_falha: [] }]);
  assert(r.logs.some((l) => l.includes("resumo")), "o resumo (contagens) fica no log");
  const todo = r.logs.join("\n") + JSON.stringify(r.corpo) + JSON.stringify(pushes);
  assert(!todo.includes("pagadora@exemplo.com") && !todo.includes("12345678900") && !todo.includes(TOKEN_LOJISTA_FALSO));
});

Deno.test("(3) varredura que FALHA (MP fora do ar nas duas janelas): corpo igual ao de sem varredura, etapa 'pagamentos' saudável", async () => {
  const base = await semVarredura();
  const mp = { ...mpDaRodada(), fetchImpl: () => Promise.reject(new TypeError("rede (dublê)")) };
  const banco = await bancoDeLojista();
  const r = await rodar(banco, { mp });
  assertEquals(r.corpo, base.corpo);
  assertEquals(banco.rpcs.filter((c) => c.nome === PORTA).map((g) => g.args), [{ p_degradado: false, p_etapas_com_falha: [] }]);
});

// ── (4) a invariante, com fila de verdade ────────────────────────────────

Deno.test("(4) com um candidato na fila (a reconsulta falha): `confirmados + ignorados + falhas === verificados` vale com e sem varredura, e o corpo é igual", async () => {
  const comFila = async (r: Rodada) => {
    const banco = await bancoDeLojista();
    const rpc = banco.supabase.rpc;
    banco.supabase.rpc = (nome: string, args: unknown) =>
      nome === "pagamentos_a_reconciliar"
        ? Promise.resolve({ data: [{ order_id: uuid(7), gateway_payment_id: ordId(7) }], error: null })
        : rpc(nome, args);
    return rodar(banco, { ...r, mp: mpDaRodada({ reconsulta: 500 }) });
  };
  const sem = await comFila({ varredura: { desligada: true } });
  const com = await comFila({});
  for (const c of [sem.corpo, com.corpo]) {
    assertEquals(c.verificados, 1);
    assertEquals(c.confirmados + c.ignorados + c.falhas, c.verificados);
  }
  assertEquals(com.corpo, sem.corpo);
  assertEquals(com.mp.doTipo("/v1/orders").length, 2, "a varredura rodou nesta rodada");
});

// ── (5) o tempo ──────────────────────────────────────────────────────────

Deno.test("(5) só roda se sobrar tempo: com exatamente o orçamento da varredura + o da checagem roda; com 1 ms a menos, nem chama", async () => {
  // ORCAMENTO_TOTAL (115 s) - decorrido - teto do batimento (5 s) >= varredura + checagem.
  const folga = ORCAMENTO_DA_VARREDURA_MS + ORCAMENTO_DA_CHECAGEM_MS;
  const limite = 115_000 - 5_000 - folga;
  const relogio = (decorrido: number) => {
    let primeira = true;
    return () => {
      if (primeira) {
        primeira = false;
        return 0;
      }
      return decorrido;
    };
  };
  const roda: any[] = [];
  await rodar(await bancoDeLojista(), { agora: relogio(limite), varredura: { varrer: (a: any) => { roda.push(a); return Promise.resolve({}); } } });
  assertEquals(roda.length, 1, `decorridos ${limite} ms: sobra exatamente o orçamento`);
  const pula: any[] = [];
  const base = await semVarredura({}, { agora: relogio(limite + 1) });
  const r = await rodar(await bancoDeLojista(), { agora: relogio(limite + 1), varredura: { varrer: (a: any) => { pula.push(a); return Promise.resolve({}); } } });
  assertEquals(pula.length, 0, "sem sobra, nem chama");
  assertEquals(r.corpo, base.corpo);
});

Deno.test("(5) a varredura nunca tira o lugar da checagem da chave: o orçamento da rodada soma os dois", () => {
  assert(ORCAMENTO_DA_VARREDURA_MS + ORCAMENTO_DA_CHECAGEM_MS <= 115_000 - 5_000);
});

Deno.test("(6) restauração de backup na rodada (0 vendas recentes, 1 perdida na fatia, 1 histórico pago no banco): prova application_id, anota, avisa e mantém o corpo idêntico", async () => {
  const base = await semVarredura();
  const banco = await bancoDeLojista();
  const pushes: unknown[] = [];
  const historico = {
    id: uuid(10),
    gateway_payment_id: ordId(10),
    payment_status: "pago",
    paid_at: new Date(MINUTO_5 - 48 * HORA).toISOString(),
  };
  const original = banco.supabase.from;
  banco.supabase.from = (tabela: string) => {
    const q = original(tabela);
    if (tabela !== "marketplace_orders") return q;
    let ehLeituraPorIds = false;
    let ehLeituraHistorica = false;
    const inOrig = q.in;
    q.in = (col: string, vals: unknown[]) => {
      if (col === "id") ehLeituraPorIds = true;
      return inOrig(col, vals);
    };
    q.like = () => {
      ehLeituraHistorica = true;
      return q;
    };
    q.then = (resolver: (v: unknown) => unknown, rejeitar?: (e: unknown) => unknown) =>
      Promise.resolve({
        data: ehLeituraPorIds ? [] : ehLeituraHistorica ? [historico] : [],
        error: null,
      }).then(resolver, rejeitar);
    return q;
  };
  let buscas = 0;
  const fetchImpl = (url: string | URL): Promise<Response> => {
    const u = new URL(String(url));
    if (u.pathname === "/v1/orders") {
      // 1ª janela (recente): 0 vendas; 2ª janela (fatia): 1 venda perdida.
      const lista = buscas++ === 0 ? [] : [orderDoMp(2)];
      return Promise.resolve(new Response(JSON.stringify({ data: lista, paging: { total: String(lista.length) } }), { status: 200 }));
    }
    if (u.pathname === `/v1/orders/${ordId(10)}`) {
      return Promise.resolve(new Response(JSON.stringify(orderDoMp(10)), { status: 200 }));
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  const r = await rodar(banco, { mp: { ...mpDaRodada(), fetchImpl }, pushes });
  assertEquals(pushes.length, 1, "venda perdida após restore foi avisada");
  assertEquals(banco.rpcs.filter((c) => c.nome === "anotar_pagamento_sem_registro").length, 1);
  assertEquals(r.status, base.status);
  assertEquals(r.corpo, base.corpo);
  assertEquals(banco.rpcs.filter((c) => c.nome === PORTA).map((g) => g.args), [{ p_degradado: false, p_etapas_com_falha: [] }]);
});
