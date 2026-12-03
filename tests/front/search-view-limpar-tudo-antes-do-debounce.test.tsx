import type { Product } from "@/types";
// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produtoVestido: Product = {
  id: "prod-vestido",
  name: "Vestido Floral",
  description: "",
  price: 150,
  images: ["https://loja.example.com/vestido.jpg"],
  category: "Vestidos",
  stock: 5,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date(0).toISOString(),
};

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { shippingFee: 10, freeShippingMin: 0, enableReviews: false },
    catalogoErro: false,
    catalogoParcial: false,
    loadingProducts: false,
    fetchProducts: vi.fn(),
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [produtoVestido] }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], isLoading: false }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({ isFavorite: () => false, toggleFavorite: vi.fn() }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("@/hooks/useVoltarFechaAFolha", () => ({
  useVoltarFechaAFolha: () => {},
}));

describe("SearchView — Limpar Tudo com initialQuery vazio antes de 300ms", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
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
    vi.useRealTimers();
  });

  it("digitar termo antes de 300ms com initialQuery='' e clicar Limpar Tudo zera a caixa e NAO reaplica o termo apos 300ms", async () => {
    const onQueryChange = vi.fn();
    const { SearchView } = await import("@/views/customer/SearchView");

    await act(async () => {
      raiz.render(
        <SearchView
          onNavigate={() => {}}
          onBack={() => {}}
          initialQuery=""
          onQueryChange={onQueryChange}
          filtrosIniciais={{
            category: "Todas",
            minPrice: 9999,
            maxPrice: "",
            sort: "newest",
          }}
        />,
      );
    });

    // Filtro sem resultado com initialQuery="" mostra estado vazio com "Limpar Tudo"
    expect(hospedeiro.textContent).toContain("Ué, nenhum resultado?");

    const input = hospedeiro.querySelector<HTMLInputElement>("#search-input");
    if (!input) throw new Error("SearchInput nao encontrado");

    // Digita termo sem esperar 300ms (query no pai/useSearch ainda e "")
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(input, "brinco");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("brinco");

    // Avanca 100ms (< 300ms) e clica em Limpar Tudo
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const botaoLimpar = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent === "Limpar Tudo",
    );
    if (!botaoLimpar) throw new Error('Botao "Limpar Tudo" nao encontrado');

    await act(async () => {
      botaoLimpar.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Imediatamente o campo deve voltar a ficar vazio (resetSignal)
    expect(input.value).toBe("");
    expect(onQueryChange).toHaveBeenCalledWith("");

    // Avanca alem dos 300ms: o termo "brinco" NAO pode voltar nem ser emitido
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(input.value).toBe("");
    expect(onQueryChange).not.toHaveBeenCalledWith("brinco");
    expect(hospedeiro.textContent).toContain("Vestido Floral");
  });
});
