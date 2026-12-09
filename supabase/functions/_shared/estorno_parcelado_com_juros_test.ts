import { assertEquals, assertNotEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  confirmarPorConsulta,
  decidirConclusaoPelaConsulta,
  executarEstorno,
  interpretarResposta,
  type LinhaEstorno,
  MOTIVO_DEVOLVIDO_POR_FORA_EM_PARCELAS,
  type PedidoParaEstorno,
  type ResultadoEstorno,
} from "./estorno.ts";

/**
 * ESTORNO DE PEDIDO PAGO NO CARTÃO PARCELADO COM JUROS (caça r0912, achado 1).
 *
 * O pedido grava `total = 100,00`; o cartão parcelado com juros captura
 * R$ 111,23 (`total_paid_amount`). O estorno integral pelo app omite o `amount`
 * (devolução total) e o MP devolve o valor FINANCIADO: o refund vem de 111,23,
 * e a linha do ledger é de 100,00. A exigência antiga de igualdade exata
 * (11123 === 10000) fazia a linha ser dada como concluída sem id, ou ficar
 * em_processamento para sempre. A regra nova aceita UM refund do valor da
 * captura como sendo o da linha — só com a captura provada pela régua de juros
 * da casa (`prova-de-pagamento.ts`), só na linha que cobre o total do pedido,
 * nunca acima da captura. O ledger continua somando o PRINCIPAL (100,00).
 *
 * Nenhum `fetch` real: o MP é um dublê que conta as chamadas.
 */

const TOKEN = "TESTE_TOKEN";
const ORDER = "ORD01ABCDEFOLUIMWQKDXYZ01";
const PAGAMENTO = "PAY01XYZEXEMPLODETRANSA1";
const ID_LINHA = "11111111-1111-4111-8111-111111111111";

function linhaNova(extras: Partial<LinhaEstorno> = {}): LinhaEstorno {
  return {
    id: ID_LINHA,
    order_id: "22222222-2222-4222-8222-222222222222",
    amount: 100,
    status: "em_processamento",
    mp_refund_id: null,
    tentativas: 1,
    criada_sob_autorizacao: true,
    post_autorizado_em: null,
    ...extras,
  };
}

function pedidoDe100(extras: Partial<PedidoParaEstorno> = {}): PedidoParaEstorno {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    gateway_payment_id: ORDER,
    total: 100,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    status: "cancelled",
    ...extras,
  };
}

type Refund = Record<string, unknown>;

function refund(id: string, amount: string, status: string, extras: Refund = {}): Refund {
  return { id, transaction_id: PAGAMENTO, amount, status, ...extras };
}

/**
 * O `GET /v1/orders/{id}` de um cartão parcelado em 3x. Principal 100,00;
 * `capturado` é o `total_paid_amount` (o que o cartão pagou, com juros).
 * `installment_amount` fecha com as parcelas (3 x 37,08 = 111,24, a um centavo
 * de distância, dentro do que a régua aceita).
 */
function orderDoGet(
  refunds: Refund[] | undefined,
  opcoes: { capturado?: string; parcela?: string; parcelas?: number; tipo?: string; status?: string } = {},
): Record<string, unknown> {
  return {
    id: ORDER,
    status: opcoes.status ?? "processed",
    status_detail: opcoes.status === "refunded" ? "refunded" : "accredited",
    total_amount: "100.00",
    total_paid_amount: opcoes.capturado ?? "111.23",
    transactions: {
      payments: [{
        id: PAGAMENTO,
        status: "processed",
        amount: "100.00",
        paid_amount: opcoes.capturado ?? "111.23",
        payment_method: {
          type: opcoes.tipo ?? "credit_card",
          installments: opcoes.parcelas ?? 3,
          installment_amount: opcoes.parcela ?? "37.08",
        },
      }],
      ...(refunds === undefined ? {} : { refunds }),
    },
  };
}

/** O que o POST de refund responde: a order com o refund criado (a doc traz só `refunds`). */
function respostaDoPost(refunds: Refund[]): Record<string, unknown> {
  return {
    id: ORDER,
    status: "refunded",
    status_detail: "refunded",
    transactions: { refunds },
  };
}

