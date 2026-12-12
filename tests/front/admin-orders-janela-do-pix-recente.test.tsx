// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order } from "@/types";

const ID_DO_PEDIDO = "pedido-c35ce4dd-7a1b-4c2d-9e8f-0a1b2c3884be";

const { eventoRealtime } = vi.hoisted(() => ({
  eventoRealtime: {
    atual: undefined as ((payload: unknown) => void) | undefined,
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    functions: { invoke: vi.fn() },
    auth: { getSession: vi.fn(async () => ({ data: { session: null } })) },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));

vi.mock("@/hooks/useNumerosDosPedidos", () => ({
  useNumerosDosPedidos: () => ({
    paraPreparar: null,
    aguardandoPagamento: null,
    aCaminho: null,
    abertosComPagamentoAConferir: null,
    pedirRecarga: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOrders", async () => {
  const { ErroPedidoMudou } =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ErroPedidoMudou,
    useOrders: (
      _ativo: boolean,
      _admin: boolean,
      opcoes?: { onRealtimeEvent?: (payload: unknown) => void },
    ) => {
      eventoRealtime.atual = opcoes?.onRealtimeEvent;
      return {
        orders: [] as Order[],
        loadOrders: vi.fn(async () => ({ orders: [], total: 0 })),
        updateOrderStatus: vi.fn(async () => {}),
        totalOrders: 0,
        isLoaded: true,
        loading: false,
      };
    },
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorQueNaoObserva {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const HORA_DO_SERVIDOR = "2026-11-28T18:00:00.000Z";
const PERIODO = { start: "2026-11-27", end: "2026-11-27" };
const AVISO_DE_PAGAMENTO =
  "Pagamento do pedido #3884BE confirmado. Ele não aparece na lista porque você está vendo só os pedidos de 27/11.";
describe("Pedidos — janela do aviso de PIX sem estado anterior", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(HORA_DO_SERVIDOR));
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
    vi.stubGlobal("ResizeObserver", ObservadorQueNaoObserva);
    vi.stubGlobal("IntersectionObserver", ObservadorQueNaoObserva);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function montarComPeriodo() {
    armazem.set("admin_orders_date_range", JSON.stringify(PERIODO));
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await esperar(20);
    });
    vi.mocked(toast.info).mockClear();
  }
  async function chegaPagamento(idadeMs: number) {
    await act(async () => {
      eventoRealtime.atual?.({
        eventType: "UPDATE",
        old: { id: ID_DO_PEDIDO },
        commit_timestamp: HORA_DO_SERVIDOR,
        new: {
          id: ID_DO_PEDIDO,
          status: "pending",
          canal: "online",
          payment_method: "pix",
          payment_status: "pago",
          created_at: "2026-11-28T03:10:00.000Z",
          paid_at: new Date(
            Date.parse(HORA_DO_SERVIDOR) - idadeMs,
          ).toISOString(),
          updated_at: HORA_DO_SERVIDOR,
        },
      });
    });
  }

  it.each([
    [90_000, AVISO_DE_PAGAMENTO],
    [120_000, AVISO_DE_PAGAMENTO],
    [
      120_001,
      "Um pedido fora do período foi atualizado. Ele não aparece na lista porque você está vendo só os pedidos de 27/11.",
    ],
  ])("PIX pago há %i ms na hora do servidor", async (idadeMs, aviso) => {
    await montarComPeriodo();
    const relogio = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse(HORA_DO_SERVIDOR) + 300_000);
    try {
      await chegaPagamento(idadeMs);
    } finally {
      relogio.mockRestore();
    }
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      aviso,
      expect.objectContaining({
        action: expect.objectContaining({ label: "Ver todos" }),
      }),
    );
  });
});
