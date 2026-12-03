// @vitest-environment jsdom
import {
  chaveDoRascunhoDoProduto,
  descartarRascunhoDoProduto,
} from "@/lib/rascunho-do-produto";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchProduct = vi.fn();
const addProduct = vi.fn();
const updateProduct = vi.fn();
const onSetDirty = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    idDaContaViva: () => "lojista-1",
    addProduct,
    updateProduct,
    salvarProdutoComGrade: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(true),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct,
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    isLoading: false,
    addCategory: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi
      .fn()
      .mockResolvedValue({ data: { encontrado: false }, error: null }),
  },
}));
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produtoBase = (id: string, name: string) => ({
  id,
  name,
  description: "Algodão",
  price: 100,
  costPrice: 50,
  originalPrice: null,
  stock: 10,
  category: "Geral",
  images: [] as string[],
  freeShipping: false,
  isBestseller: false,
  isActive: true,
  metaTitle: "",
  metaDescription: "",
  sku: "",
  variants: [] as unknown[],
  weightKg: null,
  widthCm: null,
  heightCm: null,
  lengthCm: null,
});

function digitarSemFlush(id: string, valor: string) {
  const el = document.getElementById(id) as
    | HTMLInputElement
    | HTMLTextAreaElement
    | null;
  expect(el, `campo #${id} ausente`).toBeTruthy();
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  el!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
  el!.dispatchEvent(new Event("input", { bubbles: true }));
  return el!;
}

function botaoPorTexto(texto: string) {
  return [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("AdminProductFormView — RascunhosBufferizados imediato (<200ms) e zero flicker", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let desmontou: boolean;
  let armazem: Map<string, string>;

  const desmontar = () => {
    act(() => raiz.unmount());
    desmontou = true;
  };

  async function montar(productId?: string) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          productId={productId}
          onNavigate={vi.fn()}
          onSetDirty={onSetDirty}
        />,
      );
    });
    if (productId) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    fetchProduct.mockImplementation(async (id: string) =>
      produtoBase(id, id === "prod-2" ? "Calça" : "Camiseta"),
    );
    desmontou = false;
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    if (!desmontou) desmontar();
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("campo principal (#product-name) liga onSetDirty(true) em <200ms e não pisca false no flush", async () => {
    await montar();
    onSetDirty.mockClear();

    await act(async () => {
      digitarSemFlush("product-name", "Caneca Térmica");
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    const inicioFlush = onSetDirty.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    const chamadasNoFlush = onSetDirty.mock.calls
      .slice(inicioFlush)
      .map(([dirty]) => dirty);
    expect(chamadasNoFlush).not.toContain(false);
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
  });

  it("blur antes de 200ms partindo de formulário limpo não pisca onSetDirty(false)", async () => {
    await montar();
    onSetDirty.mockClear();

    let desc!: HTMLInputElement | HTMLTextAreaElement;
    await act(async () => {
      desc = digitarSemFlush("product-description", "Aço inox");
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    const inicioBlur = onSetDirty.mock.calls.length;
    await act(async () => {
      desc.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    const chamadasNoBlur = onSetDirty.mock.calls
      .slice(inicioBlur)
      .map(([dirty]) => dirty);
    expect(chamadasNoBlur).not.toContain(false);
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
  });

  it("CodigoDoProduto (#product-sku) liga onSetDirty(true) em <200ms e não pisca false no flush", async () => {
    await montar();
    onSetDirty.mockClear();

    await act(async () => {
      digitarSemFlush("product-sku", "CAN-01");
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    const inicioFlush = onSetDirty.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(
      onSetDirty.mock.calls.slice(inicioFlush).map(([dirty]) => dirty),
    ).not.toContain(false);
  });

  it("modal de variação única liga onSetDirty(true) em <200ms, não pisca no flush e limpa ao cancelar", async () => {
    await montar("prod-1");
    const abrirVariacao = botaoPorTexto("+ Novo");
    expect(abrirVariacao).toBeTruthy();

    await act(async () => {
      abrirVariacao!.click();
    });
    onSetDirty.mockClear();

    await act(async () => {
      digitarSemFlush("variant-price", "4990");
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    const inicioFlush = onSetDirty.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(
      onSetDirty.mock.calls.slice(inicioFlush).map(([dirty]) => dirty),
    ).not.toContain(false);

    // Cancelar a variação e confirmar descarte limpa temRascunhoDaVariacao e volta a limpo.
    const cancelar = botaoPorTexto("Cancelar");
    expect(cancelar).toBeTruthy();
    await act(async () => {
      cancelar!.click();
    });
    const descartar = botaoPorTexto("Descartar");
    expect(descartar).toBeTruthy();
    await act(async () => {
      descartar!.click();
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
  });

  it("unmount em <200ms e Descartar não gravam rascunho fantasma no localStorage", async () => {
    const chave = chaveDoRascunhoDoProduto("lojista-1")!;
    await montar();

    await act(async () => {
      digitarSemFlush("product-name", "X");
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
    desmontar();
    expect(armazem.has(chave)).toBe(false);

    // Também com Descartar explícito após flush <1000ms:
    desmontou = false;
    raiz = createRoot(hospedeiro);
    await montar();
    await act(async () => {
      digitarSemFlush("product-name", "Caneca descartada");
      await vi.advanceTimersByTimeAsync(300);
    });
    descartarRascunhoDoProduto("lojista-1");
    desmontar();
    expect(armazem.has(chave)).toBe(false);
  });

  it("troca de productId sem desmontar limpa temRascunhoDoForm", async () => {
    await montar("prod-1");
    onSetDirty.mockClear();

    await act(async () => {
      digitarSemFlush("product-name", "Rascunho pendente");
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    await montar("prod-2");
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
  });
});
