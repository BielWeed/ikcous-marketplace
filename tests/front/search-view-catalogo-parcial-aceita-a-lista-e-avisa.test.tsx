// @vitest-environment jsdom
//
// TELA DE BUSCA COM A LISTA PARCIAL (1ª visita de loja grande, 02/12/2026).
//
// O DEFEITO: a Home e a caixinha de busca já usavam a 1ª página (200 produtos)
// enquanto o resto baixa; a tela "Busca" ficava em "Carregando busca…" até o
// catálogo INTEIRO chegar (dezenas de segundos no 3G) e, se uma página falhava,
// não havia aviso de que a lista estava incompleta.
//
// O CONSERTO, medido aqui:
//   - lista parcial ainda baixando: os resultados da 1ª página aparecem (sem
//     "Carregando busca…") e não contam um total que mente;
//   - sem resultado na meia lista: segue "Carregando busca…" (o termo pode estar
//     numa página que não chegou), nunca "Nenhum resultado";
//   - lista parcial + falha: faixa "Estamos mostrando só parte da loja. Toque
//     para tentar de novo." (toque = `fetchProducts`, que retoma de onde parou);
//   - lista parcial ordenada por preço: "Ordenado só entre os produtos já
//     carregados";
//   - catálogo inteiro ainda carregando (sem parcial): "Carregando busca…" como
//     sempre.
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

const TEXTO_DA_FAIXA =
  "Estamos mostrando só parte da loja. Toque para tentar de novo.";
const TEXTO_DA_ORDEM = "Ordenado só entre os produtos já carregados";

function produto(p: Partial<Product> & Pick<Product, "id">): Product {
  return {
    name: p.id,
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
    ...p,
  };
}

const loja = vi.hoisted(() => ({
  config: {
    enableReviews: false,
    shippingFee: 10,
    freeShippingMin: 0,
  } as Record<string, unknown>,
  catalogo: [] as unknown[],
  catalogoErro: false,
  catalogoParcial: false,
  loadingProducts: false,
  fetchProducts: vi.fn(),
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

describe("SearchView — lista parcial: aceita o que já chegou e avisa", () => {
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

  async function abrir(
    props: { initialQuery?: string; sort?: "price_asc" | "price_desc" } = {},
  ) {
    const { SearchView } = await import("@/views/customer/SearchView");
    await act(async () => {
      raiz.render(
        <SearchView
          initialQuery={props.initialQuery ?? ""}
          filtrosIniciais={
            props.sort
              ? ({
                  category: "Todas",
                  minPrice: "",
                  maxPrice: "",
                  sort: props.sort,
                } as never)
              : undefined
          }
          onNavigate={() => {}}
          onBack={() => {}}
        />,
      );
    });
  }

  const ids = () =>
    [...hospedeiro.querySelectorAll('[data-testid="resultado"]')].map(
      (el) => el.textContent,
    );
  const botaoDaFaixa = () =>
    hospedeiro.querySelector(
      '[data-testid="faixa-catalogo-parcial"] button',
    ) as HTMLButtonElement | null;

  it("lista parcial ainda baixando: mostra os resultados da 1ª página, sem 'Carregando busca…' e sem faixa", async () => {
    loja.catalogo = [
      produto({ id: "vestido-azul" }),
      produto({ id: "vestido-rosa" }),
    ];
    loja.catalogoParcial = true;
    loja.loadingProducts = true;
    await abrir({ initialQuery: "vestido" });

    expect(ids()).toEqual(["vestido-azul", "vestido-rosa"]);
    expect(hospedeiro.textContent).not.toContain("Carregando busca…");
    expect(botaoDaFaixa()).toBeNull();
    // Meia lista não tem total fechado: "até agora".
    expect(hospedeiro.textContent).toContain(
      "Encontramos 2 resultados até agora",
    );
  });

  it("lista parcial sem resultado para o termo: segue 'Carregando busca…', nunca 'Nenhum resultado'", async () => {
    loja.catalogo = [produto({ id: "vestido-azul" })];
    loja.catalogoParcial = true;
    loja.loadingProducts = true;
    await abrir({ initialQuery: "sandalia-que-ainda-nao-chegou" });

    expect(hospedeiro.textContent).toContain("Carregando busca…");
    expect(hospedeiro.textContent).not.toContain("Nenhum resultado");
    expect(hospedeiro.textContent).not.toContain("Ué, nenhum resultado?");
  });

  it("lista parcial + falha: faixa com o texto exato, resultados mantidos e toque retoma", async () => {
    loja.catalogo = [produto({ id: "vestido-azul" })];
    loja.catalogoParcial = true;
    loja.catalogoErro = true;
    loja.loadingProducts = false;
    await abrir({ initialQuery: "vestido" });

    expect(botaoDaFaixa()?.textContent).toContain(TEXTO_DA_FAIXA);
    expect(ids()).toEqual(["vestido-azul"]);

    await act(async () => {
      botaoDaFaixa()?.click();
    });
    expect(loja.fetchProducts).toHaveBeenCalledTimes(1);
  });

  it("lista parcial + falha e nada achado: o aviso de falha com 'Tentar de novo', não 'Nenhum resultado'", async () => {
    loja.catalogo = [produto({ id: "vestido-azul" })];
    loja.catalogoParcial = true;
    loja.catalogoErro = true;
    await abrir({ initialQuery: "sandalia" });

    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Tentar de novo",
    );
    expect(hospedeiro.textContent).not.toContain("Ué, nenhum resultado?");
  });

  it("lista parcial ordenada por preço: avisa", async () => {
    loja.catalogo = [produto({ id: "p1" }), produto({ id: "p2" })];
    loja.catalogoParcial = true;
    loja.loadingProducts = true;
    await abrir({ sort: "price_asc" });
    expect(hospedeiro.textContent).toContain(TEXTO_DA_ORDEM);
  });

  it("lista parcial na ordenação padrão: sem a linha da ordem", async () => {
    loja.catalogo = [produto({ id: "p1" }), produto({ id: "p2" })];
    loja.catalogoParcial = true;
    loja.loadingProducts = true;
    await abrir({});
    expect(hospedeiro.textContent).not.toContain(TEXTO_DA_ORDEM);
  });

  it("catálogo inteiro: sem faixa, sem linha de ordem, total sem 'até agora'", async () => {
    loja.catalogo = [produto({ id: "p1" }), produto({ id: "p2" })];
    await abrir({ sort: "price_asc" });

    expect(botaoDaFaixa()).toBeNull();
    expect(hospedeiro.textContent).not.toContain(TEXTO_DA_ORDEM);
    expect(hospedeiro.textContent).toContain("Encontramos 2 resultados");
    expect(hospedeiro.textContent).not.toContain("até agora");
  });

  it("sem parcial, catálogo ainda carregando: 'Carregando busca…' como sempre", async () => {
    loja.catalogo = [produto({ id: "p1" })];
    loja.loadingProducts = true;
    await abrir();

    expect(hospedeiro.textContent).toContain("Carregando busca…");
    expect(ids()).toEqual([]);
  });
});
