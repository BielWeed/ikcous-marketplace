// @vitest-environment jsdom
//
// PIX — "Já paguei — verificar" com a rede ruim (caça 02/12/2026, L7-07).
//
// A cliente tem 5 consultas manuais por Pix. Quando o celular perde a rede no
// meio da consulta (o fetch rejeita antes de existir resposta), a tela lia
// "Ainda não confirmado" e GASTAVA uma das 5: com sinal fraco, as cinco iam
// embora sem que o servidor sequer fosse perguntado.
//
// Agora a queda de conexão (erro marcado `conexaoCaiu` por `criarPagamento`):
//  - diz que faltou conexão (e não "ainda não confirmado");
//  - NÃO gasta tentativa e não impõe a espera de 15 s (nada chegou ao servidor);
//  - continua mandando não pagar de novo;
//  - qualquer OUTRO erro sem marca segue gastando a tentativa, como antes.
import { PagamentoOnline } from "@/components/checkout/PagamentoOnline";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } },
}));

const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento }),
}));

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROTULO = "Já paguei — verificar";
const AVISO_ESGOTADO = "As verificações manuais deste Pix acabaram.";
const AINDA_NAO_CONFIRMADO = "Ainda não confirmado.";
const SEM_CONEXAO = "Sem conexão agora";

const quedaDeConexao = () =>
  Object.assign(new Error("Não foi possível gerar a cobrança."), {
    terminal: false,
    cartaoEmAnalise: false,
    conexaoCaiu: true,
  });

function botao(hospedeiro: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) =>
      (b.textContent ?? "").includes(ROTULO) ||
      (b.textContent ?? "").includes("Verificando"),
  );
}

