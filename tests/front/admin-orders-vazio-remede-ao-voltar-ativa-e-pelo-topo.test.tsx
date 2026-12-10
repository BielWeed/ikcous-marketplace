// @vitest-environment jsdom
//
// Loja nova com lista vazia no filtro padrão "Em aberto": antes,
// `totalAbsolutoNaLoja` ficava preso em 0 se a primeira venda chegasse com a
// aba inativa (ex.: feita na aba Vender/balcão) ou sem evento ao vivo e fora
// do filtro atual. A tela continuava dizendo "Seus pedidos vão aparecer aqui"
// e escondia "Ver todos os pedidos". Agora remede ao voltar à aba ativa e
// quando os contadores do topo mostram pedido (sem entrar em laço).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let totalAbsolutoNoBanco = 0;
let finalizadosNoBanco = 0;
let medicoesAbsolutas = 0;

function criarBuilder() {
  const filtros: string[] = [];
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn((col: string, val: unknown) => {
    filtros.push(`eq:${col}:${String(val)}`);
    return builder;
  });
  builder.in = vi.fn((col: string, vals: readonly unknown[]) => {
    filtros.push(`in:${col}:${vals.join(",")}`);
    return builder;
  });
  builder.is = vi.fn((col: string, val: unknown) => {
    filtros.push(`is:${col}:${String(val)}`);
    return builder;
  });
  builder.or = vi.fn((expr: string) => {
    filtros.push(`or:${expr}`);
    return builder;
  });
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: unknown, reject?: unknown) => {
    let count = 0;
    if (filtros.length === 0) {
      medicoesAbsolutas += 1;
      count = totalAbsolutoNoBanco;
    } else if (filtros.includes("eq:status:delivered")) {
      count = finalizadosNoBanco;
    }
    return Promise.resolve({ count, error: null }).then(
      resolve as never,
      reject as never,
    );
  };
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => criarBuilder()),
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

vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    totalOrders: 0,
    isLoaded: true,
    loading: false,
    loadOrders: vi.fn(),
    updateOrderStatus: vi.fn(),
    pedidosCancelados: [],
    fetchPedidosCancelados: vi.fn(async () => []),
    pedidosCanceladosIncompleto: false,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    fetchExecutiveSummary: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("AdminOrdersView — totalAbsolutoNaLoja não fica preso em 0", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    totalAbsolutoNoBanco = 0;
    finalizadosNoBanco = 0;
    medicoesAbsolutas = 0;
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
    vi.restoreAllMocks();
  });

  async function renderizar(active: boolean) {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={active} />);
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  }

  it("primeira venda chegou com a aba inativa: ao voltar a ficar ativa, remede e libera 'Ver todos os pedidos'", async () => {
    await renderizar(true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(medicoesAbsolutas).toBe(1);
    expect(hospedeiro.textContent).toContain("Seus pedidos vão aparecer aqui");
    expect(hospedeiro.textContent).not.toContain("Ver todos os pedidos");

    // Sai da aba Pedidos (ex.: foi vender no balcão).
    await renderizar(false);

    // A primeira venda entra fora do filtro "Em aberto" e sem evento ao vivo
    // (mesmo com contadores do topo em 0, ex.: pedido cancelado sem pagamento).
    totalAbsolutoNoBanco = 1;
    finalizadosNoBanco = 0;

    // Volta para a aba Pedidos.
    await renderizar(true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(medicoesAbsolutas).toBe(2);
    expect(hospedeiro.textContent).not.toContain(
      "Seus pedidos vão aparecer aqui",
    );
    expect(hospedeiro.textContent).toContain("Ver todos os pedidos");
  });

  it("aba continua ativa, mas contadores do topo passam a mostrar pedido: remede e libera 'Ver todos os pedidos'", async () => {
    vi.useFakeTimers();
    const visibilidade = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      await renderizar(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(medicoesAbsolutas).toBe(1);
      expect(hospedeiro.textContent).toContain(
        "Seus pedidos vão aparecer aqui",
      );
      expect(hospedeiro.textContent).not.toContain("Ver todos os pedidos");

      // Primeira venda (finalizada, fora de "Em aberto") aparece nos
      // contadores do topo quando o navegador volta para a frente.
      totalAbsolutoNoBanco = 1;
      finalizadosNoBanco = 1;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(1100);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(medicoesAbsolutas).toBe(2);
      expect(hospedeiro.textContent).not.toContain(
        "Seus pedidos vão aparecer aqui",
      );
      expect(hospedeiro.textContent).toContain("Ver todos os pedidos");
    } finally {
      visibilidade.mockRestore();
    }
  });

  it("controle: se o topo sobe mas a contagem absoluta ainda devolve 0, remede uma única vez (sem laço)", async () => {
    vi.useFakeTimers();
    const visibilidade = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      await renderizar(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(medicoesAbsolutas).toBe(1);

      finalizadosNoBanco = 1;
      totalAbsolutoNoBanco = 0;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(1100);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });

      expect(medicoesAbsolutas).toBe(2);
    } finally {
      visibilidade.mockRestore();
    }
  });
});
