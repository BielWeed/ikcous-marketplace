// @ts-nocheck
/**
 * Varredura do Mercado Pago (02/12/2026) — a CLASSIFICAÇÃO de cada cobrança aprovada que o MP lista (B4).
 *
 * `classificarOrder` é função PURA: recebe a order do MP, a linha do pedido no banco (ou `null`), o relógio e os
 * `application_id` das cobranças que CASARAM com pedidos deste banco na mesma varredura, e devolve a classe.
 * A tabela do plano, mais as 3 mudanças da emenda do crítico de desenho (02/12):
 *   * `application_id`: o formato UUID da referência NÃO prova que a venda é desta loja (a conta do MP pode ter
 *     outro canal). Só acusa "sem pedido" se o `application_id` da cobrança for igual ao das que casaram; se
 *     nenhuma casou, não acusa nada nessa rodada;
 *   * aprovada = `processed` E `status_detail` em `accredited|partially_refunded` (reembolso total deixa
 *     `processed/refunded`) E `type` "online";
 *   * "pedido pago conhecido" = `paid_at` preenchido OU `payment_status` em pago, pago_apos_expirar, estornado,
 *     recebido_na_entrega; `recebido_na_entrega` com a mesma cobrança vai só para o log.
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  applicationIdsQueCasaram,
  classificarOrder,
  MINUTOS_PARA_A_ORDER_ASSENTAR,
  pedidoPagoConhecido,
  TIPOS_ACUSADOS_PELA_VARREDURA,
  valorDaOrder,
} from "./varredura-do-mercado-pago.ts";

const MINUTO = 60_000;
const AGORA = Date.UTC(2026, 12 - 1, 2, 15, 0, 0);
const PEDIDO_ID = "3f2b8c1e-7a4d-4e6b-9c1a-5d2e8f0a1b2c";
const ORDER_ID = "ORD01JP84C939T20S0P1DN382FQ6K";
const APP = "874202490252970";
const APPS = new Set([APP]);

function iso(ms: number) {
  return new Date(ms).toISOString();
}

function order(mudar: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    type: "online",
    status: "processed",
    status_detail: "accredited",
    external_reference: PEDIDO_ID,
    total_amount: "50.00",
    total_paid_amount: "50.00",
    created_date: iso(AGORA - 3 * 60 * MINUTO),
    last_updated_date: iso(AGORA - 120 * MINUTO),
    integration_data: { application_id: APP },
    ...mudar,
  };
}

function pedido(mudar: Record<string, unknown> = {}) {
  return { id: PEDIDO_ID, gateway_payment_id: ORDER_ID, payment_status: "aguardando", paid_at: null, ...mudar };
}

function classe(o = order(), p: unknown = pedido(), extra: Record<string, unknown> = {}) {
  return classificarOrder({ order: o, pedido: p, agoraMs: AGORA, applicationIdsDaLoja: APPS, ...extra });
}

// ── a tabela do plano ────────────────────────────────────────────────────

const NAO_UUID = [undefined, null, "", "   ", "ext_ref_1234", 12345, {}, `${PEDIDO_ID}x`, PEDIDO_ID.slice(0, -1), "3f2b8c1e7a4d4e6b9c1a5d2e8f0a1b2c"];
for (const ref of NAO_UUID) {
  Deno.test(`referência ${JSON.stringify(ref) ?? "ausente"} (sem formato de identificador do app): fora_do_app`, () => {
    assertEquals(classe(order({ external_reference: ref }), null), "fora_do_app");
    assertEquals(classe(order({ external_reference: ref }), pedido()), "fora_do_app");
  });
}

Deno.test("referência UUID em maiúsculas é UUID", () => {
  assertEquals(classe(order({ external_reference: PEDIDO_ID.toUpperCase() })), "aprovado_nao_confirmado");
});

const NAO_APROVADAS: Array<[string, Record<string, unknown>]> = [
  ["status created", { status: "created" }],
  ["status processing", { status: "processing" }],
  ["status canceled", { status: "canceled" }],
  ["status expired", { status: "expired" }],
  ["status failed", { status: "failed" }],
  ["status refunded", { status: "refunded" }],
  ["status em maiúsculas", { status: "PROCESSED" }],
  ["status ausente", { status: undefined }],
  ["reembolso total (processed/refunded)", { status_detail: "refunded" }],
  ["processed sem status_detail", { status_detail: undefined }],
  ["processed com status_detail desconhecido", { status_detail: "pending_review" }],
  ["tipo qr (presencial)", { type: "qr" }],
  ["tipo point (maquininha)", { type: "point" }],
  ["tipo ausente", { type: undefined }],
];
for (const [nome, mudar] of NAO_APROVADAS) {
  Deno.test(`não aprovada — ${nome}: nao_aprovada (nunca acusa)`, () => {
    assertEquals(classe(order(mudar), null), "nao_aprovada");
    assertEquals(classe(order(mudar), pedido()), "nao_aprovada");
  });
}

Deno.test("aprovada é processed/accredited OU processed/partially_refunded (reembolso parcial ainda é dinheiro recebido)", () => {
  assertEquals(classe(order({ status_detail: "accredited" })), "aprovado_nao_confirmado");
  assertEquals(classe(order({ status_detail: "partially_refunded" })), "aprovado_nao_confirmado");
});

Deno.test("a 1ª regra é o formato da referência: referência torta + status não aprovado = fora_do_app", () => {
  assertEquals(classe(order({ external_reference: "x", status: "created" })), "fora_do_app");
});

const ASSENTA = MINUTOS_PARA_A_ORDER_ASSENTAR * MINUTO;

Deno.test("o prazo de assentar é de 60 minutos", () => {
  assertEquals(MINUTOS_PARA_A_ORDER_ASSENTAR, 60);
});

Deno.test("atualizada há menos de 60 min: em_voo (o webhook pode ainda estar a caminho)", () => {
  for (const ha of [0, MINUTO, 30 * MINUTO, 59 * MINUTO + 59_000]) {
    const o = order({ last_updated_date: iso(AGORA - ha) });
    assertEquals(classe(o, null), "em_voo");
    assertEquals(classe(o, pedido()), "em_voo");
  }
});

Deno.test("a fronteira dos 60 min: 59min59s é em_voo; 60min exatos já vale como assentada", () => {
  assertEquals(classe(order({ last_updated_date: iso(AGORA - ASSENTA + 1_000) })), "em_voo");
  assertEquals(classe(order({ last_updated_date: iso(AGORA - ASSENTA) })), "aprovado_nao_confirmado");
  assertEquals(classe(order({ last_updated_date: iso(AGORA - ASSENTA - 1_000) })), "aprovado_nao_confirmado");
});

Deno.test("data no futuro (relógio do MP adiantado): em_voo", () => {
  assertEquals(classe(order({ last_updated_date: iso(AGORA + 5 * MINUTO) })), "em_voo");
});

for (const data of [undefined, null, "", "   ", "ontem", "2026-13-45", 12345, {}]) {
  Deno.test(`data de atualização ilegível ${JSON.stringify(data) ?? "ausente"}: em_voo (na dúvida, não acusa)`, () => {
    assertEquals(classe(order({ last_updated_date: data }), null), "em_voo");
  });
}

// ── sem linha no banco: a prova de que a venda é desta loja ─────────────

Deno.test("sem linha no banco E application_id igual ao das cobranças que casaram: aprovado_sem_pedido", () => {
  assertEquals(classe(order(), null), "aprovado_sem_pedido");
  assertEquals(
    classificarOrder({ order: order(), pedido: undefined, agoraMs: AGORA, applicationIdsDaLoja: APPS }),
    "aprovado_sem_pedido",
  );
});

Deno.test("sem linha no banco e NENHUMA cobrança casou na varredura: sem_prova_da_loja (nada é acusado nessa rodada)", () => {
  assertEquals(classe(order(), null, { applicationIdsDaLoja: new Set() }), "sem_prova_da_loja");
});

Deno.test("sem linha no banco e application_id DIFERENTE (outro canal da mesma conta): fora_do_app", () => {
  assertEquals(classe(order({ integration_data: { application_id: "999" } }), null), "fora_do_app");
});

for (const integration of [undefined, null, {}, { application_id: "" }, { application_id: null }, "x"]) {
  Deno.test(`sem linha no banco e order sem application_id legível (${JSON.stringify(integration) ?? "ausente"}): fora_do_app`, () => {
    assertEquals(classe(order({ integration_data: integration }), null), "fora_do_app");
  });
}

Deno.test("application_id numérico vale como texto", () => {
  assertEquals(classe(order({ integration_data: { application_id: 874202490252970 } }), null, { applicationIdsDaLoja: new Set(["874202490252970"]) }), "aprovado_sem_pedido");
});

// ── com linha no banco ───────────────────────────────────────────────────

const NAO_PAGOS_ABERTOS = ["aguardando", "expirado", "pendente", null, undefined, ""];
for (const status of NAO_PAGOS_ABERTOS) {
  Deno.test(`mesma cobrança, pedido ${JSON.stringify(status) ?? "sem estado"} e sem paid_at: aprovado_nao_confirmado`, () => {
    assertEquals(classe(order(), pedido({ payment_status: status })), "aprovado_nao_confirmado");
  });
  Deno.test(`cobrança diferente, pedido ${JSON.stringify(status) ?? "sem estado"} e sem paid_at: aprovado_sem_cobranca_gravada`, () => {
    assertEquals(classe(order(), pedido({ payment_status: status, gateway_payment_id: "ORD0OUTRA" })), "aprovado_sem_cobranca_gravada");
  });
}

for (const status of ["recusado", "cancelado"]) {
  Deno.test(`mesma cobrança, pedido ${JSON.stringify(status)} e sem paid_at: aprovado_em_pedido_encerrado (não rebaixa o registro do webhook)`, () => {
    assertEquals(classe(order(), pedido({ payment_status: status })), "aprovado_em_pedido_encerrado");
  });
  Deno.test(`cobrança diferente, pedido ${JSON.stringify(status)} e sem paid_at: aprovado_sem_cobranca_gravada`, () => {
    assertEquals(classe(order(), pedido({ payment_status: status, gateway_payment_id: "ORD0OUTRA" })), "aprovado_sem_cobranca_gravada");
  });
}

for (const vaga of [null, undefined, "", "12345678901", "ORD0OUTRA"]) {
  Deno.test(`cobrança gravada ${JSON.stringify(vaga) ?? "ausente"} (nula ou outra), pedido não pago: aprovado_sem_cobranca_gravada`, () => {
    assertEquals(classe(order(), pedido({ gateway_payment_id: vaga })), "aprovado_sem_cobranca_gravada");
  });
}

for (const status of ["pago", "pago_apos_expirar", "estornado"]) {
  Deno.test(`mesma cobrança, pedido ${status}: ok (o app sabe)`, () => {
    assertEquals(classe(order(), pedido({ payment_status: status })), "ok");
  });
  Deno.test(`cobrança diferente, pedido ${status}: outra_cobranca (só log)`, () => {
    assertEquals(classe(order(), pedido({ payment_status: status, gateway_payment_id: "ORD0OUTRA" })), "outra_cobranca");
  });
}

Deno.test("paid_at preenchido basta para ser pedido pago conhecido, qualquer que seja o estado", () => {
  assertEquals(classe(order(), pedido({ paid_at: iso(AGORA - 90 * MINUTO), payment_status: "aguardando" })), "ok");
  assertEquals(
    classe(order(), pedido({ paid_at: iso(AGORA - 90 * MINUTO), payment_status: "expirado", gateway_payment_id: "ORD0OUTRA" })),
    "outra_cobranca",
  );
});

Deno.test("recebido_na_entrega com a MESMA cobrança vai só para o log (senão todo Pix pago depois vira alarme)", () => {
  assertEquals(classe(order(), pedido({ payment_status: "recebido_na_entrega" })), "recebido_na_entrega");
});

Deno.test("recebido_na_entrega com OUTRA cobrança também não acusa: outra_cobranca (só log)", () => {
  assertEquals(classe(order(), pedido({ payment_status: "recebido_na_entrega", gateway_payment_id: "ORD0OUTRA" })), "outra_cobranca");
});

Deno.test("pedidoPagoConhecido: paid_at OU um dos 4 estados", () => {
  for (const s of ["pago", "pago_apos_expirar", "estornado", "recebido_na_entrega"]) {
    assertEquals(pedidoPagoConhecido({ payment_status: s, paid_at: null }), true, s);
  }
  assertEquals(pedidoPagoConhecido({ payment_status: "aguardando", paid_at: "2026-12-02T10:00:00Z" }), true);
  for (const s of ["aguardando", "expirado", "recusado", "cancelado", null, undefined, "PAGO"]) {
    assertEquals(pedidoPagoConhecido({ payment_status: s, paid_at: null }), false, String(s));
  }
  assertEquals(pedidoPagoConhecido({ payment_status: "aguardando", paid_at: "" }), false, "texto vazio não é carimbo");
  assertEquals(pedidoPagoConhecido(null), false);
});

Deno.test("vaga 'verificando:' (cobrança em verificação pela criar-pagamento): em_voo, qualquer que seja o resto", () => {
  for (const status of ["aguardando", "pago", "expirado"]) {
    assertEquals(classe(order(), pedido({ gateway_payment_id: "verificando:abc:123", payment_status: status })), "em_voo");
  }
});

Deno.test("a idade vem ANTES de olhar o pedido: order recente + pedido ausente = em_voo, não aprovado_sem_pedido", () => {
  assertEquals(classe(order({ last_updated_date: iso(AGORA - 10 * MINUTO) }), null), "em_voo");
});

Deno.test("só 4 classes acusam (viram anotação e aviso); as outras ficam no log", () => {
  assertEquals([...TIPOS_ACUSADOS_PELA_VARREDURA], [
    "aprovado_sem_pedido",
    "aprovado_sem_cobranca_gravada",
    "aprovado_nao_confirmado",
    "aprovado_em_pedido_encerrado",
  ]);
});

// ── o valor ──────────────────────────────────────────────────────────────

Deno.test("valorDaOrder: total_paid_amount; se ilegível, total_amount; senão null", () => {
  assertEquals(valorDaOrder({ total_paid_amount: "47.28", total_amount: "50.00" }), 47.28);
  assertEquals(valorDaOrder({ total_paid_amount: 47.28, total_amount: "50.00" }), 47.28);
  assertEquals(valorDaOrder({ total_paid_amount: "abc", total_amount: "50.00" }), 50);
  assertEquals(valorDaOrder({ total_paid_amount: null, total_amount: "50.00" }), 50);
  assertEquals(valorDaOrder({ total_amount: "50.00" }), 50);
  assertEquals(valorDaOrder({ total_paid_amount: "", total_amount: "12.5" }), 12.5);
  assertEquals(valorDaOrder({ total_paid_amount: "abc", total_amount: "xyz" }), null);
  assertEquals(valorDaOrder({}), null);
  assertEquals(valorDaOrder(null), null);
  assertEquals(valorDaOrder({ total_paid_amount: -5, total_amount: "50.00" }), 50, "negativo é ilegível");
  assertEquals(valorDaOrder({ total_paid_amount: Number.NaN, total_amount: "50.00" }), 50);
});

// ── os application_id que casaram ────────────────────────────────────────

Deno.test("applicationIdsQueCasaram: só cobrança aprovada, de pedido que EXISTE e tem ESSA cobrança gravada", () => {
  const casada = order({ id: "ORD1", external_reference: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", integration_data: { application_id: "111" } });
  const outraCobranca = order({ id: "ORD2", external_reference: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", integration_data: { application_id: "222" } });
  const semPedido = order({ id: "ORD3", external_reference: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", integration_data: { application_id: "333" } });
  const naoAprovada = order({ id: "ORD4", external_reference: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "created", integration_data: { application_id: "444" } });
  const semApp = order({ id: "ORD5", external_reference: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", integration_data: {} });
  const numerico = order({ id: "ORD6", external_reference: "ffffffff-ffff-4fff-8fff-ffffffffffff", integration_data: { application_id: 555 } });
  const pedidos = new Map([
    ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", pedido({ gateway_payment_id: "ORD1" })],
    ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", pedido({ gateway_payment_id: "ORD0OUTRA" })],
    ["dddddddd-dddd-4ddd-8ddd-dddddddddddd", pedido({ gateway_payment_id: "ORD4" })],
    ["eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", pedido({ gateway_payment_id: "ORD5" })],
    ["ffffffff-ffff-4fff-8fff-ffffffffffff", pedido({ gateway_payment_id: "ORD6" })],
  ]);
  const ids = applicationIdsQueCasaram([casada, outraCobranca, semPedido, naoAprovada, semApp, numerico], pedidos);
  assertEquals([...ids].sort(), ["111", "555"]);
});

Deno.test("applicationIdsQueCasaram: conta também a order recente (em_voo) que casou — o casamento é prova, a idade não importa", () => {
  const recente = order({ last_updated_date: iso(AGORA - 5 * MINUTO) });
  const ids = applicationIdsQueCasaram([recente], new Map([[PEDIDO_ID, pedido()]]));
  assertEquals([...ids], [APP]);
});

Deno.test("applicationIdsQueCasaram: lista vazia, pedidos vazios, lixo na lista — conjunto vazio, sem lançar", () => {
  assertEquals(applicationIdsQueCasaram([], new Map()).size, 0);
  assertEquals(applicationIdsQueCasaram([order()], new Map()).size, 0);
  assertEquals(applicationIdsQueCasaram([null, "x", 5, undefined], new Map([[PEDIDO_ID, pedido()]])).size, 0);
});
