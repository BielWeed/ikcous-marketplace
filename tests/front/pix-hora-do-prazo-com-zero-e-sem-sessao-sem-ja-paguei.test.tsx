// @vitest-environment jsdom
//
// PIX — duas bordas da tela do QR que os testes vizinhos deixavam passar
// (achadas por mutação em `PagamentoOnline.tsx`):
//
//  1. a hora do prazo sai sempre com DOIS dígitos: "Prazo informado: até 09:05"
//     (e, depois dela, "o prazo informado era até 09:05") — nunca "9:05". Os
//     testes só usavam horas de duas casas. O instante nasce do relógio LOCAL,
//     então vale em qualquer fuso do CI.
//  2. sem sessão (`sessaoAtiva=false`) a tela NÃO oferece "Já paguei —
//     verificar": a consulta passa pela releitura do pedido, que exige a conta.
//     Oferecer o botão ali é prometer uma conferência que nunca acontece.
import { PagamentoOnline } from "@/components/checkout/PagamentoOnline";
import { supabase } from "@/lib/supabase";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
    auth: { getSession: vi.fn() },
  },
}));

const getSession = () => vi.mocked(supabase.auth.getSession);
const COM_SESSAO = {
  data: {
    session: { access_token: "[REDACTED]", user: { id: "cliente-1" } },
  },
  error: null,
} as never;
const SEM_SESSAO = { data: { session: null }, error: null } as never;

const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento }),
}));

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROTULO = "Já paguei — verificar";
const esperar = () => new Promise<void>((r) => setTimeout(r, 0));

function respostaDoPix(expiraEm: string) {
  return {
    paymentId: "pay-1",
    statusPagamento: "aguardando",
    expiraEm,
    qrCode: "000201-codigo-copia-e-cola",
    qrCodeBase64: "abc123",
  };
}

describe("PIX — hora do prazo e botão de verificar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    criarPagamento.mockReset();
    getSession().mockReset();
    getSession().mockResolvedValue(COM_SESSAO);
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
  });

  async function mostrar(
    expiraEm: string,
    extra: { sessaoAtiva?: boolean } = {},
  ) {
    criarPagamento.mockResolvedValue(respostaDoPix(expiraEm));
    await act(async () => {
      raiz.render(
        <PagamentoOnline
          orderId="ped-1"
          valor={100}
          onErro={() => {}}
          onRelerPagamentoPix={vi.fn()}
          {...extra}
        />,
      );
    });
    await act(async () => {
      await esperar();
    });
  }

  it("prazo no futuro, antes das dez da manhã: 'até 09:05' (com o zero)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 30, 8, 55));
    await mostrar(new Date(2026, 10, 30, 9, 5).toISOString());
    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("Prazo informado: até 09:05");
    expect(texto).not.toContain("até 9:05");
  });

  it("prazo já passado, antes das dez da manhã: 'O prazo informado era até 09:05' (com o zero)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 30, 9, 15));
    await mostrar(new Date(2026, 10, 30, 9, 5).toISOString());
    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("O prazo informado era até 09:05");
    expect(texto).not.toContain("até 9:05");
  });

  it("com sessão, o botão 'Já paguei — verificar' aparece (controle)", async () => {
    await mostrar(new Date(2999, 0, 1, 12, 0).toISOString(), {
      sessaoAtiva: true,
    });
    expect(hospedeiro.textContent).toContain(ROTULO);
  });

  it("sem sessão (a conta caiu), o botão 'Já paguei — verificar' NÃO aparece, mas o QR e o código seguem", async () => {
    await mostrar(new Date(2999, 0, 1, 12, 0).toISOString(), {
      sessaoAtiva: false,
    });
    expect(hospedeiro.textContent).not.toContain(ROTULO);
    expect(
      hospedeiro.querySelector("img[alt='QR code do Pix']"),
    ).not.toBeNull();
    expect(hospedeiro.textContent).toContain("Copiar código Pix");
  });
});

