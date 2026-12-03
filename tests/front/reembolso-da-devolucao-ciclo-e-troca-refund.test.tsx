// @vitest-environment jsdom
//
// Lote D1 (risco alto — dinheiro em ReembolsoDaDevolucao):
// 1. Troca de `refund_id` (`refund-1` -> `refund-2`): nunca exibe botões nem
//    valor de `refund-1` enquanto lê `refund-2` (deriva `linhaAtual` pelo
//    `refund_id` corrente), e descarta leitura atrasada de `refund-1`.
// 2. Quando `ativo` vira `false` (ex.: virou manual ou `refund_id` nulo):
//    invalida leitura pendente e zera `linha`/`erro` para não vazar depois.
// 3. Desmontar durante leitura do saldo ou durante ação (`Tentar de novo` /
//    `Já devolvi por fora`): mantém o toast do dinheiro, libera `emVooRef`,
//    mas NÃO chama `setLinha`/`setErro`/`setEmVoo` nem `aoMudar()` após unmount.
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReembolsoDaDevolucao } from "@/components/admin/devolucoes/ReembolsoDaDevolucao";
import { lerDevolucaoDetalhe } from "@/lib/devolucao";
import type { DevolucaoDetalhe } from "@/types/devolucao";

const { rpc, invoke, toast } = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc, functions: { invoke } },
}));
vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Resposta = { data: unknown; error: unknown };

function pendente() {
  let resolver!: (r: Resposta) => void;
  const promessa = new Promise<Resposta>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

function detalhe(extra: Record<string, unknown> = {}): DevolucaoDetalhe {
  const d = lerDevolucaoDetalhe({
    id: "dev-1",
    protocolo: "DV261015-ABCDE",
    order_id: "pedido-1",
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    resolucao_desejada: "reembolso",
    resolucao_final: "reembolso",
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "concluida",
    valor_itens: 50,
    valor_reembolso: 50,
    refund_id: "refund-1",
    reembolso_manual: false,
    created_at: "2026-09-26T10:00:00Z",
    itens: [],
    eventos: [],
    ...extra,
  });
  if (!d) throw new Error("fixture de devolução inválida");
  return d;
}

function saldoCom(linhas: Array<Record<string, unknown>>): Resposta {
  return {
    data: {
      total: 200,
      valor_estornado: 0,
      em_voo: 0,
      em_duvida: 0,
      manual: 0,
      disponivel: 200,
      reservado_por_fora: 0,
      linhas,
    },
    error: null,
  };
}

function linha(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    status: "falhou",
    amount: 50,
    pode_ter_saido: false,
    por_fora_liberado_em: null,
    por_fora_apos_espera_liberado: false,
    substituida_por_manual: false,
    eh_pix: true,
    ...extra,
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;
const aoMudar = vi.fn();

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}

const texto = () => (hospedeiro.textContent ?? "").replace(/\s+/g, " ");
function botao(alvo: string): HTMLButtonElement | undefined {
  return Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes(alvo),
  );
}

function botaoNaFolha(alvo: string): HTMLButtonElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ).find((b) => (b.textContent ?? "").includes(alvo));
}

