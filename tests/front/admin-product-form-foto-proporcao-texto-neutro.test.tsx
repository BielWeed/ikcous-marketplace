// @vitest-environment jsdom
//
// Mensagem de proporção na foto do produto (AdminProductFormView):
// - Fotos de celular fora de 4:5/1:1 (ex.: 9:16 ou 16:9) não podem mostrar
//   alerta laranja "Ajuste para 4:5." que assusta a lojista; agora mostram
//   texto neutro "Pronta para publicar. Se quiser enquadrar melhor, use
//   Ajustar e Cortar.".
// - A regra de validação de `avaliarFoto` não muda: resolução baixa continua
//   como alerta laranja ("Resolução baixa."), e 4:5 grande / 1:1 mediana
//   continuam como "Excelente!" e "Boa qualidade.".
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchProduct = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn().mockResolvedValue(undefined),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(true),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct,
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

vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: ReactNode;
  }) => (
    <select
      data-testid="select-category"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    loading: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FOTO = "https://cdn/foto-celular.jpg";
const TEXTO_NEUTRO_PROPORCAO =
  "Pronta para publicar. Se quiser enquadrar melhor, use Ajustar e Cortar.";

let tamanhos: Map<string, [number, number]>;

class ImagemFalsa {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  crossOrigin = "";
  naturalWidth = 0;
  naturalHeight = 0;
  set src(url: string) {
    setTimeout(() => {
      const tamanho = tamanhos.get(url);
      if (!tamanho) {
        this.onerror?.();
        return;
      }
      [this.naturalWidth, this.naturalHeight] = tamanho;
      this.onload?.();
    }, 0);
  }
}

describe("AdminProductFormView — texto neutro para proporção da foto", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    tamanhos = new Map();
    vi.stubGlobal("Image", ImagemFalsa);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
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

  async function montarComFoto(largura: number, altura: number) {
    tamanhos.set(FOTO, [largura, altura]);
    fetchProduct.mockResolvedValue({
      id: "p-1",
      name: "Vestido",
      description: "Algodão",
      price: 120,
      stock: 5,
      sold: 0,
      category: "Geral",
      images: [FOTO],
      freeShipping: false,
      isBestseller: false,
      isActive: true,
      variants: [],
    });
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          productId="p-1"
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
  }

  function paragrafoDeAvaliacao(): HTMLParagraphElement | null {
    const foco = hospedeiro.querySelector('[data-testid="foto-em-foco"]');
    return (
      Array.from(foco?.querySelectorAll("p") ?? []).find((p) =>
        p.textContent?.includes("px"),
      ) ?? null
    );
  }

  it.each([
    ["vertical de celular 9:16 (1080 x 1920)", 1080, 1920],
    ["horizontal 16:9 (1600 x 900)", 1600, 900],
  ])(
    "foto %s exibe texto neutro sem alerta laranja nem 'Ajuste para 4:5.'",
    async (_rotulo, largura, altura) => {
      await montarComFoto(largura, altura);

      const paragrafo = paragrafoDeAvaliacao();
      expect(paragrafo).not.toBeNull();
      expect(paragrafo?.textContent).toContain(TEXTO_NEUTRO_PROPORCAO);
      expect(paragrafo?.textContent).not.toContain("Ajuste para 4:5.");
      expect(paragrafo?.className).toContain("text-zinc-400");
      expect(paragrafo?.className).not.toContain("text-orange-300");
    },
  );

  it("mantém a regra de validação: resolução baixa segue alerta laranja", async () => {
    await montarComFoto(300, 300);

    const paragrafo = paragrafoDeAvaliacao();
    expect(paragrafo?.textContent).toContain("Resolução baixa.");
    expect(paragrafo?.className).toContain("text-orange-300");
  });

  it("mantém a regra de validação: 4:5 grande segue Excelente!", async () => {
    await montarComFoto(1000, 1250);

    const paragrafo = paragrafoDeAvaliacao();
    expect(paragrafo?.textContent).toContain("Excelente!");
    expect(paragrafo?.className).toContain("text-zinc-400");
    expect(paragrafo?.className).not.toContain("text-orange-300");
  });

  it("mantém a regra de validação: 1:1 mediana segue Boa qualidade.", async () => {
    await montarComFoto(700, 700);

    const paragrafo = paragrafoDeAvaliacao();
    expect(paragrafo?.textContent).toContain("Boa qualidade.");
    expect(paragrafo?.className).toContain("text-zinc-400");
    expect(paragrafo?.className).not.toContain("text-orange-300");
  });
});
