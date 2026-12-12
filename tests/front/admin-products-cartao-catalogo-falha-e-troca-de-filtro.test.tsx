// @vitest-environment jsdom
//
// Lote 342 (A): cartão "Produtos no Catálogo" não mente "0 itens" quando a
// leitura falha (ou antes de carregar sem cache) e não mistura o número do
// filtro anterior com o rótulo do filtro novo enquanto a resposta está
// pendente ou falha.
import type { Product } from "@/types";
import { avancarGeracaoDosCachesDeAdmin } from "@/utils/admin-cache-generation";
import { VISAO_ESTOQUE_BAIXO } from "@/utils/produtos-sem-custo";
import { act, useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resultado = { products: Product[]; total: number } | null;
type Filtros = {
  search?: string;
  category?: string;
  stock?: string;
  status?: string;
  silent?: boolean;
};

function pendente() {
  let resolver!: (resultado: Resultado) => void;
  const promessa = new Promise<Resultado>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const h = vi.hoisted(() => ({
  consultar:
    vi.fn<
      (pagina: number, tamanho: number, filtros?: Filtros) => Promise<Resultado>
    >(),
  categorias: [
    { id: "cat-1", name: "Roupas" },
    { id: "cat-2", name: "Calçados" },
  ],
}));
const onNavigate = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => {
    const [products, setProducts] = useState<Product[]>([]);
    const [loading, setLoading] = useState(false);
    const geracao = useRef(0);
    const loadProducts = useCallback(
      async (pagina: number, tamanho: number, filtros?: Filtros) => {
        const atual = ++geracao.current;
        setLoading(true);
        try {
          const resultado = await h.consultar(pagina, tamanho, filtros);
          if (atual !== geracao.current) return null;
          if (resultado) setProducts(resultado.products);
          return resultado;
        } finally {
          if (atual === geracao.current) setLoading(false);
        }
      },
      [],
    );
    return {
      products,
      loading,
      loadProducts,
      loadProductsSemCusto: vi
        .fn()
        .mockResolvedValue({ products: [], total: 0 }),
      deleteProduct: vi.fn(),
      toggleProductStatus: vi.fn(),
      addProduct: vi.fn(),
      fetchProduct: vi.fn(),
      copiarImagemParaDuplicacao: async (url: string) => url,
    };
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: { inventory: { totalCost: 500, totalValue: 900 } },
    fetchExecutiveSummary: vi.fn().mockResolvedValue(null),
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: h.categorias, addCategory: vi.fn() }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/hooks/usePecasSemTamanho", () => ({
  useContagemDePecasSemTamanho: () => new Map(),
}));

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuItem: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string, name: string, category = "Roupas"): Product {
  return {
    id,
    name,
    description: "",
    category,
    images: [],
    isActive: true,
    stock: 10,
    price: 100,
    sold: 0,
    isBestseller: false,
    freeShipping: false,
    createdAt: "2026-12-01T00:00:00.000Z",
  };
}

