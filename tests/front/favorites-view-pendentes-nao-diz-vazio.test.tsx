// @vitest-environment jsdom
//
// Conta nova que entrou com favoritos de visitante ainda sendo salvos:
// antes a tela mostrava o aviso de pendentes ("N favoritos ainda estão sendo
// salvos") junto com os textos de lista vazia ("Você ainda não tem favoritos"
// e "Nenhum produto salvo ainda").
//
// Com `pendingCount > 0` e lista vazia, o estado vazio troca os textos por
// "Estamos salvando seus favoritos…" e não afirma que não há favoritos; sem
// pendentes o estado vazio de sempre continua aparecendo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

const retentarPendentes = vi.fn(() => Promise.resolve());
const limparIndisponiveis = vi.fn(() => Promise.resolve());
const refresh = vi.fn();
const fetchProducts = vi.fn(() => Promise.resolve());

let pendentesDaVez = 0;

vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    favorites: [] as Product[],
    toggleFavorite: vi.fn(),
    isFavorite: () => false,
    loading: false,
    erro: null,
    refresh,
    pendingCount: pendentesDaVez,
    retentarPendentes,
    favoritosIndisponiveis: 0,
    limparIndisponiveis,
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    fetchProducts,
    products: [] as Product[],
    loadingProducts: false,
    catalogoErro: false,
  }),
}));

vi.mock("@/hooks/useDeferredRender", () => ({
  useDeferredRender: () => true,
}));

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("FavoritesView — pendentes na fila não dizem lista vazia", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    pendentesDaVez = 0;
    retentarPendentes.mockClear();
    limparIndisponiveis.mockClear();
    refresh.mockClear();
    fetchProducts.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizar() {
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
    await act(async () => {
      await Promise.resolve();
    });
    return hospedeiro.textContent ?? "";
  }

  it("com favoritos pendentes e lista vazia: mostra que está salvando e não diz 'Você ainda não tem favoritos'", async () => {
    pendentesDaVez = 2;
    const texto = await renderizar();

    expect(texto).toContain("2 favoritos ainda estão sendo salvos");
    expect(texto).toContain("Estamos salvando seus favoritos…");
    expect(texto).toContain("Salvando seus favoritos…");
    expect(texto).not.toContain("Você ainda não tem favoritos");
    expect(texto).not.toContain("Nenhum produto salvo ainda");
  });

  it("com um favorito pendente: também não afirma lista vazia", async () => {
    pendentesDaVez = 1;
    const texto = await renderizar();

    expect(texto).toContain("1 favorito ainda está sendo salvo");
    expect(texto).toContain("Estamos salvando seus favoritos…");
    expect(texto).not.toContain("Você ainda não tem favoritos");
    expect(texto).not.toContain("Nenhum produto salvo ainda");
  });

  it("controle: sem pendentes e lista vazia, 'Você ainda não tem favoritos' aparece", async () => {
    pendentesDaVez = 0;
    const texto = await renderizar();

    expect(texto).toContain("Você ainda não tem favoritos");
    expect(texto).toContain("Nenhum produto salvo ainda");
    expect(texto).not.toContain("Estamos salvando seus favoritos");
    expect(texto).not.toContain("Salvando seus favoritos");
  });
});
