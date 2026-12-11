// @vitest-environment jsdom
//
// Defeito 3 (useReviews): exclusão em tempo real (DELETE com replica identity
// default — só `old.id`, sem `product_id`) de uma avaliação FORA das 20
// carregadas na ficha do produto (quando `temMais === true`) precisa invalidar
// o resumo em cache e reler para atualizar nota média, contagem e barras —
// tanto na aba líder quanto na aba seguidora via BroadcastChannel — sem reler
// quando a lista local já é completa (`temMais` falso) nem quando `old.product_id`
// identifica outro produto.
import { act, useEffect, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estadoBc = vi.hoisted(() => ({
  ouvintes: [] as Array<(e: MessageEvent) => void>,
  enviadas: [] as unknown[],
}));

vi.hoisted(() => {
  class BroadcastChannelFalso {
    postMessage(mensagem: unknown): void {
      estadoBc.enviadas.push(mensagem);
    }
    addEventListener(tipo: string, ouvinte: (e: MessageEvent) => void): void {
      if (tipo === "message") estadoBc.ouvintes.push(ouvinte);
    }
    removeEventListener(
      tipo: string,
      ouvinte: (e: MessageEvent) => void,
    ): void {
      if (tipo === "message") {
        estadoBc.ouvintes = estadoBc.ouvintes.filter((o) => o !== ouvinte);
      }
    }
    close(): void {}
  }
  (globalThis as unknown as Record<string, unknown>).BroadcastChannel =
    BroadcastChannelFalso;
});

type OuvinteCanal = {
  evento: string;
  filtro?: string;
  cb: (payload: unknown) => void;
};

const h = vi.hoisted(() => ({
  isLeader: true,
  ouvintesCanal: [] as OuvinteCanal[],
  linhasPorProduto: new Map<string, Record<string, unknown>[]>(),
  porNotaPorProduto: new Map<string, number[]>(),
  leiturasDeLista: new Map<string, number>(),
  contagensPorProduto: new Map<string, number>(),
}));

function criarLocalStorageFake() {
  const mapa = new Map<string, string>();
  return {
    getItem: (k: string) => mapa.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mapa.set(k, v);
    },
    removeItem: (k: string) => {
      mapa.delete(k);
    },
    clear: () => mapa.clear(),
    key: (i: number) => [...mapa.keys()].at(i) ?? null,
    get length() {
      return mapa.size;
    },
  };
}

function criarAvaliacoes(productId: string, quantas: number) {
  return Array.from({ length: quantas }, (_, i) => ({
    id: `${productId}-rev-${i + 1}`,
    product_id: productId,
    user_id: `autor-${i + 1}`,
    rating: i === quantas - 1 ? 1 : 5,
    comment: `Avaliação ${i + 1}`,
    verified: true,
    status: "publicada",
    helpful: 0,
    created_at: "2026-12-10T10:00:00.000Z",
    merchant_reply: null,
    user: { nome_publico: `Cliente ${i + 1}`, avatar_url: null },
  }));
}

function publicarDelete(payload: {
  eventType: "DELETE";
  old: { id: string; product_id?: string };
}) {
  for (const ouvinte of h.ouvintesCanal) {
    if (ouvinte.evento !== "*" && ouvinte.evento !== "DELETE") continue;
    // Sem replica identity full, DELETE só casa com ouvinte sem filter por product_id.
    if (ouvinte.filtro) continue;
    ouvinte.cb(payload);
  }
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "cliente-1" }, isAdmin: false }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.isLeader }),
}));

