// @vitest-environment jsdom
//
// Criar categoria de dentro do formulário de produto: sem duplo toque, sem erro
// genérico quando o nome só difere em maiúscula/acento (o banco tem nome único e
// slug único), e com a palavra 'categoria' em vez de 'setor'.
import type { AdminProductFormView as FormularioDeProduto } from "@/views/admin/AdminProductFormView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const fetchProduct = vi.fn();
const addProduct = vi.fn();
const updateProduct = vi.fn();
const salvarProdutoComGrade = vi.fn();
const upsertVariants = vi.fn();
const deleteVariants = vi.fn();
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct,
    updateProduct,
    salvarProdutoComGrade,
    upsertVariants,
    deleteVariants,
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct,
  }),
}));

const addCategory = vi.fn();
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [
      { id: "cat-1", name: "Geral", slug: "geral" },
      { id: "cat-2", name: "Vestuário", slug: "vestuario" },
    ],
    addCategory,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: toastError,
    warning: vi.fn(),
    loading: vi.fn(() => "toast-1"),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

async function digitarCampo(id: string, valor: string) {
  await act(async () => {
    digitar(id, valor);
    // O campo só entrega o valor ao formulário depois de uma pausa.
    await new Promise((r) => setTimeout(r, 300));
  });
}

const botaoPorTexto = (texto: string) =>
  [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement | undefined;

describe("AdminProductFormView — criar categoria de dentro do produto", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let AdminProductFormView: typeof FormularioDeProduto;

  beforeAll(async () => {
    ({ AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    ));
  }, 30_000);

  beforeEach(() => {
    vi.clearAllMocks();
    addCategory.mockResolvedValue({ id: "cat-novo" });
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

  async function abrirNovaCategoria(onSetDirty = vi.fn()) {
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          onNavigate={vi.fn()}
          onSetDirty={onSetDirty}
        />,
      );
    });
    // Pelo caminho da lojista: toca no campo e depois em "Nova categoria".
    const campoCategoria = await vi.waitUntil(
      () => document.getElementById("product-category"),
      { timeout: 3000 },
    );
    await act(async () => campoCategoria.click());
    const novaCategoria = await vi.waitUntil(
      () => botaoPorTexto("Nova categoria"),
      {
        timeout: 3000,
      },
    );
    await act(async () => novaCategoria.click());

    // Aguarda o carregamento sob demanda dentro do ciclo de atualização do React.
    await act(async () => vi.dynamicImportSettled());
    return encontrarBotaoCriar();
  }

  const botaoCriar = () => botaoPorTexto("Criar categoria");
  const encontrarBotaoCriar = () => vi.waitUntil(botaoCriar, { timeout: 3000 });

  it("o modal fala 'categoria', não 'setor'", async () => {
    await abrirNovaCategoria();

    expect(document.body.textContent).toContain("Nova categoria");
    expect(botaoCriar()).toBeDefined();
    expect(document.body.textContent).not.toContain("Criar Setor");
    expect(document.body.textContent).not.toContain("Setor / Categoria");
  }, 15_000);

  it("nome que só difere em maiúscula ou acento avisa qual categoria já existe e não tenta criar", async () => {
    const criar = await abrirNovaCategoria();
    await digitarCampo("cat-name", "VESTUARIO");
    await act(async () => {
      criar.click();
    });

    expect(addCategory).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(String(toastError.mock.calls[0][0])).toBe(
      "Já existe uma categoria parecida: Vestuário",
    );
    // A folha continua aberta com o que ela digitou, para corrigir.
    expect(botaoCriar()).toBeDefined();
  }, 15_000);

  it("nome realmente novo cria uma vez e escolhe a categoria nova", async () => {
    const criar = await abrirNovaCategoria();
    await digitarCampo("cat-name", "Calçados");
    await act(async () => {
      criar.click();
    });

    expect(addCategory).toHaveBeenCalledTimes(1);
    expect(addCategory.mock.calls[0][0]).toMatchObject({ name: "Calçados" });
    expect(toastError).not.toHaveBeenCalled();
  }, 15_000);

  it("duplo toque rápido em 'Criar categoria' cria UMA vez só, e o botão fica desligado enquanto cria", async () => {
    let terminar: (v: unknown) => void = () => {};
    addCategory.mockReturnValue(
      new Promise((resolve) => {
        terminar = resolve;
      }),
    );
    const criar = await abrirNovaCategoria();
    await digitarCampo("cat-name", "Calçados");

    await act(async () => {
      criar.click();
      criar.click();
    });

    expect(addCategory).toHaveBeenCalledTimes(1);
    expect(botaoCriar()?.disabled).toBe(true);

    await act(async () => {
      terminar({ id: "cat-novo" });
    });
    expect(addCategory).toHaveBeenCalledTimes(1);
  }, 15_000);

  // O nome digitado na folha não entrava no aviso de alterações não salvas
  // do produto (`onSetDirty`, o sinal que o App usa para perguntar antes de
  // trocar de tela pelo menu do painel e antes de atualizar o app): sair pelo
  // menu perdia o texto sem perguntar.
  const ultimoSujo = (onSetDirty: ReturnType<typeof vi.fn>) =>
    onSetDirty.mock.calls.at(-1)?.[0];
  const perguntaNaTela = () =>
    document.querySelector<HTMLElement>('[role="alertdialog"]');
  // O formulário do produto, por baixo, também pode ter um "Cancelar".
  const naFolha = (texto: string) =>
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        "[data-folha-de-nova-categoria] button",
      ),
    ].find((b) => b.textContent?.trim() === texto);

  it("sem nada digitado na folha, o produto segue sem alteração", async () => {
    const onSetDirty = vi.fn();
    await abrirNovaCategoria(onSetDirty);
    expect(ultimoSujo(onSetDirty)).toBe(false);
  }, 15_000);

  it("nome digitado na folha (ainda no campo) conta como alteração; Continuar mantém, Descartar solta", async () => {
    const onSetDirty = vi.fn();
    await abrirNovaCategoria(onSetDirty);
    const campo = document.getElementById("cat-name") as HTMLInputElement;
    // Sem esperar o campo entregar o texto à folha (150 ms).
    await act(async () => digitar("cat-name", "Calçados"));
    expect(ultimoSujo(onSetDirty)).toBe(true);

    await act(async () => naFolha("Cancelar")!.click());
    expect(perguntaNaTela()?.textContent).toContain(
      "Descartar o que você escreveu?",
    );
    await act(async () => naFolha("Continuar editando")!.click());
    expect(campo.value).toBe("Calçados");
    expect(ultimoSujo(onSetDirty)).toBe(true);

    await act(async () => naFolha("Cancelar")!.click());
    await act(async () => naFolha("Descartar")!.click());
    expect(ultimoSujo(onSetDirty)).toBe(false);
  }, 15_000);

  it("se a criação falhar, o botão volta a funcionar para tentar de novo", async () => {
    addCategory.mockRejectedValueOnce(new Error("sem rede"));
    const criar = await abrirNovaCategoria();
    await digitarCampo("cat-name", "Calçados");
    await act(async () => {
      criar.click();
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(botaoCriar()?.disabled).toBe(false);
    const tentarDeNovo = await encontrarBotaoCriar();
    await act(async () => tentarDeNovo.click());
    expect(addCategory).toHaveBeenCalledTimes(2);
  }, 15_000);
});
