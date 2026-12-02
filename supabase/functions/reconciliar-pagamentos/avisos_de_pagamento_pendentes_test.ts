import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handler } from "./index.ts";
import { inscricaoDeTeste, parVapidDeTeste, pushServiceFalso } from "../_shared/webpush_fixtures.ts";

const SEGREDO = "segredo-ficticio-do-cron";
const AGORA = Date.parse("2026-11-29T12:00:00Z");

function pedido(
  id: string,
  paid_at = "2026-11-29T11:00:00Z",
  payment_status = "pago",
  status: string | null = "processing",
) {
  return { id, paid_at, payment_status, status, total: 100, total_amount: 100 };
}

// Filtro de `status` com a lógica de três valores do SQL que o PostgREST gera:
// `neq` vira `<>` e `NULL <> 'x'` é NULL (linha fora); só `is.null` traz o NULL.
function condicaoDoStatus(condicao: string, status: string | null): boolean {
  if (condicao === "is.null") return status === null;
  if (condicao.startsWith("neq.")) return status !== null && status !== condicao.slice(4);
  if (condicao.startsWith("eq.")) return status !== null && status === condicao.slice(3);
  // `in.(a,b)` vira `IN (...)`: NULL nunca está dentro.
  if (condicao.startsWith("in.(") && condicao.endsWith(")")) {
    const valores = condicao.slice(4, -1).split(",").map((v) => v.replace(/^"|"$/g, ""));
    return status !== null && valores.includes(status);
  }
  throw new Error(`filtro de status não simulado: ${condicao}`);
}

