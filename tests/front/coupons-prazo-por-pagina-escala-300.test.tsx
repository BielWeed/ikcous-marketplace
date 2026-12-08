// @vitest-environment jsdom
import { useCoupons } from "@/hooks/useCoupons";
import { lerCuponsEmPaginas } from "@/lib/ler-cupons-em-paginas";
import * as cache from "@/utils/admin_cache";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type RespostaPagina = {
  data: Record<string, unknown>[] | null;
  error: unknown;
};

const h = vi.hoisted(() => ({
  faixas: [] as Array<[number, number]>,
  responder: vi.fn<(de: number, ate: number) => Promise<RespostaPagina>>(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => {
        const builder = {
          order: () => builder,
          range: (de: number, ate: number) => {
            h.faixas.push([de, ate]);
            return h.responder(de, ate);
          },
        };
        return builder;
      },
    }),
  },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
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

describe("Paginação de cupons — prazo de 12 s POR PÁGINA (Achado #1 / Escala 300)", () => {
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
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    cache.limparCachesDeAdmin();
    h.faixas.length = 0;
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

  it("3 páginas levando 6 s cada (= 18 s total > 12 s global, mas < 12 s/página) concluem com sucesso", async () => {
    const paginas = [
      gerarCupons(500, 1),
      gerarCupons(500, 501),
      gerarCupons(120, 1001),
    ];
    let indice = 0;
    h.responder.mockImplementation(
      () =>
        new Promise<RespostaPagina>((resolve) => {
          const dados = paginas[indice++];
          setTimeout(() => resolve({ data: dados, error: null }), 6_000);
        }),
    );

    let leitura!: Promise<void>;
    await act(async () => {
      leitura = hook.refreshCoupons();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(18_000);
      await leitura;
    });

    expect(h.faixas).toEqual([
      [0, 499],
      [500, 999],
      [1000, 1499],
    ]);
    expect(hook.coupons).toHaveLength(1_120);
    expect(hook.coupons[1_119]?.id).toBe("cupom-01120");
    expect(cache.cachedCouponsData).toHaveLength(1_120);
    expect(hook.erroDaListagem).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("página 1 travada vence exatamente aos 12 s e nunca chama página 2 mesmo resolvendo tarde", async () => {
    let resolverPagina1!: (valor: RespostaPagina) => void;
    h.responder
      .mockReturnValueOnce(
        new Promise<RespostaPagina>((resolve) => {
          resolverPagina1 = resolve;
        }),
      )
      .mockResolvedValueOnce({ data: gerarCupons(10, 501), error: null });

    const promessa = lerCuponsEmPaginas();
    let erroCapturado: unknown = null;
    void promessa.catch((erro) => {
      erroCapturado = erro;
    });

    await vi.advanceTimersByTimeAsync(11_999);
    expect(erroCapturado).toBeNull();

    await vi.advanceTimersByTimeAsync(1);
    expect(erroCapturado).toBeInstanceOf(Error);
    expect((erroCapturado as { code?: string }).code).toBe(
      "CONSULTA_SEM_RESPOSTA",
    );

    resolverPagina1({ data: gerarCupons(500, 1), error: null });
    await Promise.resolve();
    await Promise.resolve();

    expect(h.faixas).toEqual([[0, 499]]);
  });

  it("página 2 travada após página 1 de 6 s aborta aos 12 s da página 2 sem gravar lista parcial", async () => {
    h.responder
      .mockImplementationOnce(
        () =>
          new Promise<RespostaPagina>((resolve) => {
            setTimeout(
              () => resolve({ data: gerarCupons(500, 1), error: null }),
              6_000,
            );
          }),
      )
      .mockReturnValueOnce(new Promise<RespostaPagina>(() => {}))
      .mockResolvedValueOnce({ data: gerarCupons(10, 1001), error: null });

    let leitura!: Promise<void>;
    await act(async () => {
      leitura = hook.refreshCoupons();
    });

    // 6s da página 1 + 11.999ms da página 2 = ainda aguardando página 2.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(17_999);
    });
    expect(h.faixas).toHaveLength(2);
    expect(toast.error).not.toHaveBeenCalled();

    // +1ms -> completa 12s da página 2 e falha sem gravar os 500 parciais.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await leitura;
    });

    expect(h.faixas).toHaveLength(2);
    expect(hook.coupons).toEqual([]);
    expect(cache.cachedCouponsData).toBeNull();
    expect(hook.erroDaListagem).not.toBeNull();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("prefetchCouponsData também é protegido pelo prazo de 12 s por página e libera nova tentativa depois", async () => {
    h.responder
      .mockReturnValueOnce(new Promise<RespostaPagina>(() => {}))
      .mockResolvedValueOnce({ data: gerarCupons(3, 1), error: null });

    let concluiu = false;
    const primeira = cache.prefetchCouponsData().finally(() => {
      concluiu = true;
    });

    await vi.advanceTimersByTimeAsync(11_999);
    expect(concluiu).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await primeira;

    expect(concluiu).toBe(true);
    expect(cache.cachedCouponsData).toBeNull();

    // A vaga de prefetch em voo foi liberada: nova tentativa funciona normalmente.
    await cache.prefetchCouponsData();
    expect(cache.cachedCouponsData).toHaveLength(3);
  });
});
