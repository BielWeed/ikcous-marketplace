// @vitest-environment jsdom
//
// Lote 335 (item C): SearchView e FavoritesView mostravam sempre "Verifique sua
// conexão e tente de novo." quando a lista falhava, culpando a internet da
// cliente mesmo quando quem falhou foi a loja. Agora os três pontos espelham a
// mesma regra e os mesmos textos de HomeView (navigator.onLine === false ->
// "Confira sua internet e tente de novo."; caso contrário -> "A loja não
// respondeu agora. Tente de novo em instantes.").
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TEXTO_OFFLINE = "Confira sua internet e tente de novo.";
const TEXTO_LOJA_SEM_RESPOSTA =
  "A loja não respondeu agora. Tente de novo em instantes.";

const estado = vi.hoisted(() => ({
  produtos: [] as Product[],
  catalogoErro: false,
  favoritosErro: null as string | null,
  fetchProducts: vi.fn(),
  favoritosRefresh: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: estado.produtos }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      enableReviews: false,
      shippingFee: 10,
      freeShippingMin: 0,
    },
    products: estado.produtos,
    loadingProducts: false,
    catalogoErro: estado.catalogoErro,
    catalogoParcial: false,
    fetchProducts: estado.fetchProducts,
  }),
}));

vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    favorites: [],
    isFavorite: () => false,
    toggleFavorite: vi.fn(),
    loading: false,
    erro: estado.favoritosErro,
    refresh: estado.favoritosRefresh,
  }),
}));

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));

vi.mock("@/components/ui/custom/ProductCard", () => ({
  ProductCard: ({ product }: { product: { id: string } }) => (
    <span data-testid="cartao">{product.id}</span>
  ),
}));

vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetContent: () => null,
  SheetHeader: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetTitle: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

describe("SearchView e FavoritesView — erro distingue internet da cliente de falha da loja", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.produtos = [];
    estado.catalogoErro = false;
    estado.favoritosErro = null;
    estado.fetchProducts.mockReset();
    estado.favoritosRefresh.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function renderizarBusca() {
    const { SearchView } = await import("@/views/customer/SearchView");
    await act(async () => {
      raiz.render(
        <SearchView initialQuery="" onNavigate={() => {}} onBack={() => {}} />,
      );
    });
    return (
      hospedeiro
        .querySelector('[role="alert"]')
        ?.textContent?.replace(/\s+/g, " ") ?? ""
    );
  }

  async function renderizarFavoritos() {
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
    return (
      hospedeiro
        .querySelector('[data-favoritos-view="erro"]')
        ?.textContent?.replace(/\s+/g, " ") ?? ""
    );
  }

  it("SearchView sem produtos com navigator.onLine false: mostra texto de internet", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    estado.catalogoErro = true;

    const alerta = await renderizarBusca();

    expect(alerta).toContain("Não conseguimos carregar a busca agora");
    expect(alerta).toContain(TEXTO_OFFLINE);
    expect(alerta).not.toContain(TEXTO_LOJA_SEM_RESPOSTA);
    expect(alerta).not.toContain("Verifique sua conexão");
  });

  it("SearchView sem produtos com navigator.onLine true: mostra texto de loja sem resposta", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    estado.catalogoErro = true;

    const alerta = await renderizarBusca();

    expect(alerta).toContain("Não conseguimos carregar a busca agora");
    expect(alerta).toContain(TEXTO_LOJA_SEM_RESPOSTA);
    expect(alerta).not.toContain(TEXTO_OFFLINE);
    expect(alerta).not.toContain("Verifique sua conexão");
  });

  it("FavoritesView com erro de favoritos e navigator.onLine false: mostra texto de internet", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    estado.favoritosErro = "Não conseguimos carregar seus favoritos.";

    const texto = await renderizarFavoritos();

    expect(texto).toContain(
      `Não conseguimos carregar seus favoritos. ${TEXTO_OFFLINE}`,
    );
    expect(texto).not.toContain(TEXTO_LOJA_SEM_RESPOSTA);
    expect(texto).not.toContain("Verifique sua conexão");
  });

  it("FavoritesView com erro de favoritos e navigator.onLine true: mostra texto de loja sem resposta", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    estado.favoritosErro = "Não conseguimos carregar seus favoritos.";

    const texto = await renderizarFavoritos();

    expect(texto).toContain(
      `Não conseguimos carregar seus favoritos. ${TEXTO_LOJA_SEM_RESPOSTA}`,
    );
    expect(texto).not.toContain(TEXTO_OFFLINE);
    expect(texto).not.toContain("Verifique sua conexão");
  });

  it("FavoritesView com erro de catálogo e navigator.onLine false: mostra texto de internet", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    estado.catalogoErro = true;

    const texto = await renderizarFavoritos();

    expect(texto).toContain(
      `Não deu para carregar os produtos da loja. ${TEXTO_OFFLINE}`,
    );
    expect(texto).not.toContain(TEXTO_LOJA_SEM_RESPOSTA);
    expect(texto).not.toContain("Verifique sua conexão");
  });

  it("FavoritesView com erro de catálogo e navigator.onLine true: mostra texto de loja sem resposta", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    estado.catalogoErro = true;

    const texto = await renderizarFavoritos();

    expect(texto).toContain(
      `Não deu para carregar os produtos da loja. ${TEXTO_LOJA_SEM_RESPOSTA}`,
    );
    expect(texto).not.toContain(TEXTO_OFFLINE);
    expect(texto).not.toContain("Verifique sua conexão");
  });
});
