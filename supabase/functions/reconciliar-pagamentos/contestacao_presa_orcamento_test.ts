/**
 * Integração do orçamento da rodada (`tempoRestanteDaRodada` + `agora`) com
 * `reconsultarContestacoesPresas` dentro do cron `reconciliar-pagamentos`.
 *
 * Prova que o tempo gasto nas etapas anteriores (pagamentos/estornos) é
 * composto com o orçamento local da reconsulta (25 s) e o teto do batimento,
 * interrompendo antes de estourar `ORCAMENTO_TOTAL_MS` (115 s).
 *
 * Nada aqui toca rede nem banco: cliente Supabase e Mercado Pago são dublês.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const SEGREDO = "segredo-reconciliacao-orcamento-contestacao";
const HORA = 60 * 60 * 1000;
const ORCAMENTO_TOTAL_MS = 115_000;
const BASE_AGORA = Date.parse("2026-10-04T12:00:00.000Z");

const PEDIDO_1 = "11111111-1111-4111-8111-111111111111";
const PEDIDO_2 = "22222222-2222-4222-8222-222222222222";
const PEDIDO_3 = "33333333-3333-4333-8333-333333333333";

const ORDER_1 = "ORDTST01CONTESTACAOPRESA000001";
const ORDER_2 = "ORDTST01CONTESTACAOPRESA000002";
const ORDER_3 = "ORDTST01CONTESTACAOPRESA000003";

Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
Deno.env.set("MP_ACCESS_TOKEN", "token-de-teste-orcamento-contestacao");

function requisicao(): Request {
  return new Request("http://localhost/reconciliar-pagamentos", {
    method: "POST",
    headers: { "x-reconciliacao-secret": SEGREDO },
  });
}

function orderContestada(orderId: string, pedidoId: string, idx: number) {
  return {
    id: orderId,
    status: "charged_back",
    status_detail: "in_process",
    external_reference: pedidoId,
    total_amount: "149.90",
    transactions: {
      payments: [{
        id: `PAY${idx}`,
        amount: "149.90",
        status: "charged_back",
        status_detail: "in_process",
        payment_method: { id: "credit_card", type: "credit_card" },
      }],
      chargebacks: [{
        id: `CBK${idx}`,
        case_id: `CASE${idx}`,
        transaction_id: `PAY${idx}`,
        status: "",
      }],
    },
  };
}

interface ConfigCenario {
  /** Quantos ms o ciclo anterior (pagamentos/estornos) já consumiu antes da reconsulta. */
  gastosAntesDasContestacoesMs: number;
  /** Quantos ms cada consulta GET /v1/orders/{id} na reconsulta consome no relógio. */
  msPorPedidoNaReconsulta: number;
  /** Quantidade de pedidos com contestação presa (1 a 3). */
  quantidadeDePedidos?: number;
  /** Teto customizado de batimento para validar a reserva em `tempoRestanteDaRodada`. */
  tetoDoBatimentoMs?: number;
}

const CATALOGO_PEDIDOS = [
  { id: PEDIDO_1, linhaId: "L1", order: ORDER_1, idx: 1 },
  { id: PEDIDO_2, linhaId: "L2", order: ORDER_2, idx: 2 },
  { id: PEDIDO_3, linhaId: "L3", order: ORDER_3, idx: 3 },
] as const;

