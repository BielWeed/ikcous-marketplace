// ORDENAR A VITRINE CALCULA O PREÇO E O ESTOQUE DE CADA PRODUTO UMA VEZ SÓ
// (loja grande, 01/12/2026).
//
// O DEFEITO: a lista da Home (com e sem busca) ordenava chamando
// `precoDeVitrine` e `produtoDisponivel` DENTRO da comparação -- duas vezes por
// comparação, ~2 x n log n vezes (1.500 produtos com 40 variações: ~30 mil
// varreduras das variações a cada letra da busca ou troca de ordenação).
//
// O CONSERTO: `ordenarListaDaHome` calcula os dois uma vez por produto antes
// de ordenar. A ORDEM tem de ser exatamente a de antes (a regra de antes está
// copiada aqui como referência).
import { afterEach, describe, expect, it, vi } from "vitest";

const contagem = vi.hoisted(() => ({ preco: 0, disponivel: 0 }));

vi.mock("@/lib/preco-de-vitrine", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/preco-de-vitrine")>();
  return {
    ...original,
    precoDeVitrine: (...args: Parameters<typeof original.precoDeVitrine>) => {
      contagem.preco += 1;
      return original.precoDeVitrine(...args);
    },
  };
});

vi.mock("@/lib/vitrine", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/vitrine")>();
  return {
    ...original,
    produtoDisponivel: (
      ...args: Parameters<typeof original.produtoDisponivel>
    ) => {
      contagem.disponivel += 1;
      return original.produtoDisponivel(...args);
    },
  };
});

import { ordenarListaDaHome } from "@/lib/ordenacao-da-home";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import { produtoDisponivel } from "@/lib/vitrine";
import type { Product, SortOption } from "@/types";

/** Catálogo determinístico com preço, estoque, data e opções variados (e empates). */
function catalogo(): Product[] {
  return Array.from({ length: 60 }, (_, i) => {
    const comOpcoes = i % 3 === 0;
    return {
      id: `p${String((i * 37) % 60).padStart(2, "0")}`,
      name: `Produto ${i}`,
      description: "",
      price: 10 + ((i * 7) % 13),
      images: [],
      category: "Roupas",
      stock: i % 5 === 0 ? 0 : 3,
      sold: 0,
      isActive: true,
      isBestseller: false,
      freeShipping: false,
      createdAt: "2026-01-01T00:00:00Z",
      // empates de data de propósito (o id desempata)
      createdTime: i % 4 === 0 ? undefined : 1_000 + ((i * 11) % 7),
      variants: comOpcoes
        ? [
            {
              id: `v${i}a`,
              name: "Tamanho",
              value: "P",
              active: true,
              stockIncrement: i % 2,
              priceOverride: 5 + (i % 9),
            },
            {
              id: `v${i}b`,
              name: "Tamanho",
              value: "G",
              active: true,
              stockIncrement: 1,
            },
          ]
        : undefined,
    } as Product;
  });
}

/** A regra de ANTES, byte a byte (HomeView.tsx, base 1.5.256). */
function ordenarComoAntes(
  lista: Product[],
  sortBy: SortOption,
  pontos: Map<string, number> | null,
): Product[] {
  return [...lista].sort((a, b) => {
    const aAvailable = produtoDisponivel(a) ? 1 : 0;
    const bAvailable = produtoDisponivel(b) ? 1 : 0;
    if (aAvailable !== bAvailable) {
      return bAvailable - aAvailable;
    }
    const porData = (b.createdTime ?? 0) - (a.createdTime ?? 0);
    const desempate = porData || a.id.localeCompare(b.id);
    switch (sortBy) {
      case "price-asc":
        return precoDeVitrine(a).preco - precoDeVitrine(b).preco || desempate;
      case "price-desc":
        return precoDeVitrine(b).preco - precoDeVitrine(a).preco || desempate;
      default:
        return pontos
          ? (pontos.get(b.id) ?? 0) - (pontos.get(a.id) ?? 0) || desempate
          : desempate;
    }
  });
}

afterEach(() => {
  contagem.preco = 0;
  contagem.disponivel = 0;
});

const pontosDeBusca = () =>
  new Map(catalogo().map((p, i) => [p.id, (i * 13) % 5]));

describe("ordenarListaDaHome — mesma ordem de antes", () => {
  it.each([
    ["Relevância sem busca", "default", null],
    ["Relevância com busca", "default", "busca"],
    ["menor preço", "price-asc", null],
    ["maior preço", "price-desc", null],
    ["menor preço com busca", "price-asc", "busca"],
  ] as const)("%s", (_nome, sortBy, comBusca) => {
    const pontos = comBusca ? pontosDeBusca() : null;
    const esperado = ordenarComoAntes(catalogo(), sortBy, pontos).map(
      (p) => p.id,
    );
    const obtido = ordenarListaDaHome(catalogo(), sortBy, pontos).map(
      (p) => p.id,
    );
    expect(obtido).toEqual(esperado);
  });
});

describe("ordenarListaDaHome — cada produto é calculado uma vez só", () => {
  it("menor/maior preço: um precoDeVitrine e um produtoDisponivel por produto", () => {
    for (const sortBy of ["price-asc", "price-desc"] as const) {
      contagem.preco = 0;
      contagem.disponivel = 0;
      const lista = catalogo();
      ordenarListaDaHome(lista, sortBy, null);
      expect(contagem.preco, sortBy).toBe(lista.length);
      expect(contagem.disponivel, sortBy).toBe(lista.length);
    }
  });

  it("Relevância: nenhum preço calculado; disponibilidade uma vez por produto", () => {
    const lista = catalogo();
    ordenarListaDaHome(lista, "default", pontosDeBusca());
    expect(contagem.preco).toBe(0);
    expect(contagem.disponivel).toBe(lista.length);
  });

  it("ordena a própria lista recebida (como o .sort de antes) e a devolve", () => {
    const lista = catalogo();
    expect(ordenarListaDaHome(lista, "default", null)).toBe(lista);
  });
});
