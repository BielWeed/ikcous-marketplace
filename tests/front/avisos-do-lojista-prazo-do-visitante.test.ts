import { describe, expect, it } from "vitest";

import { type EntradaDeAvisos, montarAvisos } from "@/utils/avisos-do-lojista";

// lote-792: o pedido de VISITANTE sem pagamento pelo app é cancelado sozinho se
// a loja não aceitar em 72 h. No sino, o "esperando você" desse pedido passa a
// dizer ATÉ QUANDO aceitar — o mesmo prazo do cartão do pedido
// (`prazoParaAceitarVisitante`). Pedido de quem tem conta, ou pago pelo app,
// não vence assim e não ganha prazo.

const VAZIO: EntradaDeAvisos = {
  pedidos: [],
  perguntasPendentes: 0,
  avaliacoes: [],
  produtos: [],
};

const ESPACO_SEM_QUEBRA = String.fromCodePoint(160);
const legivel = (texto: string) => texto.replaceAll(ESPACO_SEM_QUEBRA, " ");

function detalhe(pedido: Partial<EntradaDeAvisos["pedidos"][number]>): string {
  const [aviso] = montarAvisos({
    ...VAZIO,
    pedidos: [
      {
        id: "p1",
        customer_name: "Maria",
        total: 100,
        // Sábado, 28/11 às 10:00 de São Paulo: vence terça, 01/12, às 10h.
        created_at: "2026-11-28T13:00:00+00:00",
        user_id: null,
        payment_method: "cash",
        status: "pending",
        ...pedido,
      },
    ],
  });
  return legivel(aviso.detalhe);
}

describe("sino — o pedido de visitante diz até quando aceitar", () => {
  it("visitante na entrega/retirada: valor e o prazo das 72 h", () => {
    expect(detalhe({})).toBe("R$ 100,00 — aceite até terça-feira, 10h");
  });

  it("forma de pagamento nula também vence no banco, e também ganha o prazo", () => {
    expect(detalhe({ payment_method: null })).toBe(
      "R$ 100,00 — aceite até terça-feira, 10h",
    );
  });

  it("quem tem conta, pago pelo app ou já aceito: só o valor", () => {
    expect(detalhe({ user_id: "u-1" })).toBe("R$ 100,00");
    expect(detalhe({ payment_method: "online" })).toBe("R$ 100,00");
    expect(detalhe({ status: "processing" })).toBe("R$ 100,00");
  });

  it("linha sem as colunas do visitante (leitura antiga) não inventa prazo", () => {
    expect(
      detalhe({
        user_id: undefined,
        payment_method: undefined,
        status: undefined,
      }),
    ).toBe("R$ 100,00");
  });
});

// Terça, 15/12, às 10h de São Paulo (depois do início da regra de conta): vence
// terça, 22/12, às 10h (`expirar_pedidos_vencidos`, migration 20261703000000).
const DE_CONTA = {
  user_id: "u-1",
  created_at: "2026-12-15T13:00:00+00:00",
};

describe("sino — o pedido de conta também diz até quando aceitar", () => {
  it("conta na entrega/retirada, sem aceite: valor e o prazo de 7 dias com a data", () => {
    expect(detalhe(DE_CONTA)).toBe(
      "R$ 100,00 — aceite até terça-feira, 22/12, 10h",
    );
    expect(detalhe({ ...DE_CONTA, payment_method: null })).toBe(
      "R$ 100,00 — aceite até terça-feira, 22/12, 10h",
    );
  });

  it("fora do que o banco cancela: antes do início, online, aceito ou com cobrança", () => {
    for (const sobre of [
      { created_at: "2026-12-03T17:59:59+00:00" },
      { payment_method: "online" },
      { status: "processing" },
      { gateway_payment_id: "cobranca-ficticia" },
    ]) {
      expect(detalhe({ ...DE_CONTA, ...sobre })).toBe("R$ 100,00");
    }
  });
});

describe("sino — pendente já marcado como pago não vence", () => {
  it("visitante ou conta com o recebimento registrado: só o valor", () => {
    expect(detalhe({ payment_status: "recebido_na_entrega" })).toBe(
      "R$ 100,00",
    );
    expect(
      detalhe({ ...DE_CONTA, payment_status: "recebido_na_entrega" }),
    ).toBe("R$ 100,00");
  });
});
