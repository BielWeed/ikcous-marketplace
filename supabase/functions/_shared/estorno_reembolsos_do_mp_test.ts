import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  cicloSemEnvioPorPrevoo,
  conferirReembolsosDoMpAntesDoPost,
  consultarOrderDoEstorno,
  consultarTransacaoDaOrder,
  executarEstorno,
  type LinhaEstorno,
  MOTIVO_LINHA_INCERTA,
  MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO,
  MOTIVO_REEMBOLSOS_DO_MP_ILEGIVEIS,
  MOTIVO_SALDO_MUDOU_ANTES_DO_POST,
  MOTIVO_SALDO_NAO_COBRE_MAIS,
  type PedidoParaEstorno,
  type ResultadoEstorno,
} from "./estorno.ts";

/**
 * A "lacuna de reembolso" (achado A1 da caça de 02/12/2026): a lojista devolve
 * parte do dinheiro no PAINEL do Mercado Pago e, antes de o aviso (webhook)
 * chegar ao app, clica "Devolver" no app. O executor já fazia o GET da order
 * (para achar o id da transação), mas jogava fora a lista de reembolsos que vem
 * nela — e o MP aceita o POST enquanto restar saldo: a cliente recebia em dobro.
 *
 * A regra, no executor (um lugar para o clique e para o robô), DEPOIS do GET da
 * order e ANTES da autorização do banco (que carimba a linha como "pode ter
 * saído"): com os reembolsos que o MP mostra,
 *   1. processados + este valor > total pago         -> nada sai, terminal da casa
 *      (`recusado`; linha que pode já ter chegado ao MP: `tentar_depois`);
 *   2. com os em andamento, estoura o total OU o MP mostra mais dinheiro devolvido
 *      do que o ledger do app sabe (reembolso do painel ainda sem aviso)
 *                                                    -> nada sai, `tentar_depois`;
 *   3. forma ilegível (valor ausente, lista que não é lista, "devolvida" sem lista)
 *                                                    -> nada sai, `tentar_depois`.
 * Nenhum reembolso (ausente, vazio, só mortos) ou todos já explicados pelo
 * ledger: comportamento de sempre — POST.
 *
 * O dublê do MP é um GUARDIÃO: o teste conta os POSTs que chegam a ele. Um
 * mutante que pula a conferência reprova pela contagem de POSTs, não pelo
 * desfecho.
 */

const TOKEN = "TESTE_TOKEN";
const ORDER = "ORD01ABCDEFOLUIMWQKDXYZ01";
const PAGAMENTO = "PAY01XYZEXEMPLODETRANSA1";
const ID_LINHA = "11111111-1111-4111-8111-111111111111";

function linhaNova(extras: Partial<LinhaEstorno> = {}): LinhaEstorno {
  return {
    id: ID_LINHA,
    order_id: "22222222-2222-4222-8222-222222222222",
    amount: 40,
    status: "em_processamento",
    mp_refund_id: null,
    // só a marca deste ciclo; nunca teve POST
    tentativas: 1,
    criada_sob_autorizacao: true,
    post_autorizado_em: null,
    ...extras,
  };
}

/** Linha que o robô já autorizou antes: pode ter chegado ao MP. */
function linhaIncerta(extras: Partial<LinhaEstorno> = {}): LinhaEstorno {
  return linhaNova({ tentativas: 2, post_autorizado_em: "2026-12-01T10:00:00.000Z", ...extras });
}

function pedidoOrder(extras: Partial<PedidoParaEstorno> = {}): PedidoParaEstorno {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    gateway_payment_id: ORDER,
    total: 100,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    status: "delivered",
    ...extras,
  };
}

/**
 * O corpo do `GET /v1/orders/{id}` na forma que a casa já usa nos testes de
 * estorno (D3: `transactions` é OBJETO; os reembolsos moram em
 * `transactions.refunds[]`, valor em STRING com duas casas). `refunds`
 * `undefined` = o campo nem existe.
 */
