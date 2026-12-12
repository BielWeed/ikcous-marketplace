// @vitest-environment jsdom
//
// Regressão (Lote 360 #3): a conversão HEIC (`prepararFoto`) em
// AdminProductFormView rodava antes de `setIsUploadingImages(true)` e de
// `marcarOperacaoSensivel`. Enquanto o aparelho convertia a foto, o botão
// "Salvar alterações" ficava liberado (gravando o produto sem a foto) e o
// veto de atualização ficava desligado.
import {
  haOperacaoSensivel,
  motivosDeOperacaoSensivel,
} from "@/lib/atualizacao/operacao-sensivel";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PRODUTO_UUID = "36000003-0001-4000-8000-000000000001";
const USUARIO_UUID = "36000003-0002-4000-8000-000000000002";
const CATEGORIA_UUID = "36000003-0003-4000-8000-000000000003";
const FOTO_ENVIADA = "https://cdn.fixture.invalid/products/foto-heic.jpg";

const mocks = vi.hoisted(() => ({
  fetchProduct: vi.fn(),
  addProduct: vi.fn(),
  updateProduct: vi.fn(),
  uploadProductImages: vi.fn(),
  rpc: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: mocks.addProduct,
    updateProduct: mocks.updateProduct,
    upsertVariants: vi.fn().mockResolvedValue(true),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: mocks.uploadProductImages,
    fetchProduct: mocks.fetchProduct,
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: CATEGORIA_UUID, name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: mocks.rpc } }));

vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: mocks.toastError,
    warning: vi.fn(),
    loading: vi.fn(() => "toast-id"),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function adiar<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

function escolherFotos(arquivos: File[]) {
  const input = document.getElementById(
    "product-image-upload",
  ) as HTMLInputElement;
  expect(input).not.toBeNull();
  Object.defineProperty(input, "files", {
    value: arquivos,
    configurable: true,
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const botaoSalvar = () =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === "Salvar alterações",
  );

describe("AdminProductFormView — conversão HEIC trava Salvar e ativa operação sensível", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.rpc.mockResolvedValue({ data: { encontrado: false }, error: null });
    mocks.fetchProduct.mockResolvedValue({
      id: PRODUTO_UUID,
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      stock: 5,
      sold: 0,
      category: "Geral",
      images: [],
      freeShipping: false,
      isBestseller: false,
      isActive: true,
      variants: [],
    });
    mocks.updateProduct.mockResolvedValue({ id: PRODUTO_UUID });
    mocks.uploadProductImages.mockResolvedValue([FOTO_ENVIADA]);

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
    URL.createObjectURL = () => "blob:heic-teste";
    URL.revokeObjectURL = () => {};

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

  async function montar() {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          productId={PRODUTO_UUID}
          userId={USUARIO_UUID}
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
  }

  it("enquanto converte HEIC: Salvar fica travado e operacaoSensivel fica ligada; depois salva com a foto", async () => {
    const decodificacao = adiar<{
      width: number;
      height: number;
      close: () => void;
    }>();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => decodificacao.promessa),
    );
    const contexto = {
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      contexto as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (cb, tipo) => {
        cb(new Blob(["jpeg-convertido"], { type: tipo ?? "image/jpeg" }));
      },
    );

    await montar();
    expect(botaoSalvar()?.disabled).toBe(false);
    expect(haOperacaoSensivel()).toBe(false);

    const heic = new File(["heic-bruto"], "IMG_1024.HEIC", {
      type: "image/heic",
      lastModified: 1,
    });

    try {
      await act(async () => {
        escolherFotos([heic]);
        await new Promise((r) => setTimeout(r, 20));
      });

      // Ainda na conversão HEIC: upload não começou, mas Salvar já está travado
      // e a proteção de atualização já está ativa.
      expect(mocks.uploadProductImages).not.toHaveBeenCalled();
      expect(botaoSalvar()?.disabled).toBe(true);
      expect(haOperacaoSensivel()).toBe(true);
      expect(motivosDeOperacaoSensivel()).toEqual([
        "upload-de-foto-do-produto",
      ]);

      // Mesmo um submit direto no formulário (ex.: Enter) não grava sem a foto.
      const form = hospedeiro.querySelector("form");
      expect(form).not.toBeNull();
      await act(async () => {
        form!.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(mocks.updateProduct).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        decodificacao.resolver({
          width: 800,
          height: 800,
          close: vi.fn(),
        });
        await new Promise((r) => setTimeout(r, 80));
      });
    }

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(haOperacaoSensivel()).toBe(false);
    expect(botaoSalvar()?.disabled).toBe(false);

    await act(async () => {
      botaoSalvar()!.click();
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(mocks.updateProduct).toHaveBeenCalledTimes(1);
    expect(mocks.updateProduct.mock.calls[0]?.[1]).toMatchObject({
      images: [FOTO_ENVIADA],
    });
  });

  it("quando a conversão HEIC falha, destrava Salvar e desliga operacaoSensivel no finally", async () => {
    const decodificacao = adiar<never>();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => decodificacao.promessa),
    );
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          queueMicrotask(() => this.onerror?.());
        }
      },
    );

    await montar();
    const heic = new File(["heic-invalido"], "IMG_FALHA.HEIC", {
      type: "image/heic",
      lastModified: 1,
    });

    try {
      await act(async () => {
        escolherFotos([heic]);
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(botaoSalvar()?.disabled).toBe(true);
      expect(haOperacaoSensivel()).toBe(true);
    } finally {
      await act(async () => {
        decodificacao.rejeitar(new Error("EncodingError: HEIC não suportado"));
        await new Promise((r) => setTimeout(r, 60));
      });
    }

    expect(mocks.uploadProductImages).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalled();
    expect(botaoSalvar()?.disabled).toBe(false);
    expect(haOperacaoSensivel()).toBe(false);
  });
});
