// @vitest-environment jsdom
//
// Ressalva da revisão do #2329: o banco aplica o filtro de status ANTES da
// busca (get_admin_orders_paged). Pedido A entregue em agosto e pedido B
// aberto hoje terminam com #A1B2C3; a lojista em "Em aberto" (o filtro
// padrão) busca #A1B2C3 e via só B, sem aviso de gêmeo.
//
// O CONTRATO: busca que é exatamente um número de pedido procura em TODOS os
// status (o mesmo "all" do filtro "Todos"), SEM trocar o filtro escolhido; uma
// linha discreta diz que a busca vale para todos os pedidos. Apagou a busca,
// a lista volta ao filtro dela.
//
// O dublê de useOrders responde como o banco: com "open" só devolve o pedido
// aberto; com "all", os dois.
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

const ENTREGUE_EM_AGOSTO = pedidoFake(
  "11111111-1111-4111-8111-111111a1b2c3",
  "Ana de Agosto",
  "delivered",
  "2026-08-10T15:00:00.000Z",
);
const ABERTO_HOJE = pedidoFake(
  "22222222-2222-4222-8222-222222a1b2c3",
  "Bia de Hoje",
  "pending",
  new Date().toISOString(),
);

/** O que o banco devolve para cada status mandado (busca já casando o número). */
function respostaDoBanco(status: string | undefined): Order[] {
  if (status === "all") return [ENTREGUE_EM_AGOSTO, ABERTO_HOJE];
  if (status === "open") return [ABERTO_HOJE];
  return [];
}

const chamadasDeLoadOrders: unknown[][] = [];

vi.mock("@/hooks/useOrders", async () => {
  const { useCallback, useState } = await import("react");
  return {
    useOrders: () => {
      const [orders, setOrders] = useState<Order[]>([]);
      const loadOrders = useCallback(async (...args: unknown[]) => {
        chamadasDeLoadOrders.push(args);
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

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 3000, passoMs = 20 } = {},
) {
  // Um `act` por passo: dentro de um `act` só, os efeitos (debounce da busca →
  // carga da lista) só rodariam no fim dele, e a cadeia nunca andaria.
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(
        `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
      );
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, passoMs));
    });
  }
}

const LINHA_TODOS =
  "Buscando o número em todos os pedidos, de qualquer situação.";
const AVISO_N2 =
  "2 pedidos terminam com #A1B2C3 — confira o nome e a data antes de mexer.";

const textoDaTela = () => document.body.textContent ?? "";
const ultimoStatusMandado = () =>
  chamadasDeLoadOrders.at(-1)?.[2] as string | undefined;

describe("AdminOrdersView — busca pelo número procura em todos os pedidos", () => {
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
    // O filtro padrão da lojista: Em aberto.
    armazem.set("admin_orders_filter_v2", JSON.stringify("open"));
    chamadasDeLoadOrders.length = 0;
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
    await esperarAte(() => chamadasDeLoadOrders.length > 0);
  }

  it("em Em aberto, buscar #A1B2C3 traz o entregue de agosto e o aberto de hoje, com aviso N=2", async () => {
    armazem.set("admin_orders_search_query", JSON.stringify("#A1B2C3"));
    await montar();
    await esperarAte(() => textoDaTela().includes("Ana de Agosto"));

    expect(ultimoStatusMandado()).toBe("all");
    expect(textoDaTela()).toContain("Ana de Agosto");
    expect(textoDaTela()).toContain("Bia de Hoje");
    expect(textoDaTela()).toContain(AVISO_N2);
    expect(textoDaTela()).toContain(LINHA_TODOS);
    // O filtro escolhido NÃO mudou: segue Em aberto, salvo e marcado.
    expect(armazem.get("admin_orders_filter_v2")).toBe(JSON.stringify("open"));
    const chipEmAberto = document.querySelector(
      '[aria-label="Status do pedido: Em Aberto"]',
    );
    expect(chipEmAberto?.getAttribute("aria-pressed")).toBe("true");
  });

  it("busca por nome segue o filtro Em aberto, sem a linha de todos os pedidos", async () => {
    armazem.set("admin_orders_search_query", JSON.stringify("Bia"));
    await montar();
    await esperarAte(() => textoDaTela().includes("Bia de Hoje"));

    expect(ultimoStatusMandado()).toBe("open");
    expect(textoDaTela()).not.toContain("Ana de Agosto");
    expect(textoDaTela()).not.toContain(LINHA_TODOS);
  });

  it("apagar a busca do número volta ao filtro Em aberto", async () => {
    armazem.set("admin_orders_search_query", JSON.stringify("#A1B2C3"));
    await montar();
    await esperarAte(() => textoDaTela().includes("Ana de Agosto"));
    expect(ultimoStatusMandado()).toBe("all");

    const limpar = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Limpar busca"]',
    );
    expect(limpar, "botão de limpar a busca").not.toBeNull();
    const chamadasAntes = chamadasDeLoadOrders.length;
    await act(async () => limpar!.click());
    await esperarAte(() => chamadasDeLoadOrders.length > chamadasAntes);
    await esperarAte(() => !textoDaTela().includes("Ana de Agosto"));

    expect(ultimoStatusMandado()).toBe("open");
    expect(textoDaTela()).not.toContain(LINHA_TODOS);
    expect(textoDaTela()).toContain("Bia de Hoje");
  });
});
