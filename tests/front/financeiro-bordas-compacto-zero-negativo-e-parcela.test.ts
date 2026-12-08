// Bordas de `formatarBRLCompacto`, `parseValorBR` (`reaisOuNulo`) e
// `valorDaParcela` em `src/lib/financeiro.ts` (T49-04):
//   - compacto sem "−R$ 0", "R$ NaN" ou "R$ ∞";
//   - parseValorBR / reaisOuNulo nunca devolvem -0 (`Object.is(res, -0) === false`);
//   - valorDaParcela protegido contra NaN / ±Infinity e estouro em centavos.
import {
  formatarBRLCompacto,
  parseValorBR,
  valorDaParcela,
} from "@/lib/financeiro";
import { describe, expect, it } from "vitest";

const semNbsp = (texto: string) => texto.replace(/[\u00a0\u202f]/g, " ");

describe("formatarBRLCompacto (T49-04)", () => {
  it.each([-0.04, -0.049, -0.001, -0, 0])(
    "valor %s que arredonda para zero com 1 casa sai como 'R$ 0', nunca '−R$ 0'",
    (valor) => {
      expect(formatarBRLCompacto(valor)).toBe("R$ 0");
    },
  );

  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["undefined", undefined as unknown as number],
  ])("valor não-finito (%s) devolve 'R$ 0' seguro", (_, valor) => {
    const texto = formatarBRLCompacto(valor);
    expect(texto).toBe("R$ 0");
    expect(texto).not.toContain("NaN");
    expect(texto).not.toContain("∞");
  });

  it("negativo de verdade (-0.05, -0.1, -1500) mantém o sinal tipográfico", () => {
    expect(formatarBRLCompacto(-0.05)).toBe("−R$ 0,1");
    expect(formatarBRLCompacto(-0.1)).toBe("−R$ 0,1");
    expect(semNbsp(formatarBRLCompacto(-1500))).toBe("−R$ 1,5 mil");
  });

  it("controle: positivo segue igual", () => {
    expect(semNbsp(formatarBRLCompacto(1500))).toBe("R$ 1,5 mil");
    expect(formatarBRLCompacto(0.05)).toBe("R$ 0,1");
  });
});

describe("parseValorBR e reaisOuNulo (T49-04): sem -0", () => {
  it.each<string | number>([
    "-0,00",
    "-0",
    "−0,00",
    "-R$ 0,00",
    "−R$ 0,00",
    "-0.00",
    "-0,0",
    -0,
    -0.001,
    -0.004,
    -0.005,
  ])(
    "normaliza %j para 0 positivo (Object.is(res, -0) === false)",
    (entrada) => {
      const res = parseValorBR(entrada);
      expect(res).toBe(0);
      expect(Object.is(res, -0)).toBe(false);
      expect(Object.is(res, 0)).toBe(true);
    },
  );

  it("controle: negativo de verdade continua negativo", () => {
    expect(parseValorBR("-0,01")).toBe(-0.01);
    expect(parseValorBR(-0.006)).toBe(-0.01);
    expect(parseValorBR("-10,00")).toBe(-10);
  });
});

describe("valorDaParcela (T49-04): proteção contra NaN e ±Infinity", () => {
  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["estouro em centavos (1e307)", 1e307],
    ["undefined", undefined as unknown as number],
  ])("total inválido (%s) devolve { parcela: 0, exata: false }", (_, total) => {
    const res = valorDaParcela(total, 3);
    expect(res).toEqual({ parcela: 0, exata: false });
    expect(Number.isFinite(res.parcela)).toBe(true);
    expect(Object.is(res.parcela, -0)).toBe(false);
  });

  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["undefined", undefined as unknown as number],
  ])(
    "parcelas não-finitas (%s) caem para 1 parcela (mesmo contrato de 0 e negativas)",
    (_, parcelas) => {
      const res = valorDaParcela(100, parcelas);
      expect(res).toEqual({ parcela: 100, exata: true });
      expect(Number.isFinite(res.parcela)).toBe(true);
    },
  );

  it("total -0 ou -0.001 não produz -0 na parcela", () => {
    for (const total of [-0, -0.001]) {
      const res = valorDaParcela(total, 3);
      expect(res).toEqual({ parcela: 0, exata: true });
      expect(Object.is(res.parcela, -0)).toBe(false);
    }
  });

  it("controle: entradas válidas e não-positivas preservam contrato existente", () => {
    expect(valorDaParcela(100, 0)).toEqual({ parcela: 100, exata: true });
    expect(valorDaParcela(100, -3)).toEqual({ parcela: 100, exata: true });
    expect(valorDaParcela(100, 2.9)).toEqual({ parcela: 50, exata: true });
    expect(valorDaParcela(100, 3)).toEqual({ parcela: 33.33, exata: false });
  });
});
