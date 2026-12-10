// @vitest-environment jsdom
//
// Trem 15 — Lote 1 (`FavoritesView.tsx`):
//   1. Catálogo parcial com falha (`catalogoParcial && catalogoErro && !loadingProducts`)
//      e `>= 1` favorito: renderiza `<FaixaDeCatalogoParcial>` (com `role="status"`,
//      nunca `role="alert"`), mantém os cartões visíveis, bloqueia duplo clique e
//      mantém a faixa montada durante a nova tentativa.
//   2. Prop `isActive` (default `true`): quando `false`, não registra (e remove ao
//      desativar) os listeners globais de `protegerToqueFora` (`pointerdown`,
//      `click`, `pointercancel`, `keydown` em captura no `document`), evitando
//      interceptar toques em aba oculta. Sem barra de atalhos, também nunca
//      registra listeners de rolagem ou resize.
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

const TEXTO_DA_FAIXA =
  "Estamos mostrando só parte da loja. Toque para tentar de novo.";

const loja = vi.hoisted(() => ({
  products: [] as Product[],
  loadingProducts: false,
  catalogoErro: false,
  catalogoParcial: false,
  fetchProducts: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false },
    products: loja.products,
    loadingProducts: loja.loadingProducts,
    catalogoErro: loja.catalogoErro,
    catalogoParcial: loja.catalogoParcial,
    fetchProducts: loja.fetchProducts,
  }),
}));

vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    erro: null,
    refresh: vi.fn(),
    pendingCount: 0,
    retentarPendentes: vi.fn(async () => {}),
    favoritosIndisponiveis: 0,
    favoritosSalvos: 0,
    limparIndisponiveis: vi.fn(async () => {}),
  }),
}));

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn(), prefetchImage: vi.fn() }),
}));

