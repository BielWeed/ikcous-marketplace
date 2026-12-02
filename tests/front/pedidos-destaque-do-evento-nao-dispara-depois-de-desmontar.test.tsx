// @vitest-environment jsdom
//
// Um pedido que chega ao vivo ganha um destaque de 3 s na lista
// (`recentOrderChanges`), apagado por um `setTimeout`. Esse timer não era
// cancelado quando a tela Pedidos desmontava: ele disparava DEPOIS, com a
// tela (e, nos testes, o ambiente jsdom) já desmontada — no CI isso aparecia
// como `ReferenceError: window is not defined` solto no Vitest, depois do fim
// de `pedidos-nao-recalcula-a-analitica-a-cada-pagina.test.tsx`.
// Para a lojista nada muda: o destaque continua sumindo em 3 s com a tela aberta.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function criarBuilder() {
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.or = vi.fn(() => builder);
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase — mesmo padrão de pedidos-nao-recalcula-a-analitica-a-cada-pagina.
  builder.then = (resolve: unknown, reject?: unknown) =>
    Promise.resolve({ count: 0, error: null }).then(
      resolve as never,
      reject as never,
    );
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    from: vi.fn(() => criarBuilder()),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

let eventoDeTempoReal: ((payload: unknown) => void) | null = null;
const SEM_PEDIDOS: never[] = [];

vi.mock("@/hooks/useOrders", () => ({
  useOrders: (
    _ativo: boolean,
    _admin: boolean,
    opcoes?: { onRealtimeEvent?: (payload: unknown) => void },
  ) => {
    eventoDeTempoReal = opcoes?.onRealtimeEvent ?? null;
    return {
      orders: SEM_PEDIDOS,
      loadOrders: vi.fn(),
      updateOrderStatus: vi.fn(),
      totalOrders: 0,
      isLoaded: true,
      loading: false,
    };
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    error: null,
    fetchExecutiveSummary: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("AdminOrdersView — destaque do pedido que chega ao vivo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    eventoDeTempoReal = null;
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.stubGlobal("ResizeObserver", ObservadorStub);
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    Element.prototype.scrollIntoView =
      vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  it("desmontar a tela cancela o timer de 3 s do destaque (nada dispara depois)", async () => {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    // Deixa passar o carregamento inicial (debounces de ~300 ms) e só então
    // congela o relógio: o que sobrar armado depois do evento é do destaque.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    vi.useFakeTimers();

    await act(async () => {
      eventoDeTempoReal!({
        eventType: "UPDATE",
        new: { id: "p1", status: "pending" },
        old: { id: "p1", status: "pending" },
      });
    });
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    act(() => {
      raiz.unmount();
    });

    expect(vi.getTimerCount()).toBe(0);
  });
});
