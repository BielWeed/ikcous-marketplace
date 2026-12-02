// @vitest-environment jsdom
//
// Achado da caça da 1.5.254: o pedido da visitante que o banco cancela porque
// a loja não confirmou em 72 horas (`expirar_pedidos_vencidos`, migration
// 20261681000000) já aparece na lista como "Cancelado: a loja não confirmou a
// tempo", mas a ficha do MESMO pedido dizia só "Este pedido foi cancelado e
// não seguirá para entrega." — a cliente lia dois motivos diferentes. A ficha
// lê o mesmo sinal da lista (`canceladoPorFaltaDeConfirmacao`).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order } from "@/types";

const pedidoBase: Order = {
  id: "pedido-sem-confirmacao",
  customer: { name: "Visitante Fictícia", whatsapp: "34999999999" },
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
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "cash",
  status: "cancelled",
  paymentStatus: null,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

let pedidoAtual: Order = pedidoBase;

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [pedidoAtual],
    fetchUserOrders: vi.fn().mockResolvedValue([pedidoAtual]),
    updateOrderStatus: vi.fn(),
  }),
}));

const usuario = { id: "user-1" };
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: usuario }) }));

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

const MOTIVO = "Este pedido foi cancelado porque a loja não confirmou a tempo.";

describe("OrderDetailsView — cancelado porque a loja não confirmou a tempo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizar(extra: Partial<Order>) {
    pedidoAtual = { ...pedidoBase, ...extra };
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId="pedido-sem-confirmacao"
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
  }

  const texto = () => hospedeiro.textContent ?? "";

  it.each([false, true])(
    "com o sinal do banco (retirada: %s): diz o mesmo motivo da lista",
    async (retiradaNaLoja) => {
      await renderizar({
        canceladoPorFaltaDeConfirmacao: true,
        retiradaNaLoja,
      });

      expect(texto()).toContain(MOTIVO);
      expect(texto()).not.toContain("e não seguirá para");
    },
  );

  it("sem o sinal: continua a frase de sempre", async () => {
    await renderizar({});

    expect(texto()).toContain(
      "Este pedido foi cancelado e não seguirá para entrega.",
    );
    expect(texto()).not.toContain("não confirmou a tempo");
  });

  it("o sinal só vale para pedido cancelado (o mesmo predicado da lista)", async () => {
    await renderizar({
      status: "pending",
      canceladoPorFaltaDeConfirmacao: true,
    });

    expect(texto()).not.toContain("não confirmou a tempo");
  });
});
