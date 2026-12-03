// @vitest-environment jsdom
//
// HomeView — scroll do CartReminder dentro de `.admin-tab-pane`, reemissão ao
// voltar (`isActive: true -> false -> true`), fallback para `<main>` e trava
// síncrona de duplo clique em `tentarCatalogoDeNovo`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";
import { HomeView } from "@/views/customer/HomeView";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const loja = vi.hoisted(() => ({
  config: { freeShippingMin: 0 } as Record<string, unknown>,
  catalogoErro: false,
  catalogoParcial: false,
  fetchProducts: vi.fn<() => Promise<void>>(async () => {}),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: loja.config,
    isLoaded: true,
    catalogoErro: loja.catalogoErro,
    catalogoParcial: loja.catalogoParcial,
    fetchProducts: loja.fetchProducts,
  }),
}));

vi.mock("@/lib/supabase", () => {
  const consulta: Record<string, unknown> = {};
  consulta.select = () => consulta;
  consulta.eq = () => consulta;
  consulta.single = () => Promise.resolve({ data: null, error: null });
  return {
    supabase: {
      from: () => consulta,
      rpc: () => Promise.resolve({ data: false, error: null }),
      auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
      channel: () => ({
        on: () => ({ subscribe: () => ({}) }),
        subscribe: () => ({}),
      }),
      removeChannel: () => {},
    },
  };
});

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({ getBannersByPosition: () => [], isLoaded: true }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], isLoading: false }),
}));
vi.mock("@/hooks/useDocumentMeta", () => ({ useDocumentMeta: () => ({}) }));
vi.mock("@/components/ui/custom/CategoryFilter", () => ({
  CategoryFilter: () => null,
}));
vi.mock("@/components/ui/custom/PremiumOffers", () => ({
  PremiumOffers: () => null,
}));
vi.mock("@/components/ui/custom/ProductCarousel", () => ({
  ProductCarousel: () => null,
}));
vi.mock("@/components/ui/custom/ProductList", () => ({
  ProductList: ({ products }: { products: Product[] }) => (
    <div data-testid="grade">{products.length}</div>
  ),
}));

const produto = (id: string): Product =>
  ({
    id,
    name: `Produto ${id}`,
    description: "",
    price: 10,
    images: ["https://cdn.exemplo/foto.jpg"],
    category: "Roupas",
    stock: 5,
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  }) as unknown as Product;

