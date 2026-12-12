// Truth Gate: o menor preço à venda do axioma "De" (`menorPrecoAVenda`) é uma
// CÓPIA LOCAL da regra de `precosPossiveis(produto, false)` da vitrine
// (`src/lib/preco-de-vitrine.ts`), porque o truth_gate não pode importar nada
// (ver `truth-gate-nao-importa-nada-de-fora.test.ts`). Este teste é a trava da
// cópia: para qualquer grade, as duas contas dão o MESMO número, bit a bit.
// Se um dia a regra da vitrine mudar, este teste cai e a cópia tem de seguir.
import { precosPossiveis } from "@/lib/preco-de-vitrine";
import { menorPrecoAVenda } from "@/utils/truth_gate";
import { describe, expect, it } from "vitest";

/** A conta de antes (lote 324): `Math.min` do base com `precosPossiveis(…, false)`. */
function viaVitrine(price: number, variants: unknown[]): number {
  return Math.min(
    price,
    ...precosPossiveis(
      {
        price,
        variants: variants.filter(
          (v: unknown) => v != null && typeof v === "object",
        ) as never[],
      },
      false,
    ),
  );
}

const v = (
  name: string,
  priceOverride: unknown,
  active: unknown = true,
  stockIncrement = 5,
) => ({
  name,
  value: `${name}-${String(priceOverride)}`,
  priceOverride,
  active,
  stockIncrement,
});

interface Caso {
  titulo: string;
  price: number;
  variants: unknown[];
  esperado: number;
}

const CASOS: Caso[] = [
  { titulo: "sem variação nenhuma", price: 100, variants: [], esperado: 100 },
  {
    titulo: "variação mais barata que o base",
    price: 100,
    variants: [v("Tamanho", 70), v("Tamanho", 100)],
    esperado: 70,
  },
  {
    titulo: "variação mais cara que o base não sobe o menor",
    price: 100,
    variants: [v("Tamanho", 150), v("Tamanho", 120)],
    esperado: 100,
  },
  {
    titulo: "priceOverride 0 é preço válido (brinde)",
    price: 100,
    variants: [v("Tamanho", 0)],
    esperado: 0,
  },
  {
    titulo: "priceOverride negativo é ignorado",
    price: 100,
    variants: [v("Tamanho", -5)],
    esperado: 100,
  },
  {
    titulo: "priceOverride NaN é ignorado",
    price: 100,
    variants: [v("Tamanho", Number.NaN)],
    esperado: 100,
  },
  {
    titulo: "priceOverride null/undefined é ignorado",
    price: 100,
    variants: [v("Tamanho", null), v("Tamanho", undefined)],
    esperado: 100,
  },
  {
    titulo: "variação inativa barata não conta",
    price: 100,
    variants: [v("Tamanho", 10, false), v("Tamanho", 90)],
    esperado: 90,
  },
  {
    titulo: "só o grupo principal (nome menor) conta; o secundário barato não",
    price: 100,
    variants: [v("Cor", 80), v("Tamanho", 20)],
    esperado: 80,
  },
  {
    titulo: "o grupo principal é o de nome menor mesmo vindo depois na lista",
    price: 100,
    variants: [v("Tamanho", 20), v("Cor", 80)],
    esperado: 80,
  },
  {
    titulo: "grade só de inativas volta ao base",
    price: 100,
    variants: [v("Tamanho", 10, false), v("Tamanho", 20, false)],
    esperado: 100,
  },
  {
    titulo: "estoque zero não muda nada (a conta não olha estoque)",
    price: 100,
    variants: [v("Tamanho", 30, true, 0)],
    esperado: 30,
  },
  {
    titulo: "centavos",
    price: 99.9,
    variants: [v("Tamanho", 49.99), v("Tamanho", 49.995)],
    esperado: 49.99,
  },
  {
    titulo: "priceOverride -0 vira 0, nunca -0",
    price: 100,
    variants: [v("Tamanho", -0)],
    esperado: 0,
  },
  {
    titulo: "entradas estragadas (null, texto) na grade são puladas",
    price: 100,
    variants: [null, "x", v("Tamanho", 60)],
    esperado: 60,
  },
  {
    titulo: "priceOverride em texto não conta como número",
    price: 100,
    variants: [v("Tamanho", "10")],
    esperado: 100,
  },
  {
    titulo: "preço base 0 (brinde) sem variação",
    price: 0,
    variants: [],
    esperado: 0,
  },
  {
    titulo: "preço base 0 com variação mais cara",
    price: 0,
    variants: [v("Tamanho", 10)],
    esperado: 0,
  },
];

describe("Truth Gate: menorPrecoAVenda tem paridade com a vitrine", () => {
  it.each(CASOS)("$titulo", ({ price, variants, esperado }) => {
    const local = menorPrecoAVenda(price, variants);
    expect(local).toBe(esperado);
    expect(local).toBe(viaVitrine(price, variants));
  });

  it("paridade em 5000 grades sorteadas (semente fixa)", () => {
    // LCG determinístico: o mesmo sorteio em toda máquina, sem `Math.random`.
    let estado = 20261212;
    const sorteio = (n: number) => {
      estado = (estado * 1664525 + 1013904223) % 4294967296;
      return Math.floor((estado / 4294967296) * n);
    };
    const nomes = ["Cor", "Tamanho", "Aroma", "cor", "", undefined, 7];
    const overrides: unknown[] = [
      undefined,
      null,
      Number.NaN,
      -1,
      -0,
      0,
      0.01,
      5.55,
      49.99,
      100,
      250,
      Number.POSITIVE_INFINITY,
      "10",
    ];
    const ativos: unknown[] = [true, true, true, false, undefined, 0, 1];
    const precos = [0.01, 1, 49.99, 99.9, 100, 1000];

    for (let i = 0; i < 5000; i++) {
      const price = precos[sorteio(precos.length)];
      const grade: unknown[] = [];
      const tamanho = sorteio(6);
      for (let j = 0; j < tamanho; j++) {
        const q = sorteio(20);
        if (q === 0) grade.push(null);
        else if (q === 1) grade.push("texto");
        else
          grade.push({
            name: nomes[sorteio(nomes.length)],
            priceOverride: overrides[sorteio(overrides.length)],
            active: ativos[sorteio(ativos.length)],
          });
      }
      const local = menorPrecoAVenda(price, grade);
      const vitrine = viaVitrine(price, grade);
      // `toBe` usa Object.is: 0 e -0 não passam por iguais.
      expect(local, JSON.stringify({ price, grade })).toBe(vitrine);
    }
  });
});
