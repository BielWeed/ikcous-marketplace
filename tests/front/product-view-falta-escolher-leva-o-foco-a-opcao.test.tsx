// @vitest-environment jsdom
//
// Ficha do produto (página, a do computador): tocar em "Adicionar ao carrinho"
// sem escolher o tamanho mostrava só o aviso "Falta escolher" e o foco ficava
// no próprio "Adicionar". Quem usa teclado ou leitor de tela tinha de voltar
// procurando o que faltava. Agora o foco vai para a 1ª opção HABILITADA do 1º
// grupo que falta -- o mesmo que a folha já fazia no celular
// (`focarEscolhaDaFolha`).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product, ProductVariant } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const avisar = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    warning: (...args: unknown[]) => avisar(...args),
    success: vi.fn(),
    error: vi.fn(),
  },
}));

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
    config: { enableReviews: false },
    isLoaded: true,
  }),
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function variacao(
  id: string,
  nome: string,
  valor: string,
  estoque: number,
): ProductVariant {
  return {
    id,
    productId: "p-blusa",
    name: nome,
    value: valor,
    stockIncrement: estoque,
    active: true,
  };
}

function blusa(variants: ProductVariant[]): Product {
  return {
    id: "p-blusa",
    name: "Blusa",
    description: "Descrição de teste",
    price: 80,
    images: ["/f1.png", "/f2.png"],
    category: "roupas",
    stock: 12,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    variants,
  };
}

// Cor e tamanho separados; o P está esgotado (botão travado), então a 1ª opção
// habilitada do tamanho é o M.
const BLUSA = blusa([
  variacao("c-azul", "Cor", "Azul", 5),
  variacao("c-preto", "Cor", "Preto", 5),
  variacao("t-p", "Tamanho", "P", 0),
  variacao("t-m", "Tamanho", "M", 3),
  variacao("t-g", "Tamanho", "G", 2),
]);

describe("ProductView — Adicionar sem escolher leva o foco ao que falta", () => {
  let raiz: Root;
  let hospedeiro: HTMLElement;

  beforeEach(() => {
    avisar.mockClear();
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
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
    vi.unstubAllGlobals();
  });

  async function montar(produto: Product) {
    const { ProductView } = await import("@/views/customer/ProductView");
    await act(async () => {
      raiz.render(
        <ProductView
          product={produto}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={vi.fn()}
          onBack={() => {}}
        />,
      );
    });
  }

  async function tocar(el: Element | null | undefined) {
    expect(el).toBeTruthy();
    await act(async () => {
      (el as HTMLElement).focus();
      (el as HTMLElement).click();
    });
  }

  const adicionarDaPagina = () =>
    hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Adicionar ao carrinho"]',
    );

  /** Os botões de opção da linha de um grupo, na página. */
  function opcoesDaLinha(grupo: string) {
    const linha = [...hospedeiro.querySelectorAll('[role="group"]')].find((g) =>
      g.textContent?.toUpperCase().startsWith(grupo.toUpperCase()),
    );
    return [...(linha?.querySelectorAll("button") ?? [])];
  }

  it("sem o tamanho: o foco vai para o 1º tamanho habilitado (o M, porque o P está esgotado)", async () => {
    await montar(BLUSA);
    const [azul] = opcoesDaLinha("Cor");
    await tocar(azul);
    const [p, m] = opcoesDaLinha("Tamanho");
    expect(p.disabled).toBe(true);

    await tocar(adicionarDaPagina());

    expect(avisar).toHaveBeenCalledWith("Falta escolher", expect.anything());
    expect(document.activeElement).toBe(m);
  });

  it("sem nada escolhido: o foco vai para o 1º grupo NA ORDEM DA TELA", async () => {
    await montar(BLUSA);
    // A página mostra as linhas na ordem da grade (aqui, Tamanho antes de
    // Cor), e o 1º que falta é o 1º que a pessoa vê.
    const linhas = [...hospedeiro.querySelectorAll('[role="group"]')].filter(
      (g) => g.querySelector("button[aria-pressed]"),
    );
    expect(linhas[0].textContent?.startsWith("Tamanho")).toBe(true);

    await tocar(adicionarDaPagina());

    expect(document.activeElement).toBe(opcoesDaLinha("Tamanho")[1]);
  });
});
