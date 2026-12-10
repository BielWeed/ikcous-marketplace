// @vitest-environment jsdom
//
// Migration 20261405600000 (`cancelar_retirada_pronta`): cancelar pedido de
// RETIRADA em "Pronto para retirar" (`shipping`) pelo painel (`isAdmin = true`)
// NÃO marca `cancelled_after_shipping = true` no banco — a peça nunca saiu da
// loja. Antes, `derivarCancelledAfterShipping` (useOrders.ts) marcava `true`
// localmente para qualquer `shipping -> cancelled`, travando o `EstornoCard` da
// ficha pedindo "O produto voltou" num aviso onde o pedido nem existe.
import type { Order, OrderStatus } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const invoke = vi.fn();

vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    rpc: (...args: unknown[]) => rpc(...args),
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({ data: [], error: null }),
          single: () =>
            Promise.resolve({ data: { status: "shipping" }, error: null }),
          maybeSingle: () =>
            Promise.resolve({
              data: {
                status: "cancelled",
                updated_at: new Date().toISOString(),
              },
              error: null,
            }),
        }),
      }),
    }),
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
      unsubscribe: () => {},
    }),
    removeChannel: () => {},
  },
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

const usuario = { id: "lojista-teste-1" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuario, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: () => {} }));

vi.mock("@/hooks/useEstornosDoPedido", () => ({
  useEstornosDoPedido: () => ({
    linhas: [],
    pago: 100,
    devolvido: 0,
    manual: 0,
    emCurso: 0,
    emDuvida: 0,
    disponivel: 100,
    reservadoPorFora: 0,
    carregando: false,
    pedidoCarregado: true,
    erro: null,
    recarregar: vi.fn(),
    solicitarEstorno: vi.fn(),
    registrarPorForaAposEspera: vi.fn(),
    registrarEstornoManual: vi.fn(),
    enviando: false,
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function linhaDoBanco(parcial: {
  id: string;
  retirada: boolean;
  paymentMethod: "online" | "pix";
  paymentStatus: "pago" | null;
}) {
  return {
    id: parcial.id,
    status: "shipping",
    payment_method: parcial.paymentMethod,
    payment_status: parcial.paymentStatus,
    canal: "online",
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    customer_name: "Cliente Teste",
    customer_data: {
      whatsapp: "34999999999",
      ...(parcial.retirada ? { pickup_address: "Rua da Loja, 123" } : {}),
    },
    items: [],
    address: null,
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  };
}

describe("derivarCancelledAfterShipping — espelha a migration 20261405600000", () => {
  it("retirada pronta cancelada pelo painel (isAdmin=true): mantém false", async () => {
    const { derivarCancelledAfterShipping } = await import("@/hooks/useOrders");
    expect(
      derivarCancelledAfterShipping("shipping", "cancelled", false, {
        retiradaNaLoja: true,
        isAdmin: true,
      }),
    ).toBe(false);
  });

  it("controle: retirada pronta cancelada pela cliente (isAdmin=false) marca true", async () => {
    const { derivarCancelledAfterShipping } = await import("@/hooks/useOrders");
    expect(
      derivarCancelledAfterShipping("shipping", "cancelled", false, {
        retiradaNaLoja: true,
        isAdmin: false,
      }),
    ).toBe(true);
  });

  it("controle: entrega enviada cancelada pelo painel (retiradaNaLoja=false) marca true", async () => {
    const { derivarCancelledAfterShipping } = await import("@/hooks/useOrders");
    expect(
      derivarCancelledAfterShipping("shipping", "cancelled", false, {
        retiradaNaLoja: false,
        isAdmin: true,
      }),
    ).toBe(true);
  });

  it("controle: carimbo histórico já true é preservado mesmo em retirada + admin", async () => {
    const { derivarCancelledAfterShipping } = await import("@/hooks/useOrders");
    expect(
      derivarCancelledAfterShipping("shipping", "cancelled", true, {
        retiradaNaLoja: true,
        isAdmin: true,
      }),
    ).toBe(true);
  });

  it("controle: entregue fora do balcão marca true; balcão (presencial) mantém false", async () => {
    const { derivarCancelledAfterShipping } = await import("@/hooks/useOrders");
    expect(
      derivarCancelledAfterShipping("delivered", "cancelled", false, {
        canal: "online",
      }),
    ).toBe(true);
    expect(
      derivarCancelledAfterShipping("delivered", "cancelled", false, {
        canal: "presencial",
      }),
    ).toBe(false);
  });
});

describe("useOrders + EstornoCard — cancelar retirada pronta pelo painel não trava devolução", () => {
  let host: HTMLDivElement;
  let raiz: Root;
  let armazem: Map<string, string>;

  beforeEach(() => {
    rpc.mockReset();
    invoke.mockReset();
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  async function montarSondaAdmin(linha: ReturnType<typeof linhaDoBanco>) {
    rpc.mockImplementation((nome: string) => {
      if (nome === "get_admin_orders_paged") {
        return {
          abortSignal: () =>
            Promise.resolve({
              data: { data: [linha], total_count: 1 },
              error: null,
            }),
        };
      }
      if (nome === "get_admin_orders_cancelados_recentes") {
        return {
          abortSignal: () =>
            Promise.resolve({
              data: { data: [], total_count: 0, fora_da_janela: 0 },
              error: null,
            }),
        };
      }
      return Promise.resolve({ data: null, error: null });
    });

    const { useOrders } = await import("@/hooks/useOrders");
    let ordersAtuais: Order[] = [];
    let load: (
      page?: number,
      pageSize?: number,
      status?: string,
    ) => Promise<unknown> = async () => {};
    let update: (
      id: string,
      status: OrderStatus,
      notes?: string,
      silent?: boolean,
      statusEsperado?: OrderStatus,
    ) => Promise<unknown> = async () => {};

    function Sonda() {
      const { orders, loadOrders, updateOrderStatus } = useOrders(true, true);
      useEffect(() => {
        ordersAtuais = orders;
        load = loadOrders;
        update = updateOrderStatus;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await act(async () => {
      await load(0, 20, "open");
    });

    return {
      pegarPedido: () => ordersAtuais.find((o) => o.id === linha.id),
      cancelar: () =>
        update(linha.id, "cancelled", undefined, false, "shipping"),
    };
  }

  it("retirada pronta paga online cancelada pelo painel: cancelledAfterShipping segue false e EstornoCard não pede 'O produto voltou'", async () => {
    invoke.mockResolvedValue({
      data: { cancelamento: "cancelado", jaEstava: false },
      error: null,
    });
    const { pegarPedido, cancelar } = await montarSondaAdmin(
      linhaDoBanco({
        id: "ped-retirada-online",
        retirada: true,
        paymentMethod: "online",
        paymentStatus: "pago",
      }),
    );

    expect(pegarPedido()?.retiradaNaLoja).toBe(true);
    await act(async () => {
      await cancelar();
    });

    const pedidoCancelado = pegarPedido();
    expect(pedidoCancelado?.status).toBe("cancelled");
    expect(pedidoCancelado?.cancelledAfterShipping).toBe(false);

    const { EstornoCard } = await import(
      "@/components/admin/orders/EstornoCard"
    );
    const cardHost = document.createElement("div");
    document.body.appendChild(cardHost);
    const cardRoot = createRoot(cardHost);
    try {
      await act(async () => {
        cardRoot.render(<EstornoCard order={pedidoCancelado!} />);
      });
      expect(cardHost.textContent).not.toContain("O produto voltou");
      const botaoDevolver = [...cardHost.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Devolver"),
      );
      expect(botaoDevolver).toBeTruthy();
      expect(botaoDevolver?.disabled).toBe(false);
    } finally {
      act(() => cardRoot.unmount());
      cardHost.remove();
    }
  });

  it("retirada pronta com pagamento na retirada (caminho otimista RPC) cancelada pelo painel: cancelledAfterShipping segue false", async () => {
    const { pegarPedido, cancelar } = await montarSondaAdmin(
      linhaDoBanco({
        id: "ped-retirada-na-mao",
        retirada: true,
        paymentMethod: "pix",
        paymentStatus: null,
      }),
    );

    expect(pegarPedido()?.retiradaNaLoja).toBe(true);
    await act(async () => {
      await cancelar();
    });

    const pedidoCancelado = pegarPedido();
    expect(pedidoCancelado?.status).toBe("cancelled");
    expect(pedidoCancelado?.cancelledAfterShipping).toBe(false);
  });

  it("controle: entrega enviada (não retirada) cancelada pelo painel continua marcando cancelledAfterShipping=true", async () => {
    invoke.mockResolvedValue({
      data: { cancelamento: "cancelado", jaEstava: false },
      error: null,
    });
    const { pegarPedido, cancelar } = await montarSondaAdmin(
      linhaDoBanco({
        id: "ped-entrega-online",
        retirada: false,
        paymentMethod: "online",
        paymentStatus: "pago",
      }),
    );

    expect(pegarPedido()?.retiradaNaLoja).toBe(false);
    await act(async () => {
      await cancelar();
    });

    const pedidoCancelado = pegarPedido();
    expect(pedidoCancelado?.status).toBe("cancelled");
    expect(pedidoCancelado?.cancelledAfterShipping).toBe(true);
  });

  it("controle: retirada pronta cancelada pela CLIENTE (isAdmin=false) continua marcando cancelledAfterShipping=true", async () => {
    rpc.mockResolvedValue({ error: null });
    const pedidoCliente: Order = {
      id: "ped-retirada-cliente",
      customer: { name: "Cliente Teste", whatsapp: "34999999999" },
      items: [],
      subtotal: 100,
      shipping: 0,
      discount: 0,
      total: 100,
      paymentMethod: "pix",
      status: "shipping",
      paymentStatus: "pago",
      retiradaNaLoja: true,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      cancelledAfterShipping: false,
    };
    armazem.set(
      `ikcous_orders_cache_${usuario.id}`,
      JSON.stringify([pedidoCliente]),
    );

    const { useOrders } = await import("@/hooks/useOrders");
    let ordersAtuais: Order[] = [];
    let update: (id: string, status: OrderStatus) => Promise<unknown> =
      async () => {};

    function SondaCliente() {
      const { orders, updateOrderStatus } = useOrders(false, false);
      useEffect(() => {
        ordersAtuais = orders;
        update = updateOrderStatus;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<SondaCliente />);
    });
    await act(async () => {
      await update(pedidoCliente.id, "cancelled");
    });

    const pedidoCancelado = ordersAtuais.find((o) => o.id === pedidoCliente.id);
    expect(pedidoCancelado?.status).toBe("cancelled");
    expect(pedidoCancelado?.cancelledAfterShipping).toBe(true);
  });
});
