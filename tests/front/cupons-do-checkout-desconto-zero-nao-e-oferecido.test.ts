// Cupom aplicável com desconto R$ 0,00 virava cartão tocável que o clique
// recusava. Controle: o que desconta e o que ainda falta mínimo continuam.
import { describe, expect, it } from "vitest";

import { lerCuponsDoCheckout } from "@/lib/cupons-do-checkout";

const linha = (codigo: string, extra: Record<string, unknown>) => ({
  codigo,
  tipo: "percentage",
  valor: 1,
  minimo: 0,
  falta: 0,
  desconto: 0,
  aplica: true,
  ...extra,
});

describe("cupons do checkout com desconto zero", () => {
  it("não oferece o que aplica e desconta zero", () => {
    const lidos = lerCuponsDoCheckout([
      linha("ZERO", {}),
      linha("VALE", { desconto: 2.5 }),
      linha("FALTA", { aplica: false, falta: 10 }),
    ]);
    expect(lidos.map((c) => c.codigo)).toEqual(["VALE", "FALTA"]);
  });
});
