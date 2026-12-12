// @vitest-environment jsdom
//
// Lote F1 — Folhas Financeiras:
// 1. Digitar em qualquer campo `LocalBuffered*` (sem `focusout`) e acionar Esc,
//    Voltar (`popstate`) ou arraste em < 200 ms abre `PerguntaDeDescarte` e, ao
//    escolher `Continuar escrevendo`, preserva o texto/valor digitado.
// 2. `CancelarLancamentoDialogo` aplica `z-[130]` também ao véu (`overlayClassName`).
// 3. `AdminFinanceiroView` limpa o timer de `concluir()` ao desmontar, evitando
//    chamar `onNavigate` após a desmontagem.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso, estadoDoServidor } = vi.hoisted(() => ({
  rpcFalso: vi.fn(),
  estadoDoServidor: {
    caixa: null as Record<string, unknown> | null,
  },
}));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/components/admin/financeiro/FluxoDeCaixaGrafico", () => ({
  FluxoDeCaixaGrafico: () => null,
}));

import { CancelarLancamentoDialogo } from "@/components/admin/financeiro/FolhasDeLancamento";
import { CONTA_BANCARIA, CONTA_CAIXA_DA_LOJA } from "@/types/financeiro";
import { AdminFinanceiroView } from "@/views/admin/AdminFinanceiroView";

const PERGUNTA = "Descartar o que você escreveu?";
const PEDIDO_ID = "11111111-2222-3333-4444-555555abc123";

const CONTAS = [
  {
    id: CONTA_CAIXA_DA_LOJA,
    nome: "Caixa da loja",
    tipo: "caixa",
    saldo_inicial: 0,
    saldo_inicial_em: "2026-01-01",
    ativa: true,
    ordem: 1,
    sistema: true,
    saldo: 150,
  },
  {
    id: CONTA_BANCARIA,
    nome: "Conta bancária",
    tipo: "banco",
    saldo_inicial: 0,
    saldo_inicial_em: "2026-01-01",
    ativa: true,
    ordem: 2,
    sistema: true,
    saldo: 5000,
  },
];

const CAIXA_ABERTO = {
  id: "sessao-1",
  conta_id: CONTA_CAIXA_DA_LOJA,
  conta_nome: "Caixa da loja",
  aberto_em: "2026-09-26T12:00:00Z",
  valor_abertura: 150,
  vendas_dinheiro: 330.5,
  devolucoes_dinheiro: 0,
  entradas_manuais: 0,
  saidas_manuais: 0,
  esperado: 480.5,
  movimentos: [],
};

function folhaAberta(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="sheet-content"]');
}

function pergunta(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="alertdialog"]');
}

function botaoEm(raiz: ParentNode, rotulo: string): HTMLButtonElement {
  const el = [...raiz.querySelectorAll("button")].find(
    (b) => (b.textContent ?? "").trim() === rotulo,
  );
  if (!el) throw new Error(`botão "${rotulo}" não existe`);
  return el;
}

function campoPorId(id: string): HTMLInputElement | HTMLTextAreaElement {
  const el = document.getElementById(id);
  if (
    !(el instanceof HTMLInputElement) &&
    !(el instanceof HTMLTextAreaElement)
  ) {
    throw new Error(`campo "${id}" não existe`);
  }
  return el;
}

async function esperar() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  });
  await act(async () => el.click());
  await esperar();
}

