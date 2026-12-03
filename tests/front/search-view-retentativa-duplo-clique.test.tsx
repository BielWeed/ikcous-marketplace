// @vitest-environment jsdom
//
// SearchView — duplo clique síncrono no mesmo `act` nos botões de retentativa
// (`tentarBusca` e `tentarPelaFaixa`) dispara `fetchProducts` só 1 vez e solta
// a trava no `finally`.
import { act } from "react";
import type { ReactNode } from "react";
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

import type { Product } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 100,
    images: ["https://loja.test/foto.webp"],
    category: "Vestidos",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

const loja = vi.hoisted(() => ({
  config: {
    enableReviews: false,
    shippingFee: 10,
    freeShippingMin: 0,
  } as Record<string, unknown>,
  catalogo: [] as Product[],
  catalogoErro: false,
  catalogoParcial: false,
  loadingProducts: false,
  fetchProducts: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: loja.catalogo }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: loja.config,
    catalogoErro: loja.catalogoErro,
    catalogoParcial: loja.catalogoParcial,
    loadingProducts: loja.loadingProducts,
    fetchProducts: loja.fetchProducts,
  }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({ isFavorite: () => false, toggleFavorite: vi.fn() }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], isLoading: false }),
}));
vi.mock("@/components/ui/custom/ProductCard", () => ({
  ProductCard: (props: { product: { id: string } }) => (
    <span data-testid="resultado">{props.product.id}</span>
  ),
}));
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetContent: () => null,
  SheetHeader: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetTitle: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

describe("SearchView — duplo clique síncrono em tentarBusca e tentarPelaFaixa", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeAll(async () => {
    await import("@/views/customer/SearchView");
  }, 60_000);

  beforeEach(() => {
    loja.catalogo = [];
    loja.catalogoErro = false;
    loja.catalogoParcial = false;
    loja.loadingProducts = false;
    loja.fetchProducts.mockReset();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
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
  });

  async function abrir() {
    const { SearchView } = await import("@/views/customer/SearchView");
    await act(async () => {
      raiz.render(
        <SearchView initialQuery="" onNavigate={() => {}} onBack={() => {}} />,
      );
    });
  }

  it("duplo clique síncrono em 'Tentar de novo' (tentarBusca) chama fetchProducts só 1 vez e solta no finally", async () => {
    loja.catalogoErro = true;
    let resolver!: () => void;
    loja.fetchProducts.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    await abrir();
    const botao = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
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

    // Soltou no finally: novo clique no botão que reaparece chama de novo.
    loja.fetchProducts.mockResolvedValueOnce(undefined);
    const botaoDepois = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.includes("Tentar de novo"))!;
    await act(async () => {
      botaoDepois.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
  });

  it("duplo clique síncrono na faixa de catálogo parcial (tentarPelaFaixa) chama fetchProducts só 1 vez e solta no finally", async () => {
    loja.catalogo = [produto("p1")];
    loja.catalogoErro = true;
    loja.catalogoParcial = true;
    let resolver!: () => void;
    loja.fetchProducts.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    await abrir();
    const botao = hospedeiro.querySelector<HTMLButtonElement>(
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

  async function capturarRejeicoes(executar: () => Promise<void>) {
    const ouvintes = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    const rejeicoes: unknown[] = [];
    const capturar = (motivo: unknown) => {
      rejeicoes.push(motivo);
    };
    process.on("unhandledRejection", capturar);
    try {
      await executar();
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      process.off("unhandledRejection", capturar);
      for (const ouvinte of ouvintes) {
        process.on("unhandledRejection", ouvinte);
      }
    }
    return rejeicoes;
  }

  it("rejeição em fetchProducts ('Tentar de novo' / tentarBusca) bloqueia 2o clique síncrono e libera tentandoBuscaRef no finally", async () => {
    loja.catalogoErro = true;
    let rejeitar!: (erro: Error) => void;
    loja.fetchProducts.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );

    await abrir();
    const botao = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.includes("Tentar de novo"))!;
    expect(botao).toBeDefined();

    const rejeicoes = await capturarRejeicoes(async () => {
      await act(async () => {
        botao.click();
        botao.click();
      });
      expect(loja.fetchProducts).toHaveBeenCalledTimes(1);

      await act(async () => {
        rejeitar(new Error("Falha ao buscar catálogo"));
      });
    });

    expect(rejeicoes).toHaveLength(1);

    // Sem `try/finally`, `tentandoBusca` ficaria preso em true e o botão não reapareceria.
    loja.fetchProducts.mockResolvedValueOnce(undefined);
    const botaoDepois = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.includes("Tentar de novo"))!;
    expect(botaoDepois).toBeDefined();
    await act(async () => {
      botaoDepois.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
  });

  it("rejeição em fetchProducts (faixa de catálogo parcial / tentarPelaFaixa) bloqueia 2o clique síncrono e libera tentandoFaixaRef no finally", async () => {
    loja.catalogo = [produto("p1")];
    loja.catalogoErro = true;
    loja.catalogoParcial = true;
    let rejeitar!: (erro: Error) => void;
    loja.fetchProducts.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );

    await abrir();
    const botao = hospedeiro.querySelector<HTMLButtonElement>(
      '[data-testid="faixa-catalogo-parcial"] button',
    )!;
    expect(botao).not.toBeNull();

    const rejeicoes = await capturarRejeicoes(async () => {
      await act(async () => {
        botao.click();
        botao.click();
      });
      expect(loja.fetchProducts).toHaveBeenCalledTimes(1);
      expect(botao.disabled).toBe(true);

      await act(async () => {
        rejeitar(new Error("Falha ao retomar catálogo parcial"));
      });
    });

    expect(rejeicoes).toHaveLength(1);
    expect(botao.disabled).toBe(false);

    loja.fetchProducts.mockResolvedValueOnce(undefined);
    await act(async () => {
      botao.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
  });
});