async function executarCenario(cfg: ConfigCenario) {
  let relogioMs = BASE_AGORA;
  const ordensConsultadas: string[] = [];
  const filtrosLtContestacao: string[] = [];
  const avisosLog: string[] = [];
  const errosLog: string[] = [];

  const itens = CATALOGO_PEDIDOS.slice(0, cfg.quantidadeDePedidos ?? 3);
  const velha = new Date(BASE_AGORA - 7 * HORA).toISOString();
  const pedidosPorId = new Map<string, (typeof CATALOGO_PEDIDOS)[number]>(
    itens.map((item) => [item.id, item]),
  );
  const itensPorOrder = new Map<string, (typeof CATALOGO_PEDIDOS)[number]>(
    itens.map((item) => [item.order, item]),
  );

  const cadeiaContestacoes = (dados: unknown[], registrarLt = false) => {
    const q = {
      eq: () => q,
      lt: (_coluna: string, valor: string) => {
        if (registrarLt) filtrosLtContestacao.push(valor);
        return q;
      },
      order: () => q,
      limit: () => q,
      then: (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
        Promise.resolve({ data: dados, error: null }).then(res, rej),
    };
    return q;
  };

  const supabase = {
    rpc: (nome: string, _args?: Record<string, unknown>) => {
      if (nome === "pagamentos_a_reconciliar") {
        return Promise.resolve({ data: [], error: null });
      }
      if (nome === "registrar_contestacao_no_ledger") {
        return Promise.resolve({
          data: { resultado: "ja_reservado", aviso: null, valor_estornado: 0 },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
    from(tabela: string) {
      if (tabela === "app_settings") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          }),
        };
      }
      if (tabela === "order_status_history") {
        const q = {
          eq: () => q,
          neq: () => q,
          not: () => q,
          is: () => q,
          in: () => q,
          lt: () => q,
          gte: () => q,
          order: () => q,
          limit: () => q,
          then: (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
            Promise.resolve({ data: [], error: null }).then(res, rej),
        };
        return { select: () => q };
      }
      if (tabela === "marketplace_orders") {
        let filtroId: string | null = null;
        const q = {
          eq: (col: string, valor: string) => {
            if (col === "id") filtroId = valor;
            return q;
          },
          neq: () => q,
          is: () => q,
          in: () => q,
          not: () => q,
          lt: () => q,
          lte: () => q,
          gt: () => q,
          gte: () => q,
          or: () => q,
          order: () => q,
          limit: () => q,
          range: () => q,
          maybeSingle: () => {
            const item = filtroId ? pedidosPorId.get(filtroId) : undefined;
            return Promise.resolve({
              data: item
                ? {
                  id: item.id,
                  gateway_payment_id: item.order,
                  total: 149.9,
                  total_amount: null,
                  valor_estornado: 0,
                  payment_status: "pago",
                  paid_at: "2026-10-01T00:00:00Z",
                  status: "paid",
                }
                : null,
              error: null,
            });
          },
          then: (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
            Promise.resolve({ data: [], error: null }).then(res, rej),
        };
        return { select: () => q };
      }
      if (tabela === "order_refunds") {
        return {
          select: (colunas: string) => {
            if (colunas.trim() === "id, order_id, updated_at") {
              return cadeiaContestacoes(
                itens.map((item) => ({
                  id: item.linhaId,
                  order_id: item.id,
                  updated_at: velha,
                })),
                true,
              );
            }
            if (colunas.trim() === "id, mp_chargeback_id, mp_chargeback_case_id") {
              return cadeiaContestacoes(
                itens.map((item) => ({
                  id: item.linhaId,
                  mp_chargeback_id: null,
                  mp_chargeback_case_id: null,
                })),
              );
            }
            // Leitura da fila de estornos (imediatamente anterior às contestações):
            // simula o tempo já consumido por pagamentos + estornos na rodada.
            const filaEstornos = {
              in: () => filaEstornos,
              neq: () => filaEstornos,
              lt: () => filaEstornos,
              order: () => filaEstornos,
              limit: () => {
                relogioMs += cfg.gastosAntesDasContestacoesMs;
                return Promise.resolve({ data: [], error: null });
              },
            };
            return filaEstornos;
          },
          update: () => cadeiaContestacoes([]),
        };
      }
      // Demais tabelas auxiliares (histórico de cancelamentos, batimento, saúde, etc.)
      const generica = {
        select: () => generica,
        eq: () => generica,
        neq: () => generica,
        not: () => generica,
        in: () => generica,
        is: () => generica,
        lt: () => generica,
        lte: () => generica,
        gt: () => generica,
        gte: () => generica,
        or: () => generica,
        order: () => generica,
        limit: () => generica,
        range: () => generica,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        upsert: () => Promise.resolve({ data: null, error: null }),
        then: (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
          Promise.resolve({ data: [], error: null }).then(res, rej),
      };
      return generica;
    },
  };

  const fetchImpl = (url: string | URL | Request): Promise<Response> => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    const matchOrder = u.match(/\/v1\/orders\/([^/?]+)$/);
    if (matchOrder) {
      const orderId = matchOrder[1];
      ordensConsultadas.push(orderId);
      relogioMs += cfg.msPorPedidoNaReconsulta;
      const item = itensPorOrder.get(orderId);
      if (item) {
        return Promise.resolve(
          new Response(JSON.stringify(orderContestada(item.order, item.id, item.idx)), { status: 200 }),
        );
      }
      return Promise.resolve(new Response("{}", { status: 404 }));
    }
    const matchCaso = u.match(/\/v1\/chargebacks\/([^/?]+)$/);
    if (matchCaso) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ id: matchCaso[1], amount: 149.9, currency: "BRL", coverage_applied: null }),
          { status: 200 },
        ),
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };

  const [origError, origWarn, origLog] = [console.error, console.warn, console.log];
  console.error = (...args: unknown[]) => {
    errosLog.push(args.map(String).join(" "));
  };
  console.warn = (...args: unknown[]) => {
    avisosLog.push(args.map(String).join(" "));
  };
  console.log = () => {};
  try {
    const resposta = await handler(requisicao(), {
      supabase: supabase as never,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      vendedorId: "1234567",
      agora: () => relogioMs,
      tetoDoBatimentoMs: cfg.tetoDoBatimentoMs,
      enviarComprovante: () => Promise.resolve(),
      enviarAvisoAtrasado: () => Promise.resolve(),
      enviarPush: () => Promise.resolve(),
      enviarPushContado: () => Promise.resolve(1),
      varredura: { desligada: true },
      checagemDaChave: { desligada: true },
      avisoDoEmailDaLoja: { desligado: true },
    });
    return {
      status: resposta.status,
      corpo: await resposta.json(),
      tempoDecorridoFinalMs: relogioMs - BASE_AGORA,
      ordensConsultadas,
      filtrosLtContestacao,
      avisosLog,
      errosLog,
    };
  } finally {
    [console.error, console.warn, console.log] = [origError, origWarn, origLog];
  }
}

