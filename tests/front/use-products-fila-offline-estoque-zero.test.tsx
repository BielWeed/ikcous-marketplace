// @vitest-environment jsdom
//
// Estoque ZERO pela fila offline: "acabou" é uma escolha da lojista, não "não
// mexi". A edição guardada sem internet com `stock: 0` precisa chegar ao banco
// como `estoque: 0` — nunca ser descartada como se estivesse vazia.
import { _syncOfflineUpdatesParaTeste } from "@/hooks/useProducts";
import type { Product } from "@/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  version: "2026-12-15T07:00:00.123456+00:00",
  payloads: [] as Record<string, unknown>[],
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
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
    rpc: vi.fn(),
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "lojista-1" } } },
      }),
    },
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        const query = {
          eq: () => query,
          is: () => query,
          select: async () => {
            mock.payloads.push(payload);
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

const CHAVE = "products_offline_updates_queue:lojista-1";
const BASE = "2026-12-15T07:00:00.123456+00:00";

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

describe("fila offline de produtos: estoque zero", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    mock.version = BASE;
    mock.payloads = [];
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("atualizar com stock 0 pela fila grava estoque 0 no banco", async () => {
    guardar({ stock: 0 });
    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);
    expect(mock.payloads).toEqual([{ estoque: 0 }]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("estoque 0 junto de outro campo: os dois chegam, o zero não some do pacote", async () => {
    guardar({ stock: 0, price: 35 });
    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);
    expect(mock.payloads).toEqual([{ estoque: 0, preco_venda: 35 }]);
  });

  it("edição sem estoque (não mexi) não leva estoque ao banco", async () => {
    guardar({ price: 35 });
    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);
    expect(mock.payloads).toEqual([{ preco_venda: 35 }]);
    expect(mock.payloads[0]).not.toHaveProperty("estoque");
  });
});
