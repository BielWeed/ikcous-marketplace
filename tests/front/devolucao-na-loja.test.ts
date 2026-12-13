// Quando o painel pode "Registrar devolução" na própria loja: pedido entregue,
// pago na mão (inclui balcão, com ou sem conta). Pedido pago pelo Mercado Pago
// fica de fora. O prazo da loja NÃO é decidido aqui: quem confere é o banco.
import { describe, expect, it } from "vitest";

import { podeRegistrarDevolucaoNaLoja } from "@/lib/devolucao-na-loja";

type Pedido = Parameters<typeof podeRegistrarDevolucaoNaLoja>[0];

const PAGO_NA_MAO: Pedido = {
  status: "delivered",
  paymentStatus: "recebido_na_entrega",
  paymentMethod: "cash",
  gatewayPaymentId: null,
};

const CASOS: readonly [string, Partial<Pedido>, boolean][] = [
  ["dinheiro recebido na entrega", {}, true],
  ["PIX na mão", { paymentMethod: "pix" }, true],
  ["maquininha", { paymentMethod: "card" }, true],
  ["marcado como pago", { paymentStatus: "pago" }, true],
  ["pago depois de vencer", { paymentStatus: "pago_apos_expirar" }, true],
  ["sem o campo da cobrança", { gatewayPaymentId: undefined }, true],

  ["pedido pendente", { status: "pending" }, false],
  ["pedido em preparo", { status: "processing" }, false],
  ["pedido a caminho", { status: "shipping" }, false],
  ["pedido cancelado", { status: "cancelled" }, false],

  ["aguardando pagamento", { paymentStatus: "aguardando" }, false],
  ["pagamento recusado", { paymentStatus: "recusado" }, false],
  ["cobrança expirada", { paymentStatus: "expirado" }, false],
  ["dinheiro já estornado", { paymentStatus: "estornado" }, false],
  ["sem estado de pagamento (antigo)", { paymentStatus: null }, false],
  ["cache sem o estado", { paymentStatus: undefined }, false],

  ["pago pelo app", { paymentMethod: "online", paymentStatus: "pago" }, false],
  [
    "cobrança do Mercado Pago em outra forma",
    { paymentMethod: "pix", gatewayPaymentId: "ORD01ABC" },
    false,
  ],
];

describe("podeRegistrarDevolucaoNaLoja", () => {
  it.each(CASOS)("%s", (_nome, mudanca, esperado) => {
    expect(podeRegistrarDevolucaoNaLoja({ ...PAGO_NA_MAO, ...mudanca })).toBe(
      esperado,
    );
  });
});
