// @vitest-environment jsdom
//
// Regressões de produto com variações esgotadas no celular e grupos
// independentes (achado 5):
// 1. A barra fixa inferior mantinha "Escolher …" clicável mesmo com todas as
//    variações esgotadas (ou com um grupo independente zerado).
// 2. A folha `<FolhaDeOpcoes>` renderizava `<QuantitySelector>` mesmo com
//    `isOutOfStock === true` — e, com um grupo independente zerado,
//    `estoqueDaEscolha({})` caía em `product.stock` (soma das ativas),
//    deixando incrementar `+` num produto esgotado.
// 3. Com dois grupos independentes em estoque, `estoqueDaEscolha({})` somava
//    os dois grupos (`product.stock`) em vez de limitar ao máximo comprável.
import type { Product, ProductVariant } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("sonner", () => ({
  toast: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({
    reviews: [],
    loading: false,
    getReviewsByProduct: vi.fn(),
    markHelpful: vi.fn(),
    subscribeToReviews: vi.fn(() => () => {}),
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    trackRecommendationClick: vi.fn(),
    fetchRecommendations: vi.fn().mockResolvedValue([]),
  }),
}));

vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    isFavorite: () => false,
    toggleFavorite: vi.fn(),
  }),
}));

vi.mock("@/components/ui/custom/ProductQA", () => ({
  ProductQA: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false },
    isLoaded: true,
  }),
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function variante(
  id: string,
  name: string,
  value: string,
  stockIncrement: number,
  active = true,
): ProductVariant {
  return {
    id,
    productId: "p-blusa",
    name,
    value,
    stockIncrement,
    active,
  };
}

function produtoCom(
  variants: ProductVariant[],
  opcoes: { stock?: number; isActive?: boolean } = {},
): Product {
  // Simula o mesmo cálculo de `mappers.ts`: soma das variantes ativas.
  const somaAtivas = variants.reduce(
    (soma, v) => soma + (v.active ? Math.max(0, v.stockIncrement) : 0),
    0,
  );
  return {
    id: "p-blusa",
    name: "Blusa",
    description: "Descrição de teste",
    price: 80,
    images: ["/f1.png"],
    category: "roupas",
    stock: opcoes.stock ?? somaAtivas,
    sold: 0,
    isActive: opcoes.isActive ?? true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    variants,
  };
}

