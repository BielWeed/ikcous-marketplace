// @vitest-environment jsdom
//
// Diálogo "Recebeu os R$ X deste pedido?" na ficha (motivo "recebimento"):
// antes só tinha duas ações que finalizavam o pedido ("Finalizar sem registrar
// recebimento" e "Recebi"), sem opção de desistir no celular. Agora tem
// "Voltar" (`AlertDialogCancel`, como no ramo ao lado), que fecha sem gravar
// pagamento nem mudar status. AlertDialog REAL do Radix aqui.
import type { Order, OrderStatus } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/situacao-do-caixa", () => ({
  consultarSituacaoDoCaixa: vi.fn().mockResolvedValue("aberto"),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn((nome: string) =>
      nome === "devolucoes_do_pedido" ? { data: [], error: null } : undefined,
    ),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    })),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoNaEntrega(parcial: Partial<Order> = {}): Order {
  return {
    id: "8acf17aa-0000-0000-0000-000000000001",
    customer: { name: "Maria", whatsapp: "34999998888" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "cash",
    status: "shipping",
    paymentStatus: null,
    createdAt: "2026-10-08T14:00:00.000Z",
    updatedAt: "2026-10-08T14:00:00.000Z",
    cancelledAfterShipping: false,
    returnedToSellerAt: null,
    pagamentoRecebidoEm: null,
    pagamentoRecebidoPor: null,
    ...parcial,
  };
}

describe("OrderDetail — diálogo 'Recebeu?' tem botão Voltar", () => {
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
    vi.restoreAllMocks();
  });

  async function renderizar(
    onStatusChange: (
      id: string,
      status: OrderStatus,
      esperado?: OrderStatus,
    ) => Promise<void> | void,
    onRegistrarPagamento: (id: string, recebido: boolean) => Promise<unknown>,
    order = pedidoNaEntrega(),
  ) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={order}
          onStatusChange={onStatusChange}
          onRegistrarPagamento={onRegistrarPagamento}
        />,
      );
    });
  }

  async function abrirPerguntaRecebeu() {
    const botaoAvancar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Avançar"),
    );
    expect(botaoAvancar?.textContent).toContain("Finalizado");
    await act(async () => {
      botaoAvancar?.click();
    });
    const dialogo = document.querySelector('[role="alertdialog"]');
    expect(dialogo?.textContent).toContain(
      "Recebeu os R$ 100,00 deste pedido?",
    );
    return dialogo!;
  }

  function botaoNoDialogo(dialogo: Element, texto: string) {
    return [...dialogo.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
  }

  it("oferece 'Voltar' e fecha sem registrar recebimento nem finalizar o pedido", async () => {
    const onStatusChange = vi.fn();
    const onRegistrarPagamento = vi.fn().mockResolvedValue({});
    await renderizar(onStatusChange, onRegistrarPagamento);

    const dialogo = await abrirPerguntaRecebeu();
    const voltar = botaoNoDialogo(dialogo, "Voltar");
    expect(voltar).toBeTruthy();

    await act(async () => {
      voltar!.click();
    });

    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(onRegistrarPagamento).not.toHaveBeenCalled();
  });

  it("controle: 'Finalizar sem registrar recebimento' e 'Recebi' continuam agindo como antes", async () => {
    const onStatusChange = vi.fn();
    const onRegistrarPagamento = vi.fn().mockResolvedValue({});
    const order = pedidoNaEntrega();
    await renderizar(onStatusChange, onRegistrarPagamento, order);

    const primeiro = await abrirPerguntaRecebeu();
    const finalizarSem = botaoNoDialogo(
      primeiro,
      "Finalizar sem registrar recebimento",
    );
    expect(finalizarSem).toBeTruthy();
    await act(async () => {
      finalizarSem!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onRegistrarPagamento).not.toHaveBeenCalled();
    expect(onStatusChange).toHaveBeenCalledWith(
      order.id,
      "delivered",
      "shipping",
    );

    onStatusChange.mockClear();
    const segundo = await abrirPerguntaRecebeu();
    const recebi = botaoNoDialogo(segundo, "Recebi");
    expect(recebi).toBeTruthy();
    await act(async () => {
      recebi!.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onRegistrarPagamento).toHaveBeenCalledWith(order.id, true);
    expect(onStatusChange).toHaveBeenCalledWith(
      order.id,
      "delivered",
      "shipping",
    );
  });
});
