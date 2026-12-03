// @vitest-environment jsdom
//
// "Descartar e Sair" com o formulário real montado (Achado #1):
// O diálogo de saída em App.tsx chama `descartarRascunhoDoProduto` ANTES de
// desmontar `<AdminProductFormView />`. Se a lojista editou há menos de 1s,
// `gravarRascunhoPendenteRef.current` ainda estava agendado e o cleanup de
// unmount regravava o rascunho que acabara de ser descartado.

import {
  chaveDoRascunhoDoProduto,
  descartarRascunhoDoProduto,
} from "@/lib/rascunho-do-produto";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchProduct = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn(),
    upsertVariants: vi.fn(),
    deleteVariants: vi.fn(),
    uploadProductImages: vi.fn(),
    fetchProduct,
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) },
}));
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    success: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React.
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

describe("AdminProductFormView — descartarRascunhoDoProduto bloqueia regravação no desmonte", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let desmontou: boolean;
  let armazem: Map<string, string>;

  const desmontar = () => {
    act(() => raiz.unmount());
    desmontou = true;
  };

  async function montar(props: { userId?: string; productId?: string } = {}) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId={props.userId ?? "lojista-1"}
          productId={props.productId}
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    if (props.productId) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }
  }

  async function digitarNome(valor: string) {
    await act(async () => {
      const input = document.getElementById("product-name") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(input, valor);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      // Flush só do debounce de 200ms do campo; ainda antes de 1000ms do rascunho.
      await vi.advanceTimersByTimeAsync(300);
    });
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("produto novo: descartar e desmontar em < 1000ms deixa o localStorage sem rascunho", async () => {
    const chave = chaveDoRascunhoDoProduto("lojista-1")!;
    await montar({ userId: "lojista-1" });
    await digitarNome("Caneca descartada");
    expect(armazem.has(chave)).toBe(false);

    descartarRascunhoDoProduto("lojista-1");
    desmontar();

    expect(armazem.has(chave)).toBe(false);
  });

  it("produto novo com rascunho já salvo: editar de novo, descartar e desmontar em < 1000ms não regrava", async () => {
    const chave = chaveDoRascunhoDoProduto("lojista-1")!;
    await montar({ userId: "lojista-1" });
    await digitarNome("Primeira versão");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(armazem.has(chave)).toBe(true);

    await digitarNome("Segunda versão descartada");
    descartarRascunhoDoProduto("lojista-1");
    desmontar();

    expect(armazem.has(chave)).toBe(false);
  });

  it("edição: descartar e desmontar em < 1000ms deixa o localStorage sem rascunho", async () => {
    const chave = chaveDoRascunhoDoProduto("lojista-1", "prod-1")!;
    await montar({ userId: "lojista-1", productId: "prod-1" });
    await digitarNome("Camiseta descartada");
    expect(armazem.has(chave)).toBe(false);

    descartarRascunhoDoProduto("lojista-1", "prod-1");
    desmontar();

    expect(armazem.has(chave)).toBe(false);
  });

  it("controle: desmontar em < 1000ms SEM descartar continua gravando o rascunho (novo e edição)", async () => {
    const chaveNovo = chaveDoRascunhoDoProduto("lojista-1")!;
    await montar({ userId: "lojista-1" });
    await digitarNome("Caneca pendente");
    expect(armazem.has(chaveNovo)).toBe(false);
    desmontar();
    expect(JSON.parse(armazem.get(chaveNovo) ?? "{}").name).toBe(
      "Caneca pendente",
    );

    // Remonta para o controle de edição.
    hospedeiro.remove();
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
    desmontou = false;

    const chaveEdicao = chaveDoRascunhoDoProduto("lojista-1", "prod-1")!;
    await montar({ userId: "lojista-1", productId: "prod-1" });
    await digitarNome("Camiseta pendente");
    expect(armazem.has(chaveEdicao)).toBe(false);
    desmontar();
    expect(JSON.parse(armazem.get(chaveEdicao) ?? "{}").name).toBe(
      "Camiseta pendente",
    );
  });

  it("descartar outro produto ou outra conta não bloqueia o auto-save do produto aberto", async () => {
    const chaveEdicao = chaveDoRascunhoDoProduto("lojista-1", "prod-1")!;
    await montar({ userId: "lojista-1", productId: "prod-1" });
    await digitarNome("Camiseta preservada");

    descartarRascunhoDoProduto("lojista-1", "prod-2");
    descartarRascunhoDoProduto("lojista-2", "prod-1");
    descartarRascunhoDoProduto("lojista-1");
    desmontar();

    expect(JSON.parse(armazem.get(chaveEdicao) ?? "{}").name).toBe(
      "Camiseta preservada",
    );
  });

  it("trocar productId na mesma montagem reseta a trava e volta a gravar o produto novo", async () => {
    const chave1 = chaveDoRascunhoDoProduto("lojista-1", "prod-1")!;
    const chave2 = chaveDoRascunhoDoProduto("lojista-1", "prod-2")!;
    await montar({ userId: "lojista-1", productId: "prod-1" });
    await digitarNome("Camiseta descartada");
    descartarRascunhoDoProduto("lojista-1", "prod-1");

    await montar({ userId: "lojista-1", productId: "prod-2" });
    await digitarNome("Calça editada");
    desmontar();

    expect(armazem.has(chave1)).toBe(false);
    expect(JSON.parse(armazem.get(chave2) ?? "{}").name).toBe("Calça editada");
  });
});
