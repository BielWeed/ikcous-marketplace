// @vitest-environment jsdom
//
// "Dinheiro a devolver" do Início com pedido EM DÚVIDA (migration 20261688000000).
//
// O valor do cartão vem do servidor e passou a nunca passar do saldo da ficha do pedido: a linha de estorno que falhou mas
// PODE ter saído no Mercado Pago, e o "por fora" parcial, já saem da conta lá. O servidor diz também QUANTOS pedidos ficaram
// assim (`dinheiro_a_devolver.pedidos_em_duvida`), e o Início avisa "N pedido(s) para conferir na ficha" junto do valor —
// quem segue o Início não devolve de novo o que pode já ter saído sem antes abrir o pedido.
//
// Banco velho (sem o campo): a linha é a de sempre. Pedido inteiro em dúvida (nada a devolver com certeza): a linha aparece
// SEM valor ("R$ 0,00" seria uma promessa) e manda conferir.
import { ParaFazer } from "@/components/admin/inicio/ParaFazer";
import { lerPainelInicio } from "@/lib/crm";
import type { PainelInicio } from "@/types/painel";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const BASE: PainelInicio = {
  hoje: {
    receita: 0,
    online: 0,
    presencial: 0,
    pedidos: 0,
    receitaSemanaPassada: 0,
  },
  mes: {
    receita: 100,
    receitaMesAnterior: 80,
    pedidos: 4,
    ticketMedio: 25,
    lucroEstimado: 20,
  },
  saldoTotal: 0,
  aReceber7d: 0,
  aPagar7d: 0,
  contasVencidas: 0,
  pendencias: {
    pedidosParaPreparar: 0,
    devolucoesAbertas: 0,
    caixaAberto: false,
    estoqueBaixo: 0,
  },
  serie14d: [],
};

let tela: HTMLDivElement;
let raiz: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-20T15:00:00Z"));
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
});
afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  vi.useRealTimers();
});

const texto = () => (tela.textContent ?? "").replace(/\u00a0/g, " ");

describe("leitor do painel: dinheiro_a_devolver.pedidos_em_duvida", () => {
  it("presente: vira pedidosEmDuvida, ao lado do valor e da contagem", () => {
    expect(
      lerPainelInicio({
        dinheiro_a_devolver: { valor: 60, pedidos: 1, pedidos_em_duvida: 1 },
      })?.dinheiroADevolver,
    ).toEqual({ valor: 60, pedidos: 1, pedidosEmDuvida: 1 });
  });

  it("banco velho (campo ausente): o objeto é o de sempre, sem o campo novo", () => {
    const lido = lerPainelInicio({
      dinheiro_a_devolver: { valor: 60, pedidos: 1 },
    })?.dinheiroADevolver;
    expect(lido).toEqual({ valor: 60, pedidos: 1 });
    expect(lido && Object.hasOwn(lido, "pedidosEmDuvida")).toBe(false);
  });

  it("fora da forma: null, nunca zero inventado", () => {
    expect(
      lerPainelInicio({
        dinheiro_a_devolver: { valor: 60, pedidos: 1, pedidos_em_duvida: "x" },
      })?.dinheiroADevolver?.pedidosEmDuvida,
    ).toBeNull();
  });
});

describe("Início: 'Dinheiro a devolver' avisa o pedido em dúvida", () => {
  const montar = (
    aDevolver: PainelInicio["dinheiroADevolver"],
    onNavigate = vi.fn(),
  ) => {
    act(() =>
      raiz.render(
        <ParaFazer
          painel={{ ...BASE, dinheiroADevolver: aDevolver }}
          carregando={false}
          onNavigate={onNavigate}
        />,
      ),
    );
    return onNavigate;
  };
  const linha = () =>
    Array.from(tela.querySelectorAll("button")).find((b) =>
      (b.getAttribute("aria-label") ?? "").startsWith("Dinheiro a devolver"),
    );

  it("1 pedido em dúvida junto do valor: mostra o valor do servidor e manda conferir na ficha", () => {
    montar({ valor: 60, pedidos: 1, pedidosEmDuvida: 1 });
    expect(texto()).toContain(
      "Dinheiro a devolver: R$ 60,00 de 1 pedido cancelado",
    );
    expect(texto()).toContain("1 pedido para conferir na ficha");
    expect(linha()?.getAttribute("aria-label")).toContain(
      "1 pedido para conferir na ficha",
    );
  });

  it("plural: 2 pedidos para conferir na ficha", () => {
    montar({ valor: 150, pedidos: 3, pedidosEmDuvida: 2 });
    expect(texto()).toContain("2 pedidos para conferir na ficha");
    expect(texto()).not.toContain("2 pedido para");
  });

  it("pedido inteiro em dúvida (nada certo a devolver): a linha aparece SEM valor, conta como pendência e leva a Pedidos", () => {
    const onNavigate = montar({ valor: 0, pedidos: 0, pedidosEmDuvida: 1 });
    const botao = linha();
    expect(botao).toBeDefined();
    expect(texto()).toContain("1 pedido para conferir na ficha");
    expect(texto()).not.toContain("R$ 0,00");
    expect(texto()).not.toContain("0 pedidos cancelados");
    expect(texto()).toContain("1 pendência");
    expect(texto()).not.toContain("Tudo em dia");
    act(() => botao?.click());
    expect(onNavigate).toHaveBeenCalledWith("admin-orders");
  });

  it("nenhum em dúvida: a linha de sempre, sem aviso de conferência", () => {
    montar({ valor: 100, pedidos: 1, pedidosEmDuvida: 0 });
    expect(texto()).toContain(
      "Dinheiro a devolver: R$ 100,00 de 1 pedido cancelado",
    );
    expect(texto()).toContain("Devolver em Pedidos");
    expect(texto()).not.toContain("conferir na ficha");
  });

  it("banco velho (sem o campo) ou campo desconhecido: igual a hoje", () => {
    montar({ valor: 100, pedidos: 1 });
    expect(texto()).toContain("Devolver em Pedidos");
    expect(texto()).not.toContain("conferir na ficha");
    montar({ valor: 100, pedidos: 1, pedidosEmDuvida: null });
    expect(texto()).not.toContain("conferir na ficha");
    montar({ valor: 0, pedidos: 0, pedidosEmDuvida: null });
    expect(linha()).toBeUndefined();
    expect(texto()).toContain("Tudo em dia");
  });

  it("valor desconhecido: nem a dúvida faz a linha inventar número", () => {
    montar({ valor: null, pedidos: 1, pedidosEmDuvida: 1 });
    expect(linha()).toBeUndefined();
  });
});
