/**
 * lote-774 — o aviso de pagamento atrasado ('pago_apos_expirar') que não saiu
 * ganha nova tentativa pelo cron, como o comprovante do pedido 'pago' já ganhava.
 *
 * Antes: o aviso ao cliente saía UMA vez, no efeito da confirmação. SMTP fora do
 * ar ou e-mail ilegível naquele instante = só a reentrega do MP ('ja_pago' do
 * webhook) tentava de novo — e o cron confirma justamente o pagamento cuja
 * notificação o webhook PERDEU. A fila de comprovantes pendentes exige
 * `payment_status = 'pago'` e status diferente de `cancelled`, e o pedido pago
 * depois de vencido é sempre 'pago_apos_expirar' + `cancelled`.
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler } from "./index.ts";

const SEGREDO = "segredo-ficticio-do-cron";
const AGORA = Date.parse("2026-11-29T12:00:00Z");
const MINUTO = 60_000;

function pedido(id: string, campos: Record<string, string | null> = {}) {
  return {
    id,
    status: "cancelled",
    payment_status: "pago_apos_expirar",
    payment_method: "online",
    canal: "online",
    confirmation_email_sent_at: null,
    paid_at: "2026-11-29T11:50:00.000Z",
    ...campos,
  };
}

type Pedido = ReturnType<typeof pedido>;

// Só o transporte é falso: o cliente Supabase real monta os filtros e o dublê
// aplica o que veio na URL (mesma forma de comprovantes_pendentes_test.ts).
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
  opcoes: {
    falhaNoAviso?: (id: string) => boolean;
    rodada?: number;
    gastosAntesDaBusca?: number;
    gastosPorEnvio?: number;
  } = {},
) {
  const anterior = Deno.env.get("RECONCILIACAO_SECRET");
  Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
  const avisos: string[] = [];
  const comprovantes: string[] = [];
  const buscasDeAtraso: Array<string | null> = [];
  let agora = opcoes.rodada ?? AGORA;
  try {
    const supabase = createClient("https://banco.example.org", "chave-ficticia", {
      global: {
        fetch: async (input) => {
          const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
          if (url.pathname === "/rest/v1/rpc/pagamentos_a_reconciliar") {
            agora += opcoes.gastosAntesDaBusca ?? 0;
          }
          if (url.pathname === "/rest/v1/marketplace_orders" && url.searchParams.has("confirmation_email_sent_at")) {
            if (url.searchParams.get("payment_status") === "eq.pago_apos_expirar") {
              buscasDeAtraso.push(url.searchParams.get("limit"));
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
        fetchImpl: () => Promise.reject(new Error("não deveria chamar o Mercado Pago")),
        enviarComprovante: async ({ orderId }) => {
          comprovantes.push(orderId);
          agora += opcoes.gastosPorEnvio ?? 0;
        },
        enviarAvisoAtrasado: async ({ orderId }) => {
          avisos.push(orderId);
          agora += opcoes.gastosPorEnvio ?? 0;
          if (opcoes.falhaNoAviso?.(orderId)) throw new Error("SMTP fictício indisponível");
        },
      },
    );
    assertEquals(resposta.status, 200);
    return { avisos, comprovantes, buscasDeAtraso };
  } finally {
    if (anterior === undefined) Deno.env.delete("RECONCILIACAO_SECRET");
    else Deno.env.set("RECONCILIACAO_SECRET", anterior);
  }
}

Deno.test("lote-774 - pago depois de vencido com o aviso livre: o cron tenta o aviso de atraso, nunca o comprovante", async () => {
  const r = await rodar([pedido("atrasado")]);
  assertEquals(r.avisos, ["atrasado"]);
  assertEquals(r.comprovantes, []);
});

Deno.test("lote-774 - controle: pedido 'pago' segue recebendo o comprovante, e não o aviso de atraso", async () => {
  const r = await rodar([pedido("pago-normal", { payment_status: "pago", status: "processing" })]);
  assertEquals(r.comprovantes, ["pago-normal"]);
  assertEquals(r.avisos, []);
});

Deno.test("lote-774 - os dois na mesma rodada: comprovante primeiro, aviso de atraso depois", async () => {
  const r = await rodar([
    pedido("atrasado"),
    pedido("pago-normal", { payment_status: "pago", status: "processing" }),
  ]);
  assertEquals(r.comprovantes, ["pago-normal"]);
  assertEquals(r.avisos, ["atrasado"]);
});

for (
  const [caso, campos] of [
    ["com a reserva do e-mail ocupada (já enviado ou em envio)", { confirmation_email_sent_at: "2026-11-29T11:50:00.000Z" }],
    ["pago há 25 h", { paid_at: "2026-11-28T11:00:00.000Z" }],
    ["pago há menos de 10 min", { paid_at: "2026-11-29T11:50:01.000Z" }],
    ["vencido e não pago", { payment_status: "expirado", paid_at: null }],
    ["devolvido depois", { payment_status: "estornado" }],
  ] as const
) {
  Deno.test(`lote-774 - o cron não tenta aviso de atraso de pedido ${caso}, sem impedir o elegível`, async () => {
    const r = await rodar([pedido("inelegivel", campos), pedido("elegivel")]);
    assertEquals(r.avisos, ["elegivel"]);
  });
}

Deno.test("lote-774 - falha no primeiro aviso não impede o seguinte", async () => {
  const r = await rodar([
    pedido("falha", { paid_at: "2026-11-29T11:49:00.000Z" }),
    pedido("sucesso"),
  ], { falhaNoAviso: (id) => id === "falha" });
  assertEquals(r.avisos, ["falha", "sucesso"]);
});

Deno.test("lote-774 - aviso sempre falho é tentado só três vezes em 24 h de rodadas de 10 min", async () => {
  const pendente = pedido("sempre-falha", { paid_at: new Date(AGORA).toISOString() });
  const tentativas: number[] = [];
  for (let minutos = 0; minutos <= 24 * 60; minutos += 10) {
    const r = await rodar([pendente], { rodada: AGORA + minutos * MINUTO, falhaNoAviso: () => true });
    if (r.avisos.length) tentativas.push(minutos);
  }
  assertEquals(tentativas, [10, 60, 360]);
});

Deno.test("lote-774 - busca no máximo 20 avisos de atraso por rodada", async () => {
  const pedidos = Array.from({ length: 21 }, (_, i) => pedido(`atrasado-${i}`));
  const r = await rodar(pedidos);
  assertEquals(r.avisos.length, 20);
  assertEquals(r.buscasDeAtraso, ["20"]);
});

Deno.test("lote-774 - sem o orçamento de um e-mail na rodada, não busca nem tenta aviso de atraso", async () => {
  const r = await rodar([pedido("atrasado")], { gastosAntesDaBusca: 100_000 });
  assertEquals({ avisos: r.avisos, buscas: r.buscasDeAtraso }, { avisos: [], buscas: [] });
});

Deno.test("lote-774 - o comprovante que gastou a sobra da rodada não deixa o aviso de atraso começar (orçamento é um só)", async () => {
  const r = await rodar([
    pedido("atrasado"),
    pedido("pago-normal", { payment_status: "pago", status: "processing" }),
  ], { gastosAntesDaBusca: 93_000, gastosPorEnvio: 3_000 });
  assertEquals(r.comprovantes, ["pago-normal"]);
  assertEquals({ avisos: r.avisos, buscas: r.buscasDeAtraso }, { avisos: [], buscas: [] });
});
