// @vitest-environment jsdom
//
// A busca da loja esperava 300 ms DUAS vezes: o campo da SearchView e, de novo,
// o gancho useSearch. A cliente via o resultado 0,6 s depois de parar de digitar,
// e tocar numa sugestão da barra do topo ainda esperava 300 ms à toa. Agora só o
// campo espera (300 ms); o termo que chega ao gancho filtra na hora.
import type { Product } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string, nome: string): Product {
  return {
    id,
    name: nome,
    description: "",
    price: 150,
    images: [`https://loja.example.com/${id}.jpg`],
    category: "Roupas",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

const produtos = [
  produto("p-bolsa", "Bolsa Grande"),
  produto("p-camisa", "Camisa Azul"),
];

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
  useProducts: () => ({ products: produtos }),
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

describe("SearchView — a espera do termo é de 300 ms, uma vez só", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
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

  async function montar(initialQuery: string) {
    const { SearchView } = await import("@/views/customer/SearchView");
    const tela = (termo: string) => (
      <SearchView
        onNavigate={() => {}}
        onBack={() => {}}
        initialQuery={termo}
        onQueryChange={() => {}}
      />
    );
    await act(async () => {
      raiz.render(tela(initialQuery));
    });
    return async (termo: string) => {
      await act(async () => {
        raiz.render(tela(termo));
      });
    };
  }

  async function digitar(texto: string) {
    const input = hospedeiro.querySelector<HTMLInputElement>("#search-input");
    if (!input) throw new Error("SearchInput nao encontrado");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(input, texto);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const passar = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it("digitar 'bol' filtra a lista aos 300 ms (não aos 600 ms) e não antes", async () => {
    await montar("");
    expect(hospedeiro.textContent).toContain("Bolsa Grande");
    expect(hospedeiro.textContent).toContain("Camisa Azul");

    await digitar("bol");

    await passar(299);
    expect(hospedeiro.textContent).toContain("Camisa Azul");

    await passar(1);
    expect(hospedeiro.textContent).toContain("Bolsa Grande");
    expect(hospedeiro.textContent).not.toContain("Camisa Azul");
  });

  it("tocar numa sugestão da barra do topo filtra na hora, sem esperar mais 300 ms", async () => {
    const trocarTermo = await montar("");
    expect(hospedeiro.textContent).toContain("Camisa Azul");

    // A sugestão do topo entrega o termo ao App, que o devolve como initialQuery.
    await trocarTermo("bol");

    expect(hospedeiro.textContent).toContain("Bolsa Grande");
    expect(hospedeiro.textContent).not.toContain("Camisa Azul");
  });
});
