// LOTE Q, Q8b — o nível que o porteiro usa (`src/hospedagem/nivel-exigido.ts`,
// constante na borda) tem de ser IGUAL ao da fonte (`nivel-exigido.json`, que
// `scripts/frota/nivel-exigido.mjs --escrever` grava a partir das migrations).
//
// Se divergirem, a válvula compararia o banco contra um número velho: com o
// espelho ATRASADO ela deixaria passar um banco que está atrás (fail-open, o
// pior que acontece é a proteção não valer); com o espelho ADIANTADO ela
// fecharia uma loja que está em dia. Por isso o PR NÃO passa com os dois
// diferentes.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { NIVEL_EXIGIDO } from "../../src/hospedagem/nivel-exigido";

const RAIZ = resolve(__dirname, "../..");

describe("nível exigido do porteiro = nível da fonte (nivel-exigido.json)", () => {
  it("a constante TS é igual ao número do JSON", () => {
    const arquivo = resolve(RAIZ, "src/hospedagem/nivel-exigido.json");
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho fixo do próprio repositório.
    const json: unknown = JSON.parse(readFileSync(arquivo, "utf8"));
    expect(
      json,
      "nivel-exigido.json mudou: atualize NIVEL_EXIGIDO em src/hospedagem/nivel-exigido.ts para o mesmo número",
    ).toEqual({ nivel: NIVEL_EXIGIDO });
  });

  it("é um inteiro seguro de 14 dígitos (o formato de uma versão de migration)", () => {
    expect(Number.isSafeInteger(NIVEL_EXIGIDO)).toBe(true);
    expect(String(NIVEL_EXIGIDO)).toMatch(/^\d{14}$/);
  });
});
