// @vitest-environment jsdom
//
// Regressão (achado #3): ao publicar produto novo com variações em rede fraca,
// se a ativação final (`ativo: true`) estoura o prazo ou falha, `addProduct`
// devolve `ativacaoNaoConfirmada`. Antes, o formulário mostrava o toast
// orientando a ligar "Aparece na loja" na ficha e dava `return` SEM chamar
// `abrirEdicao()`, deixando a lojista presa em "Novo produto" onde o botão
// "Publicar" só passa a responder "Este produto já foi criado".
//
// Agora o ramo `ativacaoNaoConfirmada` abre a edição do produto recém-criado
// automaticamente (guardado por montagem + conta viva), mantendo o botão
// "Tentar de novo" sem duplicar a navegação.
import { chaveDoRascunhoDoProduto } from "@/lib/rascunho-do-produto";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";

const mocks = vi.hoisted(() => ({
  addProduct: vi.fn(),
  updateProduct: vi.fn(),
  upsertVariants: vi.fn(),
  uploadProductImages: vi.fn(),
  rpc: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
  fetchProduct: vi.fn(),
  contaViva: "u-teste" as string | undefined,
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    idDaContaViva: () => mocks.contaViva,
    addProduct: mocks.addProduct,
    updateProduct: mocks.updateProduct,
    upsertVariants: mocks.upsertVariants,
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: mocks.uploadProductImages,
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
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: mocks.rpc } }));

vi.mock("sonner", () => ({
  toast: {
    info: mocks.toastInfo,
    success: mocks.toastSuccess,
    error: mocks.toastError,
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function botaoPorTexto(texto: string) {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function digitarTextarea(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(
    globalThis.HTMLTextAreaElement.prototype,
    "value",
  )?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AdminProductFormView — ativação final não confirmada abre a edição automaticamente", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let desmontada: boolean;
  let armazem: Map<string, string>;
  let onNavigate: Mock<
    (view: string, id?: string, bypassDirtyCheck?: boolean) => void
  >;

  beforeEach(() => {
    vi.clearAllMocks();
    desmontada = false;
    mocks.contaViva = "u-teste";
    mocks.addProduct.mockResolvedValue({ id: "novo-1" });
    mocks.updateProduct.mockResolvedValue({ id: "p-1" });
    mocks.upsertVariants.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({
      data: { encontrado: false },
      error: null,
    });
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
    onNavigate = vi.fn();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    if (!desmontada) {
      act(() => {
        raiz.unmount();
      });
    }
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarPreenchido() {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="u-teste"
          onNavigate={onNavigate}
          onSetDirty={vi.fn()}
        />,
      );
    });
    await act(async () => {
      digitar("product-name", "Camiseta");
      digitarTextarea("product-description", "Algodão");
      digitar("product-sale-price", "5000");
      digitar("product-stock", "3");
      escolherCategoriaDoProduto("Geral");
      await new Promise((r) => setTimeout(r, 300));
    });
  }

  const botaoPublicar = () => botaoPorTexto("Publicar") as HTMLButtonElement;

  it("prazo/5xx na ativação final (semResposta: true) abre a edição imediatamente, sem depender do botão do toast", async () => {
    await montarPreenchido();
    mocks.addProduct.mockResolvedValueOnce({
      id: "p-1",
      isActive: false,
      ativacaoNaoConfirmada: { semResposta: true },
    });

    await act(async () => {
      botaoPublicar().click();
      await new Promise((r) => setTimeout(r, 0));
    });

    // Sem tocar no botão do toast, a lojista já é levada à edição da ficha.
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(
      "admin-product-form",
      "p-1",
      true,
    );
    expect(botaoPorTexto("Salvo")).toBeUndefined();
    expect(mocks.addProduct).toHaveBeenCalledTimes(1);

    const [mensagem, opcoes] = mocks.toastError.mock.calls.at(-1) ?? [];
    expect(mensagem).toMatch(/não confirmou/i);
    expect(opcoes?.description).toContain('Na ficha, ligue "Aparece na loja"');
    expect(opcoes?.action?.label).toBe("Tentar de novo");

    // Rascunho movido da chave de produto novo para a chave de edição de p-1.
    const chaveNovo = chaveDoRascunhoDoProduto("u-teste");
    const chaveEdicao = chaveDoRascunhoDoProduto("u-teste", "p-1");
    expect(chaveNovo).not.toBeNull();
    expect(chaveEdicao).not.toBeNull();
    expect(armazem.has(chaveNovo!)).toBe(false);
    expect(armazem.has(chaveEdicao!)).toBe(true);

    // Clicar em "Tentar de novo" depois não repete a navegação.
    await act(async () => opcoes.action.onClick());
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(
      "admin-product-form",
      "p-1",
      true,
    );
  });

  it("ativação final recusada (semResposta: false) também abre a edição automaticamente", async () => {
    await montarPreenchido();
    mocks.addProduct.mockResolvedValueOnce({
      id: "p-2",
      isActive: false,
      ativacaoNaoConfirmada: { semResposta: false },
    });

    await act(async () => {
      botaoPublicar().click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(
      "admin-product-form",
      "p-2",
      true,
    );
    const [mensagem] = mocks.toastError.mock.calls.at(-1) ?? [];
    expect(mensagem).toMatch(/desligado/i);
  });

  it("se a conta mudar durante o addProduct, não abre a edição na conta errada", async () => {
    let resolver!: (valor: unknown) => void;
    mocks.addProduct.mockReturnValueOnce(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );
    await montarPreenchido();

    await act(async () => {
      botaoPublicar().click();
      await new Promise((r) => setTimeout(r, 0));
    });

    mocks.contaViva = "outra-conta";
    await act(async () => {
      resolver({
        id: "p-3",
        isActive: false,
        ativacaoNaoConfirmada: { semResposta: true },
      });
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(onNavigate).not.toHaveBeenCalled();
    const [, opcoes] = mocks.toastError.mock.calls.at(-1) ?? [];
    await act(async () => opcoes?.action?.onClick());
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("se a tela desmontar durante o addProduct, não chama onNavigate ao voltar a resposta", async () => {
    let resolver!: (valor: unknown) => void;
    mocks.addProduct.mockReturnValueOnce(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );
    await montarPreenchido();

    await act(async () => {
      botaoPublicar().click();
      await new Promise((r) => setTimeout(r, 0));
    });

    act(() => {
      raiz.unmount();
    });
    desmontada = true;

    await act(async () => {
      resolver({
        id: "p-4",
        isActive: false,
        ativacaoNaoConfirmada: { semResposta: true },
      });
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(onNavigate).not.toHaveBeenCalled();
  });
});
