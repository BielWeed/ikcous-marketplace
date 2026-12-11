// @vitest-environment jsdom
//
// No banco (crm__clientes_rfm / crm_visao, migration 20261178000000), a soma
// de receita dos grupos de clientes e o número "Receita em risco" somam só os
// últimos 24 meses (enquanto a lista de clientes, a taxa de recompra e o total
// médio já comprado olham todo o histórico). Antes deste ajuste, o card
// "Receita em risco" usava EXPLICACAO_HISTORICA ("desde o início da loja"),
// a ajuda de "Clientes da loja" dizia "A lista e os grupos olham a história da
// loja", e nem o card nem a grade de grupos diziam a janela de 24 meses.
//
// Este teste prende os textos verdadeiros onde o número aparece e nas ajudas.
import { lerVisaoDoCrm } from "@/lib/crm";
import { padroesProibidosDoPainel } from "@/lib/glossario-do-painel";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja fictícia" } }),
}));
vi.mock("@/hooks/useCrm", () => ({
  useCrmClientes: () => ({
    lista: { total: 0, clientes: [] },
    carregando: false,
    erro: null,
    atualizar: vi.fn(),
  }),
}));
vi.mock("@/components/admin/dashboard/OperationalPerformanceChart", () => ({
  OperationalPerformanceChart: () => null,
}));
vi.mock("@/components/admin/dashboard/StrategicIntelligenceBlocks", () => ({
  StrategicIntelligenceBlocks: () => null,
}));
vi.mock("@/components/admin/dashboard/TopProductsList", () => ({
  TopProductsList: () => null,
}));
vi.mock("embla-carousel-react", () => ({
  default: () => [vi.fn(), undefined],
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const VISAO = lerVisaoDoCrm({
  kpis: {
    receita: 1200,
    receita_anterior: 1000,
    pedidos: 6,
    pedidos_anterior: 5,
    ticket_medio: 200,
    ticket_medio_anterior: 200,
    clientes_compradores: 4,
    clientes_novos: 1,
    taxa_recompra: 0.5,
    receita_recorrente_pct: 0.6,
    ltv_medio: 350,
    receita_em_risco: 2200,
    taxa_devolucao: 0,
  },
  canais: [],
  formas: [],
  funil: {},
  pipeline: [],
  segmentos: [
    { segmento: "campeoes", clientes: 2, receita: 900 },
    { segmento: "em_risco", clientes: 2, receita: 400 },
    { segmento: "nao_pode_perder", clientes: 3, receita: 1800 },
    { segmento: "pediu_nao_pagou", clientes: 1, receita: 120 },
    { segmento: "nunca_comprou", clientes: 2, receita: 0 },
  ],
})!;

const textoLimpo = (el: Element | null) =>
  (el?.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const textoVisivel = (el: Element | null) => {
  if (!el) return "";
  const copia = el.cloneNode(true) as HTMLElement;
  copia.querySelectorAll(".sr-only, [hidden]").forEach((no) => no.remove());
  return textoLimpo(copia);
};

function semJargao(texto: string, contexto: string) {
  for (const padrao of padroesProibidosDoPainel()) {
    expect(texto, contexto).not.toMatch(padrao);
  }
}

let hospedeiro: HTMLDivElement;
let raiz: Root;

beforeEach(() => {
  hospedeiro = document.createElement("div");
  document.body.append(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

function fecharDialogoAberto() {
  const botaoFechar = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ].find((b) => textoLimpo(b) === "Entendi");
  if (botaoFechar) {
    act(() => botaoFechar.click());
  }
}

describe("CRM — grupos de clientes e Receita em risco dizem que somam os últimos 24 meses", () => {
  it("Visão geral: cartão e ajuda de Receita em risco informam 'últimos 24 meses' (sem dizer 'desde o início da loja')", async () => {
    const { VisaoGeralDoCrm } = await import(
      "@/components/admin/crm/VisaoGeralDoCrm"
    );
    const propsClassico = {
      stats: null,
      categorias: [],
      carregando: false,
      erro: null,
      erroDeCategoria: null,
      carregar: vi.fn(),
    } as never;

    await act(async () => {
      raiz.render(
        <VisaoGeralDoCrm
          visao={VISAO}
          carregando={false}
          comparacao="vs. 30 dias antes"
          classico={propsClassico}
          active
          onNavigate={vi.fn()}
          aoVerSegmento={vi.fn()}
        />,
      );
    });

    // Onde o número aparece: o próprio cartão mostra "Últimos 24 meses"
    const cartaoRisco = hospedeiro.querySelector(
      '[role="group"][aria-label="Receita em risco"]',
    );
    expect(cartaoRisco).not.toBeNull();
    const textoCartaoRisco = textoVisivel(cartaoRisco);
    expect(textoCartaoRisco).toContain("Últimos 24 meses");
    expect(textoCartaoRisco).toContain("R$ 2.200,00");
    semJargao(textoCartaoRisco, "cartão Receita em risco");

    // A faixa de aviso dos dois grupos também menciona os últimos 24 meses
    const paginaVisivel = textoVisivel(hospedeiro);
    expect(paginaVisivel).toContain(
      "A receita em risco soma os últimos 24 meses de dois grupos: Podem não voltar e Bons clientes sumindo",
    );

    // Ajuda do cartão Receita em risco: não pode mais dizer "desde o início da loja"
    const botaoAjudaRisco = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Entender Receita em risco"]',
    );
    expect(botaoAjudaRisco).not.toBeNull();
    await act(async () => botaoAjudaRisco!.click());
    const ajudaRisco = textoVisivel(document.querySelector('[role="dialog"]'));
    expect(ajudaRisco).toContain("últimos 24 meses");
    expect(ajudaRisco).toContain("Podem não voltar");
    expect(ajudaRisco).toContain("Bons clientes sumindo");
    expect(ajudaRisco).not.toContain("desde o início da loja");
    semJargao(ajudaRisco, "ajuda de Receita em risco");
    fecharDialogoAberto();

    // Controle: Total já comprado por cliente (média) continua usando todo o histórico
    const botaoAjudaTotal = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Entender Total já comprado por cliente (média)"]',
    );
    expect(botaoAjudaTotal).not.toBeNull();
    await act(async () => botaoAjudaTotal!.click());
    const ajudaTotal = textoVisivel(document.querySelector('[role="dialog"]'));
    expect(ajudaTotal).toContain("desde o início da loja");
    fecharDialogoAberto();

    // Mesmo quando Receita em risco é R$ 0,00, o cartão segue mostrando "Últimos 24 meses"
    await act(async () => {
      raiz.render(
        <VisaoGeralDoCrm
          visao={{ ...VISAO, kpis: { ...VISAO.kpis, receitaEmRisco: 0 } }}
          carregando={false}
          comparacao="vs. 30 dias antes"
          classico={propsClassico}
          active
          onNavigate={vi.fn()}
          aoVerSegmento={vi.fn()}
        />,
      );
    });
    const cartaoRiscoZero = hospedeiro.querySelector(
      '[role="group"][aria-label="Receita em risco"]',
    );
    expect(textoVisivel(cartaoRiscoZero)).toContain("Últimos 24 meses");
  });

  it("Aba Clientes: grade 'Grupos de clientes' e ajuda de 'Clientes da loja' dizem que os valores dos grupos somam os últimos 24 meses", async () => {
    const { ClientesDoCrm } = await import(
      "@/components/admin/crm/ClientesDoCrm"
    );

    await act(async () => {
      raiz.render(
        <ClientesDoCrm
          segmentos={VISAO.segmentos}
          carregandoSegmentos={false}
          segmento={null}
          aoMudarSegmento={vi.fn()}
          active
          onNavigate={vi.fn()}
          sinalDeAtualizacao={0}
        />,
      );
    });

    // Onde os valores dos grupos aparecem: abrir a grade de grupos
    const botaoGrupos = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Grupos"]',
    );
    expect(botaoGrupos).not.toBeNull();
    await act(async () => botaoGrupos!.click());

    const grade = hospedeiro
      .querySelector("#crm-segmentos-titulo")
      ?.closest("section");
    expect(grade).not.toBeNull();
    const textoGrade = textoVisivel(grade ?? null);
    expect(textoGrade).toContain("Grupos de clientes");
    expect(textoGrade).toContain("últimos 24 meses");
    semJargao(textoGrade, "grade Grupos de clientes");

    // Ajuda de "Clientes da loja": separa histórico da lista vs últimos 24 meses dos grupos
    const botaoAjudaClientes = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Entender Clientes da loja"]',
    );
    expect(botaoAjudaClientes).not.toBeNull();
    await act(async () => botaoAjudaClientes!.click());

    const ajudaClientes = textoVisivel(
      document.querySelector('[role="dialog"]'),
    );
    expect(ajudaClientes).toContain("últimos 24 meses");
    expect(ajudaClientes).not.toContain(
      "A lista e os grupos olham a história da loja.",
    );
    semJargao(ajudaClientes, "ajuda de Clientes da loja");
    fecharDialogoAberto();
  });

  it("Ajuda geral ('Como ler os relatórios'): explica que receita em risco e valores dos grupos somam os últimos 24 meses", async () => {
    const { AjudaDoCrm } = await import("@/components/admin/crm/AjudaDoCrm");

    await act(async () => {
      raiz.render(<AjudaDoCrm isOpen onClose={vi.fn()} />);
    });

    const textoAjuda = textoVisivel(document.querySelector('[role="dialog"]'));
    expect(textoAjuda).toContain(
      "os valores dos grupos de clientes e a receita em risco somam os últimos 24 meses",
    );
    expect(textoAjuda).toContain("receita em risco (últimos 24 meses)");
    expect(textoAjuda).toContain(
      "os valores exibidos nos grupos somam só os últimos 24 meses",
    );
    semJargao(textoAjuda, "AjudaDoCrm");
  });
});
