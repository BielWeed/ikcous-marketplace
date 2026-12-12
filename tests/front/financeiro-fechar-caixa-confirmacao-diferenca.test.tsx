// @vitest-environment jsdom
//
// Lote 346 (parte 2) — FecharCaixaFolha com contado ≠ esperado:
// 1º toque arma confirmação e troca o rótulo do botão; toque nos primeiros
// 700 ms é ignorado; 2º toque após 700 ms fecha uma vez; mudar o valor contado
// ou o esperado desarma; quando contado = esperado fecha em 1 toque.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso } = vi.hoisted(() => ({ rpcFalso: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));

import { FecharCaixaFolha } from "@/components/admin/financeiro/FolhasDoCaixa";
import { CONTA_CAIXA_DA_LOJA, type CaixaAtual } from "@/types/financeiro";

function caixaFake(esperado = 480.5): CaixaAtual {
  return {
    id: "sessao-1",
    contaId: CONTA_CAIXA_DA_LOJA,
    contaNome: "Caixa da loja",
    abertoEm: "2026-12-12T11:00:00Z",
    valorAbertura: 150,
    vendasDinheiro: Math.max(0, esperado - 150),
    devolucoesDinheiro: 0,
    estornosExternosDinheiro: 0,
    entradasManuais: 0,
    saidasManuais: 0,
    esperado,
    movimentos: [],
  };
}

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replace(/\s+/g, " ").trim();

const folha = () =>
  document.querySelector<HTMLElement>('[data-slot="sheet-content"]');

function botao(rotulo: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => normalizar(b.textContent) === rotulo,
  );
}

