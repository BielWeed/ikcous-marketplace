// @vitest-environment jsdom
//
// TREM 8 (Peça 4):
// 1) `useCrmVisao`: quando invalidado durante uma consulta em voo com tela
//    ativa (`!cancelada`), não fica travado em `{ visao: null, carregando: false }`
//    e reagenda 1x para buscar os dados novos;
// 2) `useCrmVisitas`: prazo contra rede pendurada (`aguardarComPrazo`), guarda
//    de `rodada` contra resposta lenta e limite de 12 períodos no cache;
// 3) `useDashboardClassico`: `isLoading` só desliga quando `leiturasEmVooRef === 0`.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string, args: unknown) => h.rpc(nome, args),
    channel: () => {
      const c: Record<string, unknown> = { on: () => c, subscribe: () => c };
      return c;
    },
    removeChannel: vi.fn(),
    auth: {
      getSession: () => h.getSession(),
      refreshSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    session: { user: { id: "adm-1" } },
    isAdmin: true,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getById: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const respostaVisao = (receita: number, pedidos: number) => ({
  data: { kpis: { receita, pedidos } },
  error: null,
});

const respostaVisitas = (visitas: number) => ({
  data: {
    contando_desde: "2026-09-01",
    visitas,
    canais: [{ canal: "direto", visitas }],
    previas: 0,
    periodo_completo: true,
  },
  error: null,
});

describe("useCrm — invalidação em voo, visitas com prazo/rodada/limite e loading do dashboard", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T15:00:00Z"));
    h.rpc.mockReset();
    h.getSession.mockResolvedValue({
      data: { session: { access_token: "tok" } },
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
    vi.spyOn(console, "error").mockImplementation(() => {});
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("useCrmVisao invalidado em voo com tela ativa reagenda 1x e exibe os números novos", async () => {
    let resolverPrimeira!: (v: unknown) => void;
    h.rpc
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolverPrimeira = resolve;
          }),
      )
      .mockResolvedValueOnce(respostaVisao(300, 2));

    const { useCrmVisao } = await import("@/hooks/useCrm");
    const { clearAnalyticsCache } = await import("@/hooks/useAnalytics");

    let ultimo!: ReturnType<typeof useCrmVisao>;
    function Sonda() {
      const v = useCrmVisao({ inicio: "2026-12-01", fim: "2026-12-02" }, true);
      useEffect(() => {
        ultimo = v;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(ultimo.carregando).toBe(true);

    // Invalidado enquanto a 1ª consulta ainda está em voo com tela ativa.
    clearAnalyticsCache();
    await act(async () => {
      resolverPrimeira(respostaVisao(500, 3));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(ultimo.carregando).toBe(false);
    expect(ultimo.visao?.kpis.receita).toBe(300);
    expect(ultimo.visao?.kpis.pedidos).toBe(2);
  });

  it("useCrmVisitas: rede pendurada estoura no prazo e libera nova leitura ao voltar", async () => {
    const { PRAZO_DA_CONSULTA_DO_PAINEL_MS } = await import(
      "@/lib/prazo-da-requisicao"
    );
    const { useCrmVisitas } = await import("@/hooks/useCrm");

    h.rpc.mockImplementation(() => new Promise(() => {}));

    let ultimo!: ReturnType<typeof useCrmVisitas>;
    function Sonda() {
      const v = useCrmVisitas(
        { inicio: "2026-11-01", fim: "2026-11-30" },
        true,
      );
      useEffect(() => {
        ultimo = v;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS + 1);
    });
    expect(ultimo.erro).toBe(true);

    // Após o prazo estourar, consultasEmVooRef voltou a 0 e voltar à aba (após 30s) relê.
    h.rpc.mockResolvedValue(respostaVisitas(77));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(ultimo.erro).toBe(false);
    expect(ultimo.visitas?.visitas).toBe(77);
  });

  it("useCrmVisitas: resposta lenta do mesmo período não sobrescreve leitura mais nova (rodada)", async () => {
    const { useCrmVisitas } = await import("@/hooks/useCrm");

    let resolverLenta!: (v: unknown) => void;
    h.rpc
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolverLenta = resolve;
          }),
      )
      .mockResolvedValueOnce(respostaVisitas(99));

    let ultimo!: ReturnType<typeof useCrmVisitas>;
    function Sonda() {
      const v = useCrmVisitas(
        { inicio: "2026-10-01", fim: "2026-10-31" },
        true,
      );
      useEffect(() => {
        ultimo = v;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    // Sincronizar dispara 2ª leitura do mesmo período antes da 1ª responder.
    act(() => {
      ultimo.atualizar();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(ultimo.visitas?.visitas).toBe(99);

    // 1ª leitura volta tarde com valor velho (11) — não pode sobrescrever 99.
    await act(async () => {
      resolverLenta(respostaVisitas(11));
    });
    // Força novo render (como ao sair e voltar para o período) para ler direto do cache.
    await act(async () => {
      raiz.render(<Sonda />);
    });
    expect(ultimo.visitas?.visitas).toBe(99);
  });

  it("useCrmVisitas: cache guarda no máximo 12 períodos e descarta o mais antigo", async () => {
    const { useCrmVisitas } = await import("@/hooks/useCrm");
    h.rpc.mockImplementation((_nome: string, args: { p_inicio: string }) =>
      Promise.resolve(respostaVisitas(Number(args.p_inicio.slice(-2)))),
    );

    function Sonda({ dia }: { dia: number }) {
      useCrmVisitas(
        {
          inicio: `2026-10-${String(dia).padStart(2, "0")}`,
          fim: "2026-11-11",
        },
        true,
      );
      return null;
    }

    for (let dia = 1; dia <= 13; dia++) {
      await act(async () => {
        raiz.render(<Sonda dia={dia} />);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
    }
    expect(h.rpc).toHaveBeenCalledTimes(13);

    // Dia 2 ainda está no cache (12 mais recentes); dia 1 foi despejado.
    await act(async () => {
      raiz.render(<Sonda dia={2} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(13);

    await act(async () => {
      raiz.render(<Sonda dia={1} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(14);
  });

  it("useDashboardClassico: carregando só desliga quando todas as leituras em voo terminam", async () => {
    let resolverResumo1!: (v: unknown) => void;
    let resolverCat1!: (v: unknown) => void;
    let resolverResumo2!: (v: unknown) => void;
    let resolverCat2!: (v: unknown) => void;

    h.rpc.mockImplementation((nome: string) => {
      if (nome === "get_admin_analytics_v2") {
        if (!resolverResumo1) {
          return new Promise((resolve) => {
            resolverResumo1 = resolve;
          });
        }
        return new Promise((resolve) => {
          resolverResumo2 = resolve;
        });
      }
      if (!resolverCat1) {
        return new Promise((resolve) => {
          resolverCat1 = resolve;
        });
      }
      return new Promise((resolve) => {
        resolverCat2 = resolve;
      });
    });

    const { useDashboardClassico } = await import("@/hooks/useCrm");
    let ultimo!: ReturnType<typeof useDashboardClassico>;
    function Sonda() {
      const d = useDashboardClassico(true);
      useEffect(() => {
        ultimo = d;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(ultimo.carregando).toBe(true);

    // Dispara 2ª leitura forçada enquanto a 1ª ainda está em voo.
    await act(async () => {
      void ultimo.carregar(true);
    });
    expect(ultimo.carregando).toBe(true);

    // A 1ª termina enquanto a 2ª ainda está em voo: carregando precisa continuar true.
    await act(async () => {
      resolverResumo1({
        data: {
          today: {},
          month: {},
          executive: {},
          revenueHistory: [],
          topProducts: [],
          inventoryAlerts: 0,
        },
        error: null,
      });
      resolverCat1({ data: [], error: null });
    });
    expect(ultimo.carregando).toBe(true);

    // Só quando a 2ª termina é que carregando vira false.
    await act(async () => {
      resolverResumo2({
        data: {
          today: {},
          month: {},
          executive: {},
          revenueHistory: [],
          topProducts: [],
          inventoryAlerts: 0,
        },
        error: null,
      });
      resolverCat2({ data: [], error: null });
    });
    expect(ultimo.carregando).toBe(false);
  });
});
