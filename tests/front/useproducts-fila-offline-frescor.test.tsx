// @vitest-environment jsdom
import { _syncOfflineUpdatesParaTeste, useProducts } from "@/hooks/useProducts";
import type { Product } from "@/types";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  products: [] as Product[],
  rpc: vi.fn(),
  aguardarEnvio: undefined as Promise<void> | undefined,
  version: "2026-10-16T07:00:00.123456+00:00",
  payloads: [] as Record<string, unknown>[],
  filters: [] as [string, unknown][],
  error: null as null | { message: string },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: mock.products,
    loadingProducts: false,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(() => "sync"),
    dismiss: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mock.rpc(...args),
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "lojista-1" } } },
      }),
    },
    from: () => ({
      // A fila relê o produto quando a versão-base já não é a do servidor.
      select: () => {
        const consulta = {
          eq: () => consulta,
          is: () => consulta,
          maybeSingle: async () => ({
            data: {
              id: "p1",
              nome: "Caneca",
              preco_venda: 30,
              estoque: 8,
              ultima_atualizacao: mock.version,
            },
            error: null,
          }),
        };
        return consulta;
      },
      update: (payload: Record<string, unknown>) => {
        const filters = new Map<string, unknown>();
        // O UPDATE só altera a linha se TODAS as condições casarem. Mudar
        // mock.version antes do envio simula outra aba salvando no servidor.
        const query = {
          eq: (column: string, value: unknown) => {
            filters.set(column, value);
            mock.filters.push([column, value]);
            return query;
          },
          is: (column: string, value: unknown) => {
            filters.set(column, value);
            return query;
          },
          select: async () => {
            await mock.aguardarEnvio;
            if (mock.error) return { data: null, error: mock.error };
            if (filters.get("ultima_atualizacao") !== mock.version) {
              return { data: [], error: null };
            }
            mock.payloads.push(payload);
            mock.version = "2026-10-16T08:00:00+00:00";
            return {
              data: [{ id: "p1", ultima_atualizacao: mock.version }],
              error: null,
            };
          },
        };
        return query;
      },
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CHAVE = "products_offline_updates_queue:lojista-1";
const BASE = "2026-10-16T07:00:00.123456+00:00";
type Api = ReturnType<typeof useProducts>;

function Sonda({
  ready,
  onSincronizado,
}: { ready: (api: Api) => void; onSincronizado?: () => void }) {
  const api = useProducts({ autoFetch: !onSincronizado, onSincronizado });
  useEffect(() => ready(api));
  return null;
}

function guardar(updates: Partial<Product>) {
  localStorage.setItem(
    CHAVE,
    JSON.stringify([
      {
        id: "p1",
        productName: "Caneca",
        updates,
        timestamp: Date.now(),
        baseUpdatedAt: BASE,
      },
    ]),
  );
}

describe("fila offline de produtos — frescor e medidas", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    mock.rpc.mockImplementation(() => ({
      abortSignal: async () => ({
        data: { data: [], total_count: 0 },
        error: null,
      }),
    }));
    mock.aguardarEnvio = undefined;
    mock.version = BASE;
    mock.payloads = [];
    mock.filters = [];
    mock.error = null;
    mock.products = [
      {
        id: "p1",
        name: "Caneca",
        price: 30,
        stock: 8,
        description: "",
        category: "Casa",
        images: [],
        sold: 0,
        isActive: true,
        isBestseller: false,
        freeShipping: false,
        createdAt: BASE,
        updatedAt: BASE,
      },
    ];
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("sincronizar avisa quem cuida da lista, sem buscar a página padrão do hook", async () => {
    vi.useFakeTimers();
    const root = createRoot(document.createElement("div"));
    const avisar = vi.fn();
    try {
      guardar({ stock: 6 });
      await act(async () =>
        root.render(<Sonda ready={() => {}} onSincronizado={avisar} />),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(localStorage.getItem(CHAVE)).toBeNull();
      expect(avisar).toHaveBeenCalledTimes(1);
      expect(mock.rpc).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
    }
  });

  it("duas instâncias: quem perde a trava também recebe o aviso e sai ao desmontar", async () => {
    vi.useFakeTimers();
    const root = createRoot(document.createElement("div"));
    const avisar = vi.fn();
    const avisoAtual = vi.fn();
    let liberarEnvio!: () => void;
    mock.aguardarEnvio = new Promise<void>((resolve) => {
      liberarEnvio = resolve;
    });
    const desenhar = (callback?: () => void, mostrarLista = true) => (
      <>
        <Sonda ready={() => {}} />
        {mostrarLista && <Sonda ready={() => {}} onSincronizado={callback} />}
      </>
    );
    try {
      guardar({ stock: 6 });
      await act(async () => root.render(desenhar(avisar)));
      // A primeira instância começa o envio; a segunda encontra a trava ocupada.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(mock.payloads).toHaveLength(0);
      expect(toast.loading).toHaveBeenCalledTimes(1);
      // O callback pode mudar sem perder o registro da tela.
      await act(async () => root.render(desenhar(avisoAtual)));
      await act(async () => liberarEnvio());
      expect(localStorage.getItem(CHAVE)).toBeNull();
      expect(mock.payloads).toHaveLength(1);
      expect(avisar).not.toHaveBeenCalled();
      expect(avisoAtual).toHaveBeenCalledTimes(1);
      expect(mock.rpc).not.toHaveBeenCalled();

      await act(async () => root.render(desenhar(undefined, false)));
      mock.version = BASE;
      guardar({ stock: 5 });
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(mock.payloads).toHaveLength(2);
      expect(avisoAtual).toHaveBeenCalledTimes(1);
    } finally {
      liberarEnvio();
      act(() => root.unmount());
      mock.aguardarEnvio = undefined;
      vi.useRealTimers();
    }
  });

  it("grava estoque e preço só com a versão-base no próprio UPDATE", async () => {
    guardar({ stock: 6, price: 35 });
    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);
    expect(mock.filters).toContainEqual(["ultima_atualizacao", BASE]);
    expect(mock.payloads).toEqual([{ estoque: 6, preco_venda: 35 }]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("não regrava edição antiga quando outra aba já mudou a versão: fica na fila, marcada, com aviso fixo", async () => {
    guardar({ stock: 6, price: 35 });
    mock.version = "2026-10-16T07:01:00+00:00";
    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);
    expect(mock.payloads).toEqual([]);
    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "[]")).toEqual([
      expect.objectContaining({ id: "p1", conflito: expect.anything() }),
    ]);
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining(
        "A edição offline do produto Caneca NÃO foi aplicada",
      ),
      expect.objectContaining({ duration: Number.POSITIVE_INFINITY }),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("item legado sem versão não sobrescreve e sai da fila com aviso", async () => {
    guardar({ stock: 6 });
    const [item] = JSON.parse(localStorage.getItem(CHAVE) ?? "[]");
    const semBase = Object.fromEntries(
      Object.entries(item).filter(([chave]) => chave !== "baseUpdatedAt"),
    );
    localStorage.setItem(CHAVE, JSON.stringify([semBase]));
    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);
    expect(mock.payloads).toEqual([]);
    expect(mock.filters).toEqual([]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("não foi possível confirmar a versão original"),
    );
  });

  it("falha de rede mantém a edição e a versão-base para tentar de novo", async () => {
    guardar({ stock: 6 });
    const antes = localStorage.getItem(CHAVE);
    mock.error = { message: "Failed to fetch" };
    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);
    expect(localStorage.getItem(CHAVE)).toBe(antes);
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it.each([
    { weightKg: 0.5, widthCm: 12, heightCm: 10, lengthCm: 15 },
    { weightKg: null, widthCm: null, heightCm: null, lengthCm: null },
    { weightKg: 0, widthCm: 0, heightCm: 0, lengthCm: 0 },
  ])(
    "leva peso e medidas ao servidor sem perder zero ou null: %j",
    async (updates) => {
      guardar(updates);
      await _syncOfflineUpdatesParaTeste("lojista-1");
      expect(mock.payloads).toEqual([
        {
          peso_kg: updates.weightKg,
          largura_cm: updates.widthCm,
          altura_cm: updates.heightCm,
          comprimento_cm: updates.lengthCm,
        },
      ]);
    },
  );

  it("enfileira a versão original sem arredondar e a conserva ao reeditar", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    let api: Api | undefined;
    const root = createRoot(document.createElement("div"));
    const ready = (value: Api) => {
      api = value;
    };
    try {
      await act(async () => root.render(<Sonda ready={ready} />));
      await act(async () => {
        await api?.updateProduct("p1", { stock: 6, weightKg: 0.5 });
      });
      // Mesmo se a tela ganhar outro snapshot, a edição pendente ainda nasceu
      // sobre BASE; a fusão não pode adotar uma versão mais recente.
      mock.products = mock.products.map((p) => ({
        ...p,
        updatedAt: "2026-10-16T07:01:00+00:00",
      }));
      await act(async () => root.render(<Sonda ready={ready} />));
      await act(async () => {
        await api?.updateProduct("p1", { price: 35, widthCm: 12 });
      });
      expect(JSON.parse(localStorage.getItem(CHAVE) ?? "[]")).toEqual([
        expect.objectContaining({
          baseUpdatedAt: BASE,
          productName: "Caneca",
          updates: { stock: 6, weightKg: 0.5, price: 35, widthCm: 12 },
        }),
      ]);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("sem a versão do produto neste aparelho, a edição offline é recusada na hora", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mock.products = [];
    let api: Api | undefined;
    const root = createRoot(document.createElement("div"));
    const ready = (value: Api) => {
      api = value;
    };
    try {
      await act(async () => root.render(<Sonda ready={ready} />));
      await act(async () => {
        await api?.updateProduct("p1", { stock: 6 });
      });
      expect(localStorage.getItem(CHAVE)).toBeNull();
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("A alteração não foi guardada"),
      );
    } finally {
      await act(async () => root.unmount());
    }
  });
});
