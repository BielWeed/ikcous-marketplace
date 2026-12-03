// @ts-nocheck
/**
 * reconciliar-pagamentos — a conferência ANOTA o que hoje só vai para o log (02/12/2026).
 *
 * Quando `confirmar_pagamento` devolve 'divergente' (o pedido não tem essa cobrança) ou 'inexistente' (o pedido
 * sumiu) para um pagamento que o MP diz estar APROVADO, a conferência só fazia `console.warn`. Agora ela também
 * ANOTA (`anotar_pagamento_sem_registro`, origem 'reconciliacao'), SEM aviso: o aviso é da varredura horária e do
 * webhook (chave única por cobrança), e a conferência roda de 10 em 10 minutos.
 *
 * O que este arquivo fixa:
 *   (1) aprovado + 'divergente' → 'aprovado_sem_cobranca_gravada'; aprovado + 'inexistente' → 'aprovado_sem_pedido';
 *       os 5 parâmetros certos, origem 'reconciliacao', SEM aviso (nenhuma reserva de aviso);
 *   (2) a anotação NUNCA muda a resposta: a contagem `ignorados` é a mesma, o corpo é IDÊNTICO com a anotação
 *       funcionando, ausente (PGRST202), com erro ou lançando;
 *   (3) o que não é dinheiro sem registro NÃO anota: candidato ainda aguardando, pago normal, recusado.
 *
 * NENHUMA chamada real: `fetch` global bloqueado, banco em memória, token de mentira.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";
import { bancoDaChecagem } from "../_shared/checagem-da-chave-mp_fixtures.ts";
import { CHAVE_CIFRA_TESTE, CHAVE_SERVICE_ROLE_FALSA, registroMpDeTeste } from "../_shared/credenciais-mp_fixtures.ts";

globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const SEGREDO = "segredo-ficticio-da-conferencia-que-anota";
Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
Deno.env.set("MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE);
Deno.env.delete("MP_ACCESS_TOKEN");

const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const ORDER_ID = "ORDTST11CONFERENCIAANOTA4WC79335A68";

function requisicao() {
  return new Request("http://localhost/reconciliar-pagamentos", {
    method: "POST",
    headers: { "x-reconciliacao-secret": SEGREDO },
  });
}

type Cenario = {
  /** O que o MP diz da order do candidato. */
  order: Record<string, unknown>;
  /** O que `confirmar_pagamento` devolve. */
  resultado: string;
  /** Como a função de anotar responde. */
  anotar?: "nova" | "pgrst202" | "erro" | "lanca" | "ausente";
};

const APROVADA = { id: ORDER_ID, status: "processed", status_detail: "accredited", total_amount: "149.90", total_paid_amount: "149.90" };

