// @vitest-environment jsdom
//
// LOTE-797: a lista da vitrine soma cards de 12 em 12 e nunca tira. Numa loja
// com 600 produtos, voltar do produto para a Home recalculava o estilo dos 600
// cards (a Home fica montada escondida) e voltar para a busca remontava os 600
// de uma vez. Medido no navegador de verdade (390x844, CPU 4x mais lenta): 7,9 s
// para o card reaparecer na Home e 5,8 s na busca.
//
// O conserto barato, sem virtualizar e sem mudar o visual: o invólucro de cada
// card leva `vitrine-cartao` (index.css: `content-visibility: auto` fora dos
// aparelhos com mouse), e o navegador deixa de calcular os cards longe da tela.
//
// A armadilha que este teste prende é a da busca: ela REMONTA com a lista
// guardada e o App devolve a rolagem em pixels. Se os cards acima da posição
// pulassem o desenho desde o primeiro quadro, o navegador usaria a altura
// ESTIMADA deles e a rolagem cairia em outro produto. Por isso, ao remontar com
// a lista guardada, a grade nasce com `vitrine-grade-medindo` (todos desenhados
// de verdade, o navegador anota a altura real de cada um) e só depois de dois
// quadros passa a pular os de fora da tela.
import { readFileSync } from "node:fs";
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProductList } from "@/components/ui/custom/ProductList";
import type { QuantidadeDaBusca } from "@/hooks/useSearch";
import type { Product } from "@/types";
import { SearchView } from "@/views/customer/SearchView";

// @ts-expect-error flag de teste interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(i: number): Product {
  return {
    id: `p${String(i).padStart(2, "0")}`,
    name: `Camisa ${i}`,
    description: "",
    price: 10 + i,
    images: [],
    category: "Geral",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

const catalogo: Product[] = Array.from({ length: 40 }, (_, i) => produto(i));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: catalogo }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false, shippingFee: 10, freeShippingMin: 0 },
    loadingProducts: false,
    catalogoErro: false,
    fetchProducts: vi.fn(),
  }),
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
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/components/ui/custom/ProductCard", () => ({
  ProductCard: ({ product }: { product: { id: string } }) => (
    <span data-testid="resultado">{product.id}</span>
  ),
}));
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetContent: () => null,
  SheetHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

// Quadros controlados pelo teste: `quadro()` roda o que foi pedido até aqui.
let pedidosDeQuadro: Array<FrameRequestCallback | null> = [];
function quadro() {
  const agora = pedidosDeQuadro;
  pedidosDeQuadro = [];
  for (const cb of agora) cb?.(0);
}

describe("vitrine: lista longa de produtos não pesa no celular", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    pedidosDeQuadro = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      pedidosDeQuadro.push(cb);
      return pedidosDeQuadro.length;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      pedidosDeQuadro[id - 1] = null;
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const involucros = () =>
    Array.from(host.querySelectorAll('[data-testid="resultado"]'), (card) => {
      const pai = card.parentElement;
      if (!pai) throw new Error("card sem invólucro");
      return pai;
    });
  const grade = () => {
    const primeiro = involucros()[0];
    if (!primeiro?.parentElement) throw new Error("grade ausente");
    return primeiro.parentElement;
  };

  it("Home e categoria: cada card da lista mora num invólucro leve", async () => {
    await act(async () => {
      raiz.render(
        <ProductList
          products={catalogo}
          isLoading={false}
          favorites={[]}
          onToggleFavorite={() => {}}
          onProductClick={() => {}}
        />,
      );
    });

    expect(involucros()).toHaveLength(12);
    for (const el of involucros()) {
      expect(el.classList.contains("vitrine-cartao")).toBe(true);
    }
  });

  async function montarBusca(lembrada?: QuantidadeDaBusca) {
    await act(async () => {
      raiz.render(
        <SearchView
          onNavigate={() => {}}
          onBack={() => {}}
          initialQuery="camisa"
          onQueryChange={() => {}}
          quantidadeInicial={lembrada}
          aoMudarQuantidade={() => {}}
        />,
      );
    });
  }

  it("busca aberta do zero: cards leves desde o primeiro quadro", async () => {
    await montarBusca();

    expect(involucros()).toHaveLength(12);
    for (const el of involucros()) {
      expect(el.classList.contains("vitrine-cartao")).toBe(true);
    }
    expect(grade().classList.contains("vitrine-grade-medindo")).toBe(false);
  });

  it("voltar para a busca com 36 guardados: desenha todos de verdade e só depois de dois quadros fica leve", async () => {
    await montarBusca({ termo: "camisa", quantidade: 36 });

    expect(involucros()).toHaveLength(36);
    for (const el of involucros()) {
      expect(el.classList.contains("vitrine-cartao")).toBe(true);
    }
    // Primeiro quadro: o navegador ainda precisa medir a altura real.
    expect(grade().classList.contains("vitrine-grade-medindo")).toBe(true);

    await act(async () => quadro());
    expect(grade().classList.contains("vitrine-grade-medindo")).toBe(true);

    await act(async () => quadro());
    expect(grade().classList.contains("vitrine-grade-medindo")).toBe(false);
  });

  it("LIMITE: termo guardado é de outra busca (abre com 12): nada a medir", async () => {
    await montarBusca({ termo: "azul", quantidade: 36 });

    expect(involucros()).toHaveLength(12);
    expect(grade().classList.contains("vitrine-grade-medindo")).toBe(false);
  });
});

describe("index.css: a regra do card leve", () => {
  const css = readFileSync("src/index.css", "utf8");
  // O bloco da regra, do `@media` que a guarda até o fechamento dele.
  const inicio = css.indexOf(
    "@media not all and (hover: hover) and (pointer: fine)",
  );
  const bloco =
    inicio >= 0 ? css.slice(inicio, css.indexOf("\n}\n", inicio)) : "";

  it("só vale onde o card NÃO sobe nem ganha sombra no hover (o recorte cortaria)", () => {
    // O complemento exato do `hoverOnlyWhenSupported` do tailwind.config.js:
    // onde há hover, o card sobe 8px e a contenção de pintura cortaria o topo.
    expect(bloco).not.toBe("");
    expect(bloco).toMatch(
      /\.vitrine-cartao\s*\{[^}]*content-visibility:\s*auto/,
    );
  });

  it("estima a altura e guarda a real (`auto`) por faixa de largura", () => {
    const estimativas =
      bloco.match(/contain-intrinsic-size:\s*auto\s+[^;]+;/g) ?? [];
    // Celular, celular deitado/tablet pequeno, tablet e telas largas.
    expect(estimativas.length).toBeGreaterThanOrEqual(4);
  });

  it("a grade que está medindo desenha todos os cards", () => {
    expect(bloco).toMatch(
      /\.vitrine-grade-medindo\s*>\s*\.vitrine-cartao\s*\{[^}]*content-visibility:\s*visible/,
    );
  });
});
