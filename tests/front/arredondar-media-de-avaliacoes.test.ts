// O helper divide pela quantidade: sem avaliação nenhuma (0 de 0) a guarda
// devolve 0. Sem ela, 0/0 vira NaN e o resumo mostraria "NaN" na nota.
import { describe, expect, it } from "vitest";

import { arredondarMediaDeAvaliacoes } from "@/lib/arredondar-media-de-avaliacoes";

describe("arredondarMediaDeAvaliacoes", () => {
  it("zero avaliações (soma 0, quantidade 0) dá 0, nunca NaN", () => {
    expect(arredondarMediaDeAvaliacoes(0, 0)).toBe(0);
  });
});
