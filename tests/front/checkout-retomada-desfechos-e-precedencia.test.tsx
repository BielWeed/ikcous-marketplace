// @vitest-environment jsdom
//
// Regressões de tela no pagamento online do CheckoutView:
//   2a. Em QUALQUER retomada do próprio dono (não só na recarga), pedido já
//       `pago`, `pago_apos_expirar` ou `cancelled + pago` mostra a tela
//       específica — e nunca vaza dados de pedido de outra conta.
//   2b. Na recarga sobre pedido `expirado` (ou `cancelled + aguardando`) de
//       pagamento online do próprio dono, o acompanhamento (polling + tempo
//       real) segue ligado para capturar `pago_apos_expirar`, sem montar
//       `PagamentoOnline` nem cobrar de novo.
//   3.  Estados finais detectados pelo acompanhamento (`confirmado`,
//       `fora-do-prazo`, `pedido-cancelado`, `nao-concluido`) têm precedência
//       sobre a tela "Como você quer pagar este pedido?"
//       (`retomadaEscolhendoForma`).
import type { ConfigDoCartao } from "@/lib/config-do-cartao";
import {
  guardarReciboDoCheckout,
  lerReciboDoCheckout,
} from "@/lib/recibo-do-checkout";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  lerPedido,
  lerPoll,
  criarPagamento,
  createOrder,
  updateOrderStatus,
  semAcao,
  tempoReal,
  usuarioAtual,
  configDoCartaoAtiva,
} = vi.hoisted(() => ({
  lerPedido: vi.fn(),
  lerPoll: vi.fn(),
  criarPagamento: vi.fn(),
  createOrder: vi.fn(),
  updateOrderStatus: vi.fn(),
  semAcao: vi.fn(),
  tempoReal: { avisar: null as null | ((evento: unknown) => void) },
  usuarioAtual: { valor: { id: "user-1" } as { id: string } | null },
  configDoCartaoAtiva: {
    credito: true,
    debito: true,
    parcelasMax: 6,
  } as ConfigDoCartao,
}));

const onNavigate = vi.fn();
const configDaLoja = {
  shippingCoverage: "local",
  originCep: "38500-000",
  enableCoupons: false,
  whatsappNumber: "34999998888",
};
const nenhumEndereco: unknown[] = [];
const carrinhoVazio: unknown[] = [];

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: configDaLoja, isLoaded: true }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: nenhumEndereco,
    fetchAddresses: semAcao,
    addAddress: semAcao,
    updateAddress: semAcao,
    loading: false,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuarioAtual.valor, profile: null, loading: false }),
}));

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: carrinhoVazio,
      cartTotal: 0,
      shippingFee: 0,
      clearCart: semAcao,
      addToCart: semAcao,
      selectedShippingOption: null,
      shippingCep: null,
    })),
  };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: semAcao }),
}));

vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: (
      _ligado: boolean,
      _admin: boolean,
      opcoes?: { onRealtimeEvent?: (evento: unknown) => void },
    ) => {
      if (opcoes?.onRealtimeEvent) tempoReal.avisar = opcoes.onRealtimeEvent;
      return {
        createOrder,
        updateOrderStatus,
        criarPagamento,
      };
    },
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => lerPedido(),
          single: () => lerPoll(),
          in: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

let montagensDoPagamento = 0;
let propsDoPagamento: Record<string, unknown> | null = null;
vi.mock("@/components/checkout/PagamentoOnline", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@/components/checkout/PagamentoOnline")
    >();
  return {
    ...real,
    PagamentoOnline: (props: Record<string, unknown>) => {
      montagensDoPagamento += 1;
      propsDoPagamento = props;
      return null;
    },
  };
});

vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return { useConfigDoCartao: () => estadoPronto(configDoCartaoAtiva) };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const PRAZO_FUTURO = "2999-01-01T00:00:00.000Z";

