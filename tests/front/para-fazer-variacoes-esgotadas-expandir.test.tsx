// @vitest-environment jsdom
//
// Lote 354 (2): "e mais N" nas variações esgotadas de ParaFazer é um botão
// acessível (aria-expanded, min-h-11) que revela as demais variações e permite
// recolher de volta, mantendo o texto "e mais N" enquanto fechado.
import { ParaFazer } from "@/components/admin/inicio/ParaFazer";
import type { Product, ProductVariant } from "@/types";
import type { PainelInicio } from "@/types/painel";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const criarProduto = (estoques: number[]): Product => ({
  id: "rosa",
  name: "Rosa choque",
  isActive: true,
  stock: estoques.reduce((a, b) => a + b, 0),
  description: "",
  price: 20,
  images: [],
  category: "Roupas",
  sold: 0,
  isBestseller: false,
  freeShipping: false,
  createdAt: "",
  variants: estoques.map(
    (stockIncrement, i): ProductVariant => ({
      id: String(i),
      productId: "rosa",
      name: "Tamanho",
      value: ["P", "M", "G", "GG", "XG", "XXG"].at(i) ?? "",
      active: true,
      stockIncrement,
    }),
  ),
});

const PAINEL = {
  pendencias: {
    pedidosParaPreparar: 1,
    devolucoesAbertas: 0,
    estoqueBaixo: 1,
    caixaAberto: false,
  },
  contasVencidas: 0,
} as PainelInicio;

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

describe("ParaFazer — expandir variações esgotadas", () => {
  it("revela o restante ao clicar no botão acessível 'e mais 2' e recolhe ao clicar de novo", () => {
    const onNavigate = vi.fn();
    act(() => {
      raiz.render(
        <ParaFazer
          painel={PAINEL}
          carregando={false}
          onNavigate={onNavigate}
          produtos={[criarProduto([0, 0, 0, 0, 0, 20])]}
        />,
      );
    });

    const botaoExpandir = hospedeiro.querySelector<HTMLButtonElement>(
      "button[aria-expanded]",
    );
    expect(botaoExpandir).not.toBeNull();
    expect(botaoExpandir?.getAttribute("type")).toBe("button");
    expect(botaoExpandir?.getAttribute("aria-expanded")).toBe("false");
    expect(botaoExpandir?.className).toContain("min-h-11");
    expect(botaoExpandir?.textContent).toContain("e mais 2");
    expect(botaoExpandir?.textContent).toContain("Ver todas");
    expect(hospedeiro.textContent).not.toContain("Tamanho GG esgotou");
    expect(hospedeiro.textContent).not.toContain("Tamanho XG esgotou");

    act(() => {
      botaoExpandir?.click();
    });

    expect(botaoExpandir?.getAttribute("aria-expanded")).toBe("true");
    expect(botaoExpandir?.textContent).toContain("Mostrar menos");
    expect(hospedeiro.textContent).toContain("Tamanho GG esgotou");
    expect(hospedeiro.textContent).toContain("Tamanho XG esgotou");

    const botaoXg = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Tamanho XG esgotou"),
    );
    expect(botaoXg).toBeDefined();
    act(() => {
      botaoXg?.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("admin-product-form", "rosa");

    act(() => {
      botaoExpandir?.click();
    });

    expect(botaoExpandir?.getAttribute("aria-expanded")).toBe("false");
    expect(botaoExpandir?.textContent).toContain("e mais 2");
    expect(hospedeiro.textContent).not.toContain("Tamanho GG esgotou");
  });

  it("com até três variações esgotadas não mostra o botão de expandir", () => {
    act(() => {
      raiz.render(
        <ParaFazer
          painel={PAINEL}
          carregando={false}
          onNavigate={vi.fn()}
          produtos={[criarProduto([0, 0, 0, 20])]}
        />,
      );
    });

    expect(hospedeiro.querySelector("button[aria-expanded]")).toBeNull();
    expect(hospedeiro.textContent).toContain("Tamanho G esgotou");
  });
});
