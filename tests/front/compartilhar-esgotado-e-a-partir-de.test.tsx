// @vitest-environment jsdom
//
// Defeito 6 (compartilhar no WhatsApp na ficha do produto):
// Antes, `ProductView.handleShare` passava sempre `preco: reais(precoExibido)`
// para `montarMensagemDeCompartilhar`, sem sinalizar `isOutOfStock` nem
// `vitrine?.aPartirDe`. A amiga recebia "Olha que achei! <Nome> por R$ 49,90"
// mesmo com o produto esgotado (contradizendo a prévia "Esgotado") ou quando só
// uma opção custava R$ 49,90 e o restante era mais caro.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PRESETS } from "@/components/admin/minha-loja/modelos-de-mensagem";
import { montarMensagemDeCompartilhar } from "@/lib/mensagem-de-compartilhar";
import type { Product } from "@/types";

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let shareTextDaLoja = "Olha que achei!";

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
    config: {
      enableReviews: false,
      storeCity: "Sao Paulo",
      storeState: "SP",
      shareText: shareTextDaLoja,
    },
    isLoaded: true,
    catalogoDaRedeAplicado: true,
  }),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LINK = "https://loja.exemplo/product-detail?id=p1";

describe("montarMensagemDeCompartilhar — esgotado e 'a partir de'", () => {
  it("esgotado sem marcador: mantém o prefixo e o nome, sem anunciar preço", () => {
    const res = montarMensagemDeCompartilhar("Olha que achei!", {
      nome: "Blusa Tricô",
      preco: "R$ 49,90",
      link: LINK,
      esgotado: true,
    });
    expect(res.texto).toBe("Olha que achei! Blusa Tricô");
    expect(res.temLink).toBe(false);
    expect(res.completa).toBe(`Olha que achei! Blusa Tricô - ${LINK}`);
    expect(res.completa).not.toContain("49,90");
    expect(res.completa).not.toContain("R$");
  });

  it("esgotado com modelo que anuncia [preco]: cai no nome + link, sem preço nem texto promocional", () => {
    const res = montarMensagemDeCompartilhar(
      "⚠️ ATENÇÃO: Últimas unidades de [nome] em estoque por [preco]! [link]",
      {
        nome: "Blusa Tricô",
        preco: "R$ 49,90",
        link: LINK,
        esgotado: true,
      },
    );
    expect(res.texto).toBe("Blusa Tricô");
    expect(res.temLink).toBe(false);
    expect(res.completa).toBe(`Blusa Tricô - ${LINK}`);
    expect(res.completa).not.toContain("49,90");
    expect(res.completa).not.toContain("em estoque");
  });

  it("esgotado com modelo personalizado sem [preco]: respeita o modelo", () => {
    const res = montarMensagemDeCompartilhar("Veja [nome]: [link]", {
      nome: "Blusa Tricô",
      preco: "R$ 49,90",
      link: LINK,
      esgotado: true,
    });
    expect(res.texto).toBe(`Veja Blusa Tricô: ${LINK}`);
    expect(res.temLink).toBe(true);
    expect(res.completa).toBe(`Veja Blusa Tricô: ${LINK}`);
  });

  it("aPartirDe sem marcador: usa 'a partir de R$ ...' no lugar de 'por R$ ...'", () => {
    const res = montarMensagemDeCompartilhar("Olha que achei!", {
      nome: "Vestido Midi",
      preco: "R$ 49,90",
      link: LINK,
      aPartirDe: true,
    });
    expect(res.texto).toBe("Olha que achei! Vestido Midi a partir de R$ 49,90");
    expect(res.completa).toBe(
      `Olha que achei! Vestido Midi a partir de R$ 49,90 - ${LINK}`,
    );
  });

  it("aPartirDe com preset 'por apenas [preco]' ou 'por [preco]': não duplica 'por a partir de'", () => {
    const apenas = montarMensagemDeCompartilhar(
      "Confira: [nome] por apenas [preco]! Acesse: [link]",
      {
        nome: "Vestido Midi",
        preco: "R$ 49,90",
        link: LINK,
        aPartirDe: true,
      },
    );
    expect(apenas.texto).toBe(
      `Confira: Vestido Midi a partir de R$ 49,90! Acesse: ${LINK}`,
    );
    expect(apenas.texto).not.toContain("por a partir de");

    const simples = montarMensagemDeCompartilhar(
      "Leve: [nome] por [preco] ([link])",
      {
        nome: "Vestido Midi",
        preco: "R$ 49,90",
        link: LINK,
        aPartirDe: true,
      },
    );
    expect(simples.texto).toBe(
      `Leve: Vestido Midi a partir de R$ 49,90 (${LINK})`,
    );

    const isolado = montarMensagemDeCompartilhar("[nome] - [preco] [link]", {
      nome: "Vestido Midi",
      preco: "R$ 49,90",
      link: LINK,
      aPartirDe: true,
    });
    expect(isolado.texto).toBe(`Vestido Midi - a partir de R$ 49,90 ${LINK}`);
  });

  it("aPartirDe com nome contendo '$&' e 'por [preco]': mantém o nome literal numa única passada", () => {
    const res = montarMensagemDeCompartilhar(
      "Confira [nome] por [preco] [link]",
      {
        nome: "Kit $& por [preco]",
        preco: "R$ 49,90",
        link: LINK,
        aPartirDe: true,
      },
    );
    expect(res.texto).toBe(
      `Confira Kit $& por [preco] a partir de R$ 49,90 ${LINK}`,
    );
  });

  it("aPartirDe em todos os modelos oficiais de Minha loja: português correto, sem 'para/de/por a partir de'", () => {
    for (const preset of PRESETS) {
      const res = montarMensagemDeCompartilhar(preset.text, {
        nome: "Vestido Midi",
        preco: "R$ 49,90",
        link: LINK,
        aPartirDe: true,
      });
      expect(res.texto, preset.name).toContain("a partir de R$ 49,90");
      expect(res.texto, preset.name).not.toMatch(
        /\b(por|para|de)\s+a\s+partir\s+de\b/i,
      );
      expect(res.texto, preset.name).not.toMatch(
        /\ba\s+partir\s+de\s+a\s+partir\s+de\b/i,
      );
      expect(res.texto, preset.name).not.toMatch(/\[(nome|preco|link)\]/i);
    }

    const precoBaixou = PRESETS.find((p) => p.name === "Preço Baixou");
    expect(precoBaixou).toBeDefined();
    expect(
      montarMensagemDeCompartilhar(precoBaixou!.text, {
        nome: "Vestido Midi",
        preco: "R$ 49,90",
        link: LINK,
        aPartirDe: true,
      }).texto,
    ).toBe(
      `🚨 CORRE! O preço do Vestido Midi baixou: a partir de R$ 49,90. Clique no link e aproveite antes que suba de novo: ${LINK}`,
    );

    const economia = PRESETS.find((p) => p.name === "Economia Garantida");
    expect(economia).toBeDefined();
    expect(
      montarMensagemDeCompartilhar(economia!.text, {
        nome: "Vestido Midi",
        preco: "R$ 49,90",
        link: LINK,
        aPartirDe: true,
      }).texto,
    ).toBe(
      `💰 Economize de verdade! Vestido Midi com preço imbatível a partir de R$ 49,90 só hoje: ${LINK}`,
    );

    const ultimaChance = PRESETS.find((p) => p.name === "Última Chance");
    expect(ultimaChance).toBeDefined();
    expect(
      montarMensagemDeCompartilhar(ultimaChance!.text, {
        nome: "Vestido Midi",
        preco: "R$ 49,90",
        link: LINK,
        aPartirDe: true,
      }).texto,
    ).toBe(
      `⏰ Última chance de garantir o Vestido Midi pelo preço promocional a partir de R$ 49,90. Clique agora: ${LINK}`,
    );
  });
});

