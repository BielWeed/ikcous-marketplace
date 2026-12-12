// @vitest-environment jsdom
//
// Dois consertos na barra de busca do topo (SearchBar):
//  1. Enter e clique em sugestão de texto passam `true` no segundo argumento
//     de `onChange` (como "Ver todos os resultados"), para limpar a categoria
//     marcada em vez de contradizer "Produtos (N)"; debounce e limpar continuam
//     sem `true`.
//  2. Com 0 resultados e catálogo completo (sem erro nem carregamento), o botão
//     "Ver todos os resultados" não aparece; com catálogo incompleto, erro ou
//     carregando, o botão permanece.
import {
  type ReactElement,
  type ReactNode,
  act,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useState,
} from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Product } from "@/types";

function produto(id: string, nome: string, categoria: string): Product {
  return {
    id,
    name: nome,
    description: "",
    price: 100,
    images: [],
    category: categoria,
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

const estado = vi.hoisted(() => ({
  catalogo: [] as Product[],
  loading: false,
  erro: false,
  parcial: false,
  fetchProducts: () => Promise.resolve(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: estado.catalogo,
    getFreeShippingEligibleProducts: () => [],
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { shippingFee: 10, freeShippingMin: 0, enableReviews: false },
    loadingProducts: estado.loading,
    catalogoErro: estado.erro,
    catalogoParcial: estado.parcial,
    fetchProducts: estado.fetchProducts,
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
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

const SheetOpenContext = createContext<{
  open: boolean;
  onOpenChange?: (open: boolean) => void;
}>({ open: false });
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({
    open,
    onOpenChange,
    children,
  }: {
    open: boolean;
    onOpenChange?: (open: boolean) => void;
    children: ReactNode;
  }) => (
    <SheetOpenContext.Provider value={{ open, onOpenChange }}>
      {children}
    </SheetOpenContext.Provider>
  ),
  SheetTrigger: ({ children }: { asChild?: boolean; children: ReactNode }) => {
    const { onOpenChange } = useContext(SheetOpenContext);
    if (!isValidElement(children)) return children;
    return cloneElement(children as ReactElement<{ onClick?: () => void }>, {
      onClick: () => onOpenChange?.(true),
    });
  },
  SheetContent: ({ children }: { children: ReactNode }) => {
    const { open } = useContext(SheetOpenContext);
    return open ? <div>{children}</div> : null;
  },
  SheetHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import { SearchBar } from "@/components/ui/custom/SearchBar";
import { SearchView } from "@/views/customer/SearchView";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("SearchBar — Enter, sugestão de texto e botão Ver todos sem achados", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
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
    estado.catalogo = [];
    estado.loading = false;
    estado.erro = false;
    estado.parcial = false;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const botoes = () => Array.from(hospedeiro.querySelectorAll("button"));
  const botaoVerTodos = () =>
    botoes().find((b) => b.textContent?.includes("Ver todos os resultados"));

  async function digitarNaBarra(
    texto: string,
    onChange: (valor: string, todasAsCategorias?: boolean) => void = () => {},
  ) {
    await act(async () => {
      raiz.render(<SearchBar value="" onChange={onChange} />);
    });
    const campo = hospedeiro.querySelector<HTMLInputElement>("#global-search")!;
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
    return campo;
  }

  it("Enter na barra chama onChange com true no segundo argumento", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    const onChange = vi.fn();
    const campo = await digitarNaBarra("preta", onChange);

    await act(async () => {
      campo.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    expect(onChange).toHaveBeenCalledWith("preta", true);
  });

  it("Enter com o campo vazio ou so com espacos nao manda true (a categoria marcada fica)", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    const onChange = vi.fn();
    const campo = await digitarNaBarra("   ", onChange);

    await act(async () => {
      campo.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    expect(onChange).not.toHaveBeenCalledWith("   ", true);
  });

  it("clique em sugestão de texto chama onChange com true no segundo argumento", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    const onChange = vi.fn();
    await digitarNaBarra("pret", onChange);

    const sugestao = botoes().find((b) => b.textContent?.trim() === "Preta");
    expect(sugestao).toBeDefined();
    await act(async () => {
      sugestao?.click();
    });

    expect(onChange).toHaveBeenCalledWith("Preta", true);
  });

  it("controle: digitação com debounce e limpar busca não passam true", async () => {
    vi.useFakeTimers();
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    const onChange = vi.fn();
    await digitarNaBarra("preta", onChange);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(160);
    });
    expect(onChange.mock.calls).toEqual([["preta"]]);

    const limpar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Limpar busca"]',
    );
    expect(limpar).not.toBeNull();
    await act(async () => {
      limpar?.click();
    });
    expect(onChange.mock.calls).toEqual([["preta"], [""]]);
  });

  function PaiBusca({ inicial }: { readonly inicial: string }) {
    const [termo, setTermo] = useState(inicial);
    const [pedidoTodasCategorias, setPedidoTodasCategorias] = useState(0);
    return (
      <>
        <SearchBar
          value={termo}
          onChange={(valor, todasAsCategorias) => {
            setTermo(valor);
            if (todasAsCategorias) setPedidoTodasCategorias((n) => n + 1);
          }}
        />
        <SearchView
          onNavigate={() => {}}
          onBack={() => {}}
          initialQuery={termo}
          onQueryChange={setTermo}
          pedidoTodasCategorias={pedidoTodasCategorias}
        />
      </>
    );
  }

  async function clicar(el: HTMLElement) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  async function montarComCategoriaFiltrada() {
    estado.catalogo = [
      produto("p1", "Bolsa Preta", "Bolsas"),
      produto("p2", "Sandália Preta", "Calçados"),
    ];
    await act(async () => {
      raiz.render(<PaiBusca inicial="Preta" />);
    });
    const botaoFiltros = botoes().find((b) =>
      b.textContent?.startsWith("Filtros"),
    );
    if (!botaoFiltros) throw new Error("botão Filtros não encontrado");
    await clicar(botaoFiltros);
    const bolsas = botoes().find((b) => b.textContent === "Bolsas");
    if (!bolsas) throw new Error("categoria Bolsas não encontrada");
    await clicar(bolsas);

    expect(hospedeiro.textContent).toContain("Bolsa Preta");
    expect(hospedeiro.textContent).not.toContain("Sandália Preta");
  }

  it("Enter no topo com categoria marcada limpa a categoria e mostra todos os achados", async () => {
    await montarComCategoriaFiltrada();
    const topo = hospedeiro.querySelector<HTMLInputElement>("#global-search")!;
    await act(async () => {
      topo.focus();
    });
    expect(hospedeiro.textContent).toContain("Produtos (2)");

    await act(async () => {
      topo.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    expect(hospedeiro.textContent).not.toContain("Filtros (1)");
    expect(hospedeiro.textContent).toContain("Bolsa Preta");
    expect(hospedeiro.textContent).toContain("Sandália Preta");
  });

  it("clique em sugestão de texto no topo limpa a categoria marcada", async () => {
    await montarComCategoriaFiltrada();
    const topo = hospedeiro.querySelector<HTMLInputElement>("#global-search")!;
    await act(async () => {
      topo.focus();
    });
    expect(hospedeiro.textContent).toContain("Produtos (2)");

    const sugestao = botoes().find((b) => b.textContent?.trim() === "Preta");
    expect(sugestao).toBeDefined();
    await clicar(sugestao!);

    expect(hospedeiro.textContent).not.toContain("Filtros (1)");
    expect(hospedeiro.textContent).toContain("Bolsa Preta");
    expect(hospedeiro.textContent).toContain("Sandália Preta");
  });

  it("sem achados e catálogo completo, não renderiza Ver todos os resultados", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    await digitarNaBarra("vestido");

    expect(hospedeiro.textContent).toContain(
      'Nenhum produto encontrado para "vestido"',
    );
    expect(botaoVerTodos()).toBeUndefined();
  });

  it("com achados no catálogo completo, renderiza Ver todos os resultados", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    await digitarNaBarra("bolsa");

    expect(botaoVerTodos()).toBeDefined();
  });

  it("sem achados com catálogo incompleto (parcial), mantém Ver todos os resultados", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    estado.parcial = true;
    await digitarNaBarra("vestido");

    expect(botaoVerTodos()).toBeDefined();
  });

  it("sem achados com catálogo carregando, mantém Ver todos os resultados", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    estado.loading = true;
    await digitarNaBarra("vestido");

    expect(botaoVerTodos()).toBeDefined();
  });

  it("sem achados com erro no catálogo, mantém Ver todos os resultados", async () => {
    estado.catalogo = [produto("p1", "Bolsa Preta", "Bolsas")];
    estado.erro = true;
    await digitarNaBarra("vestido");

    expect(botaoVerTodos()).toBeDefined();
  });
});
