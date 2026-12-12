// @vitest-environment jsdom
//
// Lote 339 (B): pedido legado com 0 itens no recibo impresso (OrderReceipt)
// mantém o cabeçalho "ITENS:" e imprime "Sem itens registrados" no lugar da
// lista vazia; pedido com itens segue imprimindo normalmente.
import { OrderReceipt } from "@/components/admin/orders/OrderReceipt";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedido(items: Order["items"]): Order {
  return {
    id: "pedido-1234567890",
    customer: {
      name: "Maria Teste",
      whatsapp: "11999999999",
      address: "Rua das Flores",
      number: "120",
      neighborhood: "Centro",
    },
    items,
    subtotal: 50,
    shipping: 0,
    discount: 0,
    total: 50,
    paymentMethod: "pix",
    status: "pending",
    createdAt: "2026-08-20T10:00:00Z",
    updatedAt: "2026-08-20T10:00:00Z",
    cancelledAfterShipping: false,
  };
}

describe("OrderReceipt — pedido legado sem itens", () => {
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

  async function imprimir(order: Order): Promise<HTMLElement> {
    await act(async () => {
      raiz.render(<OrderReceipt order={order} storeName="Loja Teste" />);
    });
    const papel = document.querySelector<HTMLElement>("[data-tema-fixo]");
    expect(papel).not.toBeNull();
    return papel as HTMLElement;
  }

  it("com 0 itens mantém 'ITENS:' e imprime 'Sem itens registrados'", async () => {
    const papel = await imprimir(pedido([]));
    const etiqueta = [...papel.querySelectorAll("p")].find(
      (p) => p.textContent === "ITENS:",
    );
    expect(etiqueta).toBeDefined();
    expect(etiqueta?.nextElementSibling?.textContent).toBe(
      "Sem itens registrados",
    );
    expect(etiqueta?.parentElement?.querySelector(".space-y-1")).toBeNull();
    expect(papel.textContent).toContain("TOTAL");
    expect(papel.textContent).toContain("R$ 50,00");
  });

  it("controle: com itens imprime a lista sem 'Sem itens registrados'", async () => {
    const papel = await imprimir(
      pedido([
        {
          productId: "prod-1",
          name: "Camiseta Lisa",
          price: 25,
          quantity: 2,
          image: "",
        },
      ]),
    );
    const etiqueta = [...papel.querySelectorAll("p")].find(
      (p) => p.textContent === "ITENS:",
    );
    expect(etiqueta).toBeDefined();
    expect(papel.textContent).toContain("2x Camiseta Lisa");
    expect(papel.textContent).toContain("R$ 50,00");
    expect(papel.textContent).not.toContain("Sem itens registrados");
    expect(
      etiqueta?.parentElement?.querySelectorAll(".space-y-1 > div"),
    ).toHaveLength(1);
  });
});
