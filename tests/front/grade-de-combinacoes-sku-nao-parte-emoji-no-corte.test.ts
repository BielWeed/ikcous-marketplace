// `skusDaGrade` corta cada pedaço do valor em 3 caracteres para formar o
// sufixo do SKU. O corte era por unidade UTF-16 (`slice(0, 3)`): um emoji
// ocupa 2 unidades, então "P 🔥" (vira "P-🔥") era cortado no MEIO do emoji e
// o SKU ia ao banco com meia letra solta ("BLU-P-\uD83D"). Agora o corte é por
// caractere inteiro.
import { skusDaGrade } from "@/utils/grade-de-combinacoes";
import { describe, expect, it } from "vitest";

// Metade de um emoji (surrogate alto sem baixo, ou baixo sem alto).
const METADE_DE_EMOJI =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("skusDaGrade — o corte do sufixo não parte um emoji ao meio", () => {
  it('"P 🔥" vira BLU-P-🔥, inteiro', () => {
    const [sku] = skusDaGrade("BLU", [{ name: "Tamanho", value: "P 🔥" }]);
    expect(sku).not.toMatch(METADE_DE_EMOJI);
    expect(sku).toBe("BLU-P-🔥");
  });

  it('"AB👗" mantém o emoji inteiro no terceiro caractere', () => {
    const [sku] = skusDaGrade("BLU", [{ name: "Cor", value: "AB👗" }]);
    expect(sku).not.toMatch(METADE_DE_EMOJI);
    expect(sku).toBe("BLU-AB👗");
  });

  it('"🔥🔥" não perde nem racha nenhum dos dois', () => {
    const [sku] = skusDaGrade("BLU", [{ name: "Cor", value: "🔥🔥" }]);
    expect(sku).not.toMatch(METADE_DE_EMOJI);
    expect(sku).toBe("BLU-🔥🔥");
  });

  it("SKU só com letras continua igual: 3 caracteres por pedaço", () => {
    expect(skusDaGrade("blu", [{ name: "Cor", value: "Amarela" }])).toEqual([
      "BLU-AMA",
    ]);
  });
});
