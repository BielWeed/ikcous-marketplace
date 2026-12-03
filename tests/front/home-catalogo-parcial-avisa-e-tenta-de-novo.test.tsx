// @vitest-environment jsdom
//
// HOME COM SÓ PARTE DA LOJA: A CLIENTE É AVISADA E PODE TENTAR DE NOVO (02/12/2026).
//
// O DEFEITO: loja com mais de 200 produtos, 1ª visita, uma página seguinte
// falha. A Home só avisava quando o filtro estava VAZIO; com categoria ou
// ordenação que ainda mostra algum produto, a cliente achava que a loja só
// tinha aquilo. E "menor preço" durante o carregamento ordenava só entre os 200
// mais novos, sem dizer.
//
// O CONSERTO, medido aqui:
//   - lista parcial + falha (`catalogoParcial` e `catalogoErro`): faixa com o
//     texto exato; tocar nela chama `fetchProducts` (que retoma de onde parou);
//   - lista parcial ainda baixando, sem falha: SEM faixa (não é erro);
//   - catálogo inteiro: sem faixa e sem linha de ordenação;
//   - lista parcial ordenada por preço: "Ordenado só entre os produtos já
//     carregados"; ordenação padrão ou lista inteira: nada.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product, SortOption } from "@/types";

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
  CategoryFilter: () => null,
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
  ProductList: ({ products }: { products: Product[] }) => (
    <div data-testid="product-list">{products.map((p) => p.id).join(",")}</div>
  ),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TEXTO_DA_FAIXA =
  "Estamos mostrando só parte da loja. Toque para tentar de novo.";
const TEXTO_DA_ORDEM = "Ordenado só entre os produtos já carregados";

function produto(id: string): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 10,
    images: [],
    category: "Geral",
    stock: 5,
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as unknown as Product;
}

describe("HomeView — lista parcial avisa e tenta de novo", () => {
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

  async function montar(
    props: { isLoading?: boolean; sortBy?: SortOption } = {},
  ) {
    const { HomeView } = await import("@/views/customer/HomeView");
    await act(async () => {
      raiz.render(
        <HomeView
          products={[produto("p1"), produto("p2")]}
          favorites={[]}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          searchQuery=""
          isLoading={props.isLoading ?? false}
          selectedCategory="Todas"
          onCategoryChange={vi.fn()}
          sortBy={props.sortBy ?? "default"}
          onSortByChange={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const faixa = () =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Estamos mostrando só parte da loja"),
    );

  it("página seguinte falhou (lista parcial + erro): mostra a faixa com o texto exato, sem tirar os produtos", async () => {
    loja.catalogoParcial = true;
    loja.catalogoErro = true;
    await montar();

    expect(faixa()?.textContent).toContain(TEXTO_DA_FAIXA);
    expect(
      hospedeiro.querySelector('[data-testid="product-list"]')?.textContent,
    ).toBe("p1,p2");
  });

  it("tocar na faixa pede a retomada (fetchProducts) uma vez", async () => {
    loja.catalogoParcial = true;
    loja.catalogoErro = true;
    await montar();

    await act(async () => {
      faixa()?.click();
    });

    expect(loja.fetchProducts).toHaveBeenCalledTimes(1);
  });

  it("a retomada em curso: a faixa fica, avisa que está tentando e não aceita outro toque", async () => {
    loja.catalogoParcial = true;
    loja.catalogoErro = true;
    let terminar!: () => void;
    loja.fetchProducts = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          terminar = resolve;
        }),
    );
    await montar();

    await act(async () => {
      faixa()?.click();
    });
    const botao = hospedeiro.querySelector(
      '[data-testid="faixa-catalogo-parcial"] button',
    ) as HTMLButtonElement;
    expect(botao.textContent).toContain("Tentando de novo");
    expect(botao.disabled).toBe(true);

    await act(async () => {
      terminar();
    });
    expect(
      (
        hospedeiro.querySelector(
          '[data-testid="faixa-catalogo-parcial"] button',
        ) as HTMLButtonElement
      ).textContent,
    ).toContain(TEXTO_DA_FAIXA);
  });

  it("lista parcial ainda baixando (sem falha): sem faixa", async () => {
    loja.catalogoParcial = true;
    loja.catalogoErro = false;
    await montar({ isLoading: true });

    expect(hospedeiro.textContent).not.toContain(
      "Estamos mostrando só parte da loja",
    );
  });

  it("catálogo inteiro: sem faixa", async () => {
    await montar();

    expect(hospedeiro.textContent).not.toContain(
      "Estamos mostrando só parte da loja",
    );
  });

  it("falha com o catálogo inteiro na tela (cópia do aparelho): sem faixa", async () => {
    loja.catalogoParcial = false;
    loja.catalogoErro = true;
    await montar();

    expect(hospedeiro.textContent).not.toContain(
      "Estamos mostrando só parte da loja",
    );
  });

  it("lista parcial ordenada por preço: avisa que só vale entre os já carregados", async () => {
    loja.catalogoParcial = true;
    loja.catalogoErro = false;
    await montar({ isLoading: true, sortBy: "price-asc" });

    expect(hospedeiro.textContent).toContain(TEXTO_DA_ORDEM);

    await montar({ isLoading: true, sortBy: "price-desc" });
    expect(hospedeiro.textContent).toContain(TEXTO_DA_ORDEM);
  });

  it("ordenação padrão, ou lista inteira: sem a linha da ordem", async () => {
    loja.catalogoParcial = true;
    await montar({ isLoading: true, sortBy: "default" });
    expect(hospedeiro.textContent).not.toContain(TEXTO_DA_ORDEM);

    loja.catalogoParcial = false;
    await montar({ sortBy: "price-asc" });
    expect(hospedeiro.textContent).not.toContain(TEXTO_DA_ORDEM);
  });
});
