import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {},
}));

import { mesclarTocadosNoVoo } from "@/contexts/StoreContext";
import { catalogoIgual, produtoIgual } from "@/lib/comparar-produtos";
import {
  mesclarProdutoNaLista,
  registroTocadoSobreARespostaDoProduto,
} from "@/lib/mescla-de-produtos";
import type { Product, ProductVariant } from "@/types";

const VARIACAO_COMPLETA: Required<ProductVariant> = {
  id: "var-1",
  productId: "prod-1",
  sku: "SKU-VAR-1",
  codigoBarras: "7890000000011",
  name: "Tamanho",
  value: "M",
  stockIncrement: 5,
  stock: 5,
  priceOverride: 49.9,
  active: true,
  imageUrl: "https://cdn.example.com/var-1.webp",
};

function criarVariacao(
  overrides: Partial<ProductVariant> = {},
): ProductVariant {
  return {
    ...VARIACAO_COMPLETA,
    ...overrides,
  };
}

const PRODUTO_COMPLETO: Required<Product> = {
  id: "prod-1",
  name: "Camiseta Básica",
  description: "Algodão penteado",
  price: 59.9,
  costPrice: 25.0,
  originalPrice: 79.9,
  images: ["https://cdn.example.com/1.webp", "https://cdn.example.com/2.webp"],
  category: "Roupas",
  stock: 10,
  estoqueDeBase: 5,
  estoqueMinimo: 2,
  sold: 14,
  isActive: true,
  isBestseller: false,
  freeShipping: true,
  createdAt: "2026-01-01T10:00:00.000Z",
  updatedAt: "2026-01-02T10:00:00.000Z",
  createdTime: 1767261600000,
  rating: 4.8,
  reviewCount: 12,
  tags: ["verao", "algodao"],
  variants: [VARIACAO_COMPLETA],
  variantsUnavailable: false,
  metaTitle: "Camiseta Básica | Loja",
  metaDescription: "Descrição SEO",
  sku: "SKU-PROD-1",
  codigoBarras: "7890000000001",
  weightKg: 0.25,
  widthCm: 20,
  heightCm: 5,
  lengthCm: 30,
};

function criarProduto(overrides: Partial<Product> = {}): Product {
  return {
    ...PRODUTO_COMPLETO,
    ...overrides,
  };
}

function referenciaLentaComOQueOTempoRealTocou(
  lista: Product[],
  tocadosNoVoo: ReadonlyMap<string, Product | null>,
): Product[] {
  let resultado = lista;
  for (const [id, registro] of tocadosNoVoo) {
    resultado =
      mesclarProdutoNaLista(
        resultado,
        registro
          ? {
              eventType: "UPDATE",
              id,
              registro: registroTocadoSobreARespostaDoProduto(
                registro,
                resultado.find((p) => p.id === id),
              ),
            }
          : { eventType: "DELETE", id },
      ) ?? resultado;
  }
  return resultado;
}

