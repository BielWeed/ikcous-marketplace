// @vitest-environment jsdom
//
// FAVORITOS COM O CATÁLOGO PARCIAL (1ª visita de loja grande, 01/12/2026).
//
// A lista de favoritos é o cruzamento dos ids salvos com o catálogo. Com só a
// 1ª página na tela (`catalogoParcial`), quem tem favoritos nas páginas que
// ainda não chegaram via o cruzamento vazio e a tela dizia "Você ainda não tem
// favoritos" -- a régua `products.length === 0` não enxergava a meia lista.
// Enquanto baixa: esqueleto; se o resto falhou: "Não conseguimos carregar".
//
// Mesmo padrão de favorites-view-catalogo-e-pendentes.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

const fetchProducts = vi.fn(() => Promise.resolve());

let lojaDaVez: {
  products: Product[];
  loadingProducts: boolean;
  catalogoErro: boolean;
  catalogoParcial: boolean;
} = {
  products: [],
  loadingProducts: false,
  catalogoErro: false,
  catalogoParcial: false,
};

vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    favorites: [],
    toggleFavorite: vi.fn(),
    isFavorite: () => false,
    loading: false,
    erro: null,
    refresh: vi.fn(),
    pendingCount: 0,
    retentarPendentes: vi.fn(() => Promise.resolve()),
    favoritosIndisponiveis: 0,
    limparIndisponiveis: vi.fn(async () => {}),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, fetchProducts, ...lojaDaVez }),
}));

vi.mock("@/hooks/useDeferredRender", () => ({
  useDeferredRender: () => true,
}));

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// O jsdom não tem IntersectionObserver; com catálogo na tela a tela monta quem
// o usa. Dublê inerte.
class ObservadorInerte {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
globalThis.IntersectionObserver ??=
  ObservadorInerte as unknown as typeof IntersectionObserver;

const daPrimeiraPagina = {
  id: "p1",
  name: "Bolsa",
  description: "",
  price: 10,
  images: [],
  category: "Geral",
  stock: 5,
  isActive: true,
  createdAt: "2026-01-01T00:00:00.000Z",
} as unknown as Product;

describe("FavoritesView — catálogo parcial", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    fetchProducts.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizar() {
    const { FavoritesView } = await import("@/views/customer/FavoritesView");
    await act(async () => {
      raiz.render(
        <FavoritesView
          favorites={[]}
          loading={false}
          onToggleFavorite={() => {}}
          onProductClick={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    return hospedeiro.textContent ?? "";
  }

  it("1ª página na tela e o resto baixando: esqueleto, nunca 'Você ainda não tem favoritos'", async () => {
    lojaDaVez = {
      products: [daPrimeiraPagina],
      loadingProducts: true,
      catalogoErro: false,
      catalogoParcial: true,
    };
    const texto = await renderizar();

    expect(texto).not.toContain("Você ainda não tem favoritos");
    expect(
      hospedeiro.querySelector(
        '[role="status"][aria-label="Carregando favoritos"]',
      ),
    ).not.toBeNull();
  });

  it("o resto falhou: 'Não conseguimos carregar' com 'Tentar de novo'", async () => {
    lojaDaVez = {
      products: [daPrimeiraPagina],
      loadingProducts: false,
      catalogoErro: true,
      catalogoParcial: true,
    };
    const texto = await renderizar();

    expect(texto).not.toContain("Você ainda não tem favoritos");
    expect(texto).toContain("Não conseguimos carregar");
  });

  it("catálogo inteiro sem favorito: o estado vazio de sempre", async () => {
    lojaDaVez = {
      products: [daPrimeiraPagina],
      loadingProducts: false,
      catalogoErro: false,
      catalogoParcial: false,
    };
    const texto = await renderizar();

    expect(texto).toContain("Você ainda não tem favoritos");
  });
});
