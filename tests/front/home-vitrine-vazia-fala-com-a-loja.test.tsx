// @vitest-environment jsdom
//
// Vitrine sem nenhum produto à venda: a cliente que chegou pelo link
// compartilhado, pela bio do Instagram ou pelo endereço copiado via só
// "Nenhum produto disponível agora" e ia embora sem falar com ninguém. Com
// WhatsApp cadastrado, logo abaixo da frase (que não muda) a Home oferece
// "Falar com a loja no WhatsApp". Sem WhatsApp, nada muda. O botão só existe
// onde a frase existe: carregando, erro de catálogo, busca ou categoria sem
// resultado e loja com produto NÃO o mostram.
//
// Monta a HomeView de verdade, filhos pesados dublados -- mesmo padrão de
// home-rede-falhando-nao-parece-loja-vazia.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

const loja = vi.hoisted(() => ({
  catalogoErro: false,
  whatsappNumber: undefined as string | undefined,
  fetchProducts: vi.fn(async () => {}),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { whatsappNumber: loja.whatsappNumber },
    catalogoErro: loja.catalogoErro,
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
  ProductList: () => <div data-testid="product-list" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produto = {
  id: "p1",
  name: "Café",
  description: "",
  price: 10,
  images: [],
  category: "Geral",
  stock: 5,
  isActive: true,
  createdAt: "2026-01-01T00:00:00.000Z",
} as unknown as Product;

const ROTULO = "Falar com a loja no WhatsApp";

describe("HomeView — vitrine vazia: falar com a loja pelo WhatsApp", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let abrir: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    loja.catalogoErro = false;
    loja.whatsappNumber = "(34) 99999-1234";
    loja.fetchProducts = vi.fn(async () => {});
    abrir = vi.fn();
    vi.stubGlobal("open", abrir);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar(
    props: {
      products?: Product[];
      isLoading?: boolean;
      searchQuery?: string;
      selectedCategory?: string;
    } = {},
  ) {
    const { HomeView } = await import("@/views/customer/HomeView");
    await act(async () => {
      raiz.render(
        <HomeView
          products={props.products ?? []}
          favorites={[]}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          searchQuery={props.searchQuery ?? ""}
          isLoading={props.isLoading ?? false}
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

  const botao = () =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(ROTULO),
    );

  it("loja sem produto e com WhatsApp: a frase de sempre e o botão logo abaixo", async () => {
    await montar();

    const titulo = Array.from(hospedeiro.querySelectorAll("h3")).find(
      (h) => h.textContent === "Nenhum produto disponível agora",
    );
    expect(titulo).toBeDefined();
    const botaoDaLoja = botao();
    expect(botaoDaLoja).toBeDefined();
    // O botão vem DEPOIS da frase, dentro do mesmo cartão.
    expect(
      titulo!.compareDocumentPosition(botaoDaLoja!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(titulo!.parentElement?.contains(botaoDaLoja!)).toBe(true);
    // Sem promessa: nem a frase nem o botão falam em "novidades" ou "em breve".
    expect(hospedeiro.textContent).not.toContain("novidades");
    expect(hospedeiro.textContent).not.toContain("em breve");
  });

  it("o toque abre a conversa NA HORA (sem await), com o número da loja e a mensagem pronta", async () => {
    await montar();

    // `act` síncrono: se o `window.open` esperasse uma promessa, o Safari o
    // bloquearia e aqui ele ainda não teria sido chamado.
    act(() => {
      botao()?.click();
    });

    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenCalledWith(
      `https://wa.me/5534999991234?text=${encodeURIComponent(
        "Olá! Vi a vitrine da loja e queria saber quando tem novidades.",
      )}`,
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("loja sem produto e SEM WhatsApp: só a frase, nenhum botão", async () => {
    loja.whatsappNumber = undefined;
    await montar();

    expect(hospedeiro.textContent).toContain("Nenhum produto disponível agora");
    expect(botao()).toBeUndefined();
  });

  it("WhatsApp salvo que não abre conversa (número curto): nenhum botão", async () => {
    loja.whatsappNumber = "12345";
    await montar();

    expect(hospedeiro.textContent).toContain("Nenhum produto disponível agora");
    expect(botao()).toBeUndefined();
  });

  it("carregando: nem frase nem botão", async () => {
    await montar({ isLoading: true });

    expect(hospedeiro.textContent).not.toContain(
      "Nenhum produto disponível agora",
    );
    expect(botao()).toBeUndefined();
  });

  it("erro de catálogo com lista vazia: tela de erro, sem o botão", async () => {
    loja.catalogoErro = true;
    await montar();

    expect(hospedeiro.textContent).toContain(
      "Não conseguimos carregar os produtos",
    );
    expect(botao()).toBeUndefined();
  });

  it("loja com produto: nenhum botão", async () => {
    await montar({ products: [produto] });

    expect(
      hospedeiro.querySelector('[data-testid="product-list"]'),
    ).not.toBeNull();
    expect(botao()).toBeUndefined();
  });

  it("busca sem resultado numa loja com produto: continua sem o botão", async () => {
    await montar({ products: [produto], searchQuery: "zzzzzz" });

    expect(hospedeiro.textContent).toContain("Nenhum produto agora");
    expect(botao()).toBeUndefined();
  });

  it("categoria sem produto numa loja com produto: continua sem o botão", async () => {
    await montar({ products: [produto], selectedCategory: "Bolsas" });

    expect(hospedeiro.textContent).toContain("Nenhum produto agora");
    expect(botao()).toBeUndefined();
  });
});
