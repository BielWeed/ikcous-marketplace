// @vitest-environment jsdom
//
// Foto enviada no formulário de produto e ainda não salva FICA no
// armazenamento quando sai do formulário (excluída ou recortada antes de
// salvar, rascunho descartado, "Descartar e Sair"). Apagá-la ali não é seguro:
// a chave do rascunho é a mesma em todas as abas do aparelho, a outra aba
// recupera o mesmo rascunho sozinha e publica o produto com essa foto -- que
// já não existiria mais. Foto que sobra no armazenamento é inofensiva; foto
// apagada em uso não volta. A limpeza fica para uma varredura segura no
// servidor.
//
// Storage é DUBLÊ (nada fala com o Supabase de verdade). O controle no fim
// prova que o dublê pega um `remove` de verdade -- sem ele, "não chamou" não
// provaria nada.
import { descartarFotosDoProduto } from "@/lib/descartar-fotos-do-produto";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addProduct: vi.fn(),
  fetchProduct: vi.fn(),
  updateProduct: vi.fn(),
  uploadProductImages: vi.fn(),
  rpc: vi.fn(),
  storageRemove: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: mocks.addProduct,
    updateProduct: mocks.updateProduct,
    upsertVariants: vi.fn(),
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

/** Dublê do banco: qualquer consulta devolve lista vazia. */
function consulta() {
  const construtor = {
    select: () => construtor,
    in: () => construtor,
    eq: () => construtor,
    filter: () => construtor,
    // biome-ignore lint/suspicious/noThenProperty: dublê de builder "thenable" do PostgREST.
    then: (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok),
  };
  return construtor;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: () => consulta(),
    storage: { from: () => ({ remove: mocks.storageRemove }) },
  },
}));

