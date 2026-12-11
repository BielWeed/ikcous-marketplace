// @vitest-environment jsdom
//
// Item 1 (cadastro de produto no celular): preço "De" (`product-original-price`),
// custo (`product-cost-price`) e os dois campos de preço de `LinhasDaGrade`
// (`grade-aplicar-preco` e `grade-linha-preco-*`) usam `decimalNaDigitacao` +
// `inputMode="decimal"`, igualando `product-sale-price` e `variant-price`:
// digitar "89,5" vira R$ 89,50 (89.5), nunca R$ 8,95.
import {
  type LinhaNoPasso2,
  LinhasDaGrade,
} from "@/components/admin/products/LinhasDaGrade";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";

const addProduct = vi.fn();
const updateProduct = vi.fn();
const fetchProduct = vi.fn();
const rpcDoSupabase = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct,
    updateProduct,
    salvarProdutoComGrade: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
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

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcDoSupabase } }));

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

async function digitarTeclaATecla(campo: HTMLInputElement, texto: string) {
  const alterar = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => campo.focus());
  for (const [i, tecla] of [...texto].entries()) {
    await act(async () => {
      const anterior = i === 0 ? "" : campo.value;
      alterar?.call(campo, anterior + tecla);
      campo.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: tecla,
        }),
      );
    });
  }
  await act(async () => campo.blur());
}

function digitarSimples(id: string, valor: string) {
  const el = document.getElementById(id) as
    | HTMLInputElement
    | HTMLTextAreaElement;
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function botaoPublicar(): HTMLButtonElement {
  const botao = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Publicar"),
  ) as HTMLButtonElement | undefined;
  if (!botao) throw new Error('Botão "Publicar" não encontrado.');
  return botao;
}

describe("preços do produto e da grade — decimalNaDigitacao + inputMode decimal", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    addProduct.mockResolvedValue({ id: "novo-1" });
    updateProduct.mockResolvedValue({ id: "prod-1" });
    rpcDoSupabase.mockResolvedValue({
      data: { encontrado: false },
      error: null,
    });
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        armazem.set(k, v);
      },
      removeItem: (k: string) => {
        armazem.delete(k);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarFormularioBase(precoVendaCentavos = "5000") {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    await act(async () => {
      digitarSimples("product-name", "Camiseta");
      digitarSimples("product-description", "Algodão");
      digitarSimples("product-sale-price", precoVendaCentavos);
      digitarSimples("product-stock", "5");
      escolherCategoriaDoProduto("Geral");
      await new Promise((r) => setTimeout(r, 300));
    });
  }

  it("product-original-price ('De') usa inputMode decimal e '89,5' vira R$ 89,50 (89.5)", async () => {
    await montarFormularioBase("5000");

    await act(async () => {
      (
        document.getElementById("product-promo-active") as HTMLInputElement
      ).click();
    });
    const campoDe = document.getElementById(
      "product-original-price",
    ) as HTMLInputElement;
    expect(campoDe.getAttribute("inputmode")).toBe("decimal");

    await digitarTeclaATecla(campoDe, "89,5");
    expect(campoDe.value).toBe("89,50");

    await act(async () => {
      botaoPublicar().click();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(addProduct.mock.calls[0]?.[0]).toMatchObject({
      price: 50,
      originalPrice: 89.5,
    });
  });

  it("product-cost-price (custo) usa inputMode decimal e '89,5' vira R$ 89,50 (89.5)", async () => {
    await montarFormularioBase("12000");

    const campoCusto = document.getElementById(
      "product-cost-price",
    ) as HTMLInputElement;
    expect(campoCusto.getAttribute("inputmode")).toBe("decimal");

    await digitarTeclaATecla(campoCusto, "89,5");
    expect(campoCusto.value).toBe("89,50");

    await act(async () => {
      botaoPublicar().click();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(addProduct.mock.calls[0]?.[0]).toMatchObject({
      price: 120,
      costPrice: 89.5,
    });
  });

  it("decimal inválido ('89,555') em 'De' e custo acusa erro e bloqueia publicar", async () => {
    await montarFormularioBase("12000");
    await act(async () => {
      (
        document.getElementById("product-promo-active") as HTMLInputElement
      ).click();
    });

    const campoDe = document.getElementById(
      "product-original-price",
    ) as HTMLInputElement;
    await digitarTeclaATecla(campoDe, "89,555");
    expect(document.getElementById("product-original-error")?.textContent).toBe(
      "Use um preço válido, como 1.250,00.",
    );
    expect(botaoPublicar().disabled).toBe(true);

    await digitarTeclaATecla(campoDe, "150,0");
    expect(document.getElementById("product-original-error")).toBeNull();

    const campoCusto = document.getElementById(
      "product-cost-price",
    ) as HTMLInputElement;
    await digitarTeclaATecla(campoCusto, "89,555");
    expect(document.getElementById("product-cost-error")?.textContent).toBe(
      "Use um preço válido, como 1.250,00.",
    );
    expect(botaoPublicar().disabled).toBe(true);
  });

  it("LinhasDaGrade: grade-aplicar-preco e grade-linha-preco-0 usam inputMode decimal e '89,5' vira 89.50", async () => {
    const linhas: LinhaNoPasso2[] = [
      { name: "Cor", value: "Azul", estoque: "3", preco: "" },
    ];
    const onAplicarPreco = vi.fn();
    const onMudarLinha = vi.fn();

    await act(async () => {
      raiz.render(
        <LinhasDaGrade
          linhas={linhas}
          quantasExistentes={0}
          precoDoProduto={100}
          produtoSemPreco={false}
          skusPrevistos={["CAM-AZU"]}
          skuBase="CAM"
          onSkuBase={vi.fn()}
          aplicarEstoque=""
          onAplicarEstoque={vi.fn()}
          aplicarPreco=""
          onAplicarPreco={onAplicarPreco}
          onAplicarParaTodas={vi.fn()}
          valorSeguradoPendente={false}
          onMudarLinha={onMudarLinha}
        />,
      );
    });

    const aplicarPreco = document.getElementById(
      "grade-aplicar-preco",
    ) as HTMLInputElement;
    const linhaPreco = document.getElementById(
      "grade-linha-preco-0",
    ) as HTMLInputElement;
    expect(aplicarPreco.getAttribute("inputmode")).toBe("decimal");
    expect(linhaPreco.getAttribute("inputmode")).toBe("decimal");

    await digitarTeclaATecla(aplicarPreco, "89,5");
    expect(aplicarPreco.value).toBe("89,50");
    expect(onAplicarPreco).toHaveBeenLastCalledWith("89.50");

    await digitarTeclaATecla(linhaPreco, "89,5");
    expect(linhaPreco.value).toBe("89,50");
    expect(onMudarLinha).toHaveBeenLastCalledWith(0, "preco", "89.50");
  });
});
