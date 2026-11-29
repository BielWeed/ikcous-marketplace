import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler } from "./index.ts";

const SEGREDO = "segredo-ficticio-do-cron";
const AGORA = Date.parse("2026-11-29T12:00:00Z");

function pedido(id: string, paid_at = "2026-11-29T11:00:00Z", payment_status = "pago") {
  return { id, paid_at, payment_status, total: 100, total_amount: 100 };
}

async function rodar(
  pedidos: ReturnType<typeof pedido>[],
  avisosEnviados: string[] = [],
  opcoes: {
    falhaNoPush?: string;
    erroDaBuscaDeAvisos?: boolean;
    erroNaReserva?: string;
    entregueEmParalelo?: string;
    msGastosAntesDoReaviso?: number;
    msGastosPorEnvio?: number;
  } = {},
) {
  const anterior = Deno.env.get("RECONCILIACAO_SECRET");
  Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
  const chavesEnviadas = new Set(avisosEnviados);
  const reservasEmVoo = new Set<string>();
  const consultados: string[] = [];
  const reservas: string[] = [];
  const liberados: string[] = [];
  const tentados: string[] = [];
  const enviados: string[] = [];
  let agora = AGORA;
  try {
    // Usa o cliente e as RPCs do handler real; só o transporte e a entrega são simulados.
    const supabase = createClient("https://banco.example.org", "chave-ficticia", {
      global: {
        fetch: async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          const { pathname, searchParams: filtros } = url;
          if (pathname === "/rest/v1/marketplace_orders") {
            if (filtros.has("confirmation_email_sent_at")) return Response.json([]);
            const id = filtros.get("id");
            if (id) {
              consultados.push(id.slice(3));
              return Response.json(pedidos.filter((p) => id === `eq.${p.id}`));
            }
            agora = AGORA + (opcoes.msGastosAntesDoReaviso ?? 0);
            const estado = filtros.get("payment_status");
            const desde = filtros.get("paid_at")?.startsWith("gte.") ? filtros.get("paid_at")?.slice(4) : null;
            const ate = filtros.getAll("paid_at").find((f) => f.startsWith("lte."))?.slice(4);
            const offset = Number(filtros.get("offset") ?? 0);
            const limite = filtros.get("limit");
            return Response.json(
              pedidos.filter((p) =>
                (!estado || estado === `eq.${p.payment_status}`) &&
                (!desde || Date.parse(p.paid_at) >= Date.parse(desde)) &&
                (!ate || Date.parse(p.paid_at) <= Date.parse(ate))
              ).slice(offset, limite === null ? undefined : offset + Number(limite)).map(({ id }) => ({ id })),
            );
          }
          if (pathname === "/rest/v1/avisos_ao_lojista") {
            if (opcoes.erroDaBuscaDeAvisos) return Response.json({ code: "42501" }, { status: 403 });
            const chaves = filtros.get("chave")?.slice(4, -1).split(",");
            const selecionados = [...chavesEnviadas]
              .filter((chave) => !chaves || chaves.includes(chave))
              .map((chave) => ({ chave, enviado: true }));
            if (opcoes.entregueEmParalelo) chavesEnviadas.add(opcoes.entregueEmParalelo);
            return Response.json(selecionados);
          }
          if (pathname.endsWith("/reservar_aviso_ao_lojista")) {
            const { p_chave: chave } = JSON.parse(String(init?.body));
            reservas.push(chave);
            if (chave === opcoes.erroNaReserva) return Response.json({ code: "08006" }, { status: 503 });
            if (chavesEnviadas.has(chave)) return Response.json("enviado");
            if (reservasEmVoo.has(chave)) return Response.json("em_envio");
            reservasEmVoo.add(chave);
            return Response.json("reservado");
          }
          if (pathname.endsWith("/confirmar_aviso_ao_lojista")) {
            const { p_chave: chave } = JSON.parse(String(init?.body));
            if (!reservasEmVoo.delete(chave)) return Response.json(false);
            chavesEnviadas.add(chave);
            return Response.json(true);
          }
          if (pathname.endsWith("/liberar_aviso_ao_lojista")) {
            const { p_chave: chave } = JSON.parse(String(init?.body));
            liberados.push(chave);
            return Response.json(reservasEmVoo.delete(chave));
          }
          // Filas existentes vazias.
          return Response.json([]);
        },
      },
    });
    const resposta = await handler(new Request("http://localhost/reconciliar-pagamentos", {
      method: "POST",
      headers: { "x-reconciliacao-secret": SEGREDO },
    }), {
      supabase,
      agora: () => agora,
      vendedorId: null,
      fetchImpl: () => Promise.reject(new Error("não deveria chamar o Mercado Pago")),
      enviarPushContado: async ({ aviso }) => {
        const id = new URL(aviso.url, "https://loja.example.org").searchParams.get("id") ?? "";
        tentados.push(id);
        agora += opcoes.msGastosPorEnvio ?? 0;
        if (id === opcoes.falhaNoPush) throw new Error("push fictício indisponível");
        enviados.push(aviso.title);
        return 1;
      },
    });
    assertEquals(resposta.status, 200);
    return { consultados, reservas, liberados, tentados, enviados, confirmados: [...chavesEnviadas] };
  } finally {
    if (anterior === undefined) Deno.env.delete("RECONCILIACAO_SECRET");
    else Deno.env.set("RECONCILIACAO_SECRET", anterior);
  }
}

