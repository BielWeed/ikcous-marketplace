// @vitest-environment jsdom
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  isAdmin: true,
  userId: "admin-A",
  rpcOrders: vi.fn(),
  rpcProducts: vi.fn(),
  rpcGeneric: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: h.userId },
    isAdmin: h.isAdmin,
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    products: [],
    loadingProducts: false,
    catalogoDaRedeAplicado: false,
    catalogoErro: null,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
  },
}));

vi.mock("@/lib/supabase", () => {
  const canal = () => {
    const alvo: Record<string, unknown> = {
      on: () => alvo,
      subscribe: (cb?: (status: string) => void) => {
        cb?.("SUBSCRIBED");
        return alvo;
      },
    };
    return alvo;
  };
  return {
    supabase: {
      rpc: (nome: string, args?: unknown) => {
        if (nome === "get_admin_orders_paged") {
          const p = h.rpcOrders(args);
          return Object.assign(p, { abortSignal: () => p });
        }
        if (nome === "get_admin_products_paged") {
          return {
            abortSignal: () => h.rpcProducts(args),
          };
        }
        const p = h.rpcGeneric(nome, args);
        return Object.assign(p, { abortSignal: () => p });
      },
      from: () => {
        const alvo: Record<string, unknown> = {
          select: () => alvo,
          eq: () => alvo,
          order: () => alvo,
          range: () => alvo,
          limit: () => alvo,
          in: () => alvo,
          abortSignal: () => alvo,
        };
        // biome-ignore lint/suspicious/noThenProperty: mock de consulta precisa ser awaitable
        Object.defineProperty(alvo, "then", {
          value: (res: (v: unknown) => unknown) =>
            Promise.resolve({ data: [], error: null, count: 0 }).then(res),
        });
        return alvo;
      },
      channel: () => canal(),
      removeChannel: vi.fn(),
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: h.userId } } },
        }),
        refreshSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      },
      functions: {
        invoke: vi.fn().mockResolvedValue({ data: null, error: null }),
      },
    },
  };
});

import { useOrders } from "@/hooks/useOrders";
import { useProducts } from "@/hooks/useProducts";
import { limparCachesDeAdmin } from "@/utils/admin_cache";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PEDIDO_DB = {
  id: "ped-admin-1",
  user_id: "cliente-1",
  customer_name: "Maria Secreta",
  customer_data: { phone: "11999990000" },
  items: [],
  total: 350,
  subtotal: 350,
  shipping: 0,
  discount: 0,
  payment_method: "pix",
  payment_status: "pago",
  status: "processing",
  created_at: "2026-11-01T10:00:00.000Z",
  updated_at: "2026-11-01T10:00:00.000Z",
};

const PRODUTO_DB = {
  id: "prod-admin-1",
  nome: "Jaqueta Pausada",
  preco_venda: 200,
  custo: 75.5,
  estoque: 4,
  ativo: false,
  product_variants: [],
};

