// @vitest-environment jsdom
//
// Produtos com variações de preços diferentes (`precoDeVitrine(...).aPartirDe`
// === true): os selos "% OFF", "-X%" e "Economize R$ X" precisam dizer "até",
// como `PremiumOffers.tsx` já faz, para não prometer o desconto da opção mais
// barata como se valesse para todas. Quando há preço único (ou variação
// escolhida), o "até" não aparece.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CorpoDaFolhaDeOpcoes,
  FolhaDeOpcoes,
} from "@/components/ui/custom/FolhaDeOpcoes";
import { PremiumOffers } from "@/components/ui/custom/PremiumOffers";
import { ProductCard } from "@/components/ui/custom/ProductCard";
import type { Product, ProductVariant } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      enableReviews: false,
      freeShippingMin: 0,
      storeCity: "Sao Paulo",
      storeState: "SP",
      shareText: "Olha que achei!",
    },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: () => {} }),
}));

vi.mock("@/utils/cartAnimation", () => ({
  triggerFlyingCartAnimation: () => {},
}));

vi.mock("@/utils/haptic", () => ({
  haptic: { light() {}, medium() {}, heavy() {} },
}));

vi.mock("@/components/LazyImage", () => ({
  LazyImage: ({
    src,
    alt,
    className,
  }: { src: string; alt: string; className?: string }) => (
    <img src={src} alt={alt} className={className} />
  ),
}));