describe("HomeView — scroll em .admin-tab-pane, retorno isActive e duplo clique na retentativa", () => {
  let raiz: Root;
  let mainEl: HTMLElement;
  let paneEl: HTMLDivElement;

  beforeEach(() => {
    loja.config = { freeShippingMin: 0 };
    loja.catalogoErro = false;
    loja.catalogoParcial = false;
    loja.fetchProducts = vi.fn(async () => {});
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    mainEl = document.createElement("main");
    paneEl = document.createElement("div");
    paneEl.className = "admin-tab-pane";
    mainEl.appendChild(paneEl);
    document.body.appendChild(mainEl);
    raiz = createRoot(paneEl);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    mainEl.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function renderizar(
    props: Partial<Parameters<typeof HomeView>[0]> = {},
    alvo: Root = raiz,
  ) {
    act(() => {
      alvo.render(
        <HomeView
          products={[produto("a")]}
          favorites={[]}
          onToggleFavorite={() => {}}
          onProductClick={() => {}}
          onNavigate={() => {}}
          searchQuery=""
          selectedCategory="Todas"
          onCategoryChange={() => {}}
          sortBy="default"
          onSortByChange={() => {}}
          {...props}
        />,
      );
    });
  }

  it("rolar .admin-tab-pane (com <main> imóvel) chama onHeaderDockChange(true) e depois false", () => {
    let topoDoMarcador = 300;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this === paneEl) return { top: 80 } as DOMRect;
        if (this === mainEl) return { top: 0 } as DOMRect;
        return { top: topoDoMarcador } as DOMRect;
      },
    );

    const avisos: boolean[] = [];
    renderizar({ onHeaderDockChange: (acoplado) => avisos.push(acoplado) });
    expect(avisos).toEqual([]);

    // O <main> não rola; quem rola é o `.admin-tab-pane`.
    topoDoMarcador = 80;
    act(() => {
      paneEl.dispatchEvent(new Event("scroll"));
    });
    expect(avisos).toEqual([true]);

    topoDoMarcador = 120;
    act(() => {
      paneEl.dispatchEvent(new Event("scroll"));
    });
    expect(avisos).toEqual([true, false]);
  });

  it("voltar à Home já rolada (isActive: true -> false -> true) reemite onHeaderDockChange(true)", () => {
    let topoDoMarcador = 300;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this === paneEl) return { top: 80 } as DOMRect;
        if (this === mainEl) return { top: 0 } as DOMRect;
        return { top: topoDoMarcador } as DOMRect;
      },
    );

    const avisos: boolean[] = [];
    const onHeaderDockChange = (acoplado: boolean) => avisos.push(acoplado);

    renderizar({ onHeaderDockChange, isActive: true });
    topoDoMarcador = 40;
    act(() => {
      paneEl.dispatchEvent(new Event("scroll"));
    });
    expect(avisos).toEqual([true]);

    // Saiu da Home (ex.: abriu produto) — listener é removido.
    renderizar({ onHeaderDockChange, isActive: false });
    topoDoMarcador = 200;
    act(() => {
      paneEl.dispatchEvent(new Event("scroll"));
    });
    expect(avisos).toEqual([true]);

    // Voltou para a Home ainda rolada: precisa reemitir true.
    topoDoMarcador = 40;
    renderizar({ onHeaderDockChange, isActive: true });
    expect(avisos).toEqual([true, true]);
  });

  it("sem .admin-tab-pane, mantém fallback para <main>", () => {
    const mainSozinho = document.createElement("main");
    document.body.appendChild(mainSozinho);
    const raizMain = createRoot(mainSozinho);
    try {
      let topoDoMarcador = 300;
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect",
      ).mockImplementation(function (this: HTMLElement) {
        if (this === mainSozinho) return { top: 100 } as DOMRect;
        return { top: topoDoMarcador } as DOMRect;
      });

      const avisos: boolean[] = [];
      renderizar(
        { onHeaderDockChange: (acoplado) => avisos.push(acoplado) },
        raizMain,
      );
      expect(avisos).toEqual([]);

      topoDoMarcador = 90;
      act(() => {
        mainSozinho.dispatchEvent(new Event("scroll"));
      });
      expect(avisos).toEqual([true]);
    } finally {
      act(() => raizMain.unmount());
      mainSozinho.remove();
    }
  });

  it("duplo clique síncrono em 'Tentar de novo' (catálogo vazio com erro) chama fetchProducts só 1 vez e solta no finally", async () => {
    loja.catalogoErro = true;
    let resolver!: () => void;
    loja.fetchProducts = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    renderizar({ products: [] });
    const botao = Array.from(
      paneEl.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.includes("Tentar de novo"))!;
    expect(botao).toBeDefined();

    await act(async () => {
      botao.click();
      botao.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver();
    });

    // Depois do finally, uma nova tentativa volta a ser aceita.
    loja.fetchProducts.mockResolvedValueOnce(undefined);
    await act(async () => {
      botao.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
  });

  it("duplo clique síncrono na faixa de catálogo parcial chama fetchProducts só 1 vez e solta no finally", async () => {
    loja.catalogoErro = true;
    loja.catalogoParcial = true;
    let resolver!: () => void;
    loja.fetchProducts = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    renderizar({ products: [produto("a")] });
    const botao = paneEl.querySelector<HTMLButtonElement>(
      '[data-testid="faixa-catalogo-parcial"] button',
    )!;
    expect(botao).not.toBeNull();

    await act(async () => {
      botao.click();
      botao.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver();
    });

    loja.fetchProducts.mockResolvedValueOnce(undefined);
    await act(async () => {
      botao.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
  });
});
