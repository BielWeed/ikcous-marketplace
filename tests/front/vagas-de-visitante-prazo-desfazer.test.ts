// Bordas de `visitantePendentePassouDoPrazo` (`src/lib/vagas-de-visitante.ts`):
// o aviso ao desfazer o recebimento de pedido sem conta que já passou das 72 h
// espelha `expirar_pedidos_vencidos` (migration 20261681000000) — NÃO inclui
// pedidos com conta (1703 ainda não está nesta base).
import { visitantePendentePassouDoPrazo } from "@/lib/vagas-de-visitante";
import { describe, expect, it } from "vitest";

const HORA_MS = 60 * 60 * 1000;
const AGORA = Date.parse("2026-11-20T12:00:00Z");

const haHoras = (horas: number) =>
  new Date(AGORA - horas * HORA_MS).toISOString();

const visitantePendente = {
  userId: undefined,
  status: "pending" as const,
  paymentMethod: "cash" as const,
  createdAt: haHoras(73),
};

describe("visitantePendentePassouDoPrazo", () => {
  it("retorna true no corte exato de 72 horas e depois dele (qualquer forma fora de online)", () => {
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, createdAt: haHoras(72) },
        AGORA,
      ),
    ).toBe(true);
    expect(visitantePendentePassouDoPrazo(visitantePendente, AGORA)).toBe(true);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, paymentMethod: "pix" },
        AGORA,
      ),
    ).toBe(true);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, paymentMethod: "card" },
        AGORA,
      ),
    ).toBe(true);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, paymentMethod: null },
        AGORA,
      ),
    ).toBe(true);
  });

  it("retorna false antes das 72 horas (mesmo 1 ms antes do corte)", () => {
    const umMsAntes = new Date(AGORA - 72 * HORA_MS + 1).toISOString();
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, createdAt: umMsAntes },
        AGORA,
      ),
    ).toBe(false);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, createdAt: haHoras(71) },
        AGORA,
      ),
    ).toBe(false);
  });

  it("retorna false para pedido com conta, já aceito, cancelado ou online", () => {
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, userId: "conta-1", createdAt: haHoras(240) },
        AGORA,
      ),
    ).toBe(false);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, status: "processing" },
        AGORA,
      ),
    ).toBe(false);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, status: "shipping" },
        AGORA,
      ),
    ).toBe(false);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, status: "delivered" },
        AGORA,
      ),
    ).toBe(false);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, status: "cancelled" },
        AGORA,
      ),
    ).toBe(false);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, paymentMethod: "online" },
        AGORA,
      ),
    ).toBe(false);
  });

  it("retorna false para data sem fuso, data inválida ou agora inválido", () => {
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, createdAt: "2026-11-10T10:00:00" },
        AGORA,
      ),
    ).toBe(false);
    expect(
      visitantePendentePassouDoPrazo(
        { ...visitantePendente, createdAt: "invalida" },
        AGORA,
      ),
    ).toBe(false);
    expect(visitantePendentePassouDoPrazo(visitantePendente, Number.NaN)).toBe(
      false,
    );
  });
});
