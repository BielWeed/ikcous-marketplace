// @vitest-environment jsdom
//
// HOME COM O CATÁLOGO PARCIAL (1ª visita de loja grande, 01/12/2026).
//
// O StoreContext entrega a 1ª página enquanto o resto baixa: `products` já tem
// os produtos dela, `catalogoParcial` é verdadeiro e o carregamento continua
// ligado. A Home precisa:
//   - MOSTRAR esses produtos (antes, "carregando" = esqueleto no lugar da lista);
//   - não contar "N produtos" de uma meia lista;
//   - não dizer "Nenhum produto agora" para busca/categoria que pode estar numa
//     página que ainda não chegou (esqueleto enquanto baixa; se o resto falhou,
//     o aviso de falha com "Tentar de novo");
//   - deixar as categorias tocáveis (só os produtos estão parciais).
// Fora do parcial, "carregando" continua exatamente como era.
//
// Mesmo padrão de home-rede-falhando-nao-parece-loja-vazia.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

const loja = vi.hoisted(() => ({
  catalogoErro: false,
  catalogoParcial: false,
  fetchProducts: vi.fn(async () => {}),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    catalogoErro: loja.catalogoErro,
    catalogoParcial: loja.catalogoParcial,
    fetchProducts: loja.fetchProducts,
  }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [],
    loading: false,
    getBannersByPosition: () => [],
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], addCategory: vi.fn() }),
}));
vi.mock("@/hooks/useDocumentMeta", () => ({
  useDocumentMeta: () => ({}),
}));
vi.mock("@/components/ui/custom/BannerCarousel", () => ({
  BannerCarousel: () => null,
}));
vi.mock("@/components/ui/custom/CategoryFilter", () => ({
  CategoryFilter: ({ isLoading }: { isLoading?: boolean }) => (
    <div data-testid="categorias" data-carregando={String(!!isLoading)} />
  ),
}));
vi.mock("@/components/ui/custom/FreeShippingBlock", () => ({
  FreeShippingBlock: () => null,
}));
vi.mock("@/components/ui/custom/InfoBlockCarousel", () => ({
  InfoBlockCarousel: () => null,
}));
vi.mock("@/components/ui/custom/PremiumOffers", () => ({
  PremiumOffers: () => null,
}));
vi.mock("@/components/ui/custom/ProductCarousel", () => ({
  ProductCarousel: () => null,
}));
vi.mock("@/components/ui/custom/ProductList", () => ({
  ProductList: ({
    products,
    isLoading,
  }: {
    products: Product[];
    isLoading: boolean;
  }) => (
    <div data-testid="product-list" data-carregando={String(isLoading)}>
      {isLoading ? null : products.map((p) => p.id).join(",")}
    </div>
  ),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string, category = "Geral"): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 10,
    images: [],
    category,
    stock: 5,
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as unknown as Product;
}

describe("HomeView — catálogo parcial mostra a 1ª página", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    loja.catalogoErro = false;
    loja.catalogoParcial = false;
    loja.fetchProducts = vi.fn(async () => {});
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

  async function montar(props: {
    products: Product[];
    isLoading: boolean;
    searchQuery?: string;
    selectedCategory?: string;
  }) {
    const { HomeView } = await import("@/views/customer/HomeView");
    await act(async () => {
      raiz.render(
        <HomeView
          products={props.products}
          favorites={[]}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          searchQuery={props.searchQuery ?? ""}
          isLoading={props.isLoading}
          selectedCategory={props.selectedCategory ?? "Todas"}
          onCategoryChange={vi.fn()}
          sortBy="default"
          onSortByChange={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const lista = () =>
    hospedeiro.querySelector('[data-testid="product-list"]') as HTMLElement;
  const contagem = () =>
    hospedeiro.querySelector('[data-testid="resultado-categoria"]')
      ?.textContent ?? "";

  it("com o resto baixando, mostra os produtos da 1ª página sem contar o total", async () => {
    loja.catalogoParcial = true;
    await montar({ products: [produto("p1"), produto("p2")], isLoading: true });

    expect(lista().dataset.carregando).toBe("false");
    expect(lista().textContent).toBe("p1,p2");
    expect(contagem()).not.toMatch(/\d+ produtos?/);
    // As categorias não ficam presas no esqueleto por causa da meia lista.
    expect(
      (
        hospedeiro.querySelector(
          '[data-testid="categorias"]',
        ) as HTMLElement | null
      )?.dataset.carregando,
    ).toBe("false");
  });

  it("busca sem resultado na 1ª página: esqueleto, nunca 'Nenhum produto agora'", async () => {
    loja.catalogoParcial = true;
    await montar({
      products: [produto("p1")],
      isLoading: true,
      searchQuery: "vestido",
    });

    expect(hospedeiro.textContent).not.toContain("Nenhum produto");
    expect(lista().dataset.carregando).toBe("true");
  });

  it("o resto falhou: categoria sem resultado avisa a falha e não conta a meia lista", async () => {
    loja.catalogoParcial = true;
    loja.catalogoErro = true;
    await montar({
      products: [produto("p1", "Bolsas")],
      isLoading: false,
      selectedCategory: "Bolsas",
    });
    expect(contagem()).not.toMatch(/\d+ produtos?/);

    await montar({
      products: [produto("p1", "Bolsas")],
      isLoading: false,
      selectedCategory: "Vestidos",
    });
    expect(hospedeiro.textContent).not.toContain("Nenhum produto agora");
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Tentar de novo",
    );
  });

  it("fora do parcial, 'carregando' continua sendo esqueleto como sempre", async () => {
    await montar({ products: [produto("p1")], isLoading: true });

    expect(lista().dataset.carregando).toBe("true");
    expect(
      (
        hospedeiro.querySelector(
          '[data-testid="categorias"]',
        ) as HTMLElement | null
      )?.dataset.carregando,
    ).toBe("true");
  });

  it("catálogo inteiro conta os produtos como sempre", async () => {
    await montar({
      products: [produto("p1"), produto("p2")],
      isLoading: false,
    });

    expect(contagem()).toContain("2 produtos");
  });
});
