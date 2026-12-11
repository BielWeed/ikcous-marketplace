// Estorno em andamento nunca é conta com vencimento: em `situacaoDoPrevisto`
// ele é sempre "andamento" (inclusive no próprio dia em que foi pedido) e não
// soma em "Próximos 7 dias" nem em "Vencido".
import { describe, expect, it } from "vitest";

import { situacaoDoPrevisto, totaisDosPrevistos } from "@/lib/financeiro";
import type { LancamentoPrevisto } from "@/types/financeiro";

const HOJE = "2026-09-26";

function previsto(
  parcial: Partial<LancamentoPrevisto> &
    Pick<LancamentoPrevisto, "id" | "valor" | "vencimento" | "origem">,
): LancamentoPrevisto {
  return {
    descricao: "Item",
    vencido: false,
    contaId: null,
    contaNome: null,
    categoriaId: null,
    categoriaNome: null,
    parcela: null,
    parcelas: null,
    pedidoId: null,
    ...parcial,
  };
}

describe("situacaoDoPrevisto — estorno é sempre andamento", () => {
  it.each([
    ["passado", "2026-09-20"],
    ["hoje", HOJE],
    ["próximos 7 dias", "2026-09-30"],
    ["futuro distante", "2026-10-20"],
    ["sem data", null],
  ])("origem estorno com vencimento %s (%s) devolve andamento", (_, data) => {
    expect(
      situacaoDoPrevisto({ origem: "estorno", vencimento: data }, HOJE),
    ).toBe("andamento");
  });

  it("estorno pedido hoje entra só no total e fica fora de Vencido e Próximos 7 dias", () => {
    const lista: LancamentoPrevisto[] = [
      previsto({
        id: "e-hoje",
        origem: "estorno",
        vencimento: HOJE,
        valor: 60,
      }),
      previsto({
        id: "e-semana",
        origem: "estorno",
        vencimento: "2026-09-28",
        valor: 40,
      }),
      previsto({
        id: "m-hoje",
        origem: "manual",
        vencimento: HOJE,
        valor: 100,
      }),
    ];

    expect(situacaoDoPrevisto(lista[2], HOJE)).toBe("hoje");
    expect(totaisDosPrevistos(lista, HOJE)).toEqual({
      total: 200,
      vencido: 0,
      proximos7Dias: 100,
    });
  });
});
