// Lote 354 (3): estoque_minimo = 0 significa avisar apenas quando o estoque
// chegar a zero (`estoque <= 0`), nunca substituir pelo padrão 5 nem silenciar
// quando o produto zera.
import {
  LIMIAR_PADRAO_DE_ESTOQUE,
  montarAvisos,
  precisaDeReposicao,
} from "@/utils/avisos-do-lojista";
import { describe, expect, it } from "vitest";

describe("precisaDeReposicao com estoque_minimo = 0", () => {
  it("avisa quando o estoque chega a zero, mas não avisa com 1 ou mais", () => {
    expect(precisaDeReposicao(0, 0)).toBe(true);
    expect(precisaDeReposicao(1, 0)).toBe(false);
    expect(precisaDeReposicao(LIMIAR_PADRAO_DE_ESTOQUE, 0)).toBe(false);
  });

  it("mantém o limiar padrão apenas quando estoque_minimo é null", () => {
    expect(precisaDeReposicao(LIMIAR_PADRAO_DE_ESTOQUE, null)).toBe(true);
    expect(precisaDeReposicao(LIMIAR_PADRAO_DE_ESTOQUE + 1, null)).toBe(false);
  });

  it("montarAvisos inclui produto com estoque 0 e estoqueMinimo 0, e omite com estoque 1", () => {
    const avisos = montarAvisos({
      pedidos: [],
      perguntasPendentes: 0,
      avaliacoes: [],
      produtos: [
        {
          id: "p-zerado",
          name: "Camiseta Azul",
          stock: 0,
          estoqueMinimo: 0,
          created_at: "",
        },
        {
          id: "p-com-um",
          name: "Calça Preta",
          stock: 1,
          estoqueMinimo: 0,
          created_at: "",
        },
      ],
    });

    expect(avisos).toHaveLength(1);
    expect(avisos[0].tipo).toBe("estoque");
    expect(avisos[0].titulo).toContain("Camiseta Azul");
  });
});