function passaNoFiltroDeStatus(filtros: URLSearchParams, status: string | null): boolean {
  const direto = filtros.getAll("status");
  if (!direto.every((condicao) => condicaoDoStatus(condicao, status))) return false;
  for (const ou of filtros.getAll("or")) {
    const termos = ou.replace(/^\(|\)$/g, "").split(",");
    const doStatus = termos.filter((t) => t.startsWith("status."));
    if (doStatus.length !== termos.length) throw new Error(`filtro or não simulado: ${ou}`);
    if (!doStatus.some((t) => condicaoDoStatus(t.slice("status.".length), status))) return false;
  }
  return true;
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
    canceladoAntesDaReleitura?: string;
    /** Linhas de `avisos_ao_lojista` com `enviado=false` (reserva liberada após falha). */
    avisosLiberados?: string[];
    /** Sem dublê do envio: o push real vai a esta inscrição (admin-1). */
    inscricaoDoPushReal?: { endpoint: string; p256dh: string; auth: string };
    /** O status que `canceladoAntesDaReleitura` passa a ter (padrão: 'cancelled'). */
    statusNaReleitura?: string;
  } = {},
) {
  const anterior = Deno.env.get("RECONCILIACAO_SECRET");
  Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
  const chavesEnviadas = new Set(avisosEnviados);
  const chavesLiberadas = new Set(opcoes.avisosLiberados ?? []);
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
            // O passo do "Pedido novo" (lote-779) tem o teste dele.
            if (filtros.has("created_at")) return Response.json([]);
            const id = filtros.get("id");
            if (id) {
              consultados.push(id.slice(3));
              return Response.json(
                pedidos.filter((p) => id === `eq.${p.id}`).map((p) =>
                  p.id === opcoes.canceladoAntesDaReleitura
                    ? { ...p, status: opcoes.statusNaReleitura ?? "cancelled" }
                    : p
                ),
              );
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
                passaNoFiltroDeStatus(filtros, p.status) &&
                (!desde || Date.parse(p.paid_at) >= Date.parse(desde)) &&
                (!ate || Date.parse(p.paid_at) <= Date.parse(ate))
              ).slice(offset, limite === null ? undefined : offset + Number(limite)).map(({ id }) => ({ id })),
            );
          }
          if (pathname === "/rest/v1/avisos_ao_lojista") {
            if (opcoes.erroDaBuscaDeAvisos) return Response.json({ code: "42501" }, { status: 403 });
            const chaves = filtros.get("chave")?.slice(4, -1).split(",");
            // A tabela guarda as duas: a entregue (`enviado=true`) e a reserva
            // liberada (`enviado=false`). Só o filtro da consulta separa uma da outra.
            const enviado = filtros.get("enviado");
            if (enviado !== null && enviado !== "eq.true" && enviado !== "eq.false") {
              throw new Error(`filtro de enviado não simulado: ${enviado}`);
            }
            const linhas = [
              ...[...chavesEnviadas].map((chave) => ({ chave, enviado: true })),
              ...[...chavesLiberadas].filter((chave) => !chavesEnviadas.has(chave))
                .map((chave) => ({ chave, enviado: false })),
            ];
            const selecionados = linhas
              .filter((linha) => !chaves || chaves.includes(linha.chave))
              .filter((linha) => enviado === null || enviado === `eq.${linha.enviado}`);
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
          if (opcoes.inscricaoDoPushReal && pathname === "/rest/v1/profiles") {
            return Response.json([{ id: "admin-1" }]);
          }
          if (opcoes.inscricaoDoPushReal && pathname === "/rest/v1/push_subscriptions") {
            return Response.json([opcoes.inscricaoDoPushReal]);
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
      enviarPushContado: opcoes.inscricaoDoPushReal ? undefined : async ({ aviso }) => {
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

// LOTE-744: a linha liberada continua na tabela com `enviado=false`. Sem o
// filtro `enviado=eq.true`, a busca a trataria como entregue e o aviso morreria.
Deno.test("reserva liberada (enviado=false) ainda é reavisada", async () => {
  const r = await rodar([pedido("liberado")], [], { avisosLiberados: ["pedido_pago:liberado"] });
  assertEquals(r.reservas, ["pedido_pago:liberado"]);
  assertEquals(r.tentados, ["liberado"]);
  assertEquals(r.confirmados, ["pedido_pago:liberado"]);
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

// LOTE-744: pago "no futuro" (relógio torto) não entra na janela; senão 20
// deles ocupariam o lote inteiro e o pedido válido não seria tentado.
Deno.test("pedidos com paid_at no futuro não ocupam o lote do pedido válido", async () => {
  const futuros = Array.from({ length: 20 }, (_, i) => pedido(`futuro-${i}`, "2026-11-29T13:00:00Z"));
  const r = await rodar([...futuros, pedido("valido")]);
  assertEquals(r.tentados, ["valido"]);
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

Deno.test("cron não reavisa Pedido pago de pedido já cancelado com estorno pendente", async () => {
  const r = await rodar([pedido("cancelado", undefined, "pago", "cancelled"), pedido("livre")]);
  assertEquals(r.consultados, ["livre"]);
  assertEquals(r.reservas, ["pedido_pago:livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("cron não reavisa pedido cancelado entre a busca e a releitura", async () => {
  const r = await rodar([pedido("cancelado-agora"), pedido("livre")], [], {
    canceladoAntesDaReleitura: "cancelado-agora",
  });
  assertEquals(r.consultados, ["cancelado-agora", "livre"]);
  assertEquals(r.reservas, ["pedido_pago:livre"]);
  assertEquals(r.tentados, ["livre"]);
});

// lote-790: com o push nunca ligado, cada "Pedido pago" chegava a 0 aparelhos e ficava
// em aberto; no dia em que a lojista ligava o push, a rodada seguinte disparava até 20
// "Pedido pago" das últimas 24 h, inclusive de pedido já ENVIADO ou ENTREGUE. O reaviso
// atrasado só sai para pedido ainda em preparo ('pending', 'new', 'processing').
Deno.test("cron reavisa só o pedido ainda em preparo: enviado, entregue e cancelado ficam de fora", async () => {
  const r = await rodar([
    pedido("enviado", undefined, "pago", "shipping"),
    pedido("pendente", undefined, "pago", "pending"),
    pedido("entregue", undefined, "pago", "delivered"),
    pedido("cancelado", undefined, "pago", "cancelled"),
    pedido("em-preparo", undefined, "pago", "processing"),
  ]);
  assertEquals(r.tentados, ["pendente", "em-preparo"]);
  assertEquals(r.reservas, ["pedido_pago:pendente", "pedido_pago:em-preparo"]);
  assertEquals(r.confirmados, ["pedido_pago:pendente", "pedido_pago:em-preparo"]);
});

Deno.test("pedido enviado não ocupa a vaga dos 20 reavisos da rodada", async () => {
  const enviados = Array.from({ length: 21 }, (_, i) => pedido(`enviado-${i}`, undefined, "pago", "shipping"));
  const r = await rodar([...enviados, pedido("pendente", undefined, "pago", "pending")]);
  assertEquals(r.consultados, ["pendente"]);
  assertEquals(r.tentados, ["pendente"]);
});

Deno.test("cron não reavisa pedido enviado entre a busca e a releitura", async () => {
  const r = await rodar([pedido("enviado-agora"), pedido("livre")], [], {
    canceladoAntesDaReleitura: "enviado-agora",
    statusNaReleitura: "shipping",
  });
  assertEquals(r.consultados, ["enviado-agora", "livre"]);
  assertEquals(r.tentados, ["livre"]);
});

Deno.test("status nulo (o banco não deixa existir) não recebe reaviso: na dúvida, não se avisa", async () => {
  const r = await rodar([pedido("sem-status", undefined, "pago", null), pedido("livre")]);
  assertEquals(r.tentados, ["livre"]);
  assertEquals(r.confirmados, ["pedido_pago:livre"]);
});

// Lote 756 (R5): o cron não repete no log o erro do push service (que pode
// trazer o endereço da inscrição). Com o envio REAL falhando no fio, a linha
// de erro sai só com a mensagem, sem orderId nem o objeto do erro.
Deno.test("cron com o push real falhando loga o erro do envio sem detalhes", async () => {
  const service = pushServiceFalso({ "/p/falha": 500 });
  const par = await parVapidDeTeste();
  const anteriores = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"].map((n) => [n, Deno.env.get(n)] as const);
  Deno.env.set("VAPID_PUBLIC_KEY", par.publica);
  Deno.env.set("VAPID_PRIVATE_KEY", par.privada);
  const errorOriginal = console.error;
  const erros: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    erros.push(args);
  };
  try {
    const r = await rodar([pedido("livre")], [], {
      inscricaoDoPushReal: await inscricaoDeTeste(`${service.base}/p/falha`),
    });
    assertEquals(service.recebidas.length, 1);
    assertEquals(r.liberados, ["pedido_pago:livre"]);
    assertEquals(erros.some(([mensagem]) => String(mensagem).includes("falha ao enviar push")), true);
    assertEquals(erros.map((args) => args.length), erros.map(() => 1));
  } finally {
    console.error = errorOriginal;
    for (const [nome, valor] of anteriores) {
      if (valor === undefined) Deno.env.delete(nome);
      else Deno.env.set(nome, valor);
    }
    await service.encerrar();
  }
});
