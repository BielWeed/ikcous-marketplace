// @vitest-environment jsdom
//
// `handleSubmit` protegido por `useRef` síncrono (Achado #2):
// Dois disparos síncronos no mesmo tick (duplo clique antes do re-render, ou
// submit do <form> + clique no botão no mesmo `act`) só podem iniciar UMA
// gravação. Em qualquer erro ou recusa (preço baixo / troca de conta), a trava
// solta e permite nova tentativa; em sucesso, permanece travada até o unmount.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";

const addProduct = vi.fn();
const updateProduct = vi.fn();
const salvarProdutoComGrade = vi.fn();
const fetchProduct = vi.fn();
const rpcDoSupabase = vi.fn();
const toastError = vi.fn();
const onNavigate = vi.fn();
const onSetDirty = vi.fn();

const sessao = vi.hoisted(() => ({
  user: { id: "lojista-1" } as { id: string } | null,
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    idDaContaViva: () => sessao.user?.id,
    addProduct,
    updateProduct,
    salvarProdutoComGrade,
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
    error: toastError,
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const livre = {
  data: {
    encontrado: false,
    origem: null,
    codigo: "",
    produto: null,
    variante: null,
    preco: null,
    estoque: null,
    variacoes: [],
  },
  error: null,
};

const produtoBase = {
  id: "prod-1",
  name: "Camiseta",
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

const espera = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

function digitar(id: string, valor: string) {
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

function botaoDaBarra(texto: string): HTMLButtonElement {
  const barra = document.querySelector<HTMLElement>(
    '[aria-label="Ações do produto"]',
  );
  const botao = [...(barra?.querySelectorAll("button") ?? [])].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
  if (!botao) throw new Error(`Botão "${texto}" não encontrado na barra.`);
  return botao;
}

function botaoPorTexto(texto: string, raiz: ParentNode = document) {
  return [...raiz.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement | undefined;
}

const janelaConfirmacao = () =>
  document.querySelector(
    '[data-testid="confirmar-acao"]',
  ) as HTMLElement | null;

describe("AdminProductFormView — trava síncrona de handleSubmit no mesmo tick", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    sessao.user = { id: "lojista-1" };
    rpcDoSupabase.mockResolvedValue(livre);
    addProduct.mockResolvedValue({ id: "novo-1" });
    updateProduct.mockResolvedValue(produtoBase);
    salvarProdutoComGrade.mockResolvedValue({
      produto: produtoBase,
      recusadas: [],
    });
    fetchProduct.mockResolvedValue(produtoBase);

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
    document.body.append(hospedeiro);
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
          userId="lojista-1"
          productId={productId}
          onNavigate={onNavigate}
          onSetDirty={onSetDirty}
        />,
      );
    });
    if (productId) {
      await act(async () => {
        await espera(50);
      });
    }
  }

  async function preencherNovo(centavos = "1000") {
    await act(async () => {
      digitar("product-name", "Caneca");
      digitar("product-description", "Porcelana");
      digitar("product-sale-price", centavos);
      digitar("product-stock", "5");
      escolherCategoriaDoProduto("Geral");
      await espera(300);
    });
  }

  it("duplo clique síncrono no mesmo act em Publicar chama addProduct apenas 1 vez", async () => {
    let resolver!: (valor: { id: string }) => void;
    addProduct.mockReturnValue(
      new Promise<{ id: string }>((r) => {
        resolver = r;
      }),
    );

    await montar();
    await preencherNovo();

    const publicar = botaoDaBarra("Publicar");
    expect(publicar.disabled).toBe(false);

    await act(async () => {
      publicar.click();
      publicar.click();
    });

    expect(addProduct).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver({ id: "novo-1" });
      await espera(20);
    });

    // Na janela "Salvo" (salvouComSucesso = true), submit sintético no form segue bloqueado.
    const form = hospedeiro.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await espera(20);
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
  });

  it("submit do form + clique no botão no mesmo act na edição chama updateProduct apenas 1 vez", async () => {
    let resolver!: (valor: typeof produtoBase) => void;
    updateProduct.mockReturnValue(
      new Promise<typeof produtoBase>((r) => {
        resolver = r;
      }),
    );

    await montar("prod-1");
    await act(async () => {
      digitar("product-name", "Camiseta atualizada");
      await espera(300);
    });

    const form = hospedeiro.querySelector("form")!;
    const salvar = botaoDaBarra("Salvar alterações");
    expect(salvar.disabled).toBe(false);

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      salvar.click();
    });

    expect(updateProduct).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver({ ...produtoBase, name: "Camiseta atualizada" });
      await espera(20);
    });
    expect(updateProduct).toHaveBeenCalledTimes(1);
  });

  it("após erro na gravação, a ref solta e permite nova tentativa", async () => {
    addProduct
      .mockRejectedValueOnce(new Error("Falha temporária"))
      .mockResolvedValueOnce({ id: "novo-1" });

    await montar();
    await preencherNovo();

    const publicar = botaoDaBarra("Publicar");
    await act(async () => {
      publicar.click();
      publicar.click();
      await espera(20);
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(publicar.disabled).toBe(false);

    await act(async () => {
      publicar.click();
      await espera(20);
    });
    expect(addProduct).toHaveBeenCalledTimes(2);
    expect(publicar.textContent).toContain("Salvo");
  });

  it("após recusar confirmarPrecoBaixo (Corrigir), a ref solta e permite nova tentativa", async () => {
    await montar();
    await preencherNovo("59");

    const publicar = botaoDaBarra("Publicar");
    await act(async () => {
      publicar.click();
      publicar.click();
      await espera(20);
    });
    expect(addProduct).not.toHaveBeenCalled();
    expect(janelaConfirmacao()).not.toBeNull();

    await act(async () => {
      botaoPorTexto("Corrigir", janelaConfirmacao()!)!.click();
      await espera(20);
    });
    expect(janelaConfirmacao()).toBeNull();
    expect(publicar.disabled).toBe(false);

    await act(async () => {
      publicar.click();
      await espera(20);
    });
    expect(janelaConfirmacao()).not.toBeNull();

    await act(async () => {
      botaoPorTexto("Manter assim", janelaConfirmacao()!)!.click();
      await espera(20);
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
  });

  it("após troca de conta durante a conferência, a ref solta e permite salvar na conta atual", async () => {
    let liberarRpc!: (resp: typeof livre) => void;
    fetchProduct.mockResolvedValue({
      ...produtoBase,
      codigoBarras: "7890000000001",
    });
    await montar("prod-1");

    await act(async () => {
      digitar("product-name", "Camiseta com código");
      await espera(300);
    });

    rpcDoSupabase.mockReset();
    rpcDoSupabase.mockImplementation(
      () =>
        new Promise<typeof livre>((resolve) => {
          liberarRpc = resolve;
        }),
    );

    const salvar = botaoDaBarra("Salvar alterações");
    await act(async () => {
      salvar.click();
      salvar.click();
      await espera(20);
    });
    expect(rpcDoSupabase).toHaveBeenCalledTimes(1);

    sessao.user = { id: "lojista-2" };
    await act(async () => {
      liberarRpc(livre);
      await espera(20);
    });
    expect(updateProduct).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(
      expect.stringMatching(/conta do painel mudou/i),
    );
    expect(salvar.disabled).toBe(false);

    rpcDoSupabase.mockResolvedValue(livre);
    await act(async () => {
      salvar.click();
      await espera(20);
    });
    expect(updateProduct).toHaveBeenCalledTimes(1);
  });

  it("early return de validação síncrona não prende a ref", async () => {
    await montar();
    const form = hospedeiro.querySelector("form")!;

    // Submit com nome vazio dispara early return síncrono antes da trava.
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await espera(20);
    });
    expect(addProduct).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Escreva o nome do produto.");

    await preencherNovo();
    await act(async () => {
      botaoDaBarra("Publicar").click();
      await espera(20);
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
  });
});
