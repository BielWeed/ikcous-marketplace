import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler } from "./index.ts";

const SEGREDO = "segredo-ficticio-do-cron";
const AGORA = Date.parse("2026-11-29T12:00:00Z");
const MINUTO = 60_000;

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
  function corresponde(linha: Pedido, coluna: string, filtro: string): boolean {
    const separador = filtro.indexOf(".");
    const operador = filtro.slice(0, separador);
    const valor = filtro.slice(separador + 1).replace(/^"|"$/g, "");
    const atual = new Map(Object.entries(linha)).get(coluna);
    switch (operador) {
      case "eq":
        return atual === valor;
      case "neq":
        return atual != null && atual !== valor;
      case "is":
        return valor === "null" && atual === null;
      case "gt":
        return atual != null && Date.parse(atual) > Date.parse(valor);
      case "gte":
        return atual != null && Date.parse(atual) >= Date.parse(valor);
      case "lte":
        return atual != null && Date.parse(atual) <= Date.parse(valor);
      default:
        throw new Error(`Operador inesperado: ${operador}`);
    }
  }

  let selecionados = [...pedidos];
  for (const [coluna, filtro] of url.searchParams) {
    if (coluna === "select" || coluna === "order" || coluna === "limit") continue;
    if (coluna === "or") {
      const grupos = [...filtro.matchAll(/and\(([^()]*)\)/g)];
      if (!grupos.length) throw new Error("Filtro de intervalos inválido");
      selecionados = selecionados.filter((linha) =>
        grupos.some(([, condicoes]) =>
          condicoes.split(",").every((condicao) => {
            const separador = condicao.indexOf(".");
            return corresponde(linha, condicao.slice(0, separador), condicao.slice(separador + 1));
          })
        )
      );
      continue;
    }
    selecionados = selecionados.filter((linha) => corresponde(linha, coluna, filtro));
  }
  const limite = url.searchParams.get("limit");
  if (limite !== null) selecionados = selecionados.slice(0, Number(limite));
  return selecionados.map(({ id }) => ({ id }));
}

async function rodar(
  pedidos: Pedido[],
  enviar: (id: string) => Promise<void> = async () => {},
  tetoDoEmailMs?: number,
  relogio: { rodada?: number; gastosAntesDaBusca?: number; gastosNaBusca?: number; gastosNoEnvio?: number } = {},
) {
  const anterior = Deno.env.get("RECONCILIACAO_SECRET");
  Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
  const tentados: string[] = [];
  const enviados: string[] = [];
  const limitesDaConsulta: Array<string | null> = [];
  let agora = relogio.rodada ?? AGORA;
  try {
    const supabase = createClient("https://banco.example.org", "chave-ficticia", {
      global: {
        fetch: async (input) => {
          const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
          if (url.pathname === "/rest/v1/rpc/pagamentos_a_reconciliar") {
            agora += relogio.gastosAntesDaBusca ?? 0;
          }
          if (url.pathname === "/rest/v1/marketplace_orders" && url.searchParams.has("confirmation_email_sent_at")) {
            agora += relogio.gastosNaBusca ?? 0;
            // lote-774: a busca do aviso de atraso ('pago_apos_expirar') tem o mesmo
            // filtro de reserva; aqui só conta a do comprovante.
            if (url.searchParams.get("payment_status") === "eq.pago") {
              limitesDaConsulta.push(url.searchParams.get("limit"));
            }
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
        agora: () => agora,
        tetoDoEmailMs,
        fetchImpl: () => Promise.reject(new Error("não deveria chamar o Mercado Pago")),
        enviarComprovante: async ({ orderId }) => {
          tentados.push(orderId);
          await enviar(orderId);
          agora += relogio.gastosNoEnvio ?? 0;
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

Deno.test("cron só tenta nas três janelas de idade, com início incluso e fim excluído", async () => {
  const idades = [10, 15, 20, 25, 60, 65, 70, 120, 360, 365, 370, 420];
  const pedidos = idades.map((minutos) => pedido(String(minutos), {
    paid_at: new Date(AGORA - minutos * MINUTO).toISOString(),
  }));
  const r = await rodar(pedidos);
  assertEquals(r.tentados.sort(), ["10", "15", "360", "365", "60", "65"]);
});

Deno.test("pedido sempre falho é tentado só três vezes em 24 h de rodadas de 10 min", async () => {
  const pendente = pedido("sempre-falha", { paid_at: new Date(AGORA).toISOString() });
  const tentativas: number[] = [];
  for (let minutos = 0; minutos <= 24 * 60; minutos += 10) {
    await rodar([pendente], async () => {
      tentativas.push(minutos);
      throw new Error("SMTP fictício indisponível");
    }, undefined, { rodada: AGORA + minutos * MINUTO });
  }
  assertEquals(tentativas, [10, 60, 360]);
});

Deno.test("sem o orçamento completo de um e-mail restante na rodada, não busca nem tenta", async () => {
  const r = await rodar([pedido("elegivel")], undefined, undefined, {
    gastosAntesDaBusca: 100_000,
  });
  assertEquals({ tentados: r.tentados, consultas: r.limitesDaConsulta }, { tentados: [], consultas: [] });
});

Deno.test("busca que consumiu a folga da rodada não deixa nenhum envio começar", async () => {
  const r = await rodar([pedido("elegivel")], undefined, undefined, {
    gastosAntesDaBusca: 95_000,
    gastosNaBusca: 1,
  });
  assertEquals({ tentados: r.tentados, consultas: r.limitesDaConsulta }, { tentados: [], consultas: ["20"] });
});

Deno.test("depois do primeiro envio, o cron mede de novo o tempo para o seguinte", async () => {
  const r = await rodar([pedido("primeiro"), pedido("segundo")], undefined, undefined, {
    gastosAntesDaBusca: 93_000,
    gastosNoEnvio: 3_000,
  });
  assertEquals(r.tentados, ["primeiro"]);
});
