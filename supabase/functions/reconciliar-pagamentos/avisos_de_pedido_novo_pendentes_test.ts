// lote-779: o pedido sem pagamento pelo app (pagar na entrega ou na retirada)
// cujo aviso "Pedido novo" não chegou ao celular da lojista ganha nova
// tentativa pelo cron, com a MESMA reserva `pedido_novo:<id>` do
// notify-new-order. Banco e push são falsos: nenhum push, e-mail ou chamada
// real sai daqui (o fetch falso recusa qualquer endereço fora do banco fictício).
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler } from "./index.ts";

const SEGREDO = "segredo-ficticio-do-cron";
const AGORA = Date.parse("2026-11-29T12:00:00Z");
const BANCO = "https://banco.example.org";

type Pedido = {
  id: string;
  created_at: string;
  canal: string;
  payment_method: string | null;
  status: string | null;
  customer_name: string;
  total: number;
  total_amount: number;
};

function pedido(id: string, mudancas: Partial<Pedido> = {}): Pedido {
  return {
    id,
    created_at: "2026-11-29T11:00:00Z",
    canal: "online",
    payment_method: "cash",
    status: "pending",
    customer_name: "Cliente Fictícia",
    total: 100,
    total_amount: 100,
    ...mudancas,
  };
}

// A lógica de três valores do SQL que o PostgREST gera: `neq` vira `<>` e
// `NULL <> 'x'` é NULL (linha fora); só `is.null` traz o NULL.
function condicao(condicao: string, valor: string | null): boolean {
  if (condicao === "is.null") return valor === null;
  if (condicao.startsWith("neq.")) return valor !== null && valor !== condicao.slice(4);
  if (condicao.startsWith("eq.")) return valor !== null && valor === condicao.slice(3);
  // `in.(a,b)` vira `IN ('a','b')`: o NULL também fica fora.
  if (condicao.startsWith("in.(")) return valor !== null && condicao.slice(4, -1).split(",").includes(valor);
  throw new Error(`filtro não simulado: ${condicao}`);
}

const COLUNAS_SIMULADAS = new Set(["status", "canal", "payment_method"]);

function passaNosFiltros(filtros: URLSearchParams, p: Pedido): boolean {
  for (const coluna of COLUNAS_SIMULADAS) {
    const valor = coluna === "status" ? p.status : coluna === "canal" ? p.canal : p.payment_method;
    if (!filtros.getAll(coluna).every((c) => condicao(c, valor))) return false;
  }
  for (const ou of filtros.getAll("or")) {
    const termos = ou.replace(/^\(|\)$/g, "").split(",");
    if (!termos.every((t) => t.startsWith("status."))) throw new Error(`filtro or não simulado: ${ou}`);
    if (!termos.some((t) => condicao(t.slice("status.".length), p.status))) return false;
  }
  for (const f of filtros.getAll("created_at")) {
    const t = Date.parse(p.created_at);
    if (f.startsWith("gte.") && !(t >= Date.parse(f.slice(4)))) return false;
    else if (f.startsWith("lte.") && !(t <= Date.parse(f.slice(4)))) return false;
    else if (!f.startsWith("gte.") && !f.startsWith("lte.")) throw new Error(`filtro de data não simulado: ${f}`);
  }
  return true;
}

