// Blindagem RISCO ALTO L13 — `estoqueDaLinha` (`src/lib/escolhas-do-item.ts`).
//
// Uma variação que não existe mais num produto COM grade, ou uma variação
// desligada (`active === false`), não pode herdar `product.stock` nem contar
// `stockIncrement` como vendável. Ao mesmo tempo, produtos sem grade carregada
// (`variants: undefined` ou `[]`) e mocks antigos (`active: undefined`) devem
// continuar funcionando sem quebrar.
import { describe, expect, it } from "vitest";

import { estoqueDaLinha } from "@/lib/escolhas-do-item";
import type { CartItem, Product, ProductVariant } from "@/types";

function variacao(
  id: string,
  extra: Partial<ProductVariant> = {},
): ProductVariant {
  return {
    id,
    productId: "p1",
    name: "Cor",
    value: id,
    stockIncrement: 5,
    active: true,
    ...extra,
  };
}

function produto(extra: Partial<Product> = {}): Product {
  return {
    id: "p1",
    name: "Camiseta",
    description: "",
    price: 50,
    images: [],
    category: "Roupas",
    stock: 20,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
    ...extra,
  };
}

describe("estoqueDaLinha — variação ausente ou inativa", () => {
  it("variação principal ausente em produto COM grade retorna 0 (nunca cai em product.stock)", () => {
    const p = produto({
      stock: 20,
      variants: [variacao("azul", { stockIncrement: 5 })],
    });

    expect(estoqueDaLinha(p, "id-removido")).toBe(0);
  });

  it("variação principal ausente em produto SEM grade (`undefined` ou `[]`) preserva product.stock", () => {
    expect(
      estoqueDaLinha(produto({ stock: 7, variants: undefined }), "sumiu"),
    ).toBe(7);
    expect(estoqueDaLinha(produto({ stock: 7, variants: [] }), "sumiu")).toBe(
      7,
    );
  });

  it("sem variantId (undefined, null ou vazio) retorna product.stock mesmo com grade", () => {
    const p = produto({
      stock: 12,
      variants: [variacao("azul", { stockIncrement: 3 })],
    });

    expect(estoqueDaLinha(p)).toBe(12);
    expect(estoqueDaLinha(p, null)).toBe(12);
    expect(estoqueDaLinha(p, "")).toBe(12);
  });

  it("variação principal com active === false retorna 0 mesmo com stockIncrement > 0", () => {
    const p = produto({
      stock: 20,
      variants: [variacao("azul", { stockIncrement: 8, active: false })],
    });

    expect(estoqueDaLinha(p, "azul")).toBe(0);
  });

  it("variação principal com active === undefined (legado/mock) segue vendável", () => {
    const semActive = {
      id: "azul",
      productId: "p1",
      name: "Cor",
      value: "Azul",
      stockIncrement: 6,
    } as ProductVariant;
    const p = produto({ stock: 20, variants: [semActive] });

    expect(estoqueDaLinha(p, "azul")).toBe(6);
  });

  it("variação secundária com active === false zera o estoque da linha", () => {
    const p = produto({
      stock: 20,
      variants: [
        variacao("azul", { stockIncrement: 5, active: true }),
        variacao("m", {
          name: "Tamanho",
          value: "M",
          stockIncrement: 9,
          active: false,
        }),
      ],
    });

    expect(estoqueDaLinha(p, "azul", ["m"])).toBe(0);
  });

  it("variação secundária com active === false e uso prévio por outra linha desconta sobre 0", () => {
    const p = produto({
      stock: 20,
      variants: [
        variacao("azul", { stockIncrement: 5, active: true }),
        variacao("m", {
          name: "Tamanho",
          value: "M",
          stockIncrement: 9,
          active: false,
        }),
      ],
    });
    const outra: CartItem = {
      product: p,
      quantity: 2,
      variantId: "azul",
      outrasVariantIds: ["m"],
    };

    expect(estoqueDaLinha(p, "azul", ["m"], [outra])).toBe(-2);
  });

  it("variação secundária com active === undefined segue usando stockIncrement", () => {
    const semActive = {
      id: "m",
      productId: "p1",
      name: "Tamanho",
      value: "M",
      stockIncrement: 3,
    } as ProductVariant;
    const p = produto({
      stock: 20,
      variants: [
        variacao("azul", { stockIncrement: 5, active: true }),
        semActive,
      ],
    });

    expect(estoqueDaLinha(p, "azul", ["m"])).toBe(3);
  });
});
