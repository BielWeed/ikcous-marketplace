// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { extratoEstado } = vi.hoisted(() => ({
  extratoEstado: {
    dados: [] as LinhaDoExtrato[],
  },
}));

vi.mock("@/hooks/useFinanceiro", () => ({
  useExtratoFinanceiro: () => ({
    dados: extratoEstado.dados,
    carregando: false,
    erro: null,
    recarregar: vi.fn(),
  }),
}));

import { AbaExtrato } from "@/components/admin/financeiro/AbaExtrato";
import { FluxoDeCaixaGrafico } from "@/components/admin/financeiro/FluxoDeCaixaGrafico";
import type { PontoDoFluxo } from "@/lib/financeiro";
import { CONTA_BANCARIA, type LinhaDoExtrato } from "@/types/financeiro";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const LARGURA = 320;
const ALTURA = 300;

let container: HTMLDivElement;
let root: Root;
let getBoundingClientRectOriginal: typeof Element.prototype.getBoundingClientRect;
let offsetWidthOriginal: PropertyDescriptor | undefined;
let offsetHeightOriginal: PropertyDescriptor | undefined;

function montar(ui: Parameters<Root["render"]>[0]) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return container;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  getBoundingClientRectOriginal = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    ({
      width: LARGURA,
      height: ALTURA,
      top: 0,
      left: 0,
      right: LARGURA,
      bottom: ALTURA,
      x: 0,
      y: 0,
      toJSON() {},
    }) as DOMRect;
  offsetWidthOriginal = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetWidth",
  );
  offsetHeightOriginal = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    value: LARGURA,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    value: ALTURA,
  });
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Element.prototype.getBoundingClientRect = getBoundingClientRectOriginal;
  if (offsetWidthOriginal) {
    Object.defineProperty(
      HTMLElement.prototype,
      "offsetWidth",
      offsetWidthOriginal,
    );
  }
  if (offsetHeightOriginal) {
    Object.defineProperty(
      HTMLElement.prototype,
      "offsetHeight",
      offsetHeightOriginal,
    );
  }
  extratoEstado.dados = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function tocarNoGrafico(tela: HTMLElement) {
  const graficos = tela.querySelectorAll<HTMLElement>(".recharts-wrapper");
  expect(graficos).toHaveLength(1);
  act(() => {
    graficos[0].dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        cancelable: true,
        clientX: 90,
        clientY: 100,
      }),
    );
  });
}

describe("virada de ano — FluxoDeCaixaGrafico (eixo, balão, tabela e marco)", () => {
  const PONTOS_VIRADA: readonly PontoDoFluxo[] = [
    {
      dia: "2026-12-30",
      entradas: 100,
      saidas: 0,
      resultado: 100,
      saldo: null,
    },
    {
      dia: "2026-12-31",
      entradas: 200,
      saidas: 50,
      resultado: 150,
      saldo: 150,
    },
    { dia: "2027-01-01", entradas: 80, saidas: 0, resultado: 80, saldo: 230 },
  ];

  it("quando a série cruza dez/2026 -> jan/2027, mostra ano no eixo, no balão, na tabela e no marco", () => {
    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));
    const tela = montar(
      <FluxoDeCaixaGrafico
        pontos={PONTOS_VIRADA}
        carregando={false}
        ativo={true}
        marco="2026-12-31"
      />,
    );
    act(() => {
      vi.advanceTimersByTime(300);
    });

    const ticksX = [
      ...tela.querySelectorAll(".recharts-xAxis .recharts-cartesian-axis-tick"),
    ].map((el) => el.textContent);
    // No jsdom o eixo desenha só parte das marcas: toda marca desenhada leva o ano.
    expect(ticksX.length).toBeGreaterThan(0);
    for (const marca of ticksX) expect(marca).toMatch(/^\d{2}\/\d{2}\/\d{2}$/);

    const celulasDia = [
      ...tela.querySelectorAll("tbody tr td:first-child"),
    ].map((td) => td.textContent);
    expect(celulasDia).toEqual(["01/01/27", "31/12/26", "30/12/26"]);

    expect(tela.textContent).toContain("a partir de 31/12/26");

    tocarNoGrafico(tela);
    const balao = tela.querySelector('[data-testid="fluxo-tooltip"]');
    expect(balao?.textContent).toContain("de 2026");
  });

  it("no mesmo ano atual sem cruzar anos, omite o ano no eixo, balão e tabela", () => {
    vi.setSystemTime(new Date("2026-10-15T15:00:00Z"));
    const pontosMesmoAno: readonly PontoDoFluxo[] = [
      {
        dia: "2026-10-14",
        entradas: 100,
        saidas: 0,
        resultado: 100,
        saldo: 100,
      },
      { dia: "2026-10-15", entradas: 50, saidas: 0, resultado: 50, saldo: 150 },
    ];
    const tela = montar(
      <FluxoDeCaixaGrafico
        pontos={pontosMesmoAno}
        carregando={false}
        ativo={true}
        marco={null}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(300);
    });

    const celulasDia = [
      ...tela.querySelectorAll("tbody tr td:first-child"),
    ].map((td) => td.textContent);
    expect(celulasDia).toEqual(["15/10", "14/10"]);

    tocarNoGrafico(tela);
    const balao = tela.querySelector('[data-testid="fluxo-tooltip"]');
    expect(balao?.textContent).not.toContain("2026");
  });
});