describe("PIX — 'Já paguei — verificar' com 404 terminal sem sessão", () => {
  const AINDA_NAO_CONFIRMADO = "Ainda não confirmado.";
  const AVISO_SESSAO = "Sua sessão venceu.";
  const AVISO_ESGOTADO = "As verificações manuais deste Pix acabaram.";

  const erro404Terminal = () =>
    Object.assign(new Error("Pedido não encontrado."), {
      httpStatus: 404,
      terminal: true,
      cartaoEmAnalise: false,
    });

  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    criarPagamento.mockReset();
    getSession().mockReset();
    getSession().mockResolvedValue(COM_SESSAO);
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
  });

  function botaoVerificar(): HTMLButtonElement | undefined {
    return Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) =>
        (b.textContent ?? "").includes(ROTULO) ||
        (b.textContent ?? "").includes("Verificando"),
    );
  }

  async function abrirPix(orderId: string, paymentId: string) {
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
          onErro={() => {}}
          onRelerPagamentoPix={vi.fn()}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function tocarVerificar() {
    await act(async () => {
      botaoVerificar()?.click();
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("404 sem sessão: avisa sessão e não gasta tentativa", async () => {
    getSession().mockResolvedValue(SEM_SESSAO);
    await abrirPix("11111111-1111-4111-8111-111111111111", "pay-404-sem-1");
    for (let i = 0; i < 6; i++) {
      criarPagamento.mockRejectedValueOnce(erro404Terminal());
    }
    criarPagamento.mockResolvedValueOnce({ verificacao: "pix" });

    for (let vez = 1; vez <= 6; vez++) {
      await tocarVerificar();
      expect(hospedeiro.textContent).toContain(AVISO_SESSAO);
      expect(hospedeiro.textContent).not.toContain(AINDA_NAO_CONFIRMADO);
      expect(hospedeiro.textContent).not.toContain(AVISO_ESGOTADO);
      expect(botaoVerificar()?.disabled).toBe(false);
    }

    // Orçamento preservado: a consulta seguinte com sessão de volta funciona.
    await tocarVerificar();
    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(hospedeiro.textContent).not.toContain(AVISO_SESSAO);
    expect(hospedeiro.textContent).not.toContain(AVISO_ESGOTADO);
  });

  it("404 terminal com sessão ativa: segue gastando tentativa", async () => {
    getSession().mockResolvedValue(COM_SESSAO);
    await abrirPix("22222222-2222-4222-8222-222222222222", "pay-404-com-1");
    criarPagamento.mockRejectedValueOnce(erro404Terminal());

    await tocarVerificar();

    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(hospedeiro.textContent).not.toContain(AVISO_SESSAO);
    expect(botaoVerificar()?.disabled).toBe(true);
  });

  it("404 terminal sem resposta ao ler sessão: segue gastando", async () => {
    getSession().mockRejectedValue(new Error("storage indisponível"));
    await abrirPix("33333333-3333-4333-8333-333333333333", "pay-404-err-1");
    criarPagamento.mockRejectedValueOnce(erro404Terminal());

    await tocarVerificar();

    expect(hospedeiro.textContent).toContain(AINDA_NAO_CONFIRMADO);
    expect(hospedeiro.textContent).not.toContain(AVISO_SESSAO);
    expect(botaoVerificar()?.disabled).toBe(true);
  });

  it("401 do gateway: avisa sessão sem ler sessão e não gasta", async () => {
    await abrirPix("44444444-4444-4444-8444-444444444444", "pay-401-sem-1");
    criarPagamento.mockRejectedValueOnce(
      Object.assign(new Error("Não autorizado."), {
        httpStatus: 401,
        terminal: false,
      }),
    );

    await tocarVerificar();

    expect(getSession()).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain(AVISO_SESSAO);
    expect(hospedeiro.textContent).not.toContain(AINDA_NAO_CONFIRMADO);
    expect(botaoVerificar()?.disabled).toBe(false);
  });
});
