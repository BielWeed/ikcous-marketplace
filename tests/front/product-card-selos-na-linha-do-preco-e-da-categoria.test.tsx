// @vitest-environment jsdom
//
// Cartão de produto em grade (`ProductCard`, layout "card") e sua prévia no
// painel (`PhoneSimulator`, modo "card"):
//  - sem faixa separada de selos embaixo do preço (o cartão fica mais baixo);
//  - "X% OFF" na mesma linha do preço anterior (com "De:" apenas sr-only,
//    valor riscado nowrap e flex-wrap para o selo poder descer em largura
//    extrema);
//  - "EM ALTA" (com ícone Flame) na linha da categoria, alinhado à direita
//    (`ml-auto`), compacto (`leading-none`, sem `py-*`), enquanto a categoria
//    encurta com `min-w-0 truncate`;
//  - nenhum selo de desconto ou "EM ALTA" por cima da foto;
//  - variante "linha" permanece intacta.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatCurrency } from "@/lib/utils";
import type { Product } from "@/types";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { enableReviews: false, freeShippingMin: 0 } }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function produto(extra: Partial<Product> = {}): Product {
  return {
    id: "prod-grade-selos",
    name: "Garrafa Térmica Inox 750ml",
    description: "",
    price: 100,
    originalPrice: 120,
    images: ["https://example.com/garrafa.png"],
    category: "Acessórios Esportivos",
    stock: 15,
    sold: 10,
    isActive: true,
    isBestseller: true,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

const classes = (el: Element | null | undefined) =>
  (el?.className ?? "").toString().split(/\s+/).filter(Boolean);

const SEGUE = Node.DOCUMENT_POSITION_FOLLOWING;

const textoVisivel = (el: Element) => {
  const clone = el.cloneNode(true) as Element;
  for (const oculto of clone.querySelectorAll(".sr-only")) {
    oculto.remove();
  }
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
};

describe("ProductCard em grade — 'X% OFF' no preço anterior e 'EM ALTA' na categoria", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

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

  async function renderizarCard(
    p: Product = produto(),
    layout: "card" | "linha" = "card",
  ) {
    const { ProductCard } = await import("@/components/ui/custom/ProductCard");
    await act(async () => {
      raiz.render(
        <ProductCard
          product={p}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onClick={() => {}}
          onAddToCart={() => 1}
          showRating={false}
          layout={layout}
        />,
      );
    });
  }

  it("sem faixa de selos separada embaixo do preço e nada por cima da foto", async () => {
    await renderizarCard(produto());

    const foto = hospedeiro.querySelector<HTMLElement>(
      '[data-testid="product-card-photo"]',
    )!;
    expect(foto.textContent).not.toMatch(/% OFF|EM ALTA/i);

    const compra = hospedeiro.querySelector<HTMLElement>(
      "[data-vitrine-compra]",
    )!;
    const blocoPreco = compra.firstElementChild as HTMLElement;
    // Antes havia um segundo filho `div.flex-wrap` com os selos abaixo do preço.
    expect(blocoPreco.children).toHaveLength(1);

    const precoAtual = compra.querySelector<HTMLElement>(
      "[data-vitrine-preco]",
    )!;
    const aposPreco = Array.from(compra.querySelectorAll("*")).filter(
      (el) =>
        !precoAtual.contains(el) &&
        Boolean(precoAtual.compareDocumentPosition(el) & SEGUE),
    );
    expect(
      aposPreco.some((el) => /% OFF|EM ALTA/i.test(el.textContent ?? "")),
    ).toBe(false);
  });

  it("'17% OFF' está na linha do preço anterior, à direita do valor riscado nowrap, com 'De:' só sr-only", async () => {
    await renderizarCard(produto());

    const linhaAnterior = hospedeiro.querySelector<HTMLElement>(
      "[data-vitrine-preco-anterior]",
    )!;
    expect(linhaAnterior).not.toBeNull();
    expect(classes(linhaAnterior)).toEqual(
      expect.arrayContaining(["flex", "flex-wrap", "items-center"]),
    );

    const rotuloDe = linhaAnterior.querySelector(".sr-only");
    expect(rotuloDe?.textContent).toBe("De: ");
    expect(textoVisivel(linhaAnterior)).not.toContain("De");

    const riscado = linhaAnterior.querySelector<HTMLElement>(".line-through")!;
    expect(riscado.textContent).toBe(formatCurrency(120));
    expect(classes(riscado)).toContain("whitespace-nowrap");

    const seloDesconto = Array.from(
      linhaAnterior.querySelectorAll<HTMLElement>("span"),
    ).find(
      (el) => el.children.length === 0 && el.textContent?.trim() === "17% OFF",
    );
    expect(seloDesconto).toBeDefined();
    expect(seloDesconto?.parentElement).toBe(linhaAnterior);
    expect(
      riscado.compareDocumentPosition(seloDesconto as HTMLElement) & SEGUE,
    ).toBeTruthy();
    expect(classes(seloDesconto)).toEqual(
      expect.arrayContaining([
        "whitespace-nowrap",
        "border-emerald-200",
        "bg-emerald-50",
        "text-emerald-700",
      ]),
    );
  });

  it("'EM ALTA' (com Flame) está na linha da categoria, à direita e sem engordar a linha; categoria encurta com truncate", async () => {
    await renderizarCard(produto());

    const meta = hospedeiro.querySelector<HTMLElement>("[data-vitrine-meta]")!;
    const linhaCategoria = meta.firstElementChild as HTMLElement;
    const categoria = linhaCategoria.querySelector<HTMLElement>("p")!;

    expect(categoria.textContent).toBe("Acessórios Esportivos");
    expect(classes(categoria)).toEqual(
      expect.arrayContaining(["min-w-0", "truncate"]),
    );

    const seloEmAlta = Array.from(
      linhaCategoria.querySelectorAll<HTMLElement>("span"),
    ).find(
      (el) => el.textContent?.trim() === "EM ALTA" && el.querySelector("svg"),
    );
    expect(seloEmAlta).toBeDefined();
    expect(seloEmAlta?.parentElement).toBe(linhaCategoria);
    expect(
      categoria.compareDocumentPosition(seloEmAlta as HTMLElement) & SEGUE,
    ).toBeTruthy();

    const classesEmAlta = classes(seloEmAlta);
    expect(classesEmAlta).toEqual(
      expect.arrayContaining(["ml-auto", "leading-none", "shrink-0"]),
    );
    expect(classesEmAlta.some((c) => /^py-/.test(c))).toBe(false);

    const icone = seloEmAlta?.querySelector("svg");
    expect(icone).not.toBeNull();
    expect(icone?.getAttribute("aria-hidden")).toBe("true");
  });

  it("selo de frete continua na faixa da categoria junto com 'EM ALTA'", async () => {
    await renderizarCard(produto({ freeShipping: true }));

    const linhaCategoria = hospedeiro.querySelector<HTMLElement>(
      "[data-vitrine-meta]",
    )?.firstElementChild as HTMLElement;
    expect(linhaCategoria.textContent).toContain("Acessórios Esportivos");
    expect(linhaCategoria.textContent).toContain("EM ALTA");
    expect(linhaCategoria.textContent).toMatch(/frete gr[aá]tis/i);
  });

  it("condições de visibilidade: sem desconto não mostra preço anterior nem '% OFF'; 0,3% mostra riscado sem '0% OFF'", async () => {
    await renderizarCard(
      produto({ price: 100, originalPrice: undefined, isBestseller: true }),
    );
    expect(
      hospedeiro.querySelector("[data-vitrine-preco-anterior]"),
    ).toBeNull();
    expect(hospedeiro.textContent).not.toMatch(/% OFF/);
    expect(
      hospedeiro.querySelector("[data-vitrine-meta]")?.firstElementChild
        ?.textContent,
    ).toContain("EM ALTA");

    await renderizarCard(
      produto({ price: 99.7, originalPrice: 100, isBestseller: false }),
    );
    const linhaAnterior = hospedeiro.querySelector<HTMLElement>(
      "[data-vitrine-preco-anterior]",
    );
    expect(linhaAnterior).not.toBeNull();
    expect(linhaAnterior?.querySelector(".line-through")?.textContent).toBe(
      formatCurrency(100),
    );
    expect(linhaAnterior?.textContent).not.toMatch(/% OFF/);
  });

  it("controle: variante 'linha' não muda (mantém 'De ' visível, '17% OFF' e 'Em alta')", async () => {
    await renderizarCard(produto(), "linha");

    expect(
      hospedeiro.querySelector("[data-vitrine-preco-anterior]"),
    ).toBeNull();
    expect(textoVisivel(hospedeiro)).toContain("De ");
    expect(hospedeiro.textContent).toContain("17% OFF");
    expect(hospedeiro.textContent).toContain("Em alta");
  });
});

describe("PhoneSimulator (modo 'card') — espelha o reposicionamento do cartão em grade", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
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

  it("tira '17% OFF' e 'EM ALTA' de cima da foto e os põe no preço anterior e na categoria", async () => {
    const { PhoneSimulator } = await import(
      "@/components/admin/PhoneSimulator"
    );

    await act(async () => {
      raiz.render(
        <PhoneSimulator
          onClose={() => {}}
          formData={{
            name: "Garrafa Térmica Inox 750ml",
            description: "Descrição",
            price: "100",
            costPrice: "50",
            originalPrice: "120",
            stock: "15",
            category: "Acessórios Esportivos",
            images: ["https://example.com/garrafa.png"],
            freeShipping: false,
            isBestseller: true,
            isActive: true,
            variants: [],
          }}
          previewMode="card"
          setPreviewMode={() => {}}
          previewImgIndex={0}
          setPreviewImgIndex={() => {}}
          previewSelectedVariants={{}}
          setPreviewSelectedVariants={() => {}}
          activeDetailTab="description"
          setActiveDetailTab={() => {}}
        />,
      );
    });

    const dialogo =
      document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    const foto = Array.from(dialogo.querySelectorAll<HTMLElement>("div")).find(
      (el) => el.classList.contains("aspect-[4/5]"),
    );
    expect(foto).toBeDefined();
    expect(foto?.textContent).not.toMatch(/% OFF|EM ALTA/i);

    const categoria = Array.from(
      dialogo.querySelectorAll<HTMLElement>("p"),
    ).find((p) => p.textContent?.trim() === "Acessórios Esportivos")!;
    expect(classes(categoria)).toEqual(
      expect.arrayContaining(["min-w-0", "truncate"]),
    );
    const linhaCategoria = categoria.parentElement!;
    const seloEmAlta = Array.from(
      linhaCategoria.querySelectorAll<HTMLElement>("span"),
    ).find(
      (el) => el.textContent?.trim() === "EM ALTA" && el.querySelector("svg"),
    );
    expect(seloEmAlta).toBeDefined();
    expect(classes(seloEmAlta)).toEqual(
      expect.arrayContaining(["ml-auto", "leading-none", "shrink-0"]),
    );
    expect(classes(seloEmAlta).some((c) => /^py-/.test(c))).toBe(false);

    const riscado = dialogo.querySelector<HTMLElement>(".line-through")!;
    expect(classes(riscado)).toContain("whitespace-nowrap");
    const linhaAnterior = riscado.parentElement!;
    expect(classes(linhaAnterior)).toContain("flex-wrap");
    expect(linhaAnterior.querySelector(".sr-only")?.textContent).toBe("De: ");
    expect(textoVisivel(linhaAnterior)).not.toContain("De");

    const seloDesconto = Array.from(
      linhaAnterior.querySelectorAll<HTMLElement>("span"),
    ).find(
      (el) => el.children.length === 0 && el.textContent?.trim() === "17% OFF",
    );
    expect(seloDesconto).toBeDefined();
    expect(classes(seloDesconto)).toEqual(
      expect.arrayContaining([
        "whitespace-nowrap",
        "border-emerald-200",
        "bg-emerald-50",
        "text-emerald-700",
      ]),
    );
  });
});
