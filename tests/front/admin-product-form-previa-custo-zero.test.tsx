// @vitest-environment jsdom
//
// Formulário de produto (`AdminProductFormView`):
// - com custo R$ 0,00 digitado de propósito (brinde) ou carregado do banco,
//   a prévia de lucro/margem e o resumo da seção "Custo e lucro" aparecem;
// - com custo vazio (sem custo cadastrado ou apagado com Backspace), a prévia
//   não aparece e o resumo segue como "opcional".
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchProduct = vi.fn();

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
  supabase: {
    rpc: vi
      .fn()
      .mockResolvedValue({ data: { encontrado: false }, error: null }),
  },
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
      id="product-category"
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
  SelectItem: ({
    value,
    children,
  }: {
    value: string;
    children: ReactNode;
  }) => <option value={value}>{children}</option>,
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

const produtoBase = {
  id: "prod-1",
  name: "Brinde Especial",
  description: "Produto promocional de custo zero",
  price: 50,
  costPrice: null as number | null,
  originalPrice: null,
  stock: 5,
  category: "Geral",
  images: [] as string[],
  freeShipping: false,
  isBestseller: false,
  isActive: true,
  metaTitle: "",
  metaDescription: "",
  sku: "",
  codigoBarras: "",
  variants: [] as unknown[],
  weightKg: null,
  widthCm: null,
  heightCm: null,
  lengthCm: null,
};

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

const semNbsp = (texto: string | null | undefined) =>
  (texto ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

async function digitarCampo(id: string, valor: string, inputType?: string) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) throw new Error(`Campo #${id} ausente.`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(el, valor);
    el.dispatchEvent(
      inputType === undefined
        ? new Event("input", { bubbles: true })
        : new InputEvent("input", { bubbles: true, inputType }),
    );
    await esperar(300);
  });
}

function secaoCustoELucro(): HTMLElement {
  const secao = document.querySelector(
    'section[aria-label="Custo e lucro"]',
  ) as HTMLElement | null;
  if (!secao) throw new Error('Seção "Custo e lucro" ausente.');
  return secao;
}

describe("AdminProductFormView — prévia de lucro com custo R$ 0,00 e custo vazio", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchProduct.mockResolvedValue(produtoBase);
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar(productId?: string) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="u-teste"
          productId={productId}
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    if (productId) {
      await act(async () => {
        await esperar(0);
        await esperar(0);
        await esperar(0);
      });
    }
  }

  it("custo '0,00' digitado de propósito mostra a prévia de lucro/margem e o resumo da seção", async () => {
    fetchProduct.mockResolvedValue({ ...produtoBase, costPrice: null });
    await montar("prod-1");

    const secao = secaoCustoELucro();
    expect(semNbsp(secao.textContent)).toContain("opcional");
    expect(semNbsp(secao.textContent)).not.toContain("Análise do Sistema");

    await digitarCampo("product-cost-price", "0", "insertText");

    const campo = document.getElementById(
      "product-cost-price",
    ) as HTMLInputElement;
    expect(campo.value).toBe("0,00");

    const texto = semNbsp(secao.textContent);
    expect(texto).not.toContain("opcional");
    expect(texto).toContain("Lucro R$ 50,00 · margem 100,0%");
    expect(texto).toContain("Lucro por unidade");
    expect(texto).toContain("100,0%");
    expect(texto).toContain("Análise do Sistema · Lucro bom");
  });

  it("produto salvo com custo 0 já abre com resumo e prévia de lucro", async () => {
    fetchProduct.mockResolvedValue({ ...produtoBase, costPrice: 0 });
    await montar("prod-1");

    const texto = semNbsp(secaoCustoELucro().textContent);
    expect(texto).not.toContain("opcional");
    expect(texto).toContain("Lucro R$ 50,00 · margem 100,0%");
    expect(texto).toContain("Análise do Sistema · Lucro bom");
  });

  it("custo vazio (ou apagado com Backspace) esconde a prévia e mostra 'opcional'", async () => {
    fetchProduct.mockResolvedValue({ ...produtoBase, costPrice: 0 });
    await montar("prod-1");

    expect(semNbsp(secaoCustoELucro().textContent)).toContain(
      "Análise do Sistema · Lucro bom",
    );

    await digitarCampo("product-cost-price", "0,0", "deleteContentBackward");

    const campo = document.getElementById(
      "product-cost-price",
    ) as HTMLInputElement;
    expect(campo.value).toBe("");

    const texto = semNbsp(secaoCustoELucro().textContent);
    expect(texto).toContain("opcional");
    expect(texto).not.toContain("Análise do Sistema");
    expect(texto).not.toContain("Lucro por unidade");
  });
});
