// @vitest-environment jsdom
//
// TREM 8 (Peça 4):
// `INICIO_HISTORICO_CATEGORIAS` e `fimDoDiaUtcCategorias()` estabilizam a
// `rangeKey` de `get_category_analytics` ao longo do mesmo dia UTC (sem
// arredondar para trás, pois o SQL filtra `o.created_at <= end_date`), e
// `clearAnalyticsCache()` zera também `cachedCategoryRange`.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => h.rpc(...args),
    auth: {
      getSession: () => h.getSession(),
      refreshSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true }),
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

describe("useAnalytics — intervalo estável de categorias e limpeza do range", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T14:00:00.000Z"));
    h.rpc.mockReset().mockResolvedValue({
      data: [{ category: "Geral", total: 100 }],
      error: null,
    });
    h.getSession.mockResolvedValue({
      data: { session: { access_token: "tok" } },
    });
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
  });

  it("fimDoDiaUtcCategorias retorna o fim do dia UTC atual sem nunca arredondar para trás", async () => {
    const { INICIO_HISTORICO_CATEGORIAS, fimDoDiaUtcCategorias } = await import(
      "@/hooks/useAnalytics"
    );

    expect(INICIO_HISTORICO_CATEGORIAS).toBe("2020-01-01T00:00:00.000Z");
    expect(fimDoDiaUtcCategorias()).toBe("2026-12-02T23:59:59.999Z");

    vi.setSystemTime(new Date("2026-12-02T23:59:59.998Z"));
    const fim = fimDoDiaUtcCategorias();
    expect(fim).toBe("2026-12-02T23:59:59.999Z");
    expect(new Date(fim).getTime()).toBeGreaterThanOrEqual(Date.now());
  });

  it("reaproveita o cache de categorias no mesmo dia UTC em segundos diferentes", async () => {
    const {
      useAnalytics,
      INICIO_HISTORICO_CATEGORIAS,
      fimDoDiaUtcCategorias,
      clearAnalyticsCache,
    } = await import("@/hooks/useAnalytics");
    clearAnalyticsCache();

    let api!: ReturnType<typeof useAnalytics>;
    function Sonda() {
      const a = useAnalytics();
      useEffect(() => {
        api = a;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });

    await act(async () => {
      await api.fetchCategoryAnalytics(
        INICIO_HISTORICO_CATEGORIAS,
        fimDoDiaUtcCategorias(),
        false,
      );
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-12-02T14:00:10.000Z"));
    await act(async () => {
      await api.fetchCategoryAnalytics(
        INICIO_HISTORICO_CATEGORIAS,
        fimDoDiaUtcCategorias(),
        false,
      );
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it("clearAnalyticsCache zera cachedCategoryRange e força nova RPC mesmo para o mesmo intervalo", async () => {
    const {
      useAnalytics,
      INICIO_HISTORICO_CATEGORIAS,
      fimDoDiaUtcCategorias,
      clearAnalyticsCache,
    } = await import("@/hooks/useAnalytics");
    clearAnalyticsCache();

    let api!: ReturnType<typeof useAnalytics>;
    function Sonda() {
      const a = useAnalytics();
      useEffect(() => {
        api = a;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });

    const fim = fimDoDiaUtcCategorias();
    await act(async () => {
      await api.fetchCategoryAnalytics(INICIO_HISTORICO_CATEGORIAS, fim, false);
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);

    clearAnalyticsCache();

    await act(async () => {
      await api.fetchCategoryAnalytics(INICIO_HISTORICO_CATEGORIAS, fim, false);
    });
    expect(h.rpc).toHaveBeenCalledTimes(2);
  });
});
