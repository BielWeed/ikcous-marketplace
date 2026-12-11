// @vitest-environment jsdom
// Modais de variação (grade e variação única): com o teclado aberto no celular,
// sobem acima dele usando `useAlturaDoTeclado` e permitem rolar cabeçalho,
// corpo e rodapé juntos; em celular deitado (altura <= 500px abaixo de lg), o
// CSS libera a rolagem do modal inteiro sem alterar celular em pé nem desktop.
import { readFileSync } from "node:fs";
import { ModalVarianteGrade } from "@/components/admin/products/ModalVarianteGrade";
import { ContextoDaBarra } from "@/components/layouts/AcaoDaBarra";
import postcss from "postcss";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockTeclado = 0;
let mockVisivel = 0;
let mockComputador = false;

const produtoFixture = {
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
  variants: [
    {
      id: "var-1",
      productId: "prod-1",
      name: "Tamanho",
      value: "P",
      stockIncrement: 5,
      active: true,
    },
  ],
  weightKg: null,
  widthCm: null,
  heightCm: null,
  lengthCm: null,
};
const fetchProduct = vi.fn().mockResolvedValue(produtoFixture);
const updateProduct = vi.fn().mockResolvedValue(produtoFixture);
const addProduct = vi.fn();
const upsertVariants = vi.fn().mockResolvedValue(undefined);
const deleteVariants = vi.fn().mockResolvedValue(undefined);
const uploadProductImages = vi.fn().mockResolvedValue([]);
const listaDeProdutos: unknown[] = [];
const listaDeCategorias = [{ id: "cat-1", name: "Geral", slug: "geral" }];
const addCategory = vi.fn();
const configDaLoja = { shippingCoverage: "national" };

vi.mock("@/hooks/useAlturaDoTeclado", () => ({
  useAlturaDoTeclado: () => ({
    altura: mockTeclado,
    alturaVisivel: mockVisivel,
  }),
}));
vi.mock("@/hooks/useTelaDeComputador", () => ({
  useTelaDeComputador: () => mockComputador,
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: listaDeProdutos,
    fetchProduct,
    updateProduct,
    addProduct,
    upsertVariants,
    deleteVariants,
    uploadProductImages,
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: listaDeCategorias,
    addCategory,
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: configDaLoja }),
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

let raiz: Root;
let hospedeiro: HTMLDivElement;
let prateleira: HTMLDivElement;

beforeEach(() => {
  mockTeclado = 0;
  mockVisivel = 0;
  mockComputador = false;
  const armazem = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => armazem.set(chave, valor),
    removeItem: (chave: string) => armazem.delete(chave),
  });
  hospedeiro = document.createElement("div");
  prateleira = document.createElement("div");
  document.body.append(hospedeiro, prateleira);
  raiz = createRoot(hospedeiro);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  hospedeiro.remove();
  prateleira.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("ModalVarianteGrade — teclado e altura curta", () => {
  async function montarGrade() {
    await act(async () => {
      raiz.render(
        <ModalVarianteGrade
          aberto
          onFechar={() => {}}
          variantesExistentes={[]}
          sugestoesDeAtributo={["Cor", "Tamanho"]}
          grupoUnicoEmUso={null}
          skusDaLoja={[]}
          precoDoProduto="100"
          onEfetivar={() => true}
        />,
      );
    });
  }

  it("no celular com teclado aberto, sobe o overlay, limita a altura visível e marca data-teclado-aberto", async () => {
    mockTeclado = 280;
    mockVisivel = 320;
    await montarGrade();
    const dialogo = document.querySelector<HTMLElement>("[data-produto-grade]");
    expect(dialogo).not.toBeNull();
    expect(dialogo?.getAttribute("data-teclado-aberto")).toBe("true");
    expect(dialogo?.style.maxHeight).toBe("calc(320px - 1rem)");
    expect(dialogo?.style.height).toBe("auto");
    const overlay = dialogo?.parentElement as HTMLElement;
    expect(overlay.style.bottom).toBe("280px");
    expect(overlay.className.split(/\s+/)).not.toContain("sm:p-5");
  });

  it("sem teclado ou no computador, mantém o layout original sem deslocamento", async () => {
    await montarGrade();
    const dialogo = document.querySelector<HTMLElement>("[data-produto-grade]");
    expect(dialogo?.hasAttribute("data-teclado-aberto")).toBe(false);
    expect(dialogo?.style.maxHeight).toBe("");
    expect(dialogo?.parentElement?.style.bottom).toBe("");

    mockComputador = true;
    mockTeclado = 280;
    mockVisivel = 320;
    await montarGrade();
    expect(dialogo?.hasAttribute("data-teclado-aberto")).toBe(false);
    expect(dialogo?.style.maxHeight).toBe("");
    expect(dialogo?.parentElement?.style.bottom).toBe("");
  });
});

describe("Modal de variação única (AdminProductFormView) — teclado e altura curta", () => {
  async function abrirModalDeVariacao() {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <ContextoDaBarra.Provider
          value={{
            destino: prateleira,
            receberPrateleira: vi.fn(),
            larga: mockComputador,
            altura: 100,
          }}
        >
          <AdminProductFormView
            userId="lojista-1"
            productId="prod-1"
            onNavigate={vi.fn()}
            onSetDirty={vi.fn()}
          />
        </ContextoDaBarra.Provider>,
      );
    });
    const botaoNovo = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "+ Novo",
    );
    expect(botaoNovo).toBeDefined();
    await act(async () => botaoNovo!.click());
  }

  it("no celular com teclado aberto, sobe o overlay, limita a altura visível e marca data-teclado-aberto", async () => {
    mockTeclado = 260;
    mockVisivel = 340;
    await abrirModalDeVariacao();
    const dialogo = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-labelledby="titulo-da-variacao"]',
    );
    expect(dialogo).not.toBeNull();
    expect(dialogo?.getAttribute("data-teclado-aberto")).toBe("true");
    expect(dialogo?.style.maxHeight).toBe("calc(340px - 1rem)");
    expect(dialogo?.style.height).toBe("auto");
    const overlay = dialogo?.parentElement as HTMLElement;
    expect(overlay.style.bottom).toBe("260px");
    expect(overlay.className.split(/\s+/)).not.toContain("sm:p-5");
  });

  it("no computador não desloca o modal mesmo se houver altura de teclado", async () => {
    mockComputador = true;
    mockTeclado = 260;
    mockVisivel = 340;
    await abrirModalDeVariacao();
    const dialogo = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-labelledby="titulo-da-variacao"]',
    );
    expect(dialogo).not.toBeNull();
    expect(dialogo?.hasAttribute("data-teclado-aberto")).toBe(false);
    expect(dialogo?.style.maxHeight).toBe("");
    expect(dialogo?.parentElement?.style.bottom).toBe("");
  });
});

