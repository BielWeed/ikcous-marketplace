// LOTE-772: o predicado que a lista "Meus pedidos" e a ficha leem para dizer
// "a loja não confirmou a tempo". O sinal do banco sozinho não basta: só vale
// para pedido CANCELADO. Teste direto, sem montar tela, para que tirar o
// `status === "cancelled"` caia aqui e não só no teste do cartão.
import { describe, expect, it } from "vitest";

import { canceladoPorFaltaDeConfirmacao } from "@/lib/cancelado-sem-confirmacao";

describe("canceladoPorFaltaDeConfirmacao", () => {
  it("cancelado com o sinal do banco: sim", () => {
    expect(
      canceladoPorFaltaDeConfirmacao({
        status: "cancelled",
        canceladoPorFaltaDeConfirmacao: true,
      }),
    ).toBe(true);
  });

  it.each(["pending", "processing", "shipping", "delivered"] as const)(
    "%s com o sinal ligado: não (o sinal só vale para cancelado)",
    (status) => {
      expect(
        canceladoPorFaltaDeConfirmacao({
          status,
          canceladoPorFaltaDeConfirmacao: true,
        }),
      ).toBe(false);
    },
  );

  it("cancelado sem o sinal: não (é um cancelamento comum)", () => {
    expect(
      canceladoPorFaltaDeConfirmacao({
        status: "cancelled",
        canceladoPorFaltaDeConfirmacao: false,
      }),
    ).toBe(false);
  });
});