describe("virada de ano — AbaExtrato (cabeçalhos dos dias)", () => {
  function linha(id: string, data: string): LinhaDoExtrato {
    return {
      id,
      origem: "manual",
      tipo: "entrada",
      status: "realizado",
      valor: 100,
      data,
      contaId: CONTA_BANCARIA,
      contaNome: "Conta bancária",
      contaDestinoId: null,
      contaDestinoNome: null,
      categoriaId: null,
      categoriaNome: "Vendas",
      descricao: `Venda ${id}`,
      formaPagamento: null,
      pedidoId: null,
      vencimento: null,
      editavel: false,
    };
  }

  it("mostra o ano nos cabeçalhos e aria-labels quando o período cruza dez/2026 -> jan/2027", () => {
    vi.setSystemTime(new Date("2027-01-01T15:00:00Z"));
    extratoEstado.dados = [
      linha("l1", "2027-01-01"),
      linha("l2", "2026-12-31"),
      linha("l3", "2026-12-28"),
    ];
    const tela = montar(
      <AbaExtrato
        ativo={true}
        intervalo={{ inicio: "2026-12-26", fim: "2027-01-01" }}
        hoje="2027-01-01"
        versao={1}
        contas={[]}
        rotuloDoPeriodo="Últimos 7 dias"
        abrirFolha={vi.fn()}
        aoNovoLancamento={vi.fn()}
      />,
    );

    const titulos = [...tela.querySelectorAll("section h3")].map(
      (h) => h.textContent,
    );
    expect(titulos).toEqual([
      "Hoje · 1 de janeiro de 2027",
      "Ontem · 31 de dezembro de 2026",
      "Segunda-feira, 28 de dezembro de 2026",
    ]);

    const secoes = [
      ...tela.querySelectorAll('div[role="group"] > section'),
    ].map((s) => s.getAttribute("aria-label"));
    expect(secoes).toEqual([
      "Sexta-feira, 1 de janeiro de 2027",
      "Quinta-feira, 31 de dezembro de 2026",
      "Segunda-feira, 28 de dezembro de 2026",
    ]);
  });

  it("omite o ano nos cabeçalhos quando todos os dias são do ano atual", () => {
    vi.setSystemTime(new Date("2026-10-23T15:00:00Z"));
    extratoEstado.dados = [
      linha("l1", "2026-10-23"),
      linha("l2", "2026-10-22"),
    ];
    const tela = montar(
      <AbaExtrato
        ativo={true}
        intervalo={{ inicio: "2026-10-01", fim: "2026-10-31" }}
        hoje="2026-10-23"
        versao={1}
        contas={[]}
        rotuloDoPeriodo="Outubro de 2026"
        abrirFolha={vi.fn()}
        aoNovoLancamento={vi.fn()}
      />,
    );

    const titulos = [...tela.querySelectorAll("section h3")].map(
      (h) => h.textContent,
    );
    expect(titulos).toEqual(["Hoje · 23 de outubro", "Ontem · 22 de outubro"]);
  });
});
