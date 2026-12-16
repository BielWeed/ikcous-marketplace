// @vitest-environment jsdom
//
// Card do pedido em "Meus pedidos": o resumo diz a quantidade de peças e
// concorda no plural. Só "1" fica no singular; zero e dois ou mais ficam em
// "itens" ("0 itens", nunca "0 item"). O caso de zero é o de um pedido que
// chega sem nenhuma linha de produto.
// Dados 100% inventados.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order, View } from "@/types";

vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: vi.fn().mockResolvedValue(true),
}));

const pedidoBase: Order = {
  id: "11111111-2222-3333-4444-555555555555",
  customer: { name: "Cliente Inventada", whatsapp: "34999990000" },
  items: [],
  subtotal: 0,
  shipping: 0,
  discount: 0,
  total: 0,
  paymentMethod: "pix",
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  cancelledAfterShipping: false,
};

const peca = (quantidade: number): Order["items"][number] => ({
  productId: "prod-inventado",
  name: "Peça Inventada",
  price: 10,
  quantity: quantidade,
  image: "",
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("OrderList: quantidade de itens concorda no plural", () => {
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

  async function resumoDoPedido(items: Order["items"]): Promise<string> {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    await act(async () => {
      raiz.render(
        <OrderList
          orders={[{ ...pedidoBase, items }]}
          onNavigate={vi.fn<(view: View, id?: string) => void>()}
        />,
      );
    });
    return hospedeiro.textContent ?? "";
  }

  it("pedido sem nenhum item diz '0 itens', no plural", async () => {
    const texto = await resumoDoPedido([]);
    expect(texto).toContain("0 itens");
    expect(texto).not.toMatch(/(?<!\d)0 item(?!s)/);
  });

  it("controle: uma unidade diz '1 item', no singular", async () => {
    const texto = await resumoDoPedido([peca(1)]);
    expect(texto).toMatch(/(?<!\d)1 item(?!s)/);
    expect(texto).not.toContain("1 itens");
  });

  it("controle: duas unidades da mesma peça dizem '2 itens'", async () => {
    const texto = await resumoDoPedido([peca(2)]);
    expect(texto).toContain("2 itens");
  });
});
