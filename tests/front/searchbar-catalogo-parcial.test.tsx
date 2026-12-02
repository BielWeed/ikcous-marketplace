// @vitest-environment jsdom
//
// CAIXINHA DE BUSCA DO TOPO COM O CATÁLOGO PARCIAL (1ª visita de loja grande,
// 01/12/2026). A vitrine já mostra a 1ª página enquanto o resto baixa
// (`catalogoParcial` no StoreContext). A caixinha só olhava `products.length
// === 0` para decidir entre "Carregando busca…" e "Nenhum produto encontrado":
// com a 1ª página na tela, um termo que só existe na 2ª página virava
// "Nenhum produto encontrado" -- mentira, ele só não tinha chegado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

function produto(nome: string, id: string): Product {
  return {
    id,
    name: nome,
    description: "",
    price: 100,
    images: ["https://loja.example.com/foto.jpg"],
    category: "Geral",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

const estado = vi.hoisted(() => ({
  catalogo: [] as unknown[],
  loading: false,
  erro: false,
  parcial: false,
  fetchProducts: undefined as unknown as ReturnType<typeof vi.fn>,
}));
estado.fetchProducts = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: estado.catalogo }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    loadingProducts: estado.loading,
    catalogoErro: estado.erro,
    catalogoParcial: estado.parcial,
    fetchProducts: estado.fetchProducts,
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useCart", () => ({ useCart: () => ({ cart: [] }) }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("SearchBar — catálogo parcial (1ª página na tela, resto baixando)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.catalogo = [produto("Bolsa Preta", "p1")];
    estado.loading = false;
    estado.erro = false;
    estado.parcial = false;
    estado.fetchProducts.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
  });

  async function digitar(texto: string) {
    const { SearchBar } = await import("@/components/ui/custom/SearchBar");
    await act(async () => {
      raiz.render(<SearchBar value="" onChange={() => {}} />);
    });
    const campo = hospedeiro.querySelector("input") as HTMLInputElement;
    const anuncio = hospedeiro.querySelector('[role="status"].sr-only');
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      campo.focus();
      setter?.call(campo, texto);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    return { anuncio };
  }

  it("termo que só está numa página ainda não baixada: 'Carregando busca…', nunca 'Nenhum produto'", async () => {
    estado.parcial = true;
    estado.loading = true;
    const { anuncio } = await digitar("vestido");

    expect(hospedeiro.textContent).toContain("Carregando busca");
    expect(hospedeiro.textContent).not.toContain("Nenhum produto encontrado");
    expect(anuncio?.textContent).toBe("");
  });

  it("termo que já está na 1ª página aparece enquanto o resto baixa", async () => {
    estado.parcial = true;
    estado.loading = true;
    await digitar("bolsa");

    const miniatura = hospedeiro.querySelector("button img");
    expect(miniatura?.closest("button")?.textContent).toContain("Bolsa Preta");
    expect(hospedeiro.textContent).not.toContain("Carregando busca");
    // Meia lista não tem total: "Produtos (1)" mentiria.
    expect(hospedeiro.textContent).not.toMatch(/Produtos \(\d+\)/);
  });

  it("o resto falhou: avisa e oferece 'Tentar de novo' em vez de 'Nenhum produto'", async () => {
    estado.parcial = true;
    estado.erro = true;
    estado.fetchProducts.mockResolvedValue(undefined);
    const { anuncio } = await digitar("vestido");

    expect(hospedeiro.textContent).toContain(
      "Não conseguimos carregar a busca agora",
    );
    expect(hospedeiro.textContent).not.toContain("Nenhum produto encontrado");
    expect(anuncio?.textContent).toBe("");
    const tentar = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent === "Tentar de novo",
    );
    await act(async () => {
      tentar?.click();
    });
    expect(estado.fetchProducts).toHaveBeenCalledTimes(1);
  });

  it("catálogo inteiro sem o termo continua dizendo 'Nenhum produto encontrado'", async () => {
    const { anuncio } = await digitar("vestido");

    expect(hospedeiro.textContent).toContain(
      'Nenhum produto encontrado para "vestido"',
    );
    expect(anuncio?.textContent).toBe("Nenhum produto encontrado");
    expect(hospedeiro.textContent).toContain("Produtos (0)");
  });
});
