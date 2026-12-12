// @vitest-environment jsdom
//
// Painel com variações de preços diferentes:
// 1. O formulário de produto não recusa "De" válido quando uma variação ativa
//    é mais barata que o preço base (ex.: base 100, Mini 70, De 90 → 22% OFF na
//    loja), inclusive quando essa variação está esgotada (sem travar edição);
//    continua recusando quando "De" <= menor preço ativo ou a opção está
//    inativa.
// 2. A prévia da promoção e o cartão resumo (`resumo-do-produto`) usam o mesmo
//    cálculo da loja (`precoDeVitrine`), com "A partir de" e "até X%".
// 3. O simulador "Ver app" (`PhoneSimulator`) mostra o mesmo preço e "% OFF" da
//    loja tanto no Card quanto na Página (antes e depois de escolher variação).
import { act, useState } from "react";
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
): ProductVariant => ({
  id,
  productId: "p-1",
  name: "Tamanho",
  value,
  stockIncrement,
  active: true,
  ...(priceOverride === undefined ? {} : { priceOverride }),
});

const texto = (el: Element | null) =>
  (el?.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function digitarCampo(id: string, valor: string) {
  await act(async () => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) throw new Error(`campo #${id} ausente`);
    Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await esperar(300);
  });
}

describe("AdminProductFormView — 'De' válido com variação mais barata e resumo igual à loja", () => {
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

  const botaoSalvar = () =>
    [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Salvar alterações"),
    ) as HTMLButtonElement | undefined;

  it("aceita 'De' 90 com base 100 quando variação Mini custa 70, e exibe preço/desconto da loja na prévia e no resumo", async () => {
    await montarProduto({
      price: 100,
      originalPrice: 90,
      variants: [variacao("v1", "Mini", 5, 70), variacao("v2", "Normal", 5)],
    });

    expect(document.getElementById("product-original-error")).toBeNull();
    expect(botaoSalvar()?.disabled).toBe(false);

    const previa = document.querySelector('[data-testid="previa-promocao"]');
    expect(texto(previa)).toContain("A partir de");
    expect(texto(previa)).toContain("70,00");
    expect(texto(previa)).toContain("90,00");
    expect(texto(previa)).toContain("até -22%");

    const resumo = document.querySelector('[data-testid="resumo-do-produto"]');
    expect(texto(resumo)).toContain("A partir de");
    expect(texto(resumo)).toContain("70,00");
    expect(texto(resumo)).toContain("90,00");
    expect(texto(resumo)).toContain("até 22% OFF");
  });

  it("recusa 'De' igual ou menor que o menor preço à venda (70) e desliga o Salvar", async () => {
    await montarProduto({
      price: 100,
      originalPrice: 90,
      variants: [variacao("v1", "Mini", 5, 70), variacao("v2", "Normal", 5)],
    });

    await digitarCampo("product-original-price", "7000");

    expect(texto(document.getElementById("product-original-error"))).toBe(
      'Preço de antes ("De") deve ser maior que o preço de venda.',
    );
    expect(botaoSalvar()?.disabled).toBe(true);
  });

  it("variação mais barata esgotada mantém o 'De' e o Salvar liberados, enquanto o resumo segue sem a esgotada", async () => {
    await montarProduto({
      price: 100,
      originalPrice: 90,
      variants: [variacao("v1", "Mini", 0, 70), variacao("v2", "Normal", 5)],
    });

    // O formulário segue o TruthGate (sem olhar estoque) para não travar a
    // edição quando a variação barata esgota; o resumo segue a vitrine.
    expect(document.getElementById("product-original-error")).toBeNull();
    expect(botaoSalvar()?.disabled).toBe(false);

    const resumo = document.querySelector('[data-testid="resumo-do-produto"]');
    expect(texto(resumo)).toContain("100,00");
    expect(texto(resumo)).not.toContain("70,00");
    expect(texto(resumo)).not.toContain("% OFF");
  });

  it("variação mais barata inativa não libera 'De' abaixo do preço base e desliga o Salvar", async () => {
    await montarProduto({
      price: 100,
      originalPrice: 90,
      variants: [
        { ...variacao("v1", "Mini", 5, 70), active: false },
        variacao("v2", "Normal", 5),
      ],
    });

    expect(texto(document.getElementById("product-original-error"))).toBe(
      'Preço de antes ("De") deve ser maior que o preço de venda.',
    );
    expect(botaoSalvar()?.disabled).toBe(true);
  });

  it("todas as variações a 90 sobre base 50 sem promoção: resumo mostra R$ 90,00 sem 'A partir de'", async () => {
    await montarProduto({
      price: 50,
      originalPrice: null,
      variants: [variacao("v1", "P", 5, 90), variacao("v2", "G", 5, 90)],
    });

    const resumo = document.querySelector('[data-testid="resumo-do-produto"]');
    expect(texto(resumo)).toContain("90,00");
    expect(texto(resumo)).not.toContain("50,00");
    expect(texto(resumo)).not.toContain("A partir de");
  });
});

