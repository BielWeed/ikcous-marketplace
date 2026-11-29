// Três textos diziam "hoje" e "DD/MM" no fuso do APARELHO, enquanto o resto do
// app fala no calendário da loja (America/Sao_Paulo):
//   - o prazo da devolução ("vence hoje", "faltam N dias") — `diasAte`;
//   - a data curta do selo do e-mail da loja — `dataCurta`;
//   - "Status de 22:00" do rastreio sem conta — `textoDoRetrato`.
// Às 22h de 30/11 em Brasília já é 01/12 em UTC (e 10h de 01/12 em Tóquio):
// quem abria o app num aparelho fora de Brasília lia o prazo vencido um dia
// antes, o e-mail "de 01/12" e o retrato da noite como se fosse de outro dia.
//
// O relógio fica parado em 2026-12-01T01:00:00Z (= 30/11 22:00 em Brasília) e
// o fuso do processo troca por teste (`process.env.TZ`, que o Node relê na
// hora — mesmo padrão de `banner-horario-de-brasilia-em-qualquer-fuso`).
// São Paulo é o controle: ali o código antigo já acertava.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dataCurta } from "@/components/admin/settings/email-da-loja-conteudo";
import { diasAte, textoDoPrazo } from "@/lib/devolucao";
import { textoDoRetrato } from "@/lib/retrato-do-convidado";

const fusoDaMaquina =
  process.env.TZ ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;

const AGORA = "2026-12-01T01:00:00.000Z"; // 30/11 22:00 em Brasília

const FUSOS_DO_APARELHO = [
  "America/Sao_Paulo", // controle: a loja
  "UTC", // o CI, e computador com fuso de fábrica
  "Asia/Tokyo", // +09:00
] as const;

describe.each(FUSOS_DO_APARELHO)("aparelho em %s", (fuso) => {
  beforeEach(() => {
    process.env.TZ = fuso;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AGORA));
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = fusoDaMaquina;
  });

  it("prazo da devolução conta a partir do dia de Brasília", () => {
    expect(textoDoPrazo("2026-11-30", new Date())).toBe("vence hoje");
    expect(textoDoPrazo("2026-12-01", new Date())).toBe("vence amanhã");
    expect(textoDoPrazo("2026-11-29", new Date())).toBe("venceu ontem");
    expect(diasAte("2026-12-03", new Date())).toBe(3);
  });

  it("data curta do e-mail é o DD/MM de Brasília", () => {
    expect(dataCurta(new Date().toISOString())).toBe("30/11");
    // A virada do dia é a meia-noite de Brasília (03:00 UTC).
    expect(dataCurta("2026-11-30T02:59:00.000Z")).toBe("29/11");
    expect(dataCurta("2026-11-30T03:00:00.000Z")).toBe("30/11");
  });

  it("retrato da consulta diz a hora e o dia de Brasília", () => {
    expect(textoDoRetrato(Date.now())).toBe(
      "Status de 22:00 — pode ter mudado",
    );
    // 11:05 de 30/11 em Brasília: mesmo dia de "agora" (22:00 de 30/11).
    expect(textoDoRetrato(Date.parse("2026-11-30T14:05:00.000Z"))).toBe(
      "Status de 11:05 — pode ter mudado",
    );
    // 00:30 de 01/12 em Brasília: a consulta das 22:00 já é de ontem.
    expect(
      textoDoRetrato(Date.now(), new Date("2026-12-01T03:30:00.000Z")),
    ).toBe("Status de 30/11 às 22:00 — pode ter mudado");
  });
});