async function rodar(
  pedidos: Pedido[],
  opcoes: {
    // Linhas que já existem em `avisos_ao_lojista` (true = entregue; false =
    // reserva que o notify-new-order liberou, ou ainda em voo).
    avisos?: Record<string, boolean>;
    emEnvioPorOutro?: string[];
    erroNaReserva?: string;
    erroNaBuscaDePedidosNovos?: boolean;
    erroNaBuscaDeAvisos?: boolean;
    pedidoPagoParaReavisar?: string;
    msGastosAntesDoPasso?: number;
    msGastosNoPassoAnterior?: number;
    msGastosPorEnvio?: number;
  } = {},
) {
  const anterior = Deno.env.get("RECONCILIACAO_SECRET");
  Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
  const avisos = new Map(Object.entries(opcoes.avisos ?? {}));
  const emEnvio = new Set(opcoes.emEnvioPorOutro ?? []);
  const reservas: string[] = [];
  const liberados: string[] = [];
  const tentados: string[] = [];
  const titulos: string[] = [];
  const corpos: string[] = [];
  const buscas: URLSearchParams[] = [];
  let agora = AGORA;
  try {
    const supabase = createClient(BANCO, "chave-ficticia", {
      global: {
        fetch: async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          if (url.origin !== BANCO) throw new Error(`chamada real recusada: ${url.origin}`);
          const { pathname, searchParams: filtros } = url;
          if (pathname === "/rest/v1/marketplace_orders") {
            // `user_id` só vem na busca do pedido de visitante perto de vencer (lote-792).
            if (filtros.has("created_at") && !filtros.has("user_id")) {
              buscas.push(filtros);
              if (opcoes.erroNaBuscaDePedidosNovos) return Response.json({ code: "57014" }, { status: 500 });
              agora = AGORA + (opcoes.msGastosAntesDoPasso ?? 0);
              const offset = Number(filtros.get("offset") ?? 0);
              const limite = filtros.get("limit");
              // O banco só ordena como a URL manda (`order=created_at.asc,id.asc`):
              // sem `order`, devolve na ordem em que as linhas estão guardadas.
              const ordem = filtros.getAll("order").flatMap((o) => o.split(",")).map((termo) => {
                const [coluna, sentido] = termo.split(".");
                if (coluna !== "created_at" && coluna !== "id") throw new Error(`ordem não simulada: ${termo}`);
                return { coluna, desc: sentido === "desc" };
              });
              const ordenados = [...pedidos].sort((a, b) => {
                for (const { coluna, desc } of ordem) {
                  const c = coluna === "id" ? a.id.localeCompare(b.id) : Date.parse(a.created_at) - Date.parse(b.created_at);
                  if (c !== 0) return desc ? -c : c;
                }
                return 0;
              });
              return Response.json(
                ordenados.filter((p) => passaNosFiltros(filtros, p))
                  .slice(offset, limite === null ? undefined : offset + Number(limite))
                  .map(({ id, customer_name, total, total_amount }) => ({ id, customer_name, total, total_amount })),
              );
            }
            // O passo vizinho ("Pedido pago"): só no teste que o exercita.
            if (filtros.has("paid_at") && opcoes.msGastosNoPassoAnterior) {
              agora = AGORA + opcoes.msGastosNoPassoAnterior;
            }
            const pago = opcoes.pedidoPagoParaReavisar;
            if (pago && filtros.has("paid_at")) return Response.json([{ id: pago }]);
            if (pago && filtros.get("id") === `eq.${pago}`) {
              return Response.json([{
                payment_status: "pago", status: "processing", total: 50, total_amount: 50,
                paid_at: "2026-11-29T11:30:00Z",
              }]);
            }
            return Response.json([]);
          }
          if (pathname === "/rest/v1/avisos_ao_lojista") {
            if (opcoes.erroNaBuscaDeAvisos) return Response.json({ code: "42501" }, { status: 403 });
            const chaves = filtros.get("chave")?.slice(4, -1).split(",");
            const enviado = filtros.get("enviado");
            return Response.json(
              [...avisos.entries()]
                .filter(([chave, foi]) =>
                  (!chaves || chaves.includes(chave)) && (enviado === null || enviado === `eq.${foi}`)
                )
                .map(([chave, foi]) => ({ chave, enviado: foi })),
            );
          }
          if (pathname.endsWith("/reservar_aviso_ao_lojista")) {
            const { p_chave: chave } = JSON.parse(String(init?.body));
            reservas.push(chave);
            if (chave === opcoes.erroNaReserva) return Response.json({ code: "08006" }, { status: 503 });
            if (avisos.get(chave) === true) return Response.json("enviado");
            if (emEnvio.has(chave)) return Response.json("em_envio");
            emEnvio.add(chave);
            return Response.json("reservado");
          }
          if (pathname.endsWith("/confirmar_aviso_ao_lojista")) {
            const { p_chave: chave } = JSON.parse(String(init?.body));
            if (!emEnvio.delete(chave)) return Response.json(false);
            avisos.set(chave, true);
            return Response.json(true);
          }
          if (pathname.endsWith("/liberar_aviso_ao_lojista")) {
            const { p_chave: chave } = JSON.parse(String(init?.body));
            liberados.push(chave);
            return Response.json(emEnvio.delete(chave));
          }
          // As outras filas do cron, vazias.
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
      enviarComprovante: () => Promise.reject(new Error("não deveria mandar e-mail")),
      enviarAvisoAtrasado: () => Promise.reject(new Error("não deveria mandar e-mail")),
      enviarPushContado: async ({ aviso }) => {
        const id = new URL(aviso.url, "https://loja.example.org").searchParams.get("id") ?? "";
        tentados.push(id);
        titulos.push(aviso.title);
        corpos.push(aviso.body);
        agora += opcoes.msGastosPorEnvio ?? 0;
        return 1;
      },
    });
    return {
      status: resposta.status,
      corpo: await resposta.json(),
      reservas,
      liberados,
      tentados,
      titulos,
      corpos,
      buscas,
      entregues: [...avisos.entries()].filter(([, foi]) => foi).map(([chave]) => chave),
    };
  } finally {
    if (anterior === undefined) Deno.env.delete("RECONCILIACAO_SECRET");
    else Deno.env.set("RECONCILIACAO_SECRET", anterior);
  }
}

Deno.test("(a) pedido na entrega cujo aviso foi liberado ganha UM reaviso, com o texto do notify-new-order", async () => {
  const r = await rodar([pedido("entrega")], { avisos: { "pedido_novo:entrega": false } });
  assertEquals(r.status, 200);
  assertEquals(r.reservas, ["pedido_novo:entrega"]);
  assertEquals(r.titulos, ["Pedido novo"]);
  assertEquals(r.corpos, ["#NTREGA · R$ 100,00 · Cliente Fictícia"]);
  assertEquals(r.entregues, ["pedido_novo:entrega"]);
});

Deno.test("(a) pedido de retirada sem linha de aviso nenhuma também ganha o reaviso", async () => {
  const r = await rodar([pedido("retirada", { payment_method: "pix" })]);
  assertEquals(r.tentados, ["retirada"]);
  assertEquals(r.entregues, ["pedido_novo:retirada"]);
});

Deno.test("(b) aviso já entregue não volta a ser reservado nem a ocupar a vez de outro", async () => {
  const r = await rodar([pedido("ja-avisado"), pedido("livre", { created_at: "2026-11-29T11:01:00Z" })], {
    avisos: { "pedido_novo:ja-avisado": true },
  });
  assertEquals(r.reservas, ["pedido_novo:livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("(c) reserva tomada por outra chamada: o cron não manda (sem aviso em dobro)", async () => {
  const r = await rodar([pedido("em-voo"), pedido("livre", { created_at: "2026-11-29T11:01:00Z" })], {
    avisos: { "pedido_novo:em-voo": false },
    emEnvioPorOutro: ["pedido_novo:em-voo"],
  });
  assertEquals(r.reservas, ["pedido_novo:em-voo", "pedido_novo:livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("(c) reserva fora do ar: o cron não manda no escuro", async () => {
  const r = await rodar([pedido("sem-reserva"), pedido("livre", { created_at: "2026-11-29T11:01:00Z" })], {
    erroNaReserva: "pedido_novo:sem-reserva",
  });
  assertEquals(r.reservas, ["pedido_novo:sem-reserva", "pedido_novo:livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("(d) pedido cancelado não ganha reaviso; o pendente 'new' (valor histórico) ganha", async () => {
  const r = await rodar([
    pedido("cancelado", { status: "cancelled" }),
    pedido("historico", { status: "new", created_at: "2026-11-29T11:01:00Z" }),
  ]);
  assertEquals(r.reservas, ["pedido_novo:historico"]);
  assertEquals(r.tentados, ["historico"]);
});

Deno.test("pedido que a lojista já andou (confirmado, enviado, entregue) sem aviso entregue não ganha reaviso", async () => {
  const r = await rodar([
    pedido("confirmado", { status: "processing" }),
    pedido("enviado", { status: "shipping" }),
    pedido("entregue", { status: "delivered" }),
    pedido("pendente", { created_at: "2026-11-29T11:01:00Z" }),
  ], { avisos: { "pedido_novo:confirmado": false } });
  assertEquals(r.reservas, ["pedido_novo:pendente"]);
  assertEquals(r.tentados, ["pendente"]);
});

Deno.test("(e) pago pelo app e venda de balcão ficam fora deste passo", async () => {
  const r = await rodar([
    pedido("pago-pelo-app", { payment_method: "online" }),
    pedido("balcao", { canal: "presencial", payment_method: "cash" }),
    pedido("entrega", { created_at: "2026-11-29T11:01:00Z" }),
  ]);
  assertEquals(r.reservas, ["pedido_novo:entrega"]);
  assertEquals(r.tentados, ["entrega"]);
});

Deno.test("janela: pedido com menos de 10 min (o navegador ainda tenta) e com mais de 24 h ficam de fora", async () => {
  const r = await rodar([
    pedido("recente-demais", { created_at: "2026-11-29T11:55:00Z" }),
    pedido("antigo", { created_at: "2026-11-28T11:59:00Z" }),
    pedido("no-limite-de-10-min", { created_at: "2026-11-29T11:50:00Z" }),
    pedido("no-limite-de-24-h", { created_at: "2026-11-28T12:00:00Z" }),
  ]);
  assertEquals(r.tentados.sort(), ["no-limite-de-10-min", "no-limite-de-24-h"]);
  const [busca] = r.buscas;
  assertEquals(busca.getAll("created_at"), ["gte.2026-11-28T12:00:00.000Z", "lte.2026-11-29T11:50:00.000Z"]);
});

Deno.test("(f) teto de 20 reavisos por rodada, sem deixar os já entregues ocuparem o lote", async () => {
  const entregues = Array.from({ length: 21 }, (_, i) =>
    pedido(`entregue-${String(i).padStart(2, "0")}`, { created_at: "2026-11-29T10:00:00Z" })
  );
  const pendentes = Array.from({ length: 21 }, (_, i) =>
    pedido(`pendente-${String(i).padStart(2, "0")}`, { created_at: "2026-11-29T11:00:00Z" })
  );
  const r = await rodar([...entregues, ...pendentes], {
    avisos: Object.fromEntries(entregues.map(({ id }) => [`pedido_novo:${id}`, true])),
  });
  assertEquals(r.tentados, pendentes.slice(0, 20).map(({ id }) => id));
  assertEquals(r.reservas.length, 20);
});

Deno.test("(f) com mais de 20 sem aviso, os 20 MAIS ANTIGOS entram: a ordem da busca vem do pedido ao banco", async () => {
  // 25 pedidos, um por minuto, GUARDADOS do mais novo para o mais antigo: só o
  // `order=created_at.asc` da busca faz o banco entregar os antigos primeiro
  // (perto de sair da janela de 24 h, são os que não podem ficar sem aviso).
  const pedidos = Array.from({ length: 25 }, (_, i) =>
    pedido(`p-${String(i).padStart(2, "0")}`, {
      created_at: new Date(Date.parse("2026-11-29T09:00:00Z") + i * 60_000).toISOString(),
    })
  ).reverse();
  const r = await rodar(pedidos);
  assertEquals(r.tentados, Array.from({ length: 20 }, (_, i) => `p-${String(i).padStart(2, "0")}`));
  assertEquals(r.reservas.length, 20);
});

Deno.test("(f) não abre outro reaviso quando não sobra o tempo de um push", async () => {
  const r = await rodar([pedido("primeiro"), pedido("segundo", { created_at: "2026-11-29T11:01:00Z" })], {
    msGastosAntesDoPasso: 100_000,
    msGastosPorEnvio: 6_000,
  });
  assertEquals(r.tentados, ["primeiro"]);
});

Deno.test("(f) sem o tempo de um push na rodada, o passo nem busca", async () => {
  const r = await rodar([pedido("livre")], { msGastosNoPassoAnterior: 110_001 });
  assertEquals(r.buscas.length, 0);
  assertEquals(r.tentados, []);
});

Deno.test("não reavisa se não conseguiu conferir quais avisos já foram entregues", async () => {
  const r = await rodar([pedido("livre")], { erroNaBuscaDeAvisos: true });
  assertEquals(r.reservas, []);
  assertEquals(r.tentados, []);
});

Deno.test("(g) busca dos pedidos novos fora do ar não derruba o reaviso de pedido pago nem a resposta", async () => {
  const r = await rodar([pedido("livre")], { erroNaBuscaDePedidosNovos: true, pedidoPagoParaReavisar: "pago-1" });
  assertEquals(r.status, 200);
  assertEquals(r.titulos, ["Pedido pago"]);
  assertEquals(r.entregues, ["pedido_pago:pago-1"]);
  assertEquals(r.buscas.length, 1);
});
