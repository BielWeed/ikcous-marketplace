// @vitest-environment jsdom
//
// T29-03: ProductView — memoização de `modeloDeEixos`, `{ fileiras, variante }`,
// `grupoSemEstoque`, fast-path de `escolha === selectedVariants` e reuso de
// fotos da seleção atual sem quebrar troca de variante (`proxima`), foto da cor
// nem atualização quando `product.variants` muda.
import { type ComponentProps, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Product, ProductVariant } from "@/types";
import type { ProductView as ProductViewType } from "@/views/customer/ProductView";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const contagem = {
  fileiras: 0,
  eixos: 0,
};

vi.mock("@/utils/fileiras-de-variacao", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/utils/fileiras-de-variacao")>();
  return {
    ...real,
    fileirasDeVariacao: (
      ...args: Parameters<typeof real.fileirasDeVariacao>
    ) => {
      contagem.fileiras += 1;
      return real.fileirasDeVariacao(...args);
    },
  };
});

vi.mock("@/utils/eixos-da-variacao", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/utils/eixos-da-variacao")>();
  return {
    ...real,
    criarEixosDaVariacao: (
      ...args: Parameters<typeof real.criarEixosDaVariacao>
    ) => {
      contagem.eixos += 1;
      return real.criarEixosDaVariacao(...args);
    },
  };
});

