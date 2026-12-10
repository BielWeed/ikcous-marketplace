// @vitest-environment jsdom
//
// Achado 4: devoluções e avaliações recém-chegadas precisam atualizar o sino
// (`AdminLayout`) e o Início (`usePainelInicio`) em tempo real ou ao focar,
// reutilizando os canais existentes (zero canal novo por tela) e fechando ao
// sair.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  avaliacoesPendentes: 0,
  devolucoesSolicitadas: 0,
  chamadasPainelInicio: 0,
  canaisAbertos: [] as string[],
  canaisRemovidos: 0,
  handlers: new Map<string, () => void>(),
  ultimoPainel: null as unknown,
}));

function criarBuilder(tabela: string) {
  const builder: any = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.or = vi.fn(() => builder);
  builder.is = vi.fn(() => builder);
  builder.not = vi.fn(() => builder);
  builder.gte = vi.fn(() => builder);
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: null, error: null }),
  );
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase.
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve({
      count: tabela === "reviews" ? estado.avaliacoesPendentes : 0,
      data: [],
      error: null,
    }).then(resolve, reject);
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-1" },
    session: { user: { id: "admin-1" } },
    isAdmin: true,
  }),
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
vi.mock("@/hooks/useOnlineStatus", async (importOriginal) => {
  const diagnostico = {
    isOffline: false,
    latency: 0,
    quality: "excellent",
  } as const;
  return {
    ...(await importOriginal<typeof import("@/hooks/useOnlineStatus")>()),
    useConnectionDiagnostics: () => diagnostico,
  };
});
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));
vi.mock("@/lib/crm", () => ({
  lerPainelInicio: (d: unknown) => d,
  lerAssinaturaDaLoja: (d: unknown) => d,
  mensagemDeErroDoPainel: () => "Falha de leitura",
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => criarBuilder(tabela)),
    rpc: vi.fn((nome: string) => {
      if (nome === "painel_inicio") {
        estado.chamadasPainelInicio += 1;
        return Promise.resolve({
          data: {
            pendencias: { devolucoes_abertas: estado.devolucoesSolicitadas },
          },
          error: null,
        });
      }
      if (nome === "admin_devolucoes_listar") {
        return Promise.resolve({
          data: {
            total: estado.devolucoesSolicitadas,
            itens: [],
            contagem: { solicitada: estado.devolucoesSolicitadas },
          },
          error: null,
        });
      }
      if (nome === "admin_desistencias_listar") {
        return Promise.resolve({ data: { total: 0, itens: [] }, error: null });
      }
      return Promise.resolve({ data: { total_count: 0 }, error: null });
    }),
    channel: vi.fn((nome: string) => {
      estado.canaisAbertos.push(nome);
      const canal: any = {};
      canal.on = vi.fn(
        (_tipo: string, cfg: { table: string }, handler: () => void) => {
          estado.handlers.set(`${nome}#${cfg.table}`, handler);
          return canal;
        },
      );
      canal.subscribe = vi.fn(() => canal);
      return canal;
    }),
    removeChannel: vi.fn(() => {
      estado.canaisRemovidos += 1;
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("achado 4 — sino e Início relêem devoluções e avaliações em tempo real ou ao focar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  async function passar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T15:00:00.000Z"));
    estado.avaliacoesPendentes = 0;
    estado.devolucoesSolicitadas = 0;
    estado.chamadasPainelInicio = 0;
    estado.canaisAbertos = [];
    estado.canaisRemovidos = 0;
    estado.handlers.clear();
    estado.ultimoPainel = null;
    localStorage.clear();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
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
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  it("sino assina reviews no canal existente (2 canais no total), acende ao vivo e fecha ao desmontar", async () => {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    const sinoMudou = vi.fn();
    window.addEventListener("admin:sino-mudou", sinoMudou);

    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-dashboard" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    await passar(50);

    // Zero canal novo: seguem exatamente os 2 canais do painel.
    expect([...estado.canaisAbertos].sort()).toEqual([
      "admin-layout-orders-badge",
      "admin-layout-questions-badge",
    ]);
    const aoMudarReview = estado.handlers.get(
      "admin-layout-questions-badge#reviews",
    );
    // `devolucoes` não está na publicação do tempo real: assiná-la derruba o
    // canal inteiro no servidor (perderia perguntas e avaliações).
    expect(estado.handlers.has("admin-layout-questions-badge#devolucoes")).toBe(
      false,
    );
    expect(aoMudarReview).toBeTypeOf("function");
    expect(
      hospedeiro.querySelector('header button[aria-label="Notificações"]'),
    ).not.toBeNull();

    // Chega avaliação pendente em tempo real -> acende o sino e avisa a lista.
    estado.avaliacoesPendentes = 1;
    await act(async () => {
      aoMudarReview?.();
    });
    await passar(1200);
    expect(
      hospedeiro.querySelector(
        'header button[aria-label="Notificações, há avisos para conferir"]',
      ),
    ).not.toBeNull();
    expect(sinoMudou).toHaveBeenCalledTimes(1);

    // Desmontar fecha os 2 canais sem vazamento.
    act(() => raiz.render(null));
    expect(estado.canaisRemovidos).toBe(2);
    window.removeEventListener("admin:sino-mudou", sinoMudou);
  });

  it("sino revalida devoluções ao recuperar o foco da janela (focus) mesmo sem visibilitychange", async () => {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");

    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-dashboard" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    await passar(50);
    expect(
      hospedeiro.querySelector('header button[aria-label="Notificações"]'),
    ).not.toBeNull();

    estado.devolucoesSolicitadas = 2;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await passar(1200);

    expect(
      hospedeiro.querySelector(
        'header button[aria-label="Notificações, há avisos para conferir"]',
      ),
    ).not.toBeNull();
  });

  it("Início NÃO assina devolucoes: o canal de pedidos não pode cair junto", async () => {
    const { usePainelInicio } = await import("@/hooks/usePainelInicio");
    function Sonda() {
      usePainelInicio(true);
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await passar(250);

    expect(estado.canaisAbertos).toEqual(["admin-inicio-pedidos"]);
    expect(estado.handlers.has("admin-inicio-pedidos#marketplace_orders")).toBe(
      true,
    );
    expect(estado.handlers.has("admin-inicio-pedidos#devolucoes")).toBe(false);
  });
});
