// Bordas de `centavosDe` em `src/lib/preco-anunciado-no-banner.ts` (T49-07):
//   - decimal com ponto de 1 dígito ("R$ 70.5" => 7050, paridade com "R$ 70,5");
//   - formato US com milhar vírgula + decimal ponto ("R$ 1,234.56" => 123456);
//   - milhar com ponto + decimal ponto ("R$ 1.234.56" => 123456);
//   - preservação estrita de milhar BR de 3 dígitos ("1.000", "1.299", "1.234.",
//     "1.234.567") e sem afetar "1.234,56" nem "1,234".
import {
  precoAnunciadoVelho,
  valoresCitados,
} from "@/lib/preco-anunciado-no-banner";
import { describe, expect, it } from "vitest";

const produto = (price: number, originalPrice: number | null = null) => ({
  price,
  originalPrice,
});

describe("valoresCitados (T49-07): decimal com ponto de 1 dígito e milhares US/ponto", () => {
  it.each([
    // Decimal com ponto de 1 dígito (paridade com "R$ 70,5")
    ["Por R$ 70.5", [7050]],
    ["Por R$ 70.0", [7000]],
    ["Por R$ 0.5", [50]],
    ["Por R$ 1234.5", [123450]],
    ["Por R$ 70.5!", [7050]],
    ["Por R$ 70.5.", [7050]],
    // Formato US: milhar vírgula + decimal ponto (1 ou 2 dígitos)
    ["Por R$ 1,234.56", [123456]],
    ["Por R$ 1,234.5", [123450]],
    ["Por R$ 1,234,567.89", [123456789]],
    ["Por R$ 12,345.00!", [1234500]],
    ["Por R$ 1,234.56.", [123456]],
    // Milhar com ponto + decimal ponto (1 ou 2 dígitos no final)
    ["Por R$ 1.234.56", [123456]],
    ["Por R$ 1.234.5", [123450]],
    ["Por R$ 1.234.567.89", [123456789]],
    ["Por R$ 1.234.56.", [123456]],
  ])("lê %j como %j centavos", (texto, centavos) => {
    expect(valoresCitados(texto).centavos).toEqual(centavos);
  });

  it.each([
    // Milhar BR de 3 dígitos preservado
    ["Por R$ 1.000", [100000]],
    ["Por R$ 1.299", [129900]],
    ["Agora R$ 1.234.", [123400]],
    ["Por R$ 1.234.567", [123456700]],
    // Formato BR clássico preservado
    ["Por R$ 1.234,56", [123456]],
    ["Por R$ 70,5", [7050]],
    ["Por R$ 70.50", [7050]],
    ["Por R$ 70.05", [7005]],
    // Vírgula com 3 dígitos sem ponto decimal não vira milhar US
    ["Por R$ 1,234", [100]],
    // Grupos de milhar malformados (menos de 3 dígitos no meio ou separadores mistos) não casam
    ["Por R$ 12.34.56", [1200]],
    ["Por R$ 12,34.56", [1200]],
    ["Por R$ 1234,567.89", [123400]],
    ["Por R$ 1,234.567.89", [100]],
  ])("não-regressão: lê %j como %j centavos", (texto, centavos) => {
    expect(valoresCitados(texto).centavos).toEqual(centavos);
  });

  it("precoAnunciadoVelho confere 'R$ 70.5', 'R$ 1,234.56' e 'R$ 1.234.56' ao centavo", () => {
    expect(precoAnunciadoVelho(["Por R$ 70.5"], produto(70.5))).toBeNull();
    expect(precoAnunciadoVelho(["Por R$ 70.5"], produto(70))).toEqual({
      tipo: "preco",
      citado: 70.5,
      atual: 70,
      aPartirDe: false,
    });
    expect(
      precoAnunciadoVelho(["Por R$ 1,234.56"], produto(1234.56)),
    ).toBeNull();
    expect(
      precoAnunciadoVelho(["Por R$ 1.234.56"], produto(1234.56)),
    ).toBeNull();
    expect(
      precoAnunciadoVelho(["Por R$ 1.234.567"], produto(1234567)),
    ).toBeNull();
  });
});
