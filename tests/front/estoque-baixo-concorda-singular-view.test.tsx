// @vitest-environment jsdom
//
// Defeito medido na vitrine da Savy: na página do produto, com 1 unidade
// sobrando, o texto era "Apenas 1 restam!" (concordância errada). Tem de
// dizer "Resta apenas 1!" no singular e "Restam apenas N!" no plural.
// Dublês copiados de product-view-variante-composta.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({
    reviews: [],
    loading: false,
    getReviewsByProduct: vi.fn(),
    markHelpful: vi.fn(),
    subscribeToReviews: vi.fn(() => () => {}),
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    trackRecommendationClick: vi.fn(),
    fetchRecommendations: vi.fn().mockResolvedValue([]),
  }),
}));

vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    isFavorite: () => false,
    toggleFavorite: vi.fn(),
  }),
}));

vi.mock("@/components/ui/custom/ProductQA", () => ({
  ProductQA: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true },
    isLoaded: true,
  }),
}));

// jsdom não implementa IntersectionObserver -- o efeito de recomendações do
// ProductView cria um a cada montagem.
class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produtoComEstoque(stock: number): Product {
  return {
    id: `p-estoque-${stock}`,
    name: "Blusa de Frio",
    description: "Descrição de teste",
    price: 30,
    images: [],
    category: "geral",
    stock,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
  };
}

describe("ProductView — aviso de estoque baixo concorda em número", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.getElementById("product-structured-data")?.remove();
    vi.unstubAllGlobals();
  });

  async function montar(stock: number) {
    const { ProductView } = await import("@/views/customer/ProductView");
    await act(async () => {
      raiz.render(
        <ProductView
          product={produtoComEstoque(stock)}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={() => {}}
          onBack={() => {}}
        />,
      );
    });
  }

  it("1 unidade: 'Resta apenas 1!'", async () => {
    await montar(1);
    expect(hospedeiro.textContent).toContain("Resta apenas 1!");
    expect(hospedeiro.textContent).not.toContain("restam!");
  });

  it("3 unidades: 'Restam apenas 3!'", async () => {
    await montar(3);
    expect(hospedeiro.textContent).toContain("Restam apenas 3!");
    expect(hospedeiro.textContent).not.toContain("Apenas 3 restam!");
  });

  it("borda do limiar — 5 unidades: avisa 'Restam apenas 5!' em âmbar e não diz 'Em estoque:'", async () => {
    await montar(5);
    const rotulo = [...hospedeiro.querySelectorAll("span")].find(
      (el) => el.textContent === "Restam apenas 5!",
    );
    expect(rotulo).toBeDefined();
    expect(rotulo?.classList.contains("text-amber-800")).toBe(true);
    expect(hospedeiro.textContent).not.toContain("Em estoque:");
  });

  it("borda do limiar — 6 unidades: mostra 'Em estoque: 6' em verde e não avisa 'Restam apenas'", async () => {
    await montar(6);
    const rotulo = [...hospedeiro.querySelectorAll("span")].find(
      (el) => el.textContent === "Em estoque: 6",
    );
    expect(rotulo).toBeDefined();
    expect(rotulo?.classList.contains("text-emerald-700")).toBe(true);
    expect(hospedeiro.textContent).not.toContain("Restam apenas");
  });
});
