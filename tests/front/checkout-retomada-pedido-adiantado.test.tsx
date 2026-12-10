// @vitest-environment jsdom
//
// Retomada no CheckoutView quando a lojista adiantou o pedido (`processing`,
// `shipping` ou `delivered`) antes da cliente pagar. Antes do conserto, o
// CheckoutView barrava `status !== "pending"` com "Este pedido não está
// aguardando pagamento"; agora delega à regra única `podeRetomarPagamento` e
// também encaminha o cartão com id real na vaga (L2) para `verificar`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createOrder = vi.fn();
const updateOrderStatus = vi.fn();
const onNavigate = vi.fn();
const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "local",
      originCep: "38500-000",
      enableCoupons: false,
      whatsappNumber: "34999998888",
    },
    isLoaded: true,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: vi.fn(),
    addAddress: vi.fn(),
    updateAddress: vi.fn(),
    loading: false,
  }),
}));
const USUARIO = { id: "user-1" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: USUARIO, profile: null, loading: false }),
}));
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: [],
      cartTotal: 0,
      shippingFee: 0,
      clearCart: () => {},
      addToCart: () => {},
      selectedShippingOption: null,
      shippingCep: null,
    })),
  };
});
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder, updateOrderStatus, criarPagamento }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

let linhaDoPedido: Record<string, unknown> | null = null;
vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: vi.fn(() => new Promise(() => {})) },
    from: (_tabela: string) => ({
      select: (_colunas: string) => ({
        eq: (_coluna: string, _valor: string) => ({
          maybeSingle: () => Promise.resolve({ data: linhaDoPedido }),
          single: () =>
            Promise.resolve({
              data: { payment_status: "aguardando", expires_at: null },
              error: null,
            }),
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
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { ESTADO_PRONTO_SEM_CARTAO } = await import(
    "./duble-use-config-do-cartao"
  );
  return { useConfigDoCartao: () => ESTADO_PRONTO_SEM_CARTAO };
});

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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const PRAZO_FUTURO = "2999-01-01T00:00:00.000Z";
const PRAZO_VENCIDO = "2001-01-01T00:00:00.000Z";

describe("CheckoutView — retomada de pedido adiantado pela loja", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    criarPagamento.mockReset();
    onNavigate.mockReset();
    montagensDoPagamento = 0;
    propsDoPagamento = null;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function retomar(linha: Record<string, unknown>) {
    linhaDoPedido = linha;
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={() => {}}
          retomarPedidoId={PEDIDO}
        />,
      );
    });
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  it.each(["processing", "shipping", "delivered"] as const)(
    "%s + aguardando + Pix dentro do prazo: abre o pagamento com o valor do pedido",
    async (status) => {
      await retomar({
        total: 149.9,
        metodo_online: "pix",
        gateway_payment_id: "123456789",
        payment_status: "aguardando",
        status,
        expires_at: PRAZO_FUTURO,
      });

      expect(hospedeiro.textContent).toContain("Finalize o pagamento");
      expect(hospedeiro.textContent).not.toContain(
        "Este pedido não está aguardando pagamento",
      );
      expect(montagensDoPagamento).toBeGreaterThan(0);
      expect(propsDoPagamento?.orderId).toBe(PEDIDO);
      expect(propsDoPagamento?.valor).toBe(149.9);
      expect(propsDoPagamento?.metodo).toBe("pix");
    },
  );

  it.each([
    [
      "processing com prazo vencido",
      {
        status: "processing",
        payment_status: "aguardando",
        expires_at: PRAZO_VENCIDO,
      },
    ],
    [
      "shipping com prazo vencido",
      {
        status: "shipping",
        payment_status: "aguardando",
        expires_at: PRAZO_VENCIDO,
      },
    ],
    [
      "delivered com prazo vencido",
      {
        status: "delivered",
        payment_status: "aguardando",
        expires_at: PRAZO_VENCIDO,
      },
    ],
    [
      "processing sem prazo (expires_at nulo)",
      {
        status: "processing",
        payment_status: "aguardando",
        expires_at: null,
      },
    ],
    [
      "cancelado dentro do prazo",
      {
        status: "cancelled",
        payment_status: "aguardando",
        expires_at: PRAZO_FUTURO,
      },
    ],
    [
      "pago",
      {
        status: "processing",
        payment_status: "pago",
        expires_at: PRAZO_FUTURO,
      },
    ],
    [
      "estornado",
      {
        status: "shipping",
        payment_status: "estornado",
        expires_at: PRAZO_FUTURO,
      },
    ],
  ])(
    "%s: recusa com 'Este pedido não está aguardando pagamento' sem montar pagamento",
    async (_rotulo, parcial) => {
      await retomar({
        total: 149.9,
        metodo_online: "pix",
        gateway_payment_id: "123456789",
        ...parcial,
      });

      expect(hospedeiro.textContent).toContain(
        "Este pedido não está aguardando pagamento",
      );
      expect(montagensDoPagamento).toBe(0);
      expect(propsDoPagamento).toBeNull();
    },
  );

  it("processing + cartão com id real na vaga (L2): consulta 'verificar' sem abrir formulário de cartão", async () => {
    criarPagamento.mockResolvedValue({
      verificacao: "desafio3ds",
      paymentId: "ORD-3DS-VIVA",
      desafio3ds: { url: "https://www.mercadopago.com.br/3ds/x" },
      expiraEm: PRAZO_FUTURO,
    });
    await retomar({
      total: 149.9,
      metodo_online: "credito",
      gateway_payment_id: "ORD-3DS-VIVA",
      payment_status: "aguardando",
      status: "processing",
      expires_at: PRAZO_FUTURO,
    });

    expect(criarPagamento).toHaveBeenCalledTimes(1);
    expect(criarPagamento.mock.calls[0][0]).toEqual({
      orderId: PEDIDO,
      metodo: "verificar",
    });
    expect(montagensDoPagamento).toBe(0);
    expect(hospedeiro.textContent).toContain("Situação do pagamento");
  });
});
