// @vitest-environment jsdom
//
// Caixa da loja com dois celulares (tela velha):
// 1. Fechar caixa: ao tocar em "Fechar caixa", relê o caixa aberto; se o
//    esperado mudou em relação ao que a pessoa viu, NÃO fecha — atualiza o
//    esperado e a diferença na folha e pede novo toque.
// 2. Abrir caixa: mesma conferência com "O sistema tem na gaveta" antes de
//    gravar; e, quando a abertura gerar diferença (falta ou sobra), a
//    confirmação diz isso claramente.
// - Se a releitura falhar (sem internet), mantém o comportamento atual sem
//   travar abertura nem fechamento.
// - Toque duplo nunca grava duas vezes.
//
// Sem @testing-library: `createRoot` + `act`, padrão da casa.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso, toastFalso, servidor } = vi.hoisted(() => ({
  rpcFalso: vi.fn(),
  toastFalso: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  servidor: {
    caixa: null as Record<string, unknown> | null,
    saldoCaixa: 100,
  },
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));
vi.mock("sonner", () => ({ toast: toastFalso }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));
vi.mock("@/components/admin/financeiro/FluxoDeCaixaGrafico", () => ({
  FluxoDeCaixaGrafico: () => null,
}));

import {
  AbrirCaixaFolha,
  FecharCaixaFolha,
} from "@/components/admin/financeiro/FolhasDoCaixa";
import {
  type ConfirmacaoFinanceira,
  ContextoConfirmacaoFinanceira,
  ReciboFinanceiro,
} from "@/components/admin/financeiro/partes";
import {
  CONTA_CAIXA_DA_LOJA,
  type CaixaAtual,
  type ContaFinanceira,
} from "@/types/financeiro";
import { AdminFinanceiroView } from "@/views/admin/AdminFinanceiroView";

const normalizar = (t: string | null | undefined) =>
  (t ?? "").replace(/\s+/g, " ").trim();

const RESUMO_BASE = {
  periodo: { inicio: "2026-12-01", fim: "2026-12-31" },
  saldo_total: 100,
  contas: [
    {
      id: CONTA_CAIXA_DA_LOJA,
      nome: "Caixa da loja",
      tipo: "caixa",
      saldo: 100,
    },
  ],
  entradas: 100,
  saidas: 0,
  resultado: 100,
  a_receber: { total: 0, vencido: 0, proximos_7_dias: 0 },
  a_pagar: { total: 0, vencido: 0, proximos_7_dias: 0 },
  por_forma: [],
  por_canal: { online: 0, presencial: 0 },
  serie: [],
  caixa_aberto: null,
};

function caixaServidor(esperado: number): Record<string, unknown> {
  return {
    id: "sessao-1",
    conta_id: CONTA_CAIXA_DA_LOJA,
    conta_nome: "Caixa da loja",
    aberto_em: "2026-12-10T11:30:00Z",
    valor_abertura: 100,
    vendas_dinheiro: Math.max(0, esperado - 100),
    devolucoes_dinheiro: 0,
    estornos_externos_dinheiro: 0,
    entradas_manuais: 0,
    saidas_manuais: 0,
    esperado,
    movimentos: [],
  };
}

function caixaTipado(esperado: number): CaixaAtual {
  return {
    id: "sessao-1",
    contaId: CONTA_CAIXA_DA_LOJA,
    contaNome: "Caixa da loja",
    abertoEm: "2026-12-10T11:30:00Z",
    valorAbertura: 100,
    vendasDinheiro: Math.max(0, esperado - 100),
    devolucoesDinheiro: 0,
    estornosExternosDinheiro: 0,
    entradasManuais: 0,
    saidasManuais: 0,
    esperado,
    movimentos: [],
  };
}

const CONTA_DO_CAIXA: ContaFinanceira = {
  id: CONTA_CAIXA_DA_LOJA,
  nome: "Caixa da loja",
  tipo: "caixa",
  saldoInicial: 100,
  saldoInicialEm: "2026-12-01",
  ativa: true,
  ordem: 1,
  sistema: true,
  saldo: 100,
};

async function esperar() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const folha = () =>
  document.querySelector<HTMLElement>('[data-slot="sheet-content"]');

const chamadasDa = (rpc: string) =>
  rpcFalso.mock.calls.filter(([nome]) => nome === rpc);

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

function botaoEm(raizDom: ParentNode, rotulo: string): HTMLButtonElement {
  const achado = [
    ...raizDom.querySelectorAll<HTMLButtonElement>("button"),
  ].find((b) => normalizar(b.textContent) === rotulo);
  if (!achado) throw new Error(`Botão "${rotulo}" não encontrado`);
  return achado;
}