function orderDoMp(refunds?: unknown, extras: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ORDER,
    status: "processed",
    status_detail: "accredited",
    transactions: {
      payments: [{ id: PAGAMENTO, status: "processed", amount: "100.00" }],
      ...(refunds === undefined ? {} : { refunds }),
    },
    ...extras,
  };
}

function refund(id: string, amount: string | number, status: string, extras: Record<string, unknown> = {}) {
  return { id, transaction_id: PAGAMENTO, amount, status, ...extras };
}

/** O MP dublado: conta os POSTs; responde ao refund-order como o MP responde. */
function mpGuardiao() {
  const chamadas: { url: string; metodo: string; corpo: unknown }[] = [];
  const f: typeof fetch = (entrada, init) => {
    const url = typeof entrada === "string" ? entrada : String(entrada instanceof URL ? entrada.href : entrada.url);
    const metodo = (init?.method ?? "GET").toUpperCase();
    chamadas.push({ url, metodo, corpo: init?.body ? JSON.parse(String(init.body)) : null });
    if (metodo === "POST") {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: ORDER,
            status: "processed",
            status_detail: "partially_refunded",
            transactions: { refunds: [refund("REF-NOVO", "40.00", "processed")] },
          }),
          { status: 201 },
        ),
      );
    }
    return Promise.resolve(new Response("{}", { status: 500 }));
  };
  return { f, chamadas, posts: () => chamadas.filter((c) => c.metodo === "POST") };
}