vi.mock("@/utils/cartAnimation", () => ({
  triggerFlyingCartAnimation: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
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
    products: [],
    loadingProducts: false,
    catalogoErro: null,
    catalogoDaRedeAplicado: true,
    relerProduto: vi.fn(),
    isLoaded: true,
  }),
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let ProductView: typeof ProductViewType;

const LARGURA = 300;

function linha(
  valor: string,
  overrides: Partial<ProductVariant> = {},
): ProductVariant {
  return {
    id: `v-${valor}`,
    productId: "p-memo",
    name: "Cor / Tamanho",
    value: valor,
    stockIncrement: 5,
    active: true,
    ...overrides,
  };
}

function blusa(variants: ProductVariant[]): Product {
  return {
    id: "p-memo",
    name: "Blusa Memo",
    description: "Descrição de teste",
    price: 80,
    images: ["/f1.png", "/f2.png", "/f3.png"],
    category: "roupas",
    stock: 20,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    variants,
  };
}

const gradePadrao = [
  linha("Azul / P", {
    imageUrl: "/f2.png",
    stockIncrement: 5,
    priceOverride: 85,
  }),
  linha("Azul / M", { stockIncrement: 2, priceOverride: 95 }),
  linha("Verde / P", { stockIncrement: 4, priceOverride: 90 }),
  linha("Verde / M", {
    imageUrl: "/f3.png",
    stockIncrement: 3,
    priceOverride: 110,
  }),
];

describe("ProductView — memoização de variações e preservação do comportamento (T29-03)", () => {
  let raiz: Root;
  let hospedeiro: HTMLElement;
  let scrollTo: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    ({ ProductView } = await import("@/views/customer/ProductView"));
  });

  beforeEach(() => {
    contagem.fileiras = 0;
    contagem.eixos = 0;
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
    scrollTo = vi.fn(function (this: HTMLElement, opcoes: { left: number }) {
      Object.defineProperty(this, "scrollLeft", {
        configurable: true,
        writable: true,
        value: opcoes.left,
      });
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => LARGURA,
    });
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      value: scrollTo,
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
    // biome-ignore lint/performance/noDelete: limpar dublê do protótipo.
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    // biome-ignore lint/performance/noDelete: limpar dublê do protótipo.
    delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
    vi.unstubAllGlobals();
  });

  async function montar(
    produto: Product = blusa(gradePadrao),
    onAddToCart: ComponentProps<
      typeof ProductViewType
    >["onAddToCart"] = vi.fn(),
  ) {
    await act(async () => {
      raiz.render(
        <ProductView
          product={produto}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={onAddToCart}
          onBack={() => {}}
        />,
      );
    });
  }

  const bolinhas = () => [
    ...hospedeiro.querySelectorAll<HTMLButtonElement>(
      "button[aria-label^='Foto '][aria-label*=' de ']",
    ),
  ];

  const fotoAtiva = () =>
    bolinhas().findIndex((b) => b.getAttribute("aria-current") === "true") + 1;

  const opcao = (valor: string) => {
    const span = [...hospedeiro.querySelectorAll("button span")].find(
      (el) => el.textContent === valor,
    );
    return span?.closest("button") as HTMLButtonElement;
  };

  const botaoQuantidade = (acao: "Aumentar" | "Diminuir") =>
    hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-label="${acao} quantidade"]`,
    )!;

  const botaoAdicionar = () =>
    hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Adicionar ao carrinho"]',
    )!;

  async function tocar(el: Element | null | undefined) {
    expect(el).toBeTruthy();
    await act(async () => {
      (el as HTMLElement).click();
    });
  }

  it("incrementar/decrementar quantidade e trocar foto da galeria não recomputam fileiras nem eixos", async () => {
    await montar();

    contagem.fileiras = 0;
    contagem.eixos = 0;

    await tocar(botaoQuantidade("Aumentar"));
    await tocar(botaoQuantidade("Aumentar"));
    await tocar(botaoQuantidade("Diminuir"));
    await tocar(bolinhas()[1]);
    await tocar(bolinhas()[2]);

    expect(fotoAtiva()).toBe(3);
    expect(contagem.fileiras).toBe(0);
    expect(contagem.eixos).toBe(0);
  });

  it("preserva seleção/alternância, foto da cor (proxima), teto de quantidade por variante e entrega ao carrinho", async () => {
    const onAddToCart = vi.fn();
    await montar(blusa(gradePadrao), onAddToCart);

    contagem.fileiras = 0;
    contagem.eixos = 0;

    // 1. Só Cor = Verde -> galeria vai para foto 3 (/f3.png) sem recriar modeloDeEixos.
    await tocar(opcao("Verde"));
    expect(fotoAtiva()).toBe(3);
    expect(contagem.eixos).toBe(0);

    // 2. Completa com Tamanho = M (Verde / M, estoque 3, preço 110).
    await tocar(opcao("M"));
    expect(hospedeiro.textContent).toContain("110,00");

    // 3. Sobe quantidade até 3 sem recomputar fileiras/eixos.
    contagem.fileiras = 0;
    contagem.eixos = 0;
    await tocar(botaoQuantidade("Aumentar"));
    await tocar(botaoQuantidade("Aumentar"));
    expect(contagem.fileiras).toBe(0);
    expect(contagem.eixos).toBe(0);

    // 4. Troca cor para Azul (Azul / M tem estoque 2 < 3 e foto da cor em /f2.png).
    await tocar(opcao("Azul"));
    expect(fotoAtiva()).toBe(2);
    expect(hospedeiro.textContent).toContain("95,00");
    expect(contagem.eixos).toBe(0);

    // 5. Desmarca Azul -> volta à capa (/f1.png), mantendo Tamanho M.
    await tocar(opcao("Azul"));
    expect(opcao("Azul").getAttribute("aria-pressed")).toBe("false");
    expect(opcao("M").getAttribute("aria-pressed")).toBe("true");
    expect(fotoAtiva()).toBe(1);

    // 6. Remarca Azul e adiciona: quantidade foi cortada para 2 pelo estoque de `proxima`.
    await tocar(opcao("Azul"));
    expect(fotoAtiva()).toBe(2);
    await tocar(botaoAdicionar());
    expect(onAddToCart).toHaveBeenCalledWith(
      2,
      "v-Azul / M",
      "Cor / Tamanho: Azul / M",
    );
  });

  it("grupoSemEstoque fica memoizado durante interações e reage quando product.variants muda", async () => {
    const legadoComEstoque = blusa([
      linha("Azul", { id: "c-azul", name: "Cor", stockIncrement: 5 }),
      linha("P", { id: "t-p", name: "Tamanho", stockIncrement: 5 }),
      linha("M", { id: "t-m", name: "Tamanho", stockIncrement: 5 }),
    ]);

    await montar(legadoComEstoque);
    expect(botaoAdicionar().disabled).toBe(false);

    contagem.fileiras = 0;
    contagem.eixos = 0;
    await tocar(botaoQuantidade("Aumentar"));
    expect(contagem.fileiras).toBe(0);
    expect(contagem.eixos).toBe(0);

    // Realtime zera o grupo Cor inteiro: `grupoSemEstoque` precisa atualizar.
    const legadoSemCor = blusa([
      linha("Azul", { id: "c-azul", name: "Cor", stockIncrement: 0 }),
      linha("P", { id: "t-p", name: "Tamanho", stockIncrement: 5 }),
      linha("M", { id: "t-m", name: "Tamanho", stockIncrement: 5 }),
    ]);

    await montar(legadoSemCor);
    const botaoEsgotado = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.trim() === "Esgotado");
    expect(botaoEsgotado?.disabled).toBe(true);
  });
});
