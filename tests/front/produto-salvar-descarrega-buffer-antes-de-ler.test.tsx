// @vitest-environment jsdom
//
// Item 2 (cadastro de produto no celular): no iOS, tocar num botão de ação não
// dispara `blur` no campo focado. Antes dos 200 ms do `LocalBufferedInput`,
// tocar em Salvar / Publicar / Salvar variação / Aplicar para todas gravava o
// valor antigo. Com o descarregador via `RascunhosBufferizados`, o buffer é
// descarregado antes de ler o estado.
import {
  type LinhaProntaDaGrade,
  ModalVarianteGrade,
} from "@/components/admin/products/ModalVarianteGrade";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botaoDoAtributo } from "./helpers/atributo-da-variacao";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";
import { BOTAO_GERAR_GRADE, casaOTexto } from "./helpers/gerar-grade";

const addProduct = vi.fn();
const updateProduct = vi.fn();
const fetchProduct = vi.fn();
const rpcDoSupabase = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    idDaContaViva: () => "lojista-1",
    addProduct,
    updateProduct,
    salvarProdutoComGrade: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct,
    products: [],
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

const produtoBase = {
  id: "prod-1",
  name: "Camiseta Antiga",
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
};

/** Digita mantendo o foco no campo (sem blur, como no toque rápido do iOS). */
function digitarSemBlur(id: string, valor: string) {
  const el = document.getElementById(id) as
    | HTMLInputElement
    | HTMLTextAreaElement
    | null;
  if (!el) throw new Error(`Campo #${id} não encontrado.`);
  el.focus();
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function botao(texto: string | RegExp): HTMLButtonElement {
  const encontrado = [...document.body.querySelectorAll("button")].find((b) =>
    casaOTexto(b.textContent, texto),
  ) as HTMLButtonElement | undefined;
  if (!encontrado) throw new Error(`Botão "${texto}" não encontrado.`);
  return encontrado;
}

describe("descarregar LocalBufferedInput antes de ler em toques rápidos (<200 ms, sem blur)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    addProduct.mockResolvedValue({ id: "novo-1" });
    updateProduct.mockResolvedValue(produtoBase);
    fetchProduct.mockResolvedValue(produtoBase);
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarFormulario(productId?: string) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          productId={productId}
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    if (productId) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }
  }

  it("Salvar alterações antes de 200 ms sem blur envia o valor novo, nunca o antigo", async () => {
    await montarFormulario("prod-1");

    await act(async () => {
      digitarSemBlur("product-name", "Camiseta Nova");
      digitarSemBlur("product-sale-price", "8950");
      await vi.advanceTimersByTimeAsync(50);
    });

    await act(async () => {
      botao("Salvar alterações").click();
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(updateProduct).toHaveBeenCalledTimes(1);
    expect(updateProduct.mock.calls[0]?.[1]).toMatchObject({
      name: "Camiseta Nova",
      price: 89.5,
    });
  });

  it("Publicar antes de 200 ms sem blur envia o valor novo do último campo preenchido", async () => {
    await montarFormulario();

    await act(async () => {
      digitarSemBlur("product-name", "Caneca");
      digitarSemBlur("product-description", "Porcelana");
      digitarSemBlur("product-sale-price", "3990");
      escolherCategoriaDoProduto("Geral");
      await vi.advanceTimersByTimeAsync(250);
    });

    // Último campo obrigatório digitado sem blur e toque em Publicar após 50 ms.
    await act(async () => {
      digitarSemBlur("product-stock", "7");
      await vi.advanceTimersByTimeAsync(50);
    });

    const publicar = botao("Publicar");
    await act(async () => {
      if (publicar.disabled) publicar.parentElement?.click();
      else publicar.click();
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(addProduct.mock.calls[0]?.[0]).toMatchObject({
      name: "Caneca",
      price: 39.9,
      stock: 7,
    });
  });

  it("Salvar variação antes de 200 ms sem blur grava nome, estoque e preço digitados", async () => {
    await montarFormulario();

    await act(async () => {
      botao("+ Novo").click();
    });
    await act(async () => {
      botaoDoAtributo(0, "Cor").click();
    });

    await act(async () => {
      digitarSemBlur("variant-value", "Azul celeste");
      digitarSemBlur("variant-stock", "12");
      digitarSemBlur("variant-price", "4990");
      await vi.advanceTimersByTimeAsync(50);
    });

    await act(async () => {
      botao("Salvar variação").click();
    });

    const item = document.querySelector('[data-testid="variante-cadastrada"]');
    expect(item?.textContent).toContain("Azul celeste");
    const cartao = item?.closest(".group")?.textContent ?? "";
    expect(cartao).toContain("12");
    expect(cartao).toContain("49,90");
  });

  it("Aplicar para todas e Salvar na grade antes de 200 ms sem blur usam os valores novos", async () => {
    const onEfetivar = vi.fn<
      (linhas: LinhaProntaDaGrade[], precoDoProduto?: number) => boolean
    >(() => true);

    await act(async () => {
      raiz.render(
        <ModalVarianteGrade
          aberto
          onFechar={vi.fn()}
          variantesExistentes={[]}
          sugestoesDeAtributo={["Cor", "Tamanho"]}
          grupoUnicoEmUso={null}
          skusDaLoja={[]}
          precoDoProduto="100.00"
          onEfetivar={onEfetivar}
        />,
      );
    });

    await act(async () => {
      botaoDoAtributo(0, "Tamanho").click();
    });
    await act(async () => botaoDoAtributo(0, "P").click());
    await act(async () => botaoDoAtributo(0, "M").click());
    await act(async () => {
      botao(BOTAO_GERAR_GRADE).click();
    });

    // Digita em "Aplicar para todas" sem blur e toca no botão após 50 ms.
    await act(async () => {
      digitarSemBlur("grade-aplicar-estoque", "8");
      digitarSemBlur("grade-aplicar-preco", "7990");
      await vi.advanceTimersByTimeAsync(50);
    });

    await act(async () => {
      botao("Aplicar para todas").click();
    });

    expect(
      (document.getElementById("grade-linha-estoque-0") as HTMLInputElement)
        .value,
    ).toBe("8");
    expect(
      (document.getElementById("grade-linha-preco-0") as HTMLInputElement)
        .value,
    ).toBe("79,90");
    expect(
      (document.getElementById("grade-linha-estoque-1") as HTMLInputElement)
        .value,
    ).toBe("8");
    expect(
      (document.getElementById("grade-linha-preco-1") as HTMLInputElement)
        .value,
    ).toBe("79,90");
    // Mesmo sem blur, os campos de "Aplicar para todas" limpam na tela.
    expect(
      (document.getElementById("grade-aplicar-estoque") as HTMLInputElement)
        .value,
    ).toBe("");
    expect(
      (document.getElementById("grade-aplicar-preco") as HTMLInputElement)
        .value,
    ).toBe("");

    // Ajuste numa linha sem blur e toque em Salvar após 50 ms.
    await act(async () => {
      digitarSemBlur("grade-linha-estoque-0", "15");
      await vi.advanceTimersByTimeAsync(50);
    });
    await act(async () => {
      botao("Salvar 2 variações").click();
    });

    expect(onEfetivar).toHaveBeenCalledTimes(1);
    expect(onEfetivar.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({
        value: "P",
        stockIncrement: 15,
        priceOverride: 79.9,
      }),
      expect.objectContaining({
        value: "M",
        stockIncrement: 8,
        priceOverride: 79.9,
      }),
    ]);
  });
});
