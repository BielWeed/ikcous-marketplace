// @vitest-environment jsdom
//
// Financeiro no celular: tocar em Salvar com campo inválido fora da tela rola
// até o primeiro campo com erro e leva o foco a ele.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso } = vi.hoisted(() => ({ rpcFalso: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));

import { ContaFolha } from "@/components/admin/financeiro/FolhasDeCadastro";
import { CancelarLancamentoDialogo } from "@/components/admin/financeiro/FolhasDeLancamento";
import { AbrirCaixaFolha } from "@/components/admin/financeiro/FolhasDoCaixa";
import { NovoLancamentoFolha } from "@/components/admin/financeiro/NovoLancamentoFolha";
import {
  CONTA_BANCARIA,
  CONTA_CAIXA_DA_LOJA,
  type CategoriaFinanceira,
  type ContaFinanceira,
} from "@/types/financeiro";

const HOJE = "2026-09-26";

const CONTAS: ContaFinanceira[] = [
  {
    id: CONTA_CAIXA_DA_LOJA,
    nome: "Caixa da loja",
    tipo: "caixa",
    saldoInicial: 0,
    saldoInicialEm: "2026-01-01",
    ativa: true,
    ordem: 1,
    sistema: true,
    saldo: 300,
  },
  {
    id: CONTA_BANCARIA,
    nome: "Conta bancária",
    tipo: "banco",
    saldoInicial: 0,
    saldoInicialEm: "2026-01-01",
    ativa: true,
    ordem: 2,
    sistema: true,
    saldo: 5000,
  },
];

const CATEGORIAS: CategoriaFinanceira[] = [
  {
    id: "cat-aluguel",
    nome: "Aluguel",
    natureza: "despesa",
    grupoDre: "despesa_fixa",
    ativa: true,
    sistema: false,
  },
];

function botao(rotulo: string): HTMLButtonElement {
  const achado = [...document.querySelectorAll("button")].find(
    (b) => (b.textContent ?? "").trim() === rotulo,
  );
  if (!achado) throw new Error(`botão "${rotulo}" não existe`);
  return achado as HTMLButtonElement;
}

async function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    el.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Financeiro — salvar com erro rola e foca o primeiro campo inválido", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let rolagens: HTMLElement[];
  let scrollOriginal: PropertyDescriptor | undefined;

  beforeEach(() => {
    rpcFalso.mockReset();
    rolagens = [];
    scrollOriginal = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollIntoView",
    );
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: function scrollIntoViewFalso(this: HTMLElement) {
        rolagens.push(this);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    act(() => {
      raiz.unmount();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    hospedeiro.remove();
    if (scrollOriginal) {
      Object.defineProperty(
        Element.prototype,
        "scrollIntoView",
        scrollOriginal,
      );
    } else {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("NovoLancamentoFolha: com valor ok e descrição/categoria vazias, rola e foca a descrição", async () => {
    await act(async () => {
      raiz.render(
        <NovoLancamentoFolha
          autorId="dona"
          hoje={HOJE}
          contas={CONTAS}
          categorias={CATEGORIAS}
          aoFechar={vi.fn()}
          aoSalvar={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await digitar("fin-lanc-valor", "5000");
    rolagens = [];
    await clicar(botao("Salvar lançamento"));

    const descricao = document.getElementById("fin-lanc-descricao");
    expect(rpcFalso).not.toHaveBeenCalled();
    expect(rolagens.at(0)).toBe(descricao);
    expect(document.activeElement).toBe(descricao);
  });

  it("NovoLancamentoFolha: com valor e descrição ok, rola e foca o campo de categoria", async () => {
    await act(async () => {
      raiz.render(
        <NovoLancamentoFolha
          autorId="dona"
          hoje={HOJE}
          contas={CONTAS}
          categorias={CATEGORIAS}
          aoFechar={vi.fn()}
          aoSalvar={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await digitar("fin-lanc-valor", "5000");
    await digitar("fin-lanc-descricao", "Aluguel");
    rolagens = [];
    await clicar(botao("Salvar lançamento"));

    const categoria = document.getElementById("fin-lanc-categoria");
    expect(rpcFalso).not.toHaveBeenCalled();
    expect(rolagens.at(0)).toBe(categoria);
    expect(document.activeElement).toBe(categoria);
  });

  it("ContaFolha: salvar sem nome rola e foca o nome da conta", async () => {
    await act(async () => {
      raiz.render(
        <ContaFolha
          conta={null}
          hoje={HOJE}
          aoFechar={vi.fn()}
          aoSalvar={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    rolagens = [];
    await clicar(botao("Salvar"));

    const nome = document.getElementById("fin-conta-nome");
    expect(rolagens.at(0)).toBe(nome);
    expect(document.activeElement).toBe(nome);
  });

  it("AbrirCaixaFolha: confirmar sem valor rola e foca o valor da gaveta", async () => {
    await act(async () => {
      raiz.render(
        <AbrirCaixaFolha
          contas={CONTAS}
          aoReconciliar={vi.fn(async () => {})}
          aoFechar={vi.fn()}
          aoSalvar={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    rolagens = [];
    await clicar(botao("Abrir caixa"));

    const campo = document.getElementById("fin-caixa-abertura");
    expect(rolagens.at(0)).toBe(campo);
    expect(document.activeElement).toBe(campo);
  });

  it("CancelarLancamentoDialogo: confirmar sem motivo rola e foca o campo de motivo", async () => {
    await act(async () => {
      raiz.render(
        <CancelarLancamentoDialogo
          alvo={{ id: "l1", descricao: "Internet", valor: 80 }}
          aoFechar={vi.fn()}
          aoSalvar={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    rolagens = [];
    await clicar(botao("Cancelar lançamento"));

    const campo = document.getElementById("fin-cancelar-motivo");
    expect(rolagens.at(0)).toBe(campo);
    expect(document.activeElement).toBe(campo);
  });
});