describe("CheckoutView — desfechos da retomada, recarga de pedido encerrado e precedência sobre escolha da forma", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    lerPedido.mockReset();
    lerPoll.mockReset().mockResolvedValue({
      data: {
        payment_status: "aguardando",
        status: "pending",
        expires_at: null,
      },
      error: null,
    });
    criarPagamento.mockReset();
    onNavigate.mockReset();
    tempoReal.avisar = null;
    usuarioAtual.valor = { id: "user-1" };
    montagensDoPagamento = 0;
    propsDoPagamento = null;
    sessionStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montarRetomada(
    linha: Record<string, unknown>,
    retomadaDaRecarga = false,
  ) {
    lerPedido.mockResolvedValue({ data: linha, error: null });
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={() => {}}
          retomarPedidoId={PEDIDO}
          retomadaDaRecarga={retomadaDaRecarga}
        />,
      );
    });
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    }
  }

  describe("retomada de pedido já pago / fora do prazo / cancelado-mas-pago do próprio dono", () => {
    it("retomada normal (sem recarga) de pedido já pago do próprio dono mostra 'Pagamento Confirmado!' sem montar pagamento", async () => {
      await montarRetomada(
        {
          user_id: "user-1",
          total: 149.9,
          metodo_online: "pix",
          payment_status: "pago",
          status: "processing",
          expires_at: PRAZO_FUTURO,
        },
        false,
      );

      expect(hospedeiro.textContent).toContain("Pagamento Confirmado!");
      expect(hospedeiro.textContent).toContain("149,90");
      expect(hospedeiro.textContent).not.toContain(
        "Este pedido não está aguardando pagamento",
      );
      expect(montagensDoPagamento).toBe(0);
    });

    it("retomada normal (sem recarga) de pedido pago fora do prazo do próprio dono mostra a tela de fora do prazo", async () => {
      await montarRetomada(
        {
          user_id: "user-1",
          total: 149.9,
          metodo_online: "pix",
          payment_status: "pago_apos_expirar",
          status: "cancelled",
        },
        false,
      );

      expect(hospedeiro.textContent).toContain("Pagamento Recebido");
      expect(hospedeiro.textContent).toContain(
        "tinha sido cancelado ou expirado",
      );
      expect(hospedeiro.textContent).toContain("149,90");
      expect(hospedeiro.textContent).not.toContain("Pagamento Confirmado!");
      expect(montagensDoPagamento).toBe(0);
    });

    it.each([false, true])(
      "pedido cancelado mas pago do próprio dono (retomadaDaRecarga=%s) mostra 'Pedido cancelado' sem prometer separação e limpa recibo",
      async (retomadaDaRecarga) => {
        guardarReciboDoCheckout("user-1", PEDIDO);
        await montarRetomada(
          {
            user_id: "user-1",
            total: 149.9,
            metodo_online: "pix",
            payment_status: "pago",
            status: "cancelled",
          },
          retomadaDaRecarga,
        );

        expect(hospedeiro.textContent).toContain("Pedido cancelado");
        expect(hospedeiro.textContent).toContain(
          "Este pedido foi cancelado, mas o seu pagamento foi recebido.",
        );
        expect(hospedeiro.textContent).not.toContain("Pagamento Confirmado!");
        expect(hospedeiro.textContent).not.toContain("separação");
        expect(montagensDoPagamento).toBe(0);
        expect(lerReciboDoCheckout("user-1")).toBeNull();
      },
    );

    it.each([
      { payment_status: "pago", status: "processing" },
      { payment_status: "pago_apos_expirar", status: "cancelled" },
      { payment_status: "pago", status: "cancelled" },
    ])(
      "segurança: retomada normal de pedido de OUTRA conta ($payment_status / $status) nunca mostra valor nem tela de confirmação",
      async (parcial) => {
        await montarRetomada(
          {
            user_id: "outra-conta",
            total: 149.9,
            metodo_online: "pix",
            ...parcial,
          },
          false,
        );

        expect(hospedeiro.textContent).toContain(
          "Este pedido não está aguardando pagamento",
        );
        expect(hospedeiro.textContent).not.toContain("Pagamento Confirmado!");
        expect(hospedeiro.textContent).not.toContain(
          "tinha sido cancelado ou expirado",
        );
        expect(hospedeiro.textContent).not.toContain("Recebemos seu pagamento");
        expect(hospedeiro.textContent).not.toContain("149,90");
        expect(montagensDoPagamento).toBe(0);
      },
    );
  });

  describe("recarga sobre pedido expirado ou cancelado aguardando de pagamento online", () => {
    it("recarga sobre pedido expirado (Pix): não monta pagamento, mantém polling ligado e troca para 'fora do prazo' ao chegar pago_apos_expirar", async () => {
      await montarRetomada(
        {
          user_id: "user-1",
          total: 149.9,
          metodo_online: "pix",
          payment_status: "expirado",
          status: "cancelled",
        },
        true,
      );

      expect(montagensDoPagamento).toBe(0);
      expect(criarPagamento).not.toHaveBeenCalled();
      expect(hospedeiro.textContent).not.toContain("Finalize o pagamento");
      expect(hospedeiro.textContent).not.toContain("Seu pedido está reservado");
      expect(hospedeiro.textContent).toContain("Este código não vale mais.");

      lerPoll.mockResolvedValue({
        data: {
          payment_status: "pago_apos_expirar",
          status: "cancelled",
          metodo_online: "pix",
          parcelas: null,
          gateway_payment_id: "pay-1",
          expires_at: null,
        },
        error: null,
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(lerPoll).toHaveBeenCalled();
      expect(hospedeiro.textContent).toContain("Pagamento Recebido");
      expect(hospedeiro.textContent).toContain(
        "tinha sido cancelado ou expirado",
      );
      expect(hospedeiro.textContent).toContain("149,90");
    });

    it("recarga sobre pedido cancelado aguardando (cartão): não monta pagamento, mantém acompanhamento ligado e reage a pago_apos_expirar", async () => {
      await montarRetomada(
        {
          user_id: "user-1",
          total: 220,
          metodo_online: "credito",
          payment_status: "aguardando",
          status: "cancelled",
        },
        true,
      );

      expect(montagensDoPagamento).toBe(0);
      expect(criarPagamento).not.toHaveBeenCalled();
      expect(hospedeiro.textContent).not.toContain("Finalize o pagamento");
      expect(hospedeiro.textContent).toContain(
        "Este pedido não está aguardando pagamento",
      );

      await act(async () => {
        tempoReal.avisar?.({
          eventType: "UPDATE",
          new: {
            id: PEDIDO,
            payment_status: "pago_apos_expirar",
            status: "cancelled",
            metodo_online: "credito",
            parcelas: 1,
          },
        });
      });

      expect(hospedeiro.textContent).toContain("Pagamento Recebido");
      expect(hospedeiro.textContent).toContain(
        "tinha sido cancelado ou expirado",
      );
      expect(hospedeiro.textContent).toContain("220,00");
    });

    it("segurança: recarga sobre pedido expirado de OUTRA conta descarta calado e não liga polling", async () => {
      await montarRetomada(
        {
          user_id: "outra-conta",
          total: 149.9,
          metodo_online: "pix",
          payment_status: "expirado",
          status: "cancelled",
        },
        true,
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(lerPoll).not.toHaveBeenCalled();
      expect(hospedeiro.textContent).not.toContain("Este código não vale mais");
      expect(hospedeiro.textContent).not.toContain("149,90");
    });
  });

  describe("precedência dos estados finais sobre 'Como você quer pagar este pedido?' (retomadaEscolhendoForma)", () => {
    const casosFinais = [
      {
        nome: "pago",
        evento: { id: PEDIDO, payment_status: "pago", status: "processing" },
        esperado: "Pagamento Confirmado!",
      },
      {
        nome: "fora do prazo",
        evento: {
          id: PEDIDO,
          payment_status: "pago_apos_expirar",
          status: "cancelled",
        },
        esperado: "tinha sido cancelado ou expirado",
      },
      {
        nome: "cancelado após pagamento",
        evento: { id: PEDIDO, payment_status: "pago", status: "cancelled" },
        esperado:
          "Este pedido foi cancelado, mas o seu pagamento foi recebido.",
      },
      {
        nome: "não concluído (recusado)",
        evento: {
          id: PEDIDO,
          payment_status: "recusado",
          status: "cancelled",
        },
        esperado: "Este pagamento não foi concluído.",
      },
    ] as const;

    it.each(casosFinais)(
      "sessão em dúvida -> escolha da forma (aguardandoPagamento + orderId ativos): $nome substitui 'Como você quer pagar este pedido?'",
      async ({ evento, esperado }) => {
        criarPagamento.mockResolvedValue({
          verificacao: "livre",
          paymentId: null,
          expiraEm: PRAZO_FUTURO,
        });

        await montarRetomada(
          {
            user_id: "user-1",
            total: 149.9,
            metodo_online: "credito",
            gateway_payment_id: null,
            payment_status: "aguardando",
            status: "pending",
            expires_at: PRAZO_FUTURO,
          },
          false,
        );
        expect(propsDoPagamento?.orderId).toBe(PEDIDO);

        // Abre a verificação na sessão (C5, erro ambíguo sem ponto de partida)
        // para que `VerificacaoDoPagamento` consulte `verificar` na montagem e
        // libere a escolha da forma com `aguardandoPagamento` + `orderId` ativos.
        const onErro = propsDoPagamento?.onErro as
          | ((
              msg: string,
              categoria: "recuperavel" | "terminal",
              sinal?: "cartaoEmAnalise",
            ) => void)
          | undefined;
        await act(async () => {
          onErro?.(
            "Não foi possível confirmar o pagamento.",
            "recuperavel",
            "cartaoEmAnalise",
          );
          await vi.advanceTimersByTimeAsync(0);
        });
        for (let i = 0; i < 6; i++) {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
          });
        }

        expect(hospedeiro.textContent).toContain(
          "Como você quer pagar este pedido?",
        );

        // Acompanhamento (tempo real) detecta o desfecho final: a escolha sai da frente.
        await act(async () => {
          tempoReal.avisar?.({ eventType: "UPDATE", new: evento });
        });

        expect(hospedeiro.textContent).not.toContain(
          "Como você quer pagar este pedido?",
        );
        expect(hospedeiro.textContent).toContain(esperado);
      },
    );

    it.each(casosFinais)(
      "retomada com forma desconhecida (retomadaEscolhendoForma sem orderId): polling detecta $nome e substitui 'Como você quer pagar este pedido?'",
      async ({ evento, esperado }) => {
        await montarRetomada(
          {
            user_id: "user-1",
            total: 149.9,
            metodo_online: null,
            gateway_payment_id: null,
            payment_status: "aguardando",
            status: "pending",
            expires_at: PRAZO_FUTURO,
          },
          false,
        );

        expect(hospedeiro.textContent).toContain(
          "Como você quer pagar este pedido?",
        );

        lerPoll.mockResolvedValue({
          data: {
            payment_status: evento.payment_status,
            status: evento.status,
            metodo_online: "pix",
            parcelas: null,
            gateway_payment_id: "pay-1",
            expires_at: null,
          },
          error: null,
        });

        await act(async () => {
          await vi.advanceTimersByTimeAsync(10_000);
        });

        expect(hospedeiro.textContent).not.toContain(
          "Como você quer pagar este pedido?",
        );
        expect(hospedeiro.textContent).toContain(esperado);
      },
    );
  });
});
