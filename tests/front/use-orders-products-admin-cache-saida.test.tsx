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
  fromMutation: vi.fn(),
  toastError: vi.fn(),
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
    error: (...args: unknown[]) => h.toastError(...args),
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
      from: (tabela: string) => {
        let operacao: "select" | "insert" | "update" = "select";
        const alvo: Record<string, unknown> = {
          select: () => alvo,
          insert: () => {
            operacao = "insert";
            return alvo;
          },
          update: () => {
            operacao = "update";
            return alvo;
          },
          eq: () => alvo,
          is: () => alvo,
          order: () => alvo,
          range: () => alvo,
          limit: () => alvo,
          in: () => alvo,
          single: () => alvo,
          maybeSingle: () => alvo,
          abortSignal: () => alvo,
        };
        // biome-ignore lint/suspicious/noThenProperty: mock de consulta precisa ser awaitable
        Object.defineProperty(alvo, "then", {
          value: (
            res: (v: unknown) => unknown,
            rej?: (r: unknown) => unknown,
          ) => {
            const promessa =
              operacao === "select"
                ? Promise.resolve({ data: [], error: null, count: 0 })
                : Promise.resolve(h.fromMutation(tabela, operacao));
            return promessa.then(res, rej);
          },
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

const PRODUTO_NOVO_DB = {
  id: "prod-novo-1",
  nome: "Tenis Restrito",
  preco_venda: 300,
  custo: 110,
  estoque: 6,
  ativo: true,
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
    h.rpcOrders.mockReset();
    h.rpcProducts.mockReset();
    h.fromMutation.mockReset();
    h.toastError.mockReset();
    h.rpcGeneric.mockReset().mockResolvedValue({ data: null, error: null });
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

  it("useProducts: rollback de deleteProduct em voo após limparCachesDeAdmin NÃO ressuscita cachedAdminProducts com costPrice", async () => {
    h.rpcProducts.mockResolvedValueOnce({
      data: { data: [PRODUTO_DB], total_count: 1 },
      error: null,
    });
    const prodsA = await montarProducts();
    await act(async () => {
      await prodsA().loadProducts(0, 10);
    });
    expect(prodsA().products[0]?.costPrice).toBe(75.5);

    let resolverDelete!: (v: unknown) => void;
    h.fromMutation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverDelete = resolve;
        }),
    );

    let promDelete!: Promise<boolean | undefined>;
    await act(async () => {
      promDelete = prodsA().deleteProduct("prod-admin-1");
    });

    // Logout durante a exclusão em voo.
    limparCachesDeAdmin();

    // A exclusão falha depois do logout: rollback NÃO pode ressuscitar originalCache.
    await act(async () => {
      resolverDelete({ data: null, error: { message: "falha de rede" } });
      await promDelete;
    });

    const prodsB = await montarProducts();
    expect(prodsB().products).toEqual([]);
    expect(prodsA().products).toEqual([]);
  });

  it("useProducts: rollback de updateProductsStatus em voo após limparCachesDeAdmin NÃO ressuscita cachedAdminProducts", async () => {
    h.rpcProducts.mockResolvedValueOnce({
      data: { data: [PRODUTO_DB], total_count: 1 },
      error: null,
    });
    const prodsA = await montarProducts();
    await act(async () => {
      await prodsA().loadProducts(0, 10);
    });

    let resolverStatus!: (v: unknown) => void;
    h.fromMutation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverStatus = resolve;
        }),
    );

    let promStatus!: Promise<boolean>;
    await act(async () => {
      promStatus = prodsA().updateProductsStatus(["prod-admin-1"], true);
    });

    limparCachesDeAdmin();

    await act(async () => {
      resolverStatus({ data: null, error: { message: "erro 500" } });
      await promStatus;
    });

    const prodsB = await montarProducts();
    expect(prodsB().products).toEqual([]);
  });

  it("useProducts: sucesso de addProduct em voo após limparCachesDeAdmin NÃO repovoa cachedAdminProducts com costPrice", async () => {
    let resolverInsert!: (v: unknown) => void;
    h.fromMutation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverInsert = resolve;
        }),
    );

    const prodsA = await montarProducts();
    let promAdd!: Promise<unknown>;
    await act(async () => {
      promAdd = prodsA().addProduct({
        name: "Tenis Restrito",
        description: "desc",
        price: 300,
        costPrice: 110,
        stock: 6,
        sold: 0,
        category: "Calcados",
        images: ["https://exemplo.invalid/foto.jpg"],
        isActive: true,
        isBestseller: false,
        freeShipping: false,
        variants: [],
      });
    });

    limparCachesDeAdmin();

    await act(async () => {
      resolverInsert({ data: PRODUTO_NOVO_DB, error: null });
      await promAdd;
    });

    const prodsB = await montarProducts();
    expect(prodsB().products).toEqual([]);
    expect(prodsA().products).toEqual([]);
  });

  it("useProducts: loadProductsSemCusto em voo após limparCachesDeAdmin retorna null e não dispara toast de erro", async () => {
    let resolverSemCusto!: (v: unknown) => void;
    h.rpcProducts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverSemCusto = resolve;
        }),
    );

    const prodsA = await montarProducts();
    let prom!: Promise<unknown>;
    await act(async () => {
      prom = prodsA().loadProductsSemCusto();
    });

    limparCachesDeAdmin();

    let res: unknown = "nao-chamou";
    await act(async () => {
      resolverSemCusto({ data: null, error: { message: "erro pos-logout" } });
      res = await prom;
    });

    expect(res).toBeNull();
    expect(h.toastError).not.toHaveBeenCalled();

    // Também descarta se resolver com dados após limparCachesDeAdmin()
    let resolverComDados!: (v: unknown) => void;
    h.rpcProducts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverComDados = resolve;
        }),
    );
    await act(async () => {
      prom = prodsA().loadProductsSemCusto();
    });
    limparCachesDeAdmin();
    await act(async () => {
      resolverComDados({
        data: {
          data: [{ ...PRODUTO_DB, custo: null, ativo: true }],
          total_count: 1,
        },
        error: null,
      });
      res = await prom;
    });
    expect(res).toBeNull();
    expect(h.toastError).not.toHaveBeenCalled();
  });
});
