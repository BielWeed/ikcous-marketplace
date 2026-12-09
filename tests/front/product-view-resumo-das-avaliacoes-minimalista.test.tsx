// @vitest-environment jsdom
//
// Resumo das avaliações na página do produto (09/12/2026): a barra preta de
// ~316 px virou um cartão branco e fino, em duas colunas (nota + estrelas à
// esquerda, barras finas à direita). Só a APRESENTAÇÃO mudou: a nota, a
// contagem por estrela e a regra que esconde as barras quando não há contagem
// honesta seguem as mesmas.
//
// Harness copiado de product-view-produto-com-muitas-avaliacoes-nota-do-banco.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product, Review } from "@/types";

type Resumo = {
  productId: string;
  temMais: boolean;
  porNota: number[] | null;
};

const h = vi.hoisted(() => ({
  avaliacoes: [] as unknown[],
  resumo: null as unknown,
}));

vi.mock("@/hooks/useReviews", () => ({
  AVALIACOES_POR_LEITURA: 20,
  useReviews: () => ({
    reviews: h.avaliacoes,
    resumoDasAvaliacoes: h.resumo,
    carregarMaisAvaliacoes: vi.fn(),
    userIdAtual: "cliente-atual",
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

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produto: Product = {
  id: "prod-resumo",
  name: "Produto Resumo",
  description: "Descrição de teste",
  price: 50,
  images: [],
  category: "geral",
  stock: 10,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date().toISOString(),
  rating: 4.5,
  reviewCount: 2,
};

function avaliacao(n: number, rating: number): Review {
  return {
    id: `r${n}`,
    productId: "prod-resumo",
    customerName: `Cliente ${n}`,
    rating,
    comment: `Comentário ${n}`,
    verified: true,
    helpful: 0,
    createdAt: "2026-10-01T12:00:00Z",
    status: "publicada",
  };
}

describe("ProductView — resumo das avaliações minimalista", () => {
  let raiz: Root;
  let hospedeiro: HTMLElement;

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
      clear: () => armazem.clear(),
    });
    hospedeiro = document.createElement("main");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.getElementById("product-structured-data")?.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
    h.avaliacoes = [];
    h.resumo = null;
  });

  async function montar() {
    const { ProductView } = await import("@/views/customer/ProductView");
    await act(async () => {
      raiz.render(
        <ProductView
          product={produto}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={() => {}}
          onBack={() => {}}
        />,
      );
    });
  }

  const resumo = () =>
    hospedeiro.querySelector<HTMLElement>(
      '[data-produto-peca="resumo-avaliacoes"]',
    );

  const linhasDeBarra = () =>
    Array.from(
      hospedeiro.querySelectorAll(
        '[data-produto-peca="resumo-avaliacoes"] [class~="group/row"]',
      ),
    ).map((el) => el.textContent);

  it("duas avaliações (5 e 4): nota 4,5, '2 avaliações' e contagens 1,1,0,0,0", async () => {
    h.avaliacoes = [avaliacao(1, 5), avaliacao(2, 4)];
    await montar();

    const caixa = resumo();
    expect(caixa).not.toBeNull();
    const texto = caixa?.textContent ?? "";
    expect(texto).toContain("4,5");
    expect(texto).toContain("2 avaliações");
    expect(texto).not.toContain("Baseado em");
    expect(texto).not.toContain("experiências");
    // Estrela + contagem, de 5 a 1.
    expect(linhasDeBarra()).toEqual(["51", "41", "30", "20", "10"]);
  });

  it("uma avaliação: legenda no singular", async () => {
    h.avaliacoes = [avaliacao(1, 5)];
    await montar();

    const texto = resumo()?.textContent ?? "";
    expect(texto).toContain("1 avaliação");
    expect(texto).not.toContain("1 avaliações");
  });

  it("o cartão é leve: fundo claro, borda fina, sem gradiente, blur nem sombra grande", async () => {
    h.avaliacoes = [avaliacao(1, 5), avaliacao(2, 4)];
    await montar();

    const classes = resumo()?.className ?? "";
    expect(classes).not.toMatch(/gradient|blur|shadow-xl|bg-black|bg-zinc-9/);
    expect(classes).toContain("border");
    expect(classes).toContain("rounded-2xl");
    expect(resumo()?.innerHTML).not.toMatch(/gradient|blur-/);
  });

  it("leitor de tela ouve a nota e o total no cartão; as barras ficam mudas", async () => {
    h.avaliacoes = [avaliacao(1, 5), avaliacao(2, 4)];
    await montar();

    expect(resumo()?.getAttribute("aria-label")).toBe(
      "Nota 4,5 de 5, baseada em 2 avaliações",
    );
    expect(
      hospedeiro
        .querySelector('[data-produto-peca="barras-nota"]')
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
  });

  it("com o resumo do banco SEM contagem por estrela, as barras não aparecem e a nota fica", async () => {
    h.avaliacoes = [avaliacao(1, 5), avaliacao(2, 5)];
    h.resumo = {
      productId: "prod-resumo",
      temMais: true,
      porNota: null,
    } satisfies Resumo;
    await montar();

    expect(resumo()).not.toBeNull();
    expect(
      hospedeiro.querySelector('[data-produto-peca="barras-nota"]'),
    ).toBeNull();
    expect(linhasDeBarra()).toEqual([]);
    expect(resumo()?.textContent).toContain("4,5");
  });

  it("com o resumo do banco COM contagem, as barras usam a contagem do banco", async () => {
    h.avaliacoes = [avaliacao(1, 5)];
    h.resumo = {
      productId: "prod-resumo",
      temMais: true,
      porNota: [0, 0, 0, 1, 3],
    } satisfies Resumo;
    await montar();

    const texto = resumo()?.textContent ?? "";
    expect(texto).toContain("4 avaliações");
    expect(linhasDeBarra()).toEqual(["53", "41", "30", "20", "10"]);
  });
});
