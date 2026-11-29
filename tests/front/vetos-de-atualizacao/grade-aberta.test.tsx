// @vitest-environment jsdom
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { casaOTexto } from "../helpers/gerar-grade";

const mocks = vi.hoisted(() => ({
  fetchProduct: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn(),
    salvarProdutoComGrade: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct: mocks.fetchProduct,
    products: [],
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

function clicarObrigatorio(texto: string | RegExp) {
  const botao = [...document.body.querySelectorAll("button")].find((b) =>
    casaOTexto(b.textContent, texto),
  ) as HTMLButtonElement | undefined;
  if (!botao) throw new Error(`Botão "${texto}" não está na tela.`);
  botao.click();
}

const rosa = {
  id: "v1",
  productId: "p-1",
  name: "Cor",
  value: "Rosa",
  stockIncrement: 3,
  active: true,
};

describe("AdminProductFormView — grade aberta conta como trabalho não salvo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onSetDirty = vi.fn<(dirty: boolean) => void>();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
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
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const sujo = () => onSetDirty.mock.calls.at(-1)?.[0];

  async function montar(variants: unknown[]) {
    mocks.fetchProduct.mockResolvedValue({
      id: "p-1",
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      stock: 3,
      category: "Geral",
      images: [],
      freeShipping: false,
      isBestseller: false,
      isActive: true,
      variants,
    });
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          productId="p-1"
          onNavigate={vi.fn()}
          onSetDirty={onSetDirty}
        />,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
  }

  it("mantém limpo o produto ao abrir e fechar uma grade intocada", async () => {
    await montar([rosa]);
    expect(sujo()).toBe(false);
    await act(async () => clicarObrigatorio("+ Grade"));
    expect(document.getElementById("grade-valor-0")).not.toBeNull();
    expect(sujo()).toBe(false);
    await act(async () => clicarObrigatorio("Cancelar"));
    expect(sujo()).toBe(false);
  });

  it("veta atualização enquanto o texto continua no buffer do campo", async () => {
    await montar([rosa]);
    act(() => clicarObrigatorio("+ Grade"));
    const valor = document.querySelector<HTMLInputElement>("#grade-valor-0");
    if (!valor) throw new Error("Campo do valor não apareceu");

    act(() => {
      valor.focus();
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(valor, "Especial");
      valor.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(document.activeElement).toBe(valor);
    expect(sujo()).toBe(true);
  });

  it("protege o valor selecionado até fechar a grade sem salvar", async () => {
    await montar([rosa]);
    await act(async () => clicarObrigatorio("+ Grade"));
    const chip = document.querySelector<HTMLButtonElement>(
      '[data-testid="chip-do-produto"]',
    );
    if (!chip) throw new Error("O valor Rosa não está na grade.");
    await act(async () => chip.click());
    expect(sujo()).toBe(true);
    await act(async () => clicarObrigatorio("Cancelar"));
    expect(sujo()).toBe(true);
    await act(async () => clicarObrigatorio("Descartar"));
    expect(sujo()).toBe(false);
  });
});