Deno.test("orçamento da rodada: estornos consomem 106 s (sobram 4 s antes do batimento) -> reconsulta faz só o 1º pedido e para abaixo de ORCAMENTO_TOTAL_MS", async () => {
  const r = await executarCenario({
    gastosAntesDasContestacoesMs: 106_000,
    msPorPedidoNaReconsulta: 5_000,
    quantidadeDePedidos: 3,
  });

  assertEquals(r.status, 200);
  assertEquals(r.errosLog, [], "nenhum erro silencioso no ciclo");
  assertEquals(r.corpo.contestacoes.vistas, 1, "deve interromper antes do 2º pedido quando tempoRestanteDaRodada esgota");
  assertEquals(r.corpo.contestacoes.reconsultadas, 1);
  assertEquals(r.ordensConsultadas, [ORDER_1]);
  assert(
    r.tempoDecorridoFinalMs < ORCAMENTO_TOTAL_MS,
    `esperava terminar abaixo de ${ORCAMENTO_TOTAL_MS} ms, mas consumiu ${r.tempoDecorridoFinalMs} ms`,
  );
  assert(
    r.avisosLog.some((linha) => linha.includes("orçamento de tempo da reconsulta esgotado") && linha.includes("2 pedido(s)")),
    r.avisosLog.join("\n"),
  );
});

Deno.test("borda: rodada já chega com tempoRestanteDaRodada negativo (112 s gastos) -> garante progresso em exatamente 1 pedido e interrompe", async () => {
  const r = await executarCenario({
    gastosAntesDasContestacoesMs: 112_000,
    msPorPedidoNaReconsulta: 1_000,
    quantidadeDePedidos: 3,
  });

  assertEquals(r.status, 200);
  assertEquals(r.errosLog, []);
  assertEquals(r.corpo.contestacoes.vistas, 1);
  assertEquals(r.ordensConsultadas, [ORDER_1]);
  assert(r.tempoDecorridoFinalMs < ORCAMENTO_TOTAL_MS);
});

Deno.test("relógio da rodada (`agora`): com rodada folgada, orçamento local de 25 s usa o `agora` injetado e interrompe após o 2º pedido", async () => {
  const r = await executarCenario({
    gastosAntesDasContestacoesMs: 0,
    msPorPedidoNaReconsulta: 15_000,
    quantidadeDePedidos: 3,
  });

  assertEquals(r.status, 200);
  assertEquals(r.errosLog, []);
  assertEquals(r.corpo.contestacoes.vistas, 2, "1º gasta 15 s (sobram 10 s), 2º gasta +15 s (total 30 s > 25 s) -> para antes do 3º");
  assertEquals(r.ordensConsultadas, [ORDER_1, ORDER_2]);
});

Deno.test("fronteira exata: `tetoDoBatimentoMs` customizado zera `tempoRestanteDaRodada` em 0 ms após o 1º pedido -> interrompe antes do 2º", async () => {
  const r = await executarCenario({
    gastosAntesDasContestacoesMs: 95_000,
    msPorPedidoNaReconsulta: 5_000,
    quantidadeDePedidos: 2,
    tetoDoBatimentoMs: 15_000,
  });

  assertEquals(r.status, 200);
  assertEquals(r.errosLog, []);
  assertEquals(r.corpo.contestacoes.vistas, 1);
  assertEquals(r.ordensConsultadas, [ORDER_1]);
});

Deno.test("relógio da rodada (`agora`): filtro de idade mínima de 6 h da reconsulta usa `deps.agora` em vez de Date.now()", async () => {
  const r = await executarCenario({
    gastosAntesDasContestacoesMs: 0,
    msPorPedidoNaReconsulta: 100,
    quantidadeDePedidos: 1,
  });

  assertEquals(r.status, 200);
  assertEquals(r.errosLog, []);
  assertEquals(r.filtrosLtContestacao, ["2026-10-04T06:00:00.000Z"]);
});

Deno.test("controle positivo: com folga no orçamento da rodada e no orçamento local, reconsulta todos os 3 pedidos", async () => {
  const r = await executarCenario({
    gastosAntesDasContestacoesMs: 10_000,
    msPorPedidoNaReconsulta: 1_000,
    quantidadeDePedidos: 3,
  });

  assertEquals(r.status, 200);
  assertEquals(r.errosLog, []);
  assertEquals(r.corpo.contestacoes.vistas, 3);
  assertEquals(r.corpo.contestacoes.reconsultadas, 3);
  assertEquals(r.ordensConsultadas, [ORDER_1, ORDER_2, ORDER_3]);
});
