// @vitest-environment jsdom
//
// Defeito: a cliente fecha pedido online (`pending` + `aguardando`, reserva de
// 30 min) e, antes de pagar, a lojista adianta o pedido para `processing`,
// `shipping` (ou `delivered`, ex.: retirada). O servidor (`criar-pagamento`,
// `podeCobrar`) aceita cobrar qualquer status !== "cancelled" enquanto
// `payment_status === "aguardando"` e `expires_at` está no futuro; e
// `confirmar_pagamento` / `pagamentos_a_reconciliar` (20261349000000) fecham o
// ciclo sem perder o pedido nem duplicar cobrança.
//
// Antes do conserto, `podeRetomarPagamento` e `AvisoDePedidoAguardandoPagamento`
// exigiam `status === "pending"` — o aviso sumia e `OrderDetailsView` /
// `ProfileView` escondiam "Retomar pagamento". Este arquivo prende a regra
// única em todos esses pontos (regra pura, detalhe, Perfil e aviso de pendência).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { podeRetomarPagamento } from "@/lib/pode-retomar-pagamento";
import type { Order, OrderStatus, PaymentStatus } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const AGORA = Date.parse("2026-12-10T12:00:00.000Z");
const PRAZO_FUTURO = new Date(Date.now() + 20 * 60_000).toISOString();
const PRAZO_VENCIDO = new Date(Date.now() - 5 * 60_000).toISOString();

const ID_PEDIDO = "11111111-2222-3333-4444-5555550abc12";

const pedidoBase: Order = {
  id: ID_PEDIDO,
  customer: { name: "Cliente Teste", whatsapp: "34999999999" },
  items: [
    {
      productId: "prod-1",
      name: "Blusa Teste",
      price: 100,
      quantity: 1,
      image: "",
    },
  ],
  subtotal: 100,
  shipping: 20,
  discount: 0,
  total: 120,
  paymentMethod: "online",
  metodoOnline: "pix",
  status: "processing",
  paymentStatus: "aguardando",
  expiraEm: PRAZO_FUTURO,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

type LinhaDoBanco = {
  id: string;
  total: number;
  status: string;
  payment_status: string | null;
  expires_at: string | null;
  created_at: string;
};

const h = vi.hoisted(() => ({
  pedidos: [] as Order[],
  usuario: { id: "user-1", email: "cliente@ikcous.com", user_metadata: {} } as {
    id: string;
    email?: string;
    user_metadata?: Record<string, unknown>;
  } | null,
  linhasDoAviso: [] as LinhaDoBanco[],
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: h.pedidos,
    ordersLoadError: null,
    fetchUserOrders: vi.fn(async () => h.pedidos),
    updateOrderStatus: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: h.usuario,
    profile: { full_name: "Cliente", avatar_url: null, cover_url: null },
    logout: vi.fn(),
    isAdmin: false,
    loading: false,
    updateProfile: async () => true,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: async () => {},
    deleteAddress: async () => true,
    loading: false,
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      enableReviews: false,
      storeName: "Loja Teste",
      businessHours: "Seg-Sex: 8h as 19h",
      whatsappNumber: "34999999999",
    },
  }),
}));

