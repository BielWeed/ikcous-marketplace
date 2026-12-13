// @vitest-environment jsdom
//
// A foto recém-tirada só existe na tela enquanto não sobe:
// 1. sem sinal, ela vai para a lista "Tentar de novo" em vez de ser jogada fora;
// 2. subindo ou parada nessa lista, ela conta como trabalho não salvo — menos
//    depois de salvar ("publicar sem elas") ou de a lojista removê-la.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadProductImages: vi.fn(),
  fetchProduct: vi.fn(),
  updateProduct: vi.fn(),
  toastError: vi.fn(),
  rede: { fora: false, ouvintes: new Set<() => void>() },
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: mocks.updateProduct,
    upsertVariants: vi.fn().mockResolvedValue(undefined),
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
vi.mock("@/hooks/useOnlineStatus", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useOnlineStatus: () =>
      useSyncExternalStore(
        (ouvinte) => {
          mocks.rede.ouvintes.add(ouvinte);
          return () => mocks.rede.ouvintes.delete(ouvinte);
        },
        () => mocks.rede.fora,
      ),
  };
});
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) },
}));
vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: mocks.toastError,
    warning: vi.fn(),
    loading: vi.fn(() => "envio"),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produto = {
  id: "prod-1",
  name: "Camiseta",
  description: "Algodão",
  price: 100,
  costPrice: 50,
  originalPrice: null,
  stock: 10,
  category: "Geral",
  images: [],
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

const foto = (nome: string, tipo = "image/jpeg") =>
  new File(["x"], nome, { type: tipo, lastModified: 1 });

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
}

async function escolherFotos(arquivos: File[]) {
  const input = document.getElementById(
    "product-image-upload",
  ) as HTMLInputElement;
  Object.defineProperty(input, "files", {
    value: arquivos,
    configurable: true,
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await drenar();
}

async function mudarRede(fora: boolean) {
  await act(async () => {
    mocks.rede.fora = fora;
    for (const ouvinte of mocks.rede.ouvintes) ouvinte();
  });
}

const itensComFalha = () => [
  ...document.querySelectorAll<HTMLLIElement>(
    '[data-testid="fotos-com-falha"] li',
  ),
];

async function clicarNaFalha(rotulo: string) {
  const botao = [...itensComFalha()[0].querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === rotulo,
  );
  if (!botao) throw new Error(`Botão "${rotulo}" não encontrado.`);
  await act(async () => {
    botao.click();
  });
  await drenar();
}

describe("AdminProductFormView — foto que ainda não subiu", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onSetDirty = vi.fn();
  const sujo = () => onSetDirty.mock.lastCall?.[0];

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rede.fora = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => armazem.set(k, v),
      removeItem: (k: string) => armazem.delete(k),
    });
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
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
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          productId={productId}
          onNavigate={vi.fn()}
          onSetDirty={onSetDirty}
        />,
      );
    });
    await drenar();
  }

  it("sem sinal, a foto fica na lista e sobe quando o sinal volta", async () => {
    mocks.rede.fora = true;
    await montar();

    await escolherFotos([foto("tirada-agora.jpg")]);

    expect(mocks.uploadProductImages).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Não é possível enviar imagens em modo offline.",
    );
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"tirada-agora.jpg"');

    await mudarRede(false);
    mocks.uploadProductImages.mockResolvedValueOnce(["https://cdn/a.jpg"]);
    await clicarNaFalha("Tentar de novo");

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(itensComFalha()).toHaveLength(0);
    expect(
      document.querySelector('img[src="https://cdn/a.jpg"]'),
    ).not.toBeNull();
  });

  it("sem sinal, arquivo que não é foto é recusado e não entra na lista", async () => {
    mocks.rede.fora = true;
    await montar();

    await escolherFotos([
      foto("nota.pdf", "application/pdf"),
      foto("do-iphone.heic", "image/heic"),
    ]);

    expect(mocks.toastError).toHaveBeenCalledWith(
      "Esse arquivo não é uma foto. Envie JPG, PNG ou WebP.",
    );
    // HEIC fica: a conversão acontece no reenvio.
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"do-iphone.heic"');
  });

  it("foto subindo conta como trabalho não salvo", async () => {
    await montar();
    expect(sujo()).toBe(false);
    mocks.uploadProductImages.mockReturnValueOnce(new Promise(() => {}));

    await escolherFotos([foto("a.jpg")]);

    expect(sujo()).toBe(true);
  });

  it("foto que falhou conta como trabalho não salvo até ser removida", async () => {
    await montar();
    mocks.uploadProductImages.mockRejectedValueOnce(new Error("Sem rede"));

    await escolherFotos([foto("a.jpg")]);
    expect(itensComFalha()).toHaveLength(1);
    expect(sujo()).toBe(true);

    await clicarNaFalha("Remover");

    expect(itensComFalha()).toHaveLength(0);
    expect(sujo()).toBe(false);
  });

  it("depois de salvar sem a foto que falhou, sair não pergunta", async () => {
    mocks.fetchProduct.mockResolvedValue(produto);
    mocks.updateProduct.mockResolvedValue(produto);
    await montar("prod-1");
    mocks.uploadProductImages.mockRejectedValueOnce(new Error("Sem rede"));
    await escolherFotos([foto("a.jpg")]);
    expect(sujo()).toBe(true);
    // Uma mudança de verdade: sem ela o salvar não grava nada.
    await act(async () => {
      const nome = document.getElementById("product-name") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(nome, "Camiseta nova");
      nome.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolver) => setTimeout(resolver, 300));
    });

    const botao = [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Ações do produto"] button',
      ),
    ].find((b) => b.textContent?.includes("Salvar alterações"));
    if (!botao) throw new Error('Botão "Salvar alterações" não encontrado.');
    await act(async () => {
      botao.click();
    });
    await drenar();

    expect(mocks.updateProduct).toHaveBeenCalledTimes(1);
    expect(botao.textContent).toContain("Salvo");
    // Ainda na janela de "Salvo", antes da navegação automática.
    expect(sujo()).toBe(false);
  });
});