async function digitarSemBlur(id: string, valor: string) {
  const el = campoPorId(id);
  await act(async () => {
    el.focus();
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
}

describe("Financeiro — folhas financeiras: descarte antes dos 200 ms, overlay z-[130] e cleanup", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onNavigate = vi.fn();
  const onSetBackOverride = vi.fn<(fn: (() => void) | null) => void>();
  const onSetDirty = vi.fn<(sujo: boolean) => void>();
  let backHandlerAtual: (() => void) | null = null;
  let aoPopState: (() => void) | null = null;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    globalThis.history.replaceState(null, "");
    estadoDoServidor.caixa = null;
    onNavigate.mockClear();
    onSetDirty.mockClear();
    backHandlerAtual = null;
    onSetBackOverride.mockReset();
    onSetBackOverride.mockImplementation((arg) => {
      if (typeof arg === "function") {
        // React setState updater: `(prev) => fn`
        const updater = arg as unknown as (
          prev: (() => void) | null,
        ) => (() => void) | null;
        backHandlerAtual = updater(backHandlerAtual);
      } else {
        backHandlerAtual = arg;
      }
    });
    aoPopState = () => {
      backHandlerAtual?.();
    };
    window.addEventListener("popstate", aoPopState);

    rpcFalso.mockReset();
    rpcFalso.mockImplementation(async (nome: string) => {
      switch (nome) {
        case "fin_contas_listar":
          return { data: CONTAS, error: null };
        case "fin_categorias_listar":
          return {
            data: [
              {
                id: "cat-aluguel",
                nome: "Aluguel",
                natureza: "despesa",
                grupo_dre: "despesa_fixa",
                ativa: true,
              },
            ],
            error: null,
          };
        case "fin_caixa_atual":
          return { data: estadoDoServidor.caixa, error: null };
        case "fin_extrato":
          return {
            data: [
              {
                id: "v1",
                origem: "venda_online",
                tipo: "entrada",
                status: "realizado",
                valor: 150,
                data: "2026-09-20",
                conta_id: CONTA_BANCARIA,
                conta_nome: "Conta bancária",
                categoria_nome: "Vendas",
                descricao: "Venda #abc123",
                forma_pagamento: "online",
                pedido_id: PEDIDO_ID,
                editavel: false,
              },
            ],
            error: null,
          };
        case "fin_resumo":
          return { data: { saldo_total: 5150 }, error: null };
        default:
          return { data: [], error: null };
      }
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    if (aoPopState) {
      window.removeEventListener("popstate", aoPopState);
      aoPopState = null;
    }
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montarView() {
    await act(async () => {
      raiz.render(
        <AdminFinanceiroView
          onNavigate={onNavigate}
          active
          onSetBackOverride={onSetBackOverride}
          onSetDirty={onSetDirty}
        />,
      );
    });
    await esperar();
  }

  async function abrirAba(rotulo: string) {
    const aba = [...hospedeiro.querySelectorAll('[role="tab"]')].find((t) =>
      t.textContent?.trim().startsWith(rotulo),
    );
    if (!aba) throw new Error(`aba "${rotulo}" não existe`);
    await act(async () => {
      aba.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    await esperar();
  }

  async function acionarEscape() {
    await act(async () => {
      folhaAberta()?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await esperar();
  }

  async function acionarPopstate() {
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await esperar();
  }

  async function descartarEConcluirRetorno() {
    await acionarEscape();
    await clicar(botaoEm(pergunta() as HTMLElement, "Descartar"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await esperar();
    expect(folhaAberta()).toBeNull();
  }

  async function continuarEscrevendo() {
    const dlg = pergunta();
    expect(dlg).not.toBeNull();
    expect(dlg?.textContent).toContain(PERGUNTA);
    await clicar(botaoEm(dlg as HTMLElement, "Continuar escrevendo"));
    expect(pergunta()).toBeNull();
    expect(folhaAberta()).not.toBeNull();
  }

  it("NovoLancamentoFolha: Esc e popstate em < 200 ms sem focusout abrem PerguntaDeDescarte e preservam valor/descrição/observação", async () => {
    await montarView();

    // 1) fin-lanc-valor com Escape em < 200 ms
    await clicar(botaoEm(hospedeiro, "Novo lançamento"));
    await digitarSemBlur("fin-lanc-valor", "1234");
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-lanc-valor").value).toBe("12,34");
    await descartarEConcluirRetorno();

    // 2ª folha aberta logo após descartar rascunho pendente deve nascer limpa e fechar direto
    await clicar(botaoEm(hospedeiro, "Novo lançamento"));
    await acionarEscape();
    expect(pergunta()).toBeNull();
    expect(folhaAberta()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await esperar();

    // 2) fin-lanc-descricao isolado com popstate em < 200 ms
    await clicar(botaoEm(hospedeiro, "Novo lançamento"));
    await digitarSemBlur("fin-lanc-descricao", "Aluguel");
    await acionarPopstate();
    await continuarEscrevendo();
    expect(campoPorId("fin-lanc-descricao").value).toBe("Aluguel");
    await descartarEConcluirRetorno();

    // 3) fin-lanc-observacao (LocalBufferedTextarea) isolado em folha limpa com Escape em < 200 ms
    await clicar(botaoEm(hospedeiro, "Novo lançamento"));
    await digitarSemBlur("fin-lanc-observacao", "Nota fiscal 99");
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-lanc-observacao").value).toBe("Nota fiscal 99");
  });

  it("flush de 200 ms e blur após rascunho < 200 ms não piscam onSetDirty(false) nem perdem sujoRef", async () => {
    await montarView();
    await clicar(botaoEm(hospedeiro, "Novo lançamento"));
    onSetDirty.mockClear();

    // Digita em < 200 ms (ainda pendente no buffer) e aguarda o debounce de 200 ms
    await digitarSemBlur("fin-lanc-descricao", "Aluguel");
    const chamadasAposDigitar = onSetDirty.mock.calls.map(([v]) => v);
    expect(chamadasAposDigitar).toContain(true);
    onSetDirty.mockClear();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(160);
    });
    await esperar();

    expect(onSetDirty.mock.calls.map(([v]) => v)).not.toContain(false);
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-lanc-descricao").value).toBe("Aluguel");
    await descartarEConcluirRetorno();

    // Mesmo cenário com blur imediato (< 200 ms) em folha limpa
    await clicar(botaoEm(hospedeiro, "Novo lançamento"));
    await digitarSemBlur("fin-lanc-valor", "5000");
    onSetDirty.mockClear();
    await act(async () => {
      campoPorId("fin-lanc-valor").dispatchEvent(
        new FocusEvent("focusout", { bubbles: true }),
      );
    });
    await esperar();
    expect(onSetDirty.mock.calls.map(([v]) => v)).not.toContain(false);
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-lanc-valor").value).toBe("50,00");
  });

  it("FolhaFinanceira: arraste para baixo em < 200 ms sem focusout abre PerguntaDeDescarte na hora e preserva texto", async () => {
    await montarView();
    await clicar(botaoEm(hospedeiro, "Novo lançamento"));
    await digitarSemBlur("fin-lanc-descricao", "Aluguel revisado");

    const folha = folhaAberta() as HTMLElement;
    const alca = folha.querySelector<HTMLElement>("[data-folha-arraste]");
    if (!alca) throw new Error("alça de arraste não encontrada");
    const descritorAltura = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight",
    );
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get: () => 400,
    });
    try {
      await act(async () => {
        alca.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            button: 0,
            pointerId: 1,
            clientY: 100,
          }),
        );
      });
      await act(async () => {
        alca.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            button: 0,
            pointerId: 1,
            clientY: 260,
          }),
        );
      });
      await act(async () => {
        alca.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            button: 0,
            pointerId: 1,
            clientY: 260,
          }),
        );
      });
    } finally {
      if (descritorAltura) {
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          descritorAltura,
        );
      } else {
        // biome-ignore lint/performance/noDelete: restaura protótipo do jsdom
        delete (HTMLElement.prototype as unknown as Record<string, unknown>)
          .offsetHeight;
      }
    }
    await esperar();
    expect(folha.style.transform).toBe("");
    await continuarEscrevendo();
    expect(campoPorId("fin-lanc-descricao").value).toBe("Aluguel revisado");
  });

  it("FolhasDoCaixa: AbrirCaixaFolha, MovimentarCaixaFolha e FecharCaixaFolha protegem digitação em < 200 ms sem focusout", async () => {
    // 1) AbrirCaixaFolha (caixa fechado)
    estadoDoServidor.caixa = null;
    await montarView();
    await abrirAba("Caixa");
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await digitarSemBlur("fin-caixa-abertura", "5000");
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-caixa-abertura").value).toBe("50,00");

    // Descarta para seguir para o cenário de caixa aberto
    await descartarEConcluirRetorno();
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);

    // 2) MovimentarCaixaFolha (caixa aberto -> Sangria: valor e descrição isolados)
    estadoDoServidor.caixa = CAIXA_ABERTO;
    await montarView();
    await abrirAba("Caixa");
    await clicar(botaoEm(hospedeiro, "Sangria"));
    await digitarSemBlur("fin-caixa-mov-valor", "2500");
    await acionarPopstate();
    await continuarEscrevendo();
    expect(campoPorId("fin-caixa-mov-valor").value).toBe("25,00");
    await descartarEConcluirRetorno();

    await clicar(botaoEm(hospedeiro, "Sangria"));
    await digitarSemBlur("fin-caixa-mov-descricao", "Depósito");
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-caixa-mov-descricao").value).toBe("Depósito");
    await descartarEConcluirRetorno();

    // 3) FecharCaixaFolha (contado e observação isolados em folha limpa)
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitarSemBlur("fin-caixa-contado", "48050");
    await acionarPopstate();
    await continuarEscrevendo();
    expect(campoPorId("fin-caixa-contado").value).toBe("480,50");
    await descartarEConcluirRetorno();

    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitarSemBlur("fin-caixa-observacao", "Conferido");
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-caixa-observacao").value).toBe("Conferido");
  });

  it("FolhasDeCadastro: ContaFolha e CategoriaFolha protegem digitação em < 200 ms sem focusout", async () => {
    await montarView();
    await clicar(botaoEm(hospedeiro, "Contas"));

    await clicar(botaoEm(hospedeiro, "Nova conta"));
    await digitarSemBlur("fin-conta-nome", "Banco Inter");
    await acionarEscape();
    await continuarEscrevendo();
    expect(campoPorId("fin-conta-nome").value).toBe("Banco Inter");

    await descartarEConcluirRetorno();

    await clicar(botaoEm(hospedeiro, "Nova categoria"));
    await digitarSemBlur("fin-categoria-nome", "Embalagens");
    await acionarPopstate();
    await continuarEscrevendo();
    expect(campoPorId("fin-categoria-nome").value).toBe("Embalagens");
  });

  it("CancelarLancamentoDialogo aplica z-[130] no overlay e no content", async () => {
    await act(async () => {
      raiz.render(
        <CancelarLancamentoDialogo
          alvo={{ id: "lanc-1", descricao: "Aluguel", valor: 120 }}
          aoFechar={vi.fn()}
          aoSalvar={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });
    await esperar();

    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-overlay"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-content"]',
    );
    expect(overlay).not.toBeNull();
    expect(content).not.toBeNull();
    expect(overlay?.className.split(/\s+/)).toContain("z-[130]");
    expect(content?.className.split(/\s+/)).toContain("z-[130]");
  });

  it("AdminFinanceiroView limpa o timer de concluir() ao desmontar, sem chamar onNavigate depois do unmount", async () => {
    vi.spyOn(globalThis.history, "back").mockImplementation(() => {});
    await montarView();
    await abrirAba("Extrato");

    const linhaDaVenda = [...hospedeiro.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").trim().startsWith("Venda #abc123"),
    );
    if (!linhaDaVenda) throw new Error("linha da venda não encontrada");
    await clicar(linhaDaVenda);
    expect(folhaAberta()).not.toBeNull();

    await clicar(botaoEm(folhaAberta() as HTMLElement, "Abrir pedido #ABC123"));
    expect(folhaAberta()).toBeNull();
    expect(backHandlerAtual).toBeTypeOf("function");

    // Simula chegada do popstate chamando concluir(), que agenda window.setTimeout(depois, 0)
    await act(async () => {
      backHandlerAtual?.();
    });
    expect(onNavigate).not.toHaveBeenCalled();

    // Desmonta a view ANTES do timer de 0 ms disparar
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(onNavigate).not.toHaveBeenCalled();

    // Controle positivo: com a view montada, concluir() chama onNavigate após o timer de 0 ms
    await montarView();
    await abrirAba("Extrato");
    const linhaControle = [...hospedeiro.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").trim().startsWith("Venda #abc123"),
    );
    if (!linhaControle)
      throw new Error("linha da venda (controle) não encontrada");
    await clicar(linhaControle);
    await clicar(botaoEm(folhaAberta() as HTMLElement, "Abrir pedido #ABC123"));
    await act(async () => {
      backHandlerAtual?.();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(onNavigate).toHaveBeenCalledWith("admin-orders", PEDIDO_ID);
  });

  it("devolve o foco ao botão que abriu a folha ao fechar", async () => {
    await montarView();
    const novo = botaoEm(hospedeiro, "Novo lançamento");
    await act(async () => {
      novo.focus();
    });
    await clicar(novo);
    expect(folhaAberta()).not.toBeNull();
    await acionarEscape();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await esperar();
    expect(folhaAberta()).toBeNull();
    expect(document.activeElement).toBe(botaoEm(hospedeiro, "Novo lançamento"));

    await clicar(botaoEm(hospedeiro, "Contas"));
    const novaConta = botaoEm(hospedeiro, "Nova conta");
    await act(async () => {
      novaConta.focus();
    });
    await clicar(novaConta);
    expect(folhaAberta()).not.toBeNull();
    await acionarEscape();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await esperar();
    expect(folhaAberta()).toBeNull();
    expect(document.activeElement).toBe(novaConta);
  });
});