vi.mock("@/components/ui/custom/AddressList", () => ({
  AddressList: () => <div data-testid="address-list-stub" />,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
    from: (tabela: string) => {
      const consulta: Record<string, unknown> = {};
      const encadear = () => consulta;
      Object.assign(consulta, {
        select: encadear,
        eq: encadear,
        neq: encadear,
        in: encadear,
        is: encadear,
        order: encadear,
        limit: encadear,
        abortSignal: encadear,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        single: () => Promise.resolve({ data: null, error: null }),
      });
      // biome-ignore lint/suspicious/noThenProperty: o construtor do supabase é "thenable".
      consulta.then = (
        aoResolver: (valor: unknown) => unknown,
        aoFalhar?: (erro: unknown) => unknown,
      ) =>
        Promise.resolve({
          data: tabela === "marketplace_orders" ? h.linhasDoAviso : [],
          error: null,
        }).then(aoResolver, aoFalhar);
      return consulta;
    },
  },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("podeRetomarPagamento — pedido adiantado pela loja (regra única)", () => {
  const futuro = new Date(AGORA + 15 * 60_000).toISOString();
  const passado = new Date(AGORA - 1_000).toISOString();
  const limiteExato = new Date(AGORA).toISOString();

  it.each(["processing", "shipping", "delivered"] as const)(
    "%s + aguardando + dentro do prazo + logado: oferece retomar",
    (status) => {
      expect(
        podeRetomarPagamento({
          status,
          paymentStatus: "aguardando",
          logado: true,
          expiraEm: futuro,
          agora: AGORA,
        }),
      ).toBe(true);
    },
  );

  it.each(["processing", "shipping", "delivered"] as const)(
    "%s + aguardando + prazo vencido ou sem prazo: não oferece",
    (status) => {
      for (const expiraEm of [passado, limiteExato, null, undefined, "lixo"]) {
        expect(
          podeRetomarPagamento({
            status,
            paymentStatus: "aguardando",
            logado: true,
            expiraEm,
            agora: AGORA,
          }),
        ).toBe(false);
      }
    },
  );

  it.each(["processing", "shipping", "delivered"] as const)(
    "%s + aguardando + dentro do prazo + visitante (P6): não oferece",
    (status) => {
      expect(
        podeRetomarPagamento({
          status,
          paymentStatus: "aguardando",
          logado: false,
          expiraEm: futuro,
          agora: AGORA,
        }),
      ).toBe(false);
    },
  );

  it.each([
    ["cancelled", "aguardando"],
    ["processing", "pago"],
    ["shipping", "pago"],
    ["delivered", "pago"],
    ["processing", "estornado"],
    ["shipping", "estornado"],
    ["delivered", "estornado"],
    ["processing", "expirado"],
    ["shipping", "recusado"],
    ["delivered", "recebido_na_entrega"],
    ["processing", null],
  ] as Array<[OrderStatus, PaymentStatus | null]>)(
    "%s + %s (mesmo com prazo no futuro): não oferece",
    (status, paymentStatus) => {
      expect(
        podeRetomarPagamento({
          status,
          paymentStatus,
          logado: true,
          expiraEm: futuro,
          agora: AGORA,
        }),
      ).toBe(false);
    },
  );
});

describe("Telas da cliente — pedido adiantado oferece retomar só dentro do prazo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    h.pedidos = [];
    h.linhasDoAviso = [];
    h.usuario = {
      id: "user-1",
      email: "cliente@ikcous.com",
      user_metadata: {},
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
    vi.unstubAllGlobals();
  });

  async function esvaziar() {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  function botao(texto: string): HTMLButtonElement | undefined {
    return [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    );
  }

  it.each(["processing", "shipping", "delivered"] as const)(
    "OrderDetailsView (%s + aguardando no prazo): mostra 'Retomar pagamento' e aciona onRetomarPagamento",
    async (status) => {
      const onRetomar = vi.fn();
      h.pedidos = [
        {
          ...pedidoBase,
          status,
          paymentStatus: "aguardando",
          expiraEm: PRAZO_FUTURO,
        },
      ];
      const { OrderDetailsView } = await import(
        "@/views/customer/OrderDetailsView"
      );
      await act(async () => {
        raiz.render(
          <OrderDetailsView
            orderId={ID_PEDIDO}
            onBack={() => {}}
            onNavigate={() => {}}
            onRetomarPagamento={onRetomar}
          />,
        );
      });
      await esvaziar();

      const retomar = botao("Retomar pagamento");
      expect(retomar).toBeDefined();
      await act(async () => {
        retomar?.click();
      });
      expect(onRetomar).toHaveBeenCalledExactlyOnceWith(ID_PEDIDO);
    },
  );

  it.each([
    ["processing vencido", "processing", "aguardando", PRAZO_VENCIDO],
    ["shipping vencido", "shipping", "aguardando", PRAZO_VENCIDO],
    ["delivered vencido", "delivered", "aguardando", PRAZO_VENCIDO],
    ["cancelled no prazo", "cancelled", "aguardando", PRAZO_FUTURO],
    ["processing pago", "processing", "pago", PRAZO_FUTURO],
    ["shipping estornado", "shipping", "estornado", PRAZO_FUTURO],
  ] as Array<[string, OrderStatus, PaymentStatus, string]>)(
    "OrderDetailsView (%s): não mostra 'Retomar pagamento'",
    async (_rotulo, status, paymentStatus, expiraEm) => {
      h.pedidos = [{ ...pedidoBase, status, paymentStatus, expiraEm }];
      const { OrderDetailsView } = await import(
        "@/views/customer/OrderDetailsView"
      );
      await act(async () => {
        raiz.render(
          <OrderDetailsView
            orderId={ID_PEDIDO}
            onBack={() => {}}
            onNavigate={() => {}}
            onRetomarPagamento={vi.fn()}
          />,
        );
      });
      await esvaziar();

      expect(botao("Retomar pagamento")).toBeUndefined();
    },
  );

  it.each(["processing", "shipping", "delivered"] as const)(
    "AvisoDePedidoAguardandoPagamento (%s + aguardando no prazo): mostra o aviso e 'Ver e pagar' abre o pedido",
    async (status) => {
      const navegar = vi.fn();
      h.linhasDoAviso = [
        {
          id: ID_PEDIDO,
          total: 120,
          status,
          payment_status: "aguardando",
          expires_at: PRAZO_FUTURO,
          created_at: new Date().toISOString(),
        },
      ];
      const { AvisoDePedidoAguardandoPagamento } = await import(
        "@/components/ui/custom/AvisoDePedidoAguardandoPagamento"
      );
      await act(async () => {
        raiz.render(
          <AvisoDePedidoAguardandoPagamento
            userId="user-1"
            onNavigate={navegar}
          />,
        );
      });
      await esvaziar();

      expect(hospedeiro.textContent).toContain(
        "Você tem um pedido aguardando pagamento",
      );
      const verEPagar = botao("Ver e pagar");
      expect(verEPagar).toBeDefined();
      act(() => {
        verEPagar?.click();
      });
      expect(navegar).toHaveBeenCalledWith("order-details", ID_PEDIDO);
    },
  );

  it.each([
    ["processing vencido", "processing", "aguardando", PRAZO_VENCIDO],
    ["shipping vencido", "shipping", "aguardando", PRAZO_VENCIDO],
    ["delivered vencido", "delivered", "aguardando", PRAZO_VENCIDO],
    ["cancelled", "cancelled", "aguardando", PRAZO_FUTURO],
    ["pago", "processing", "pago", PRAZO_FUTURO],
    ["estornado", "shipping", "estornado", PRAZO_FUTURO],
  ] as const)(
    "AvisoDePedidoAguardandoPagamento (%s): não mostra o aviso",
    async (_rotulo, status, payment_status, expires_at) => {
      h.linhasDoAviso = [
        {
          id: ID_PEDIDO,
          total: 120,
          status,
          payment_status,
          expires_at,
          created_at: new Date().toISOString(),
        },
      ];
      const { AvisoDePedidoAguardandoPagamento } = await import(
        "@/components/ui/custom/AvisoDePedidoAguardandoPagamento"
      );
      await act(async () => {
        raiz.render(
          <AvisoDePedidoAguardandoPagamento
            userId="user-1"
            onNavigate={vi.fn()}
          />,
        );
      });
      await esvaziar();

      expect(hospedeiro.textContent).not.toContain("aguardando pagamento");
      expect(botao("Ver e pagar")).toBeUndefined();
    },
  );

  it.each(["processing", "shipping"] as const)(
    "ProfileView (%s + aguardando no prazo): mostra 'Retomar pagamento' em Pedidos em andamento",
    async (status) => {
      const onRetomar = vi.fn();
      h.pedidos = [
        {
          ...pedidoBase,
          status,
          paymentStatus: "aguardando",
          expiraEm: PRAZO_FUTURO,
        },
      ];
      const { ProfileView } = await import("@/views/customer/ProfileView");
      await act(async () => {
        raiz.render(
          <ProfileView onNavigate={() => {}} onRetomarPagamento={onRetomar} />,
        );
      });
      await esvaziar();

      const retomar = botao("Retomar pagamento");
      expect(retomar).toBeDefined();
      await act(async () => {
        retomar?.click();
      });
      expect(onRetomar).toHaveBeenCalledExactlyOnceWith(ID_PEDIDO);
    },
  );

  it("ProfileView (processing + aguardando com prazo vencido): não mostra 'Retomar pagamento'", async () => {
    h.pedidos = [
      {
        ...pedidoBase,
        status: "processing",
        paymentStatus: "aguardando",
        expiraEm: PRAZO_VENCIDO,
      },
    ];
    const { ProfileView } = await import("@/views/customer/ProfileView");
    await act(async () => {
      raiz.render(
        <ProfileView onNavigate={() => {}} onRetomarPagamento={vi.fn()} />,
      );
    });
    await esvaziar();

    expect(botao("Retomar pagamento")).toBeUndefined();
  });
});
