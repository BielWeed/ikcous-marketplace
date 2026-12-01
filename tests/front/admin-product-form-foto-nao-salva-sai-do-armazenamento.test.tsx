// @vitest-environment jsdom
//
// Foto enviada no formulário de produto e NUNCA salva ficava no armazenamento
// para sempre (original + 3 cópias reduzidas, pagas por loja): a lojista tira a
// foto antes de salvar, recorta, descarta o rascunho ou sai com "Descartar e
// Sair". Agora a foto que sai do formulário sem ter sido salva é apagada -- e
// só se nenhum rascunho do aparelho nem nada salvo no banco a usa.
//
// Storage e banco são DUBLÊS (nada fala com o Supabase de verdade). O teste-
// chave de segurança: a foto que JÁ está em outro produto salvo NÃO é apagada.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";

type Linha = Record<string, unknown>;
// Map em vez de indexar o objeto com chave variável (regra de lint).
const celula = (l: Linha, coluna: string) =>
  new Map(Object.entries(l)).get(coluna);

const mocks = vi.hoisted(() => ({
  addProduct: vi.fn(),
  fetchProduct: vi.fn(),
  updateProduct: vi.fn(),
  uploadProductImages: vi.fn(),
  rpc: vi.fn(),
  storageRemove: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  tabelas: new Map<string, Linha[]>(),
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

/** Dublê do banco: `select` + `in`/`filter(ov)` sobre linhas em memória. */
function consulta(tabela: string) {
  const filtros: Array<(l: Linha) => boolean> = [];
  const construtor = {
    select: () => construtor,
    in: (coluna: string, valores: string[]) => {
      filtros.push((l) => valores.includes(celula(l, coluna) as string));
      return construtor;
    },
    filter: (coluna: string, _op: string, literal: string) => {
      const valores = JSON.parse(`[${literal.slice(1, -1)}]`) as string[];
      filtros.push(
        (l) =>
          Array.isArray(celula(l, coluna)) &&
          (celula(l, coluna) as string[]).some((v) => valores.includes(v)),
      );
      return construtor;
    },
    // biome-ignore lint/suspicious/noThenProperty: dublê de builder "thenable" do PostgREST.
    then: (ok: (v: unknown) => unknown) =>
      Promise.resolve({
        data: (mocks.tabelas.get(tabela) ?? []).filter((l) =>
          filtros.every((f) => f(l)),
        ),
        error: null,
      }).then(ok),
  };
  return construtor;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: (tabela: string) => consulta(tabela),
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

const apagados = () => mocks.storageRemove.mock.calls.flatMap((c) => c[0]);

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

describe("AdminProductFormView — foto que ninguém salvou não fica ocupando espaço", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", "https://loja.supabase.co");
    mocks.uploadProductImages.mockReset();
    mocks.tabelas.clear();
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

  it("excluir a foto recém-enviada (antes de salvar) a apaga do armazenamento", async () => {
    await montarComFoto();
    await clicar('button[title="Excluir"]');
    await drenar();
    expect(apagados()).toEqual([NOME_1]);
  });

  it("SEGURANÇA: a foto excluída que já está em OUTRO produto salvo não é apagada", async () => {
    mocks.tabelas.set("vw_produtos_admin", [
      { imagem_url: "x", imagem_urls: ["x", FOTO_1] },
    ]);
    await montarComFoto();
    await clicar('button[title="Excluir"]');
    await drenar();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it("recortar a foto recém-enviada apaga a de antes e mantém a recortada", async () => {
    await montarComFoto();
    mocks.uploadProductImages.mockResolvedValueOnce([FOTO_REC]);
    await clicar('button[title="Ajustar e Cortar"]');
    await clicar('[data-testid="confirmar-recorte"]');
    await drenar();
    expect(document.querySelector(`img[src="${FOTO_REC}"]`)).not.toBeNull();
    expect(apagados()).toEqual([NOME_1]);
  });

  it("controle: foto que segue no formulário não é apagada", async () => {
    await montarComFoto();
    await esperar(50);
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  describe("sair da tela", () => {
    it('"Descartar e Sair" (o rascunho some e a tela fecha): a foto enviada sai', async () => {
      await montarComFoto({ userId: USUARIO });
      await esperar(1100); // salvamento automático grava o rascunho
      expect(armazem.get(CHAVE_NOVO)).toContain(FOTO_1);
      armazem.delete(CHAVE_NOVO); // o que o App faz no "Descartar e Sair"
      act(() => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);
      await drenar();
      expect(apagados()).toEqual([NOME_1]);
    });

    it("sair com o rascunho guardado: a foto fica (Restaurar ainda vai mostrá-la)", async () => {
      await montarComFoto({ userId: USUARIO });
      await esperar(1100);
      act(() => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);
      await drenar();
      expect(mocks.storageRemove).not.toHaveBeenCalled();
    });

    it("depois de SALVAR o produto, sair não apaga a foto gravada", async () => {
      await montarComFoto();
      await act(async () => {
        digitar("product-name", "Camiseta");
        digitarTextarea("product-description", "Algodão");
        digitar("product-sale-price", "5000");
        digitar("product-stock", "3");
        escolherCategoriaDoProduto("Geral");
        await new Promise((r) => setTimeout(r, 300));
      });
      const publicar = [...document.querySelectorAll("button")].find((b) =>
        /publicar/i.test(b.textContent ?? ""),
      );
      if (!publicar) throw new Error("Botão Publicar não está na tela.");
      await act(async () => {
        publicar.click();
      });
      await drenar();
      expect(mocks.addProduct).toHaveBeenCalled();
      act(() => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);
      await drenar();
      expect(mocks.storageRemove).not.toHaveBeenCalled();
    });
  });

  describe("rascunho recuperado", () => {
    it("produto novo: Descartar apaga as fotos do rascunho, menos a que um produto salvo usa", async () => {
      armazem.set(
        CHAVE_NOVO,
        JSON.stringify({ name: "Rascunho", images: [FOTO_1, FOTO_2] }),
      );
      mocks.tabelas.set("product_variants", [{ image_url: FOTO_2 }]);
      await montar({ userId: USUARIO });
      const chamada = mocks.toastSuccess.mock.calls.find(
        (c) => c[0] === "Rascunho recuperado automaticamente!",
      );
      if (!chamada) throw new Error("O aviso do rascunho não apareceu.");
      await act(async () => {
        chamada[1].action.onClick();
      });
      await drenar();
      expect(apagados()).toEqual([NOME_1]);
    });

    it("edição: Descartar apaga a foto que só o rascunho tem; a do produto fica", async () => {
      const produto = {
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
      };
      mocks.fetchProduct.mockResolvedValue(produto);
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
      expect(apagados()).toEqual([NOME_1]);
    });
  });
});
