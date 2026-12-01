// @vitest-environment jsdom
//
// Depois do "Já estornei" (a lojista devolveu por fora do app), o sino da
// cliente diz "a loja informou que devolveu" (migration 20261686000000), mas a
// tela do pedido dizia "estornado ou contestado no cartão… banco do seu
// cartão" — até para pagamento PIX. O sinal da devolução informada é a própria
// notificação da cliente com `dados.evento = 'estorno_manual_registrado'`, que
// o sino já lê (nenhuma consulta nova). A coluna `estorno_manual_registrado_em`
// NÃO serve: o banco a preenche em TODO estorno (Mercado Pago, contestação,
// balcão).
//
// Aqui o contexto do sino é montado à mão, e cada caso confere a frase da
// descrição do pedido cancelado (o quadro vermelho), não a tela inteira: o selo
// do pagamento tem texto próprio, fora deste conserto.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  NotificationContext,
  type ValorDoContextoDeNotificacoes,
} from "@/contexts/NotificationContextCore";
import type { Notification, Order } from "@/types";

const estado = vi.hoisted(() => ({
  pedido: {} as Record<string, unknown>,
}));

vi.mock("@/hooks/useOrders", () => ({
  ErroCancelamentoNaoConcluido: class extends Error {},
  useOrders: () => ({
    orders: [estado.pedido],
    ordersLoadError: false,
    fetchUserOrders: vi.fn().mockResolvedValue([estado.pedido]),
    updateOrderStatus: vi.fn(),
    reenviarComprovante: vi.fn(),
  }),
}));
vi.mock("@/hooks/useDevolucaoDoPedidoCliente", () => ({
  useDevolucaoDoPedidoCliente: () => ({
    linhas: [],
    lido: true,
    desistiu: false,
    carregando: false,
    erro: false,
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "user-1" }, profile: null, loading: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false, whatsappNumber: "34999999999" },
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          in: () => Promise.resolve({ data: [], error: null }),
          order: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LOJA_INFORMOU =
  "A loja informou que devolveu o seu dinheiro. Se não aparecer na sua conta em alguns dias, fale com a loja.";
const TEXTO_DO_CARTAO =
  "Este pedido foi cancelado e o pagamento foi estornado ou contestado no cartão. Se você contestou a compra, acompanhe o resultado com o banco do seu cartão. Se não, fale com a loja para confirmar a devolução.";

function pedido(extra: Partial<Order>): Record<string, unknown> {
  return {
    id: "pedido-1",
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [
      { productId: "p1", name: "Blusa", price: 100, quantity: 1, image: "" },
    ],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "online",
    metodoOnline: "pix",
    status: "cancelled",
    paymentStatus: "estornado",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    cancelledAfterShipping: false,
    ...extra,
  };
}

function aviso(extra: Partial<Notification> = {}): Notification {
  return {
    id: "aviso-1",
    title: "A loja informou a devolução",
    message: "A loja informou que já devolveu o dinheiro deste pedido.",
    type: "system",
    read: true,
    created_at: new Date(0).toISOString(),
    order_id: "pedido-1",
    evento: "estorno_manual_registrado",
    ...extra,
  };
}

function sino(notifications: Notification[]): ValorDoContextoDeNotificacoes {
  return {
    notifications,
    unreadCount: 0,
    loading: false,
    erro: null,
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    deleteNotification: vi.fn(),
    refresh: vi.fn(),
    markOrderAsRead: vi.fn(),
  };
}

describe("OrderDetailsView — pedido estornado: o que a cliente lê depois do 'Já estornei'", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeAll(async () => {
    await import("@/views/customer/OrderDetailsView");
  }, 60_000);

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
  });

  // Devolve a frase do quadro do pedido cancelado (a descrição), não a tela.
  async function abrir(
    extra: Partial<Order>,
    avisos: Notification[],
  ): Promise<string> {
    estado.pedido = pedido(extra);
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <NotificationContext.Provider value={sino(avisos)}>
          <OrderDetailsView
            orderId="pedido-1"
            onBack={() => {}}
            onNavigate={() => {}}
          />
        </NotificationContext.Provider>,
      );
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    const quadro = host.querySelector(".bg-red-50 p");
    expect(quadro).not.toBeNull();
    return quadro?.textContent ?? "";
  }

  it("PIX com o aviso do 'Já estornei': diz que a loja informou a devolução, sem falar em cartão", async () => {
    const texto = await abrir({}, [aviso()]);
    expect(texto).toBe(LOJA_INFORMOU);
    expect(texto).not.toContain("cartão");
  });

  it("cartão com o aviso do 'Já estornei': também diz que a loja informou, sem contestação", async () => {
    const texto = await abrir({ metodoOnline: "credito" }, [aviso()]);
    expect(texto).toBe(LOJA_INFORMOU);
  });

  it("o id do aviso compara sem diferença de maiúsculas, como o resto da tela", async () => {
    const texto = await abrir({}, [aviso({ order_id: "PEDIDO-1" })]);
    expect(texto).toBe(LOJA_INFORMOU);
  });

  it("cartão estornado pelo Mercado Pago, sem o aviso: mantém o texto do cartão", async () => {
    const texto = await abrir({ metodoOnline: "credito" }, []);
    expect(texto).toBe(TEXTO_DO_CARTAO);
  });

  it("aviso de OUTRO evento do mesmo pedido não vale como devolução informada", async () => {
    const texto = await abrir({ metodoOnline: "credito" }, [
      aviso({ evento: "status_alterado" }),
    ]);
    expect(texto).toBe(TEXTO_DO_CARTAO);
  });

  it("aviso do 'Já estornei' de OUTRO pedido não vale para este", async () => {
    const texto = await abrir({ metodoOnline: "credito" }, [
      aviso({ order_id: "pedido-2" }),
    ]);
    expect(texto).toBe(TEXTO_DO_CARTAO);
  });

  it.each<[string, Partial<Order>]>([
    ["PIX pelo site", { paymentMethod: "online", metodoOnline: "pix" }],
    [
      "PIX gravado como forma de pagamento",
      { paymentMethod: "pix", metodoOnline: null },
    ],
  ])(
    "%s sem o aviso: fala da sua conta, nunca do cartão",
    async (_nome, forma) => {
      const texto = await abrir(forma, []);
      expect(texto).toContain("na sua conta");
      expect(texto).not.toContain("cartão");
      expect(texto).not.toContain("A loja informou");
    },
  );

  it("sem o provedor do sino (tela aberta fora dele): PIX segue sem falar em cartão", async () => {
    estado.pedido = pedido({});
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId="pedido-1"
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    const texto = host.querySelector(".bg-red-50 p")?.textContent ?? "";
    expect(texto).toContain("na sua conta");
    expect(texto).not.toContain("cartão");
  });
});
