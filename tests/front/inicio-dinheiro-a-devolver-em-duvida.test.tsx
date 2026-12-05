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

  // LOTE-782: o pedido em dúvida que ainda tem saldo entra NOS DOIS números do servidor (`pedidos`, porque o saldo
  // dele é maior que zero, e `pedidos_em_duvida`). "R$ 60,00 de 1 pedido cancelado · 1 pedido para conferir na ficha"
  // parecia DOIS pedidos quando era um só. O servidor não diz quantos são os mesmos, então a linha não soma uma segunda
  // contagem ao lado da primeira: manda conferir na ficha, sem número.
  it("1 pedido em dúvida junto do valor ({valor:60, pedidos:1, emDuvida:1}): o valor do servidor e um pedido só, sem segunda contagem", () => {
    montar({ valor: 60, pedidos: 1, pedidosEmDuvida: 1 });
    expect(texto()).toContain(
      "Dinheiro a devolver: R$ 60,00 de 1 pedido cancelado",
    );
    expect(texto()).toContain("confira na ficha antes de devolver");
    expect(texto()).not.toContain("1 pedido para conferir");
    expect(texto()).not.toMatch(/2 pedidos?/);
    const rotulo = linha()?.getAttribute("aria-label") ?? "";
    expect(rotulo).toContain("confira na ficha antes de devolver");
    expect(rotulo).not.toContain("1 pedido para conferir");
  });

  it("plural com valor: também sem a segunda contagem (nunca '2 pedidos para conferir' ao lado de '3 pedidos')", () => {
    montar({ valor: 150, pedidos: 3, pedidosEmDuvida: 2 });
    expect(texto()).toContain("R$ 150,00 de 3 pedidos cancelados");
    expect(texto()).toContain("confira na ficha antes de devolver");
    expect(texto()).not.toContain("pedidos para conferir");
    expect(texto()).not.toContain("2 pedido para");
  });

  it("plural sem valor certo (todos em dúvida): aí a contagem é a única e aparece", () => {
    montar({ valor: 0, pedidos: 0, pedidosEmDuvida: 2 });
    expect(texto()).toContain("2 pedidos para conferir na ficha");
    expect(texto()).not.toContain("R$ 0,00");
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