type Rota = { metodo: string; trecho: string; status: number; corpo?: unknown };

function mp(rotas: Rota[]) {
  const chamadas: { url: string; metodo: string; corpo: unknown }[] = [];
  const f: typeof fetch = (entrada, init) => {
    const url = typeof entrada === "string" ? entrada : String(entrada instanceof URL ? entrada.href : entrada.url);
    const metodo = (init?.method ?? "GET").toUpperCase();
    chamadas.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null });
    const rota = rotas.find((r) => r.metodo === metodo && url.includes(r.trecho));
    return Promise.resolve(
      rota
        ? new Response(rota.corpo === undefined ? "" : JSON.stringify(rota.corpo), { status: rota.status })
        : new Response("", { status: 500 }),
    );
  };
  return { f, chamadas };
}

/** Roda o executor inteiro, com a order do GET (a mesma que o clique e o robô passam). */
function executar(args: {
  linha?: LinhaEstorno;
  pedido?: PedidoParaEstorno;
  orderAntes: Record<string, unknown> | null;
  rotas: Rota[];
  ids?: string[];
}) {
  const pedido = args.pedido ?? pedidoDe100();
  const dublê = mp(args.rotas);
  const resultado = executarEstorno({
    linha: args.linha ?? linhaNova(),
    pedido,
    token: TOKEN,
    buscar: dublê.f,
    consultarOrderDoEstorno: () => Promise.resolve(args.orderAntes),
    idsJaReivindicados: args.ids ?? [],
    autorizarAntesDoPost: () => Promise.resolve({ decisao: "autorizado", pedido }),
  });
  return { resultado, dublê };
}

const POST_REFUND = { metodo: "POST", trecho: `/v1/orders/${ORDER}/refund` };

// ---------------------------------------------------------------------------
// A) POST: o refund devolvido pelo valor financiado
// ---------------------------------------------------------------------------

Deno.test("juros A1 - POST 201 com refund 111,23 'processing': em_processamento COM o id, nunca concluido sem id", async () => {
  const { resultado, dublê } = executar({
    orderAntes: orderDoGet(undefined),
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.23", "processing")]) }],
  });
  const r = await resultado;
  assertEquals(r.tipo, "em_processamento");
  assertEquals((r as { mp_refund_id: string | null }).mp_refund_id, "REF1");
  assertEquals((r as { mp_status: string }).mp_status, "processing");
  // O pedido é de 100,00 e a linha cobre o total: o POST sai SEM `amount`
  // (devolução total), exatamente como antes.
  const posts = dublê.chamadas.filter((c) => c.metodo === "POST");
  assertEquals(posts.length, 1);
  assertEquals(posts[0].corpo, { transactions: [{ id: PAGAMENTO }] });
});

Deno.test("juros A2 - POST 201 com refund 111,23 'processed': concluido com o id do refund, valor da linha (100,00)", async () => {
  const { resultado } = executar({
    orderAntes: orderDoGet(undefined),
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.23", "processed")]) }],
  });
  const r = await resultado;
  assertEquals(r.tipo, "concluido");
  assertEquals((r as { mp_refund_id: string }).mp_refund_id, "REF1");
  // O ledger soma o PRINCIPAL: o juros não entra em `valor_estornado`.
  assertEquals((r as { valor: number }).valor, 100);
});

Deno.test("juros A3 - o refund pelo PRINCIPAL (100,00) continua concluindo como sempre", async () => {
  const processed = await executar({
    orderAntes: orderDoGet(undefined),
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "100.00", "processed")]) }],
  }).resultado;
  assertEquals(processed.tipo, "concluido");
  assertEquals((processed as { mp_refund_id: string }).mp_refund_id, "REF1");

  const processing = await executar({
    orderAntes: orderDoGet(undefined),
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "100.00", "processing")]) }],
  }).resultado;
  assertEquals(processing.tipo, "em_processamento");
  assertEquals((processing as { mp_refund_id: string | null }).mp_refund_id, "REF1");
});

