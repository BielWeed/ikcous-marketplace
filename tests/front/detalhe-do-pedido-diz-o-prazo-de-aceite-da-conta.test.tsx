// @vitest-environment jsdom
//
// O pedido de CONTA na entrega/retirada que a loja não aceita é cancelado em
// 7 dias (`expirar_pedidos_vencidos`, migration 20261703000000). A cliente só
// lia isso na tela "Pedido recebido!"; o detalhe do pedido repete a MESMA frase,
// e só para quem o banco de fato cancela.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AVISO_DE_ACEITE_DA_CONTA } from "@/lib/aviso-de-aceite-da-visitante";
import type { Order } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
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
const { pedidosDoHook } = vi.hoisted(() => ({
  pedidosDoHook: { lista: [] as unknown[] },
}));
vi.mock("@/hooks/useOrders", () => ({
  ErroCancelamentoNaoConcluido: class extends Error {},
  useOrders: () => ({
    orders: pedidosDoHook.lista,
    ordersLoadError: null,
    fetchUserOrders: () => Promise.resolve(pedidosDoHook.lista),
    updateOrderStatus: vi.fn(),
    reenviarComprovante: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u-1" }, loading: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false, storeAddress: "Rua A, 10" },
  }),
}));

const ID = "11111111-2222-3333-4444-555555555555";

function pedido(overrides: Partial<Order> = {}): Order {
  return {
    id: ID,
    userId: "u-1",
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [
      {
        productId: "p-1",
        name: "Blusa Teste",
        price: 100,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 100,
    shipping: 15,
    discount: 0,
    total: 115,
    paymentMethod: "cash",
    status: "pending",
    createdAt: "2026-12-15T13:00:00+00:00",
    updatedAt: "2026-12-15T13:00:00+00:00",
    cancelledAfterShipping: false,
    ...overrides,
  } as Order;
}

describe("detalhe do pedido da cliente — o prazo de aceite do pedido de conta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function abrir(order: Order): Promise<string> {
    pedidosDoHook.lista = [order];
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId={ID}
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    return hospedeiro.textContent ?? "";
  }

  it.each([
    ["na entrega", {}],
    ["na retirada", { retiradaNaLoja: true }],
    ["cupom de 100%", { discount: 100, shipping: 0, total: 0 }],
  ] as Array<[string, Partial<Order>]>)(
    "conta, pedido pendente sem pagamento (%s): lê a frase dos 7 dias",
    async (_nome, sobre) => {
      expect(await abrir(pedido(sobre))).toContain(AVISO_DE_ACEITE_DA_CONTA);
    },
  );

  it.each([
    [
      "criado antes do início da regra",
      { createdAt: "2026-12-01T12:00:00+00:00" },
    ],
    ["a loja já aceitou", { status: "processing" }],
    ["recebimento já marcado", { paymentStatus: "recebido_na_entrega" }],
    ["pago pelo app", { paymentMethod: "online", paymentStatus: "pago" }],
    ["online sem estado de pagamento", { paymentMethod: "online" }],
    ["com cobrança vinculada", { gatewayPaymentId: "cobranca-ficticia" }],
    ["sem conta no pedido", { userId: undefined }],
  ] as Array<[string, Partial<Order>]>)(
    "não promete cancelamento: %s",
    async (_nome, sobre) => {
      const texto = await abrir(pedido(sobre));
      expect(texto).toContain("Blusa Teste");
      expect(texto).not.toContain("para aceitar o pedido");
    },
  );
});
