// @vitest-environment jsdom
//
// `useBanners` (vitrine, `!adminMode`): a releitura periódica usa `setTimeout`
// recursivo em vez de `setInterval` fixo, com:
//  - recuo exponencial em erros consecutivos: 60s -> 120s -> 240s -> 300s (teto);
//  - reset para 60s assim que um `fetchBanners()` voltar a ter sucesso ou no
//    evento `online` da janela;
//  - pausa quando `navigator.onLine === false` (0 consultas offline) e retomada
//    limpa no evento `online`, sem vazar timers nem ouvintes ao desmontar.
import type { Banner } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  banners: [] as Banner[],
  pedir: vi.fn<() => Promise<Banner[]>>(),
}));

vi.mock("@/lib/banners-da-vitrine", () => ({
  acompanharBannersDoRealtime: vi.fn(),
  bannersEmCache: () => h.banners,
  horaDaUltimaConsultaDeBanners: () => Date.now(),
  consultaDeBannersEmVoo: () => null,
  geracaoDasMutacoesDeBanners: () => 0,
  gravarBannersLocais: vi.fn(),
  pedirBanners: h.pedir,
  semearBannersDoCofre: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: false }) }));
vi.mock("@/hooks/useDataVault", () => ({
  useSyncListener: vi.fn(),
}));
vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: async () => ({
      getAll: async () => [],
      getAllOrThrow: async () => h.banners,
    }),
  },
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { useBanners } from "@/hooks/useBanners";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("useBanners — backoff exponencial, reset e pausa offline na vitrine", () => {
  let raiz: Root;
  let alvo: HTMLDivElement;
  let refreshRef: (onlyActive?: boolean, force?: boolean) => Promise<void> =
    async () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    h.banners = [];
    h.pedir.mockReset();
    h.pedir.mockImplementation(async () => h.banners);
    alvo = document.createElement("div");
    document.body.appendChild(alvo);
    raiz = createRoot(alvo);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    alvo.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montar() {
    function Sonda() {
      const { refreshBanners } = useBanners(false);
      useEffect(() => {
        refreshRef = refreshBanners;
      }, [refreshBanners]);
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("recua exponencialmente em erros consecutivos (60s -> 120s -> 240s -> 300s) e mantém teto de 5 min", async () => {
    h.pedir.mockRejectedValue(new Error("falha temporária"));

    await montar();
    expect(h.pedir).toHaveBeenCalledTimes(0);

    // 1ª releitura: 60s
    await avancar(59_999);
    expect(h.pedir).toHaveBeenCalledTimes(0);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(1);

    // 2ª releitura após 1 erro: 120s
    await avancar(119_999);
    expect(h.pedir).toHaveBeenCalledTimes(1);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(2);

    // 3ª releitura após 2 erros: 240s
    await avancar(239_999);
    expect(h.pedir).toHaveBeenCalledTimes(2);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(3);

    // 4ª releitura após 3 erros: 300s (teto de 5 min)
    await avancar(299_999);
    expect(h.pedir).toHaveBeenCalledTimes(3);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(4);

    // 5ª releitura após 4 erros: continua no teto de 300s (não sobe para 480s/600s)
    await avancar(299_999);
    expect(h.pedir).toHaveBeenCalledTimes(4);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(5);
  });

  it("volta para o intervalo base de 60s assim que uma releitura volta a ter sucesso", async () => {
    h.pedir
      .mockRejectedValueOnce(new Error("erro 1"))
      .mockRejectedValueOnce(new Error("erro 2"))
      .mockResolvedValue([]);

    await montar();

    // 1º erro em 60s -> espera 120s
    await avancar(60_000);
    expect(h.pedir).toHaveBeenCalledTimes(1);

    // 2º erro em +120s -> espera 240s
    await avancar(120_000);
    expect(h.pedir).toHaveBeenCalledTimes(2);

    // 3ª chamada em +240s sucede -> reseta backoff para 60s
    await avancar(240_000);
    expect(h.pedir).toHaveBeenCalledTimes(3);

    // Próxima chamada sai em exatamente 60s (não 240s nem 300s)
    await avancar(59_999);
    expect(h.pedir).toHaveBeenCalledTimes(3);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(4);
  });

  it("refreshBanners() bem-sucedido durante o backoff reseta e reagenda para 60s", async () => {
    h.pedir
      .mockRejectedValueOnce(new Error("erro 1"))
      .mockRejectedValueOnce(new Error("erro 2"))
      .mockResolvedValue([]);

    await montar();
    await avancar(60_000);
    await avancar(120_000);
    expect(h.pedir).toHaveBeenCalledTimes(2);

    // Em backoff de 240s, uma releitura bem-sucedida reseta imediatamente para 60s.
    await act(async () => {
      await refreshRef(false, true);
    });
    expect(h.pedir).toHaveBeenCalledTimes(3);

    await avancar(59_999);
    expect(h.pedir).toHaveBeenCalledTimes(3);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(4);
  });

  it("evento online da janela reseta backoff ativo de 240s para 60s", async () => {
    h.pedir
      .mockRejectedValueOnce(new Error("erro 1"))
      .mockRejectedValueOnce(new Error("erro 2"))
      .mockResolvedValue([]);

    await montar();
    await avancar(60_000);
    await avancar(120_000);
    expect(h.pedir).toHaveBeenCalledTimes(2);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    // Reagendado para 60s em vez de aguardar os 240s do backoff.
    await avancar(59_999);
    expect(h.pedir).toHaveBeenCalledTimes(2);
    await avancar(1);
    expect(h.pedir).toHaveBeenCalledTimes(3);
  });

  it("pausa quando navigator.onLine === false (no mount e ao cair) e retoma ao voltar online", async () => {
    const onLineSpy = vi
      .spyOn(window.navigator, "onLine", "get")
      .mockReturnValue(false);

    // Caso 1: já monta offline -> 0 timers de polling e 0 consultas em 5 min.
    await montar();
    expect(vi.getTimerCount()).toBe(0);
    await avancar(300_000);
    expect(h.pedir).toHaveBeenCalledTimes(0);

    // Volta online -> retoma polling no intervalo base de 60s.
    onLineSpy.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(vi.getTimerCount()).toBe(1);
    await avancar(60_000);
    expect(h.pedir).toHaveBeenCalledTimes(1);

    // Caso 2: cai para offline depois de montado -> cancela timer e silencia.
    onLineSpy.mockReturnValue(false);
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(vi.getTimerCount()).toBe(0);
    await avancar(300_000);
    expect(h.pedir).toHaveBeenCalledTimes(1);

    // Caso 3: volta online com a aba oculta -> mantém 0 timers até a aba ficar visível.
    const visSpy = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    onLineSpy.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(vi.getTimerCount()).toBe(0);
    await avancar(120_000);
    expect(h.pedir).toHaveBeenCalledTimes(1);

    // Ao voltar a ficar visível, arma 1 timer de 60s.
    visSpy.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(vi.getTimerCount()).toBe(1);
    await avancar(60_000);
    expect(h.pedir).toHaveBeenCalledTimes(2);
  });

  it("não dispara consulta quando navigator.onLine vira false mesmo sem evento offline explícito", async () => {
    const onLineSpy = vi
      .spyOn(window.navigator, "onLine", "get")
      .mockReturnValue(true);

    await montar();
    onLineSpy.mockReturnValue(false);

    await avancar(180_000);
    expect(h.pedir).toHaveBeenCalledTimes(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("desmontar durante uma consulta em voo remove listeners e não agenda novo timer quando a promessa resolve tarde", async () => {
    let resolverTarde!: (valor: Banner[]) => void;
    h.pedir.mockImplementationOnce(
      () =>
        new Promise<Banner[]>((resolve) => {
          resolverTarde = resolve;
        }),
    );

    const addWin = vi.spyOn(window, "addEventListener");
    const remWin = vi.spyOn(window, "removeEventListener");

    await montar();
    const onlineListeners = addWin.mock.calls
      .filter(([ev]) => ev === "online")
      .map(([, fn]) => fn);
    const offlineListeners = addWin.mock.calls
      .filter(([ev]) => ev === "offline")
      .map(([, fn]) => fn);
    expect(onlineListeners.length).toBeGreaterThanOrEqual(1);
    expect(offlineListeners.length).toBeGreaterThanOrEqual(1);

    // Tick de 60s dispara o fetch que fica pendente em voo.
    await avancar(60_000);
    expect(h.pedir).toHaveBeenCalledTimes(1);

    // Desmonta antes de o fetch resolver.
    await act(async () => {
      raiz.unmount();
    });

    for (const fn of onlineListeners) {
      expect(
        remWin.mock.calls.some(([ev, hfn]) => ev === "online" && hfn === fn),
      ).toBe(true);
    }
    for (const fn of offlineListeners) {
      expect(
        remWin.mock.calls.some(([ev, hfn]) => ev === "offline" && hfn === fn),
      ).toBe(true);
    }

    // Promessa pendente resolve depois do unmount: não pode armar timer novo.
    await act(async () => {
      resolverTarde([]);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(vi.getTimerCount()).toBe(0);

    await avancar(300_000);
    expect(h.pedir).toHaveBeenCalledTimes(1);
  });
});
