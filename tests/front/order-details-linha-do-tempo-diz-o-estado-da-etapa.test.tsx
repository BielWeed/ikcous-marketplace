// @vitest-environment jsdom
//
// Cartão de topo do detalhe do pedido: o estado de cada etapa (concluída,
// atual, ainda não alcançada) só existia em cor e ícone. O leitor de tela lia
// quatro rótulos soltos. A `OrderTimeline` irmã já tem o texto só-leitor;
// aqui ele precisa existir também.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pedido: Order = {
  id: "pedido-linha-do-tempo",
  customer: { name: "Cliente Teste", whatsapp: "34999999999" },
  items: [
    { productId: "prod-1", name: "Blusa", price: 100, quantity: 1, image: "" },
  ],
  subtotal: 100,
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "pix",
  status: "shipping",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [pedido],
    fetchUserOrders: vi.fn().mockResolvedValue([pedido]),
    updateOrderStatus: vi.fn(),
  }),
}));
const usuario = { id: "user-1" };
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: usuario }) }));
const config = { enableReviews: false, whatsappNumber: "34999999999" };
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ in: () => Promise.resolve({ data: [], error: null }) }),
      }),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("detalhe do pedido — linha do tempo diz o estado de cada etapa", () => {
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

  async function renderizar() {
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId={pedido.id}
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
  }

  function estadoDaEtapa(rotulo: string) {
    const span = [...hospedeiro.querySelectorAll("span")].find(
      (s) => s.textContent === rotulo && s.classList.contains("text-[11px]"),
    );
    return span?.nextElementSibling;
  }

  it("etapa passada, atual e futura têm texto só para leitor de tela", async () => {
    await renderizar();
    const concluida = estadoDaEtapa("Recebido");
    expect(concluida?.classList.contains("sr-only")).toBe(true);
    expect(concluida?.textContent).toBe("etapa concluída");
    expect(estadoDaEtapa("Em separação")?.textContent).toBe("etapa concluída");
    const atual = estadoDaEtapa("A caminho");
    expect(atual?.classList.contains("sr-only")).toBe(true);
    expect(atual?.textContent).toBe("etapa atual");
    const futura = estadoDaEtapa("Entregue");
    expect(futura?.classList.contains("sr-only")).toBe(true);
    expect(futura?.textContent).toBe("etapa ainda não alcançada");
  });
});