async function semLog<T>(fn: () => Promise<T>): Promise<T> {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

async function executar(
  linha: LinhaEstorno,
  order: Record<string, unknown> | null | "lanca",
  extras: Partial<Parameters<typeof executarEstorno>[0]> = {},
) {
  const pedido = extras.pedido ?? pedidoOrder();
  const mp = mpGuardiao();
  const contagem = { consultas: 0, autorizacoes: 0 };
  const resultado = await semLog(() =>
    executarEstorno({
      linha,
      pedido,
      token: TOKEN,
      buscar: mp.f,
      consultarOrderDoEstorno: () => {
        contagem.consultas++;
        return order === "lanca" ? Promise.reject(new Error("rede")) : Promise.resolve(order);
      },
      idsJaReivindicados: [],
      autorizarAntesDoPost: () => {
        contagem.autorizacoes++;
        return Promise.resolve({ decisao: "autorizado", pedido });
      },
      ...extras,
    })
  );
  return { resultado, mp, contagem };
}

/** O desfecho "segurou": nada saiu, nada foi perguntado ao banco, tentativa não conta. */
function assertSegurou(
  r: { resultado: ResultadoEstorno; mp: ReturnType<typeof mpGuardiao>; contagem: { autorizacoes: number } },
  motivo: string,
) {
  assertEquals(r.mp.posts().length, 0, "nenhum POST de reembolso pode sair");
  assertEquals(r.contagem.autorizacoes, 0, "o banco nem é consultado: a autorização carimbaria a linha como 'pode ter saído'");
  assertEquals(r.resultado.tipo, "tentar_depois");
  assertEquals((r.resultado as { motivo: string }).motivo, motivo);
  assertEquals(cicloSemEnvioPorPrevoo(r.resultado), true, "a tentativa deste ciclo não conta: nada saiu");
  assertEquals(
    (r.resultado as { diagnostico?: unknown }).diagnostico,
    undefined,
    "sem diagnóstico de POST: nenhum POST saiu",
  );
}

// ---------------------------------------------------------------------------
// REGRESSÃO — sem reembolso anterior o comportamento é IDÊNTICO ao de hoje
// ---------------------------------------------------------------------------

Deno.test("REG-1 - order sem nenhum reembolso: 1 POST, o MESMO desfecho e o MESMO corpo que o caminho antigo", async () => {
  const novo = await executar(linhaNova(), orderDoMp());
  assertEquals(novo.mp.posts().length, 1);
  assertEquals(novo.resultado.tipo, "concluido");
  assertEquals(novo.contagem.consultas, 1, "um único GET da order");
  assertEquals(novo.contagem.autorizacoes, 1);

  // O caminho antigo (só a transação, sem ver a lista) — o resultado e o corpo do POST não mudam.
  const mpAntigo = mpGuardiao();
  const antigo = await semLog(() =>
    executarEstorno({
      linha: linhaNova(),
      pedido: pedidoOrder(),
      token: TOKEN,
      buscar: mpAntigo.f,
      consultarTransacaoDaOrder: () => Promise.resolve(PAGAMENTO),
      idsJaReivindicados: [],
      autorizarAntesDoPost: () => Promise.resolve({ decisao: "autorizado", pedido: pedidoOrder() }),
    })
  );
  assertEquals(novo.resultado, antigo);
  assertEquals(novo.mp.posts()[0], mpAntigo.posts()[0]);
  assertEquals(novo.mp.posts()[0].url, `https://api.mercadopago.com/v1/orders/${ORDER}/refund`);
  assertEquals(novo.mp.posts()[0].corpo, { transactions: [{ id: PAGAMENTO, amount: "40.00" }] });
});

Deno.test("REG-2 - refunds vazio ou só MORTOS (canceled, cancelled, failed, rejected): não contam, 1 POST", async () => {
  for (
    const refunds of [
      [],
      [refund("R1", "30.00", "canceled")],
      [refund("R1", "30.00", "cancelled"), refund("R2", "30.00", "failed"), refund("R3", "99.00", "rejected")],
    ]
  ) {
    const r = await executar(linhaNova(), orderDoMp(refunds));
    assertEquals(r.mp.posts().length, 1, JSON.stringify(refunds));
    assertEquals(r.resultado.tipo, "concluido");
  }
});

Deno.test("REG-3 - reembolso que o ledger JÁ conhece (valor_estornado cobre o que o MP mostra): 1 POST", async () => {
  // Uma devolução anterior do próprio app (R$ 40, concluída): está no ledger e no MP.
  const pedido = pedidoOrder({ valor_estornado: 40 });
  const r = await executar(linhaNova({ amount: 20 }), orderDoMp([refund("REF-A", "40.00", "processed")]), { pedido });
  assertEquals(r.mp.posts().length, 1);
  assertEquals(r.resultado.tipo, "concluido");
});

Deno.test("REG-4 - centavos exatos: R$ 4,23 já devolvidos + R$ 45,77 num pedido de R$ 50 CABE (float recusaria)", async () => {
  // 50 - 4.23 = 45.769999999999996 em float: a conta em centavos inteiros fecha.
  const pedido = pedidoOrder({ total: 50, valor_estornado: 4.23 });
  const r = await executar(linhaNova({ amount: 45.77 }), orderDoMp([refund("REF-A", "4.23", "processed")]), { pedido });
  assertEquals(r.mp.posts().length, 1);
  assertEquals(r.resultado.tipo, "concluido");
});

Deno.test("REG-5 - só `consultarTransacaoDaOrder` (sem a nova injeção): como antes, sem a conferência — documentado", async () => {
  // Quem chama pelo caminho antigo não vê a lista de reembolsos. Os dois chamadores de
  // produção (edge e robô) usam a nova; ver os testes de fiação nos arquivos deles.
  const mp = mpGuardiao();
  const r = await semLog(() =>
    executarEstorno({
      linha: linhaNova(),
      pedido: pedidoOrder(),
      token: TOKEN,
      buscar: mp.f,
      consultarTransacaoDaOrder: () => Promise.resolve(PAGAMENTO),
      idsJaReivindicados: [],
      autorizarAntesDoPost: () => Promise.resolve({ decisao: "autorizado", pedido: pedidoOrder() }),
    })
  );
  assertEquals(r.tipo, "concluido");
  assertEquals(mp.posts().length, 1);
});

Deno.test("REG-6 - sem NENHUMA das duas consultas: tentar_depois, nenhum POST (falha fechada de sempre)", async () => {
  const mp = mpGuardiao();
  const r = await semLog(() =>
    executarEstorno({
      linha: linhaNova(),
      pedido: pedidoOrder(),
      token: TOKEN,
      buscar: mp.f,
      idsJaReivindicados: [],
      autorizarAntesDoPost: () => Promise.resolve({ decisao: "autorizado", pedido: pedidoOrder() }),
    })
  );
  assertEquals(r.tipo, "tentar_depois");
  assertEquals(mp.posts().length, 0);
});

Deno.test("REG-7 - consulta que lança, devolve null ou order sem transação: tentar_depois como antes, nenhum POST", async () => {
  for (const order of ["lanca", null, { id: ORDER, status: "processed", transactions: {} }] as const) {
    const r = await executar(linhaNova(), order);
    assertEquals(r.mp.posts().length, 0);
    assertEquals(r.resultado.tipo, "tentar_depois");
    assertEquals(r.contagem.autorizacoes, 0);
    // Aqui NÃO é o "segurou" da conferência: é a falha de sempre da consulta da transação.
    assertEquals(cicloSemEnvioPorPrevoo(r.resultado), false);
  }
});

// ---------------------------------------------------------------------------
// A1 — o reembolso feito POR FORA, antes do aviso chegar
// ---------------------------------------------------------------------------

Deno.test("A1 - R$ 40 devolvidos no painel do MP, ledger ainda em R$ 0, a lojista pede os mesmos R$ 40: NADA sai", async () => {
  const r = await executar(linhaNova(), orderDoMp([refund("REF-PAINEL", "40.00", "processed")]));
  assertSegurou(r, MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO);
});

Deno.test("A1b - reembolso do painel ainda `processing`, ou com status que o app não conhece: também segura", async () => {
  for (const status of ["processing", "in_process", "pending", "", "novo_status_do_mp"]) {
    const r = await executar(linhaNova(), orderDoMp([refund("REF-PAINEL", "10.00", status)]));
    assertSegurou(r, MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO);
  }
});

Deno.test("A1c - reembolso do painel menor que o saldo, ledger sem ele: segura (o app não sabe de quem é)", async () => {
  // R$ 10 do painel + R$ 40 do app = R$ 50 de R$ 100: cabe no total, mas o app não registrou os R$ 10.
  const r = await executar(linhaNova(), orderDoMp([refund("REF-PAINEL", "10.00", "processed")]));
  assertSegurou(r, MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO);
});

Deno.test("A1d - o painel devolveu MAIS do que o ledger e o MP também mostra o do app: o excedente segura", async () => {
  // Ledger sabe R$ 20 (REF-A); o MP mostra R$ 20 (REF-A) + R$ 15 do painel.
  const pedido = pedidoOrder({ valor_estornado: 20 });
  const r = await executar(
    linhaNova({ amount: 10 }),
    orderDoMp([refund("REF-A", "20.00", "processed"), refund("REF-PAINEL", "15.00", "processed")]),
    { pedido },
  );
  assertSegurou(r, MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO);
});

Deno.test("A1e - o aviso chegou e o ledger já registrou o do painel (valor_estornado = o que o MP mostra): volta ao fluxo normal", async () => {
  // Depois do webhook, o reembolso do painel é uma linha `sistema` do ledger: nada mais "sem registro".
  const pedido = pedidoOrder({ valor_estornado: 40 });
  const r = await executar(linhaNova({ amount: 30 }), orderDoMp([refund("REF-PAINEL", "40.00", "processed")]), { pedido });
  assertEquals(r.mp.posts().length, 1);
  assertEquals(r.resultado.tipo, "concluido");
});

Deno.test("A1f - rodar duas vezes o mesmo estado dá o mesmo desfecho e nunca grava nada (sem efeito colateral)", async () => {
  const order = orderDoMp([refund("REF-PAINEL", "40.00", "processed")]);
  const a = await executar(linhaNova(), order);
  const b = await executar(linhaNova(), order);
  assertEquals(a.resultado, b.resultado);
  assertEquals(a.mp.posts().length + b.mp.posts().length, 0);
});

// ---------------------------------------------------------------------------
// Estoura o total — o terminal que a casa já usa
// ---------------------------------------------------------------------------

Deno.test("EXC-1 - R$ 70 já devolvidos (processed) + R$ 40 pedidos > R$ 100: `recusado` da casa, nada sai, sem consultar o banco", async () => {
  const r = await executar(linhaNova(), orderDoMp([refund("REF-PAINEL", "70.00", "processed")]));
  assertEquals(r.resultado, { tipo: "recusado", motivo: MOTIVO_SALDO_NAO_COBRE_MAIS });
  assertEquals(r.mp.posts().length, 0);
  assertEquals(r.contagem.autorizacoes, 0, "linha nunca autorizada: recusar é seguro e libera a reserva");
});

Deno.test("EXC-2 - exatamente no limite NÃO estoura (R$ 60 + R$ 40 = R$ 100); um centavo a mais estoura", async () => {
  // Ledger sabendo dos R$ 60: cabe no centavo, POST.
  const cabe = await executar(linhaNova(), orderDoMp([refund("REF-A", "60.00", "processed")]), {
    pedido: pedidoOrder({ valor_estornado: 60 }),
  });
  assertEquals(cabe.mp.posts().length, 1);
  // Ledger sem os R$ 60 (reembolso do painel, aviso não chegou): no limite só segura (sem registro)...
  const limite = await executar(linhaNova(), orderDoMp([refund("REF-A", "60.00", "processed")]));
  assertSegurou(limite, MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO);
  // ...e com um centavo a mais estoura o total: o terminal da casa, com o texto DESTA conferência
  // (a guarda de entrada, que olha só o ledger, deixou passar: o ledger diz R$ 0 devolvidos).
  const estoura = await executar(linhaNova({ amount: 40.01 }), orderDoMp([refund("REF-A", "60.00", "processed")]));
  assertEquals(estoura.resultado, { tipo: "recusado", motivo: MOTIVO_SALDO_NAO_COBRE_MAIS });
  assertEquals(estoura.mp.posts().length, 0);
});

Deno.test("EXC-3 - a order consta como `refunded` (devolução TOTAL), com ou sem a lista: nada sai", async () => {
  const comLista = await executar(
    linhaNova(),
    orderDoMp([refund("REF-TOTAL", "100.00", "processed")], { status: "refunded", status_detail: "refunded" }),
  );
  assertEquals(comLista.resultado, { tipo: "recusado", motivo: MOTIVO_SALDO_NAO_COBRE_MAIS });
  assertEquals(comLista.mp.posts().length, 0);

  // Lista que não mostra todo o valor mas o status diz "devolvida": o status vence (nada mais a devolver).
  const listaIncompleta = await executar(
    linhaNova(),
    orderDoMp([refund("REF-1", "30.00", "processed")], { status: "refunded", status_detail: "refunded" }),
  );
  assertEquals(listaIncompleta.resultado, { tipo: "recusado", motivo: MOTIVO_SALDO_NAO_COBRE_MAIS });
  assertEquals(listaIncompleta.mp.posts().length, 0);
});

Deno.test("EXC-4 - o estouro depende de reembolso AINDA em andamento: segura (não termina: ele pode morrer)", async () => {
  // R$ 70 `processing` + R$ 40 > R$ 100, mas se o de R$ 70 for rejeitado a devolução caberia.
  const r = await executar(linhaNova(), orderDoMp([refund("REF-X", "70.00", "processing")]));
  assertSegurou(r, MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO);
});

Deno.test("EXC-5 - linha que PODE JÁ TER CHEGADO ao MP nunca termina por esta conferência: tentar_depois", async () => {
  // Outra linha (REF-A, R$ 70, já com id gravado: o ledger sabe qual é a dela, mas ainda em andamento,
  // valor_estornado = 0) — o MP mostra R$ 70 processados. O refund DESTA linha (carimbada) pode estar entre
  // os do MP: terminar a linha aqui soltaria uma reserva que talvez já virou dinheiro devolvido.
  const order = orderDoMp([refund("REF-A", "70.00", "processed")]);
  // A consulta do reenvio olha o MP com o `buscar` — o dublê entrega a mesma order.
  const mp = mpGuardiao();
  const buscarComGet: typeof fetch = (entrada, init) =>
    (init?.method ?? "GET") === "GET"
      ? Promise.resolve(new Response(JSON.stringify(order), { status: 200 }))
      : mp.f(entrada, init);
  const r = await executar(linhaIncerta(), order, { buscar: buscarComGet, idsJaReivindicados: ["REF-A"] });
  assertEquals(r.resultado.tipo, "tentar_depois");
  assertEquals((r.resultado as { motivo: string }).motivo, `${MOTIVO_SALDO_MUDOU_ANTES_DO_POST}; ${MOTIVO_LINHA_INCERTA}`);
  assertEquals(cicloSemEnvioPorPrevoo(r.resultado), true);
  assertEquals(r.contagem.consultas, 1, "a conferência do reenvio achou tudo explicado e liberou: chegou à nossa conferência");
  assertEquals(r.contagem.autorizacoes, 0);
  assertEquals(mp.posts().length, 0);
});

// ---------------------------------------------------------------------------
// Formas estranhas do corpo — na dúvida NÃO paga
// ---------------------------------------------------------------------------

Deno.test("DUV-1 - reembolso vivo com valor ausente, ilegível, zero ou negativo: segura (não dá para somar)", async () => {
  const formas: unknown[] = [
    { id: "R1", status: "processed" },
    { id: "R1", status: "processed", amount: null },
    { id: "R1", status: "processed", amount: "abc" },
    { id: "R1", status: "processed", amount: "" },
    { id: "R1", status: "processed", amount: "0.00" },
    { id: "R1", status: "processed", amount: -5 },
    { id: "R1", status: "processed", amount: { v: 1 } },
  ];
  for (const forma of formas) {
    const r = await executar(linhaNova(), orderDoMp([forma]));
    assertSegurou(r, MOTIVO_REEMBOLSOS_DO_MP_ILEGIVEIS);
  }
});

Deno.test("DUV-2 - `refunds` que não é lista, ou lista com item que não é objeto: segura", async () => {
  for (const refunds of [{ id: "R1", amount: "10.00", status: "processed" }, "R1", 7, [null], ["R1"], [[]]]) {
    const r = await executar(linhaNova(), orderDoMp(refunds));
    assertSegurou(r, MOTIVO_REEMBOLSOS_DO_MP_ILEGIVEIS);
  }
});

Deno.test("DUV-3 - a order diz que foi devolvida (refunded / partially_refunded) mas nenhum reembolso vivo aparece: segura", async () => {
  for (
    const extras of [
      { status: "refunded" },
      { status: "processed", status_detail: "partially_refunded" },
    ]
  ) {
    for (const refunds of [undefined, [], [refund("R1", "10.00", "canceled")]]) {
      const r = await executar(linhaNova(), orderDoMp(refunds, extras));
      // `status: refunded` já termina como devolvido por inteiro; o parcial segura por forma ilegível.
      if (extras.status === "refunded") {
        assertEquals(r.resultado.tipo, "recusado");
        assertEquals(r.mp.posts().length, 0);
      } else {
        assertSegurou(r, MOTIVO_REEMBOLSOS_DO_MP_ILEGIVEIS);
      }
    }
  }
});

Deno.test("DUV-4 - valor numérico (não string) e string com espaço são lidos; status em maiúsculas é o mesmo status", async () => {
  // R$ 40 do painel como NÚMERO, status "PROCESSED": segura como qualquer reembolso sem registro.
  const r = await executar(linhaNova(), orderDoMp([refund("R1", 40, "PROCESSED")]));
  assertSegurou(r, MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO);
  // Reembolso morto em maiúsculas não conta.
  const morto = await executar(linhaNova(), orderDoMp([refund("R1", "40.00", " Canceled ")]));
  assertEquals(morto.mp.posts().length, 1);
});

Deno.test("DUV-5 - `transactions` no formato lista (defesa que `refundsDaOrder` já aceita) lê os mesmos reembolsos", () => {
  const order = {
    id: ORDER,
    status: "processed",
    transactions: [{ refunds: [refund("R1", "70.00", "processed")] }],
  };
  const r = conferirReembolsosDoMpAntesDoPost({ order, linha: linhaNova(), pedido: pedidoOrder() });
  assertEquals(r, { tipo: "recusado", motivo: MOTIVO_SALDO_NAO_COBRE_MAIS });
});

// ---------------------------------------------------------------------------
// A função pura e as peças de apoio
// ---------------------------------------------------------------------------

Deno.test("PURA-1 - `conferirReembolsosDoMpAntesDoPost`: null = pode enviar; qualquer outra coisa é o desfecho SEM POST", () => {
  assertEquals(
    conferirReembolsosDoMpAntesDoPost({ order: orderDoMp(), linha: linhaNova(), pedido: pedidoOrder() }),
    null,
  );
  assertEquals(
    conferirReembolsosDoMpAntesDoPost({
      order: orderDoMp([refund("R1", "70.00", "processed")]),
      linha: linhaNova(),
      pedido: pedidoOrder(),
    }),
    { tipo: "recusado", motivo: MOTIVO_SALDO_NAO_COBRE_MAIS },
  );
  const seguro = conferirReembolsosDoMpAntesDoPost({
    order: orderDoMp([refund("R1", "10.00", "processed")]),
    linha: linhaNova(),
    pedido: pedidoOrder(),
  });
  assertEquals(seguro?.tipo, "tentar_depois");
});

Deno.test("PURA-2 - o texto que a CLIENTE lê não carrega valor, id do MP nem código", () => {
  for (const texto of [MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO, MOTIVO_REEMBOLSOS_DO_MP_ILEGIVEIS]) {
    assert(!/R\$|\d|REF|PAY|ORD/.test(texto), texto);
    assertStringIncludes(texto, "nada foi enviado");
  }
});

Deno.test("CONSULTA-1 - `consultarOrderDoEstorno` devolve a order (um GET autenticado); falha vira null; `consultarTransacaoDaOrder` continua devolvendo a transação", async () => {
  const chamadas: { url: string; auth: string }[] = [];
  const buscar: typeof fetch = (entrada, init) => {
    chamadas.push({ url: String(entrada), auth: (init?.headers as Record<string, string>).Authorization });
    return Promise.resolve(new Response(JSON.stringify(orderDoMp([refund("R1", "10.00", "processed")])), { status: 200 }));
  };
  const order = await consultarOrderDoEstorno({ orderId: ORDER, token: TOKEN, buscar });
  assertEquals(order?.id, ORDER);
  assertEquals(chamadas, [{ url: `https://api.mercadopago.com/v1/orders/${ORDER}`, auth: `Bearer ${TOKEN}` }]);

  assertEquals(await consultarTransacaoDaOrder({ orderId: ORDER, token: TOKEN, buscar }), PAGAMENTO);

  const falha: typeof fetch = () => Promise.resolve(new Response("{}", { status: 500 }));
  assertEquals(await semLog(() => consultarOrderDoEstorno({ orderId: ORDER, token: TOKEN, buscar: falha })), null);
  assertEquals(await semLog(() => consultarTransacaoDaOrder({ orderId: ORDER, token: TOKEN, buscar: falha })), null);
});
