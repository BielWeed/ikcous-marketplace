// @vitest-environment jsdom
//
// A lojista abre "Novo produto" no celular e escolhe a categoria "Cama". No
// computador ela renomeia ou apaga "Cama". A lista de categorias do celular se
// atualiza sozinha (tempo real), mas o campo do formulário continua "Cama": ao
// salvar, o produto seria gravado com uma categoria que não existe mais e some
// de todos os filtros da vitrine, sem aviso. Este teste prende que o Salvar
// confere a categoria contra a lista ATUAL: se sumiu, não grava, diz o motivo e
// esvazia o campo; se ainda existe, grava como sempre.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  categoriaMostradaNoCampo,
  escolherCategoriaDoProduto,
} from "./helpers/escolher-categoria-do-produto";

const addProduct = vi.fn();
const updateProduct = vi.fn();
const fetchProduct = vi.fn();
const { categoriasDoBanco } = vi.hoisted(() => ({
  categoriasDoBanco: {
    lista: [] as Array<{ id: string; name: string; slug: string }>,
    carregando: false,
  },
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct,
    updateProduct,
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct,
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: categoriasDoBanco.lista,
    isLoading: categoriasDoBanco.carregando,
    addCategory: vi.fn(),
    renameCategory: vi.fn(),
    deleteCategory: vi.fn(),
    setCategoryActive: vi.fn(),
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) },
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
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

const espera = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

const botaoPorTexto = (texto: string) =>
  [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement | undefined;

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as
    | HTMLInputElement
    | HTMLTextAreaElement
    | null;
  if (!el) throw new Error(`Campo "${id}" não está na tela.`);
  const proto =
    el instanceof globalThis.HTMLTextAreaElement
      ? globalThis.HTMLTextAreaElement.prototype
      : globalThis.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AdminProductFormView — categoria apagada em outro aparelho não é gravada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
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
    categoriasDoBanco.lista = [
      { id: "cat-1", name: "Geral", slug: "geral" },
      { id: "cat-2", name: "Cama", slug: "cama" },
    ];
    categoriasDoBanco.carregando = false;
    addProduct.mockResolvedValue({ id: "novo-1" });
    updateProduct.mockResolvedValue(undefined);
    fetchProduct.mockResolvedValue({
      id: "p-1",
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      stock: 5,
      sold: 0,
      category: "Geral",
      images: ["https://cdn.exemplo.com/products/foto.jpg"],
      freeShipping: false,
      isBestseller: false,
      isActive: true,
      variants: [],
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

  async function montar(productId?: string) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    const desenhar = () =>
      raiz.render(
        <AdminProductFormView
          productId={productId}
          userId="lojista-1"
          onNavigate={vi.fn()}
          // função nova a cada chamada: o formulário é React.memo e precisa
          // reler a lista de categorias
          onSetDirty={vi.fn()}
        />,
      );
    await act(async () => {
      desenhar();
    });
    await act(async () => {
      await espera(50);
    });
    return desenhar;
  }

  async function preencherProdutoNovoComCategoria(nome: string) {
    await act(async () => {
      digitar("product-name", "Lençol");
      digitar("product-description", "Algodão egípcio");
      digitar("product-sale-price", "5000");
      digitar("product-stock", "3");
      escolherCategoriaDoProduto(nome);
      await espera(300);
    });
  }

  async function tocarEmSalvar(texto: string) {
    const botao = botaoPorTexto(texto);
    expect(botao).toBeDefined();
    await act(async () => {
      botao?.click();
      await espera(50);
    });
  }

  it("controle: categoria que ainda existe é gravada como sempre", async () => {
    await montar();
    await preencherProdutoNovoComCategoria("Cama");
    await tocarEmSalvar("Publicar");
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(
      (addProduct.mock.calls[0]?.[0] as { category: string }).category,
    ).toBe("Cama");
  });

  it("produto novo: a categoria escolhida sumiu da lista ao salvar, nada é gravado e o campo esvazia", async () => {
    const desenhar = await montar();
    await preencherProdutoNovoComCategoria("Cama");

    // Outro aparelho apagou "Cama": a lista da tela chega sem ela (tempo real).
    await act(async () => {
      categoriasDoBanco.lista = [{ id: "cat-1", name: "Geral", slug: "geral" }];
      desenhar();
      await espera(50);
    });

    await tocarEmSalvar("Publicar");

    expect(addProduct).not.toHaveBeenCalled();
    const { toast } = await import("sonner");
    expect(toast.error).toHaveBeenCalledWith(
      "A categoria “Cama” foi alterada em outro aparelho. Escolha a categoria de novo.",
    );
    expect(categoriaMostradaNoCampo()).toBe("Escolher categoria");
  });

  it("lista de categorias ainda chegando: não afirma nada e grava como sempre", async () => {
    const desenhar = await montar();
    await preencherProdutoNovoComCategoria("Cama");
    await act(async () => {
      categoriasDoBanco.lista = [];
      categoriasDoBanco.carregando = true;
      desenhar();
      await espera(50);
    });
    await tocarEmSalvar("Publicar");
    expect(addProduct).toHaveBeenCalledTimes(1);
  });

  it("edição sem mexer na categoria: não confere, grava como sempre", async () => {
    const desenhar = await montar("p-1");
    await act(async () => {
      // outro aparelho renomeou "Geral"; o produto salvo já mudou no banco
      categoriasDoBanco.lista = [
        { id: "cat-1", name: "Geral e Mais", slug: "geral-e-mais" },
      ];
      desenhar();
      digitar("product-sale-price", "6000");
      await espera(300);
    });
    await tocarEmSalvar("Salvar alterações");
    expect(updateProduct).toHaveBeenCalledTimes(1);
    expect(
      (updateProduct.mock.calls[0]?.[1] as { category?: string }).category,
    ).toBeUndefined();
  });
});
