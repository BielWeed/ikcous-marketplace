// @vitest-environment jsdom
//
// O campo de preço é uma máscara de centavos: quem digita "59" lê "R$ 0,59".
// Num produto NOVO isso passava sem aviso e o produto ia para a vitrine por
// 59 centavos. Este teste prende que, ao publicar um produto novo com preço de
// venda entre R$ 0,01 e R$ 0,99, a tela pergunta "era isso mesmo?" (Corrigir /
// Manter assim) antes de gravar, e que o resto segue como sempre: preço a
// partir de R$ 1,00 grava direto, a edição de produto já salvo não pergunta, e
// uma confirmação vale uma vez para aquele preço.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";

const addProduct = vi.fn();
const updateProduct = vi.fn();
const fetchProduct = vi.fn();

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
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    isLoading: false,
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

const botaoPorTexto = (texto: string, raiz: ParentNode = document) =>
  [...raiz.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement | undefined;

const janela = () =>
  document.querySelector(
    '[data-testid="confirmar-acao"]',
  ) as HTMLElement | null;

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

describe("AdminProductFormView — produto novo com preço menor que R$ 1,00 pede confirmação", () => {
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
    addProduct.mockResolvedValue({ id: "novo-1" });
    updateProduct.mockResolvedValue(undefined);
    fetchProduct.mockResolvedValue({
      id: "p-1",
      name: "Balinha",
      description: "Sabor morango",
      price: 0.5,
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
    vi.useRealTimers();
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
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          productId={productId}
          userId="lojista-1"
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await espera(50);
    });
  }

  async function preencherProdutoNovo(centavosDigitados: string) {
    await act(async () => {
      digitar("product-name", "Balinha");
      digitar("product-description", "Sabor morango");
      digitar("product-sale-price", centavosDigitados);
      digitar("product-stock", "3");
      escolherCategoriaDoProduto("Geral");
      await espera(300);
    });
  }

  async function tocarEm(texto: string) {
    const botao = botaoPorTexto(texto);
    expect(botao).toBeDefined();
    await act(async () => {
      botao?.click();
      await espera(50);
    });
  }

  async function responder(verbo: string) {
    const botao = botaoPorTexto(verbo, janela() ?? document);
    expect(botao).toBeDefined();
    await act(async () => {
      botao?.click();
      await espera(50);
    });
  }

  it("digitou 59 (R$ 0,59): não grava, mostra o preço e diz como chegar a R$ 59,00", async () => {
    await montar();
    await preencherProdutoNovo("59");
    await tocarEm("Publicar");

    expect(addProduct).not.toHaveBeenCalled();
    expect(janela()).not.toBeNull();
    expect(janela()?.textContent).toContain(
      "O preço está R$ 0,59. Era isso mesmo? Se queria R$ 59,00, digite 5900.",
    );
    expect(botaoPorTexto("Corrigir", janela() ?? document)).toBeDefined();
    expect(botaoPorTexto("Manter assim", janela() ?? document)).toBeDefined();
  });

  it("Corrigir: fecha a pergunta, não grava e leva o foco ao campo de preço só DEPOIS de a janela sair", async () => {
    await montar();
    await preencherProdutoNovo("59");
    // O foco estava no Publicar ao abrir: é para lá que a janela o devolve ao
    // fechar, e um foco dado ao preço antes disso se perderia.
    botaoPorTexto("Publicar")?.focus();
    await tocarEm("Publicar");

    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame"],
    });
    const corrigir = botaoPorTexto("Corrigir", janela() ?? document);
    expect(corrigir).toBeDefined();
    await act(async () => {
      corrigir?.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(janela()).toBeNull();
    expect(addProduct).not.toHaveBeenCalled();
    expect(document.activeElement?.id).not.toBe("product-sale-price");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(document.activeElement?.id).toBe("product-sale-price");
  });

  it("Manter assim: grava o produto com o preço de R$ 0,59", async () => {
    await montar();
    await preencherProdutoNovo("59");
    await tocarEm("Publicar");
    await responder("Manter assim");

    expect(addProduct).toHaveBeenCalledTimes(1);
    expect((addProduct.mock.calls[0]?.[0] as { price: number }).price).toBe(
      0.59,
    );
  });

  it("confirmou uma vez e o salvar falhou: tocar em Publicar de novo não pergunta outra vez", async () => {
    addProduct.mockRejectedValueOnce(new Error("sem rede"));
    await montar();
    await preencherProdutoNovo("59");
    await tocarEm("Publicar");
    await responder("Manter assim");
    expect(addProduct).toHaveBeenCalledTimes(1);

    await tocarEm("Publicar");
    expect(janela()).toBeNull();
    expect(addProduct).toHaveBeenCalledTimes(2);
  });

  it("confirmou R$ 0,59, o salvar falhou e ela trocou para R$ 0,49: pergunta de novo", async () => {
    addProduct.mockRejectedValueOnce(new Error("sem rede"));
    await montar();
    await preencherProdutoNovo("59");
    await tocarEm("Publicar");
    await responder("Manter assim");
    expect(addProduct).toHaveBeenCalledTimes(1);

    await act(async () => {
      digitar("product-sale-price", "49");
      await espera(300);
    });
    await tocarEm("Publicar");

    expect(janela()?.textContent).toContain("O preço está R$ 0,49.");
    expect(addProduct).toHaveBeenCalledTimes(1);
  });

  it("Corrigir não conta como confirmação: o próximo Publicar pergunta de novo", async () => {
    await montar();
    await preencherProdutoNovo("59");
    await tocarEm("Publicar");
    await responder("Corrigir");
    await tocarEm("Publicar");

    expect(janela()).not.toBeNull();
    expect(addProduct).not.toHaveBeenCalled();
  });

  it("corrigiu para R$ 59,00 (5900): grava direto, sem pergunta", async () => {
    await montar();
    await preencherProdutoNovo("5900");
    await tocarEm("Publicar");

    expect(janela()).toBeNull();
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect((addProduct.mock.calls[0]?.[0] as { price: number }).price).toBe(59);
  });

  it("R$ 1,00 exato grava direto: o aviso é só para menos de um real", async () => {
    await montar();
    await preencherProdutoNovo("100");
    await tocarEm("Publicar");

    expect(janela()).toBeNull();
    expect(addProduct).toHaveBeenCalledTimes(1);
  });

  it("R$ 0,99 pergunta: é o maior preço abaixo de um real", async () => {
    await montar();
    await preencherProdutoNovo("99");
    await tocarEm("Publicar");

    expect(janela()?.textContent).toContain("O preço está R$ 0,99.");
    expect(addProduct).not.toHaveBeenCalled();
  });

  it("produto já salvo com preço de R$ 0,50: salvar alterações não pergunta", async () => {
    await montar("p-1");
    await act(async () => {
      digitar("product-stock", "7");
      await espera(300);
    });
    await tocarEm("Salvar alterações");

    expect(janela()).toBeNull();
    expect(updateProduct).toHaveBeenCalledTimes(1);
  });
});