describe("formulario-produto.css — rolagem completa em altura curta ou teclado aberto", () => {
  it("libera overflow-y: auto no fluxo e solta o corpo só com teclado ou em < 1024px e altura <= 500px", () => {
    const css = postcss.parse(
      readFileSync(
        "src/components/admin/products/formulario-produto.css",
        "utf8",
      ),
    );
    let tecladoRolaFluxo = false;
    let tecladoSoltaCorpo = false;
    let telaBaixaRolaFluxo = false;
    let telaBaixaSoltaCorpo = false;

    css.walkRules((regra) => {
      if (
        regra.selector.includes('[data-teclado-aberto="true"]') &&
        regra.selector.includes("[data-modal-fluxo]")
      ) {
        regra.walkDecls("overflow-y", (d) => {
          if (d.value === "auto") tecladoRolaFluxo = true;
        });
      }
      if (
        regra.selector.includes('[data-teclado-aberto="true"]') &&
        regra.selector.includes("[data-modal-corpo]")
      ) {
        regra.walkDecls("overflow-y", (d) => {
          if (d.value === "visible") tecladoSoltaCorpo = true;
        });
      }
    });

    css.walkAtRules("media", (media) => {
      if (media.params !== "(width < 1024px) and (height <= 500px)") return;
      media.walkRules((regra) => {
        if (regra.selector.includes("[data-modal-fluxo]")) {
          regra.walkDecls("overflow-y", (d) => {
            if (d.value === "auto") telaBaixaRolaFluxo = true;
          });
        }
        if (regra.selector.includes("[data-modal-corpo]")) {
          regra.walkDecls("overflow-y", (d) => {
            if (d.value === "visible") telaBaixaSoltaCorpo = true;
          });
        }
      });
    });

    expect(tecladoRolaFluxo).toBe(true);
    expect(tecladoSoltaCorpo).toBe(true);
    expect(telaBaixaRolaFluxo).toBe(true);
    expect(telaBaixaSoltaCorpo).toBe(true);
  });
});