describe("PhoneSimulator ('Ver app') — Card e Página seguem o mesmo preço e % da loja", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  async function montarSimulador(
    modoInicial: "card" | "page",
    ajustes: {
      price: string;
      originalPrice: string;
      variants: ProductVariant[];
    },
  ) {
    const { PhoneSimulator } = await import(
      "@/components/admin/PhoneSimulator"
    );
    function Wrapper() {
      const [modo, setModo] = useState<"card" | "page">(modoInicial);
      const [escolhas, setEscolhas] = useState<Record<string, string>>({});
      return (
        <PhoneSimulator
          onClose={() => {}}
          formData={{
            name: "Camiseta",
            description: "Algodão",
            price: ajustes.price,
            costPrice: "",
            originalPrice: ajustes.originalPrice,
            stock: "10",
            category: "Geral",
            images: [],
            freeShipping: false,
            isBestseller: false,
            isActive: true,
            variants: ajustes.variants,
          }}
          previewMode={modo}
          setPreviewMode={setModo}
          previewImgIndex={0}
          setPreviewImgIndex={() => {}}
          previewSelectedVariants={escolhas}
          setPreviewSelectedVariants={setEscolhas}
          activeDetailTab="description"
          setActiveDetailTab={() => {}}
        />
      );
    }

    await act(async () => {
      raiz.render(<Wrapper />);
    });
    return document.querySelector('[role="dialog"]') as HTMLElement;
  }

  it("Card e Página sem escolha mostram 'A partir de R$ 70,00', 'R$ 90,00' e 'até 22% OFF'; ao escolher variação acompanham o preço dela", async () => {
    const variants = [
      variacao("v1", "Mini", 5, 70),
      variacao("v2", "Normal", 5),
    ];

    const dialogoCard = await montarSimulador("card", {
      price: "100",
      originalPrice: "90",
      variants,
    });
    expect(texto(dialogoCard)).toContain("A partir de R$ 70,00");
    expect(texto(dialogoCard)).toContain("90,00");
    expect(texto(dialogoCard)).toContain("até 22% OFF");

    const botaoPagina = Array.from(dialogoCard.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Página",
    );
    expect(botaoPagina).toBeTruthy();
    await act(async () => botaoPagina!.click());

    expect(texto(dialogoCard)).toContain("A partir de R$ 70,00");
    expect(texto(dialogoCard)).toContain("De: R$ 90,00");
    expect(texto(dialogoCard)).toContain("até 22% OFF");

    const botaoNormal = Array.from(dialogoCard.querySelectorAll("button")).find(
      (b) => /^Normal\(/.test(b.textContent ?? ""),
    );
    expect(botaoNormal).toBeTruthy();
    await act(async () => botaoNormal!.click());

    expect(texto(dialogoCard)).toContain("R$ 100,00");
    expect(texto(dialogoCard)).not.toContain("A partir de");
    expect(texto(dialogoCard)).not.toContain("% OFF");
    expect(dialogoCard.querySelector(".line-through")).toBeNull();

    const botaoMini = Array.from(dialogoCard.querySelectorAll("button")).find(
      (b) => /^Mini\(/.test(b.textContent ?? ""),
    );
    expect(botaoMini).toBeTruthy();
    await act(async () => botaoMini!.click());

    expect(texto(dialogoCard)).toContain("Por: R$ 70,00");
    expect(texto(dialogoCard)).toContain("De: R$ 90,00");
    expect(texto(dialogoCard)).toContain("22% OFF");
    expect(texto(dialogoCard)).not.toContain("até 22% OFF");
  });

  it("Página sem escolha quando todas as variações estão acima do 'De': mostra R$ 90,00 sem riscado nem '% OFF'", async () => {
    const dialogo = await montarSimulador("page", {
      price: "50",
      originalPrice: "70",
      variants: [variacao("v1", "Kit", 5, 90)],
    });

    expect(texto(dialogo)).toContain("R$ 90,00");
    expect(texto(dialogo)).not.toContain("50,00");
    expect(texto(dialogo)).not.toContain("A partir de");
    expect(texto(dialogo)).not.toContain("% OFF");
    expect(dialogo.querySelector(".line-through")).toBeNull();
  });
});
