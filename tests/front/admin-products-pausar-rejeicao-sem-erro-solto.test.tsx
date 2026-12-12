// @vitest-environment jsdom
//
// Lote 342 (B): `handleToggleStatus` envolve `toggleProductStatus` em
// try/catch porque o hook (`useProducts.ts`) reverte o estado otimista, mostra
// o toast de erro (`avisarFalhaDoProduto`) e relança o erro. Sem o catch, o
// clique gerava rejeição não tratada; com o catch, o erro já avisado é
// engolido sem duplicar o toast nem rebuscar o resumo/lista.
import { avancarGeracaoDosCachesDeAdmin } from "@/utils/admin-cache-generation";
import { VISAO_ESTOQUE_BAIXO } from "@/utils/produtos-sem-custo";
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toggleProductStatus = vi.fn();
const loadProducts = vi.fn();
const fetchExecutiveSummary = vi.fn();
const onNavigate = vi.fn();

const produtoTeste = {
  id: "prod-1",
  name: "Produto Teste",
  category: "Geral",
  images: [],
  isActive: true,
  stock: 2,
  price: 100,
  costPrice: 50,
  variants: [],
};

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [produtoTeste],
    loading: false,
    deleteProduct: vi.fn(),
    toggleProductStatus,
    addProduct: vi.fn(),
    fetchProduct: vi.fn(),
    loadProducts,
    loadProductsSemCusto: vi.fn().mockResolvedValue({ products: [], total: 0 }),
    copiarImagemParaDuplicacao: async (url: string) => url,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: { inventory: { totalCost: 500, totalValue: 900 } },
    fetchExecutiveSummary,
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], addCategory: vi.fn() }),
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

type EmissorDeProcesso = {
  on?: (evento: string, ouvinte: (motivo: unknown) => void) => void;
  off?: (evento: string, ouvinte: (motivo: unknown) => void) => void;
};

const esperar = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

describe("AdminProductsView — toggleProductStatus rejeitando não vaza rejeição nem duplica toast", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    avancarGeracaoDosCachesDeAdmin();
    loadProducts.mockResolvedValue({ products: [produtoTeste], total: 1 });
    fetchExecutiveSummary.mockResolvedValue(null);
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
    await esperar(360);
    fetchExecutiveSummary.mockClear();
  }

  async function observarRejeicoes(acao: () => Promise<void>) {
    const rejeicoes: unknown[] = [];
    const aoRejeitarNaJanela = (evento: PromiseRejectionEvent) => {
      rejeicoes.push(evento.reason);
    };
    const aoRejeitarNoProcesso = (motivo: unknown) => {
      rejeicoes.push(motivo);
    };
    const processo = Reflect.get(globalThis, "process") as
      | EmissorDeProcesso
      | undefined;
    window.addEventListener("unhandledrejection", aoRejeitarNaJanela);
    processo?.on?.("unhandledRejection", aoRejeitarNoProcesso);
    try {
      await acao();
      // Um ciclo completo de macrotarefa para o motor disparar eventual
      // unhandledrejection antes das asserções.
      await esperar(20);
      return rejeicoes;
    } finally {
      window.removeEventListener("unhandledrejection", aoRejeitarNaJanela);
      processo?.off?.("unhandledRejection", aoRejeitarNoProcesso);
    }
  }

  it("rejeição do hook é absorvida sem unhandledrejection, sem duplicar o toast e sem rebuscar KPI", async () => {
    toggleProductStatus.mockImplementationOnce(async () => {
      // Espelha o hook real: avisa no toast e relança o erro.
      toast.error("Não foi possível atualizar o produto.");
      throw new Error("Falha ao atualizar status");
    });

    await montar();
    const botaoPausar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Pausar Produto Teste"]',
    )!;
    expect(botaoPausar).not.toBeNull();

    const rejeicoes = await observarRejeicoes(async () => {
      await act(async () => {
        botaoPausar.click();
      });
    });

    expect(toggleProductStatus).toHaveBeenCalledExactlyOnceWith("prod-1", true);
    expect(rejeicoes).toEqual([]);
    // Apenas o toast disparado pelo hook; a view não adiciona um segundo.
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      "Não foi possível atualizar o produto.",
    );
    expect(fetchExecutiveSummary).not.toHaveBeenCalled();
  });

  it("na visão 'estoque baixo', rejeição também não dispara toast extra nem recarrega a lista", async () => {
    toggleProductStatus.mockRejectedValueOnce(new Error("Rede caiu"));

    await montar(VISAO_ESTOQUE_BAIXO);
    loadProducts.mockClear();

    const botaoPausar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Pausar Produto Teste"]',
    )!;
    expect(botaoPausar).not.toBeNull();

    const rejeicoes = await observarRejeicoes(async () => {
      await act(async () => {
        botaoPausar.click();
      });
    });

    expect(toggleProductStatus).toHaveBeenCalledExactlyOnceWith("prod-1", true);
    expect(rejeicoes).toEqual([]);
    expect(toast.error).not.toHaveBeenCalled();
    expect(loadProducts).not.toHaveBeenCalled();
    expect(fetchExecutiveSummary).not.toHaveBeenCalled();
  });
});
