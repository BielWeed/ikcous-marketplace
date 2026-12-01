import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { enviarComprovantePedido } from "../_shared/comprovante.ts";
import { handler } from "./index.ts";

const ID = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const PEDIDO = {
  id: ID,
  user_id: "cliente",
  status: "cancelled",
  payment_status: "pago",
  payment_method: "online",
  canal: "online",
  customer_data: { email: "cliente@example.org" },
  total: 100,
};

Deno.test("pedido pago mas cancelado não reserva nem envia, e responde pedido_cancelado", async () => {
  const rpcs: string[] = [];
  const enviados: string[] = [];
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: PEDIDO.user_id } }, error: null }) },
    from(tabela: string) {
      return {
        select(colunas: string) {
          if (tabela === "marketplace_order_items") {
            return { eq: async () => ({ data: [], error: null }) };
          }
          if (tabela === "store_config") {
            return { limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) };
          }
          assertEquals(tabela, "marketplace_orders");
          const linha = new Map(Object.entries(PEDIDO));
          return {
            eq: () => ({
              maybeSingle: async () => ({
                data: Object.fromEntries(colunas.split(",").map((c) => [c.trim(), linha.get(c.trim())])),
                error: null,
              }),
            }),
          };
        },
      };
    },
    rpc: async (nome: string) => {
      rpcs.push(nome);
      return { data: true, error: null };
    },
  };

  const resposta = await handler(
    new Request("http://localhost/send-order-confirmation", {
      method: "POST",
      headers: { Authorization: "Bearer sessao-ficticia", "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: ID }),
    }),
    {
      supabase: supabase as never,
      enviarComprovante: (args) =>
        enviarComprovantePedido({
          ...args,
          deps: {
            resolverRemetente: async () => ({
              origem: "ambiente", usuario: "loja@example.org", senha: "ficticia", motivo: null, reserva: null,
            }),
            enviarEmail: async ({ para }) => { enviados.push(para); },
          },
        }),
    },
  );
  assertEquals({
    status: resposta.status,
    corpo: await resposta.json(),
    rpcs,
    enviados,
  }, { status: 200, corpo: { ok: false, motivo: "pedido_cancelado" }, rpcs: [], enviados: [] });
});