async function digitar(valor: string, { sair = true } = {}) {
  const campo = document.getElementById(
    "fin-caixa-contado",
  ) as HTMLInputElement;
  await act(async () => {
    campo.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (sair) {
    await act(async () => {
      campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
  }
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const chamadasFechar = () =>
  rpcFalso.mock.calls.filter(([nome]) => nome === "fin_caixa_fechar_sessao");

describe("FecharCaixaFolha — confirmação quando contado ≠ esperado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-12T18:00:00Z"));
    sessionStorage.clear();
    rpcFalso
      .mockReset()
      .mockImplementation(
        async (nome: string, params?: Record<string, unknown>) => {
          if (nome === "fin_caixa_fechar_sessao") {
            const contado = Number(params?.p_valor_contado ?? 0);
            return {
              data: {
                id: "sessao-1",
                esperado: 480.5,
                contado,
                diferenca: contado - 480.5,
                replay: false,
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
      );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montar(
    caixa = caixaFake(480.5),
    lerCaixaAtual?: () => Promise<CaixaAtual | null>,
  ) {
    await act(async () => {
      raiz.render(
        <FecharCaixaFolha
          caixa={caixa}
          lerCaixaAtual={lerCaixaAtual}
          aoReconciliar={vi.fn(async () => {})}
          aoMudarEnviando={vi.fn()}
          autorId="lojista-1"
          aoFechar={vi.fn()}
          aoFechado={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      );
    });
  }

  it("falta: 1º toque arma e não fecha; toque nos 700 ms não confirma; 2º toque após 700 ms fecha uma vez", async () => {
    await montar(caixaFake(480.5));
    await digitar("47000");

    await clicar(botao("Fechar caixa")!);

    expect(chamadasFechar()).toHaveLength(0);
    const alerta = folha()?.querySelector<HTMLElement>('[role="alert"]');
    expect(alerta).not.toBeNull();
    expect(alerta?.className).toContain("border-amber-400/30");
    expect(normalizar(alerta?.textContent)).toBe(
      'Faltam R$ 10,50 na gaveta: o sistema esperava R$ 480,50 e você contou R$ 470,00. Isso entra como Quebra de caixa no resultado do mês, e caixa fechado não se reabre nem se corrige depois. Conte de novo. Se estiver certo, toque em "Fechar com falta de R$ 10,50".',
    );
    expect(botao("Fechar caixa")).toBeUndefined();
    expect(botao("Fechar com falta de R$ 10,50")).toBeTruthy();

    // Toques nos primeiros 700 ms são ignorados.
    await clicar(botao("Fechar com falta de R$ 10,50")!);
    expect(chamadasFechar()).toHaveLength(0);

    await act(async () => {
      vi.advanceTimersByTime(699);
    });
    await clicar(botao("Fechar com falta de R$ 10,50")!);
    expect(chamadasFechar()).toHaveLength(0);

    // Aos 700 ms confirma e fecha uma única vez.
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await clicar(botao("Fechar com falta de R$ 10,50")!);
    expect(chamadasFechar()).toHaveLength(1);
    expect(chamadasFechar()[0]?.[1]).toMatchObject({
      p_sessao_id: "sessao-1",
      p_valor_contado: 470,
    });
  });

  it("sobra: mostra texto de sobra e botão 'Fechar com sobra de R$ X'", async () => {
    await montar(caixaFake(100));
    await digitar("11500");

    await clicar(botao("Fechar caixa")!);

    expect(chamadasFechar()).toHaveLength(0);
    const alerta = folha()?.querySelector<HTMLElement>('[role="alert"]');
    expect(normalizar(alerta?.textContent)).toBe(
      'Sobram R$ 15,00 na gaveta: o sistema esperava R$ 100,00 e você contou R$ 115,00. Isso entra como Sobra de caixa no resultado do mês, e caixa fechado não se reabre nem se corrige depois. Conte de novo. Se estiver certo, toque em "Fechar com sobra de R$ 15,00".',
    );
    expect(botao("Fechar com sobra de R$ 15,00")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    await clicar(botao("Fechar com sobra de R$ 15,00")!);
    expect(chamadasFechar()).toHaveLength(1);
    expect(chamadasFechar()[0]?.[1]).toMatchObject({ p_valor_contado: 115 });
  });

  it("mudar o valor contado desarma imediatamente e exige armar para o novo par", async () => {
    await montar(caixaFake(480.5));
    await digitar("47000");

    await clicar(botao("Fechar caixa")!);
    expect(botao("Fechar com falta de R$ 10,50")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(700);
    });

    // Muda o valor contado (mesmo antes de sair do campo): desarma na hora.
    await digitar("46000", { sair: false });
    expect(botao("Fechar caixa")).toBeTruthy();
    expect(botao("Fechar com falta de R$ 10,50")).toBeUndefined();
    expect(folha()?.querySelector('[role="alert"]')).toBeNull();

    // Tocar em "Fechar caixa" agora arma para a nova falta (R$ 20,50) e NÃO fecha.
    await clicar(botao("Fechar caixa")!);
    expect(chamadasFechar()).toHaveLength(0);
    expect(botao("Fechar com falta de R$ 20,50")).toBeTruthy();
  });

  it("esperado muda na releitura do servidor: desarma e não fecha com o par antigo", async () => {
    const lerCaixaAtual = vi.fn(async () => caixaFake(500));
    await montar(caixaFake(480.5), lerCaixaAtual);
    await digitar("47000");

    await clicar(botao("Fechar caixa")!);
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    await clicar(botao("Fechar com falta de R$ 10,50")!);

    expect(lerCaixaAtual).toHaveBeenCalledTimes(1);
    expect(chamadasFechar()).toHaveLength(0);
    // Confirmação desarmou: botão volta a "Fechar caixa" e mostra aviso de mudança.
    expect(botao("Fechar caixa")).toBeTruthy();
    expect(normalizar(folha()?.textContent)).toContain(
      "O esperado na gaveta mudou",
    );
  });

  it("depois de armar, acertar o valor para o esperado desarma e fecha com UM toque", async () => {
    await montar(caixaFake(480.5));
    await digitar("47000");
    await clicar(botao("Fechar caixa")!);
    expect(botao("Fechar com falta de R$ 10,50")).toBeTruthy();

    await digitar("48050", { sair: false });

    expect(botao("Fechar com falta de R$ 10,50")).toBeUndefined();
    expect(folha()?.querySelector('[role="alert"]')).toBeNull();
    await clicar(botao("Fechar caixa")!);
    expect(chamadasFechar()).toHaveLength(1);
    expect(chamadasFechar()[0]?.[1]).toMatchObject({ p_valor_contado: 480.5 });
  });

  it("depois de armar, apagar o valor desarma e o toque pede a contagem em vez de fechar", async () => {
    await montar(caixaFake(480.5));
    await digitar("47000");
    await clicar(botao("Fechar caixa")!);
    await act(async () => {
      vi.advanceTimersByTime(700);
    });

    await digitar("", { sair: false });
    expect(botao("Fechar com falta de R$ 10,50")).toBeUndefined();
    await clicar(botao("Fechar caixa")!);

    expect(chamadasFechar()).toHaveLength(0);
    expect(normalizar(folha()?.textContent)).toContain(
      "Conte a gaveta e informe o valor",
    );
  });

  it("dois toques no mesmo instante depois da trava fecham UMA vez só, com o valor contado", async () => {
    await montar(caixaFake(480.5));
    await digitar("47000");
    await clicar(botao("Fechar caixa")!);
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    const confirmar = botao("Fechar com falta de R$ 10,50")!;

    await act(async () => {
      confirmar.click();
      confirmar.click();
    });
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    expect(chamadasFechar()).toHaveLength(1);
    expect(chamadasFechar()[0]?.[1]).toMatchObject({ p_valor_contado: 470 });
  });

  it("contado igual ao esperado fecha direto com UM toque, sem armar", async () => {
    await montar(caixaFake(480.5));
    await digitar("48050");

    await clicar(botao("Fechar caixa")!);

    expect(chamadasFechar()).toHaveLength(1);
    expect(chamadasFechar()[0]?.[1]).toMatchObject({
      p_sessao_id: "sessao-1",
      p_valor_contado: 480.5,
    });
  });
});