describe("useOrders + useProducts — isolamento de caches admin e costPrice na saída (L19a)", () => {
  let raizes: Root[] = [];
  let hospedeiros: HTMLDivElement[] = [];

  beforeEach(() => {
    h.isAdmin = true;
    h.userId = "admin-A";
    limparCachesDeAdmin();
    vi.clearAllMocks();
    h.rpcGeneric.mockResolvedValue({ data: null, error: null });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    raizes = [];
    hospedeiros = [];
  });

  afterEach(() => {
    for (const r of raizes) {
      act(() => r.unmount());
    }
    for (const el of hospedeiros) {
      el.remove();
    }
    limparCachesDeAdmin();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montarOrders() {
    const el = document.createElement("div");
    document.body.appendChild(el);
    hospedeiros.push(el);
    const raiz = createRoot(el);
    raizes.push(raiz);
    let api!: ReturnType<typeof useOrders>;
    function Sonda() {
      const atual = useOrders(true, true);
      useEffect(() => {
        api = atual;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
    return () => api;
  }

  async function montarProducts() {
    const el = document.createElement("div");
    document.body.appendChild(el);
    hospedeiros.push(el);
    const raiz = createRoot(el);
    raizes.push(raiz);
    let api!: ReturnType<typeof useProducts>;
    function Sonda() {
      const atual = useProducts({ autoFetch: false });
      useEffect(() => {
        api = atual;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
    return () => api;
  }

  it("useOrders: limparCachesDeAdmin zera cachedAdminOrders e cachedAdminTotalOrders", async () => {
    h.rpcOrders.mockResolvedValueOnce({
      data: { data: [PEDIDO_DB], total_count: 17 },
      error: null,
    });
    const ordersA = await montarOrders();
    await act(async () => {
      await ordersA().loadOrders(0, 20);
    });
    expect(ordersA().orders.map((o) => o.id)).toEqual(["ped-admin-1"]);
    expect(ordersA().totalOrders).toBe(17);

    // Sem limpar, nova instância herdaria o cache SWR; após limparCachesDeAdmin, nasce vazia.
    limparCachesDeAdmin();
    const ordersB = await montarOrders();
    expect(ordersB().orders).toEqual([]);
    expect(ordersB().totalOrders).toBe(0);
  });

  it("useOrders: loadOrders em voo pós-logout não repovoa cache nem estado", async () => {
    let resolverOrders!: (v: unknown) => void;
    h.rpcOrders.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverOrders = resolve;
        }),
    );

    const ordersA = await montarOrders();
    let prom!: Promise<unknown>;
    await act(async () => {
      prom = ordersA().loadOrders(0, 20);
    });

    limparCachesDeAdmin();

    await act(async () => {
      resolverOrders({
        data: { data: [PEDIDO_DB], total_count: 9 },
        error: null,
      });
      await prom;
    });

    expect(ordersA().orders).toEqual([]);
    expect(ordersA().totalOrders).toBe(0);

    const ordersB = await montarOrders();
    expect(ordersB().orders).toEqual([]);
    expect(ordersB().totalOrders).toBe(0);
  });

  it("useProducts: limparCachesDeAdmin zera cachedAdminProducts (incluindo costPrice e pausado) e fallback offline", async () => {
    h.rpcProducts.mockResolvedValueOnce({
      data: { data: [PRODUTO_DB], total_count: 12 },
      error: null,
    });

    const prodsA = await montarProducts();
    await act(async () => {
      await prodsA().loadProducts(0, 10);
    });
    expect(prodsA().products[0]?.id).toBe("prod-admin-1");
    expect(prodsA().products[0]?.costPrice).toBe(75.5);
    expect(prodsA().products[0]?.isActive).toBe(false);

    // Sem limpar, um não-admin montando useProducts({ autoFetch: false }) NÃO pode herdar o cache com costPrice.
    h.isAdmin = false;
    const prodsCliente = await montarProducts();
    expect(prodsCliente().products).toEqual([]);

    // Após limparCachesDeAdmin(), até outro admin nasce zerado e o fallback offline não devolve dados de A.
    h.isAdmin = true;
    limparCachesDeAdmin();
    const prodsB = await montarProducts();
    expect(prodsB().products).toEqual([]);

    h.rpcProducts.mockRejectedValueOnce(new Error("offline"));
    let resultadoOffline: unknown = "nao-chamou";
    await act(async () => {
      resultadoOffline = await prodsB().loadProducts(0, 10);
    });
    expect(resultadoOffline).toBeNull();
    expect(prodsB().products).toEqual([]);
  });

  it("useProducts: loadProducts admin em voo pós-logout não repovoa cache com costPrice", async () => {
    let resolverProdutos!: (v: unknown) => void;
    h.rpcProducts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverProdutos = resolve;
        }),
    );

    const prodsA = await montarProducts();
    let prom!: Promise<unknown>;
    await act(async () => {
      prom = prodsA().loadProducts(0, 10);
    });

    limparCachesDeAdmin();

    let retorno: unknown = "nao-chamou";
    await act(async () => {
      resolverProdutos({
        data: { data: [PRODUTO_DB], total_count: 1 },
        error: null,
      });
      retorno = await prom;
    });

    expect(retorno).toBeNull();
    expect(prodsA().products).toEqual([]);

    const prodsB = await montarProducts();
    expect(prodsB().products).toEqual([]);
  });
});
