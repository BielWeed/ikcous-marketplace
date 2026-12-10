// @vitest-environment jsdom
//
// PIX — "Já paguei — verificar" diante de 409 com `terminal: true` (pedido
// expirado ou cancelado na edge): em vez de mentir "Ainda não confirmado." e
// gastar uma das 5 consultas manuais, relê o pagamento do banco na hora
// (`onRelerPagamentoPix`) para a tela mostrar o estado real, sem gastar
// tentativa nem impor espera de 15 s.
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

const erro409Terminal = () =>
  Object.assign(new Error("O prazo para pagar este pedido acabou."), {
    httpStatus: 409,
    terminal: true,
    cartaoEmAnalise: false,
  });

function botao(hospedeiro: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) =>
      (b.textContent ?? "").includes(ROTULO) ||
      (b.textContent ?? "").includes("Verificando"),
  );
}

describe("PIX — 409 terminal no 'Já paguei — verificar' relê o banco sem gastar tentativa", () => {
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
    relerPagamento = vi.fn().mockResolvedValue(undefined),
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
          onRelerPagamentoPix={relerPagamento}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    return relerPagamento;
  }

  async function tocar() {
    await act(async () => {
      botao(hospedeiro)!.click();
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("409 com terminal: true relê o pagamento na hora, não mostra 'Ainda não confirmado' e não gasta tentativa nem impõe espera", async () => {
    const reler = await montar("ped-409-term-1", "pay-409-term-1");
    for (let i = 0; i < 6; i++) {
      criarPagamento.mockRejectedValueOnce(erro409Terminal());
    }
    criarPagamento.mockResolvedValueOnce({ verificacao: "pix" });

    for (let vez = 1; vez <= 6; vez++) {
      await tocar();
      expect(reler).toHaveBeenCalledTimes(vez);
      expect(hospedeiro.textContent).not.toContain(AINDA_NAO_CONFIRMADO);
      expect(hospedeiro.textContent).not.toContain(SEM_CONEXAO);
      expect(hospedeiro.textContent).not.toContain(AVISO_ESGOTADO);
      expect(botao(hospedeiro)?.disabled).toBe(false);
    }

    // Orçamento preservado: a consulta real seguinte ainda funciona normalmente.
    await tocar();
    expect(reler).toHaveBeenCalledTimes(6);
    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(hospedeiro.textContent).not.toContain(AVISO_ESGOTADO);
  });

  it("409 com terminal: true cuja releitura encontra sessão vencida exibe o aviso de sessão sem gastar tentativa", async () => {
    const reler = await montar(
      "ped-409-term-2",
      "pay-409-term-2",
      vi.fn().mockResolvedValue("sessao_vencida"),
    );
    criarPagamento.mockRejectedValueOnce(erro409Terminal());

    await tocar();
    expect(reler).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain("Sua sessão venceu");
    expect(hospedeiro.textContent).not.toContain(AINDA_NAO_CONFIRMADO);
    expect(botao(hospedeiro)?.disabled).toBe(false);
  });

  it("controle: 409 SEM terminal: true e 503 seguem gastando tentativa sem reler o banco", async () => {
    const reler = await montar("ped-409-term-3", "pay-409-term-3");
    criarPagamento.mockRejectedValueOnce(
      Object.assign(new Error("Conflito transitório"), {
        httpStatus: 409,
        terminal: false,
      }),
    );
    criarPagamento.mockRejectedValueOnce(
      Object.assign(new Error("Serviço indisponível"), {
        httpStatus: 503,
        terminal: true,
      }),
    );

    await tocar();
    expect(reler).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(botao(hospedeiro)?.disabled).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });

    await tocar();
    expect(reler).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(botao(hospedeiro)?.disabled).toBe(true);
  });
});
