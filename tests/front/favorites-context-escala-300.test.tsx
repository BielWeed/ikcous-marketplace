// @vitest-environment jsdom
import {
  FavoritesContext,
  FavoritesProvider,
} from "@/contexts/FavoritesContext";
import type { Product } from "@/types";
import { act, useContext, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FAVORITES_KEY = "ikcous_favorites";
const pendingKeyDe = (userId: string) => `ikcous_favorites_pendentes:${userId}`;

const h = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  lider: false,
  leituras: [] as string[],
  upsertChamadas: [] as Array<{ payload: unknown; opcoes?: unknown }>,
  upsertImpl: null as
    | null
    | ((
        payload: unknown,
        opcoes?: unknown,
      ) => Promise<{ data?: unknown; error: unknown; status?: number }>),
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
  bcInstancias: [] as Array<{
    listeners: Set<(event: MessageEvent) => void>;
    postMessage: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }>,
  toastErro: vi.fn(),
  toastSucesso: vi.fn(),
}));

function criarProdutos(qtd: number): Product[] {
  return Array.from(
    { length: qtd },
    (_, i) =>
      ({
        id: `p${i + 1}`,
        name: `Produto ${i + 1}`,
        price: 10 + i,
        images: [],
      }) as unknown as Product,
  );
}