vi.mock("embla-carousel-react", () => ({
  default: vi.fn(() => [
    () => {},
    {
      selectedScrollSnap: () => 0,
      on: () => {},
      off: () => {},
      scrollNext: () => {},
    },
  ]),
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

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

await import("@/components/ui/custom/OfertasCompactas");
await import("@/components/ui/custom/OfertasLateral");
await import("@/components/ui/custom/OfertasLateralDuplo");

const opcao = (
  productId: string,
  value: string,
  priceOverride?: number,
  stockIncrement = 5,
): ProductVariant => ({
  id: `${productId}-${value}`,
  productId,
  name: "Tamanho",
  value,
  stockIncrement,
  priceOverride,
  active: true,
});

const produto = (id: string, ajustes: Partial<Product> = {}): Product => ({
  id,
  name: `Produto ${id}`,
  description: "Descrição de teste",
  price: 50,
  originalPrice: 100,
  images: ["https://exemplo.test/a.png"],
  category: "Teste",
  stock: 10,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date(0).toISOString(),
  ...ajustes,
});

const textoLimpo = (el: Element | null) =>
  (el?.textContent ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();

describe("selo de desconto e economia dizem 'até' quando aPartirDe é true", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.getElementById("product-structured-data")?.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  describe("OfertasCompactas", () => {
    it("cartão largo (1 oferta) com variações de preços diferentes diz 'até 50% OFF' e 'Economize até R$ 50,00'", async () => {
      const faixa = produto("faixa", {
        variants: [opcao("faixa", "P", 50), opcao("faixa", "G", 80)],
      });
      await act(async () => {
        root.render(
          <PremiumOffers
            products={[faixa]}
            favorites={[]}
            layout="compacto"
            onAddToCart={vi.fn()}
            onProductClick={vi.fn()}
            onToggleFavorite={vi.fn()}
            title="Ofertas"
          />,
        );
      });

      const selo = host.querySelector("[data-selo-desconto]");
      expect(textoLimpo(selo)).toBe("até 50% OFF");
      expect(textoLimpo(host)).toContain("Economize até R$ 50,00");
    });

    it("cartão estreito (2+ ofertas): diz 'até 50% OFF' na faixa e '50% OFF' sem 'até' no preço único", async () => {
      const faixa = produto("faixa", {
        variants: [opcao("faixa", "P", 50), opcao("faixa", "G", 80)],
      });
      const unico = produto("unico", {
        variants: [opcao("unico", "P", 50), opcao("unico", "G", 50)],
      });
      await act(async () => {
        root.render(
          <PremiumOffers
            products={[faixa, unico]}
            favorites={[]}
            layout="compacto"
            onAddToCart={vi.fn()}
            onProductClick={vi.fn()}
            onToggleFavorite={vi.fn()}
            title="Ofertas"
          />,
        );
      });

      const cartoes = Array.from(
        host.querySelectorAll<HTMLElement>("[data-oferta-compacta]"),
      );
      const seloFaixa = cartoes
        .find((c) => c.dataset.ofertaCompacta === "faixa")
        ?.querySelector("[data-selo-desconto]");
      const seloUnico = cartoes
        .find((c) => c.dataset.ofertaCompacta === "unico")
        ?.querySelector("[data-selo-desconto]");
      expect(textoLimpo(seloFaixa ?? null)).toBe("até 50% OFF");
      expect(textoLimpo(seloUnico ?? null)).toBe("50% OFF");
    });
  });

  describe.each([
    ["lateral", "[data-oferta-lateral]", "ofertaLateral"],
    ["lateral-duplo", "[data-oferta-lateral-duplo]", "ofertaLateralDuplo"],
  ] as const)("Ofertas (%s)", (layout, seletor, chaveDataset) => {
    it("diz 'até 50% OFF' com variações de preços diferentes e '50% OFF' sem 'até' quando preço é único", async () => {
      const faixa = produto("faixa", {
        variants: [opcao("faixa", "P", 50), opcao("faixa", "G", 80)],
      });
      const unico = produto("unico", {
        variants: [opcao("unico", "P", 50), opcao("unico", "G", 50)],
      });
      await act(async () => {
        root.render(
          <PremiumOffers
            products={[faixa, unico]}
            favorites={[]}
            layout={layout}
            onAddToCart={vi.fn()}
            onProductClick={vi.fn()}
            onToggleFavorite={vi.fn()}
            title="Ofertas"
          />,
        );
      });

      const cartoes = Array.from(host.querySelectorAll<HTMLElement>(seletor));
      const seloFaixa = cartoes
        .find((c) => c.dataset[chaveDataset] === "faixa")
        ?.querySelector("[data-selo-desconto]");
      const seloUnico = cartoes
        .find((c) => c.dataset[chaveDataset] === "unico")
        ?.querySelector("[data-selo-desconto]");
      expect(textoLimpo(seloFaixa ?? null)).toBe("até 50% OFF");
      expect(textoLimpo(seloUnico ?? null)).toBe("50% OFF");
    });
  });

  describe.each(["card", "linha"] as const)("ProductCard (%s)", (layout) => {
    it("diz 'até 20% OFF' antes de escolher e perde o 'até' ao escolher a variação", async () => {
      const faixa = produto("card-faixa", {
        price: 80,
        originalPrice: 100,
        variants: [
          opcao("card-faixa", "P"),
          opcao("card-faixa", "G", 90),
        ],
      });
      await act(async () => {
        root.render(
          <ProductCard
            product={faixa}
            isFavorite={false}
            onToggleFavorite={() => {}}
            onClick={() => {}}
            showRating={false}
            layout={layout}
            onAddToCartWithVariants={vi.fn()}
          />,
        );
      });

      expect(textoLimpo(host)).toContain("até 20% OFF");

      await act(async () => {
        host
          .querySelector<HTMLButtonElement>(
            'button[data-testid="product-card-action"]',
          )
          ?.click();
      });
      const botaoG = Array.from(
        document.querySelectorAll<HTMLButtonElement>("button"),
      ).find(
        (b) =>
          b.getAttribute("aria-label") === "G" || b.textContent?.trim() === "G",
      );
      expect(botaoG).toBeTruthy();
      await act(async () => botaoG!.click());

      expect(textoLimpo(host)).toContain("10% OFF");
      expect(textoLimpo(host)).not.toContain("até 10% OFF");
    });

    it("controle: preço único não exibe 'até'", async () => {
      const unico = produto("card-unico", { price: 80, originalPrice: 100 });
      await act(async () => {
        root.render(
          <ProductCard
            product={unico}
            isFavorite={false}
            onToggleFavorite={() => {}}
            onClick={() => {}}
            showRating={false}
            layout={layout}
            onAddToCart={() => 1}
          />,
        );
      });

      expect(textoLimpo(host)).toContain("20% OFF");
      expect(textoLimpo(host)).not.toContain("até 20% OFF");
    });
  });

  describe("ProductView", () => {
    it("diz 'até 29% OFF' antes de escolher e '14% OFF' sem 'até' ao escolher G", async () => {
      const { ProductView } = await import("@/views/customer/ProductView");
      const faixa = produto("view-faixa", {
        price: 50,
        originalPrice: 70,
        variants: [
          opcao("view-faixa", "P", 50),
          opcao("view-faixa", "G", 60),
        ],
      });
      await act(async () => {
        root.render(
          <ProductView
            product={faixa}
            isFavorite={false}
            onToggleFavorite={() => {}}
            onAddToCart={vi.fn()}
            onBack={vi.fn()}
            onNavigate={vi.fn()}
          />,
        );
      });

      expect(textoLimpo(host)).toContain("até 29% OFF");

      const spanG = [...host.querySelectorAll("button span")].find(
        (el) => el.textContent === "G",
      );
      await act(async () => {
        spanG?.closest("button")?.click();
      });

      expect(textoLimpo(host)).toContain("14% OFF");
      expect(textoLimpo(host)).not.toContain("até 14% OFF");
    });
  });

  describe("FolhaDeOpcoes", () => {
    it("diz 'até -20%' quando aPartirDe é true e '-20%' sem 'até' quando é false", async () => {
      const p = produto("folha", { price: 80, originalPrice: 100 });
      const montarFolha = async (aPartirDe: boolean) => {
        await act(async () => {
          root.render(
            <FolhaDeOpcoes aberta onMudar={() => {}}>
              <CorpoDaFolhaDeOpcoes
                id="f"
                product={p}
                modelo={{ eixos: [] } as never}
                escolhas={new Map()}
                eixoAberto={null}
                aviso={null}
                imagem=""
                preco={80}
                aPartirDe={aPartirDe}
                estoque={10}
                quantidade={1}
                indisponivel={false}
                cartStatus="idle"
                avisoDeAdicionado=""
                onAbrirEixo={() => {}}
                onEscolher={() => {}}
                onQuantidade={() => {}}
                onAdicionar={() => {}}
                onDetalhes={() => {}}
              />
            </FolhaDeOpcoes>,
          );
        });
      };

      await montarFolha(true);
      expect(textoLimpo(document.body)).toContain("até -20%");

      await montarFolha(false);
      expect(textoLimpo(document.body)).toContain("-20%");
      expect(textoLimpo(document.body)).not.toContain("até -20%");
    });
  });
});
