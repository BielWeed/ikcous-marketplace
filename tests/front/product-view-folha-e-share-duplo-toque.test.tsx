// @vitest-environment jsdom
//
// TREM 8 (Peça 4):
// 1) `FolhaDeOpcoes` em `ProductView`: se `onAddToCart` recusa (`0`) ou o botão
//    ainda está ocupado (`cartStatus !== "idle"`), a folha NÃO fecha; quando
//    entra (`>= 1` ou `undefined` de chamadores legados), a folha fecha.
// 2) `handleShare`: bloqueia duplo clique enquanto `navigator.share` ainda está
//    em voo (`compartilhandoRef`), e libera no `finally` para permitir tentar
//    de novo após resolver ou cancelar (`AbortError`).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product, ProductVariant } from "@/types";
import { opcaoDaVariacao } from "./helpers/opcao-da-variacao";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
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
    config: {
      enableReviews: false,
      shareText: "Olha esse produto!",
    },
    isLoaded: true,
  }),
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function tamanho(id: string, valor: string, estoque: number): ProductVariant {
  return {
    id,
    productId: "prod-folha",
    name: "Tamanho",
    value: valor,
    stockIncrement: estoque,
    active: true,
  };
}

function produtoComVariacoes(): Product {
  return {
    id: "prod-folha",
    name: "Camisa",
    description: "Descrição",
    price: 90,
    images: ["/f1.png"],
    category: "roupas",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    variants: [tamanho("t-p", "P", 5), tamanho("t-m", "M", 5)],
  };
}

describe("ProductView — folha de opções e duplo toque em Compartilhar", () => {
  let raiz: Root;
  let hospedeiro: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function montar(
    onAddToCart: (
      quantity: number,
      variantId?: string,
      variantNames?: string,
    ) => number | undefined,
  ) {
    const { ProductView } = await import("@/views/customer/ProductView");
    await act(async () => {
      raiz.render(
        <ProductView
          product={produtoComVariacoes()}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={onAddToCart}
          onBack={() => {}}
        />,
      );
    });
  }

  async function abrirFolhaPelaBarra() {
    const barra = document.querySelector<HTMLElement>(
      ".bottom-docked-navigation",
    );
    expect(barra).not.toBeNull();
    const botoes = barra!.querySelectorAll("button");
    await act(async () => {
      botoes[botoes.length - 1].click();
    });
  }

  it("não fecha a folha de opções quando onAddToCart devolve 0 (estoque todo no carrinho)", async () => {
    const onAddToCart = vi.fn().mockReturnValue(0);
    await montar(onAddToCart);
    await abrirFolhaPelaBarra();

    const folha = document.querySelector('[role="dialog"]');
    expect(folha).not.toBeNull();

    await act(async () => {
      opcaoDaVariacao(folha!, "M")?.click();
    });
    const botaoAdicionarFolha = [...folha!.querySelectorAll("button")].find(
      (b) => b.textContent === "Adicionar ao Carrinho",
    );
    expect(botaoAdicionarFolha).toBeTruthy();

    await act(async () => {
      botaoAdicionarFolha!.click();
    });

    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("fecha a folha de opções quando onAddToCart entra (>= 1 ou undefined legado)", async () => {
    const onAddToCart = vi.fn().mockReturnValue(undefined);
    await montar(onAddToCart);
    await abrirFolhaPelaBarra();

    const folha = document.querySelector('[role="dialog"]')!;
    await act(async () => {
      opcaoDaVariacao(folha, "M")?.click();
    });
    const botaoAdicionarFolha = [...folha.querySelectorAll("button")].find(
      (b) => b.textContent === "Adicionar ao Carrinho",
    );
    await act(async () => {
      botaoAdicionarFolha!.click();
    });

    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("handleShare bloqueia duplo clique enquanto navigator.share está em voo e libera após concluir", async () => {
    let resolverShare!: () => void;
    const shareMock = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolverShare = resolve;
        }),
    );
    Object.defineProperty(globalThis.navigator, "share", {
      configurable: true,
      value: shareMock,
    });

    await montar(() => 1);

    const botaoShare = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Compartilhar"]',
    );
    expect(botaoShare).not.toBeNull();

    await act(async () => {
      botaoShare!.click();
      botaoShare!.click();
    });

    expect(shareMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolverShare();
      await Promise.resolve();
    });

    await act(async () => {
      botaoShare!.click();
    });

    expect(shareMock).toHaveBeenCalledTimes(2);
  });
});