describe("ProductView — variações esgotadas na barra fixa, folha e grupos independentes", () => {
  let raiz: Root;
  let hospedeiro: HTMLElement;
  let adicionarAoCarrinho: ReturnType<
    typeof vi.fn<
      (quantity: number, variantId?: string, variantNames?: string) => void
    >
  >;

  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
    // O <main> liga `scrolled` na barra fixa (mesmo padrão dos testes da barra).
    hospedeiro = document.createElement("main");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    adicionarAoCarrinho = vi.fn();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.getElementById("product-structured-data")?.remove();
    vi.unstubAllGlobals();
  });

  async function montar(produto: Product) {
    const { ProductView } = await import("@/views/customer/ProductView");
    await act(async () => {
      raiz.render(
        <ProductView
          product={produto}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={adicionarAoCarrinho}
          onBack={() => {}}
        />,
      );
    });
  }

  async function tocar(el: Element | null | undefined) {
    expect(el).toBeTruthy();
    await act(async () => {
      (el as HTMLElement).click();
    });
  }

  const barra = () =>
    document.querySelector<HTMLElement>(".bottom-docked-navigation");

  const gatilhoDaBarra = () =>
    barra()?.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');

  const folha = () => document.querySelector<HTMLElement>('[role="dialog"]');

  const botaoPorTexto = (raizEl: ParentNode | null, texto: string) =>
    [...(raizEl?.querySelectorAll("button") ?? [])].find((b) =>
      b.textContent?.includes(texto),
    ) as HTMLButtonElement | undefined;

  it("esconde 'Escolher …' na barra fixa quando todas as variações estão esgotadas", async () => {
    await montar(
      produtoCom([
        variante("v-p", "Tamanho", "P", 0),
        variante("v-m", "Tamanho", "M", 0),
      ]),
    );

    const barraFixa = barra();
    expect(barraFixa).not.toBeNull();
    expect(gatilhoDaBarra()).toBeNull();
    const cta = botaoPorTexto(barraFixa, "Esgotado");
    expect(cta?.disabled).toBe(true);

    // Também cobre grade composta toda esgotada.
    await montar(
      produtoCom([
        variante("v-pa", "Tamanho / Cor", "P / Azul", 0),
        variante("v-mp", "Tamanho / Cor", "M / Preto", 0),
      ]),
    );
    expect(gatilhoDaBarra()).toBeNull();
  });

  it("grupos independentes com um grupo zerado: esconde 'Escolher …', não mostra seletor e marca esgotado", async () => {
    await montar(
      produtoCom([
        variante("vc-azul", "Cor", "Azul", 5),
        variante("vc-preto", "Cor", "Preto", 3),
        variante("vt-p", "Tamanho", "P", 0),
        variante("vt-m", "Tamanho", "M", 0),
      ]),
    );

    expect(gatilhoDaBarra()).toBeNull();
    expect(botaoPorTexto(barra(), "Esgotado")?.disabled).toBe(true);
    expect(
      hospedeiro.querySelector('button[aria-label="Aumentar quantidade"]'),
    ).toBeNull();
    expect(hospedeiro.textContent).toContain("Esgotado");
    expect(hospedeiro.textContent).not.toContain("Em estoque:");
  });

  it("grupos independentes com opção única em estoque e outro grupo zerado: nasce esgotado sem seletor", async () => {
    // Montagem limpa: `escolhaDasOpcoesUnicas` auto-seleciona `Cor: Azul`, mas
    // `Tamanho: P` está zerado — o estoque efetivo tem de ser 0, não 5.
    await montar(
      produtoCom([
        variante("vc-azul", "Cor", "Azul", 5),
        variante("vt-p", "Tamanho", "P", 0),
      ]),
    );

    expect(gatilhoDaBarra()).toBeNull();
    expect(botaoPorTexto(barra(), "Esgotado")?.disabled).toBe(true);
    expect(
      hospedeiro.querySelector('button[aria-label="Aumentar quantidade"]'),
    ).toBeNull();
    expect(hospedeiro.textContent).toContain("Esgotado");
    expect(hospedeiro.textContent).not.toContain("Em estoque:");
  });

  it("folha já aberta esconde o seletor de quantidade quando um grupo independente zera ao vivo", async () => {
    await montar(
      produtoCom([
        variante("vc-azul", "Cor", "Azul", 5),
        variante("vc-preto", "Cor", "Preto", 3),
        variante("vt-p", "Tamanho", "P", 4),
        variante("vt-m", "Tamanho", "M", 2),
      ]),
    );

    await tocar(gatilhoDaBarra());
    expect(folha()).not.toBeNull();
    expect(
      folha()?.querySelector('button[aria-label="Aumentar quantidade"]'),
    ).not.toBeNull();

    // O grupo Tamanho zera ao vivo, mas Cor ainda soma stock = 8 (como no mappers.ts).
    await montar(
      produtoCom([
        variante("vc-azul", "Cor", "Azul", 5),
        variante("vc-preto", "Cor", "Preto", 3),
        variante("vt-p", "Tamanho", "P", 0),
        variante("vt-m", "Tamanho", "M", 0),
      ]),
    );

    const folhaAtual = folha();
    expect(folhaAtual).not.toBeNull();
    expect(
      folhaAtual?.querySelector('button[aria-label="Aumentar quantidade"]'),
    ).toBeNull();
    expect(
      folhaAtual?.querySelector('button[aria-label="Diminuir quantidade"]'),
    ).toBeNull();
    expect(botaoPorTexto(folhaAtual, "Esgotado")?.disabled).toBe(true);
    expect(gatilhoDaBarra()).toBeNull();
  });

  it("grupos independentes com estoque: antes da escolha anuncia e limita ao máximo comprável, não à soma dos grupos", async () => {
    // Cor: Azul=6, Preto=4; Tamanho: P=5, M=2 -> product.stock soma 17,
    // mas o máximo realmente comprável de qualquer combinação é min(6, 5) = 5.
    await montar(
      produtoCom([
        variante("vc-azul", "Cor", "Azul", 6),
        variante("vc-preto", "Cor", "Preto", 4),
        variante("vt-p", "Tamanho", "P", 5),
        variante("vt-m", "Tamanho", "M", 2),
      ]),
    );

    const etiquetaDeEstoque = () =>
      [...hospedeiro.querySelectorAll("span")]
        .map((el) => el.textContent ?? "")
        .find(
          (texto) =>
            texto.startsWith("Em estoque:") ||
            /^Restam? apenas \d+!$/.test(texto),
        );

    expect(etiquetaDeEstoque()).toBe("Restam apenas 5!");

    const mais = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Aumentar quantidade"]',
    );
    for (let i = 0; i < 6; i++) await tocar(mais);
    expect(mais?.getAttribute("aria-disabled")).toBe("true");
    expect(mais?.getAttribute("title")).toBe("Limite do estoque (5 unidades)");

    // Escolher Preto (4) abaixa o limite e a quantidade para 4; com P (5),
    // manda exatamente 4 ao carrinho.
    await tocar(hospedeiro.querySelector('button[aria-label="Preto"]'));
    expect(etiquetaDeEstoque()).toBe("Restam apenas 4!");
    await tocar(hospedeiro.querySelector('button[aria-label="P"]'));
    await tocar(hospedeiro.querySelector('[data-produto-peca="adicionar"]'));
    expect(adicionarAoCarrinho).toHaveBeenCalledTimes(1);
    expect(adicionarAoCarrinho.mock.calls[0]?.[0]).toBe(4);
  });

  it("não trava a barra quando só a opção escolhida some e outra variação continua em estoque", async () => {
    await montar(
      produtoCom([
        variante("vc-azul", "Cor", "Azul", 5, true),
        variante("vc-verde", "Cor", "Verde", 4, true),
      ]),
    );

    await tocar(hospedeiro.querySelector('button[aria-label="Azul"]'));

    // Azul foi desativada ao vivo, mas Verde (4) segue comprável.
    await montar(
      produtoCom([
        variante("vc-azul", "Cor", "Azul", 5, false),
        variante("vc-verde", "Cor", "Verde", 4, true),
      ]),
    );

    const gatilho = gatilhoDaBarra();
    expect(gatilho).not.toBeNull();
    await tocar(gatilho);

    // Enquanto Azul (indisponível) segue selecionada, a folha esconde o seletor.
    expect(
      folha()?.querySelector('button[aria-label="Aumentar quantidade"]'),
    ).toBeNull();
    expect(botaoPorTexto(folha(), "Indisponível")?.disabled).toBe(true);

    // Ao trocar para Verde na folha, o seletor e o CTA voltam a funcionar.
    await tocar(folha()?.querySelector('button[aria-label="Verde"]'));
    expect(
      folha()?.querySelector('button[aria-label="Aumentar quantidade"]'),
    ).not.toBeNull();
    expect(botaoPorTexto(folha(), "Adicionar ao Carrinho")?.disabled).toBe(
      false,
    );
  });
});