Deno.test("juros A4 - refund 111,23 num pedido SEM juros (captura = total): NÃO é aceito como o da linha", async () => {
  // Cartão em 3x, mas o MP capturou exatamente 100,00 (parcelado sem juros).
  const semJuros = orderDoGet(undefined, { capturado: "100.00", parcela: "33.33" });
  const r = await executar({
    orderAntes: semJuros,
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.23", "processing")]) }],
  }).resultado;
  // Sem candidato do valor da linha: o contrato antigo (nunca reivindica refund
  // de valor alheio — id vazio; a consulta esclarece), nunca o id REF1.
  assertNotEquals((r as { mp_refund_id?: string | null }).mp_refund_id, "REF1");
  assertEquals((r as { mp_refund_id?: string | null }).mp_refund_id, "");
});

Deno.test("juros A5 - refund MAIOR que a captura (111,24 contra 111,23): NÃO é aceito", async () => {
  const r = await executar({
    orderAntes: orderDoGet(undefined),
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.24", "processed")]) }],
  }).resultado;
  assertEquals((r as { mp_refund_id?: string | null }).mp_refund_id, "");
  // E um centavo ABAIXO da captura também não casa (só a captura inteira).
  const abaixo = await executar({
    orderAntes: orderDoGet(undefined),
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.22", "processed")]) }],
  }).resultado;
  assertEquals((abaixo as { mp_refund_id?: string | null }).mp_refund_id, "");
});

Deno.test("juros A6 - estorno PARCIAL não muda: linha de 50 não reivindica o refund de 111,23; o de 50 continua casando", async () => {
  const pedido = pedidoDe100();
  const refundFinanciado = await executar({
    linha: linhaNova({ amount: 50 }),
    pedido,
    orderAntes: orderDoGet(undefined),
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.23", "processing")]) }],
  }).resultado;
  assertEquals((refundFinanciado as { mp_refund_id?: string | null }).mp_refund_id, "");

  const refundDoParcial = await executar({
    linha: linhaNova({ amount: 50 }),
    pedido,
    orderAntes: orderDoGet(undefined),
    rotas: [{
      ...POST_REFUND,
      status: 201,
      corpo: { ...respostaDoPost([refund("REF2", "50.00", "processing")]), status: "processed", status_detail: "partially_refunded" },
    }],
  }).resultado;
  assertEquals(refundDoParcial.tipo, "em_processamento");
  assertEquals((refundDoParcial as { mp_refund_id: string | null }).mp_refund_id, "REF2");
});

