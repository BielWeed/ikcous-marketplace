// @vitest-environment jsdom
//
// Financeiro no celular: digitar em campos com buffer (100–200 ms) e tocar em
// Salvar/Confirmar logo em seguida — sem sair do campo nem esperar o timer —
// precisa gravar o valor novo, nunca o anterior.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso } = vi.hoisted(() => ({ rpcFalso: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));

import { ContaFolha } from "@/components/admin/financeiro/FolhasDeCadastro";
import { CancelarLancamentoDialogo } from "@/components/admin/financeiro/FolhasDeLancamento";
import {
  AbrirCaixaFolha,
  FecharCaixaFolha,
  MovimentarCaixaFolha,
} from "@/components/admin/financeiro/FolhasDoCaixa";
import { NovoLancamentoFolha } from "@/components/admin/financeiro/NovoLancamentoFolha";
import {
  CONTA_BANCARIA,
  CONTA_CAIXA_DA_LOJA,
  type CaixaAtual,
  type CategoriaFinanceira,
  type ContaFinanceira,
} from "@/types/financeiro";
import { escolherNaLista } from "./helpers/lista-de-escolha";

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
    saldoInicial: 100,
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

const CAIXA_ABERTO: CaixaAtual = {
  id: "sessao-1",
  contaId: CONTA_CAIXA_DA_LOJA,
  contaNome: "Caixa da loja",
  abertoEm: "2026-09-26T12:00:00Z",
  valorAbertura: 150,
  vendasDinheiro: 330.5,
  devolucoesDinheiro: 0,
  estornosExternosDinheiro: 0,
  entradasManuais: 0,
  saidasManuais: 0,
  esperado: 480.5,
  movimentos: [],
};

