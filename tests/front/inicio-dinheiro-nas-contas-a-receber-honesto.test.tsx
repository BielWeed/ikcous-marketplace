// @vitest-environment jsdom
//
// Início — Dinheiro nas contas: a linha "Contas lançadas a receber" usa o
// mesmo rótulo e a mesma ressalva da AbaVisao, avisando em português simples
// que pagamentos de pedidos ainda não marcados como recebidos ficam em Pedidos.
import { DinheiroNasContas } from "@/components/admin/inicio/DinheiroNasContas";
import type { PainelInicio } from "@/types/painel";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PAINEL: PainelInicio = {
  hoje: {
    receita: 300,
    online: 200,
    presencial: 100,
    pedidos: 3,
    receitaSemanaPassada: 250,
  },
  mes: {
    receita: 3000,
    receitaMesAnterior: 2500,
    pedidos: 30,
    ticketMedio: 100,
    lucroEstimado: 900,
  },
  saldoTotal: 1500,
  aReceber7d: 450.75,
  aPagar7d: 200,
  contasVencidas: 0,
  pendencias: {
    pedidosParaPreparar: 0,
    devolucoesAbertas: 0,
    caixaAberto: false,
    estoqueBaixo: 0,
  },
  serie14d: [],
};

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replace(/\s+/g, " ").trim();

describe("Início — Dinheiro nas contas: Contas lançadas a receber", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  it("usa o mesmo rótulo e a mesma ressalva da AbaVisao, mantém a janela e leva ao Financeiro", () => {
    const onNavigate = vi.fn();
    act(() => {
      raiz.render(
        <DinheiroNasContas
          painel={PAINEL}
          carregando={false}
          onNavigate={onNavigate}
        />,
      );
    });

    const botao = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label^="Contas lançadas a receber —"]',
    );
    expect(botao).not.toBeNull();

    const textos = [...(botao?.querySelectorAll("span") ?? [])].map((s) =>
      normalizar(s.textContent),
    );
    expect(textos).toContain("Contas lançadas a receber");
    expect(textos).not.toContain("A receber");
    expect(textos).toContain("Vencidas + próximos 7 dias");
    expect(textos).toContain(
      "Pagamentos de pedidos ainda não registrados como recebidos ficam em Pedidos.",
    );
    expect(normalizar(botao?.textContent)).toContain("R$ 450,75");
    expect(normalizar(botao?.getAttribute("aria-label"))).toContain(
      "Pagamentos de pedidos ainda não registrados como recebidos ficam em Pedidos.",
    );

    act(() => {
      botao?.click();
    });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith(
      "admin-financeiro",
      "previstos-entrada",
    );

    // As outras linhas não recebem a ressalva de "a receber".
    const aPagar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label^="A pagar —"]',
    );
    expect(normalizar(aPagar?.textContent)).not.toContain("ficam em Pedidos");
  });
});
