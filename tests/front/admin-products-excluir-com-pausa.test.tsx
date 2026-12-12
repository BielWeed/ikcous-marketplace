// @vitest-environment jsdom
//
// Lote 346 (parte 3) — diálogo de exclusão de produto em AdminProductsView:
// texto novo (com códigos presos + dica de Pausar + aviso de banners depois),
// botão "Pausar em vez de excluir" só para produto ativo chamando a mesma ação
// de pausa e fechando a pergunta, e "Excluir Produto" funcionando igual.
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  loadProducts: vi.fn(),
  deleteProduct: vi.fn(),
  toggleProductStatus: vi.fn(),
}));

interface ProdutoStub {
  id: string;
  name: string;
  category: string;
  images: string[];
  isActive: boolean;
  stock: number;
  price: number;
  costPrice: number;
}

const criarProduto = (
  id: string,
  name: string,
  isActive: boolean,
): ProdutoStub => ({
  id,
  name,
  category: "Geral",
  images: [],
  isActive,
  stock: 10,
  price: 100,
  costPrice: 50,
});

let mockProdutos: ProdutoStub[] = [];

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: mockProdutos,
    loading: false,
    deleteProduct: h.deleteProduct,
    toggleProductStatus: h.toggleProductStatus,
    addProduct: vi.fn(),
    loadProducts: h.loadProducts,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], addCategory: vi.fn() }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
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
    disabled,
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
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

describe("AdminProductsView — confirmação de exclusão com opção de pausar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    mockProdutos = [criarProduto("prod-1", "Vestido Floral", true)];
    h.loadProducts.mockImplementation(async () => ({
      products: mockProdutos,
      total: mockProdutos.length,
    }));
    h.deleteProduct.mockResolvedValue(true);
    h.toggleProductStatus.mockResolvedValue(true);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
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
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarEAbrirExclusao() {
    const { AdminProductsView } = await import(
      "@/views/admin/AdminProductsView"
    );
    await act(async () => {
      raiz.render(<AdminProductsView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(320);
    });
    const gatilho = [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.includes("Excluir Produto"));
    expect(gatilho).toBeDefined();
    await act(async () => {
      gatilho!.click();
    });
  }

  const dialogo = () =>
    document.querySelector<HTMLElement>('[role="alertdialog"]');

  const botaoNoDialogo = (texto: string) =>
    [...(dialogo()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
      (b) => b.textContent?.replace(/\s+/g, " ").trim() === texto,
    );

  it("produto ativo: exibe texto novo + aviso de banners, empilha os 3 botões e 'Pausar em vez de excluir' pausa e fecha", async () => {
    await montarEAbrirExclusao();

    const caixa = dialogo();
    expect(caixa).not.toBeNull();
    const texto = caixa!.textContent?.replace(/\s+/g, " ") ?? "";
    expect(texto).toContain(
      "“Vestido Floral” sai do catálogo e não dá para desfazer. Os códigos deste produto (código interno e código de barras das variações) ficam presos a ele e não poderão ser usados em outro cadastro. Se você só quer tirar da vitrine por um tempo, use Pausar: dá para voltar quando quiser.",
    );
    expect(texto).toContain(
      "Banners que apontam para este produto ficam com o link quebrado. Revise os banners após excluir.",
    );
    expect(texto.indexOf("use Pausar")).toBeLessThan(
      texto.indexOf("Banners que apontam"),
    );

    const botoes = [
      ...caixa!.querySelectorAll<HTMLButtonElement>("button"),
    ].map((b) => b.textContent?.replace(/\s+/g, " ").trim());
    expect(botoes).toEqual([
      "Cancelar",
      "Pausar em vez de excluir",
      "Excluir Produto",
    ]);
    expect(
      botaoNoDialogo("Excluir Produto")?.classList.contains("produto-perigo"),
    ).toBe(true);

    await act(async () => {
      botaoNoDialogo("Pausar em vez de excluir")!.click();
      await Promise.resolve();
    });

    expect(dialogo()).toBeNull();
    expect(h.toggleProductStatus).toHaveBeenCalledExactlyOnceWith(
      "prod-1",
      true,
    );
    expect(h.deleteProduct).not.toHaveBeenCalled();
  });

  it("produto inativo: NÃO mostra 'Pausar em vez de excluir'", async () => {
    mockProdutos = [criarProduto("prod-inativo", "Blusa Pausada", false)];
    await montarEAbrirExclusao();

    const caixa = dialogo();
    expect(caixa).not.toBeNull();
    expect(botaoNoDialogo("Pausar em vez de excluir")).toBeUndefined();
    const botoes = [
      ...caixa!.querySelectorAll<HTMLButtonElement>("button"),
    ].map((b) => b.textContent?.replace(/\s+/g, " ").trim());
    expect(botoes).toEqual(["Cancelar", "Excluir Produto"]);
  });

  it("Cancelar fecha a pergunta e não pausa nem exclui", async () => {
    await montarEAbrirExclusao();

    await act(async () => {
      botaoNoDialogo("Cancelar")!.click();
      await Promise.resolve();
    });

    expect(dialogo()).toBeNull();
    expect(h.toggleProductStatus).not.toHaveBeenCalled();
    expect(h.deleteProduct).not.toHaveBeenCalled();
  });

  it("se a pausa falhar, a pergunta fecha, nada é excluído e nenhuma rejeição escapa", async () => {
    h.toggleProductStatus.mockRejectedValue(new Error("rede"));
    const naoTratada = vi.fn();
    process.on("unhandledRejection", naoTratada);
    try {
      await montarEAbrirExclusao();

      await act(async () => {
        botaoNoDialogo("Pausar em vez de excluir")!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(dialogo()).toBeNull();
      expect(h.toggleProductStatus).toHaveBeenCalledExactlyOnceWith(
        "prod-1",
        true,
      );
      expect(h.deleteProduct).not.toHaveBeenCalled();
      expect(naoTratada).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", naoTratada);
    }
  });

  it("'Excluir Produto' segue funcionando igual", async () => {
    await montarEAbrirExclusao();

    await act(async () => {
      botaoNoDialogo("Excluir Produto")!.click();
      await Promise.resolve();
    });

    expect(dialogo()).toBeNull();
    expect(h.deleteProduct).toHaveBeenCalledExactlyOnceWith("prod-1");
    expect(h.toggleProductStatus).not.toHaveBeenCalled();
  });
});
