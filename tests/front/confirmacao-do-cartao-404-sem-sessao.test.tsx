// @vitest-environment jsdom
//
// Lote 364 — consulta automática do cartão (`PagamentoComCartao`) recebendo
// 404 terminal na janela em que a renovação do login falha:
// - sem sessão confirmada (`sem_sessao`): NÃO encerra a tela com "Pedido não
//   encontrado." — segue a cadência (e oferece "Verificar de novo" ao parar),
//   podendo confirmar o pagamento assim que a sessão voltar;
// - com sessão ativa (`com_sessao`) ou erro ao ler a sessão (`nao_sei`):
//   segue encerrando com "Pedido não encontrado.";
// - 409 terminal mesmo sem sessão: não lê a sessão e encerra com a frase.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type DadosAdicionaisDoBrick,
  type DadosDoCartaoDoBrick,
  PagamentoComCartao,
} from "@/components/checkout/PagamentoComCartao";
import {
  ESPERAS_DA_CONFIRMACAO_MS,
} from "@/components/checkout/confirmacao-do-cartao";
import { supabase } from "@/lib/supabase";

const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
    auth: { getSession: vi.fn() },
  },
}));
vi.mock("@/config/configuracaoDaLoja", () => ({
  chavePublicaMercadoPago: () => "TEST-pub-key",
}));
vi.mock("@/components/checkout/sdk-mercado-pago", () => ({
  carregarSdkMercadoPago: async () => {},
}));
vi.mock("@/components/checkout/device-id-mercado-pago", () => ({
  carregarDeviceIdMercadoPago: () => {},
  deviceIdValido: () => false,
  lerDeviceIdDoMercadoPago: () => undefined,
}));

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const getSession = () => vi.mocked(supabase.auth.getSession);
const COM_SESSAO = {
  data: {
    session: { access_token: "[REDACTED]", user: { id: "cliente-1" } },
  },
  error: null,
} as never;
const SEM_SESSAO = { data: { session: null }, error: null } as never;

const PEDIDO = "55555555-5555-4555-8555-555555555555";
const DADOS_DO_BRICK: DadosDoCartaoDoBrick = {
  token: "[REDACTED]",
  payment_method_id: "master",
  installments: 1,
  payer: {
    email: "cliente@exemplo.com",
    identification: { type: "CPF", number: "123.456.789-09" },
  },
};
const ADICIONAIS: DadosAdicionaisDoBrick = { paymentTypeId: "credit_card" };

function erroDaEdge(
  mensagem: string,
  extra: { terminal: boolean; httpStatus: number },
) {
  return Object.assign(new Error(mensagem), {
    cartaoEmAnalise: false,
    ...extra,
  });
}

describe("PagamentoComCartao — consulta automática com 404 sem sessão", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let enviarPeloBrick:
    | ((
        dados: DadosDoCartaoDoBrick,
        adicionais?: DadosAdicionaisDoBrick,
      ) => Promise<void>)
    | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    criarPagamento.mockReset();
    getSession().mockReset();
    getSession().mockResolvedValue(COM_SESSAO);
    enviarPeloBrick = undefined;

    // @ts-expect-error dublê do SDK do Mercado Pago
    globalThis.MercadoPago = class {
      bricks() {
        return {
          create: async (
            _tipo: string,
            _id: string,
            opcoes: {
              callbacks: {
                onReady: () => void;
                onSubmit: typeof enviarPeloBrick;
              };
            },
          ) => {
            enviarPeloBrick = opcoes.callbacks.onSubmit;
            opcoes.callbacks.onReady();
            return { unmount: () => {} };
          },
        };
      }
    };

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    // @ts-expect-error limpando dublê global
    globalThis.MercadoPago = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function entrarEmAnalise() {
    criarPagamento.mockResolvedValueOnce({
      paymentId: "ORD-ANALISE-1",
      statusPagamento: "aguardando",
      expiraEm: "2999-01-01T00:00:00.000Z",
    });
    await act(async () => {
      raiz.render(
        <PagamentoComCartao
          orderId={PEDIDO}
          valor={100}
          config={{ credito: true, debito: false, parcelasMax: 3 }}
          onErro={vi.fn()}
          onPagarComPix={vi.fn()}
          onVerMeusPedidos={vi.fn()}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await enviarPeloBrick?.(DADOS_DO_BRICK, ADICIONAIS);
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  const texto = () => hospedeiro.textContent ?? "";
  const botao = (rotulo: string) =>
    Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === rotulo,
    ) as HTMLButtonElement | undefined;

  it("404 sem sessão: não encerra e confirma ao voltar", async () => {
    getSession().mockResolvedValue(SEM_SESSAO);
    await entrarEmAnalise();
    criarPagamento
      .mockRejectedValueOnce(
        erroDaEdge("Pedido não encontrado.", {
          terminal: true,
          httpStatus: 404,
        }),
      )
      .mockResolvedValueOnce({
        verificacao: "pago",
        paymentId: "ORD-ANALISE-1",
      });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERAS_DA_CONFIRMACAO_MS[0]);
    });

    expect(texto()).not.toContain("Pedido não encontrado.");
    expect(texto()).toContain("Seu banco está analisando");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERAS_DA_CONFIRMACAO_MS[1]);
    });

    expect(texto()).toContain("Pagamento aprovado!");
  });

  it("404 sem sessão até o fim da cadência: oferece verificar", async () => {
    getSession().mockResolvedValue(SEM_SESSAO);
    await entrarEmAnalise();
    criarPagamento.mockRejectedValue(
      erroDaEdge("Pedido não encontrado.", {
        terminal: true,
        httpStatus: 404,
      }),
    );

    for (const espera of ESPERAS_DA_CONFIRMACAO_MS) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(espera);
      });
    }

    expect(texto()).not.toContain("Pedido não encontrado.");
    expect(botao("Verificar de novo")).toBeDefined();
  });

  it("404 com sessão ativa: segue encerrando a tela", async () => {
    getSession().mockResolvedValue(COM_SESSAO);
    await entrarEmAnalise();
    criarPagamento.mockRejectedValueOnce(
      erroDaEdge("Pedido não encontrado.", {
        terminal: true,
        httpStatus: 404,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERAS_DA_CONFIRMACAO_MS[0]);
    });

    expect(texto()).toContain("Pedido não encontrado.");
    expect(botao("Verificar de novo")).toBeUndefined();
  });

  it("404 com erro ao ler sessão: segue encerrando a tela", async () => {
    getSession().mockRejectedValue(new Error("storage indisponível"));
    await entrarEmAnalise();
    criarPagamento.mockRejectedValueOnce(
      erroDaEdge("Pedido não encontrado.", {
        terminal: true,
        httpStatus: 404,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERAS_DA_CONFIRMACAO_MS[0]);
    });

    expect(texto()).toContain("Pedido não encontrado.");
    expect(botao("Verificar de novo")).toBeUndefined();
  });

  it("409 terminal mesmo sem sessão: não lê sessão e encerra", async () => {
    getSession().mockResolvedValue(SEM_SESSAO);
    await entrarEmAnalise();
    criarPagamento.mockRejectedValueOnce(
      erroDaEdge("O prazo para pagar este pedido acabou.", {
        terminal: true,
        httpStatus: 409,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERAS_DA_CONFIRMACAO_MS[0]);
    });

    expect(getSession()).not.toHaveBeenCalled();
    expect(texto()).toContain("O prazo para pagar este pedido acabou.");
    expect(botao("Verificar de novo")).toBeUndefined();
  });
});
