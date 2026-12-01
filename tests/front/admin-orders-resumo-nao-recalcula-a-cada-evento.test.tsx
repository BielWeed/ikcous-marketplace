// @vitest-environment jsdom
//
// Pedidos recalculava o resumo (`get_admin_analytics_v2`, via
// fetchExecutiveSummary) a CADA evento ao vivo: com 50 pedidos/h, ~200
// recálculos/h por aba. Agora a rajada de eventos é agrupada: o primeiro busca
// na hora, os seguintes viram UMA busca ~2 s depois. Para a lojista, nada muda
// além de o número chegar ~2 s depois num pico.
//
// Casco: admin-orders-vazio-some-quando-chega-a-primeira-venda.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let aoChegarEventoDeTempoReal: ((payload: unknown) => void) | undefined;
const fetchExecutiveSummary = vi.fn(async () => null);
// Identidades estáveis como no hook real: um `loadOrders` novo a cada render
// refaria a carga da lista (e o resumo junto) e mascararia a contagem.
const SEM_PEDIDOS: never[] = [];
const loadOrders = vi.fn();
const updateOrderStatus = vi.fn();
const fetchPedidosCancelados = vi.fn(async () => []);

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => {
      const builder: any = {};
      builder.select = vi.fn(() => builder);
      builder.eq = vi.fn(() => builder);
      builder.in = vi.fn(() => builder);
      builder.or = vi.fn(() => builder);
      builder.is = vi.fn(() => builder);
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      builder.then = (resolve: any, reject?: any) =>
        Promise.resolve({ count: 0, error: null }).then(resolve, reject);
      return builder;
    }),
    rpc: vi.fn(() =>
      Promise.resolve({ data: { total_count: 0 }, error: null }),
    ),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: (
    _ativo: boolean,
    _x: boolean,
    opcoes?: { onRealtimeEvent?: (payload: unknown) => void },
  ) => {
    aoChegarEventoDeTempoReal = opcoes?.onRealtimeEvent;
    return {
      orders: SEM_PEDIDOS,
      totalOrders: 0,
      isLoaded: true,
      loading: false,
      loadOrders,
      updateOrderStatus,
      pedidosCancelados: SEM_PEDIDOS,
      fetchPedidosCancelados,
      pedidosCanceladosIncompleto: false,
    };
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const esperar = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

describe("AdminOrdersView — o resumo não recalcula a cada evento ao vivo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    aoChegarEventoDeTempoReal = undefined;
    fetchExecutiveSummary.mockClear();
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

  it("10 eventos em rajada: uma busca na hora e UMA depois do espaçamento", async () => {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    // A carga da montagem sai 320 ms depois (loadAllData) e também busca o
    // resumo: espera ela passar antes de contar.
    await esperar(500);
    expect(fetchExecutiveSummary).toHaveBeenCalled();
    expect(aoChegarEventoDeTempoReal).toBeTypeOf("function");
    // A busca da montagem (loadAllData) já aconteceu; daqui em diante só conta
    // o que o tempo real pede.
    const antes = fetchExecutiveSummary.mock.calls.length;

    await act(async () => {
      for (let i = 0; i < 10; i++) {
        aoChegarEventoDeTempoReal?.({
          eventType: "UPDATE",
          new: { id: `pedido-${i}`, status: "pending" },
          old: { id: `pedido-${i}`, status: "pending" },
        });
      }
    });
    await esperar(50);
    expect(fetchExecutiveSummary.mock.calls.length - antes).toBe(1);

    await esperar(2200);
    expect(fetchExecutiveSummary.mock.calls.length - antes).toBe(2);
    // Sempre o resumo "forçado" (o número ao vivo não usa o cache).
    expect(fetchExecutiveSummary).toHaveBeenLastCalledWith(true);
  });

  it("desmontar no meio da espera não busca resumo para a tela fechada", async () => {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    // A carga da montagem sai 320 ms depois (loadAllData) e também busca o
    // resumo: espera ela passar antes de contar.
    await esperar(500);
    expect(fetchExecutiveSummary).toHaveBeenCalled();
    const antes = fetchExecutiveSummary.mock.calls.length;
    await act(async () => {
      for (let i = 0; i < 3; i++) {
        aoChegarEventoDeTempoReal?.({
          eventType: "UPDATE",
          new: { id: `pedido-${i}`, status: "pending" },
          old: { id: `pedido-${i}`, status: "pending" },
        });
      }
    });
    await esperar(50);
    expect(fetchExecutiveSummary.mock.calls.length - antes).toBe(1);
    act(() => raiz.unmount());
    await esperar(2200);
    expect(fetchExecutiveSummary.mock.calls.length - antes).toBe(1);
    // O afterEach desmonta de novo: monta algo vazio para não quebrar.
    raiz = createRoot(hospedeiro);
  });
});
