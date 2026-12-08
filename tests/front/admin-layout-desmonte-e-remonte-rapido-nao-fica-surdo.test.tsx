// @vitest-environment jsdom
//
// Achado 5b — AdminLayout:
// Antes, `saidaEmCurso` era local ao `useEffect`. Ao sair do `/admin`
// (desmontar AdminLayout) e voltar rápido (remontar nova instância) antes de o
// servidor confirmar `removeChannel`, a instância nova via `saidaEmCurso = null`,
// pegava os canais antigos ainda "saindo" e ficava surda. Com estado de saída
// em nível de módulo (`realtime-saidas.ts`), a remontagem rápida espera a saída
// da instância anterior e volta a ouvir normalmente.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  conferencias: 0,
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
}));

function builderSemContador() {
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.or = vi.fn(() => builder);
  builder.is = vi.fn(() => builder);
  builder.gte = vi.fn(() => builder);
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (
    resolve: (v: unknown) => unknown,
    reject?: (r: unknown) => unknown,
  ) => Promise.resolve({ count: 0, error: null }).then(resolve, reject);
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));
vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      from: vi.fn(() => builderSemContador()),
      rpc: vi.fn((nome: string) => {
        if (nome === "get_admin_questions_paged") h.conferencias += 1;
        return Promise.resolve({
          data:
            nome === "admin_devolucoes_listar"
              ? { total: 0, itens: [], contagem: { solicitada: 0 } }
              : { total_count: 0 },
          error: null,
        });
      }),
      channel: (nome: string) => h.tempoReal!.channel(nome),
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function esperarAte(
  oQue: string,
  condicao: () => boolean,
  timeoutMs = 5000,
) {
  await act(async () => {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > timeoutMs) {
        throw new Error(`${oQue}: não aconteceu em ${timeoutMs}ms`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  });
}

describe("Achado 5b — AdminLayout desmontar e remontar rápido não deixa a bolinha surda", () => {
  let raiz: Root | null = null;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    h.conferencias = 0;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    if (raiz) {
      await act(async () => {
        raiz?.unmount();
      });
      raiz = null;
    }
    h.tempoReal?.confirmarSaidas();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    hospedeiro.remove();
    Reflect.deleteProperty(document, "visibilityState");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sair do /admin (desmontar) e voltar (remontar) antes de confirmarSaidas mantém os canais vivos", async () => {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz!.render(
        <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    await esperarAte("primeira contagem", () => h.conferencias >= 1);
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("admin-layout-orders-badge")).toHaveLength(1);
    expect(tempoReal.juntados("admin-layout-questions-badge")).toHaveLength(1);

    // Sai do /admin (desmonta completamente a instância do AdminLayout).
    await act(async () => {
      raiz!.unmount();
    });
    // Volta imediatamente ao /admin (nova instância do AdminLayout) ANTES da confirmação da saída!
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz!.render(
        <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    await act(async () => {
      tempoReal.confirmarSaidas();
    });

    await esperarAte(
      "os dois canais juntados na instância remontada",
      () =>
        tempoReal.juntados("admin-layout-orders-badge").length === 1 &&
        tempoReal.juntados("admin-layout-questions-badge").length === 1,
    );

    const antes = h.conferencias;
    await act(async () => {
      tempoReal.emitir("marketplace_orders");
    });
    await esperarAte("recontar com o pedido", () => h.conferencias > antes);
  });

  it("desmontar a segunda instância antes de confirmarSaidas não abre canal fantasma", async () => {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz!.render(
        <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    await esperarAte("primeira contagem", () => h.conferencias >= 1);
    const tempoReal = h.tempoReal!;

    await act(async () => {
      raiz!.unmount();
    });
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz!.render(
        <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    await act(async () => {
      raiz!.unmount();
    });
    raiz = null;

    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(tempoReal.juntados("admin-layout-orders-badge")).toHaveLength(0);
    expect(tempoReal.juntados("admin-layout-questions-badge")).toHaveLength(0);
  });
});