async function renderizar(d: DevolucaoDetalhe) {
  await act(async () => {
    raiz.render(createElement(ReembolsoDaDevolucao, { detalhe: d, aoMudar }));
  });
  await drenar();
}

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockReset();
  invoke.mockReset();
  vi.stubGlobal(
    "confirm",
    vi.fn(() => true),
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ReembolsoDaDevolucao — troca de refund_id e ciclo de vida", () => {
  it("trocar de refund-1 para refund-2 esconde imediatamente botões de refund-1 enquanto lê refund-2", async () => {
    const leitura2 = pendente();
    rpc
      .mockResolvedValueOnce(saldoCom([linha("refund-1", { amount: 50 })]))
      .mockReturnValueOnce(leitura2.promessa);

    await renderizar(detalhe({ refund_id: "refund-1" }));
    expect(texto()).toMatch(/R\$\s50,00/);
    expect(botao("Tentar de novo")).toBeTruthy();
    expect(botao("Já devolvi por fora")).toBeTruthy();

    // Troca para refund-2 ainda sem resposta da rede: ZERO botões de refund-1 na tela.
    await renderizar(detalhe({ refund_id: "refund-2" }));
    expect(botao("Tentar de novo")).toBeUndefined();
    expect(botao("Já devolvi por fora")).toBeUndefined();
    expect(texto()).toBe("");

    // Quando refund-2 chega, exibe o valor e envia refund-2 com a origem escolhida.
    await act(async () => {
      leitura2.resolver(saldoCom([linha("refund-2", { amount: 80 })]));
    });
    await drenar();
    expect(texto()).toMatch(/R\$\s80,00/);
    expect(botao("Já devolvi por fora")).toBeTruthy();

    rpc
      .mockResolvedValueOnce({ data: [{ id: "sessao-1" }], error: null })
      .mockResolvedValueOnce({
        data: { resultado: "combinado" },
        error: null,
      });
    await act(async () => {
      botao("Já devolvi por fora")?.click();
    });
    await drenar();
    expect(botaoNaFolha("PIX ou transferência")).toBeTruthy();
    await act(async () => {
      botaoNaFolha("PIX ou transferência")?.click();
    });
    await drenar();
    expect(rpc).toHaveBeenLastCalledWith(
      "admin_devolucao_reembolso_por_fora_com_origem",
      {
        p_devolucao_id: "dev-1",
        p_refund_esperado: "refund-2",
        p_origem_saida: "banco_pix",
      },
    );
  });

  it("leitura atrasada de refund-1 que chega depois da troca para refund-2 é descartada pelo cleanup", async () => {
    const leitura1 = pendente();
    const leitura2 = pendente();
    rpc
      .mockReturnValueOnce(leitura1.promessa)
      .mockReturnValueOnce(leitura2.promessa);

    await renderizar(detalhe({ refund_id: "refund-1" }));
    await renderizar(detalhe({ refund_id: "refund-2" }));

    await act(async () => {
      leitura1.resolver(saldoCom([linha("refund-1", { amount: 50 })]));
    });
    await drenar();
    expect(texto()).toBe("");
    expect(botao("Tentar de novo")).toBeUndefined();

    await act(async () => {
      leitura2.resolver(
        saldoCom([linha("refund-2", { status: "concluido", amount: 80 })]),
      );
    });
    await drenar();
    expect(texto()).toBe("");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
  });

  it("erro na leitura de refund-1 não aparece ao trocar para refund-2 em carregamento", async () => {
    const leitura2 = pendente();
    rpc
      .mockResolvedValueOnce({ data: null, error: { message: "falhou" } })
      .mockReturnValueOnce(leitura2.promessa);

    await renderizar(detalhe({ refund_id: "refund-1" }));
    expect(hospedeiro.querySelector('[role="alert"]')).not.toBeNull();

    await renderizar(detalhe({ refund_id: "refund-2" }));
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(texto()).toBe("");
  });

  it("ativo virando false limpa erro/linha e fecha folha de origem sem reabrir ao reativar", async () => {
    // 1º cenário: erro em refund-1 -> inativa -> reativa com leitura pendente não pode exibir erro antigo.
    rpc.mockResolvedValueOnce({ data: null, error: { message: "falhou" } });
    await renderizar(detalhe({ refund_id: "refund-1" }));
    expect(hospedeiro.querySelector('[role="alert"]')).not.toBeNull();

    await renderizar(
      detalhe({ refund_id: "refund-1", reembolso_manual: true }),
    );
    expect(texto()).toBe("");

    const leituraReativada = pendente();
    rpc.mockReturnValueOnce(leituraReativada.promessa);
    await renderizar(
      detalhe({ refund_id: "refund-1", reembolso_manual: false }),
    );
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();

    // 2º cenário: inativa com leitura pendente -> resposta tardia é descartada e não vaza ao reativar.
    await renderizar(
      detalhe({ refund_id: "refund-1", reembolso_manual: true }),
    );
    await act(async () => {
      leituraReativada.resolver(saldoCom([linha("refund-1", { amount: 50 })]));
    });
    await drenar();

    const leituraNova = pendente();
    rpc.mockReturnValueOnce(leituraNova.promessa);
    await renderizar(
      detalhe({ refund_id: "refund-1", reembolso_manual: false }),
    );
    expect(botao("Tentar de novo")).toBeUndefined();
    expect(texto()).toBe("");

    // 3º cenário: folha de origem aberta em refund-1 -> inativa -> reativa com refund-1 não pode reabrir a folha sozinha.
    await act(async () => {
      leituraNova.resolver(saldoCom([linha("refund-1", { amount: 50 })]));
    });
    await drenar();
    rpc.mockResolvedValueOnce({ data: [{ id: "sessao-1" }], error: null });
    await act(async () => {
      botao("Já devolvi por fora")?.click();
    });
    await drenar();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    await renderizar(
      detalhe({ refund_id: "refund-1", reembolso_manual: true }),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    rpc.mockResolvedValueOnce(saldoCom([linha("refund-1", { amount: 50 })]));
    await renderizar(
      detalhe({ refund_id: "refund-1", reembolso_manual: false }),
    );
    expect(botao("Já devolvi por fora")).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("desmontar durante a leitura do saldo descarta resposta tardia e estouro do prazo sem erro", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const leitura = pendente();
    rpc.mockReturnValueOnce(leitura.promessa);
    const consoleErro = vi.spyOn(console, "error").mockImplementation(() => {});

    await act(async () => {
      raiz.render(
        createElement(ReembolsoDaDevolucao, {
          detalhe: detalhe({ refund_id: "refund-1" }),
          aoMudar,
        }),
      );
    });
    act(() => raiz.unmount());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
      leitura.resolver(saldoCom([linha("refund-1")]));
    });

    expect(consoleErro).not.toHaveBeenCalled();
    expect(aoMudar).not.toHaveBeenCalled();
  });

  it("desmontar durante 'Já devolvi por fora' mantém o toast mas NÃO chama aoMudar", async () => {
    const acao = pendente();
    rpc.mockImplementation((nome: string) => {
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve(saldoCom([linha("refund-1")]));
      }
      if (nome === "fin_caixa_historico") {
        return Promise.resolve({ data: [{ id: "sessao-1" }], error: null });
      }
      return acao.promessa;
    });

    await renderizar(detalhe({ refund_id: "refund-1" }));
    expect(botao("Já devolvi por fora")).toBeTruthy();

    await act(async () => {
      botao("Já devolvi por fora")?.click();
    });
    await drenar();
    const pix = botaoNaFolha("PIX ou transferência");
    expect(pix).toBeTruthy();

    act(() => {
      pix?.click();
    });
    act(() => raiz.unmount());

    await act(async () => {
      acao.resolver({ data: { resultado: "combinado" }, error: null });
    });
    await drenar();

    expect(toast.success).toHaveBeenCalledWith(
      "Registrado como devolvido por fora.",
    );
    expect(aoMudar).not.toHaveBeenCalled();
  });

  it("desmontar durante 'Tentar de novo' com estouro de prazo mantém o aviso e NÃO chama aoMudar", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    rpc.mockResolvedValueOnce(saldoCom([linha("refund-1")]));
    invoke.mockReturnValueOnce(pendente().promessa);

    await act(async () => {
      raiz.render(
        createElement(ReembolsoDaDevolucao, {
          detalhe: detalhe({ refund_id: "refund-1" }),
          aoMudar,
        }),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(botao("Tentar de novo")).toBeTruthy();

    act(() => {
      botao("Tentar de novo")?.click();
    });
    act(() => raiz.unmount());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("Sem resposta da rede"),
      expect.anything(),
    );
    expect(aoMudar).not.toHaveBeenCalled();
  });
});
