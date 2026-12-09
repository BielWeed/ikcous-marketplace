// A cliente vê "Parcelado em 3x no cartão" na tela do pedido; a lojista via só
// "Cartão de crédito pelo site" e não conseguia conferir a venda de R$ 149,80
// em 3x com o extrato do Mercado Pago (que mostra 3 parcelas de R$ 49,93).
//
// `rotuloDaFormaDoPedidoParaALojista` é o rótulo do PAINEL: o mesmo de
// `rotuloDaFormaDoPedido` + " em Nx" quando, e só quando, foi cartão de crédito
// pelo site em mais de uma parcela. O rótulo da cliente
// (`rotuloDaFormaDoPedido`) NÃO muda: ele também desenha a tela dela.
import {
  rotuloDaFormaDoPedido,
  rotuloDaFormaDoPedidoParaALojista,
} from "@/lib/forma-de-pagamento";
import { pedidosParaCsv } from "@/lib/pedidos-csv";
import type { Order as Pedido } from "@/types";
import { describe, expect, it } from "vitest";

const CREDITO_A_VISTA = "Cartão de crédito pelo site";

function pedido(alteracoes: Partial<Pedido> = {}): Pedido {
  return {
    id: "pedido-abc123",
    customer: { name: "Ana", whatsapp: "11987654321" },
    items: [],
    subtotal: 149.8,
    shipping: 0,
    discount: 0,
    total: 149.8,
    paymentMethod: "online",
    metodoOnline: "credito",
    parcelas: 3,
    status: "pending",
    paymentStatus: "pago",
    createdAt: "2026-09-08T12:07:00Z",
    updatedAt: "2026-09-08T12:07:00Z",
    cancelledAfterShipping: false,
    ...alteracoes,
  };
}

describe("rotuloDaFormaDoPedidoParaALojista", () => {
  it("crédito pelo site em 3x diz 'em 3x'", () => {
    expect(rotuloDaFormaDoPedidoParaALojista(pedido())).toBe(
      `${CREDITO_A_VISTA} em 3x`,
    );
  });

  it.each([2, 6, 12])("crédito em %i parcelas ganha o 'em Nx'", (parcelas) => {
    expect(rotuloDaFormaDoPedidoParaALojista(pedido({ parcelas }))).toBe(
      `${CREDITO_A_VISTA} em ${parcelas}x`,
    );
  });

  it.each([
    ["1 parcela (à vista)", 1],
    ["sem parcelas gravadas (null)", null],
    ["sem parcelas gravadas (ausente)", undefined],
    ["zero", 0],
    ["negativo", -2],
    ["quebrado", 2.5],
    ["não é número (NaN)", Number.NaN],
    ["infinito", Number.POSITIVE_INFINITY],
  ])("crédito, %s: fica EXATAMENTE como hoje", (_, parcelas) => {
    const p = pedido({ parcelas: parcelas as number | null | undefined });
    expect(rotuloDaFormaDoPedidoParaALojista(p)).toBe(CREDITO_A_VISTA);
    expect(rotuloDaFormaDoPedidoParaALojista(p)).toBe(rotuloDaFormaDoPedido(p));
  });

  it("parcelas que chegam como texto (dado fora do tipo) não viram 'em Nx'", () => {
    const p = pedido({ parcelas: "3" as unknown as number });
    expect(rotuloDaFormaDoPedidoParaALojista(p)).toBe(CREDITO_A_VISTA);
  });

  it("débito, mesmo com parcelas gravadas por engano, não muda", () => {
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({ metodoOnline: "debito", parcelas: 3 }),
      ),
    ).toBe("Cartão de débito pelo site");
  });

  it("PIX, mesmo com parcelas gravadas por engano, não muda", () => {
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({ metodoOnline: "pix", parcelas: 3 }),
      ),
    ).toBe("PIX pelo site");
  });

  it("pago pelo site sem a forma gravada continua 'Pagamento pelo site'", () => {
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({ metodoOnline: null, parcelas: 3 }),
      ),
    ).toBe("Pagamento pelo site");
  });

  it("cartão da entrega e do balcão, com parcelas na linha, não mudam", () => {
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({ paymentMethod: "card", metodoOnline: "credito", parcelas: 3 }),
      ),
    ).toBe("Cartão na entrega");
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({
          paymentMethod: "card",
          canal: "presencial",
          metodoOnline: "credito",
          parcelas: 3,
        }),
      ),
    ).toBe("Cartão na maquininha");
  });

  it("compra de R$ 0,00 segue 'Sem valor a pagar', sem 'em 3x'", () => {
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({ total: 0, subtotal: 0, shipping: 0, discount: 0 }),
      ),
    ).toBe("Sem valor a pagar");
  });

  it("dinheiro e PIX da entrega não mudam", () => {
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({ paymentMethod: "cash", metodoOnline: null, parcelas: null }),
      ),
    ).toBe("Dinheiro");
    expect(
      rotuloDaFormaDoPedidoParaALojista(
        pedido({ paymentMethod: "pix", metodoOnline: null, parcelas: null }),
      ),
    ).toBe("PIX Instantâneo");
  });
});

describe("a tela da cliente não muda", () => {
  it("rotuloDaFormaDoPedido ignora as parcelas: segue 'Cartão de crédito pelo site'", () => {
    // Ela é usada em OrderDetailsView (a cliente); "em 3x" fica só no painel.
    expect(rotuloDaFormaDoPedido(pedido({ parcelas: 3 }))).toBe(
      CREDITO_A_VISTA,
    );
  });
});

describe("planilha de pedidos: o 'em Nx' fica dentro da MESMA coluna", () => {
  const linhas = (alteracoes: Partial<Pedido>) =>
    pedidosParaCsv([pedido(alteracoes)])
      .replace("﻿", "")
      .split("\r\n");
  const forma = (alteracoes: Partial<Pedido>) =>
    linhas(alteracoes)[1].split(";")[5];

  it("crédito em 3x: a coluna 'Forma de pagamento' diz 'em 3x'", () => {
    expect(forma({})).toBe(`${CREDITO_A_VISTA} em 3x`);
  });

  it("não nasce coluna nova: o cabeçalho e a linha têm o mesmo número de campos", () => {
    const [cabecalho, linha] = linhas({});
    expect(linha.split(";")).toHaveLength(cabecalho.split(";").length);
    expect(cabecalho.split(";")[5]).toBe("Forma de pagamento");
  });

  it("crédito à vista, débito e PIX não mudam", () => {
    expect(forma({ parcelas: 1 })).toBe(CREDITO_A_VISTA);
    expect(forma({ parcelas: null })).toBe(CREDITO_A_VISTA);
    expect(forma({ metodoOnline: "debito", parcelas: null })).toBe(
      "Cartão de débito pelo site",
    );
    expect(forma({ metodoOnline: "pix", parcelas: null })).toBe(
      "PIX pelo site",
    );
  });

  it("as outras colunas da linha são as mesmas de um crédito à vista", () => {
    const tira = (l: string) => l.split(";").filter((_, i) => i !== 5);
    expect(tira(linhas({ parcelas: 3 })[1])).toEqual(
      tira(linhas({ parcelas: 1 })[1]),
    );
  });
});
