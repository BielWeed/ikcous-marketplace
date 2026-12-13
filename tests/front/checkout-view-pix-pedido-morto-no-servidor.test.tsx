// @vitest-environment jsdom
//
// F1 (fase 3 dos pagamentos, 04/10/2026) — o CheckoutView entrega ao
// PagamentoOnline o fato "o SERVIDOR gravou este pedido como morto"
// (`payment_status = 'expirado'`, ou `aguardando` + `status = 'cancelled'`),
// lido pela verificação periódica que já existia. Quem troca o QR pelo aviso
// é o PagamentoOnline (pix-codigo-morto-no-servidor-nao-aparece-como-valido).
// O polling NÃO para: o pagamento que chega depois ainda vira "pago fora do
// prazo". O relógio do aparelho não participa (`expires_at` nem é lido para
// isso).
//
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

// Referência ESTÁVEL entre renders (um objeto novo por render reativaria, em
// laço, os efeitos que dependem de `user`).
const { usuario } = vi.hoisted(() => ({ usuario: { id: "user-1" } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuario, profile: null, loading: false }),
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

const { tempoReal } = vi.hoisted(() => ({
  tempoReal: { avisar: null as null | ((evento: unknown) => void) },
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: (
    _ligado: boolean,
    _admin: boolean,
    opcoes?: { onRealtimeEvent?: (evento: unknown) => void },
  ) => {
    if (opcoes?.onRealtimeEvent) tempoReal.avisar = opcoes.onRealtimeEvent;
    return { createOrder: vi.fn(), updateOrderStatus: vi.fn() };
  },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

// A leitura do pedido é controlada pelo teste: cada chamada de
// `.maybeSingle()` devolve o que `leituras` mandar (uma fila).
const { lerPedido, lerPoll } = vi.hoisted(() => ({
  lerPedido: vi.fn(),
  lerPoll: vi.fn(),
}));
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

let propsCapturadasDoPagamento: Record<string, unknown> | null = null;
vi.mock("@/components/checkout/PagamentoOnline", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@/components/checkout/PagamentoOnline")
    >();
  return {
    ...real,
    PagamentoOnline: (props: Record<string, unknown>) => {
      propsCapturadasDoPagamento = props;
      return null;
    },
  };
});

vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { ESTADO_PRONTO_SEM_CARTAO } = await import(
    "./duble-use-config-do-cartao"
  );
  return { useConfigDoCartao: () => ESTADO_PRONTO_SEM_CARTAO };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PEDIDO = "ped-999";
const irPara = vi.fn();
const PEDIDO_LIDO = {
  data: { total: 149.9, metodo_online: "pix" },
  error: null,
};

describe("CheckoutView — pedido morto no servidor chega ao PagamentoOnline", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    lerPedido.mockReset().mockResolvedValue(PEDIDO_LIDO);
    lerPoll.mockReset();
    propsCapturadasDoPagamento = null;
    irPara.mockReset();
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

  async function montarNaTelaDoPix() {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={irPara}
          onSetBackOverride={() => {}}
          retomarPedidoId={PEDIDO}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(propsCapturadasDoPagamento?.orderId).toBe(PEDIDO);
  }

  async function lerOServidor(resposta: Record<string, unknown>) {
    lerPoll.mockResolvedValue({
      data: { gateway_payment_id: "pay-1", expires_at: null, ...resposta },
      error: null,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
  }

  it.each(["recusado", "estornado"])(
    "%s na consulta encerra o PIX, sem prometer confirmação",
    async (payment_status) => {
      await montarNaTelaDoPix();
      await lerOServidor({ payment_status, status: "cancelled" });
      expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
        "Este pagamento não foi concluído.",
      );
      expect(hospedeiro.textContent).not.toContain("Aguarde a confirmação");
      expect(hospedeiro.textContent).not.toContain(
        "se o pagamento foi confirmado",
      );
      expect(hospedeiro.querySelector("img, textarea, a")).toBeNull();
      expect(hospedeiro.textContent).not.toContain("Copiar código Pix");
      expect(hospedeiro.textContent).not.toContain("Seu pedido está reservado");
      // Na retomada não há itens locais para devolver: não promete carrinho vazio.
      expect(hospedeiro.textContent).not.toContain("Voltar ao carrinho");
      const chamadas = lerPoll.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(lerPoll).toHaveBeenCalledTimes(chamadas);
      const botao = [...hospedeiro.querySelectorAll("button")].find(
        (b) => b.textContent === "Ver meus pedidos",
      );
      expect(botao).toBeDefined();
      act(() => botao!.click());
      expect(irPara).toHaveBeenCalledWith("orders");
    },
  );

  it.each(["recusado", "estornado"])(
    "%s no tempo real encerra o PIX sem esperar outra consulta",
    async (payment_status) => {
      await montarNaTelaDoPix();
      await act(async () => {
        tempoReal.avisar?.({
          eventType: "UPDATE",
          new: { id: PEDIDO, payment_status },
        });
      });
      expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
        "Este pagamento não foi concluído.",
      );
      expect(hospedeiro.textContent).not.toContain("Aguarde a confirmação");
      expect(hospedeiro.textContent).not.toContain(
        "se o pagamento foi confirmado",
      );
      expect(hospedeiro.querySelector("img, textarea, a")).toBeNull();
      expect(hospedeiro.textContent).not.toContain("Copiar código Pix");
    },
  );

  // LOTE 210: os dois testes acima cobrem recusado/estornado (tela de "não
  // concluído"). Pedido VENCIDO ou CANCELADO fica na tela do PIX com o aviso
  // de código morto — e o topo não pode seguir dizendo que o pedido está
  // reservado nem pedindo para finalizar o pagamento.
  it.each([
    ["expirado", "pending"],
    ["expirado", "cancelled"],
    ["aguardando", "cancelled"],
  ])(
    "%s + status %s: o topo some com 'Finalize o pagamento' e 'Seu pedido está reservado'",
    async (payment_status, status) => {
      await montarNaTelaDoPix();
      // CONTROLE na mesma tela: com o pedido vivo, os dois textos estão lá.
      expect(hospedeiro.textContent).toContain("Finalize o pagamento");
      expect(hospedeiro.textContent).toContain("Seu pedido está reservado");

      await lerOServidor({ payment_status, status });

      expect(propsCapturadasDoPagamento?.pedidoMortoNoServidor).toBe(true);
      expect(hospedeiro.textContent).not.toContain("Finalize o pagamento");
      expect(hospedeiro.textContent).not.toContain("Seu pedido está reservado");
      // Na retomada não há itens locais para devolver: nenhuma saída muda.
      expect(propsCapturadasDoPagamento?.onVoltarAoCarrinho).toBeUndefined();
    },
  );

  it("antes de qualquer leitura do servidor: pedidoMortoNoServidor é falso", async () => {
    await montarNaTelaDoPix();
    expect(propsCapturadasDoPagamento?.pedidoMortoNoServidor).toBe(false);
  });

  it("payment_status 'expirado': liga pedidoMortoNoServidor, e a verificação continua (pago fora do prazo depois ainda troca a tela)", async () => {
    await montarNaTelaDoPix();

    await lerOServidor({ payment_status: "expirado", status: "cancelled" });
    expect(propsCapturadasDoPagamento?.pedidoMortoNoServidor).toBe(true);
    expect(hospedeiro.textContent).not.toContain(
      "tinha sido cancelado ou expirado",
    );

    lerPoll.mockClear();
    await lerOServidor({
      payment_status: "pago_apos_expirar",
      status: "cancelled",
    });
    expect(lerPoll).toHaveBeenCalled(); // não parou de consultar
    expect(hospedeiro.textContent).toContain(
      "tinha sido cancelado ou expirado",
    );
  });

  it("'aguardando' + status 'cancelled' (cancelado pelo cliente/loja): liga pedidoMortoNoServidor", async () => {
    await montarNaTelaDoPix();
    await lerOServidor({ payment_status: "aguardando", status: "cancelled" });
    expect(propsCapturadasDoPagamento?.pedidoMortoNoServidor).toBe(true);
  });

  it("'aguardando' + 'cancelled': a saída do aviso ('Ver meus pedidos') leva à lista de pedidos", async () => {
    await montarNaTelaDoPix();
    await lerOServidor({ payment_status: "aguardando", status: "cancelled" });

    const verMeusPedidos = propsCapturadasDoPagamento?.onVerMeusPedidos as
      | (() => void)
      | undefined;
    expect(verMeusPedidos).toBeTypeOf("function");
    verMeusPedidos?.();
    expect(irPara).toHaveBeenCalledWith("orders");
  });

  it("CONTROLE: 'aguardando' + 'pending' (pedido vivo) mantém falso", async () => {
    await montarNaTelaDoPix();
    await lerOServidor({ payment_status: "aguardando", status: "pending" });
    expect(propsCapturadasDoPagamento?.pedidoMortoNoServidor).toBe(false);
  });

  it("CONTROLE: o relógio do aparelho não decide — expires_at no passado com o servidor dizendo 'aguardando' + 'pending' segue falso", async () => {
    await montarNaTelaDoPix();
    await lerOServidor({
      payment_status: "aguardando",
      status: "pending",
      expires_at: new Date(Date.now() - 3_600_000).toISOString(),
    });
    expect(propsCapturadasDoPagamento?.pedidoMortoNoServidor).toBe(false);
  });
});
