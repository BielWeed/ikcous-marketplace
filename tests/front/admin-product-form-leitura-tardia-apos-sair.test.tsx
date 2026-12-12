// @vitest-environment jsdom
//
// Lote 342 (C): a leitura do produto em `AdminProductFormView` ignora a
// resposta tardia se a lojista já saiu do formulário (efeito limpo), evitando
// que `onNavigate("admin-products")` a arranque de outra tela ou exiba toast
// atrasado. Com o formulário montado, o comportamento segue igual.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchProduct = vi.fn();
const onNavigate = vi.fn();
const onSetDirty = vi.fn();
const toastError = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct,
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) },
}));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: toastError,
    loading: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pendente<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

describe("AdminProductFormView — leitura tardia após desmontar não navega nem avisa", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let montada: boolean;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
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
    montada = false;
  });

  afterEach(() => {
    if (montada) {
      act(() => {
        raiz.unmount();
      });
    }
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar(productId: string) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          productId={productId}
          onNavigate={onNavigate}
          onSetDirty={onSetDirty}
        />,
      );
    });
    montada = true;
  }

  function desmontar() {
    act(() => {
      raiz.unmount();
    });
    montada = false;
  }

  it("produto excluído (null) chegando depois de desmontar não chama onNavigate nem toast", async () => {
    const leitura = pendente<null>();
    fetchProduct.mockReturnValueOnce(leitura.promessa);

    await montar("prod-excluido");
    expect(fetchProduct).toHaveBeenCalledExactlyOnceWith("prod-excluido");
    expect(onNavigate).not.toHaveBeenCalled();

    desmontar();

    await act(async () => {
      leitura.resolver(null);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onNavigate).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("falha tardia na leitura depois de desmontar não exibe toast nem chama onNavigate", async () => {
    const leitura = pendente<null>();
    fetchProduct.mockReturnValueOnce(leitura.promessa);

    await montar("prod-lento");
    desmontar();

    await act(async () => {
      leitura.rejeitar(new Error("Tempo esgotado"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(toastError).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("controle: produto excluído com o formulário montado ainda chama onNavigate('admin-products')", async () => {
    fetchProduct.mockResolvedValueOnce(null);

    await montar("prod-excluido");
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(toastError).toHaveBeenCalledWith("Produto não encontrado");
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("admin-products");
  });
});