Deno.test("cron reavisa Pedido pago há 1 h quando a reserva foi liberada", async () => {
  const r = await rodar([pedido("livre")]);
  assertEquals(r.enviados, ["Pedido pago"]);
  assertEquals(r.confirmados, ["pedido_pago:livre"]);
});

Deno.test("cron não volta a reservar aviso já enviado e não perde o pedido elegível", async () => {
  const r = await rodar([pedido("ja-enviado"), pedido("livre")], ["pedido_pago:ja-enviado"]);
  assertEquals(r.consultados, ["livre"]);
  assertEquals(r.reservas, ["pedido_pago:livre"]);
});

Deno.test("cron deixa de fora pedido pago há 25 h e pagamento que não está pago", async () => {
  const r = await rodar([
    pedido("antigo", "2026-11-28T11:00:00Z"),
    pedido("fora-do-fluxo", "2026-11-29T11:00:00Z", "pago_apos_expirar"),
    pedido("livre"),
  ]);
  assertEquals(r.consultados, ["livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("push que lança libera a reserva e não impede o próximo reaviso", async () => {
  const r = await rodar([pedido("falha"), pedido("livre")], [], { falhaNoPush: "falha" });
  assertEquals(r.tentados, ["falha", "livre"]);
  assertEquals(r.liberados, ["pedido_pago:falha"]);
  assertEquals(r.confirmados, ["pedido_pago:livre"]);
});

Deno.test("cron tenta no máximo 20 reavisos, sem ocupar o lote com avisos já enviados", async () => {
  const entregues = Array.from({ length: 21 }, (_, i) => pedido(`entregue-${i}`));
  const pendentes = Array.from({ length: 21 }, (_, i) => pedido(`pendente-${i}`));
  const r = await rodar([...entregues, ...pendentes], entregues.map(({ id }) => `pedido_pago:${id}`));
  assertEquals(r.tentados, pendentes.slice(0, 20).map(({ id }) => id));
  assertEquals(r.reservas.length, 20);
});

Deno.test("cron não reavisa se não conseguiu conferir quais avisos já foram entregues", async () => {
  const r = await rodar([pedido("livre")], [], { erroDaBuscaDeAvisos: true });
  assertEquals(r.reservas, []);
  assertEquals(r.tentados, []);
});

Deno.test("cron só reavisa se a reserva confirmar a posse", async () => {
  const r = await rodar([pedido("reserva-indisponivel"), pedido("livre")], [], {
    erroNaReserva: "pedido_pago:reserva-indisponivel",
  });
  assertEquals(r.reservas, ["pedido_pago:reserva-indisponivel", "pedido_pago:livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("reserva impede duplicata se o webhook entregar entre a busca e o reaviso", async () => {
  const r = await rodar([pedido("em-paralelo"), pedido("livre")], [], {
    entregueEmParalelo: "pedido_pago:em-paralelo",
  });
  assertEquals(r.reservas, ["pedido_pago:em-paralelo", "pedido_pago:livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("cron não abre outro reaviso quando não sobra o tempo de um push", async () => {
  const r = await rodar([pedido("primeiro"), pedido("segundo")], [], {
    msGastosAntesDoReaviso: 100_000,
    msGastosPorEnvio: 6_000,
  });
  assertEquals(r.tentados, ["primeiro"]);
});
