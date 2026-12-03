// @vitest-environment jsdom
//
// Achado 2 — useCrm (useDashboardClassico):
// 1. Ramo seguidor (`admin-dashboard-*-painel`): esconder e voltar antes de o
//    servidor confirmar `removeChannel` não deixa os 4 canais surdos; esconder
//    durante a espera não abre canal em aba escondida.
// 2. Ramo seguidor: queda e reconexão do socket com a aba visível (`CHANNEL_ERROR`
//    -> `SUBSCRIBED`) ressincroniza via `aoMudarOStatusDoCanalDoPainel`.
// 3. Ramo líder (`admin-dashboard-*`): desativar e reativar antes de confirmar
//    a saída não deixa os 4 canais surdos; desativar durante a espera não abre.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  lider: false,
  isAdmin: true,
  session: { user: { id: "admin-1" } } as { user: { id: string } } | null,
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    session: h.session,
    user: h.session?.user ?? null,
    isAdmin: h.isAdmin,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.lider }),
}));

vi.mock("@/hooks/useAnalytics", () => {
  const analytics = {
    fetchExecutiveSummary: vi.fn().mockResolvedValue(undefined),
    fetchCategoryAnalytics: vi.fn().mockResolvedValue(undefined),
    stats: null,
    categoryData: null,
    error: null,
    categoryError: null,
  };
  return {
    clearAnalyticsCache: vi.fn(),
    useAnalytics: () => analytics,
  };
});

vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      channel: (nome: string) => h.tempoReal!.channel(nome),
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let visibilidade: "visible" | "hidden" = "visible";

async function mudarVisibilidade(estado: "visible" | "hidden") {
  visibilidade = estado;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function drenarMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

const CANAIS_SEGUIDOR = [
  "admin-dashboard-orders-painel",
  "admin-dashboard-products-painel",
  "admin-dashboard-reviews-painel",
  "admin-dashboard-qa-painel",
];

const CANAIS_LIDER = [
  "admin-dashboard-orders",
  "admin-dashboard-products",
  "admin-dashboard-reviews",
  "admin-dashboard-qa",
];

describe("Achado 2 — useCrm não deixa canais surdos e ressincroniza queda na seguidora", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let atualizar: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    h.lider = false;
    h.isAdmin = true;
    h.session = { user: { id: "admin-1" } };
    visibilidade = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilidade,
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
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    atualizar = vi.fn<() => void>();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    h.tempoReal?.confirmarSaidas();
    await drenarMicrotasks();
    hospedeiro.remove();
    Reflect.deleteProperty(document, "visibilityState");
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar(ativo = true) {
    const { useDashboardClassico } = await import("@/hooks/useCrm");
    function Crm({ ativa }: { ativa: boolean }) {
      useDashboardClassico(ativa, atualizar);
      return null;
    }
    await act(async () => {
      raiz.render(<Crm ativa={ativo} />);
    });
    await drenarMicrotasks();
    return async (ativa: boolean) => {
      await act(async () => {
        raiz.render(<Crm ativa={ativa} />);
      });
      await drenarMicrotasks();
    };
  }

  it("seguidora: esconder e voltar antes de confirmarSaidas mantém os 4 canais juntados e ouvindo", async () => {
    await montar(true);
    const tempoReal = h.tempoReal!;
    for (const nome of CANAIS_SEGUIDOR) {
      expect(tempoReal.juntados(nome)).toHaveLength(1);
    }

    await mudarVisibilidade("hidden");
    await mudarVisibilidade("visible");
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    for (const nome of CANAIS_SEGUIDOR) {
      expect(tempoReal.juntados(nome)).toHaveLength(1);
    }

    // Drena eventual recarga da reabertura antes de medir o evento novo.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    atualizar.mockClear();

    await act(async () => {
      tempoReal.emitir("marketplace_orders");
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(atualizar).toHaveBeenCalledTimes(1);

    // Borda: esconder de novo antes de confirmarSaidas não abre canal escondido.
    await mudarVisibilidade("hidden");
    await mudarVisibilidade("visible");
    await mudarVisibilidade("hidden");
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    for (const nome of CANAIS_SEGUIDOR) {
      expect(tempoReal.juntados(nome)).toHaveLength(0);
    }
  });

  it("seguidora: queda e reconexão do canal com a aba visível ressincroniza o painel", async () => {
    await montar(true);
    const tempoReal = h.tempoReal!;

    // Primeira confirmação SUBSCRIBED já rodou na montagem: não dispara recarga.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(atualizar).toHaveBeenCalledTimes(0);

    // Canal cai e volta com a aba visível: precisa disparar ressincronização.
    await act(async () => {
      tempoReal.simularStatus("admin-dashboard-orders-painel", "CHANNEL_ERROR");
      tempoReal.simularStatus("admin-dashboard-orders-painel", "SUBSCRIBED");
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(atualizar).toHaveBeenCalledTimes(1);
  });

  it("líder: desativar e reativar antes de confirmarSaidas volta com os 4 canais juntados e ouvindo", async () => {
    h.lider = true;
    const definirAtiva = await montar(true);
    const tempoReal = h.tempoReal!;
    for (const nome of CANAIS_LIDER) {
      expect(tempoReal.juntados(nome)).toHaveLength(1);
    }

    await definirAtiva(false);
    await definirAtiva(true);
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    for (const nome of CANAIS_LIDER) {
      expect(tempoReal.juntados(nome)).toHaveLength(1);
    }

    atualizar.mockClear();
    await act(async () => {
      tempoReal.emitir("produtos");
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(atualizar).toHaveBeenCalledTimes(1);

    // Borda: desativar -> reativar -> desativar antes de confirmar não vaza canal.
    await definirAtiva(false);
    await definirAtiva(true);
    await definirAtiva(false);
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    for (const nome of CANAIS_LIDER) {
      expect(tempoReal.juntados(nome)).toHaveLength(0);
    }
  });
});
