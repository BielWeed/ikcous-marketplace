// @vitest-environment jsdom
//
// Lista de Pedidos do painel: o contador "N no recorte" do chip de status.
//
// O contador só pertence ao chip quando a lista é do recorte DELE. Na busca
// pelo NÚMERO do pedido a lista vem de todos os status, então o total não é do
// chip "Em Aberto": se aparecesse ali, a lojista leria "2 no recorte" com um
// pedido entregue e um aberto, como se houvesse dois abertos.
// Dados 100% inventados.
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
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

function pedidoFake(
  id: string,
  nome: string,
  status: Order["status"],
  criado: string,
): Order {
  return {
    id,
    customer: { name: nome, whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    status,
    paymentStatus: "pago",
    createdAt: criado,
    updatedAt: criado,
    cancelledAfterShipping: false,
  };
}

const ENTREGUE = pedidoFake(
  "11111111-1111-4111-8111-1111119f8e7d",
  "Cora Teste Entregue",
  "delivered",
  "2026-08-10T15:00:00.000Z",
);
const ABERTO = pedidoFake(
  "22222222-2222-4222-8222-2222229f8e7d",
  "Duda Teste Aberto",
  "pending",
  new Date().toISOString(),
);

// O dublê responde como o banco: "all" traz os dois, "open" só o aberto.
function respostaDoBanco(status: string | undefined): Order[] {
  if (status === "all") return [ENTREGUE, ABERTO];
  if (status === "open") return [ABERTO];
  return [];
}

const chamadas: unknown[][] = [];

vi.mock("@/hooks/useOrders", async () => {
  const { useCallback, useState } = await import("react");
  return {
    useOrders: () => {
      const [orders, setOrders] = useState<Order[]>([]);
      const loadOrders = useCallback(async (...args: unknown[]) => {
        chamadas.push(args);
        const lista = respostaDoBanco(args[2] as string | undefined);
        setOrders(lista);
        return { orders: lista, total: lista.length };
      }, []);
      return {
        orders,
        loadOrders,
        updateOrderStatus: vi.fn(),
        totalOrders: orders.length,
        isLoaded: true,
        loading: false,
      };
    },
  };
});

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

async function esperarAte(condicao: () => boolean, timeoutMs = 3000) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(`esperarAte: não ficou verdadeiro em ${timeoutMs}ms`);
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

const texto = () => document.body.textContent ?? "";
const contadoresDeChip = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>('[aria-label$=" no recorte"]'),
  ).map((el) => el.getAttribute("aria-label"));

describe("lista de Pedidos: contador do chip de status na busca por número", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    armazem.set("admin_orders_filter_v2", JSON.stringify("open"));
    chamadas.length = 0;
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
  });

  async function montar() {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await esperarAte(() => chamadas.length > 0);
  }

  it("busca pelo NÚMERO (lista de todos os status): nenhum chip mostra 'N no recorte'", async () => {
    armazem.set("admin_orders_search_query", JSON.stringify("#9F8E7D"));
    await montar();
    await esperarAte(() => texto().includes("Cora Teste Entregue"));

    expect(chamadas.at(-1)?.[2]).toBe("all");
    expect(texto()).toContain("Duda Teste Aberto");
    // O total (2) é de TODOS os status: não pode aparecer colado em "Em Aberto".
    expect(contadoresDeChip()).toEqual([]);
  });

  it("controle: busca por NOME no filtro Em Aberto mostra o total do recorte (1) no chip", async () => {
    armazem.set("admin_orders_search_query", JSON.stringify("Duda"));
    await montar();
    await esperarAte(() => texto().includes("Duda Teste Aberto"));

    expect(chamadas.at(-1)?.[2]).toBe("open");
    expect(contadoresDeChip()).toEqual(["1 no recorte"]);
  });
});