async function rodar(c: Cenario) {
  const banco = await bancoDaChecagem({ registroMp: await registroMpDeTeste(), chaveDoClient: CHAVE_SERVICE_ROLE_FALSA });
  const anotacoes: Array<Record<string, unknown>> = [];
  const confirmacoes: Array<Record<string, unknown>> = [];
  const rpc = banco.supabase.rpc;
  banco.supabase.rpc = (nome: string, args: Record<string, unknown>) => {
    if (nome === "pagamentos_a_reconciliar") {
      return Promise.resolve({ data: [{ order_id: PEDIDO, gateway_payment_id: ORDER_ID }], error: null });
    }
    if (nome === "confirmar_pagamento") {
      confirmacoes.push(args);
      return Promise.resolve({ data: c.resultado, error: null });
    }
    if (nome === "anotar_pagamento_sem_registro") {
      anotacoes.push(args);
      if (c.anotar === "pgrst202") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "nao existe" } });
      if (c.anotar === "erro") return Promise.resolve({ data: null, error: { code: "23514", message: "check" } });
      if (c.anotar === "lanca") throw new Error("rpc lançou (dublê)");
      if (c.anotar === "ausente") return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: "nova", error: null });
    }
    return rpc(nome, args);
  };
  // A conferência de valor da rodada lê o total do pedido em `marketplace_orders`.
  const from = banco.supabase.from;
  banco.supabase.from = (tabela: string) => {
    const q = from(tabela);
    if (tabela === "marketplace_orders") {
      q.maybeSingle = () => Promise.resolve({ data: { total: "149.90", paid_at: null, payment_status: "aguardando", status: "pending" }, error: null });
    }
    return q;
  };
  const fetchImpl = (url: string | URL): Promise<Response> => {
    const u = new URL(String(url));
    if (u.pathname.startsWith("/v1/orders/")) return Promise.resolve(new Response(JSON.stringify(c.order), { status: 200 }));
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  const logs: string[] = [];
  const reais = { log: console.log, warn: console.warn, error: console.error };
  const guardar = (...a: unknown[]) => {
    logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x) ?? String(x))).join(" "));
  };
  console.log = guardar;
  console.warn = guardar;
  console.error = guardar;
  try {
    const resposta = await handler(requisicao(), {
      supabase: banco.supabase,
      fetchImpl,
      enviarPush: () => Promise.resolve(),
      enviarComprovante: () => Promise.resolve(),
      enviarAvisoAtrasado: () => Promise.resolve(),
      enviarPushContado: () => Promise.resolve(1),
      vendedorId: "123456",
      checagemDaChave: { desligada: true },
      varredura: { desligada: true },
    });
    return { status: resposta.status, corpo: await resposta.json(), anotacoes, confirmacoes, banco, logs };
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

// ── (1) o que anota ──────────────────────────────────────────────────────

Deno.test("(1) aprovado + 'divergente': anota 'aprovado_sem_cobranca_gravada' (5 parâmetros, origem 'reconciliacao'), SEM aviso", async () => {
  const r = await rodar({ order: APROVADA, resultado: "divergente" });
  assertEquals(r.confirmacoes.length, 1, "o caminho chegou à RPC de confirmação");
  assertEquals(r.anotacoes, [{
    p_tipo: "aprovado_sem_cobranca_gravada",
    p_pedido_id: PEDIDO,
    p_mp_id: ORDER_ID,
    p_valor: "149.90",
    p_origem: "reconciliacao",
  }]);
  assertEquals(r.banco.rpcs.filter((x) => x.nome.includes("aviso")), [], "a conferência não avisa: o aviso é da varredura e do webhook");
  assertEquals(r.corpo.ignorados, 1);
  assertEquals(r.corpo.confirmados, 0);
  assertEquals(r.corpo.falhas, 0);
});

Deno.test("(1) aprovado + 'inexistente': anota 'aprovado_sem_pedido'", async () => {
  const r = await rodar({ order: APROVADA, resultado: "inexistente" });
  assertEquals(r.anotacoes.map((a) => a.p_tipo), ["aprovado_sem_pedido"]);
  assertEquals(r.anotacoes[0].p_origem, "reconciliacao");
  assertEquals(r.corpo.ignorados, 1);
});

Deno.test("(1) o log do 'candidato não bate' continua igual (a anotação soma ao log, não o troca)", async () => {
  const r = await rodar({ order: APROVADA, resultado: "divergente" });
  assert(r.logs.some((l) => l.includes("candidato não bate com o pedido")));
});

// ── (2) NUNCA muda a resposta ────────────────────────────────────────────

Deno.test("(2) a resposta é IDÊNTICA com a anotação funcionando, ausente, com erro ou lançando", async () => {
  for (const resultado of ["divergente", "inexistente"]) {
    const base = await rodar({ order: APROVADA, resultado, anotar: "nova" });
    for (const anotar of ["pgrst202", "erro", "lanca", "ausente"] as const) {
      const r = await rodar({ order: APROVADA, resultado, anotar });
      assertEquals(r.status, base.status, `${resultado}/${anotar}`);
      assertEquals(r.corpo, base.corpo, `${resultado}/${anotar}`);
      assertEquals(r.anotacoes.length, 1, "tentou anotar uma vez");
    }
  }
});

Deno.test("(2) a invariante `confirmados + ignorados + falhas === verificados` vale quando anota", async () => {
  for (const anotar of ["nova", "lanca", "pgrst202"] as const) {
    const { corpo } = await rodar({ order: APROVADA, resultado: "divergente", anotar });
    assertEquals(corpo.verificados, 1);
    assertEquals(corpo.confirmados + corpo.ignorados + corpo.falhas, corpo.verificados);
  }
});

Deno.test("(2) a anotação não leva dado da cliente: só tipo, pedido, cobrança, valor e origem", async () => {
  const r = await rodar({ order: { ...APROVADA, payer: { email: "pagadora@exemplo.com", identification: { number: "12345678900" } } }, resultado: "divergente" });
  assertEquals(Object.keys(r.anotacoes[0]).sort(), ["p_mp_id", "p_origem", "p_pedido_id", "p_tipo", "p_valor"]);
  const todo = JSON.stringify(r.anotacoes) + r.logs.join("\n");
  assert(!todo.includes("pagadora@exemplo.com") && !todo.includes("12345678900"));
});

// ── (3) o que NÃO anota ──────────────────────────────────────────────────

Deno.test("(3) pago normal (a RPC confirmou): não anota", async () => {
  const r = await rodar({ order: APROVADA, resultado: "pago" });
  assertEquals(r.anotacoes, []);
  assertEquals(r.corpo.confirmados, 1);
});

Deno.test("(3) a RPC devolve 'ignorado' ou 'ja_pago': não anota (a conferência só anota divergente e inexistente)", async () => {
  for (const resultado of ["ignorado", "ja_pago", "ja_estornado"]) {
    const r = await rodar({ order: APROVADA, resultado });
    assertEquals(r.anotacoes, [], resultado);
  }
});

Deno.test("(3) candidato ainda aguardando o Pix, mesmo com a RPC devolvendo 'divergente': não anota (não é dinheiro recebido)", async () => {
  const r = await rodar({
    order: { id: ORDER_ID, status: "action_required", status_detail: "waiting_transfer" },
    resultado: "divergente",
  });
  assertEquals(r.anotacoes, []);
  assertEquals(r.corpo.ignorados, 1);
});

Deno.test("(3) recusado com 'divergente': não anota", async () => {
  const r = await rodar({ order: { id: ORDER_ID, status: "failed", status_detail: "failed" }, resultado: "divergente" });
  assertEquals(r.anotacoes, []);
});
