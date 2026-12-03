// lote-792: o cron chama os avisos do pedido de visitante (push à lojista
// perto das 72 h, e-mail à cliente no cancelamento) no fim da rodada. Aqui só
// o que é do CRON: duas rodadas seguidas dão 1 push e 1 e-mail, e a falha do
// passo não derruba a conferência de pagamento. A regra em si é provada em
// `_shared/aviso-visitante-vence_test.ts`. Banco, push e e-mail são falsos.
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler } from "./index.ts";

const SEGREDO = "segredo-ficticio-do-cron";
const BANCO = "https://banco.example.org";
// 30/11/2026, 12:00 em São Paulo: horário comercial.
const AGORA = Date.parse("2026-11-30T15:00:00Z");
const HORA = 60 * 60 * 1000;

function bancoFalso(opcoes: { falhaNosVisitantes?: boolean } = {}) {
  const avisos = new Map<string, boolean>();
  const supabase = createClient(BANCO, "chave-ficticia", {
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.origin !== BANCO) throw new Error(`chamada real recusada: ${url.origin}`);
        const { pathname, searchParams: filtros } = url;
        // A consulta do pedido perto de vencer (a única com o `or` dos prazos de visitante e de conta).
        if (pathname === "/rest/v1/marketplace_orders" && filtros.getAll("or").some((o) => o.includes("and(user_id.is.null,"))) {
          if (opcoes.falhaNosVisitantes) return Response.json({ code: "57014" }, { status: 500 });
          return Response.json([{
            id: "vence-0001",
            customer_name: "Ana Souza",
            created_at: new Date(AGORA - 50 * HORA).toISOString(),
          }]);
        }
        if (pathname === "/rest/v1/marketplace_order_history" && filtros.get("notes") === "eq.visitante_sem_confirmacao_72h") {
          if (opcoes.falhaNosVisitantes) return Response.json({ code: "57014" }, { status: 500 });
          return Response.json([{ order_id: "cancelado-0002", created_at: new Date(AGORA - HORA).toISOString() }]);
        }
        if (pathname === "/rest/v1/marketplace_orders" && filtros.get("id") === "in.(cancelado-0002)") {
          return Response.json([{
            id: "cancelado-0002",
            customer_name: "Bia",
            status: "cancelled",
            email: "bia@example.org",
          }]);
        }
        if (pathname === "/rest/v1/store_config") return Response.json([{ store_name: "Loja Fictícia" }]);
        if (pathname.endsWith("/reservar_aviso_ao_lojista")) {
          const { p_chave: chave } = JSON.parse(String(init?.body));
          if (avisos.get(chave) === true) return Response.json("enviado");
          if (avisos.has(chave)) return Response.json("em_envio");
          avisos.set(chave, false);
          return Response.json("reservado");
        }
        if (pathname.endsWith("/confirmar_aviso_ao_lojista")) {
          const { p_chave: chave } = JSON.parse(String(init?.body));
          avisos.set(chave, true);
          return Response.json(true);
        }
        if (pathname.endsWith("/liberar_aviso_ao_lojista")) {
          const { p_chave: chave } = JSON.parse(String(init?.body));
          return Response.json(avisos.delete(chave));
        }
        // As outras filas do cron, vazias.
        return Response.json([]);
      },
    },
  });
  return { supabase, avisos };
}

async function rodada(banco: ReturnType<typeof bancoFalso>) {
  const anterior = Deno.env.get("RECONCILIACAO_SECRET");
  Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
  const pushes: string[] = [];
  const emails: string[] = [];
  try {
    const resposta = await handler(new Request("http://localhost/reconciliar-pagamentos", {
      method: "POST",
      headers: { "x-reconciliacao-secret": SEGREDO },
    }), {
      supabase: banco.supabase,
      agora: () => AGORA,
      vendedorId: null,
      fetchImpl: () => Promise.reject(new Error("não deveria chamar o Mercado Pago")),
      enviarComprovante: () => Promise.reject(new Error("não deveria mandar comprovante")),
      enviarAvisoAtrasado: () => Promise.reject(new Error("não deveria mandar e-mail de atraso")),
      enviarPushContado: async ({ aviso }) => {
        pushes.push(aviso.title);
        return 1;
      },
      avisoDoVisitante: {
        resolverRemetente: async () => ({
          origem: "ambiente",
          usuario: "loja@example.org",
          senha: "senha-ficticia",
          motivo: null,
          reserva: null,
        }),
        enviarEmail: async ({ assunto }) => {
          emails.push(assunto);
          return { origem: "ambiente" };
        },
      },
    });
    return { status: resposta.status, corpo: await resposta.json(), pushes, emails };
  } finally {
    if (anterior === undefined) Deno.env.delete("RECONCILIACAO_SECRET");
    else Deno.env.set("RECONCILIACAO_SECRET", anterior);
  }
}

Deno.test("cron: duas rodadas seguidas dão 1 push à lojista e 1 e-mail à cliente", async () => {
  const banco = bancoFalso();
  const primeira = await rodada(banco);
  const segunda = await rodada(banco);
  assertEquals(primeira.status, 200);
  assertEquals(primeira.pushes, ["Pedido perto de vencer"]);
  assertEquals(primeira.emails, ["Pedido #O-0002 cancelado · Loja Fictícia"]);
  assertEquals(segunda.pushes, []);
  assertEquals(segunda.emails, []);
  assertEquals([...banco.avisos.entries()].sort(), [
    ["cliente_cancelado_72h:cancelado-0002", true],
    ["visitante_vence:vence-0001", true],
  ]);
});

Deno.test("cron: banco fora do ar nos avisos de visitante não derruba a rodada", async () => {
  const controle = await rodada(bancoFalso());
  const r = await rodada(bancoFalso({ falhaNosVisitantes: true }));
  assertEquals(r.status, 200);
  assertEquals(r.corpo.ok, true);
  // As etapas da conferência saem iguais às de uma rodada sem a falha.
  assertEquals(r.corpo.etapas, controle.corpo.etapas);
  assertEquals(r.pushes, []);
  assertEquals(r.emails, []);
});
