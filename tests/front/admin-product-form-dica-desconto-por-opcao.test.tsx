// @vitest-environment jsdom
//
// Lote 329: dica na prévia "Na loja o cliente vai ver" quando o desconto ("De")
// só aparece por causa de uma opção (variação) mais barata — com estoque avisa
// que depende dela; esgotada avisa que a loja não mostra a promoção agora, sem
// bloquear o salvamento nem duplicar o aviso amarelo genérico.
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProductVariant } from "@/types";

const mocks = vi.hoisted(() => ({
  fetchProduct: vi.fn(),
  updateProduct: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi
      .fn()
      .mockResolvedValue({ data: { encontrado: false }, error: null }),
  },
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: mocks.updateProduct,
    salvarProdutoComGrade: vi
      .fn()
      .mockResolvedValue({ produto: undefined, recusadas: [] }),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct: mocks.fetchProduct,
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
  useStore: () => ({
    config: {
      shippingCoverage: "national",
      enableReviews: false,
      freeShippingMin: 0,
    },
  }),
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: ReactNode;
  }) => (
    <select
      data-testid="select-category"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const variacao = (
  id: string,
  value: string,
  stockIncrement: number,
  priceOverride?: number,
  active = true,
): ProductVariant => ({
  id,
  productId: "p-1",
  name: "Tamanho",
  value,
  stockIncrement,
  active,
  ...(priceOverride === undefined ? {} : { priceOverride }),
});

const texto = (el: Element | null) =>
  (el?.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("AdminProductFormView — dica quando o desconto depende de opção mais barata", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarProduto(
    dados: Partial<{
      price: number;
      originalPrice: number | null;
      variants: ProductVariant[];
    }>,
  ) {
    mocks.fetchProduct.mockResolvedValue({
      id: "p-1",
      name: "Camiseta",
      description: "Algodão",
      price: 100,
      originalPrice: 90,
      stock: 10,
      category: "Geral",
      images: [],
      freeShipping: false,
      isBestseller: false,
      isActive: true,
      variants: [],
      ...dados,
    });
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          productId="p-1"
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await esperar(50);
    });
  }

  const dica = () =>
    document.querySelector('[data-testid="dica-desconto-por-opcao"]');
  const previa = () =>
    document.querySelector('[data-testid="previa-promocao"]');
  const avisoGenerico = () =>
    document.querySelector('[data-testid="previa-promocao-sem-efeito"]');
  const botaoSalvar = () =>
    [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Salvar alterações"),
    ) as HTMLButtonElement | undefined;

  it("opção barata com estoque: mostra a dica dentro do quadro 'Na loja o cliente vai ver' e libera Salvar", async () => {
    await montarProduto({
      price: 100,
      originalPrice: 90,
      variants: [variacao("v1", "Mini", 5, 70), variacao("v2", "Normal", 5)],
    });

    const elDica = dica();
    expect(elDica).not.toBeNull();
    expect(elDica?.getAttribute("role")).toBe("note");
    expect(previa()?.contains(elDica)).toBe(true);
    expect(texto(elDica)).toBe(
      "Este desconto só aparece enquanto a opção Mini tiver estoque.",
    );
    expect(avisoGenerico()).toBeNull();
    expect(botaoSalvar()?.disabled).toBe(false);
  });

  it("opção barata esgotada: mostra o aviso de esgotada e continua liberando Salvar", async () => {
    await montarProduto({
      price: 100,
      originalPrice: 90,
      variants: [variacao("v1", "Mini", 0, 70), variacao("v2", "Normal", 5)],
    });

    expect(previa()).toBeNull();
    expect(avisoGenerico()).toBeNull();
    const elDica = dica();
    expect(elDica).not.toBeNull();
    expect(elDica?.getAttribute("role")).toBe("note");
    expect(texto(elDica)).toBe(
      "Agora a loja não mostra esta promoção: a opção Mini está esgotada.",
    );
    expect(botaoSalvar()?.disabled).toBe(false);
  });

  it("quando 'De' > base e só sobrou opção acima do 'De', mostra a dica esgotada sem repetir o aviso genérico", async () => {
    await montarProduto({
      price: 50,
      originalPrice: 70,
      variants: [variacao("v1", "Mini", 0, 30), variacao("v2", "Kit", 5, 90)],
    });

    expect(previa()).toBeNull();
    expect(avisoGenerico()).toBeNull();
    expect(texto(dica())).toBe(
      "Agora a loja não mostra esta promoção: a opção Mini está esgotada.",
    );
  });

  it("não mostra dica quando o produto não tem variações", async () => {
    await montarProduto({
      price: 50,
      originalPrice: 70,
      variants: [],
    });
    expect(previa()).not.toBeNull();
    expect(dica()).toBeNull();
  });

  it("não mostra dica quando outra opção no preço base também garante a promoção", async () => {
    await montarProduto({
      price: 50,
      originalPrice: 70,
      variants: [variacao("v1", "Mini", 5, 30), variacao("v2", "Normal", 5)],
    });
    expect(previa()).not.toBeNull();
    expect(dica()).toBeNull();
  });

  it("não mostra dica quando a opção barata está inativa (o erro do 'De' aparece no lugar)", async () => {
    await montarProduto({
      price: 100,
      originalPrice: 90,
      variants: [
        variacao("v1", "Mini", 5, 70, false),
        variacao("v2", "Normal", 5),
      ],
    });

    expect(document.getElementById("product-original-error")).not.toBeNull();
    expect(dica()).toBeNull();
  });
});
