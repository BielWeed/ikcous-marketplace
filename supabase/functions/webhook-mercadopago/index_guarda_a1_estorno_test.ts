/**
 * Hardening da guarda A1 de estorno no webhook-mercadopago.
 *
 * Sem refund concluído no ledger (`refunds: []`, `processing` ou `rejected`),
 * um pedido NUNCA confirmado no banco (`paid_at === null` e `payment_status`
 * fora de `pago`/`pago_apos_expirar`/`estornado`) NÃO pode cair no
 * `confirmar_pagamento('estornado')` legado em NENHUM `status` (`cancelled`,
 * `processing`, `shipping`, `delivered`, `new`, `pending`). A resposta precisa
 * ser HTTP 500 ("Estorno ainda não confirmado no ledger.") para manter o
 * evento na fila do Mercado Pago até o refund ficar terminal e ser concluído
 * atomicamente pelo ledger (`registrar_estorno_externo_do_mp` / `concluir_estorno`).
 *
 * Controles preservados:
 *  - `pending` + `estornado` + `paid_at: null` -> HTTP 500 (reserva não fechada);
 *  - `delivered` + `pago`/`pago_apos_expirar`/`estornado` + `paid_at: null` -> HTTP 200 (L3a-R2-W1);
 *  - `paid_at` ausente (`undefined`) -> não ativa A1 (estrito `=== null`, M15/REV1);
 *  - cobrança órfã (`corpoConfiavelParaEstorno === null`) -> HTTP 200 (W-orfa).
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const SEGREDO = "segredo-webhook-guarda-a1";
const UUID_PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const ID_ORDER_GRAVADA = "ORDA1GRAVADA000000000000000001";
const ID_ORDER_ORFA = "ORDA1ORFA000000000000000000002";
const ID_PAGAMENTO_CLASSICO = "999888777";
const ERRO_A1 = "Estorno ainda não confirmado no ledger.";

type Linha = Record<string, unknown>;
type Filtro = { tipo: "eq" | "is"; coluna: string; valor: unknown };

async function comAmbiente<T>(fn: () => Promise<T>): Promise<T> {
  const chaves = ["MP_WEBHOOK_SECRET", "MP_ACCESS_TOKEN"] as const;
  const anteriores = chaves.map((k) => [k, Deno.env.get(k)] as const);
  Deno.env.set("MP_WEBHOOK_SECRET", SEGREDO);
  Deno.env.set("MP_ACCESS_TOKEN", "token-de-teste-guarda-a1");
  try {
    return await fn();
  } finally {
    for (const [k, v] of anteriores) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
}

async function semLogs<T>(fn: () => Promise<T>): Promise<T> {
  const reais = { log: console.log, warn: console.warn, error: console.error };
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

async function assinar(dataId: string, ts: number, xRequestId: string): Promise<string> {
  const manifesto = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const chave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SEGREDO),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const assinado = await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(manifesto));
  return Array.from(new Uint8Array(assinado))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function notificacao(dataId: string, tipo: "order" | "payment"): Promise<Request> {
  const ts = Math.floor(Date.now() / 1000);
  const requestId = "req-guarda-a1";
  const v1 = await assinar(dataId, ts, requestId);
  return new Request("http://localhost/webhook-mercadopago", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-signature": `ts=${ts},v1=${v1}`,
      "x-request-id": requestId,
    },
    body: JSON.stringify({ type: tipo, data: { id: dataId } }),
  });
}

function fetchDoMp(rotas: {
  pagamento?: { status?: number; corpo: Record<string, unknown> };
  order?: { status?: number; corpo: Record<string, unknown> };
}) {
  const urls: string[] = [];
  const fn = (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    urls.push(u);
    const rota = u.includes("/v1/payments/")
      ? rotas.pagamento
      : u.includes("/v1/orders/")
        ? rotas.order
        : undefined;
    if (!rota) {
      return Promise.resolve(new Response(JSON.stringify({ message: "fora do roteiro" }), { status: 404 }));
    }
    return Promise.resolve(new Response(JSON.stringify(rota.corpo), { status: rota.status ?? 200 }));
  };
  return { fn: fn as typeof fetch, urls };
}

function casa(linha: Linha, filtros: Filtro[]): boolean {
  return filtros.every((f) => {
    const atual = Reflect.get(linha, f.coluna);
    return f.tipo === "is" ? (atual ?? null) === f.valor : atual === f.valor;
  });
}

function projetar(linha: Linha, colunas: string): Linha {
  if (colunas.trim() === "*") return { ...linha };
  const pedidas = new Set(colunas.split(",").map((c) => c.trim()).filter((c) => c.length > 0));
  return Object.fromEntries(Object.entries(linha).filter(([chave]) => pedidas.has(chave)));
}

function orderEstornada(
  id: string,
  refunds: Array<{ id: string; amount: string; status: string }>,
): Record<string, unknown> {
  return {
    id,
    external_reference: UUID_PEDIDO,
    status: "refunded",
    status_detail: "refunded",
    total_amount: "100.00",
    total_paid_amount: "100.00",
    transactions: {
      payments: [{ id: "PAY-A1", amount: "100.00", status: "refunded", payment_method: { type: "credit_card" } }],
      refunds,
    },
  };
}

function pagamentoEstornado(
  id: string,
  refunds: Array<{ id: string; amount: number; status: string }> = [],
): Record<string, unknown> {
  return {
    id: Number(id),
    external_reference: UUID_PEDIDO,
    status: "refunded",
    status_detail: "refunded",
    transaction_amount: 100,
    refunds,
  };
}

function bancoFalso(opts: {
  pedido: Linha;
  ledger?: Linha[];
  resultadoConfirmar?: string;
  aoRegistrarExterno?: (args: Record<string, unknown>, pedido: Linha, ledger: Linha[]) => Record<string, unknown>;
  aoConcluirEstorno?: (args: Record<string, unknown>, pedido: Linha, ledger: Linha[]) => Record<string, unknown>;
}) {
  const pedidos = [opts.pedido];
  const ledger = opts.ledger ?? [];
  const chamadasRpc: Array<{ nome: string; args: Record<string, unknown> }> = [];

  const tabelaDe = (nome: string): Linha[] => {
    if (nome === "marketplace_orders") return pedidos;
    if (nome === "order_refunds") return ledger;
    throw new Error(`tabela inesperada: ${nome}`);
  };

  const rpc = (nome: string, args: Record<string, unknown>) => {
    chamadasRpc.push({ nome, args });
    if (nome === "confirmar_pagamento") {
      return Promise.resolve({ data: opts.resultadoConfirmar ?? "estornado", error: null });
    }
    if (nome === "registrar_estorno_externo_do_mp") {
      const retorno = opts.aoRegistrarExterno
        ? opts.aoRegistrarExterno(args, opts.pedido, ledger)
        : { resultado: "inserido", aviso: null, valor_estornado: Number(args.p_valor ?? 0) };
      return Promise.resolve({ data: retorno, error: null });
    }
    if (nome === "concluir_estorno") {
      const retorno = opts.aoConcluirEstorno
        ? opts.aoConcluirEstorno(args, opts.pedido, ledger)
        : { concluido: true, ja_concluida: false, valor_estornado: opts.pedido.valor_estornado };
      return Promise.resolve({ data: retorno, error: null });
    }
    throw new Error(`rpc inesperada: ${nome}`);
  };

  const from = (tabela: string) => {
    if (tabela === "app_settings") {
      return {
        select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }),
      };
    }
    const linhas = tabelaDe(tabela);
    return {
      select(colunas: string) {
        const filtros: Filtro[] = [];
        const cadeia = {
          eq(coluna: string, valor: unknown) {
            filtros.push({ tipo: "eq", coluna, valor });
            return cadeia;
          },
          is(coluna: string, valor: null) {
            filtros.push({ tipo: "is", coluna, valor });
            return cadeia;
          },
          maybeSingle() {
            const achada = linhas.find((l) => casa(l, filtros)) ?? null;
            return Promise.resolve({ data: achada ? projetar(achada, colunas) : null, error: null });
          },
          then(resolveu: (v: unknown) => unknown, rejeitou: (e: unknown) => unknown) {
            const copia = linhas.filter((l) => casa(l, filtros)).map((l) => projetar(l, colunas));
            return Promise.resolve({ data: copia, error: null }).then(resolveu, rejeitou);
          },
        };
        return cadeia;
      },
    };
  };

  return {
    supabase: { rpc, from },
    chamadasRpc,
    rpcsDe: (nome: string) => chamadasRpc.filter((c) => c.nome === nome),
  };
}

const semEfeitos = {
  enviarPush: async () => {},
  enviarComprovante: async () => {},
  enviarAvisoAtrasado: async () => {},
  enviarPushContado: () => Promise.resolve(1),
  dormir: () => Promise.resolve(),
};

// ═══ 1. cancelled + expirado + paid_at: null (rota order e rota payment com ORD) ═══

const cenariosRefundNaoTerminal: Array<{
  rotulo: string;
  refunds: Array<{ id: string; amount: string; status: string }>;
}> = [
  { rotulo: "refunds vazio", refunds: [] },
  { rotulo: "refund em processamento", refunds: [{ id: "REF-PROC", amount: "100.00", status: "processing" }] },
  { rotulo: "refund rejeitado", refunds: [{ id: "REF-REJ", amount: "100.00", status: "rejected" }] },
];

for (const cenario of cenariosRefundNaoTerminal) {
  Deno.test(`A1 hardening (rota order): cancelled + expirado + paid_at null com ${cenario.rotulo} -> 500 e 0 confirmar_pagamento`, async () => {
    await comAmbiente(async () => {
      const pedido: Linha = {
        id: UUID_PEDIDO,
        gateway_payment_id: ID_ORDER_GRAVADA,
        total: 100,
        total_amount: 100,
        valor_estornado: 0,
        payment_status: "expirado",
        paid_at: null,
        status: "cancelled",
      };
      const banco = bancoFalso({ pedido });
      const mp = fetchDoMp({ order: { corpo: orderEstornada(ID_ORDER_GRAVADA, cenario.refunds) } });

      const req = await notificacao(ID_ORDER_GRAVADA, "order");

      const resposta = await semLogs(() =>
        handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
      );

      assertEquals(resposta.status, 500);
      assertEquals((await resposta.json()).error, ERRO_A1);
      assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
      assertEquals(banco.rpcsDe("registrar_estorno_externo_do_mp"), []);
      assertEquals(pedido.payment_status, "expirado");
      assertEquals(pedido.paid_at, null);
    });
  });

  Deno.test(`A1 hardening (rota payment com ORD gravado): cancelled + expirado + paid_at null com ${cenario.rotulo} -> 500 e 0 confirmar_pagamento`, async () => {
    await comAmbiente(async () => {
      const pedido: Linha = {
        id: UUID_PEDIDO,
        gateway_payment_id: ID_ORDER_GRAVADA,
        total: 100,
        total_amount: 100,
        valor_estornado: 0,
        payment_status: "expirado",
        paid_at: null,
        status: "cancelled",
      };
      const banco = bancoFalso({ pedido });
      const mp = fetchDoMp({
        pagamento: { corpo: pagamentoEstornado(ID_PAGAMENTO_CLASSICO, []) },
        order: { corpo: orderEstornada(ID_ORDER_GRAVADA, cenario.refunds) },
      });
      const req = await notificacao(ID_PAGAMENTO_CLASSICO, "payment");

      const resposta = await semLogs(() =>
        handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
      );

      assertEquals(resposta.status, 500);
      assertEquals((await resposta.json()).error, ERRO_A1);
      assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
      assertEquals(banco.rpcsDe("registrar_estorno_externo_do_mp"), []);
      assertEquals(pedido.payment_status, "expirado");
      assertEquals(pedido.paid_at, null);
    });
  });
}

// Borda extra: rota payment clássica (gateway_payment_id clássico = id da resposta do MP)
Deno.test("A1 hardening (rota payment clássica): cancelled + expirado + paid_at null com refunds vazio -> 500 e 0 confirmar_pagamento", async () => {
  await comAmbiente(async () => {
    const pedido: Linha = {
      id: UUID_PEDIDO,
      gateway_payment_id: ID_PAGAMENTO_CLASSICO,
      total: 100,
      total_amount: 100,
      valor_estornado: 0,
      payment_status: "expirado",
      paid_at: null,
      status: "cancelled",
    };
    const banco = bancoFalso({ pedido });
    const mp = fetchDoMp({ pagamento: { corpo: pagamentoEstornado(ID_PAGAMENTO_CLASSICO, []) } });
    const req = await notificacao(ID_PAGAMENTO_CLASSICO, "payment");

    const resposta = await semLogs(() =>
      handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
    );

    assertEquals(resposta.status, 500);
    assertEquals((await resposta.json()).error, ERRO_A1);
    assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
    assertEquals(pedido.payment_status, "expirado");
    assertEquals(pedido.paid_at, null);
  });
});

// ═══ 2. cancelled + aguardando + paid_at: null + refunds vazio ═══

for (const rota of ["order", "payment"] as const) {
  Deno.test(`A1 hardening (rota ${rota}): cancelled + aguardando + paid_at null com refunds vazio -> 500 e 0 confirmar_pagamento`, async () => {
    await comAmbiente(async () => {
      const pedido: Linha = {
        id: UUID_PEDIDO,
        gateway_payment_id: ID_ORDER_GRAVADA,
        total: 100,
        total_amount: 100,
        valor_estornado: 0,
        payment_status: "aguardando",
        paid_at: null,
        status: "cancelled",
      };
      const banco = bancoFalso({ pedido });
      const mp = fetchDoMp({
        pagamento: { corpo: pagamentoEstornado(ID_PAGAMENTO_CLASSICO, []) },
        order: { corpo: orderEstornada(ID_ORDER_GRAVADA, []) },
      });
      const req = await notificacao(rota === "order" ? ID_ORDER_GRAVADA : ID_PAGAMENTO_CLASSICO, rota);

      const resposta = await semLogs(() =>
        handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
      );

      assertEquals(resposta.status, 500);
      assertEquals((await resposta.json()).error, ERRO_A1);
      assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
      assertEquals(pedido.payment_status, "aguardando");
      assertEquals(pedido.paid_at, null);
    });
  });
}

// ═══ 3. processing / shipping / delivered / new + aguardando + paid_at: null ═══

for (const statusPedido of ["processing", "shipping", "delivered", "new"] as const) {
  for (const cenario of [
    { rotulo: "refunds vazio", refunds: [] as Array<{ id: string; amount: string; status: string }> },
    { rotulo: "refund rejeitado", refunds: [{ id: "REF-REJ", amount: "100.00", status: "rejected" }] },
  ]) {
    Deno.test(`A1 hardening: ${statusPedido} + aguardando + paid_at null com ${cenario.rotulo} -> 500 e 0 confirmar_pagamento`, async () => {
      await comAmbiente(async () => {
        const pedido: Linha = {
          id: UUID_PEDIDO,
          gateway_payment_id: ID_ORDER_GRAVADA,
          total: 100,
          total_amount: 100,
          valor_estornado: 0,
          payment_status: "aguardando",
          paid_at: null,
          status: statusPedido,
        };
        const banco = bancoFalso({ pedido });
        const mp = fetchDoMp({ order: { corpo: orderEstornada(ID_ORDER_GRAVADA, cenario.refunds) } });
        const req = await notificacao(ID_ORDER_GRAVADA, "order");

        const resposta = await semLogs(() =>
          handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
        );

        assertEquals(resposta.status, 500);
        assertEquals((await resposta.json()).error, ERRO_A1);
        assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
        assertEquals(pedido.payment_status, "aguardando");
        assertEquals(pedido.paid_at, null);
      });
    });
  }
}

// Borda extra: outro payment_status não confirmado (`recusado`) em `cancelled`
Deno.test("A1 hardening: cancelled + recusado + paid_at null com refunds vazio -> 500 e 0 confirmar_pagamento", async () => {
  await comAmbiente(async () => {
    const pedido: Linha = {
      id: UUID_PEDIDO,
      gateway_payment_id: ID_ORDER_GRAVADA,
      total: 100,
      total_amount: 100,
      valor_estornado: 0,
      payment_status: "recusado",
      paid_at: null,
      status: "cancelled",
    };
    const banco = bancoFalso({ pedido });
    const mp = fetchDoMp({ order: { corpo: orderEstornada(ID_ORDER_GRAVADA, []) } });
    const req = await notificacao(ID_ORDER_GRAVADA, "order");

    const resposta = await semLogs(() =>
      handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
    );

    assertEquals(resposta.status, 500);
    assertEquals((await resposta.json()).error, ERRO_A1);
    assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
  });
});

// ═══ 4. Replay quando o refund vira processed (externo e linha em_processamento) ═══

for (const origem of [
  { rotulo: "cancelled + expirado", status: "cancelled", paymentStatus: "expirado" },
  { rotulo: "processing + aguardando", status: "processing", paymentStatus: "aguardando" },
]) {
  Deno.test(`A1 hardening replay (registrar_estorno_externo_do_mp): ${origem.rotulo} vai de 500 (processing) para 200 estorno_tratado_pelo_ledger (processed)`, async () => {
    await comAmbiente(async () => {
      const pedido: Linha = {
        id: UUID_PEDIDO,
        gateway_payment_id: ID_ORDER_GRAVADA,
        total: 100,
        total_amount: 100,
        valor_estornado: 0,
        payment_status: origem.paymentStatus,
        paid_at: null,
        status: origem.status,
      };
      const banco = bancoFalso({
        pedido,
        aoRegistrarExterno: (args, p, ledger) => {
          const mpRefundId = String(args.p_mp_refund_id);
          if (ledger.some((l) => l.mp_refund_id === mpRefundId)) {
            return { resultado: "ja_registrado", aviso: null, valor_estornado: p.valor_estornado };
          }
          const valor = Number(args.p_valor);
          ledger.push({
            id: "REF-ROW-EXT-1",
            order_id: UUID_PEDIDO,
            amount: valor,
            status: "concluido",
            solicitado_por: "sistema",
            mp_refund_id: mpRefundId,
            mp_chargeback_id: null,
            mp_status: "refunded",
            tentativas: 1,
            concluido_em: "2026-12-02T22:00:00Z",
            created_at: "2026-12-02T22:00:00Z",
          });
          p.valor_estornado = Number(p.valor_estornado ?? 0) + valor;
          p.payment_status = "estornado";
          p.paid_at = "2026-12-02T22:00:00Z";
          return { resultado: "inserido", aviso: null, valor_estornado: p.valor_estornado };
        },
      });

      // Entrega 1: refund ainda em processamento -> 500, nada gravado
      const mp1 = fetchDoMp({
        order: { corpo: orderEstornada(ID_ORDER_GRAVADA, [{ id: "REF-EXT-1", amount: "100.00", status: "processing" }]) },
      });
      const r1 = await semLogs(async () =>
        handler(
          await notificacao(ID_ORDER_GRAVADA, "order"),
          { supabase: banco.supabase, fetchImpl: mp1.fn, ...semEfeitos } as never,
        )
      );
      assertEquals(r1.status, 500);
      assertEquals((await r1.json()).error, ERRO_A1);
      assertEquals(banco.rpcsDe("registrar_estorno_externo_do_mp"), []);
      assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
      assertEquals(pedido.paid_at, null);

      // Entrega 2 (replay): refund vira processed -> RPC externa grava paid_at + estornado -> 200
      const mp2 = fetchDoMp({
        order: { corpo: orderEstornada(ID_ORDER_GRAVADA, [{ id: "REF-EXT-1", amount: "100.00", status: "processed" }]) },
      });
      const r2 = await semLogs(async () =>
        handler(
          await notificacao(ID_ORDER_GRAVADA, "order"),
          { supabase: banco.supabase, fetchImpl: mp2.fn, ...semEfeitos } as never,
        )
      );
      assertEquals(r2.status, 200);
      assertEquals(await r2.json(), { ok: true, resultado: "estorno_tratado_pelo_ledger" });
      assertEquals(banco.rpcsDe("registrar_estorno_externo_do_mp").length, 1);
      assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
      assertEquals(pedido.payment_status, "estornado");
      assertEquals(pedido.paid_at, "2026-12-02T22:00:00Z");

      // Entrega 3 (reentrega idempotente): continua 200 sem duplicar RPC nem chamar confirmar_pagamento
      const r3 = await semLogs(async () =>
        handler(
          await notificacao(ID_ORDER_GRAVADA, "order"),
          { supabase: banco.supabase, fetchImpl: mp2.fn, ...semEfeitos } as never,
        )
      );
      assertEquals(r3.status, 200);
      assertEquals(await r3.json(), { ok: true, resultado: "estorno_tratado_pelo_ledger" });
      assertEquals(banco.rpcsDe("registrar_estorno_externo_do_mp").length, 1);
      assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
    });
  });
}

Deno.test("A1 hardening replay (concluir_estorno): linha em_processamento vai de 500 (processing) para 200 estorno_tratado_pelo_ledger (processed)", async () => {
  await comAmbiente(async () => {
    const pedido: Linha = {
      id: UUID_PEDIDO,
      gateway_payment_id: ID_ORDER_GRAVADA,
      total: 100,
      total_amount: 100,
      valor_estornado: 0,
      payment_status: "expirado",
      paid_at: null,
      status: "cancelled",
    };
    const linhaEmVoo: Linha = {
      id: "REF-LEDGER-1",
      order_id: UUID_PEDIDO,
      amount: 100,
      status: "em_processamento",
      solicitado_por: "admin",
      mp_refund_id: "REF-MP-1",
      mp_chargeback_id: null,
      mp_status: "processing",
      tentativas: 1,
      concluido_em: null,
      created_at: "2026-12-02T21:50:00Z",
    };
    const banco = bancoFalso({
      pedido,
      ledger: [linhaEmVoo],
      aoConcluirEstorno: (args, p, ledger) => {
        const alvo = ledger.find((l) => l.id === args.p_refund_id);
        if (alvo && alvo.status !== "concluido") {
          alvo.status = "concluido";
          alvo.mp_refund_id = args.p_mp_refund_id ?? alvo.mp_refund_id;
          alvo.concluido_em = "2026-12-02T22:05:00Z";
          p.valor_estornado = Number(p.valor_estornado ?? 0) + Number(alvo.amount);
          p.payment_status = "estornado";
          p.paid_at = "2026-12-02T22:05:00Z";
        }
        return {
          concluido: true,
          ja_concluida: false,
          valor_estornado: p.valor_estornado,
          payment_status: p.payment_status,
        };
      },
    });

    const mp1 = fetchDoMp({
      order: { corpo: orderEstornada(ID_ORDER_GRAVADA, [{ id: "REF-MP-1", amount: "100.00", status: "processing" }]) },
    });
    const r1 = await semLogs(async () =>
      handler(
        await notificacao(ID_ORDER_GRAVADA, "order"),
        { supabase: banco.supabase, fetchImpl: mp1.fn, ...semEfeitos } as never,
      )
    );
    assertEquals(r1.status, 500);
    assertEquals((await r1.json()).error, ERRO_A1);
    assertEquals(banco.rpcsDe("concluir_estorno"), []);
    assertEquals(banco.rpcsDe("confirmar_pagamento"), []);

    const mp2 = fetchDoMp({
      order: { corpo: orderEstornada(ID_ORDER_GRAVADA, [{ id: "REF-MP-1", amount: "100.00", status: "processed" }]) },
    });
    const r2 = await semLogs(async () =>
      handler(
        await notificacao(ID_ORDER_GRAVADA, "order"),
        { supabase: banco.supabase, fetchImpl: mp2.fn, ...semEfeitos } as never,
      )
    );
    assertEquals(r2.status, 200);
    assertEquals(await r2.json(), { ok: true, resultado: "estorno_tratado_pelo_ledger" });
    assertEquals(banco.rpcsDe("concluir_estorno").length, 1);
    assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
    assertEquals(pedido.payment_status, "estornado");
    assertEquals(pedido.paid_at, "2026-12-02T22:05:00Z");
  });
});

// ═══ 5. Controles preservados ═══

Deno.test("controle A1: pending + estornado + paid_at null continua 500 (reserva pending sem fechamento atômico)", async () => {
  await comAmbiente(async () => {
    const pedido: Linha = {
      id: UUID_PEDIDO,
      gateway_payment_id: ID_ORDER_GRAVADA,
      total: 100,
      total_amount: 100,
      valor_estornado: 100,
      payment_status: "estornado",
      paid_at: null,
      status: "pending",
    };
    const banco = bancoFalso({ pedido });
    const mp = fetchDoMp({ order: { corpo: orderEstornada(ID_ORDER_GRAVADA, []) } });
    const req = await notificacao(ID_ORDER_GRAVADA, "order");

    const resposta = await semLogs(() =>
      handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
    );

    assertEquals(resposta.status, 500);
    assertEquals((await resposta.json()).error, ERRO_A1);
    assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
  });
});

for (const estado of ["pago", "pago_apos_expirar", "estornado"] as const) {
  Deno.test(`controle L3a-R2-W1: delivered + ${estado} + paid_at null continua 200 estorno_tratado_pelo_ledger`, async () => {
    await comAmbiente(async () => {
      const pedido: Linha = {
        id: UUID_PEDIDO,
        gateway_payment_id: ID_ORDER_GRAVADA,
        total: 100,
        total_amount: 100,
        valor_estornado: 0,
        payment_status: estado,
        paid_at: null,
        status: "delivered",
      };
      const banco = bancoFalso({ pedido });
      const mp = fetchDoMp({
        order: { corpo: orderEstornada(ID_ORDER_GRAVADA, [{ id: "REF-PROC", amount: "100.00", status: "processing" }]) },
      });
      const req = await notificacao(ID_ORDER_GRAVADA, "order");

      const resposta = await semLogs(() =>
        handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
      );

      assertEquals(resposta.status, 200);
      assertEquals(await resposta.json(), { ok: true, resultado: "estorno_tratado_pelo_ledger" });
      assertEquals(banco.rpcsDe("confirmar_pagamento"), []);
    });
  });
}

Deno.test("controle estrito === null (M15/REV1): paid_at ausente (undefined) não ativa guarda A1", async () => {
  await comAmbiente(async () => {
    const pedido: Linha = {
      id: UUID_PEDIDO,
      gateway_payment_id: ID_ORDER_GRAVADA,
      total: 100,
      total_amount: null,
    };
    const banco = bancoFalso({ pedido, resultadoConfirmar: "estornado" });
    const mp = fetchDoMp({
      pagamento: { corpo: pagamentoEstornado(ID_PAGAMENTO_CLASSICO, []) },
      order: { corpo: orderEstornada(ID_ORDER_GRAVADA, []) },
    });
    const req = await notificacao(ID_PAGAMENTO_CLASSICO, "payment");

    const resposta = await semLogs(() =>
      handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
    );

    assertEquals(resposta.status, 200);
    assertEquals(banco.rpcsDe("confirmar_pagamento").length, 1);
    assertEquals(banco.rpcsDe("confirmar_pagamento")[0].args.p_payment_id, ID_ORDER_GRAVADA);
  });
});

Deno.test("controle W-orfa: cobrança órfã em cancelled + expirado + paid_at null continua 200 (sem loop 500)", async () => {
  await comAmbiente(async () => {
    const pedido: Linha = {
      id: UUID_PEDIDO,
      gateway_payment_id: ID_ORDER_GRAVADA,
      total: 100,
      total_amount: 100,
      valor_estornado: 0,
      payment_status: "expirado",
      paid_at: null,
      status: "cancelled",
    };
    const banco = bancoFalso({ pedido, resultadoConfirmar: "divergente" });
    const mp = fetchDoMp({ order: { corpo: orderEstornada(ID_ORDER_ORFA, []) } });
    const req = await notificacao(ID_ORDER_ORFA, "order");

    const resposta = await semLogs(() =>
      handler(req, { supabase: banco.supabase, fetchImpl: mp.fn, ...semEfeitos } as never)
    );

    assertEquals(resposta.status, 200);
    assertEquals(await resposta.json(), { ok: true, resultado: "divergente" });
  });
});