const catalogo = criarProdutos(110);

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: h.user }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: catalogo,
    loading: false,
    catalogoDaRedeAplicado: true,
    catalogoErro: null,
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.lider }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => h.toastSucesso(...a),
    error: (...a: unknown[]) => h.toastErro(...a),
    warning: vi.fn(),
  },
}));
vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      channel: (nome: string) => h.tempoReal!.channel(nome),
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
      auth: {
        getSession: async () => ({
          data: { session: h.user ? { user: h.user } : null },
          error: null,
        }),
      },
      from: (tabela: string) => {
        if (tabela !== "favorites") {
          throw new Error(`Tabela inesperada: ${tabela}`);
        }
        return {
          select: () => ({
            eq: (_col: string, uid: string) => {
              h.leituras.push(uid);
              return Promise.resolve({
                data: [
                  { product_id: "p1", created_at: "2026-01-01T00:00:00Z" },
                ],
                error: null,
              });
            },
          }),
          upsert: (payload: unknown, opcoes?: unknown) => {
            h.upsertChamadas.push({ payload, opcoes });
            if (h.upsertImpl) {
              return h.upsertImpl(payload, opcoes);
            }
            return Promise.resolve({ data: [{}], error: null });
          },
          delete: () => ({
            eq: () => ({
              eq: () => ({
                select: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        };
      },
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let ultimoContexto: React.ContextType<typeof FavoritesContext>;
function Sonda() {
  const ctx = useContext(FavoritesContext);
  useEffect(() => {
    ultimoContexto = ctx;
  });
  return null;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
    }
  });
}

describe("FavoritesContext — blindagem Escala 300", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let storageMap: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    h.user = null;
    h.lider = false;
    h.leituras = [];
    h.upsertChamadas = [];
    h.upsertImpl = null;
    h.bcInstancias = [];
    ultimoContexto = undefined;

    storageMap = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => {
        storageMap.clear();
      },
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        listeners = new Set<(event: MessageEvent) => void>();
        postMessage = vi.fn();
        close = vi.fn();
        constructor() {
          h.bcInstancias.push(this);
        }
        addEventListener(
          _type: string,
          listener: (event: MessageEvent) => void,
        ) {
          this.listeners.add(listener);
        }
        removeEventListener(
          _type: string,
          listener: (event: MessageEvent) => void,
        ) {
          this.listeners.delete(listener);
        }
      },
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    h.tempoReal?.confirmarSaidas();
    await flush();
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function renderizar() {
    await act(async () => {
      raiz.render(
        <FavoritesProvider>
          <Sonda />
        </FavoritesProvider>,
      );
    });
    await flush();
  }

  it("login com 10 favoritos locais dispara 1 upsert em lote (nao 10 round-trips)", async () => {
    const dezIds = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
    storageMap.set(FAVORITES_KEY, JSON.stringify(dezIds));

    await renderizar();

    h.user = { id: "conta-10", email: "10@example.com" };
    await renderizar();

    expect(h.upsertChamadas).toHaveLength(1);
    expect(h.upsertChamadas[0].payload).toEqual(
      dezIds.map((product_id) => ({
        user_id: "conta-10",
        product_id,
      })),
    );
    expect(h.upsertChamadas[0].opcoes).toEqual({
      onConflict: "user_id,product_id",
      ignoreDuplicates: true,
    });
    expect(storageMap.get(pendingKeyDe("conta-10"))).toBeUndefined();
    expect(ultimoContexto?.pendingCount).toBe(0);
  });

  it("login com 105 favoritos locais fatia em 2 chunks seguros (100 + 5)", async () => {
    const centoECincoIds = Array.from({ length: 105 }, (_, i) => `p${i + 1}`);
    storageMap.set(FAVORITES_KEY, JSON.stringify(centoECincoIds));

    await renderizar();

    h.user = { id: "conta-105", email: "105@example.com" };
    await renderizar();

    expect(h.upsertChamadas).toHaveLength(2);
    expect(h.upsertChamadas[0].payload).toHaveLength(100);
    expect(h.upsertChamadas[1].payload).toHaveLength(5);
    expect(ultimoContexto?.pendingCount).toBe(0);
  });

  it("fallback item-a-item quando erro do lote for FK invalida (23503) salva os validos e retem apenas o invalido", async () => {
    const cincoIds = ["p1", "p2", "p3", "p4", "p5"];
    storageMap.set(FAVORITES_KEY, JSON.stringify(cincoIds));

    h.upsertImpl = async (payload) => {
      if (Array.isArray(payload)) {
        return {
          data: null,
          error: {
            code: "23503",
            message:
              'insert or update on table "favorites" violates foreign key constraint',
          },
        };
      }
      const item = payload as { user_id: string; product_id: string };
      if (item.product_id === "p3") {
        return {
          data: null,
          error: {
            code: "23503",
            message: "product not found",
          },
        };
      }
      return { data: [{}], error: null };
    };

    await renderizar();

    h.user = { id: "conta-fk", email: "fk@example.com" };
    await renderizar();

    // 1 chamada de lote + 5 chamadas de fallback individual
    expect(h.upsertChamadas).toHaveLength(6);
    expect(Array.isArray(h.upsertChamadas[0].payload)).toBe(true);
    const pendentes = JSON.parse(
      storageMap.get(pendingKeyDe("conta-fk")) ?? "[]",
    ) as Product[];
    expect(pendentes.map((p) => p.id)).toEqual(["p3"]);
    expect(ultimoContexto?.pendingCount).toBe(1);
  });

  it.each([
    {
      rotulo: "503 PGRST002",
      resposta: {
        data: null,
        error: { code: "PGRST002", message: "Service Unavailable" },
        status: 503,
      },
    },
    {
      rotulo: "502 Bad Gateway",
      resposta: {
        data: null,
        error: { code: "", message: "Bad Gateway" },
        status: 502,
      },
    },
    {
      rotulo: "429 Too Many Requests",
      resposta: {
        data: null,
        error: { code: "", message: "Too Many Requests" },
        status: 429,
      },
    },
    {
      rotulo: "401 PGRST301",
      resposta: {
        data: null,
        error: { code: "PGRST301", message: "JWT expired" },
        status: 401,
      },
    },
    {
      rotulo: "403 42501 RLS",
      resposta: {
        data: null,
        error: {
          code: "42501",
          message: "new row violates row-level security policy",
        },
        status: 403,
      },
    },
  ])(
    "erro de infra/sessao no lote ($rotulo com status externo do PostgREST) NAO amplifica em fallback item-a-item",
    async ({ rotulo, resposta }) => {
      const dezIds = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
      storageMap.set(FAVORITES_KEY, JSON.stringify(dezIds));
      h.upsertImpl = async () => resposta;

      await renderizar();

      const uid = `conta-${rotulo.replace(/[^a-z0-9]/gi, "-")}`;
      h.user = { id: uid, email: `${uid}@example.com` };
      await renderizar();

      expect(h.upsertChamadas).toHaveLength(1);
      const pendentes = JSON.parse(
        storageMap.get(pendingKeyDe(uid)) ?? "[]",
      ) as Product[];
      expect(pendentes.map((p) => p.id)).toEqual(dezIds);
    },
  );

  it("interrompe o fallback item-a-item se der erro de infra/sessao no meio e preserva os restantes na fila", async () => {
    const cincoIds = ["p1", "p2", "p3", "p4", "p5"];
    storageMap.set(FAVORITES_KEY, JSON.stringify(cincoIds));

    h.upsertImpl = async (payload) => {
      if (Array.isArray(payload)) {
        return {
          data: null,
          error: {
            code: "23503",
            message:
              'insert or update on table "favorites" violates foreign key constraint',
          },
          status: 409,
        };
      }
      const item = payload as { user_id: string; product_id: string };
      if (item.product_id === "p1") {
        return { data: [{}], error: null, status: 201 };
      }
      if (item.product_id === "p2") {
        return {
          data: null,
          error: { code: "PGRST002", message: "Service Unavailable" },
          status: 503,
        };
      }
      throw new Error(`Nao deveria tentar ${item.product_id} apos 503 em p2`);
    };

    await renderizar();

    h.user = { id: "conta-break", email: "break@example.com" };
    await renderizar();

    // 1 chamada de lote + p1 (ok) + p2 (503) -> break antes de p3..p5
    expect(h.upsertChamadas).toHaveLength(3);
    const pendentes = JSON.parse(
      storageMap.get(pendingKeyDe("conta-break")) ?? "[]",
    ) as Product[];
    expect(pendentes.map((p) => p.id)).toEqual(["p2", "p3", "p4", "p5"]);
    expect(ultimoContexto?.pendingCount).toBe(4);
  });

  it("erro de rede no lote NAO multiplica em fallback item-a-item", async () => {
    const dezIds = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
    storageMap.set(FAVORITES_KEY, JSON.stringify(dezIds));

    h.upsertImpl = async () => ({
      data: null,
      error: {
        code: "",
        message: "TypeError: Failed to fetch",
      },
    });

    await renderizar();

    h.user = { id: "conta-rede", email: "rede@example.com" };
    await renderizar();

    expect(h.upsertChamadas).toHaveLength(1);
    const pendentes = JSON.parse(
      storageMap.get(pendingKeyDe("conta-rede")) ?? "[]",
    ) as Product[];
    expect(pendentes.map((p) => p.id)).toEqual(dezIds);
  });

  it("timeout no lote NAO multiplica em fallback item-a-item", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const dezIds = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
    storageMap.set(FAVORITES_KEY, JSON.stringify(dezIds));

    h.upsertImpl = () => new Promise(() => {});

    await renderizar();

    h.user = { id: "conta-timeout", email: "timeout@example.com" };
    await renderizar();

    expect(h.upsertChamadas).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await flush();

    // Continua exatamente 1 chamada (sem 10x20s de fallback)
    expect(h.upsertChamadas).toHaveLength(1);
    const pendentes = JSON.parse(
      storageMap.get(pendingKeyDe("conta-timeout")) ?? "[]",
    ) as Product[];
    expect(pendentes.map((p) => p.id)).toEqual(dezIds);
  });

  it("rajada de 5 eventos Realtime coalescem em 1 unico fetchDbFavorites apos 300ms", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.user = { id: "conta-rt", email: "rt@example.com" };
    h.lider = true;

    await renderizar();
    const leiturasIniciais = h.leituras.length;
    const bc = h.bcInstancias.at(-1)!;
    const postsAntes = bc.postMessage.mock.calls.length;

    await act(async () => {
      for (let i = 0; i < 5; i++) {
        h.tempoReal!.emitir("favorites");
        await vi.advanceTimersByTimeAsync(50);
      }
    });

    // Ainda dentro da janela de 300ms apos o ultimo evento: nenhuma releitura disparou.
    expect(h.leituras).toHaveLength(leiturasIniciais);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await flush();

    expect(h.leituras).toHaveLength(leiturasIniciais + 1);
    expect(bc.postMessage.mock.calls.length).toBe(postsAntes + 1);
  });

  it("rajada de 5 eventos BroadcastChannel coalescem em 1 unico fetchDbFavorites apos 300ms", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.user = { id: "conta-bc", email: "bc@example.com" };
    h.lider = false;

    await renderizar();
    const leiturasIniciais = h.leituras.length;
    const bc = h.bcInstancias.at(-1)!;
    const listener = Array.from(bc.listeners)[0];
    expect(listener).toBeTypeOf("function");

    await act(async () => {
      for (let i = 0; i < 5; i++) {
        listener({ data: { type: "favorites_update" } } as MessageEvent);
        await vi.advanceTimersByTimeAsync(50);
      }
    });

    expect(h.leituras).toHaveLength(leiturasIniciais);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await flush();

    expect(h.leituras).toHaveLength(leiturasIniciais + 1);
  });

  it("limpa timer de debounce no unmount evitando fetchDbFavorites orfao", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.user = { id: "conta-unmount", email: "unmount@example.com" };
    h.lider = true;

    await renderizar();
    const leiturasIniciais = h.leituras.length;

    await act(async () => {
      h.tempoReal!.emitir("favorites");
    });

    await act(async () => {
      raiz.unmount();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    await flush();

    expect(h.leituras).toHaveLength(leiturasIniciais);
    raiz = createRoot(hospedeiro);
  });

  it("limpa timer de debounce na troca de conta (A -> B) evitando fetch tardio para A", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.user = { id: "conta-a", email: "a@example.com" };
    h.lider = false;

    await renderizar();
    const bcA = h.bcInstancias.at(-1)!;
    const listenerA = Array.from(bcA.listeners)[0];
    expect(listenerA).toBeTypeOf("function");

    const leiturasAntesDaRajada = h.leituras.length;

    // Dispara rajada na conta A e troca imediatamente para B antes dos 300ms
    await act(async () => {
      listenerA({ data: { type: "favorites_update" } } as MessageEvent);
    });

    h.user = { id: "conta-b", email: "b@example.com" };
    await renderizar();

    const leiturasDeAAposRajada = h.leituras
      .slice(leiturasAntesDaRajada)
      .filter((uid) => uid === "conta-a");
    expect(leiturasDeAAposRajada).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    await flush();

    // Nenhuma leitura de conta-a apos a troca, e apenas a leitura inicial de conta-b
    const leiturasDeAAposEspera = h.leituras
      .slice(leiturasAntesDaRajada)
      .filter((uid) => uid === "conta-a");
    const leiturasDeB = h.leituras
      .slice(leiturasAntesDaRajada)
      .filter((uid) => uid === "conta-b");
    expect(leiturasDeAAposEspera).toHaveLength(0);
    expect(leiturasDeB).toHaveLength(1);
  });
});
