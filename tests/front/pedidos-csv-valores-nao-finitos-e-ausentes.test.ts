// Protege a planilha de pedidos contra números não-finitos ou ausentes de
// cache antigo (`NaN`, `±Infinity`, `null`, `undefined`, texto solto) tanto
// nas colunas de estorno quanto nas células numéricas (`total`, `subtotal`,
// `shipping`, `discount` e `item.price`), mantendo negativos finitos visíveis
// (trava de `pedidos-csv-estorno-valor-que-nao-e-numero-de-verdade.test.ts`).
import { pedidosParaCsv } from "@/lib/pedidos-csv";
import type { Order as Pedido } from "@/types";
import { describe, expect, it } from "vitest";

function pedido(alteracoes: Partial<Pedido> = {}): Pedido {
  return {
    id: "pedido-t49-03-0001",
    customer: {
      name: "Cliente Ficticio",
      whatsapp: "11900000000",
      city: "Campinas",
      state: "SP",
    },
    items: [],
    subtotal: 100,
    shipping: 10,
    discount: 5,
    total: 105,
    paymentMethod: "pix",
    status: "pending",
    paymentStatus: "pago",
    createdAt: "2026-09-08T12:07:00Z",
    updatedAt: "2026-09-08T12:07:00Z",
    cancelledAfterShipping: false,
    ...alteracoes,
  };
}

function celulas(p: Pedido): string[] {
  return pedidosParaCsv([p]).split("\r\n")[1].split(";");
}

const COLUNA = {
  total: 7,
  itens: 10,
  subtotal: 11,
  frete: 12,
  desconto: 13,
  estorno: 16,
  totalMenosEstorno: 17,
} as const;

describe("planilha de pedidos (T49-03): colunasDeEstorno com total não-finito ou ausente", () => {
  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["undefined", undefined as unknown as number],
    ["null", null as unknown as number],
    ["estouro em centavos (1e307)", 1e307],
  ])(
    "total %s com estorno finito devolve colunas de estorno vazias (nunca NaN/Infinity)",
    (_, total) => {
      const c = celulas(pedido({ total, valorEstornado: 10 }));
      expect(c.slice(COLUNA.estorno)).toEqual(["", ""]);
    },
  );

  it("valorEstornado que estoura ao virar centavos (1e307) também devolve colunas vazias", () => {
    const c = celulas(pedido({ total: 100, valorEstornado: 1e307 }));
    expect(c.slice(COLUNA.estorno)).toEqual(["", ""]);
  });

  it("trava dura: total negativo finito (-10) segue como '-10,00' e estorno ['0,00', '0,00']", () => {
    const c = celulas(pedido({ total: -10, valorEstornado: 5 }));
    expect(c[COLUNA.total]).toBe("-10,00");
    expect(c.slice(COLUNA.estorno)).toEqual(["0,00", "0,00"]);
  });
});

describe("planilha de pedidos (T49-03): células numéricas protegidas contra não-finitos e cache antigo", () => {
  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["null", null as unknown as number],
    ["undefined", undefined as unknown as number],
    ["string solta", "100" as unknown as number],
  ])(
    "total, subtotal, frete e desconto com %s saem vazios sem TypeError nem 'NaN'/'Infinity'",
    (_, invalido) => {
      const csv = pedidosParaCsv([
        pedido({
          total: invalido,
          subtotal: invalido,
          shipping: invalido,
          discount: invalido,
        }),
      ]);
      const c = csv.split("\r\n")[1].split(";");

      expect(c[COLUNA.total]).toBe("");
      expect(c[COLUNA.subtotal]).toBe("");
      expect(c[COLUNA.frete]).toBe("");
      expect(c[COLUNA.desconto]).toBe("");
      expect(csv).not.toContain("NaN");
      expect(csv).not.toContain("Infinity");
    },
  );

  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["null", null as unknown as number],
    ["undefined", undefined as unknown as number],
  ])(
    "item.price %s não lança TypeError nem imprime NaN/Infinity",
    (_, price) => {
      const c = celulas(
        pedido({
          items: [
            {
              productId: "p1",
              name: "Camiseta",
              quantity: 2,
              price,
              image: "",
            },
          ],
        }),
      );

      expect(c[COLUNA.itens]).toBe("Camiseta (2)");
      expect(c[COLUNA.itens]).not.toContain("NaN");
      expect(c[COLUNA.itens]).not.toContain("Infinity");
    },
  );

  it("zero negativo (-0 e -0.001) sai como '0,00' sem sinal de menos fantasma", () => {
    const c = celulas(
      pedido({
        total: -0,
        subtotal: -0.001,
        shipping: -0,
        discount: -0.001,
        items: [
          {
            productId: "p1",
            name: "Brinde",
            quantity: 1,
            price: -0.001,
            image: "",
          },
        ],
      }),
    );

    expect(c[COLUNA.total]).toBe("0,00");
    expect(c[COLUNA.subtotal]).toBe("0,00");
    expect(c[COLUNA.frete]).toBe("0,00");
    expect(c[COLUNA.desconto]).toBe("0,00");
    expect(c[COLUNA.itens]).toBe("Brinde (1 x 0,00)");
  });

  it("controle: valores finitos normais (inclusive zero no item) continuam idênticos", () => {
    const c = celulas(
      pedido({
        total: 110.5,
        subtotal: 120,
        shipping: 15.5,
        discount: 25,
        valorEstornado: 30,
        items: [
          {
            productId: "p1",
            name: "Vestido",
            quantity: 1,
            price: 120,
            image: "",
          },
          {
            productId: "p2",
            name: "Brinde",
            quantity: 1,
            price: 0,
            image: "",
          },
        ],
      }),
    );

    expect(c[COLUNA.total]).toBe("110,50");
    expect(c[COLUNA.subtotal]).toBe("120,00");
    expect(c[COLUNA.frete]).toBe("15,50");
    expect(c[COLUNA.desconto]).toBe("25,00");
    expect(c[COLUNA.itens]).toBe("Vestido (1 x 120,00) | Brinde (1 x 0,00)");
    expect(c.slice(COLUNA.estorno)).toEqual(["30,00", "80,50"]);
  });
});
