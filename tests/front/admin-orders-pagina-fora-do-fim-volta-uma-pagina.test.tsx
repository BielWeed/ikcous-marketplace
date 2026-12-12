// @vitest-environment jsdom
//
// Lote 382 (Peça B): quando a página atual de Pedidos deixa de existir (ex.:
// o último pedido da 3ª página sai do filtro e sobram 24 = 2 páginas), a tela
// deve voltar para a ÚLTIMA página existente (`Math.max(0, totalPages - 1)`),
// e não jogar a lojista de volta para a página 1 (índice 0).
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn<() => void>(),
    from: vi.fn<() => void>(),
    functions: { invoke: vi.fn<() => void>() },
    channel: vi.fn<() => void>(),
    removeChannel: vi.fn<() => void>(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    updateConfig: vi.fn<() => void>(),
  }),
}));

let mockOrders: Order[] = [];
let mockTotalOrders = 0;
let mockIsLoaded = true;
let mockLoading = false;
let mockLoadOrders: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: mockOrders,
    loadOrders: mockLoadOrders,
    updateOrderStatus: vi.fn<() => void>(),
    totalOrders: mockTotalOrders,
    isLoaded: mockIsLoaded,
    loading: mockLoading,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    fetchExecutiveSummary: vi.fn<() => void>(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 2000, passoMs = 20 } = {},
) {
  await act(async () => {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > timeoutMs) {
        throw new Error(
          `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, passoMs));
    }
  });
}

describe("AdminOrdersView — página fora do fim volta à última", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));

    mockLoadOrders = vi.fn<(...args: unknown[]) => void>();
    mockOrders = [];
    mockTotalOrders = 0;
    mockIsLoaded = true;
    mockLoading = false;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function montar() {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(
        <AdminOrdersView onNavigate={vi.fn<() => void>()} active={true} />,
      );
    });
  }

  const paginaSalva = () => armazem.get("admin_orders_current_page");

  it("página 3 (índice 2) com 24 pedidos volta à 2ª (índice 1)", async () => {
    armazem.set("admin_orders_current_page", JSON.stringify(2));
    mockTotalOrders = 24;

    await montar();
    await esperarAte(() => paginaSalva() === "1");

    expect(paginaSalva()).toBe("1");
  });

  it("página 4 (índice 3) com 24 pedidos vai à 2ª (índice 1)", async () => {
    armazem.set("admin_orders_current_page", JSON.stringify(3));
    mockTotalOrders = 24;

    await montar();
    await esperarAte(() => paginaSalva() === "1");

    expect(paginaSalva()).toBe("1");
  });

  it("página 2 (índice 1) com 8 pedidos vai à 1ª (índice 0)", async () => {
    armazem.set("admin_orders_current_page", JSON.stringify(1));
    mockTotalOrders = 8;

    await montar();
    await esperarAte(() => paginaSalva() === "0");

    expect(paginaSalva()).toBe("0");
  });

  it("página 2 (índice 1) com 0 pedidos vai a 0 (não negativo)", async () => {
    armazem.set("admin_orders_current_page", JSON.stringify(1));
    mockTotalOrders = 0;

    await montar();
    await esperarAte(() => paginaSalva() === "0");

    expect(paginaSalva()).toBe("0");
  });

  it("com isLoaded=false ainda carregando, mantém a página salva", async () => {
    armazem.set("admin_orders_current_page", JSON.stringify(2));
    mockTotalOrders = 0;
    mockIsLoaded = false;
    mockLoading = true;

    await montar();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(paginaSalva()).toBe("2");
  });
});
