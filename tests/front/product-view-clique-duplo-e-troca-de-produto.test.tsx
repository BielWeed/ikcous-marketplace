// @vitest-environment jsdom
//
// Blindagem de `ProductView.tsx` contra:
// (a) dois `.click()` dentro do mesmo `act(...)` antes do re-render do React;
// (b) clique sem variação escolhida ou quando `onAddToCart` devolve `0` não
//     pode prender `cartStatusRef` para o próximo clique;
// (c) troca de `product.id` na mesma instância durante `"loading"` deve
//     limpar os timers pendentes e liberar o botão para o novo produto.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

const { toastInfo, toastWarning } = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    info: toastInfo,
    warning: toastWarning,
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

function produtoBase(overrides: Partial<Product> = {}): Product {
  return {
    id: "prod-1",
    name: "Caderno Bom",
    description: "Descrição de teste",
    price: 20,
    images: [],
    category: "geral",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

const nomeAcessivel = (el: Element) =>
  (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();

describe("ProductView — lacre síncrono de clique duplo, retorno 0 e troca de product.id", () => {
  let raiz: Root | null = null;
  let hospedeiro: HTMLElement;
  let onAddToCart: ReturnType<
    typeof vi.fn<
      (quantity: number, variantId?: string, variantNames?: string) => number
    >
  >;

  beforeEach(() => {
    vi.useFakeTimers();
    toastInfo.mockReset();
    toastWarning.mockReset();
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
    hospedeiro = document.createElement("main");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    onAddToCart = vi
      .fn<(q: number, v?: string, n?: string) => number>()
      .mockReturnValue(1);
  });

  afterEach(() => {
    const paraDesmontar = raiz;
    raiz = null;
    act(() => {
      paraDesmontar?.unmount();
    });
    hospedeiro.remove();
    document.getElementById("product-structured-data")?.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function montar(product: Product) {
    const { ProductView } = await import("@/views/customer/ProductView");
    await act(async () => {
      raiz?.render(
        <ProductView
          product={product}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={onAddToCart}
          onBack={() => {}}
        />,
      );
    });
  }

  const ctaPrincipal = () =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      /adicionar ao carrinho|adicionando|adicionado/i.test(nomeAcessivel(b)),
    )!;

  it("(a) dois .click() dentro do mesmo act() chamam onAddToCart 1 única vez e preservam toast.info", async () => {
    await montar(produtoBase());
    const btn = ctaPrincipal();

    await act(async () => {
      btn.click();
      btn.click();
    });

    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(toastInfo).toHaveBeenCalledTimes(1);
    expect(toastInfo).toHaveBeenCalledWith(
      "Adicionando ao carrinho",
      expect.objectContaining({
        description:
          "Aguarde o botão voltar a Adicionar para incluir outra opção.",
      }),
    );

    // Após 750 ms entra em "success"; novo clique avisa "Adicionado ao carrinho".
    await act(async () => {
      vi.advanceTimersByTime(750);
    });
    await act(async () => {
      btn.click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(toastInfo).toHaveBeenLastCalledWith(
      "Adicionado ao carrinho",
      expect.any(Object),
    );
  });

  it("(b) clique sem variação escolhida e clique com onAddToCart devolvendo 0 não travam o clique seguinte", async () => {
    const comVariacoes = produtoBase({
      id: "prod-variacoes",
      variants: [
        {
          id: "v-p",
          productId: "prod-variacoes",
          name: "Tamanho",
          value: "P",
          stockIncrement: 5,
          priceOverride: 20,
          active: true,
        },
        {
          id: "v-m",
          productId: "prod-variacoes",
          name: "Tamanho",
          value: "M",
          stockIncrement: 5,
          priceOverride: 20,
          active: true,
        },
      ],
    });
    await montar(comVariacoes);

    // 1) Clique sem escolher variação: avisa e não trava.
    await act(async () => {
      ctaPrincipal().click();
    });
    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(onAddToCart).not.toHaveBeenCalled();

    // Escolhe a variação "P".
    const opcaoP = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "P",
    )!;
    await act(async () => {
      opcaoP.click();
    });

    // 2) onAddToCart devolve 0 (ex.: estoque já todo no carrinho): não trava.
    onAddToCart.mockReturnValueOnce(0);
    await act(async () => {
      ctaPrincipal().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(ctaPrincipal().hasAttribute("aria-disabled")).toBe(false);
    expect(nomeAcessivel(ctaPrincipal())).toMatch(/adicionar ao carrinho/i);

    // 3) Próximo clique na mesma hora entra normalmente.
    onAddToCart.mockReturnValueOnce(1);
    await act(async () => {
      ctaPrincipal().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(2);
    expect(nomeAcessivel(ctaPrincipal())).toMatch(/adicionando/i);
  });

  it("(c) troca de product.id na mesma instância durante loading limpa timers e libera o botão", async () => {
    await montar(produtoBase({ id: "prod-a", name: "Produto A" }));

    await act(async () => {
      ctaPrincipal().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(nomeAcessivel(ctaPrincipal())).toMatch(/adicionando/i);

    // Troca o product.id na mesma instância antes de 750 ms.
    await montar(produtoBase({ id: "prod-b", name: "Produto B" }));

    // Botão deve nascer liberado e timers antigos cancelados.
    expect(ctaPrincipal().hasAttribute("aria-disabled")).toBe(false);
    expect(nomeAcessivel(ctaPrincipal())).toMatch(/adicionar ao carrinho/i);

    // Passando 750 ms e 1500 ms, nenhum timer velho do produto A muda o botão do produto B.
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(nomeAcessivel(ctaPrincipal())).toMatch(/adicionar ao carrinho/i);

    // Clique no produto B funciona imediatamente.
    await act(async () => {
      ctaPrincipal().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(2);
  });
});
