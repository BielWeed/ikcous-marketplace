import {
  type PedidoParaEtiqueta,
  elegibilidadeDaEtiqueta,
} from "@/lib/elegibilidade-da-etiqueta";
import { describe, expect, it } from "vitest";

const CPF_VALIDO = "52998224725";

function pedidoFreteGratisPromo(
  over: Partial<PedidoParaEtiqueta> = {},
): PedidoParaEtiqueta {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    status: "processing",
    payment_status: "pago",
    shipping: 0,
    shipping_cost: 0,
    tracking_code: null,
    shipping_label_id: null,
    shipping_label_url: null,
    notes: "Frete Escolhido: Frete Grátis (Promoção) (Prazo: não calculado)",
    shipping_option_id: "free-shipping-promo",
    cpf: CPF_VALIDO,
    ...over,
  };
}

describe("elegibilidadeDaEtiqueta — Frete Grátis (Promoção) para fora da região", () => {
  it("pedido pago com free-shipping-promo e CPF válido entra em escolher_servico", () => {
    const r = elegibilidadeDaEtiqueta(pedidoFreteGratisPromo());
    expect(r).toEqual({ estado: "escolher_servico" });
  });

  it("aceita também pago_apos_expirar e recebido_na_entrega com free-shipping-promo", () => {
    expect(
      elegibilidadeDaEtiqueta(
        pedidoFreteGratisPromo({ payment_status: "pago_apos_expirar" }),
      ),
    ).toEqual({ estado: "escolher_servico" });
    expect(
      elegibilidadeDaEtiqueta(
        pedidoFreteGratisPromo({ payment_status: "recebido_na_entrega" }),
      ),
    ).toEqual({ estado: "escolher_servico" });
  });

  it("free-shipping-promo sem CPF pede CPF antes de oferecer o seletor", () => {
    const r = elegibilidadeDaEtiqueta(pedidoFreteGratisPromo({ cpf: null }));
    expect(r).toEqual({
      estado: "precisa_cpf",
      servico: "Frete Grátis (Promoção)",
      cpfInvalido: false,
    });
  });

  it("free-shipping-promo sem nota e sem CPF usa o rótulo padrão 'Frete Grátis (Promoção)'", () => {
    const r = elegibilidadeDaEtiqueta(
      pedidoFreteGratisPromo({ cpf: "", notes: null }),
    );
    expect(r).toEqual({
      estado: "precisa_cpf",
      servico: "Frete Grátis (Promoção)",
      cpfInvalido: false,
    });
  });

  it("free-shipping-promo com CPF inválido marca cpfInvalido: true", () => {
    const r = elegibilidadeDaEtiqueta(
      pedidoFreteGratisPromo({ cpf: "11111111111" }),
    );
    expect(r).toEqual({
      estado: "precisa_cpf",
      servico: "Frete Grátis (Promoção)",
      cpfInvalido: true,
    });
  });

  it("já emitida vence free-shipping-promo (mesmo sem CPF)", () => {
    const r = elegibilidadeDaEtiqueta(
      pedidoFreteGratisPromo({
        cpf: null,
        shipping_label_id: "lbl-promo-1",
        situacao_da_compra: "confirmada",
      }),
    );
    expect(r).toEqual({ estado: "emitida" });
  });

  it.each(["cancelled", "delivered", "returned"])(
    "status %s continua indisponível mesmo em free-shipping-promo",
    (status) => {
      const r = elegibilidadeDaEtiqueta(pedidoFreteGratisPromo({ status }));
      expect(r.estado).toBe("indisponivel");
    },
  );

  it("pagamento não confirmado continua indisponível mesmo em free-shipping-promo", () => {
    const r = elegibilidadeDaEtiqueta(
      pedidoFreteGratisPromo({ payment_status: "aguardando" }),
    );
    expect(r.estado).toBe("indisponivel");
  });

  it.each([
    null,
    "flat-fee-nacional",
    "local-delivery",
    "store-pickup",
    "superfrete-1",
    "frenet-31",
    "algo-desconhecido",
  ])("controle: %s continua indisponível (não abre seletor)", (opcao) => {
    const r = elegibilidadeDaEtiqueta(
      pedidoFreteGratisPromo({ shipping_option_id: opcao as string | null }),
    );
    expect(r.estado).toBe("indisponivel");
  });
});
