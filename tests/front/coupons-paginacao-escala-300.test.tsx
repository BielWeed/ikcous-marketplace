// @vitest-environment jsdom
import { useCoupons } from "@/hooks/useCoupons";
import { cupomDoBanco } from "@/lib/cupom-do-banco";
import * as cache from "@/utils/admin_cache";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface ChamadaConsulta {
  ordens: Array<{ coluna: string; ascending: boolean }>;
  range: [number, number] | null;
}

type RespostaPagina = {
  data: Record<string, unknown>[] | null;
  error: unknown;
};

const h = vi.hoisted(() => ({
  chamadas: [] as ChamadaConsulta[],
  responder: vi.fn<(de: number, ate: number) => Promise<RespostaPagina>>(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => {
        const estado: ChamadaConsulta = { ordens: [], range: null };
        const builder = {
          order: (coluna: string, opts?: { ascending?: boolean }) => {
            estado.ordens.push({
              coluna,
              ascending: opts?.ascending ?? true,
            });
            return builder;
          },
          range: (de: number, ate: number) => {
            estado.range = [de, ate];
            h.chamadas.push(estado);
            return h.responder(de, ate);
          },
          // biome-ignore lint/suspicious/noThenProperty: duble thenable do PostgrestBuilder
          then: (
            onFulfilled?: (valor: RespostaPagina) => unknown,
            onRejected?: (motivo: unknown) => unknown,
          ) => {
            h.chamadas.push(estado);
            return h.responder(0, 999).then(onFulfilled, onRejected);
          },
        };
        return builder;
      },
    }),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function gerarCupons(quantidade: number, inicio = 1) {
  return Array.from({ length: quantidade }, (_, i) => {
    const numero = inicio + i;
    return {
      id: `cupom-${String(numero).padStart(5, "0")}`,
      code: `CUPOM${numero}`,
      type: "percentage",
      value: 10,
      min_purchase: null,
      usage_limit: null,
      usage_count: 0,
      valid_until: null,
      active: true,
      alcance: "codigo",
      created_at: "2026-12-01T12:00:00.000Z",
    };
  });
}

describe("Paginação defensiva de cupons (Escala 300)", () => {
  let raiz: Root;
  let host: HTMLDivElement;
  let hook: ReturnType<typeof useCoupons>;

  function Sonda() {
    const estado = useCoupons(false);
    useEffect(() => {
      hook = estado;
    });
    return null;
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    cache.limparCachesDeAdmin();
    h.chamadas.length = 0;
    h.responder.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
    await act(async () => {
      raiz.render(<Sonda />);
    });
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    cache.limparCachesDeAdmin();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("useCoupons busca todas as páginas (500 + 120 = 620 itens) com desempate por id", async () => {
    const base = gerarCupons(620);
    h.responder.mockImplementation(async (de, ate) => ({
      data: base.slice(de, ate + 1),
      error: null,
    }));

    await act(async () => {
      await hook.refreshCoupons();
    });

    expect(h.chamadas).toHaveLength(2);
    expect(h.chamadas[0]).toEqual({
      ordens: [
        { coluna: "created_at", ascending: false },
        { coluna: "id", ascending: false },
      ],
      range: [0, 499],
    });
    expect(h.chamadas[1]).toEqual({
      ordens: [
        { coluna: "created_at", ascending: false },
        { coluna: "id", ascending: false },
      ],
      range: [500, 999],
    });
    expect(hook.coupons).toHaveLength(620);
    expect(hook.coupons[0].id).toBe("cupom-00001");
    expect(hook.coupons[619].id).toBe("cupom-00620");
    expect(cache.cachedCouponsData).toHaveLength(620);
    expect(hook.erroDaListagem).toBeNull();
  });

  it("useCoupons deduplica por id quando um cupom desloca entre páginas", async () => {
    const pagina1 = gerarCupons(500, 1);
    const pagina2 = [
      pagina1[499], // deslocou da página 1 para a página 2 entre requisições
      ...gerarCupons(120, 501),
    ];
    h.responder
      .mockResolvedValueOnce({ data: pagina1, error: null })
      .mockResolvedValueOnce({ data: pagina2, error: null });

    await act(async () => {
      await hook.refreshCoupons();
    });

    expect(h.chamadas).toHaveLength(2);
    expect(hook.coupons).toHaveLength(620);
    const ids = hook.coupons.map((c) => c.id);
    expect(new Set(ids).size).toBe(620);
    expect(cache.cachedCouponsData).toHaveLength(620);
  });

  it("useCoupons para no teto defensivo de MAX_PAGINAS (20 páginas = 10.000 itens) sem loop infinito", async () => {
    h.responder.mockImplementation(async (de) => ({
      data: gerarCupons(500, de + 1),
      error: null,
    }));

    await act(async () => {
      await hook.refreshCoupons();
    });

    expect(h.chamadas).toHaveLength(20);
    expect(h.chamadas[0].range).toEqual([0, 499]);
    expect(h.chamadas[19].range).toEqual([9500, 9999]);
    expect(hook.coupons).toHaveLength(10_000);
    expect(cache.cachedCouponsData).toHaveLength(10_000);
  });

  it("useCoupons propaga erro na página 2 sem gravar lista parcial truncada no cache", async () => {
    const pagina1 = gerarCupons(500, 1);
    h.responder
      .mockResolvedValueOnce({ data: pagina1, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: "500", message: "falha na pagina 2" },
      });

    await act(async () => {
      await hook.refreshCoupons();
    });

    expect(h.chamadas).toHaveLength(2);
    expect(hook.coupons).toEqual([]);
    expect(cache.cachedCouponsData).toBeNull();
    expect(hook.erroDaListagem).toContain(
      "Não conseguimos carregar os cupons agora.",
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("useCoupons preserva cache anterior válido quando a página 2 falha", async () => {
    const anterior = [
      cupomDoBanco({
        id: "cupom-previo",
        code: "PREVIO10",
        type: "fixed",
        value: 10,
        usage_count: 0,
        active: true,
      }),
    ];
    cache.setCachedCouponsData(anterior);

    h.responder
      .mockResolvedValueOnce({ data: gerarCupons(500, 1), error: null })
      .mockRejectedValueOnce(new Error("queda na pagina 2"));

    await act(async () => {
      await hook.refreshCoupons();
    });

    expect(cache.cachedCouponsData).toEqual(anterior);
    expect(hook.erroDaListagem).not.toBeNull();
  });

  it("admin_cache.prefetchCouponsData pagina 500 + 120 itens com desempate e deduplicação", async () => {
    const pagina1 = gerarCupons(500, 1);
    const pagina2 = [pagina1[499], ...gerarCupons(120, 501)];
    h.responder
      .mockResolvedValueOnce({ data: pagina1, error: null })
      .mockResolvedValueOnce({ data: pagina2, error: null });

    await cache.prefetchCouponsData();

    expect(h.chamadas).toHaveLength(2);
    expect(h.chamadas[0]).toEqual({
      ordens: [
        { coluna: "created_at", ascending: false },
        { coluna: "id", ascending: false },
      ],
      range: [0, 499],
    });
    expect(h.chamadas[1]).toEqual({
      ordens: [
        { coluna: "created_at", ascending: false },
        { coluna: "id", ascending: false },
      ],
      range: [500, 999],
    });
    expect(cache.cachedCouponsData).toHaveLength(620);
    expect(cache.cachedCouponsData?.[619].id).toBe("cupom-00620");
  });

  it("admin_cache.prefetchCouponsData não grava lista parcial no cache quando a página 2 falha", async () => {
    h.responder
      .mockResolvedValueOnce({ data: gerarCupons(500, 1), error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: "500", message: "falha prefetch pagina 2" },
      });

    await cache.prefetchCouponsData();

    expect(h.chamadas).toHaveLength(2);
    expect(cache.cachedCouponsData).toBeNull();
  });

  it("admin_cache.prefetchCouponsData para no teto defensivo de 20 páginas", async () => {
    h.responder.mockImplementation(async (de) => ({
      data: gerarCupons(500, de + 1),
      error: null,
    }));

    await cache.prefetchCouponsData();

    expect(h.chamadas).toHaveLength(20);
    expect(cache.cachedCouponsData).toHaveLength(10_000);
  });

  it("limparCachesDeAdmin em voo interrompe paginação antes da página 2", async () => {
    let resolverPagina1!: (valor: RespostaPagina) => void;
    const p1 = new Promise<RespostaPagina>((resolve) => {
      resolverPagina1 = resolve;
    });
    h.responder
      .mockReturnValueOnce(p1)
      .mockResolvedValueOnce({ data: gerarCupons(10, 501), error: null });

    const promessa = cache.prefetchCouponsData();
    cache.limparCachesDeAdmin();
    resolverPagina1({ data: gerarCupons(500, 1), error: null });
    await promessa;

    expect(h.chamadas).toHaveLength(1);
    expect(cache.cachedCouponsData).toBeNull();
  });

  it("desmontar com página 1 em voo interrompe antes da página 2 e suprime toast tardio na rejeição", async () => {
    let resolverPagina1!: (valor: RespostaPagina) => void;
    let rejeitarPagina1!: (motivo: unknown) => void;
    const p1Resolve = new Promise<RespostaPagina>((resolve) => {
      resolverPagina1 = resolve;
    });
    const p1Reject = new Promise<RespostaPagina>((_resolve, reject) => {
      rejeitarPagina1 = reject;
    });

    h.responder
      .mockReturnValueOnce(p1Resolve)
      .mockResolvedValueOnce({ data: gerarCupons(10, 501), error: null });

    let leitura1!: Promise<void>;
    await act(async () => {
      leitura1 = hook.refreshCoupons();
    });
    act(() => raiz.unmount());
    await act(async () => {
      resolverPagina1({ data: gerarCupons(500, 1), error: null });
      await leitura1;
    });

    expect(h.chamadas).toHaveLength(1);
    expect(cache.cachedCouponsData).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();

    // Remonta e valida também o caminho de rejeição após unmount
    h.chamadas.length = 0;
    h.responder.mockReset().mockReturnValueOnce(p1Reject);
    raiz = createRoot(host);
    await act(async () => {
      raiz.render(<Sonda />);
    });

    let leitura2!: Promise<void>;
    await act(async () => {
      leitura2 = hook.refreshCoupons();
    });
    act(() => raiz.unmount());
    await act(async () => {
      rejeitarPagina1(new Error("rede caiu após unmount"));
      await leitura2;
    });

    expect(toast.error).not.toHaveBeenCalled();
  });

  it("limparCachesDeAdmin com página 1 em voo suprime toast.error se a página 1 rejeitar", async () => {
    let rejeitarPagina1!: (motivo: unknown) => void;
    const p1 = new Promise<RespostaPagina>((_resolve, reject) => {
      rejeitarPagina1 = reject;
    });
    h.responder.mockReturnValueOnce(p1);

    let leitura!: Promise<void>;
    await act(async () => {
      leitura = hook.refreshCoupons();
    });
    cache.limparCachesDeAdmin();
    await act(async () => {
      rejeitarPagina1(new Error("sessão encerrada"));
      await leitura;
    });

    expect(toast.error).not.toHaveBeenCalled();
    expect(hook.erroDaListagem).toBeNull();
  });

  it("aguardarComPrazo vencendo aos 12 s interrompe lerCuponsEmPaginas antes da página 2", async () => {
    vi.useFakeTimers();
    let resolverPagina1!: (valor: RespostaPagina) => void;
    const p1 = new Promise<RespostaPagina>((resolve) => {
      resolverPagina1 = resolve;
    });
    h.responder
      .mockReturnValueOnce(p1)
      .mockResolvedValueOnce({ data: gerarCupons(10, 501), error: null });

    let leitura!: Promise<void>;
    await act(async () => {
      leitura = hook.refreshCoupons();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
      await leitura;
    });

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(hook.erroDaListagem).not.toBeNull();

    // Página 1 resolve tarde (500 itens): encerrado = true impede página 2
    await act(async () => {
      resolverPagina1({ data: gerarCupons(500, 1), error: null });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(h.chamadas).toHaveLength(1);
    expect(cache.cachedCouponsData).toBeNull();
  });

  it("nova chamada refreshCoupons() interrompe a paginação da rodada anterior antes da página 2", async () => {
    let resolverAntiga!: (valor: RespostaPagina) => void;
    const pAntiga = new Promise<RespostaPagina>((resolve) => {
      resolverAntiga = resolve;
    });
    const cupomAtual = gerarCupons(1, 900);
    h.responder
      .mockReturnValueOnce(pAntiga)
      .mockResolvedValueOnce({ data: cupomAtual, error: null })
      .mockResolvedValueOnce({ data: gerarCupons(10, 501), error: null });

    let rodadaAntiga!: Promise<void>;
    await act(async () => {
      rodadaAntiga = hook.refreshCoupons();
    });
    await act(async () => {
      await hook.refreshCoupons();
    });
    await act(async () => {
      resolverAntiga({ data: gerarCupons(500, 1), error: null });
      await rodadaAntiga;
    });

    expect(h.chamadas).toHaveLength(2);
    expect(hook.coupons).toHaveLength(1);
    expect(hook.coupons[0].id).toBe("cupom-00900");
    expect(cache.cachedCouponsData).toHaveLength(1);
    expect(cache.cachedCouponsData?.[0].id).toBe("cupom-00900");
  });

  it("duas chamadas concorrentes a prefetchCouponsData na mesma geração compartilham leitura e nova após limparCachesDeAdmin inicia outra", async () => {
    let resolverPagina1!: (valor: RespostaPagina) => void;
    const p1 = new Promise<RespostaPagina>((resolve) => {
      resolverPagina1 = resolve;
    });
    const cupomPosLimpeza = gerarCupons(1, 777);
    h.responder
      .mockReturnValueOnce(p1)
      .mockResolvedValueOnce({ data: gerarCupons(120, 501), error: null })
      .mockResolvedValueOnce({ data: cupomPosLimpeza, error: null });

    const promessaA = cache.prefetchCouponsData();
    const promessaB = cache.prefetchCouponsData();

    expect(promessaB).toBe(promessaA);
    expect(h.chamadas).toHaveLength(1);

    resolverPagina1({ data: gerarCupons(500, 1), error: null });
    await Promise.all([promessaA, promessaB]);

    expect(h.chamadas).toHaveLength(2);
    expect(cache.cachedCouponsData).toHaveLength(620);

    cache.limparCachesDeAdmin();
    await cache.prefetchCouponsData();

    expect(h.chamadas).toHaveLength(3);
    expect(cache.cachedCouponsData).toHaveLength(1);
    expect(cache.cachedCouponsData?.[0].id).toBe("cupom-00777");
  });
});