function produtoBase(extra: Partial<Product> = {}): Product {
  return {
    id: "prod-share-6",
    name: "Jaqueta Jeans",
    description: "Descrição",
    price: 49.9,
    images: ["https://cdn.exemplo.com/jaqueta.jpg"],
    category: "casacos",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    variants: [],
    ...extra,
  };
}

describe("ProductView — botão Compartilhar coerente com esgotado e faixa de preço", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let textoCopiado: string;

  beforeEach(() => {
    shareTextDaLoja = "Olha que achei!";
    textoCopiado = "";
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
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
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (texto: string) => {
          textoCopiado = texto;
          return Promise.resolve();
        },
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.getElementById("product-structured-data")?.remove();
    vi.unstubAllGlobals();
  });

  async function montarECompartilhar(produto: Product) {
    const { ProductView } = await import("@/views/customer/ProductView");
    await act(async () => {
      raiz.render(
        <ProductView
          product={produto}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={() => {}}
          onBack={() => {}}
        />,
      );
    });
    const botaoShare = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Compartilhar"]',
    );
    expect(botaoShare).not.toBeNull();
    await act(async () => {
      botaoShare!.click();
      await Promise.resolve();
    });
    return textoCopiado;
  }

  it("produto esgotado (estoque 0): mensagem compartilhada não anuncia preço", async () => {
    const texto = await montarECompartilhar(produtoBase({ stock: 0 }));
    expect(texto).toContain("Olha que achei! Jaqueta Jeans - ");
    expect(texto).not.toContain("49,90");
    expect(texto).not.toContain("R$");
  });

  it("grade legada com Cor em estoque e Tamanho zerado: não anuncia preço no compartilhar", async () => {
    shareTextDaLoja =
      "Confira este produto incrível: [nome] por apenas [preco]! Acesse: [link]";
    const texto = await montarECompartilhar(
      produtoBase({
        stock: 5,
        variants: [
          {
            id: "v-cor",
            productId: "prod-share-6",
            name: "Cor",
            value: "Azul",
            stockIncrement: 5,
            active: true,
          },
          {
            id: "v-tam",
            productId: "prod-share-6",
            name: "Tamanho",
            value: "M",
            stockIncrement: 0,
            active: true,
          },
        ],
      }),
    );
    expect(texto).toContain("Jaqueta Jeans - ");
    expect(texto).not.toContain("49,90");
    expect(texto).not.toContain("R$");
  });

  it("variações de preços diferentes: sem escolha diz 'a partir de R$ 49,90'; após escolher G diz 'por R$ 89,90'", async () => {
    shareTextDaLoja = "Confira: [nome] por apenas [preco]! [link]";
    const produto = produtoBase({
      price: 49.9,
      variants: [
        {
          id: "v-p",
          productId: "prod-share-6",
          name: "Tamanho",
          value: "P",
          stockIncrement: 3,
          priceOverride: 49.9,
          active: true,
        },
        {
          id: "v-g",
          productId: "prod-share-6",
          name: "Tamanho",
          value: "G",
          stockIncrement: 3,
          priceOverride: 89.9,
          active: true,
        },
      ],
    });

    const semEscolha = await montarECompartilhar(produto);
    expect(semEscolha).toContain("Jaqueta Jeans a partir de R$ 49,90");
    expect(semEscolha).not.toContain("por a partir de");

    const spanG = [...hospedeiro.querySelectorAll("button span")].find(
      (el) => el.textContent === "G",
    );
    const botaoG = spanG?.closest("button") as HTMLButtonElement | null;
    expect(botaoG).not.toBeNull();
    await act(async () => {
      botaoG!.click();
    });

    const botaoShare = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Compartilhar"]',
    );
    await act(async () => {
      botaoShare!.click();
      await Promise.resolve();
    });
    expect(textoCopiado).toContain("Jaqueta Jeans por apenas R$ 89,90");
    expect(textoCopiado).not.toContain("a partir de");
  });
});
