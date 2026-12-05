// @ts-nocheck
/**
 * Auditoria defensiva (LOTE-708, 29/11/2026): no ramo PIX, `email` e
 * `documento` do corpo iam CRUS para o `payer` do Mercado Pago — um objeto
 * virava "[object Object]", "\r\nBcc: ..." passava, e um documento de tipo "RG"
 * com 5000 caracteres e campos extras chegava inteiro em `identification`. O
 * cartão já validava os dois (`normalizarDocumento`, `emailValido`).
 *
 * Agora o PIX aplica as MESMAS regras do cartão, antes de ler o banco ou
 * chamar o MP: e-mail presente e fora do formato → 400 "E-mail inválido.";
 * documento presente e que não é CPF (11) ou CNPJ (14) → 400; documento válido
 * vai NORMALIZADO (só `type` e `number`, só dígitos). O e-mail do pagador é o
 * primeiro VÁLIDO da corrente corpo → pedido gravado → sessão → fallback — a
 * mesma do cartão (um `customer_data.email` torto também não vai mais cru).
 * O site não manda estes campos no PIX (PagamentoOnline.tsx envia só
 * `{orderId, metodo}`); o caminho dele é o controle.
 *
 * Banco e Mercado Pago são locais e falsos; nenhuma cobrança real é criada.
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const COMPRADOR = "c1111111-1111-4111-8111-111111111111";
const PEDIDO = "a1111111-1111-4111-8111-111111111111";

function pedido(customerData: unknown = { email: "comprador@example.com" }): Record<string, unknown> {
  return {
    id: PEDIDO,
    total: 149.9,
    user_id: COMPRADOR,
    status: "pending",
    payment_status: "aguardando",
    payment_method: "online",
    gateway_payment_id: null,
    tentativas_de_pagamento: 0,
    expires_at: "2099-01-01T00:00:00.000Z",
    customer_data: customerData,
  };
}

/** Mesmo dublê de index_pedido_cobrado_e_o_solicitado_test.ts, com 1 linha. */
function banco(linha: Record<string, unknown>) {
  const leituras = { pedidos: 0 };
  return {
    leituras,
    cliente: {
      from(tabela: string) {
        if (tabela === "store_config") {
          return {
            select: (colunas: string) => ({
              limit: () => ({
                maybeSingle: async () => ({
                  data: colunas === "pagamento_online" ? { pagamento_online: true } : null,
                  error: null,
                }),
              }),
            }),
          };
        }
        assertEquals(tabela, "marketplace_orders");
        leituras.pedidos++;
        const filtros: Array<(l: Record<string, unknown>) => boolean> = [];
        let colunas = "";
        let valores: Record<string, unknown> | undefined;
        const consulta = {
          select(selecao: string) {
            colunas = selecao;
            return consulta;
          },
          update(mudancas: Record<string, unknown>) {
            valores = mudancas;
            return consulta;
          },
          eq(campo: string, valor: unknown) {
            filtros.push((l) => Reflect.get(l, campo) === valor);
            return consulta;
          },
          neq(campo: string, valor: unknown) {
            filtros.push((l) => Reflect.get(l, campo) !== valor);
            return consulta;
          },
          is(campo: string, valor: unknown) {
            filtros.push((l) => Reflect.get(l, campo) === valor);
            return consulta;
          },
          maybeSingle() {
            if (!filtros.every((f) => f(linha))) return Promise.resolve({ data: null, error: null });
            if (valores) Object.assign(linha, valores);
            const selecionadas = new Set(colunas.split(",").map((c) => c.trim()));
            return Promise.resolve({
              data: Object.fromEntries(Object.entries(linha).filter(([c]) => selecionadas.has(c))),
              error: null,
            });
          },
        };
        return consulta;
      },
    },
  };
}