describe("AdminProductsView — cartão 'Produtos no Catálogo' em falha e troca de filtro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    avancarGeracaoDosCachesDeAdmin();
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    avancarGeracaoDosCachesDeAdmin();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montar(visaoInicial?: string | null) {
    const { AdminProductsView } = await import(
      "@/views/admin/AdminProductsView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductsView
          onNavigate={onNavigate}
          active={true}
          visaoInicial={visaoInicial}
        />,
      );
    });
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  const cartaoCatalogo = () =>
    hospedeiro.querySelector(
      '.metricas-painel-secundarias [aria-label="Produtos no Catálogo"]',
    );

  const valorCatalogo = () =>
    cartaoCatalogo()?.querySelector(".metricas-painel-numero")?.textContent ??
    "";

  const textoCatalogo = () => cartaoCatalogo()?.textContent ?? "";

  it("primeira visita sem cache e leitura que falha mostram '—' e nunca '0 itens'", async () => {
    h.consultar.mockResolvedValueOnce(null);

    await montar();
    // Antes dos 320 ms (ainda sem carregar nenhuma vez): já mostra "—".
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("0 itens");

    await avancar(320);
    expect(hospedeiro.textContent).toContain("Erro ao Carregar Produtos");
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("0 itens");
  });

  it("troca de categoria com resposta pendente (e falha) não mostra o número anterior com o rótulo novo", async () => {
    const esperaRoupas = pendente();
    h.consultar
      .mockResolvedValueOnce({
        products: [produto("p1", "Produto 1")],
        total: 15,
      })
      .mockReturnValueOnce(esperaRoupas.promessa)
      .mockResolvedValueOnce(null);

    await montar();
    await avancar(320);
    expect(valorCatalogo()).toBe("15 itens");
    expect(textoCatalogo()).toContain("Catálogo Geral");

    const chip = (nome: string) =>
      [
        ...hospedeiro.querySelectorAll<HTMLButtonElement>(
          '[role="group"][aria-label="Categorias dos produtos"] button',
        ),
      ].find((b) => b.textContent?.trim() === nome)!;

    // Troca para "Roupas": durante o debounce e com a consulta em voo não pode
    // manter "15 itens" ao lado de "Só desta categoria".
    await act(async () => {
      chip("Roupas").click();
    });
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("15 itens");

    await avancar(320);
    expect(h.consultar).toHaveBeenLastCalledWith(
      0,
      12,
      expect.objectContaining({ category: "Roupas" }),
    );
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("15 itens");

    // Chegou a resposta da categoria: agora o número e o rótulo batem.
    await act(async () => {
      esperaRoupas.resolver({
        products: [produto("p2", "Blusa", "Roupas")],
        total: 3,
      });
    });
    expect(valorCatalogo()).toBe("3 itens");
    expect(textoCatalogo()).toContain("Só desta categoria");

    // Se a categoria seguinte falhar, também não reaproveita "3 itens".
    await act(async () => {
      chip("Calçados").click();
    });
    await avancar(320);
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("3 itens");
  });

  it("troca para busca e visão 'estoque baixo' pendentes mostram '—' até a resposta chegar", async () => {
    const esperaBusca = pendente();
    const esperaEstoque = pendente();
    h.consultar
      .mockResolvedValueOnce({
        products: [produto("p1", "Produto 1")],
        total: 15,
      })
      .mockReturnValueOnce(esperaBusca.promessa)
      .mockReturnValueOnce(esperaEstoque.promessa);

    await montar();
    await avancar(320);
    expect(valorCatalogo()).toBe("15 itens");

    const campo = hospedeiro.querySelector<HTMLInputElement>("#search-assets")!;
    await act(async () => {
      const gravar = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      gravar.call(campo, "camisa");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await avancar(300); // debounce da digitação
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("15 itens");

    await avancar(320); // dispara loadProducts com busca
    expect(valorCatalogo()).toBe("—");
    await act(async () => {
      esperaBusca.resolver({
        products: [produto("p2", "Camisa")],
        total: 2,
      });
    });
    expect(valorCatalogo()).toBe("2 itens");
    expect(textoCatalogo()).toContain("Resultados da busca");

    // Abre visão "estoque baixo" com consulta ainda pendente.
    await montar(VISAO_ESTOQUE_BAIXO);
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("2 itens");

    await avancar(320);
    expect(valorCatalogo()).toBe("—");
    await act(async () => {
      esperaEstoque.resolver({
        products: [produto("p3", "Estoque baixo")],
        total: 4,
      });
    });
    expect(valorCatalogo()).toBe("4 itens");
    expect(textoCatalogo()).toContain("Só estoque baixo");
  });

  it("com dados carregados e sem falha (inclusive catálogo vazio real) mostra o número como hoje", async () => {
    h.consultar.mockResolvedValueOnce({
      products: [produto("p1", "Único")],
      total: 1,
    });

    await montar();
    await avancar(320);
    expect(valorCatalogo()).toBe("1 item");
    expect(textoCatalogo()).toContain("Catálogo Geral");

    // Catálogo realmente vazio (resposta com sucesso e total 0) mostra "0 itens".
    act(() => {
      raiz.unmount();
    });
    avancarGeracaoDosCachesDeAdmin();
    h.consultar.mockResolvedValueOnce({ products: [], total: 0 });
    raiz = createRoot(hospedeiro);

    await montar();
    await avancar(320);
    expect(valorCatalogo()).toBe("0 itens");
    expect(textoCatalogo()).toContain("Catálogo Geral");
  });

  it("falha ao ir para a página seguinte (mesmo filtro) também troca o número por —", async () => {
    h.consultar
      .mockResolvedValueOnce({
        products: [produto("p1", "Produto 1")],
        total: 15,
      })
      .mockResolvedValueOnce(null);

    await montar();
    await avancar(320);
    expect(valorCatalogo()).toBe("15 itens");

    const proximo = [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.trim() === "Próximo")!;
    await act(async () => {
      proximo.click();
    });
    await avancar(320);

    expect(h.consultar).toHaveBeenLastCalledWith(1, 12, expect.anything());
    expect(hospedeiro.textContent).toContain("Erro ao Carregar Produtos");
    expect(valorCatalogo()).toBe("—");
    expect(textoCatalogo()).not.toContain("15 itens");
  });
});