vi.mock("@/utils/admin_cache", () => ({
  cachedReviewsData: null,
  setCachedReviewsData: vi.fn(),
  lerGeracaoDosCachesDeAdmin: () => 0,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: vi.fn(() => {
      const canal: Record<string, unknown> = {};
      canal.on = (
        _tipo: string,
        cfg: { event?: string; filter?: string },
        cb: (payload: unknown) => void,
      ) => {
        h.ouvintesCanal.push({
          evento: cfg.event ?? "*",
          filtro: cfg.filter,
          cb,
        });
        return canal;
      };
      canal.subscribe = (cb?: (status: string) => void) => {
        cb?.("SUBSCRIBED");
        return canal;
      };
      return canal;
    }),
    removeChannel: vi.fn(() => Promise.resolve()),
    from: vi.fn((tabela: string) => {
      let head = false;
      let productId = "";
      let rating = 0;
      let limite: number | undefined;
      const builder: Record<string, unknown> = {};
      builder.select = (_campos: string, opcoes?: { head?: boolean }) => {
        if (opcoes?.head) head = true;
        return builder;
      };
      builder.eq = (col: string, val: unknown) => {
        if (col === "product_id") productId = String(val);
        if (col === "rating") rating = Number(val);
        return builder;
      };
      builder.in = () => builder;
      builder.order = () => builder;
      builder.limit = (n: number) => {
        limite = n;
        return builder;
      };
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      builder.then = (resolve: (v: unknown) => unknown) => {
        if (tabela === "reviews" && head) {
          h.contagensPorProduto.set(
            productId,
            (h.contagensPorProduto.get(productId) ?? 0) + 1,
          );
          const barras = h.porNotaPorProduto.get(productId) ?? [0, 0, 0, 0, 0];
          return Promise.resolve({
            data: null,
            count: barras.at(rating - 1) ?? 0,
            error: null,
          }).then(resolve);
        }
        if (tabela === "reviews") {
          h.leiturasDeLista.set(
            productId,
            (h.leiturasDeLista.get(productId) ?? 0) + 1,
          );
          const todas = h.linhasPorProduto.get(productId) ?? [];
          const fatia = limite !== undefined ? todas.slice(0, limite) : todas;
          return Promise.resolve({ data: fatia, error: null }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return builder;
    }),
  },
}));

import { useReviews } from "@/hooks/useReviews";
import { esquecerAvaliacoesGuardadas } from "@/lib/cache-de-avaliacoes";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("useReviews — DELETE em tempo real fora das 20 carregadas invalida e atualiza o resumo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let api: ReturnType<typeof useReviews>;

  async function montar(productId: string) {
    function Sonda() {
      const r = useReviews();
      const rRef = useRef(r);
      rRef.current = r;
      useEffect(() => {
        api = r;
      });
      useEffect(() => {
        void rRef.current.getReviewsByProduct(productId);
        return rRef.current.subscribeToReviews(() => {
          void rRef.current.getReviewsByProduct(productId, {
            silencioso: true,
          });
        }, productId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
      for (let i = 0; i < 15; i++) await Promise.resolve();
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    esquecerAvaliacoesGuardadas();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.isLeader = true;
    h.ouvintesCanal = [];
    h.linhasPorProduto = new Map();
    h.porNotaPorProduto = new Map();
    h.leiturasDeLista = new Map();
    h.contagensPorProduto = new Map();
    estadoBc.ouvintes = [];
    estadoBc.enviadas = [];
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    esquecerAvaliacoesGuardadas();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("líder: DELETE da 25ª avaliação (fora das 20 carregadas) invalida o TTL e atualiza porNota ao vivo", async () => {
    const pid = "prod-del-fora-lider";
    h.linhasPorProduto.set(pid, criarAvaliacoes(pid, 25));
    h.porNotaPorProduto.set(pid, [1, 0, 0, 0, 24]);

    await montar(pid);
    expect(api.reviews).toHaveLength(20);
    expect(api.resumoDasAvaliacoes).toEqual({
      productId: pid,
      temMais: true,
      porNota: [1, 0, 0, 0, 24],
    });
    expect(h.contagensPorProduto.get(pid)).toBe(5);

    // Exclui no banco a avaliação #25 (nota 1), que NÃO está nas 20 carregadas.
    h.linhasPorProduto.set(
      pid,
      (h.linhasPorProduto.get(pid) ?? []).filter(
        (r) => r.id !== `${pid}-rev-25`,
      ),
    );
    h.porNotaPorProduto.set(pid, [0, 0, 0, 0, 24]);

    // Mesmo dentro dos 60 s de TTL, o DELETE deve invalidar o resumo e recontar.
    await act(async () => {
      vi.advanceTimersByTime(5_000);
      publicarDelete({ eventType: "DELETE", old: { id: `${pid}-rev-25` } });
      for (let i = 0; i < 15; i++) await Promise.resolve();
    });

    expect(h.contagensPorProduto.get(pid)).toBe(10);
    expect(api.resumoDasAvaliacoes).toEqual({
      productId: pid,
      temMais: true,
      porNota: [0, 0, 0, 0, 24],
    });
  });

  it("aba seguidora: repasse de DELETE fora das 20 carregadas invalida o resumo e atualiza porNota ao vivo", async () => {
    h.isLeader = false;
    const pid = "prod-del-fora-seguidora";
    h.linhasPorProduto.set(pid, criarAvaliacoes(pid, 25));
    h.porNotaPorProduto.set(pid, [1, 0, 0, 0, 24]);

    await montar(pid);
    expect(h.contagensPorProduto.get(pid)).toBe(5);
    expect(api.resumoDasAvaliacoes?.porNota).toEqual([1, 0, 0, 0, 24]);

    h.linhasPorProduto.set(
      pid,
      (h.linhasPorProduto.get(pid) ?? []).filter(
        (r) => r.id !== `${pid}-rev-25`,
      ),
    );
    h.porNotaPorProduto.set(pid, [0, 0, 0, 0, 24]);

    const [ouvinteBc] = estadoBc.ouvintes;
    expect(ouvinteBc).toBeDefined();

    await act(async () => {
      vi.advanceTimersByTime(5_000);
      ouvinteBc(
        new MessageEvent("message", {
          data: {
            type: "reviews_change",
            avaliacaoExcluidaId: `${pid}-rev-25`,
          },
        }),
      );
      for (let i = 0; i < 15; i++) await Promise.resolve();
    });

    expect(h.contagensPorProduto.get(pid)).toBe(10);
    expect(api.resumoDasAvaliacoes?.porNota).toEqual([0, 0, 0, 0, 24]);
  });

  it("controle: produto com até 20 avaliações (lista completa) não relê no banco para DELETE fora da lista", async () => {
    const pid = "prod-lista-completa";
    h.linhasPorProduto.set(pid, criarAvaliacoes(pid, 3));

    await montar(pid);
    expect(api.reviews).toHaveLength(3);
    expect(api.resumoDasAvaliacoes).toBeNull();
    expect(h.leiturasDeLista.get(pid)).toBe(1);

    await act(async () => {
      publicarDelete({
        eventType: "DELETE",
        old: { id: "rev-de-outro-produto" },
      });
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(h.leiturasDeLista.get(pid)).toBe(1);
    expect(api.reviews).toHaveLength(3);
  });

  it("DELETE com old.product_id de outro produto não invalida nem relê o produto aberto", async () => {
    const pid = "prod-aberto-25";
    h.linhasPorProduto.set(pid, criarAvaliacoes(pid, 25));
    h.porNotaPorProduto.set(pid, [0, 0, 0, 0, 25]);

    await montar(pid);
    expect(h.leiturasDeLista.get(pid)).toBe(1);
    expect(h.contagensPorProduto.get(pid)).toBe(5);

    await act(async () => {
      publicarDelete({
        eventType: "DELETE",
        old: { id: "rev-outro", product_id: "outro-produto" },
      });
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(h.leiturasDeLista.get(pid)).toBe(1);
    expect(h.contagensPorProduto.get(pid)).toBe(5);
  });
});