describe("Caixa com dois celulares (tela velha)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    servidor.caixa = null;
    servidor.saldoCaixa = 100;
    toastFalso.success.mockReset();
    toastFalso.error.mockReset();
    toastFalso.info.mockReset();
    rpcFalso.mockReset();
    rpcFalso.mockImplementation(
      async (nome: string, params?: Record<string, unknown>) => {
        switch (nome) {
          case "fin_resumo":
            return { data: RESUMO_BASE, error: null };
          case "fin_contas_listar":
            return {
              data: [
                {
                  id: CONTA_CAIXA_DA_LOJA,
                  nome: "Caixa da loja",
                  tipo: "caixa",
                  saldo_inicial: 100,
                  saldo_inicial_em: "2026-12-01",
                  ativa: true,
                  ordem: 1,
                  sistema: true,
                  saldo: servidor.saldoCaixa,
                },
              ],
              error: null,
            };
          case "fin_caixa_atual":
            return { data: servidor.caixa, error: null };
          case "fin_caixa_abrir":
            servidor.caixa = caixaServidor(
              Number(params?.p_valor_abertura ?? 0),
            );
            return { data: { id: "sessao-1" }, error: null };
          case "fin_caixa_fechar_sessao": {
            const contado = Number(params?.p_valor_contado ?? 0);
            const esperado = Number(servidor.caixa?.esperado ?? 0);
            servidor.caixa = null;
            return {
              data: {
                id: "sessao-1",
                esperado,
                contado,
                diferenca: contado - esperado,
                replay: false,
              },
              error: null,
            };
          }
          default:
            return { data: [], error: null };
        }
      },
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    sessionStorage.clear();
    vi.useRealTimers();
  });

  describe("1. Fechar caixa", () => {
    it("esperado mudou em outro celular: 1º toque NÃO fecha, mostra o novo esperado e a diferença; 2º toque fecha", async () => {
      servidor.caixa = caixaServidor(100);
      await act(async () => {
        raiz.render(<AdminFinanceiroView onNavigate={vi.fn()} active />);
      });
      await esperar();

      await act(async () => {
        botaoEm(hospedeiro, "Fechar caixa").click();
      });
      await esperar();
      expect(folha()).not.toBeNull();
      expect(normalizar(folha()!.textContent)).toContain("R$ 100,00");

      await digitar("fin-caixa-contado", "10000");

      // Outro celular registra uma venda em dinheiro de R$ 50,00.
      servidor.caixa = caixaServidor(150);

      await act(async () => {
        botaoEm(folha()!, "Fechar caixa").click();
      });
      await esperar();

      expect(chamadasDa("fin_caixa_fechar_sessao")).toHaveLength(0);
      expect(folha()).not.toBeNull();

      const alerta = folha()!.querySelector<HTMLElement>('[role="alert"]');
      expect(alerta).not.toBeNull();
      expect(normalizar(alerta!.textContent)).toContain("R$ 100,00");
      expect(normalizar(alerta!.textContent)).toContain("R$ 150,00");
      expect(normalizar(alerta!.textContent)).toContain("de novo");

      const comparativo = folha()!.querySelector<HTMLElement>(
        'dl[aria-label="Esperado, contado e diferença"]',
      );
      expect(normalizar(comparativo?.textContent)).toContain("R$ 150,00");
      expect(normalizar(comparativo?.textContent)).toContain("Quebra");
      expect(normalizar(comparativo?.textContent)).toContain("−R$ 50,00");

      // 2º toque com o esperado estável: contado ≠ esperado agora arma a confirmação da falta;
      // depois de 700 ms o toque no botão de falta fecha.
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      await act(async () => {
        botaoEm(folha()!, "Fechar caixa").click();
      });
      await esperar();
      expect(chamadasDa("fin_caixa_fechar_sessao")).toHaveLength(0);
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      await act(async () => {
        botaoEm(folha()!, "Fechar com falta de R$ 50,00").click();
      });
      await esperar();

      expect(chamadasDa("fin_caixa_fechar_sessao")).toHaveLength(1);
      expect(normalizar(folha()!.textContent)).toContain(
        "Fechamento registrado.",
      );
    });

    it("releitura falha (sem internet): não trava e fecha normalmente", async () => {
      const lerCaixaAtual = vi
        .fn<() => Promise<CaixaAtual | null>>()
        .mockRejectedValue(new TypeError("Failed to fetch"));
      const aoFechado = vi.fn();
      servidor.caixa = caixaServidor(100);

      await act(async () => {
        raiz.render(
          <FecharCaixaFolha
            lerCaixaAtual={lerCaixaAtual}
            aoReconciliar={vi.fn().mockResolvedValue(undefined)}
            aoMudarEnviando={vi.fn()}
            autorId="lojista-1"
            caixa={caixaTipado(100)}
            aoFechar={vi.fn()}
            aoFechado={aoFechado}
            aoMudarSujo={vi.fn()}
          />,
        );
      });
      await esperar();

      await digitar("fin-caixa-contado", "10000");
      await act(async () => {
        botaoEm(folha()!, "Fechar caixa").click();
      });
      await esperar();

      expect(lerCaixaAtual).toHaveBeenCalledTimes(1);
      expect(chamadasDa("fin_caixa_fechar_sessao")).toHaveLength(1);
      expect(aoFechado).toHaveBeenCalledWith("agora");
    });

    it("toque duplo síncrono durante a releitura não grava duas vezes", async () => {
      let soltar: (c: CaixaAtual | null) => void = () => {};
      const lerCaixaAtual = vi.fn(
        () =>
          new Promise<CaixaAtual | null>((resolver) => {
            soltar = resolver;
          }),
      );
      servidor.caixa = caixaServidor(100);

      await act(async () => {
        raiz.render(
          <FecharCaixaFolha
            lerCaixaAtual={lerCaixaAtual}
            aoReconciliar={vi.fn().mockResolvedValue(undefined)}
            aoMudarEnviando={vi.fn()}
            autorId="lojista-1"
            caixa={caixaTipado(100)}
            aoFechar={vi.fn()}
            aoFechado={vi.fn()}
            aoMudarSujo={vi.fn()}
          />,
        );
      });
      await esperar();

      await digitar("fin-caixa-contado", "10000");
      const btn = botaoEm(folha()!, "Fechar caixa");
      await act(async () => {
        btn.click();
        btn.click();
      });
      expect(lerCaixaAtual).toHaveBeenCalledTimes(1);

      await act(async () => {
        soltar(caixaTipado(100));
      });
      await esperar();

      expect(chamadasDa("fin_caixa_fechar_sessao")).toHaveLength(1);
    });
  });

  describe("2. Abrir caixa", () => {
    it("saldo do sistema mudou em outro celular: 1º toque NÃO abre e mostra o novo valor; 2º toque abre e confirmação mostra a falta lançada", async () => {
      servidor.caixa = null;
      servidor.saldoCaixa = 100;
      await act(async () => {
        raiz.render(<AdminFinanceiroView onNavigate={vi.fn()} active />);
      });
      await esperar();

      await act(async () => {
        botaoEm(hospedeiro, "Abrir caixa").click();
      });
      await esperar();
      expect(folha()).not.toBeNull();
      expect(normalizar(folha()!.textContent)).toContain(
        "O sistema tem na gaveta",
      );
      expect(normalizar(folha()!.textContent)).toContain("R$ 100,00");

      await digitar("fin-caixa-abertura", "10000");

      // Outro celular movimenta a conta Caixa da loja para R$ 150,00.
      servidor.saldoCaixa = 150;

      await act(async () => {
        botaoEm(folha()!, "Abrir caixa").click();
      });
      await esperar();

      expect(chamadasDa("fin_caixa_abrir")).toHaveLength(0);
      expect(folha()).not.toBeNull();

      const alerta = folha()!.querySelector<HTMLElement>('[role="alert"]');
      expect(alerta).not.toBeNull();
      expect(normalizar(alerta!.textContent)).toContain("R$ 100,00");
      expect(normalizar(alerta!.textContent)).toContain("R$ 150,00");
      expect(normalizar(alerta!.textContent)).toContain("de novo");
      expect(normalizar(folha()!.textContent)).toContain("Faltam R$ 50,00");

      // 2º toque com o saldo estável em R$ 150,00: agora abre e confirma a falta.
      await act(async () => {
        botaoEm(folha()!, "Abrir caixa").click();
      });
      await esperar();

      expect(chamadasDa("fin_caixa_abrir")).toHaveLength(1);
      expect(folha()).toBeNull();

      const recibo = hospedeiro.querySelector<HTMLElement>(
        'section[role="status"][aria-label="Caixa aberto com diferença."]',
      );
      expect(recibo).not.toBeNull();
      expect(normalizar(recibo!.textContent)).toContain("R$ 150,00");
      expect(normalizar(recibo!.textContent)).toContain("Falta de R$ 50,00");
      expect(toastFalso.success).toHaveBeenCalledTimes(1);
      expect(normalizar(String(toastFalso.success.mock.calls[0]?.[0]))).toBe(
        "Caixa aberto com falta de R$ 50,00.",
      );
    });

    it("abertura com sobra (sem mudança de saldo): confirmação informa a sobra lançada", async () => {
      let confirmacao: ConfirmacaoFinanceira | null = null;
      const aoSalvar = vi.fn();

      await act(async () => {
        raiz.render(
          <ContextoConfirmacaoFinanceira.Provider
            value={(c) => {
              confirmacao = c;
            }}
          >
            <AbrirCaixaFolha
              contas={[CONTA_DO_CAIXA]}
              lerSaldoDoCaixa={vi.fn().mockResolvedValue(100)}
              aoReconciliar={vi.fn().mockResolvedValue(undefined)}
              aoFechar={vi.fn()}
              aoSalvar={aoSalvar}
              aoMudarSujo={vi.fn()}
            />
          </ContextoConfirmacaoFinanceira.Provider>,
        );
      });
      await esperar();

      await digitar("fin-caixa-abertura", "12500");
      await act(async () => {
        botaoEm(folha()!, "Abrir caixa").click();
      });
      await esperar();

      expect(chamadasDa("fin_caixa_abrir")).toHaveLength(1);
      expect(confirmacao).not.toBeNull();
      expect(confirmacao!.titulo).toBe("Caixa aberto com diferença.");
      expect(normalizar(String(aoSalvar.mock.calls[0]?.[0]))).toBe(
        "Caixa aberto com sobra de R$ 25,00.",
      );

      // Confere o recibo renderizado de verdade com <Dinheiro>.
      await act(async () => {
        raiz.render(
          <ReciboFinanceiro confirmacao={confirmacao!} aoFechar={vi.fn()} />,
        );
      });
      expect(normalizar(hospedeiro.textContent)).toContain("R$ 100,00");
      expect(normalizar(hospedeiro.textContent)).toContain("Sobra de R$ 25,00");
    });

    it("releitura falha (sem internet): não trava e abre normalmente", async () => {
      const lerSaldoDoCaixa = vi
        .fn<() => Promise<number | null>>()
        .mockRejectedValue(new TypeError("Failed to fetch"));
      const aoSalvar = vi.fn();

      await act(async () => {
        raiz.render(
          <AbrirCaixaFolha
            contas={[CONTA_DO_CAIXA]}
            lerSaldoDoCaixa={lerSaldoDoCaixa}
            aoReconciliar={vi.fn().mockResolvedValue(undefined)}
            aoFechar={vi.fn()}
            aoSalvar={aoSalvar}
            aoMudarSujo={vi.fn()}
          />,
        );
      });
      await esperar();

      await digitar("fin-caixa-abertura", "10000");
      await act(async () => {
        botaoEm(folha()!, "Abrir caixa").click();
      });
      await esperar();

      expect(lerSaldoDoCaixa).toHaveBeenCalledTimes(1);
      expect(chamadasDa("fin_caixa_abrir")).toHaveLength(1);
      expect(aoSalvar).toHaveBeenCalledWith("Caixa aberto.");
    });

    it("toque duplo síncrono durante a releitura não grava duas vezes", async () => {
      let soltar: (saldo: number | null) => void = () => {};
      const lerSaldoDoCaixa = vi.fn(
        () =>
          new Promise<number | null>((resolver) => {
            soltar = resolver;
          }),
      );

      await act(async () => {
        raiz.render(
          <AbrirCaixaFolha
            contas={[CONTA_DO_CAIXA]}
            lerSaldoDoCaixa={lerSaldoDoCaixa}
            aoReconciliar={vi.fn().mockResolvedValue(undefined)}
            aoFechar={vi.fn()}
            aoSalvar={vi.fn()}
            aoMudarSujo={vi.fn()}
          />,
        );
      });
      await esperar();

      await digitar("fin-caixa-abertura", "10000");
      const btn = botaoEm(folha()!, "Abrir caixa");
      await act(async () => {
        btn.click();
        btn.click();
      });
      expect(lerSaldoDoCaixa).toHaveBeenCalledTimes(1);

      await act(async () => {
        soltar(100);
      });
      await esperar();

      expect(chamadasDa("fin_caixa_abrir")).toHaveLength(1);
    });
  });
});
