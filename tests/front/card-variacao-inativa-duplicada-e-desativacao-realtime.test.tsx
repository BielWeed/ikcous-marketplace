// @vitest-environment jsdom
//
// T29-02: ProductCard — variante inativa/duplicada em `selecionadasObjs`,
// limpeza silenciosa com folha fechada via `escolhasValidas` (sem flash nem
// queda para `product.price`) e `escolhendo` zerado quando todas as variantes
// são desligadas.
import { type ComponentProps, act } from "react";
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

import type { ProductCard as ProductCardType } from "@/components/ui/custom/ProductCard";
import type { Product, ProductVariant } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let ProductCard: typeof ProductCardType;

function variante(
  id: string,
  overrides: Partial<ProductVariant> = {},
): ProductVariant {
  return {
    id,
    productId: "prod-t29",
    name: "Tamanho",
    value: "M",
    stockIncrement: 5,
    active: true,
    ...overrides,
  };
}

function produtoBase(overrides: Partial<Product> = {}): Product {
  return {
    id: "prod-t29",
    name: "Camiseta Algodão",
    description: "Descrição de teste",
    price: 100,
    images: ["https://example.com/capa.png"],
    category: "roupas",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    variants: [],
    ...overrides,
  };
}

describe("ProductCard — variante inativa, duplicada e desativação com folha fechada (T29-02)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeAll(async () => {
    ({ ProductCard } = await import("@/components/ui/custom/ProductCard"));
  });

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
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
  });

  async function renderizar(
    product: Product,
    opcoes: {
      layout?: "card" | "linha";
      onAddToCart?: ComponentProps<typeof ProductCardType>["onAddToCart"];
      onAddToCartWithVariants?: ComponentProps<
        typeof ProductCardType
      >["onAddToCartWithVariants"];
    } = {},
  ) {
    await act(async () => {
      raiz.render(
        <ProductCard
          product={product}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onClick={() => {}}
          showRating={false}
          layout={opcoes.layout ?? "card"}
          onAddToCart={opcoes.onAddToCart}
          onAddToCartWithVariants={opcoes.onAddToCartWithVariants ?? vi.fn()}
        />,
      );
    });
  }

  const botaoAcao = () =>
    hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="product-card-action"]',
    )!;

  const folha = () =>
    document.querySelector<HTMLElement>(
      '[data-testid="product-card-options-sheet"]',
    );

  const ctaDaFolha = () =>
    folha()!.querySelector<HTMLButtonElement>(
      '[data-testid="product-card-options-add"]',
    )!;

  const linhaDoEixo = (nome: string) =>
    Array.from(
      folha()!.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"),
    ).find((b) => b.getAttribute("aria-label")?.startsWith(`${nome}:`))!;

  const chip = (texto: string) =>
    Array.from(folha()!.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) =>
        b.getAttribute("aria-label") === texto ||
        b.getAttribute("aria-label") === `${texto}, última unidade` ||
        b.textContent?.trim() === texto,
    )!;

  const abrirFolha = async () => {
    await act(async () => botaoAcao().click());
  };

  const fecharFolha = async () => {
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
  };

  it("duplicata inativa + ativa: exibe R$ 80,00 e envia variantId 'v-new' (nunca 'v-old')", async () => {
    const entregar = vi.fn();
    const produto = produtoBase({
      price: 120,
      variants: [
        variante("v-old", {
          name: "Tamanho",
          value: "M",
          active: false,
          priceOverride: 150,
          stockIncrement: 5,
        }),
        variante("v-new", {
          name: "Tamanho",
          value: "M",
          active: true,
          priceOverride: 80,
          stockIncrement: 5,
        }),
        variante("v-p", {
          name: "Tamanho",
          value: "P",
          active: true,
          priceOverride: 90,
          stockIncrement: 5,
        }),
      ],
    });

    await renderizar(produto, { onAddToCartWithVariants: entregar });
    await abrirFolha();
    await act(async () => chip("M").click());

    expect(hospedeiro.textContent).toContain("80,00");
    expect(hospedeiro.textContent).not.toContain("150,00");
    expect(folha()!.textContent).toContain("80,00");
    expect(folha()!.textContent).not.toContain("150,00");

    await act(async () => ctaDaFolha().click());

    expect(entregar).toHaveBeenCalledTimes(1);
    expect(entregar.mock.calls[0]?.slice(1)).toEqual([
      "v-new",
      "Tamanho: M",
      1,
    ]);
  });

  it("duplicata ativa (estoque 0 na frente, estoque 5 atrás): prefere a ativa com estoque", async () => {
    const entregar = vi.fn();
    const produto = produtoBase({
      price: 120,
      variants: [
        variante("v-zero", {
          name: "Tamanho",
          value: "M",
          active: true,
          priceOverride: 150,
          stockIncrement: 0,
        }),
        variante("v-ok", {
          name: "Tamanho",
          value: "M",
          active: true,
          priceOverride: 80,
          stockIncrement: 5,
        }),
        variante("v-p", {
          name: "Tamanho",
          value: "P",
          active: true,
          priceOverride: 90,
          stockIncrement: 5,
        }),
      ],
    });

    await renderizar(produto, { onAddToCartWithVariants: entregar });
    await abrirFolha();
    await act(async () => chip("M").click());

    expect(hospedeiro.textContent).toContain("80,00");
    expect(hospedeiro.textContent).not.toContain("150,00");
    expect(folha()!.textContent).not.toContain("Esgotado");

    await act(async () => ctaDaFolha().click());

    expect(entregar).toHaveBeenCalledTimes(1);
    expect(entregar.mock.calls[0]?.slice(1)).toEqual(["v-ok", "Tamanho: M", 1]);
  });

  for (const layout of ["card", "linha"] as const) {
    it(`folha fechada (${layout}): desativar P (49,90) via Realtime com M (89,90) ativa e base 100 exibe R$ 89,90 sem aviso nem abrir folha`, async () => {
      const entregar = vi.fn();
      const comPAtiva = produtoBase({
        price: 100,
        stock: 10,
        variants: [
          variante("v-p", {
            name: "Tamanho",
            value: "P",
            active: true,
            stockIncrement: 5,
            priceOverride: 49.9,
          }),
          variante("v-m", {
            name: "Tamanho",
            value: "M",
            active: true,
            stockIncrement: 5,
            priceOverride: 89.9,
          }),
        ],
      });

      await renderizar(comPAtiva, {
        layout,
        onAddToCartWithVariants: entregar,
      });
      await abrirFolha();
      await act(async () => chip("P").click());
      await fecharFolha();

      expect(folha()).toBeNull();
      expect(hospedeiro.textContent).toContain("49,90");

      const comPDesativada = produtoBase({
        price: 100,
        stock: 5,
        variants: [
          variante("v-p", {
            name: "Tamanho",
            value: "P",
            active: false,
            stockIncrement: 5,
            priceOverride: 49.9,
          }),
          variante("v-m", {
            name: "Tamanho",
            value: "M",
            active: true,
            stockIncrement: 5,
            priceOverride: 89.9,
          }),
        ],
      });

      await renderizar(comPDesativada, {
        layout,
        onAddToCartWithVariants: entregar,
      });

      const texto = hospedeiro.textContent ?? "";
      expect(texto).toContain("89,90");
      expect(texto).not.toContain("49,90");
      expect(texto).not.toContain("100,00");
      expect(folha()).toBeNull();
      expect(document.body.textContent ?? "").not.toContain("acabou agora");

      // Ao abrir a folha depois, não ressuscita aviso de limpeza nem a opção P.
      await abrirFolha();
      expect(folha()!.textContent ?? "").not.toContain("acabou agora");
      expect(folha()!.textContent).toContain("89,90");
      await act(async () => ctaDaFolha().click());
      expect(entregar.mock.calls[0]?.slice(1)).toEqual([
        "v-m",
        "Tamanho: M",
        1,
      ]);
    });
  }

  it("folha fechada + escolha parcial de cor desativada: volta ao preço e foto das opções ativas (nunca product.price nem foto antiga)", async () => {
    const produto = produtoBase({
      price: 100,
      stock: 15,
      variants: [
        variante("azul-p", {
          name: "Cor / Tamanho",
          value: "Azul / P",
          active: true,
          stockIncrement: 5,
          priceOverride: 50,
          imageUrl: "https://example.com/azul.png",
        }),
        variante("azul-m", {
          name: "Cor / Tamanho",
          value: "Azul / M",
          active: true,
          stockIncrement: 5,
          priceOverride: 55,
        }),
        variante("verde-m", {
          name: "Cor / Tamanho",
          value: "Verde / M",
          active: true,
          stockIncrement: 5,
          priceOverride: 89.9,
          imageUrl: "https://example.com/verde.png",
        }),
      ],
    });

    await renderizar(produto);
    await abrirFolha();
    // Escolhe apenas a Cor Azul (sem tamanho -> escolha parcial).
    await act(async () => linhaDoEixo("Cor").click());
    await act(async () => chip("Azul").click());
    await fecharFolha();
    expect(hospedeiro.textContent).toContain("50,00");

    // Realtime desativa todas as linhas Azul (mantém stockIncrement: 5).
    await renderizar({
      ...produto,
      stock: 5,
      variants: produto.variants!.map((v) =>
        v.id.startsWith("azul-") ? { ...v, active: false } : v,
      ),
    });

    expect(hospedeiro.textContent).toContain("89,90");
    expect(hospedeiro.textContent).not.toContain("50,00");
    expect(hospedeiro.textContent).not.toContain("100,00");
    expect(folha()).toBeNull();

    await abrirFolha();
    const miniatura = folha()!.querySelector(
      '[data-testid="product-card-options-thumbnail"] img',
    );
    expect(miniatura?.getAttribute("src") ?? "").not.toContain("azul.png");
  });

  it("cadastro legado (2 grupos) com folha fechada: desativar Cor principal exibe preço da Cor restante (nunca preço do Tamanho nem product.price)", async () => {
    const produto = produtoBase({
      price: 100,
      stock: 10,
      variants: [
        variante("cor-azul", {
          name: "Cor",
          value: "Azul",
          active: true,
          stockIncrement: 5,
          priceOverride: 55,
        }),
        variante("cor-verde", {
          name: "Cor",
          value: "Verde",
          active: true,
          stockIncrement: 5,
          priceOverride: 89.9,
        }),
        variante("tam-p", {
          name: "Tamanho",
          value: "P",
          active: true,
          stockIncrement: 5,
          priceOverride: 49.9,
        }),
        variante("tam-m", {
          name: "Tamanho",
          value: "M",
          active: true,
          stockIncrement: 5,
          priceOverride: 60,
        }),
      ],
    });

    await renderizar(produto);
    await abrirFolha();
    await act(async () => chip("P").click());
    await act(async () => chip("Azul").click());
    await fecharFolha();
    expect(hospedeiro.textContent).toContain("55,00");

    // Realtime desativa Cor: Azul; Tamanho: P segue ativo com priceOverride 49.9.
    await renderizar({
      ...produto,
      variants: produto.variants!.map((v) =>
        v.id === "cor-azul" ? { ...v, active: false } : v,
      ),
    });

    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("89,90");
    expect(texto).not.toContain("55,00");
    expect(texto).not.toContain("49,90");
    expect(texto).not.toContain("100,00");
    expect(folha()).toBeNull();
  });

  it("todas as variantes desligadas zera 'escolhendo' e volta ao preço base do produto", async () => {
    const addSimples = vi.fn();
    const comVariantes = produtoBase({
      price: 100,
      stock: 5,
      variants: [
        variante("v-p", {
          name: "Tamanho",
          value: "P",
          active: true,
          stockIncrement: 5,
          priceOverride: 49.9,
        }),
        variante("v-m", {
          name: "Tamanho",
          value: "M",
          active: true,
          stockIncrement: 5,
          priceOverride: 89.9,
        }),
      ],
    });

    await renderizar(comVariantes, { onAddToCart: addSimples });
    await abrirFolha();
    await act(async () => chip("P").click());
    await fecharFolha();
    expect(hospedeiro.textContent).toContain("49,90");

    // Todas as variantes passam a active: false (mantendo stockIncrement: 5).
    await renderizar(
      {
        ...comVariantes,
        variants: comVariantes.variants!.map((v) => ({ ...v, active: false })),
      },
      { onAddToCart: addSimples },
    );

    expect(hospedeiro.textContent).toContain("100,00");
    expect(hospedeiro.textContent).not.toContain("49,90");
    expect(botaoAcao().textContent).toContain("Carrinho");

    // Se M voltar a ficar ativa depois, a escolha antiga de P não ressuscita.
    await renderizar(
      {
        ...comVariantes,
        variants: comVariantes.variants!.map((v) =>
          v.id === "v-m" ? { ...v, active: true } : { ...v, active: false },
        ),
      },
      { onAddToCart: addSimples },
    );
    expect(hospedeiro.textContent).toContain("89,90");
    expect(hospedeiro.textContent).not.toContain("49,90");
  });

  it("controle: com folha ABERTA, desativar a variante escolhida explica e abre o eixo pendente", async () => {
    const entregar = vi.fn();
    const produto = produtoBase({
      price: 100,
      variants: [
        variante("azul-pp", {
          name: "Cor / Tamanho",
          value: "Azul / PP",
          active: true,
          stockIncrement: 3,
          priceOverride: 60,
        }),
        variante("azul-m", {
          name: "Cor / Tamanho",
          value: "Azul / M",
          active: true,
          stockIncrement: 3,
          priceOverride: 75,
        }),
      ],
    });

    await renderizar(produto, { onAddToCartWithVariants: entregar });
    await abrirFolha();
    await act(async () => chip("M").click());
    await act(async () => chip("Azul").click());

    await renderizar(
      {
        ...produto,
        variants: produto.variants!.map((v) =>
          v.id === "azul-m" ? { ...v, active: false } : v,
        ),
      },
      { onAddToCartWithVariants: entregar },
    );

    expect(linhaDoEixo("Tamanho").getAttribute("aria-expanded")).toBe("true");
    expect(folha()!.textContent).toContain("M em Azul acabou agora.");
    await act(async () => ctaDaFolha().click());
    expect(entregar).not.toHaveBeenCalled();
  });
});