async function pedirPix(extra: Record<string, unknown>, opcoes: { customerData?: unknown; tokenComEmail?: string } = {}) {
  const b = banco(pedido(opcoes.customerData));
  const enviadas: Array<Record<string, unknown>> = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    assertEquals(String(input), "https://api.mercadopago.com/v1/orders");
    const corpo = JSON.parse(String(init?.body));
    enviadas.push(corpo);
    return new Response(
      JSON.stringify({
        id: "ORDPIX1",
        external_reference: corpo.external_reference,
        total_amount: corpo.total_amount,
        status: "action_required",
        status_detail: "waiting_transfer",
        transactions: {
          payments: [{ id: "PAY-1", payment_method: { id: "pix", type: "bank_transfer", qr_code: "QR-1" } }],
        },
      }),
      { status: 201 },
    );
  };
  const claims: Record<string, unknown> = { sub: COMPRADOR };
  if (opcoes.tokenComEmail) claims.email = opcoes.tokenComEmail;
  const token = `cabecalho.${btoa(JSON.stringify(claims))}.assinatura`;
  const resposta = await handler(
    new Request("http://localhost/criar-pagamento", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: token },
      body: JSON.stringify({ orderId: PEDIDO, metodo: "pix", ...extra }),
    }),
    {
      supabase: b.cliente,
      fetchImpl,
      credenciaisMp: { origem: "lojista", token: "TOKEN-FALSO", segredoWebhook: "WEBHOOK-FALSO", publicKey: "PUBLICA-FALSA" },
    },
  );
  return { resposta, corpo: await resposta.json(), enviadas, leituras: b.leituras };
}

// ─── recusas: nada lido, nada cobrado ────────────────────────────────────────

for (const [rotulo, email] of [
  ["objeto", { a: 1 }],
  ["lista", ["cliente@example.com"]],
  ["número", 42],
  ["com quebra de linha e Bcc", "cliente@example.com\r\nBcc: outro@example.com"],
  ["sem ponto no domínio", "cliente@localhost"],
  ["com 255 caracteres", `${"a".repeat(243)}@example.com`],
] as const) {
  Deno.test(`PIX com e-mail ${rotulo} no corpo: 400 'E-mail inválido.', sem ler o pedido nem chamar o MP`, async () => {
    const r = await pedirPix({ email });
    assertEquals(r.resposta.status, 400);
    assertEquals(r.corpo, { error: "E-mail inválido." });
    assertEquals(r.enviadas.length, 0);
    assertEquals(r.leituras.pedidos, 0);
  });
}

for (const [rotulo, documento] of [
  ["de tipo RG com 5000 caracteres", { type: "RG", number: "9".repeat(5000) }],
  ["CPF com 5000 dígitos", { type: "CPF", number: "1".repeat(5000) }],
  ["CPF curto", { type: "CPF", number: "123" }],
  ["em texto solto", "12345678909"],
  ["lista", [{ type: "CPF", number: "12345678909" }]],
  ["objeto vazio", {}],
] as const) {
  Deno.test(`PIX com documento ${rotulo}: 400, sem ler o pedido nem chamar o MP`, async () => {
    const r = await pedirPix({ documento });
    assertEquals(r.resposta.status, 400);
    assertEquals(r.corpo, { error: "Informe um CPF ou CNPJ válido." });
    assertEquals(r.enviadas.length, 0);
    assertEquals(r.leituras.pedidos, 0);
  });
}

// ─── o que chega ao MP ───────────────────────────────────────────────────────

Deno.test("PIX com documento válido, mascarado e com campos extras: vai NORMALIZADO, só type e number", async () => {
  const r = await pedirPix({
    documento: { type: "CPF", number: "123.456.789-09", nome: "x", "<script>": "y" },
  });
  assertEquals(r.resposta.status, 200);
  assertEquals(r.enviadas.length, 1);
  assertEquals(r.enviadas[0].payer.identification, { type: "CPF", number: "12345678909" });
});

Deno.test("CONTROLE (o corpo que o site manda): sem email/documento, o pagador é o e-mail gravado no pedido e não há identification", async () => {
  const r = await pedirPix({});
  assertEquals(r.resposta.status, 200);
  assertEquals(r.enviadas[0].payer.email, "comprador@example.com");
  assertEquals("identification" in r.enviadas[0].payer, false);
});

Deno.test("e-mail válido no corpo continua valendo (mesma regra do cartão); vazio e null caem para o gravado", async () => {
  assertEquals((await pedirPix({ email: "outro@example.com" })).enviadas[0].payer.email, "outro@example.com");
  assertEquals((await pedirPix({ email: "" })).enviadas[0].payer.email, "comprador@example.com");
  assertEquals((await pedirPix({ email: null, documento: null })).enviadas[0].payer.email, "comprador@example.com");
});

Deno.test("e-mail GRAVADO torto (objeto) não vai cru: cai para o da sessão, e sem ele para o fallback — nunca '[object Object]'", async () => {
  const comSessao = await pedirPix({}, { customerData: { email: { a: 1 } }, tokenComEmail: "sessao@example.com" });
  assertEquals(comSessao.enviadas[0].payer.email, "sessao@example.com");
  const semSessao = await pedirPix({}, { customerData: { email: { a: 1 } } });
  assertEquals(semSessao.enviadas[0].payer.email, "sem-email@ikcous.com.br");
});
