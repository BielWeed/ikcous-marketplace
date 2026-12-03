// @vitest-environment jsdom
//
// FavoritesView — duplo clique síncrono no mesmo `act` nos 3 botões de ação
// assíncrona (`AvisoDeFavoritosRetidos.tentar`, `AvisoDeFavoritosIndisponiveis.limpar`,
// `FavoritesView.tentarCatalogoDeNovo`) dispara a ação só 1 vez e solta no `finally`,
// preservando Rules of Hooks quando `quantidade` alterna entre 0 e >0.
import type { Product } from "@/types";
import { act } from "react";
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

const loja = vi.hoisted(() => ({
  products: [] as Product[],
  loadingProducts: false,
  catalogoErro: false,
  fetchProducts: vi.fn<() => Promise<void>>(),
  pendingCount: 0,
  retentarPendentes: vi.fn<(opcoes?: unknown) => Promise<void>>(),
  favoritosIndisponiveis: 0,
  limparIndisponiveis: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false },
    products: loja.products,
    loadingProducts: loja.loadingProducts,
    catalogoErro: loja.catalogoErro,
    fetchProducts: loja.fetchProducts,
  }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    erro: null,
    refresh: vi.fn(),
    pendingCount: loja.pendingCount,
    retentarPendentes: loja.retentarPendentes,
    favoritosIndisponiveis: loja.favoritosIndisponiveis,
    limparIndisponiveis: loja.limparIndisponiveis,
  }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn(), prefetchImage: vi.fn() }),
}));
vi.mock("@/components/ui/custom/ProductCard", () => ({
  ProductCard: () => <div data-testid="cartao" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("FavoritesView — duplo clique síncrono em retidos, indisponíveis e catálogo", () => {
  let raiz: Root;
  let container: HTMLDivElement;

  beforeAll(async () => {
    await import("@/views/customer/FavoritesView");
  }, 60_000);

  beforeEach(() => {
    loja.products = [];
    loja.loadingProducts = false;
    loja.catalogoErro = false;
    loja.pendingCount = 0;
    loja.favoritosIndisponiveis = 0;
    loja.fetchProducts.mockReset();
    loja.retentarPendentes.mockReset();
    loja.limparIndisponiveis.mockReset();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    raiz = createRoot(container);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function montar(favoritos: Product[] = []) {
    const { FavoritesView } = await import("@/views/customer/FavoritesView");
    await act(async () => {
      raiz.render(
        <FavoritesView
          favorites={favoritos}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );
    });
  }

  const botao = (texto: string) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.includes(texto),
    )!;

  it("duplo clique síncrono em 'Tentar agora' (retidos) chama retentarPendentes só 1 vez e solta no finally", async () => {
    loja.pendingCount = 2;
    let resolver!: () => void;
    loja.retentarPendentes.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    await montar();
    const btn = botao("Tentar agora");
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(loja.retentarPendentes).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver();
    });

    loja.retentarPendentes.mockResolvedValueOnce(undefined);
    await act(async () => {
      btn.click();
    });
    expect(loja.retentarPendentes).toHaveBeenCalledTimes(2);
  });

  it("duplo clique síncrono em 'Limpar indisponíveis' chama limparIndisponiveis só 1 vez e solta no finally", async () => {
    loja.favoritosIndisponiveis = 2;
    let resolver!: () => void;
    loja.limparIndisponiveis.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    await montar();
    const btn = botao("Limpar indisponíveis");
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(loja.limparIndisponiveis).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver();
    });

    loja.limparIndisponiveis.mockResolvedValueOnce(undefined);
    await act(async () => {
      btn.click();
    });
    expect(loja.limparIndisponiveis).toHaveBeenCalledTimes(2);
  });

  it("duplo clique síncrono em 'Tentar de novo' (catálogo com erro) chama fetchProducts só 1 vez e solta no finally", async () => {
    loja.catalogoErro = true;
    let resolver!: () => void;
    loja.fetchProducts.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    await montar();
    const btn = botao("Tentar de novo");
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver();
    });

    loja.fetchProducts.mockResolvedValueOnce(undefined);
    await act(async () => {
      botao("Tentar de novo").click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
  });

  it("alternar quantidade 0 -> 1 -> 0 nos avisos mantém ordem estável de hooks (zero erro)", async () => {
    loja.pendingCount = 0;
    loja.favoritosIndisponiveis = 0;
    await montar();
    expect(botao("Tentar agora")).toBeUndefined();
    expect(botao("Limpar indisponíveis")).toBeUndefined();

    loja.pendingCount = 1;
    loja.favoritosIndisponiveis = 1;
    await montar();
    expect(botao("Tentar agora")).toBeDefined();
    expect(botao("Limpar indisponíveis")).toBeDefined();

    loja.pendingCount = 0;
    loja.favoritosIndisponiveis = 0;
    await montar();
    expect(botao("Tentar agora")).toBeUndefined();
    expect(botao("Limpar indisponíveis")).toBeUndefined();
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

  it("rejeição em retentarPendentes ('Tentar agora') bloqueia 2o clique síncrono e libera tentandoRef no finally", async () => {
    loja.pendingCount = 2;
    let rejeitar!: (erro: Error) => void;
    loja.retentarPendentes.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );

    await montar();
    const btn = botao("Tentar agora");
    const rejeicoes = await capturarRejeicoes(async () => {
      await act(async () => {
        btn.click();
        btn.click();
      });
      expect(loja.retentarPendentes).toHaveBeenCalledTimes(1);
      expect(btn.disabled).toBe(true);

      await act(async () => {
        rejeitar(new Error("Falha ao sincronizar favoritos"));
      });
    });

    expect(rejeicoes).toHaveLength(1);
    expect(btn.disabled).toBe(false);

    loja.retentarPendentes.mockResolvedValueOnce(undefined);
    await act(async () => {
      btn.click();
    });
    expect(loja.retentarPendentes).toHaveBeenCalledTimes(2);
  });

  it("rejeição em limparIndisponiveis ('Limpar indisponíveis') bloqueia 2o clique síncrono e libera limpandoRef no finally", async () => {
    loja.favoritosIndisponiveis = 2;
    let rejeitar!: (erro: Error) => void;
    loja.limparIndisponiveis.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );

    await montar();
    const btn = botao("Limpar indisponíveis");
    const rejeicoes = await capturarRejeicoes(async () => {
      await act(async () => {
        btn.click();
        btn.click();
      });
      expect(loja.limparIndisponiveis).toHaveBeenCalledTimes(1);
      expect(btn.disabled).toBe(true);

      await act(async () => {
        rejeitar(new Error("Falha ao limpar indisponíveis"));
      });
    });

    expect(rejeicoes).toHaveLength(1);
    expect(btn.disabled).toBe(false);

    loja.limparIndisponiveis.mockResolvedValueOnce(undefined);
    await act(async () => {
      btn.click();
    });
    expect(loja.limparIndisponiveis).toHaveBeenCalledTimes(2);
  });

  it("rejeição em fetchProducts ('Tentar de novo') bloqueia 2o clique síncrono e libera tentandoCatalogoRef no finally", async () => {
    loja.catalogoErro = true;
    let rejeitar!: (erro: Error) => void;
    loja.fetchProducts.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );

    await montar();
    const btn = botao("Tentar de novo");
    const rejeicoes = await capturarRejeicoes(async () => {
      await act(async () => {
        btn.click();
        btn.click();
      });
      expect(loja.fetchProducts).toHaveBeenCalledTimes(1);
      expect(botao("Tentar de novo")).toBeUndefined();

      await act(async () => {
        rejeitar(new Error("Falha ao recarregar catálogo"));
      });
    });

    expect(rejeicoes).toHaveLength(1);
    expect(botao("Tentar de novo")).toBeDefined();

    loja.fetchProducts.mockResolvedValueOnce(undefined);
    await act(async () => {
      botao("Tentar de novo").click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
  });
});