describe("produtoIgual e catalogoIgual — comparador puro sem JSON.stringify", () => {
  it("retorna true para a mesma referência e para objetos distintos com todos os campos iguais sem chamar JSON.stringify", () => {
    const spy = vi.spyOn(JSON, "stringify");
    const a = criarProduto();
    const b = criarProduto({
      images: [...a.images],
      tags: [...(a.tags ?? [])],
      variants: [criarVariacao()],
    });

    expect(produtoIgual(a, a)).toBe(true);
    expect(produtoIgual(a, b)).toBe(true);
    expect(catalogoIgual([a], [a])).toBe(true);
    expect(catalogoIgual([a], [b])).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("detecta mudança em CADA campo escalar de Product mesmo sem trocar updatedAt", () => {
    const base = criarProduto();
    const mutacoes: Array<[string, Partial<Product>]> = [
      ["id", { id: "prod-2" }],
      ["name", { name: "Outro Nome" }],
      ["description", { description: "Outra descrição" }],
      ["price", { price: 60.0 }],
      ["costPrice", { costPrice: null }],
      ["costPrice undefined", { costPrice: undefined }],
      ["originalPrice", { originalPrice: null }],
      ["originalPrice undefined", { originalPrice: undefined }],
      ["category", { category: "Calçados" }],
      ["stock", { stock: 11 }],
      ["estoqueDeBase", { estoqueDeBase: 6 }],
      ["estoqueDeBase undefined", { estoqueDeBase: undefined }],
      ["estoqueMinimo zero", { estoqueMinimo: 0 }],
      ["estoqueMinimo null", { estoqueMinimo: null }],
      ["estoqueMinimo undefined", { estoqueMinimo: undefined }],
      ["sold", { sold: 15 }],
      ["isActive", { isActive: false }],
      ["isBestseller", { isBestseller: true }],
      ["freeShipping", { freeShipping: false }],
      ["createdAt", { createdAt: "2026-01-01T11:00:00.000Z" }],
      ["updatedAt", { updatedAt: "2026-01-03T10:00:00.000Z" }],
      ["updatedAt undefined", { updatedAt: undefined }],
      ["createdTime", { createdTime: 1767261600001 }],
      ["createdTime undefined", { createdTime: undefined }],
      ["rating", { rating: 4.9 }],
      ["rating undefined", { rating: undefined }],
      ["reviewCount", { reviewCount: 13 }],
      ["reviewCount undefined", { reviewCount: undefined }],
      ["variantsUnavailable", { variantsUnavailable: true }],
      ["variantsUnavailable undefined", { variantsUnavailable: undefined }],
      ["metaTitle", { metaTitle: "Novo título SEO" }],
      ["metaTitle undefined", { metaTitle: undefined }],
      ["metaDescription", { metaDescription: "Nova descrição SEO" }],
      ["metaDescription undefined", { metaDescription: undefined }],
      ["sku", { sku: null }],
      ["sku undefined", { sku: undefined }],
      ["codigoBarras", { codigoBarras: null }],
      ["codigoBarras undefined", { codigoBarras: undefined }],
      ["weightKg", { weightKg: 0.5 }],
      ["weightKg null", { weightKg: null }],
      ["widthCm", { widthCm: 25 }],
      ["widthCm undefined", { widthCm: undefined }],
      ["heightCm", { heightCm: 8 }],
      ["heightCm null", { heightCm: null }],
      ["lengthCm", { lengthCm: 35 }],
      ["lengthCm undefined", { lengthCm: undefined }],
    ];

    for (const [campo, mudanca] of mutacoes) {
      const outro = criarProduto(mudanca);
      expect(
        produtoIgual(base, outro),
        `deveria detectar diferença em ${campo}`,
      ).toBe(false);
    }

    const chavesCobertas = new Set<string>();
    for (const [, mudanca] of mutacoes) {
      for (const chave of Object.keys(mudanca)) {
        chavesCobertas.add(chave);
      }
    }
    for (const chaveArray of ["images", "tags", "variants"] as const) {
      chavesCobertas.add(chaveArray);
    }
    expect([...chavesCobertas].sort()).toEqual(
      Object.keys(PRODUTO_COMPLETO).sort(),
    );
  });

  it("detecta mudança em arrays images, tags e variants (tamanho, ordem, conteúdo e undefined vs [])", () => {
    const base = criarProduto();

    expect(produtoIgual(base, criarProduto({ images: [base.images[0]] }))).toBe(
      false,
    );
    expect(
      produtoIgual(
        base,
        criarProduto({ images: [base.images[1], base.images[0]] }),
      ),
    ).toBe(false);
    expect(
      produtoIgual(
        base,
        criarProduto({
          images: [base.images[0], "https://cdn.example.com/3.webp"],
        }),
      ),
    ).toBe(false);

    expect(produtoIgual(base, criarProduto({ tags: undefined }))).toBe(false);
    expect(produtoIgual(base, criarProduto({ tags: [] }))).toBe(false);
    expect(
      produtoIgual(base, criarProduto({ tags: ["algodao", "verao"] })),
    ).toBe(false);
    expect(
      produtoIgual(base, criarProduto({ tags: ["verao", "inverno"] })),
    ).toBe(false);
    expect(
      produtoIgual(
        criarProduto({ tags: undefined }),
        criarProduto({ tags: [] }),
      ),
    ).toBe(false);

    expect(produtoIgual(base, criarProduto({ variants: undefined }))).toBe(
      false,
    );
    expect(produtoIgual(base, criarProduto({ variants: [] }))).toBe(false);
    expect(
      produtoIgual(
        criarProduto({ variants: undefined }),
        criarProduto({ variants: [] }),
      ),
    ).toBe(false);
    expect(
      produtoIgual(
        base,
        criarProduto({
          variants: [criarVariacao(), criarVariacao({ id: "var-2" })],
        }),
      ),
    ).toBe(false);
  });

  it("detecta mudança em CADA campo de ProductVariant sem trocar updatedAt do produto", () => {
    const base = criarProduto();
    const mutacoesVar: Array<[string, Partial<ProductVariant>]> = [
      ["id", { id: "var-2" }],
      ["productId", { productId: "prod-9" }],
      ["sku", { sku: "SKU-OUTRO" }],
      ["sku undefined", { sku: undefined }],
      ["codigoBarras", { codigoBarras: "7899999999999" }],
      ["codigoBarras undefined", { codigoBarras: undefined }],
      ["name", { name: "Cor" }],
      ["value", { value: "G" }],
      ["stockIncrement", { stockIncrement: 6 }],
      ["stock", { stock: 9 }],
      ["stock undefined", { stock: undefined }],
      ["priceOverride", { priceOverride: 0 }],
      ["priceOverride undefined", { priceOverride: undefined }],
      ["active", { active: false }],
      ["imageUrl", { imageUrl: "https://cdn.example.com/outra.webp" }],
      ["imageUrl undefined", { imageUrl: undefined }],
    ];

    for (const [campo, mudanca] of mutacoesVar) {
      const outro = criarProduto({ variants: [criarVariacao(mudanca)] });
      expect(
        produtoIgual(base, outro),
        `deveria detectar diferença na variação (${campo})`,
      ).toBe(false);
    }

    const chavesVarianteCobertas = new Set<string>();
    for (const [, mudanca] of mutacoesVar) {
      for (const chave of Object.keys(mudanca)) {
        chavesVarianteCobertas.add(chave);
      }
    }
    expect([...chavesVarianteCobertas].sort()).toEqual(
      Object.keys(VARIACAO_COMPLETA).sort(),
    );
  });

  it("trata NaN, undefined, null e 0 corretamente via Object.is", () => {
    const comNaN1 = criarProduto({
      createdTime: Number.NaN,
      rating: Number.NaN,
    });
    const comNaN2 = criarProduto({
      createdTime: Number.NaN,
      rating: Number.NaN,
    });
    const comUndefined = criarProduto({
      createdTime: undefined,
      rating: undefined,
    });
    const comZero = criarProduto({ estoqueMinimo: 0 });
    const comNull = criarProduto({ estoqueMinimo: null });
    const semEstoqueMinimo = criarProduto({ estoqueMinimo: undefined });

    expect(produtoIgual(comNaN1, comNaN2)).toBe(true);
    expect(produtoIgual(comNaN1, comUndefined)).toBe(false);
    expect(produtoIgual(comZero, comNull)).toBe(false);
    expect(produtoIgual(comZero, semEstoqueMinimo)).toBe(false);
    expect(produtoIgual(comNull, semEstoqueMinimo)).toBe(false);
  });

  it("catalogoIgual falha rápido por tamanho e detecta alteração no início, meio ou fim", () => {
    const spy = vi.spyOn(JSON, "stringify");
    const a = [
      criarProduto({ id: "p1" }),
      criarProduto({ id: "p2" }),
      criarProduto({ id: "p3" }),
    ];
    const b = [
      criarProduto({ id: "p1" }),
      criarProduto({ id: "p2" }),
      criarProduto({ id: "p3" }),
    ];

    expect(catalogoIgual(a, b)).toBe(true);
    expect(catalogoIgual([], [])).toBe(true);
    expect(catalogoIgual(a, a.slice(0, 2))).toBe(false);
    expect(catalogoIgual(a, [a[0], a[2], a[1]])).toBe(false);
    expect(
      catalogoIgual(a, [a[0], criarProduto({ id: "p2", rating: 3.5 }), a[2]]),
    ).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("mesclarTocadosNoVoo — equivalência exata em O(N + K) com mesclarProdutoNaLista", () => {
  it("retorna a própria referência da lista quando tocadosNoVoo está vazio", () => {
    const lista = [criarProduto({ id: "p1" }), criarProduto({ id: "p2" })];
    const vazia = new Map<string, Product | null>();

    expect(mesclarTocadosNoVoo(lista, vazia)).toBe(lista);
  });

  it("produz saída idêntica a mesclarProdutoNaLista em inserções, atualizações (com união de variações) e deleções", () => {
    const p1 = criarProduto({
      id: "p1",
      variants: [
        criarVariacao({ id: "v1", productId: "p1", stockIncrement: 4 }),
        criarVariacao({ id: "v2", productId: "p1", stockIncrement: 6 }),
      ],
      stock: 10,
    });
    const p2 = criarProduto({ id: "p2", name: "Deletado na corrida" });
    const p3 = criarProduto({ id: "p3", name: "Intocado" });
    const p4 = criarProduto({ id: "p4", price: 99 });
    const lista = [p1, p2, p3, p4];

    const tocados = new Map<string, Product | null>([
      ["p2", null],
      ["novo-1", criarProduto({ id: "novo-1", name: "Novo 1" })],
      [
        "p1",
        criarProduto({
          id: "p1",
          price: 75,
          estoqueDeBase: 3,
          variants: [
            criarVariacao({
              id: "v2",
              productId: "p1",
              stockIncrement: 12,
              priceOverride: 69,
            }),
            criarVariacao({ id: "v3", productId: "p1", stockIncrement: 8 }),
          ],
        }),
      ],
      ["ausente-deletado", null],
      ["novo-2", criarProduto({ id: "novo-2", name: "Novo 2" })],
      ["p4", criarProduto({ id: "p4", price: 120, stock: 2 })],
    ]);

    const esperado = referenciaLentaComOQueOTempoRealTocou(lista, tocados);
    const obtido = mesclarTocadosNoVoo(lista, tocados);

    expect(obtido).toEqual(esperado);
    expect(obtido.map((p) => p.id)).toEqual([
      "p1",
      "p3",
      "p4",
      "novo-1",
      "novo-2",
    ]);
    // Produto intocado preserva a referência original
    expect(obtido[1]).toBe(p3);
    // União de variações de p1: v1 (4) + v2 (12) + v3 (8) = 24
    expect(obtido[0].variants?.map((v) => v.id)).toEqual(["v1", "v2", "v3"]);
    expect(obtido[0].stock).toBe(24);
  });

  it("mantém equivalência exata em catálogo grande (2.000 produtos + 100 tocados em voo)", () => {
    const lista: Product[] = Array.from({ length: 2000 }, (_, indice) =>
      criarProduto({
        id: `prod-${indice}`,
        name: `Produto ${indice}`,
        price: 10 + (indice % 50),
        variants:
          indice % 3 === 0
            ? [
                criarVariacao({
                  id: `var-${indice}-a`,
                  productId: `prod-${indice}`,
                  stockIncrement: 5,
                }),
              ]
            : [],
      }),
    );

    const tocados = new Map<string, Product | null>();
    // 40 atualizações espalhadas
    for (let i = 0; i < 40; i++) {
      const idx = i * 47;
      tocados.set(
        `prod-${idx}`,
        criarProduto({
          id: `prod-${idx}`,
          name: `Produto ${idx} Ao Vivo`,
          price: 199 + i,
          variants: [
            criarVariacao({
              id: `var-${idx}-ao-vivo`,
              productId: `prod-${idx}`,
              stockIncrement: 9,
            }),
          ],
        }),
      );
    }
    // 30 deleções de itens existentes
    for (let i = 0; i < 30; i++) {
      const idx = i * 53 + 1;
      tocados.set(`prod-${idx}`, null);
    }
    // 20 inserções novas (ordem de inserção no Map importa)
    for (let i = 0; i < 20; i++) {
      tocados.set(
        `novo-voo-${i}`,
        criarProduto({
          id: `novo-voo-${i}`,
          name: `Novo no voo ${i}`,
          price: 300 + i,
        }),
      );
    }
    // 10 deleções de ids que não estão na resposta
    for (let i = 0; i < 10; i++) {
      tocados.set(`fantasma-${i}`, null);
    }

    const esperado = referenciaLentaComOQueOTempoRealTocou(lista, tocados);
    const obtido = mesclarTocadosNoVoo(lista, tocados);

    expect(obtido).toEqual(esperado);
    expect(obtido).toHaveLength(2000 - 30 + 20);
  });
});