vi.mock("@/components/ui/custom/ImageAdjuster", () => ({
  ImageAdjuster: ({ onConfirm }: { onConfirm: (blob: Blob) => void }) => (
    <button
      type="button"
      data-testid="confirmar-recorte"
      onClick={() => onConfirm(new Blob(["recorte"], { type: "image/webp" }))}
    >
      Confirmar recorte
    </button>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    info: mocks.toastInfo,
    success: mocks.toastSuccess,
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const BASE = "https://loja.supabase.co/storage/v1/object/public/products/";
const NOME_1 = "11111111-1111-4111-8111-aaaaaaaaaaaa.jpg";
const NOME_2 = "22222222-2222-4222-8222-bbbbbbbbbbbb.jpg";
const NOME_REC = "33333333-3333-4333-8333-cccccccccccc.webp";
const FOTO_1 = `${BASE}${NOME_1}`;
const FOTO_2 = `${BASE}${NOME_2}`;
const FOTO_REC = `${BASE}${NOME_REC}`;
const USUARIO = "u1";
const CHAVE_NOVO = `ikcous_product_form_draft:${USUARIO}`;

function escolherFotos(arquivos: File[]) {
  const input = document.getElementById(
    "product-image-upload",
  ) as HTMLInputElement;
  Object.defineProperty(input, "files", {
    value: arquivos,
    configurable: true,
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const foto = (nome: string) =>
  new File(["x"], nome, { type: "image/jpeg", lastModified: 1 });

const esperar = (ms = 0) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const drenar = () =>
  act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });

const clicar = (seletor: string) =>
  act(async () => {
    const botao = document.querySelector<HTMLButtonElement>(seletor);
    if (!botao) throw new Error(`"${seletor}" não está na tela.`);
    botao.click();
  });

describe("AdminProductFormView — foto não salva fica no armazenamento até haver limpeza segura", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", "https://loja.supabase.co");
    mocks.uploadProductImages.mockReset();
    mocks.addProduct.mockResolvedValue({ id: "novo-1", images: [FOTO_1] });
    mocks.rpc.mockResolvedValue({ data: { encontrado: false }, error: null });
    mocks.storageRemove.mockResolvedValue({ data: [], error: null });
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      get length() {
        return armazem.size;
      },
      key: (i: number) => [...armazem.keys()].at(i) ?? null,
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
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
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function montar(props: Record<string, unknown> = {}) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
          {...props}
        />,
      );
    });
    await esperar();
  }

  async function montarComFoto(props: Record<string, unknown> = {}) {
    await montar(props);
    mocks.uploadProductImages.mockResolvedValueOnce([FOTO_1]);
    await act(async () => {
      escolherFotos([foto("a.jpg")]);
    });
    await drenar();
    expect(document.querySelector(`img[src="${FOTO_1}"]`)).not.toBeNull();
  }

  it("excluir a foto recém-enviada (antes de salvar) não a apaga do armazenamento", async () => {
    await montarComFoto();
    await clicar('button[title="Excluir"]');
    await drenar();
    expect(document.querySelector(`img[src="${FOTO_1}"]`)).toBeNull();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it("recortar a foto recém-enviada não apaga a de antes", async () => {
    await montarComFoto();
    mocks.uploadProductImages.mockResolvedValueOnce([FOTO_REC]);
    await clicar('button[title="Ajustar e Cortar"]');
    await clicar('[data-testid="confirmar-recorte"]');
    await drenar();
    expect(document.querySelector(`img[src="${FOTO_REC}"]`)).not.toBeNull();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it('"Descartar e Sair" (o rascunho some e a tela fecha) não apaga a foto enviada', async () => {
    await montarComFoto({ userId: USUARIO });
    await esperar(1100); // salvamento automático grava o rascunho
    expect(armazem.get(CHAVE_NOVO)).toContain(FOTO_1);
    armazem.delete(CHAVE_NOVO); // o que o App faz no "Descartar e Sair"
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await drenar();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it("produto novo: Descartar o rascunho recuperado não apaga as fotos dele", async () => {
    armazem.set(
      CHAVE_NOVO,
      JSON.stringify({ name: "Rascunho", images: [FOTO_1, FOTO_2] }),
    );
    await montar({ userId: USUARIO });
    const chamada = mocks.toastSuccess.mock.calls.find(
      (c) => c[0] === "Rascunho recuperado automaticamente!",
    );
    if (!chamada) throw new Error("O aviso do rascunho não apareceu.");
    await act(async () => {
      chamada[1].action.onClick();
    });
    await drenar();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it("edição: Descartar o rascunho não apaga a foto que só o rascunho tem", async () => {
    mocks.fetchProduct.mockResolvedValue({
      id: "p-1",
      name: "Produto",
      description: "Desc",
      price: 100,
      costPrice: 50,
      originalPrice: null,
      stock: 10,
      category: "Geral",
      images: [FOTO_2],
      freeShipping: false,
      isBestseller: false,
      isActive: true,
      metaTitle: "",
      metaDescription: "",
      sku: "",
      variants: [],
      weightKg: null,
      widthCm: null,
      heightCm: null,
      lengthCm: null,
    });
    armazem.set(
      `ikcous_product_form_draft_edit_p-1:${USUARIO}`,
      JSON.stringify({ images: [FOTO_2, FOTO_1] }),
    );
    await montar({ userId: USUARIO, productId: "p-1" });
    await drenar();
    const chamada = mocks.toastInfo.mock.calls.find(
      (c) => c[0] === "Rascunho não salvo encontrado para este produto",
    );
    if (!chamada) throw new Error("O aviso do rascunho não apareceu.");
    await act(async () => {
      chamada[1].cancel.props.onClick();
    });
    await drenar();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it("controle: o dublê do armazenamento pega um apagar de verdade", async () => {
    // O mesmo caminho (`@/lib/supabase` -> storage.from().remove) que o
    // formulário usaria. Se o dublê não o pegasse, os "não chamou" acima
    // passariam mesmo com a foto sendo apagada.
    await descartarFotosDoProduto([FOTO_1]);
    expect(mocks.storageRemove).toHaveBeenCalledWith([NOME_1]);
  });
});