describe("PIX — rede ruim na verificação manual não gasta as 5 consultas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    criarPagamento.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    localStorage.clear();
  });

  async function montar(
    orderId: string,
    paymentId: string,
    sessaoRecusadaNaReleituraPix = false,
  ) {
    criarPagamento.mockResolvedValueOnce({
      paymentId,
      statusPagamento: "aguardando",
      expiraEm: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      qrCode: "000201-codigo-copia-e-cola",
      qrCodeBase64: "abc123",
    });
    await act(async () => {
      raiz.render(
        <PagamentoOnline
          orderId={orderId}
          valor={100}
          onErro={vi.fn()}
          onRelerPagamentoPix={vi.fn()}
          sessaoRecusadaNaReleituraPix={sessaoRecusadaNaReleituraPix}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function tocar() {
    await act(async () => {
      botao(hospedeiro)!.click();
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("seis quedas de conexão seguidas: avisa a falta de conexão, não gasta tentativa, não impõe espera e a consulta real seguinte ainda existe", async () => {
    await montar("ped-rede-1", "pay-rede-1");
    for (let i = 0; i < 6; i++) {
      criarPagamento.mockRejectedValueOnce(quedaDeConexao());
    }
    criarPagamento.mockResolvedValueOnce({ verificacao: "pix" });

    for (let tentativa = 1; tentativa <= 6; tentativa++) {
      await tocar();
      expect(criarPagamento).toHaveBeenCalledTimes(tentativa + 1);
      expect(hospedeiro.textContent).toContain(SEM_CONEXAO);
      expect(hospedeiro.textContent).toMatch(/não pague de novo/i);
      expect(hospedeiro.textContent).not.toContain(AINDA_NAO_CONFIRMADO);
      expect(hospedeiro.textContent).not.toContain(AVISO_ESGOTADO);
      // Sem os 15 s de espera: nada chegou ao servidor.
      expect(botao(hospedeiro)?.disabled).toBe(false);
    }

    // A primeira consulta que chega ao servidor: texto normal, orçamento intacto.
    await tocar();
    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(hospedeiro.textContent).not.toContain(SEM_CONEXAO);
    expect(hospedeiro.textContent).not.toContain(AVISO_ESGOTADO);
  });

  it("o aviso de falta de conexão sai quando a consulta seguinte chega ao servidor", async () => {
    await montar("ped-rede-2", "pay-rede-2");
    criarPagamento.mockRejectedValueOnce(quedaDeConexao());
    criarPagamento.mockResolvedValueOnce({ verificacao: "pix" });

    await tocar();
    expect(hospedeiro.textContent).toContain(SEM_CONEXAO);
    await tocar();
    expect(hospedeiro.textContent).not.toContain(SEM_CONEXAO);
    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
  });

  it("o aviso de falta de conexão sai ASSIM QUE a nova consulta começa, sem esperar o fim dela (o aviso velho não fica por cima do 'Verificando…')", async () => {
    await montar("ped-rede-5", "pay-rede-5");
    criarPagamento.mockRejectedValueOnce(quedaDeConexao());
    let responder!: (resposta: { verificacao: string }) => void;
    criarPagamento.mockReturnValueOnce(
      new Promise((resolve) => {
        responder = resolve;
      }),
    );

    await tocar();
    expect(hospedeiro.textContent).toContain(SEM_CONEXAO);

    // A nova consulta está no ar (a resposta ainda não chegou).
    await tocar();
    expect(botao(hospedeiro)?.textContent).toContain("Verificando");
    expect(hospedeiro.textContent).not.toContain(SEM_CONEXAO);

    await act(async () => {
      responder({ verificacao: "pix" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(hospedeiro.textContent).not.toContain(SEM_CONEXAO);
  });

  it("sessão já recusada na releitura + a rede cai na consulta: lê SÓ o aviso da sessão, nunca as duas frases juntas", async () => {
    await montar("ped-rede-6", "pay-rede-6", true);
    criarPagamento.mockRejectedValueOnce(quedaDeConexao());

    expect(hospedeiro.textContent).toContain("Sua sessão venceu");
    await tocar();
    expect(hospedeiro.textContent).toContain("Sua sessão venceu");
    expect(hospedeiro.textContent).not.toContain(SEM_CONEXAO);
    expect(hospedeiro.textContent).not.toContain(AINDA_NAO_CONFIRMADO);
  });

  it("controle: erro SEM a marca de conexão caída segue gastando a tentativa — cinco deles esgotam as consultas", async () => {
    await montar("ped-rede-3", "pay-rede-3");
    const erroDoServidor = Object.assign(new Error("Pagamento indisponível."), {
      httpStatus: 503,
    });
    for (let i = 0; i < 5; i++)
      criarPagamento.mockRejectedValueOnce(erroDoServidor);

    for (let i = 0; i < 5; i++) {
      await tocar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
    }
    expect(criarPagamento).toHaveBeenCalledTimes(6);
    expect(hospedeiro.textContent).toContain(AVISO_ESGOTADO);
    expect(hospedeiro.textContent).not.toContain(SEM_CONEXAO);
    expect(botao(hospedeiro)?.disabled).toBe(true);
  });

  it("uma queda no meio de consultas reais gasta só as que chegaram: 4 reais + queda + a 5ª real ainda é permitida e esgota", async () => {
    await montar("ped-rede-4", "pay-rede-4");
    for (let i = 0; i < 4; i++) {
      criarPagamento.mockResolvedValueOnce({ verificacao: "pix" });
    }
    criarPagamento.mockRejectedValueOnce(quedaDeConexao());
    criarPagamento.mockResolvedValueOnce({ verificacao: "pix" });

    for (let i = 0; i < 4; i++) {
      await tocar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
    }
    await tocar(); // a queda: não gasta
    expect(hospedeiro.textContent).toContain(SEM_CONEXAO);
    expect(hospedeiro.textContent).not.toContain(AVISO_ESGOTADO);
    expect(botao(hospedeiro)?.disabled).toBe(false);

    await tocar(); // a 5ª que chega: esgota
    expect(hospedeiro.textContent).toContain(AVISO_ESGOTADO);
    expect(botao(hospedeiro)?.disabled).toBe(true);
  });
});
