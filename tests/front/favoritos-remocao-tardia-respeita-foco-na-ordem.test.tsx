// @vitest-environment jsdom
import type { Product } from "@/types";
import { FavoritesView } from "@/views/customer/FavoritesView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { enableReviews: false }, products: [] }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({ erro: null, refresh: vi.fn() }),
}));
vi.mock("@/hooks/useDeferredRender", () => ({
  useDeferredRender: () => true,
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn(), prefetchImage: vi.fn() }),
}));

function produto(
  id: string,
  name: string,
  price: number,
  category: string,
): Product {
  return {
    id,
    name,
    price,
    category,
    description: "",
    images: [],
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: "2026-10-20T12:00:00Z",
    variants: [],
  };
}

let raiz: Root;
let container: HTMLDivElement;

// @ts-expect-error flag interna do React usada pela suíte.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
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

it("deixa o foco na ordem quando a remoção pendente é confirmada", async () => {
  const primeiro = produto("a", "Primeiro", 10, "Casa");
  const segundo = produto("b", "Segundo", 10, "Casa");
  let confirmarRemocao!: () => void;
  const remocao = new Promise<void>((resolve) => {
    confirmarRemocao = resolve;
  });
  const aoRemover = (item: Product) => {
    void remocao.then(() =>
      mostrar([primeiro, segundo].filter((p) => p.id !== item.id)),
    );
  };

  function mostrar(favorites: Product[]) {
    raiz.render(
      <FavoritesView
        favorites={favorites}
        onToggleFavorite={aoRemover}
        onProductClick={() => {}}
        onNavigate={() => {}}
      />,
    );
  }

  act(() => mostrar([primeiro, segundo]));
  const coracao = container.querySelector<HTMLButtonElement>(
    'li button[data-botao-favorito][aria-label*="Primeiro"]',
  )!;
  const ordem = container.querySelector<HTMLSelectElement>(
    'select[aria-label="Ordem dos favoritos"]',
  )!;

  act(() => {
    coracao.focus();
    coracao.click();
    ordem.focus();
  });
  expect(coracao.isConnected).toBe(true);
  expect(document.activeElement).toBe(ordem);

  await act(async () => confirmarRemocao());

  expect(coracao.isConnected).toBe(false);
  expect(container.querySelector('[role="status"].sr-only')?.textContent).toBe(
    "Favorito removido. 1 restante",
  );
  expect(document.activeElement).toBe(ordem);
});
