// @vitest-environment jsdom
//
// Lote 343 (3): na ficha do pedido (OrderDetail), o selo "Recebido em ..."
// omite o ano quando o recebimento foi no mesmo ano do calendário da loja
// (Brasília) e mostra o ano quando foi em outro ano.
import type { Order } from "@/types";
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

function pedidoRecebido(pagamentoRecebidoEm: string): Order {
  return {
    id: "8acf17aa-0000-0000-0000-000000000343",
    customer: { name: "Cliente Teste", whatsapp: "34999990000" },
    items: [],
    subtotal: 120,
    shipping: 0,
    discount: 0,
    total: 120,
    paymentMethod: "cash",
    status: "delivered",
    paymentStatus: "recebido_na_entrega",
    createdAt: pagamentoRecebidoEm,
    updatedAt: pagamentoRecebidoEm,
    cancelledAfterShipping: false,
    returnedToSellerAt: null,
    pagamentoRecebidoEm,
    pagamentoRecebidoPor: "admin-1",
  };
}

describe("OrderDetail — 'Recebido em' mostra o ano só em ano diferente", () => {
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
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function renderizarRecebimento(
    agoraIso: string,
    pagamentoRecebidoEm: string,
  ): Promise<string> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(agoraIso));
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={pedidoRecebido(pagamentoRecebidoEm)}
          onStatusChange={vi.fn()}
          onRegistrarPagamento={vi.fn().mockResolvedValue(undefined)}
        />,
      );
    });
    const bloco = hospedeiro.querySelector<HTMLElement>(
      "[data-pedidos-recebimento]",
    );
    expect(bloco).not.toBeNull();
    return bloco?.querySelector("span")?.textContent ?? "";
  }

  it("pedido recebido em 20/12/2025 visto em 2026 mostra o ano", async () => {
    const texto = await renderizarRecebimento(
      "2026-01-10T15:00:00.000Z",
      "2025-12-20T15:00:00.000Z",
    );
    expect(texto).toMatch(/^Recebido em 20 de dez\.? de 2025$/);
  });

  it("pedido recebido no mesmo ano omite o ano", async () => {
    const texto = await renderizarRecebimento(
      "2026-01-10T15:00:00.000Z",
      "2026-01-05T15:00:00.000Z",
    );
    expect(texto).toMatch(/^Recebido em 05 de jan\.?$/);
    expect(texto).not.toContain("2026");
  });

  it("usa o fuso de Brasília na virada do ano (31/12 23:30 BRT = 01/01 02:30 UTC)", async () => {
    // Em 01/01/2026 02:30 UTC ainda é 31/12/2025 em Brasília: 20/12/2025 é o mesmo ano.
    const aindaEm2025 = await renderizarRecebimento(
      "2026-01-01T02:30:00.000Z",
      "2025-12-20T15:00:00.000Z",
    );
    expect(aindaEm2025).toMatch(/^Recebido em 20 de dez\.?$/);
    expect(aindaEm2025).not.toContain("2025");

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);

    // Recebimento às 23:30 BRT de 31/12/2025 visto em 2026: ano diferente em Brasília.
    const viradaRecebimento = await renderizarRecebimento(
      "2026-01-10T15:00:00.000Z",
      "2026-01-01T02:30:00.000Z",
    );
    expect(viradaRecebimento).toMatch(/^Recebido em 31 de dez\.? de 2025$/);
  });
});