Deno.test("juros A7 - captura NÃO provada (sem a order com o pagamento): o refund de 111,23 não é aceito, como antes", async () => {
  // Quem não injeta a order inteira (só o id da transação) não tem a captura:
  // falha fechada, o contrato de antes.
  const pedido = pedidoDe100();
  const dublê = mp([{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.23", "processing")]) }]);
  const r = await executarEstorno({
    linha: linhaNova(),
    pedido,
    token: TOKEN,
    buscar: dublê.f,
    consultarTransacaoDaOrder: () => Promise.resolve(PAGAMENTO),
    idsJaReivindicados: [],
    autorizarAntesDoPost: () => Promise.resolve({ decisao: "autorizado", pedido }),
  });
  assertEquals((r as { mp_refund_id?: string | null }).mp_refund_id, "");

  // Cartão à vista, débito ou parcelas inválidas: nunca há "captura financiada".
  // E captura acima do teto de juros da casa (50% do principal): também não.
  const casos: Array<[Parameters<typeof orderDoGet>[1], string]> = [
    [{ parcelas: 1 }, "111.23"],
    [{ tipo: "debit_card" }, "111.23"],
    [{ capturado: "160.00", parcela: "53.33" }, "160.00"],
  ];
  for (const [opcoes, valorDoRefund] of casos) {
    const o = await executar({
      orderAntes: orderDoGet(undefined, opcoes),
      rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", valorDoRefund, "processed")]) }],
    }).resultado;
    assertEquals((o as { mp_refund_id?: string | null }).mp_refund_id, "", JSON.stringify(opcoes));
  }
});

Deno.test("juros A8 - refund financiado que OUTRA linha já reivindicou: nunca concluido (tentar_depois), a consulta decide", async () => {
  const r = await executar({
    orderAntes: orderDoGet(undefined),
    ids: ["REF1"],
    rotas: [{ ...POST_REFUND, status: 201, corpo: respostaDoPost([refund("REF1", "111.23", "processed")]) }],
  }).resultado;
  assertEquals(r.tipo, "tentar_depois");
});

Deno.test("juros A9 - interpretarResposta direto: sem a order da captura o comportamento é o antigo; com ela, casa o refund financiado", () => {
  const corpo = respostaDoPost([refund("REF1", "111.23", "processing")]);
  const antigo = interpretarResposta(201, corpo, linhaNova(), pedidoDe100());
  assertEquals((antigo as { mp_refund_id?: string | null }).mp_refund_id, "");
  const novo = interpretarResposta(201, corpo, linhaNova(), pedidoDe100(), [], orderDoGet(undefined));
  assertEquals(novo, { tipo: "em_processamento", mp_refund_id: "REF1", mp_status: "processing" });
});

// ---------------------------------------------------------------------------
// B) GET: a consulta (cron, webhook, reenvio, 4296/order_already_refunded)
// ---------------------------------------------------------------------------

Deno.test("juros B1 - consulta GET com refund 111,23 'processed': concluido com o id REF1 e o valor da linha (100,00)", async () => {
  const get = orderDoGet([refund("REF1", "111.23", "processed")], { status: "refunded" });
  const dublê = mp([{ metodo: "GET", trecho: `/v1/orders/${ORDER}`, status: 200, corpo: get }]);
  const r = await confirmarPorConsulta({ buscar: dublê.f, token: TOKEN, linha: linhaNova(), pedido: pedidoDe100(), idsJaReivindicados: [] });
  assertEquals(r.tipo, "concluido");
  assertEquals((r as { mp_refund_id: string }).mp_refund_id, "REF1");
  assertEquals((r as { valor: number }).valor, 100);
});

Deno.test("juros B2 - consulta com refund 111,23 'processing' (não terminal): nada de concluir, tentar_depois", () => {
  const r = decidirConclusaoPelaConsulta({
    corpo: orderDoGet([refund("REF1", "111.23", "processing")], { status: "refunded" }),
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    temPreVeredito: false,
  });
  assertEquals(r.tipo, "tentar_depois");
});

Deno.test("juros B3 - POST 400 order_already_refunded + GET com o refund 111,23: conclui com o id (antes: falhou 'por fora em parcelas')", async () => {
  const get = orderDoGet([refund("REF1", "111.23", "processed")], { status: "refunded" });
  const { resultado } = executar({
    orderAntes: orderDoGet(undefined),
    rotas: [
      { ...POST_REFUND, status: 400, corpo: { error: "invalid_request", error_messages: [{ code: "order_already_refunded" }] } },
      { metodo: "GET", trecho: `/v1/orders/${ORDER}`, status: 200, corpo: get },
    ],
  });
  const r = await resultado;
  assertEquals(r.tipo, "concluido");
  assertEquals((r as { mp_refund_id: string }).mp_refund_id, "REF1");
});

Deno.test("juros B4 - consulta: o refund de 100,00 (principal) continua concluindo", () => {
  const r = decidirConclusaoPelaConsulta({
    corpo: orderDoGet([refund("REF1", "100.00", "processed")], { status: "refunded" }),
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    temPreVeredito: false,
  });
  assertEquals(r.tipo, "concluido");
  assertEquals((r as { mp_refund_id: string }).mp_refund_id, "REF1");
});

Deno.test("juros B5 - consulta: pedido SEM juros e refund 111,23, ou refund acima da captura: NÃO conclui", () => {
  const consulta = (corpo: Record<string, unknown>): ResultadoEstorno =>
    decidirConclusaoPelaConsulta({ corpo, ehPayments: false, linha: linhaNova(), pedido: pedidoDe100(), temPreVeredito: false });

  const semJuros = consulta(orderDoGet([refund("REF1", "111.23", "processed")], { capturado: "100.00", parcela: "33.33", status: "refunded" }));
  assertEquals(semJuros.tipo, "tentar_depois");

  const acimaDaCaptura = consulta(orderDoGet([refund("REF1", "111.24", "processed")], { status: "refunded" }));
  assertEquals(acimaDaCaptura.tipo, "tentar_depois");

  // Com pré-veredito do MP (order_already_refunded), a recusa continua sendo a de sempre.
  const comVeredito = decidirConclusaoPelaConsulta({
    corpo: orderDoGet([refund("REF1", "111.24", "processed")], { status: "refunded" }),
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    temPreVeredito: true,
  });
  assertEquals(comVeredito.tipo, "falhou");
});

Deno.test("juros B6 - consulta: DOIS refunds que somam a captura continuam como o código já decide (por fora, em parcelas) — nunca concluem a linha", () => {
  const corpo = orderDoGet(
    [refund("REF1", "60.00", "processed"), refund("REF2", "51.23", "processed")],
    { status: "refunded" },
  );
  const semVeredito = decidirConclusaoPelaConsulta({
    corpo,
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    temPreVeredito: false,
  });
  assertEquals(semVeredito.tipo, "tentar_depois");
  const comVeredito = decidirConclusaoPelaConsulta({
    corpo,
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    temPreVeredito: true,
  });
  assertEquals(comVeredito.tipo, "falhou");
  assertEquals((comVeredito as { motivo: string }).motivo, MOTIVO_DEVOLVIDO_POR_FORA_EM_PARCELAS);
});

Deno.test("juros B7 - consulta: o refund financiado já reivindicado por OUTRA linha não conclui esta (um refund credita UMA linha)", () => {
  const r = decidirConclusaoPelaConsulta({
    corpo: orderDoGet([refund("REF1", "111.23", "processed")], { status: "refunded" }),
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    idsJaReivindicados: ["REF1"],
    temPreVeredito: false,
  });
  assertEquals(r.tipo, "tentar_depois");
});

Deno.test("juros B8 - consulta: refund financiado ao lado de OUTRO reembolso vivo, ou com saldo já devolvido: contradição, não conclui", () => {
  const comOutroVivo = decidirConclusaoPelaConsulta({
    corpo: orderDoGet(
      [refund("REF1", "111.23", "processed"), refund("REFX", "20.00", "processed")],
      { status: "refunded" },
    ),
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    temPreVeredito: false,
  });
  assertEquals(comOutroVivo.tipo, "tentar_depois");

  // Um refund MORTO ao lado não atrapalha.
  const comMorto = decidirConclusaoPelaConsulta({
    corpo: orderDoGet(
      [refund("REF1", "111.23", "processed"), refund("REFM", "100.00", "rejected")],
      { status: "refunded" },
    ),
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100(),
    temPreVeredito: false,
  });
  assertEquals(comMorto.tipo, "concluido");
  assertEquals((comMorto as { mp_refund_id: string }).mp_refund_id, "REF1");

  // A linha cobre o total, mas o pedido já tinha devolução: não é o reembolso integral.
  const comSaldoJaDevolvido = decidirConclusaoPelaConsulta({
    corpo: orderDoGet([refund("REF1", "111.23", "processed")], { status: "refunded" }),
    ehPayments: false,
    linha: linhaNova(),
    pedido: pedidoDe100({ valor_estornado: 10 }),
    temPreVeredito: false,
  });
  assertEquals(comSaldoJaDevolvido.tipo, "tentar_depois");
});

Deno.test("juros B9 - consulta: estorno PARCIAL (linha de 50) não casa o refund de 111,23", () => {
  const r = decidirConclusaoPelaConsulta({
    corpo: orderDoGet([refund("REF1", "111.23", "processed")], { status: "refunded" }),
    ehPayments: false,
    linha: linhaNova({ amount: 50 }),
    pedido: pedidoDe100(),
    temPreVeredito: false,
  });
  assertEquals(r.tipo, "tentar_depois");
});