vi.mock("@/components/ui/custom/ProductCard", () => ({
  ProductCard: ({ product }: { product: Product }) => (
    <div data-testid="cartao" data-id={product.id}>
      {product.name}
    </div>
  ),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string, name: string, category: string): Product {
  return {
    id,
    name,
    price: 25,
    category,
    description: "",
    images: [],
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: "2026-10-20T12:00:00Z",
    variants: [],
  };
}

const umFavorito = [produto("p1", "Bolsa", "Acessórios")];
const quatroCategorias = [
  produto("a", "Bola", "Brinquedos"),
  produto("b", "Bloco", "Papelaria"),
  produto("c", "Camisa", "Roupas"),
  produto("d", "Caneca", "Cozinha"),
];

describe("FavoritesView — catálogo parcial com favoritos e prop isActive", () => {
  let raiz: Root;
  let container: HTMLDivElement;

  beforeAll(async () => {
    await import("@/views/customer/FavoritesView");
  }, 60_000);

  beforeEach(() => {
    loja.products = [];
    loja.loadingProducts = false;
    loja.catalogoErro = false;
    loja.catalogoParcial = false;
    loja.fetchProducts.mockReset();
    loja.fetchProducts.mockResolvedValue(undefined);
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function montar(favoritos: Product[], isActive?: boolean) {
    const { FavoritesView } = await import("@/views/customer/FavoritesView");
    await act(async () => {
      raiz.render(
        <FavoritesView
          favorites={favoritos}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          {...(isActive === undefined ? {} : { isActive })}
        />,
      );
    });
  }

  const faixa = () =>
    container.querySelector<HTMLElement>(
      '[data-testid="faixa-catalogo-parcial"]',
    );
  const botaoDaFaixa = () =>
    faixa()?.querySelector<HTMLButtonElement>("button") ?? null;
  const cartoes = () =>
    Array.from(
      container.querySelectorAll<HTMLElement>('[data-testid="cartao"]'),
    );

  describe("catálogo parcial com >= 1 favorito", () => {
    it("parcial + erro + !loadingProducts: renderiza FaixaDeCatalogoParcial (role=status, sem role=alert) preservando os cartões", async () => {
      loja.products = umFavorito;
      loja.catalogoParcial = true;
      loja.catalogoErro = true;
      loja.loadingProducts = false;

      await montar(umFavorito);

      expect(faixa()).not.toBeNull();
      expect(faixa()?.getAttribute("role")).toBe("status");
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(botaoDaFaixa()?.textContent).toContain(TEXTO_DA_FAIXA);
      expect(cartoes().map((c) => c.dataset.id)).toEqual(["p1"]);
    });

    it("toque na faixa bloqueia duplo clique síncrono, mantém faixa visível durante loadingProducts=true e libera no finally", async () => {
      loja.products = umFavorito;
      loja.catalogoParcial = true;
      loja.catalogoErro = true;
      loja.loadingProducts = false;

      let resolver!: () => void;
      loja.fetchProducts.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolver = resolve;
          }),
      );

      await montar(umFavorito);
      const btn = botaoDaFaixa()!;
      await act(async () => {
        btn.click();
        btn.click();
      });

      expect(loja.fetchProducts).toHaveBeenCalledTimes(1);
      expect(botaoDaFaixa()?.disabled).toBe(true);
      expect(botaoDaFaixa()?.textContent).toContain("Tentando de novo");
      expect(cartoes().map((c) => c.dataset.id)).toEqual(["p1"]);

      // Simula o StoreContext ligando loadingProducts=true durante a retomada.
      loja.loadingProducts = true;
      await montar(umFavorito);
      expect(faixa()).not.toBeNull();
      expect(botaoDaFaixa()?.disabled).toBe(true);
      expect(botaoDaFaixa()?.textContent).toContain("Tentando de novo");

      // Terminou ainda com falha parcial: volta a aceitar novo toque.
      loja.loadingProducts = false;
      await act(async () => {
        resolver();
      });
      await montar(umFavorito);
      expect(botaoDaFaixa()?.disabled).toBe(false);
      expect(botaoDaFaixa()?.textContent).toContain(TEXTO_DA_FAIXA);

      // Novo toque agora dispara normalmente.
      loja.fetchProducts.mockResolvedValueOnce(undefined);
      await act(async () => {
        botaoDaFaixa()?.click();
      });
      expect(loja.fetchProducts).toHaveBeenCalledTimes(2);
    });

    it("não renderiza a faixa quando parcial ainda está carregando sem erro, quando loadingProducts=true sem clique, ou quando o catálogo é inteiro", async () => {
      loja.products = umFavorito;

      loja.catalogoParcial = true;
      loja.catalogoErro = false;
      loja.loadingProducts = true;
      await montar(umFavorito);
      expect(faixa()).toBeNull();
      expect(cartoes().map((c) => c.dataset.id)).toEqual(["p1"]);

      loja.catalogoParcial = true;
      loja.catalogoErro = true;
      loja.loadingProducts = true;
      await montar(umFavorito);
      expect(faixa()).toBeNull();
      expect(cartoes().map((c) => c.dataset.id)).toEqual(["p1"]);

      loja.catalogoParcial = false;
      loja.catalogoErro = true;
      loja.loadingProducts = false;
      await montar(umFavorito);
      expect(faixa()).toBeNull();
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(cartoes().map((c) => c.dataset.id)).toEqual(["p1"]);
    });
  });

  describe("prop isActive controla os listeners globais de protegerToqueFora", () => {
    const eventosDeProtecao = [
      "pointerdown",
      "click",
      "pointercancel",
      "keydown",
    ];
    const eventosDeRolagem = ["scroll", "scrollend", "touchstart", "wheel"];
    const emCaptura = (opcoes: unknown) =>
      opcoes === true ||
      (typeof opcoes === "object" &&
        opcoes !== null &&
        (opcoes as AddEventListenerOptions).capture === true);

    it("com isActive=false não registra listeners globais em document nem window", async () => {
      const docAdd = vi.spyOn(document, "addEventListener");
      const winAdd = vi.spyOn(window, "addEventListener");

      await montar(quatroCategorias, false);

      const monitorados = [...eventosDeProtecao, ...eventosDeRolagem];
      const registradosDoc = docAdd.mock.calls
        .map(([tipo]) => tipo)
        .filter((tipo) => monitorados.includes(tipo));
      const registradosWin = winAdd.mock.calls
        .map(([tipo]) => tipo)
        .filter((tipo) => tipo === "resize");
      expect(registradosDoc).toEqual([]);
      expect(registradosWin).toEqual([]);
    });

    it("alternar isActive true -> false remove os listeners de protegerToqueFora; false -> true volta a registrar", async () => {
      const docAdd = vi.spyOn(document, "addEventListener");
      const docRemove = vi.spyOn(document, "removeEventListener");
      const winAdd = vi.spyOn(window, "addEventListener");

      await montar(quatroCategorias, true);

      const registradosAtivo = docAdd.mock.calls
        .filter(([, , opcoes]) => emCaptura(opcoes))
        .map(([tipo]) => tipo);
      expect(registradosAtivo).toEqual(
        expect.arrayContaining(eventosDeProtecao),
      );
      expect(
        docAdd.mock.calls
          .map(([tipo]) => tipo)
          .filter((tipo) => eventosDeRolagem.includes(tipo)),
      ).toEqual([]);
      expect(
        winAdd.mock.calls
          .map(([tipo]) => tipo)
          .filter((tipo) => tipo === "resize"),
      ).toEqual([]);

      docRemove.mockClear();

      // Desativa a aba: todos os listeners de protegerToqueFora saem.
      await montar(quatroCategorias, false);

      const removidosInativo = docRemove.mock.calls
        .filter(([, , opcoes]) => emCaptura(opcoes))
        .map(([tipo]) => tipo);
      expect(removidosInativo).toEqual(
        expect.arrayContaining(eventosDeProtecao),
      );

      docAdd.mockClear();

      // Reativa a aba: volta a registrar os listeners de protegerToqueFora.
      await montar(quatroCategorias, true);

      const registradosReativo = docAdd.mock.calls
        .filter(([, , opcoes]) => emCaptura(opcoes))
        .map(([tipo]) => tipo);
      expect(registradosReativo).toEqual(
        expect.arrayContaining(eventosDeProtecao),
      );
    });

    it("sem passar isActive (default true): registra os listeners de protegerToqueFora e remove ao desmontar", async () => {
      const docAdd = vi.spyOn(document, "addEventListener");
      const docRemove = vi.spyOn(document, "removeEventListener");

      await montar(quatroCategorias);

      const registrados = docAdd.mock.calls
        .filter(([, , opcoes]) => emCaptura(opcoes))
        .map(([tipo]) => tipo);
      expect(registrados).toEqual(expect.arrayContaining(eventosDeProtecao));

      act(() => raiz.unmount());
      const removidos = docRemove.mock.calls
        .filter(([, , opcoes]) => emCaptura(opcoes))
        .map(([tipo]) => tipo);
      expect(removidos).toEqual(expect.arrayContaining(eventosDeProtecao));
      raiz = createRoot(container);
    });
  });
});
