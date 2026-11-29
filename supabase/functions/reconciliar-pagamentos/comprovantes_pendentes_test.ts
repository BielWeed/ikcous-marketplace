import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler } from "./index.ts";

const SEGREDO = "segredo-ficticio-do-cron";
const AGORA = Date.parse("2026-11-29T12:00:00Z");

function pedido(id: string, campos: Record<string, string | null> = {}) {
  return {
    id,
    status: "processing",
    payment_status: "pago",
    payment_method: "online",
    canal: "online",
    confirmation_email_sent_at: null,
    paid_at: "2026-11-29T11:50:00.000Z",
    ...campos,
  };
}

type Pedido = ReturnType<typeof pedido>;

// Só o transporte é falso: o cliente Supabase real monta os filtros e o
// dublê aplica o que veio na URL. Um filtro esquecido deixa a linha passar.
function filtrarComoPostgrest(url: URL, pedidos: Pedido[]) {
  let selecionados = [...pedidos];
  for (const [coluna, filtro] of url.searchParams) {
    if (coluna === "select" || coluna === "order" || coluna === "limit") continue;
    const separador = filtro.indexOf(".");
    const operador = filtro.slice(0, separador);
    const valor = filtro.slice(separador + 1);
    selecionados = selecionados.filter((linha) => {
      const atual = new Map(Object.entries(linha)).get(coluna);
      switch (operador) {
        case "eq":
          return atual === valor;
        case "neq":
          return atual != null && atual !== valor;
        case "is":
          return valor === "null" && atual === null;
        case "gte":
          return atual != null && Date.parse(atual) >= Date.parse(valor);
        case "lte":
          return atual != null && Date.parse(atual) <= Date.parse(valor);
        default:
          throw new Error(`Operador inesperado: ${operador}`);
      }
    });
  }
  const limite = url.searchParams.get("limit");
  if (limite !== null) selecionados = selecionados.slice(0, Number(limite));
  return selecionados.map(({ id }) => ({ id }));
}

async function rodar(
  pedidos: Pedido[],
  enviar: (id: string) => Promise<void> = async () => {},
  tetoDoEmailMs?: number,
) {
  const anterior = Deno.env.get("RECONCILIACAO_SECRET");
  Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
  const tentados: string[] = [];
  const enviados: string[] = [];
  const limitesDaConsulta: Array<string | null> = [];
  try {
    const supabase = createClient("https://banco.example.org", "chave-ficticia", {
      global: {
        fetch: async (input) => {
          const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
          if (url.pathname === "/rest/v1/marketplace_orders") {
            limitesDaConsulta.push(url.searchParams.get("limit"));
            return Response.json(filtrarComoPostgrest(url, pedidos));
          }
          // Fila de pagamentos e demais etapas vazias; nenhuma chamada externa.
          return Response.json([]);
        },
      },
    });
    const resposta = await handler(
      new Request("http://localhost/reconciliar-pagamentos", {
        method: "POST",
        headers: { "x-reconciliacao-secret": SEGREDO },
      }),
      {
        supabase,
        agora: () => AGORA,
        tetoDoEmailMs,
        fetchImpl: () => Promise.reject(new Error("não deveria chamar o Mercado Pago")),
        enviarComprovante: async ({ orderId }) => {
          tentados.push(orderId);
          await enviar(orderId);
          enviados.push(orderId);
        },
      },
    );
    assertEquals(resposta.status, 200);
    return { tentados, enviados, limitesDaConsulta };
  } finally {
    if (anterior === undefined) Deno.env.delete("RECONCILIACAO_SECRET");
    else Deno.env.set("RECONCILIACAO_SECRET", anterior);
  }
}

Deno.test("cron envia uma vez o comprovante livre de pedido pago há exatos 10 min", async () => {
  const r = await rodar([pedido("elegivel")]);
  assertEquals(r.enviados, ["elegivel"]);
});

for (
  const [caso, campos] of [
    ["reserva ocupada", { confirmation_email_sent_at: "2026-11-29T11:50:00.000Z" }],
    ["pago há 25 h", { paid_at: "2026-11-28T11:00:00.000Z" }],
    ["cancelado", { status: "cancelled" }],
    ["pago há menos de 10 min", { paid_at: "2026-11-29T11:50:01.000Z" }],
    ["sem confirmação de pagamento", { payment_status: "aguardando" }],
    ["pagamento fora do app", { payment_method: "cash" }],
    ["pedido fora da loja online", { canal: "pdv" }],
  ] as const
) {
  Deno.test(`cron ignora pedido ${caso}, sem impedir o envio do elegível`, async () => {
    const r = await rodar([pedido("inelegivel", campos), pedido("elegivel")]);
    assertEquals(r.tentados, ["elegivel"]);
  });
}

Deno.test("falha no primeiro comprovante não impede a tentativa seguinte", async () => {
  const r = await rodar([
    pedido("falha", { paid_at: "2026-11-29T11:49:00.000Z" }),
    pedido("sucesso"),
  ], async (id) => {
    if (id === "falha") throw new Error("SMTP fictício indisponível");
  });
  assertEquals(r.tentados, ["falha", "sucesso"]);
  assertEquals(r.enviados, ["sucesso"]);
});

Deno.test("cron busca e tenta no máximo 20 comprovantes por rodada", async () => {
  const pedidos = Array.from({ length: 21 }, (_, i) => pedido(`pedido-${i}`));
  const r = await rodar(pedidos);
  assertEquals(r.tentados.length, 20);
  assertEquals(r.limitesDaConsulta, ["20"]);
});

Deno.test("ao esgotar o tempo, o cron responde sem abrir um segundo envio", async () => {
  const primeiro = Promise.withResolvers<void>();
  const r = await rodar(
    [pedido("em-voo"), pedido("adiado")],
    (id) => id === "em-voo" ? primeiro.promise : Promise.resolve(),
    20,
  );
  primeiro.resolve();
  // Deixa o envio em voo terminar; não deve continuar o laço após o prazo.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(r.tentados, ["em-voo"]);
  assertEquals(r.enviados, ["em-voo"]);
});
