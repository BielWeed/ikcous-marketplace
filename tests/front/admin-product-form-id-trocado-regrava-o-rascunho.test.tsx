// @vitest-environment jsdom
//
// "Novo produto": quando o cadastro descobre que o ID guardado no rascunho era
// de outra ficha (apagada ou de outro produto) e troca por um novo
// (use-products-id-velho-do-formulario-nao-e-a-mesma-criacao), a TELA precisa
// guardar o ID novo no rascunho ANTES de a nova tentativa terminar. Se a
// resposta dessa tentativa se perder, o F5 traz o ID certo de volta e Publicar
// reconhece a gravação em vez de criar outra, e nunca volta ao ID velho.
import {
  MENSAGEM_PRODUTO_NOVO_SEM_RESPOSTA,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { serializarRascunhoDoProduto } from "@/lib/rascunho-do-produto";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";

const addProduct = vi.fn();
const onNavigate = vi.fn();
const onSetDirty = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct,
    updateProduct: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct: vi.fn(),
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
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CHAVE_NOVO = "ikcous_product_form_draft:lojista-1";
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID_VELHO = "11111111-2222-4333-8444-555555555555";
const ID_NOVO = "99999999-8888-4777-8666-555555555555";

function digitarInput(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function digitarTextarea(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const botaoDaBarra = (texto: string) =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Ações do produto"] button',
    ),
  ].find((b) => b.textContent?.includes(texto));

describe("AdminProductFormView: ID trocado pelo cadastro vai para o rascunho", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    addProduct.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    armazem = new Map();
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
    vi.useRealTimers();
  });

  async function montar() {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          productId={undefined}
          onNavigate={onNavigate}
          onSetDirty={onSetDirty}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function clicarPublicar() {
    await act(async () => {
      botaoDaBarra("Publicar")!.click();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("rascunho com ID velho: o cadastro troca o ID e a tela regrava o rascunho com o novo; o próximo Publicar usa o novo", async () => {
    armazem.set(
      CHAVE_NOVO,
      serializarRascunhoDoProduto({
        name: "Camisa Linho",
        description: "Descrição",
        price: "10.00",
        stock: "5",
        category: "Geral",
        images: [],
        variants: [],
        idDoFormulario: ID_VELHO,
      }),
    );
    addProduct
      .mockImplementationOnce(async (_dados, opcoes) => {
        expect(opcoes?.idDoFormulario).toBe(ID_VELHO);
        expect(typeof opcoes?.aoTrocarOIdDoFormulario).toBe("function");
        // O cadastro avisa a troca e a resposta da nova tentativa se perde.
        opcoes.aoTrocarOIdDoFormulario(ID_NOVO);
        throw erroDeConsultaSemResposta(MENSAGEM_PRODUTO_NOVO_SEM_RESPOSTA);
      })
      .mockImplementationOnce(async (_dados, opcoes) => ({
        id: opcoes?.idDoFormulario,
        name: "Camisa Linho",
        recuperadoAposConflito: true,
      }));

    await montar();
    expect(
      (document.getElementById("product-name") as HTMLInputElement).value,
    ).toBe("Camisa Linho");

    await clicarPublicar();
    expect(addProduct).toHaveBeenCalledTimes(1);

    // O rascunho ficou com o ID NOVO (e o conteúdo dela intacto).
    const guardado = JSON.parse(armazem.get(CHAVE_NOVO)!);
    expect(guardado.idDoFormulario).toBe(ID_NOVO);
    expect(guardado.name).toBe("Camisa Linho");

    // Com o tempo, o salvamento automático também não volta ao ID velho.
    await act(async () => {
      digitarInput("product-name", "Camisa Linho Branca");
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(JSON.parse(armazem.get(CHAVE_NOVO)!).idDoFormulario).toBe(ID_NOVO);

    await clicarPublicar();
    expect(addProduct).toHaveBeenCalledTimes(2);
    expect(addProduct.mock.calls[1][1]?.idDoFormulario).toBe(ID_NOVO);
  });

  it("fluxo normal (rascunho sem troca) segue igual: ID gerado, sucesso limpa o rascunho", async () => {
    addProduct.mockImplementation(async (_dados, opcoes) => ({
      id: opcoes?.idDoFormulario,
      name: "Produto Teste",
    }));
    await montar();
    await act(async () => {
      digitarInput("product-name", "Produto Teste");
      digitarTextarea("product-description", "Descrição de teste");
      digitarInput("product-sale-price", "1000");
      digitarInput("product-stock", "5");
      escolherCategoriaDoProduto("Geral");
      await vi.advanceTimersByTimeAsync(300);
    });
    await clicarPublicar();

    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(addProduct.mock.calls[0][1]?.idDoFormulario).toMatch(UUID_V4);
    expect(armazem.has(CHAVE_NOVO)).toBe(false);
  });
});
