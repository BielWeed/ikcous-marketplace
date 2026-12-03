// @vitest-environment jsdom
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  isAdmin: true,
  rpc: vi.fn(),
  getSession: vi.fn(),
  initVault: vi.fn(),
  getById: vi.fn(),
  put: vi.fn(),
  deleteById: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: h.isAdmin }),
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

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: () => h.initVault(),
  },
}));

import { clearAnalyticsCache, useAnalytics } from "@/hooks/useAnalytics";
import { limparCachesDeAdmin } from "@/utils/admin_cache";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Pendente<T = unknown> {
  promessa: Promise<T>;
  resolver: (valor: T) => void;
}

function criarPendente<T = unknown>(): Pendente<T> {
  let resolver!: (valor: T) => void;
  const promessa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const RESUMO_A = {
  today: { revenue: 100, count: 2, pending: 0, revenueTrend: 0, countTrend: 0 },
  month: { revenue: 900, count: 9, revenueTrend: 0, countTrend: 0 },
  executive: {
    totalRevenue: 9999,
    totalOrders: 50,
    revenueTrend: 0,
    ordersTrend: 0,
    avgTicket: 200,
    avgTicketTrend: 0,
    activeCustomers: 10,
    activeCustomersTrend: 0,
  },
  revenueHistory: [],
  topProducts: [],
  inventoryAlerts: 0,
};

const CATEGORIAS_A = [{ name: "Calcados", value: 450 }];

const soltar = () => new Promise((resolve) => setTimeout(resolve, 15));

describe("useAnalytics — isolamento de sessão, DataVault e não-admin (L19a)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let analytics: ReturnType<typeof useAnalytics>;

  function Sonda() {
    const atual = useAnalytics();
    useEffect(() => {
      analytics = atual;
    });
    return null;
  }

  async function renderizar() {
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  beforeEach(() => {
    h.isAdmin = true;
    limparCachesDeAdmin();
    clearAnalyticsCache();
    h.rpc.mockReset();
    h.getSession.mockReset().mockResolvedValue({
      data: { session: { user: { id: "admin-A" } } },
    });
    h.initVault.mockReset().mockImplementation(async () => ({
      getById: h.getById,
      put: h.put,
      deleteById: h.deleteById,
      clear: h.clear,
    }));
    h.getById.mockReset().mockResolvedValue(null);
    h.put.mockReset().mockResolvedValue(undefined);
    h.deleteById.mockReset().mockResolvedValue(undefined);
    h.clear.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    limparCachesDeAdmin();
    clearAnalyticsCache();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("limparCachesDeAdmin zera stats/categorias/range e NÃO dispara releitura automática de resumo em voo", async () => {
    await renderizar();

    // 1) Semeia categorias e verifica que limparCachesDeAdmin limpa o cache e o range.
    h.rpc.mockResolvedValueOnce({ data: CATEGORIAS_A, error: null });
    await act(async () => {
      await analytics.fetchCategoryAnalytics("2026-01-01", "2026-01-31", false);
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);

    limparCachesDeAdmin();

    // Próxima chamada para o MESMO intervalo tem de buscar no banco (cache + range zerados).
    h.rpc.mockResolvedValueOnce({ data: CATEGORIAS_A, error: null });
    await act(async () => {
      await analytics.fetchCategoryAnalytics("2026-01-01", "2026-01-31", false);
    });
    expect(h.rpc).toHaveBeenCalledTimes(2);

    // 2) Resumo executivo em voo durante limparCachesDeAdmin(): descarta e NÃO relê.
    h.rpc.mockClear();
    const consultaEmVoo = criarPendente<{ data: unknown; error: null }>();
    h.rpc.mockReturnValueOnce(consultaEmVoo.promessa);

    let chamada!: Promise<unknown>;
    await act(async () => {
      chamada = analytics.fetchExecutiveSummary(false);
      await soltar();
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);

    limparCachesDeAdmin();

    await act(async () => {
      consultaEmVoo.resolver({ data: RESUMO_A, error: null });
      await chamada;
      await soltar();
    });

    // Não disparou segunda RPC (diferente de clearAnalyticsCache) e não populou stats.
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(analytics.stats).toBeNull();
  });

  it("controle: clearAnalyticsCache continua disparando releitura automática do resumo em voo", async () => {
    await renderizar();
    const consulta1 = criarPendente<{ data: unknown; error: null }>();
    h.rpc
      .mockReturnValueOnce(consulta1.promessa)
      .mockResolvedValueOnce({ data: RESUMO_A, error: null });

    let chamada!: Promise<unknown>;
    await act(async () => {
      chamada = analytics.fetchExecutiveSummary(false);
      await soltar();
    });
    clearAnalyticsCache();

    await act(async () => {
      consulta1.resolver({
        data: { executive: { totalRevenue: 1 } },
        error: null,
      });
      await chamada;
    });
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(analytics.stats).toEqual(RESUMO_A);
  });

  it("hidratação atrasada do DataVault que resolve após limparCachesDeAdmin é descartada", async () => {
    const leituraStats = criarPendente<unknown>();
    const leituraCat = criarPendente<unknown>();
    h.getById.mockImplementation((_store: string, id: string) =>
      id === "admin_dashboard_stats"
        ? leituraStats.promessa
        : leituraCat.promessa,
    );

    const eventosStats = vi.fn();
    const eventosCat = vi.fn();
    window.addEventListener("ikcous-admin-stats-updated", eventosStats);
    window.addEventListener("ikcous-admin-category-updated", eventosCat);

    try {
      await renderizar();
      await vi.waitFor(() =>
        expect(h.getById).toHaveBeenCalledWith(
          "store_config",
          "admin_dashboard_stats",
        ),
      );

      // Logout síncrono antes de o IndexedDB responder (e antes do delete assíncrono).
      limparCachesDeAdmin();

      await act(async () => {
        leituraStats.resolver({ id: "admin_dashboard_stats", data: RESUMO_A });
        leituraCat.resolver({ id: "admin_category_data", data: CATEGORIAS_A });
        await soltar();
      });

      expect(analytics.stats).toBeNull();
      expect(analytics.categoryData).toBeNull();
      expect(eventosStats).not.toHaveBeenCalled();
      expect(eventosCat).not.toHaveBeenCalled();

      // Remontar também não vê nada em memória.
      act(() => raiz.unmount());
      raiz = createRoot(hospedeiro);
      h.getById.mockResolvedValue(null);
      await renderizar();
      expect(analytics.stats).toBeNull();
      expect(analytics.categoryData).toBeNull();
    } finally {
      window.removeEventListener("ikcous-admin-stats-updated", eventosStats);
      window.removeEventListener("ikcous-admin-category-updated", eventosCat);
    }
  });

  it("não-admin é bloqueado em fetchCategoryAnalytics, fetchRetentionAnalytics e DataVault, e zera estado local ao perder cargo", async () => {
    // Primeiro como admin: popula stats e categoryData locais.
    h.rpc
      .mockResolvedValueOnce({ data: RESUMO_A, error: null })
      .mockResolvedValueOnce({ data: CATEGORIAS_A, error: null });
    await renderizar();
    await act(async () => {
      await analytics.fetchExecutiveSummary(true);
      await analytics.fetchCategoryAnalytics("2026-01-01", "2026-01-31", true);
    });
    expect(analytics.stats).toEqual(RESUMO_A);
    expect(analytics.categoryData).toEqual(CATEGORIAS_A);

    // Perde o cargo com a instância ainda montada: stats e categoryData locais devem zerar.
    h.isAdmin = false;
    await renderizar();
    expect(analytics.stats).toBeNull();
    expect(analytics.categoryData).toBeNull();

    h.rpc.mockClear();
    h.getSession.mockClear();
    h.getById.mockClear();

    let resCat: unknown = "nao-chamou";
    let resRet: unknown = "nao-chamou";
    await act(async () => {
      resCat = await analytics.fetchCategoryAnalytics(
        "2026-01-01",
        "2026-01-31",
        false,
      );
      resRet = await analytics.fetchRetentionAnalytics();
    });
    expect(resCat).toBeNull();
    expect(resRet).toBeNull();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.getSession).not.toHaveBeenCalled();

    // Nova montagem já como não-admin: não hidrata do DataVault e nasce zerada.
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    h.getById.mockResolvedValue({
      id: "admin_dashboard_stats",
      data: RESUMO_A,
    });
    await renderizar();
    await soltar();
    expect(h.getById).not.toHaveBeenCalled();
    expect(analytics.stats).toBeNull();
    expect(analytics.categoryData).toBeNull();
  });

  it("vault.put é descartado após limparCachesDeAdmin() mesmo sem esquecerCofreDeQuemSaiu(true)", async () => {
    await renderizar();

    // 1) Resumo direto em voo -> limparCachesDeAdmin() sem tocar geracaoDoCofre
    const pResumoDireto = criarPendente<{ data: unknown; error: null }>();
    h.rpc.mockReturnValueOnce(pResumoDireto.promessa);
    let prom!: Promise<unknown>;
    await act(async () => {
      prom = analytics.fetchExecutiveSummary(true);
      await soltar();
    });
    limparCachesDeAdmin();
    await act(async () => {
      pResumoDireto.resolver({ data: RESUMO_A, error: null });
      await prom;
      await soltar();
    });
    expect(h.put).not.toHaveBeenCalled();

    // 2) Categorias direto em voo -> limparCachesDeAdmin()
    const pCatDireto = criarPendente<{ data: unknown; error: null }>();
    h.rpc.mockReturnValueOnce(pCatDireto.promessa);
    await act(async () => {
      prom = analytics.fetchCategoryAnalytics("2026-01-01", "2026-01-31", true);
      await soltar();
    });
    limparCachesDeAdmin();
    await act(async () => {
      pCatDireto.resolver({ data: CATEGORIAS_A, error: null });
      await prom;
      await soltar();
    });
    expect(h.put).not.toHaveBeenCalled();

    // 3) Resumo e categorias em revalidação de fundo -> limparCachesDeAdmin()
    h.rpc
      .mockResolvedValueOnce({ data: RESUMO_A, error: null })
      .mockResolvedValueOnce({ data: CATEGORIAS_A, error: null });
    await act(async () => {
      await analytics.fetchExecutiveSummary(true);
      await analytics.fetchCategoryAnalytics("2026-01-01", "2026-01-31", true);
      await soltar();
    });
    h.put.mockClear();

    const agora = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(agora + 31_000);
    const pResumoBg = criarPendente<{ data: unknown; error: null }>();
    const pCatBg = criarPendente<{ data: unknown; error: null }>();
    h.rpc
      .mockReturnValueOnce(pResumoBg.promessa)
      .mockReturnValueOnce(pCatBg.promessa);

    await act(async () => {
      await analytics.fetchExecutiveSummary(false);
      await analytics.fetchCategoryAnalytics("2026-01-01", "2026-01-31", false);
      await soltar();
    });

    limparCachesDeAdmin();

    await act(async () => {
      pResumoBg.resolver({ data: RESUMO_A, error: null });
      pCatBg.resolver({ data: CATEGORIAS_A, error: null });
      await soltar();
    });

    expect(h.put).not.toHaveBeenCalled();

    // 4) RPC resolve ANTES da saída, mas DataVault.init() só resolve DEPOIS de
    //    limparCachesDeAdmin(): a guarda dentro do `.then` do vault.put descarta.
    const vaultAtrasado = criarPendente<{
      getById: typeof h.getById;
      put: typeof h.put;
      deleteById: typeof h.deleteById;
      clear: typeof h.clear;
    }>();
    h.rpc.mockResolvedValueOnce({ data: RESUMO_A, error: null });
    h.initVault.mockReturnValueOnce(vaultAtrasado.promessa);

    await act(async () => {
      await analytics.fetchExecutiveSummary(true);
    });
    expect(h.put).not.toHaveBeenCalled();

    limparCachesDeAdmin();

    await act(async () => {
      vaultAtrasado.resolver({
        getById: h.getById,
        put: h.put,
        deleteById: h.deleteById,
        clear: h.clear,
      });
      await soltar();
    });
    expect(h.put).not.toHaveBeenCalled();
  });

  it("clearAnalyticsCache disparado por mutação em voo pós-logout NÃO aciona releitura com closure antiga", async () => {
    await renderizar();
    const consultaEmVoo = criarPendente<{ data: unknown; error: null }>();
    h.rpc
      .mockReturnValueOnce(consultaEmVoo.promessa)
      .mockResolvedValueOnce({ data: RESUMO_A, error: null });

    let chamada!: Promise<unknown>;
    await act(async () => {
      chamada = analytics.fetchExecutiveSummary(false);
      await soltar();
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);

    // Logout seguido de clearAnalyticsCache() (ex.: mutação em voo de A) iguala
    // `ultimaChamadaExecutiva === ultimaChamadaExecutivaNaLimpeza`, mas
    // `geracaoAdmin` já avançou: NÃO pode disparar releitura automática.
    limparCachesDeAdmin();
    clearAnalyticsCache();

    await act(async () => {
      consultaEmVoo.resolver({ data: RESUMO_A, error: null });
      await chamada;
      await soltar();
    });

    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(analytics.stats).toBeNull();
  });
});
