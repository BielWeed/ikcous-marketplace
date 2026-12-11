// @vitest-environment jsdom
import {
  periodoDaSessao,
  quandoCurto,
  quandoPorExtenso,
} from "@/components/admin/financeiro/partesDoCaixa";
import { AdminOrderCard } from "@/components/admin/orders/AdminOrderCard";
import { periodoDaListaEmTexto } from "@/lib/filtro-da-lista-de-pedidos";
import {
  formatarDataCurta,
  formatarDataHora,
  formatarDiaPorExtenso,
} from "@/lib/financeiro";
import type { Order } from "@/types";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let limpar = () => {};

afterEach(() => {
  limpar();
  limpar = () => {};
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("virada de ano — AdminOrderCard (criadoEm, Recebido em e ocultação de data repetida)", () => {
  function montarPedido(order: Partial<Order>) {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    limpar = () => {
      act(() => root.unmount());
      host.remove();
    };
    const pedido = {
      id: "pedido-virada-1",
      status: "delivered",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      total: 120,
      items: [],
      createdAt: "2026-12-31T22:30:00-03:00",
      pagamentoRecebidoEm: "2026-12-31T23:15:00-03:00",
      ...order,
    } as unknown as Order;
    act(() =>
      root.render(
        <AdminOrderCard
          order={pedido}
          viewMode="compact"
          onSelect={vi.fn()}
          onWhatsApp={vi.fn()}
          onRegistrarPagamento={vi.fn()}
          registrandoPagamento={false}
        />,
      ),
    );
    return host;
  }

  it("em jan/2027, pedido e recebimento de dez/2026 mostram /26 e voltam a marcar data repetida", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-03T15:00:00Z"));

    const host = montarPedido({});

    expect(host.querySelector(".pedido-linha-data")?.textContent).toBe(
      "31/12/26, 22:30",
    );
    const tempo = host.querySelector(".pedido-linha-tempo");
    expect(tempo?.textContent).toBe("31/12/26");
    expect(tempo?.hasAttribute("data-data-repetida")).toBe(true);
    expect(
      host.querySelector(".pedido-linha-recebimento")?.textContent,
    ).toContain("Recebido em 31/12/26, 23:15");
  });

  it("no mesmo ano em Brasília (mesmo sendo 01/01 em UTC), omite o ano", () => {
    vi.useFakeTimers();
    // 02:30 UTC de 01/01/2027 ainda é 23:30 de 31/12/2026 em Brasília.
    vi.setSystemTime(new Date("2027-01-01T02:30:00Z"));

    const host = montarPedido({
      createdAt: "2026-12-20T15:00:00Z",
      pagamentoRecebidoEm: "2026-12-20T18:00:00Z",
    });

    expect(host.querySelector(".pedido-linha-data")?.textContent).toBe(
      "20/12, 12:00",
    );
    const tempo = host.querySelector(".pedido-linha-tempo");
    expect(tempo?.textContent).toBe("20/12");
    expect(tempo?.hasAttribute("data-data-repetida")).toBe(true);
    expect(
      host.querySelector(".pedido-linha-recebimento")?.textContent,
    ).toContain("Recebido em 20/12, 15:00");
  });
});

describe("virada de ano — Caixa (partesDoCaixa e lib/financeiro)", () => {
  it("mesmo DD/MM de um ano atrás não vira 'hoje' em quandoCurto e quandoPorExtenso", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-23T15:00:00Z"));

    expect(quandoCurto("2026-10-23T11:12:00Z")).toBe("08:12");
    expect(quandoCurto("2025-10-23T11:12:00Z")).toBe("23/10/25, 08:12");

    expect(quandoPorExtenso("2026-10-23T22:02:00Z")).toBe("hoje às 19:02");
    expect(quandoPorExtenso("2025-10-23T22:02:00Z")).toBe(
      "em 23/10/25 às 19:02",
    );
  });

  it("em jan/2027, instante de dez/2026 mostra /26 e instante do mesmo ano omite o ano", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));

    expect(quandoCurto("2026-12-31T23:50:00-03:00")).toBe("31/12/26, 23:50");
    expect(quandoCurto("2027-01-01T14:00:00-03:00")).toBe("01/01, 14:00");
    expect(quandoPorExtenso("2026-12-31T23:50:00-03:00")).toBe(
      "em 31/12/26 às 23:50",
    );
    expect(quandoPorExtenso("2027-01-01T14:00:00-03:00")).toBe(
      "em 01/01 às 14:00",
    );
  });

  it("periodoDaSessao compara data completa e mostra /AA ao cruzar anos ou em outro ano", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));

    expect(
      periodoDaSessao("2026-12-31T22:00:00-03:00", "2027-01-01T02:00:00-03:00"),
    ).toBe("31/12/26 · 22:00 – 01/01/27 · 02:00");

    expect(
      periodoDaSessao("2026-12-31T08:00:00-03:00", "2026-12-31T18:30:00-03:00"),
    ).toBe("31/12/26 · 08:00 – 18:30");

    // Mesmo DD/MM em anos diferentes nunca colapsa para o mesmo dia.
    expect(
      periodoDaSessao("2026-01-01T08:00:00-03:00", "2027-01-01T18:30:00-03:00"),
    ).toBe("01/01/26 · 08:00 – 01/01/27 · 18:30");

    expect(
      periodoDaSessao("2027-01-01T08:00:00-03:00", "2027-01-01T18:30:00-03:00"),
    ).toBe("01/01 · 08:00 – 18:30");

    expect(periodoDaSessao("2026-12-31T22:00:00-03:00", null)).toBe(
      "31/12/26 · 22:00 – em aberto",
    );
  });

  it("formatadores de financeiro respeitam a flag opcional mostrarAno", () => {
    expect(formatarDataCurta("2026-12-31")).toBe("31/12");
    expect(formatarDataCurta("2026-12-31", true)).toBe("31/12/26");
    expect(formatarDiaPorExtenso("2026-12-31")).toBe(
      "Quinta-feira, 31 de dezembro",
    );
    expect(formatarDiaPorExtenso("2026-12-31", true)).toBe(
      "Quinta-feira, 31 de dezembro de 2026",
    );
    expect(formatarDataHora("2026-12-31T23:10:00-03:00")).toBe("31/12, 23:10");
    expect(formatarDataHora("2026-12-31T23:10:00-03:00", true)).toBe(
      "31/12/26, 23:10",
    );
  });
});