/** Digita SEM sair do campo (não dispara blur) e SEM avançar o timer de buffer. */
async function digitarSemSair(id: string, valor: string) {
  const el = document.getElementById(id) as
    | HTMLInputElement
    | HTMLTextAreaElement;
  if (!el) throw new Error(`campo "${id}" não existe`);
  const prototipo =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    el.focus();
    Object.getOwnPropertyDescriptor(prototipo, "value")?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function botao(rotulo: string): HTMLButtonElement {
  const achado = [...document.querySelectorAll("button")].find(
    (b) => (b.textContent ?? "").replace(/\s+/g, " ").trim() === rotulo,
  );
  if (!achado) throw new Error(`botão "${rotulo}" não existe`);
  return achado as HTMLButtonElement;
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Financeiro — salvar logo após digitar lê o valor vivo antes do atraso", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    rpcFalso.mockReset();
    sessionStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    act(() => {
      raiz.unmount();
    });
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    hospedeiro.remove();
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it("NovoLancamentoFolha: salva valor novo (sem gravar o anterior) e observação antes dos 200 ms", async () => {
    rpcFalso.mockResolvedValue({ data: { ids: ["l1"] }, error: null });
    const aoSalvar = vi.fn();
    await act(async () => {
      raiz.render(
        <NovoLancamentoFolha
          autorId="dona"
          hoje={HOJE}
          contas={CONTAS}
          categorias={CATEGORIAS}
          inicial={{ valor: "10.00", descricao: "Conta antiga" }}
          aoFechar={vi.fn()}
          aoSalvar={aoSalvar}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await act(async () => {
      escolherNaLista("fin-lanc-categoria", "cat-aluguel");
    });
    await digitarSemSair("fin-lanc-descricao", "Conta de luz");
    await digitarSemSair("fin-lanc-observacao", "Pago no balcão");
    // Último campo focado fica no buffer de 200 ms (sem blur) ao tocar em Salvar.
    await digitarSemSair("fin-lanc-valor", "12345");
    await clicar(botao("Salvar lançamento"));

    expect(rpcFalso).toHaveBeenCalledWith(
      "fin_lancamento_salvar",
      expect.objectContaining({
        p: expect.objectContaining({
          valor: 123.45,
          descricao: "Conta de luz",
          observacao: "Pago no balcão",
        }),
      }),
    );
    expect(aoSalvar).toHaveBeenCalledWith("Lançamento salvo.");
  });

  it("ContaFolha: salva saldo inicial novo (sem gravar o anterior) antes dos 200 ms", async () => {
    rpcFalso.mockResolvedValue({ data: { id: "c1" }, error: null });
    const aoSalvar = vi.fn();
    await act(async () => {
      raiz.render(
        <ContaFolha
          conta={CONTAS[1]}
          hoje={HOJE}
          aoFechar={vi.fn()}
          aoSalvar={aoSalvar}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await digitarSemSair("fin-conta-saldo", "25000");
    await clicar(botao("Salvar"));

    expect(rpcFalso).toHaveBeenCalledWith(
      "fin_conta_salvar",
      expect.objectContaining({
        p: expect.objectContaining({
          id: CONTA_BANCARIA,
          saldo_inicial: 250,
        }),
      }),
    );
    expect(aoSalvar).toHaveBeenCalledWith("Conta atualizada.");
  });

  it("AbrirCaixaFolha: abre com o valor digitado antes dos 200 ms", async () => {
    rpcFalso.mockResolvedValue({ data: { id: "s1" }, error: null });
    const aoSalvar = vi.fn();
    await act(async () => {
      raiz.render(
        <AbrirCaixaFolha
          contas={CONTAS}
          aoReconciliar={vi.fn(async () => {})}
          aoFechar={vi.fn()}
          aoSalvar={aoSalvar}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await digitarSemSair("fin-caixa-abertura", "15000");
    await clicar(botao("Abrir caixa"));

    expect(rpcFalso).toHaveBeenCalledWith("fin_caixa_abrir", {
      p_valor_abertura: 150,
      p_conta_id: CONTA_CAIXA_DA_LOJA,
    });
    expect(aoSalvar).toHaveBeenCalled();
  });

  it("MovimentarCaixaFolha: registra valor e descrição digitados antes dos 200 ms", async () => {
    rpcFalso.mockResolvedValue({
      data: { id: "m1", replay: false, status: "realizado" },
      error: null,
    });
    const aoSalvar = vi.fn();
    await act(async () => {
      raiz.render(
        <MovimentarCaixaFolha
          autorId="dona"
          aoReconciliar={vi.fn(async () => {})}
          aoMudarEnviando={vi.fn()}
          sessaoId="sessao-1"
          movimento="sangria"
          esperado={480.5}
          contas={CONTAS}
          contaDoCaixa={CONTA_CAIXA_DA_LOJA}
          aoFechar={vi.fn()}
          aoSalvar={aoSalvar}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await digitarSemSair("fin-caixa-mov-valor", "5000");
    await digitarSemSair("fin-caixa-mov-descricao", "Depósito rápido");
    await clicar(botao("Registrar sangria"));

    expect(rpcFalso).toHaveBeenCalledWith(
      "fin_caixa_movimentar_com_chave",
      expect.objectContaining({
        p_valor: 50,
        p_descricao: "Depósito rápido",
      }),
    );
    expect(aoSalvar).toHaveBeenCalledWith("Sangria registrada.");
  });

  it("FecharCaixaFolha: fecha com contado e observação digitados antes dos 200 ms", async () => {
    rpcFalso.mockResolvedValue({
      data: {
        id: "sessao-1",
        esperado: 480.5,
        contado: 470,
        diferenca: -10.5,
        replay: false,
      },
      error: null,
    });
    await act(async () => {
      raiz.render(
        <FecharCaixaFolha
          aoReconciliar={vi.fn(async () => {})}
          aoMudarEnviando={vi.fn()}
          autorId="dona"
          caixa={CAIXA_ABERTO}
          aoFechar={vi.fn()}
          aoFechado={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await digitarSemSair("fin-caixa-contado", "47000");
    await digitarSemSair("fin-caixa-observacao", "Troco faltando");
    await clicar(botao("Fechar caixa"));
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    await clicar(botao("Fechar com falta de R$ 10,50"));

    expect(rpcFalso).toHaveBeenCalledWith("fin_caixa_fechar_sessao", {
      p_sessao_id: "sessao-1",
      p_valor_contado: 470,
      p_observacao: "Troco faltando",
    });
  });

  it("CancelarLancamentoDialogo: cancela com motivo digitado antes dos 100 ms", async () => {
    rpcFalso.mockResolvedValue({ data: { id: "l1" }, error: null });
    const aoSalvar = vi.fn();
    await act(async () => {
      raiz.render(
        <CancelarLancamentoDialogo
          alvo={{ id: "l1", descricao: "Internet", valor: 80 }}
          aoFechar={vi.fn()}
          aoSalvar={aoSalvar}
          aoMudarSujo={vi.fn()}
        />,
      );
    });

    await digitarSemSair("fin-cancelar-motivo", "Lançado em duplicidade");
    await clicar(botao("Cancelar lançamento"));

    expect(rpcFalso).toHaveBeenCalledWith("fin_lancamento_cancelar", {
      p_id: "l1",
      p_motivo: "Lançado em duplicidade",
    });
    expect(aoSalvar).toHaveBeenCalledWith("Lançamento cancelado.");
  });
});
