// @vitest-environment jsdom
//
// Busca pelo número do pedido em Pedidos: o número (#A1B2C3) são os 6 últimos
// caracteres do id, e dois pedidos podem terminar igual. Quando a lojista busca
// exatamente o número e a página traz 2+ pedidos com ele, uma linha acima da
// lista avisa: "N pedidos terminam com #A1B2C3 — confira o nome e a data antes
// de mexer." Com 0 ou 1 pedido, nada aparece.
//
// Casco: admin-orders-periodo-invertido-avisa.test.tsx (mesmos mocks).
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));

let mockOrders: Order[] = [];
let mockLoadOrders: ReturnType<typeof vi.fn>;

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: mockOrders,
    loadOrders: mockLoadOrders,
    updateOrderStatus: vi.fn(),
    totalOrders: mockOrders.length,
    isLoaded: true,
    loading: false,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
class IntersectionObserverStub {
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

function pedidoFake(id: string, nome: string): Order {
  return {
    id,
    customer: { name: nome, whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    status: "pending",
    paymentStatus: "pago",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    cancelledAfterShipping: false,
  };
}

const GEMEO_1 = pedidoFake("11111111-1111-4111-8111-111111a1b2c3", "Ana");
const GEMEO_2 = pedidoFake("22222222-2222-4222-8222-222222a1b2c3", "Bia");
const OUTRO = pedidoFake("44444444-4444-4444-8444-444444ffffff", "Cris");

const AVISO_N2 =
  "2 pedidos terminam com #A1B2C3 — confira o nome e a data antes de mexer.";

const avisosDeGemeo = () =>
  Array.from(document.querySelectorAll('[role="status"]')).filter((el) =>
    el.textContent?.includes("terminam com #"),
  );

describe("AdminOrdersView — busca avisa quando dois pedidos terminam com o mesmo número", () => {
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
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    armazem.set("admin_orders_filter_v2", JSON.stringify("all"));
    armazem.set("admin_orders_search_query", JSON.stringify("#A1B2C3"));

    mockLoadOrders = vi.fn();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.resetModules();
    mockOrders = [];
  });

  async function montar() {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await esperarAte(() => mockLoadOrders.mock.calls.length > 0);
  }

  it("nenhum pedido com o número na página: nada de aviso", async () => {
    mockOrders = [OUTRO];
    await montar();
    expect(avisosDeGemeo()).toHaveLength(0);
  });

  it("um pedido só com o número: nada de aviso", async () => {
    mockOrders = [GEMEO_1, OUTRO];
    await montar();
    expect(avisosDeGemeo()).toHaveLength(0);
  });

  it("dois pedidos terminam com o número buscado: avisa com N=2, discreto e anunciado", async () => {
    mockOrders = [GEMEO_1, GEMEO_2, OUTRO];
    await montar();
    const avisos = avisosDeGemeo();
    expect(avisos).toHaveLength(1);
    expect(avisos[0].textContent?.trim()).toBe(AVISO_N2);
    // Aviso educado (não interrompe o leitor de tela) e na cor de aviso.
    expect(avisos[0].getAttribute("aria-live")).toBe("polite");
    expect(avisos[0].className).toContain("text-orange-300");
  });

  it("busca que não é um número de pedido não avisa, mesmo com gêmeos na página", async () => {
    armazem.set("admin_orders_search_query", JSON.stringify("Ana"));
    mockOrders = [GEMEO_1, GEMEO_2];
    await montar();
    expect(avisosDeGemeo()).toHaveLength(0);
  });
});