describe("virada de ano — periodoDaListaEmTexto", () => {
  it("compara início e fim pela data completa e mostra /AA ao cruzar anos", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T15:00:00Z"));

    // Mesmo DD/MM em anos diferentes não colapsa para "de 27/11".
    expect(periodoDaListaEmTexto("2026-11-27", "2027-11-27")).toBe(
      "de 27/11/26 a 27/11/27",
    );
    expect(periodoDaListaEmTexto("2026-12-28", "2027-01-05")).toBe(
      "de 28/12/26 a 05/01/27",
    );
    // Mesmo ano atual continua sem ano.
    expect(periodoDaListaEmTexto("2026-12-01", "2026-12-10")).toBe(
      "de 01/12 a 10/12",
    );
    expect(periodoDaListaEmTexto("2026-12-10", "2026-12-10")).toBe("de 10/12");
  });

  it("em jan/2027, datas de 2026 mostram /26 e datas de 2027 omitem o ano", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));

    expect(periodoDaListaEmTexto("2026-12-31", "2026-12-31")).toBe(
      "de 31/12/26",
    );
    expect(periodoDaListaEmTexto("2026-12-20", "2026-12-31")).toBe(
      "de 20/12/26 a 31/12/26",
    );
    expect(periodoDaListaEmTexto("2026-12-31", undefined)).toBe(
      "a partir de 31/12/26",
    );
    expect(periodoDaListaEmTexto(undefined, "2026-12-31")).toBe("até 31/12/26");
    expect(periodoDaListaEmTexto("2027-01-01", "2027-01-02")).toBe(
      "de 01/01 a 02/01",
    );
  });

  it("usa o calendário de Brasília na virada (01/01 01:00 UTC ainda é 2026)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T01:00:00Z"));

    expect(periodoDaListaEmTexto("2026-12-31", "2026-12-31")).toBe("de 31/12");
    expect(periodoDaListaEmTexto("2027-01-01", "2027-01-01")).toBe(
      "de 01/01/27",
    );
  });
});
