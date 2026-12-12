// @vitest-environment jsdom
//
// Os números do topo de Pedidos têm de andar sozinhos quando a lojista age,
// sem a tela recarregar — e sem chamar a RPC analítica pesada:
//  - o cartão "Finalizados" é o ÚNICO que muda quando uma venda do balcão é
//    anulada (os outros três ficam como estavam): se a lista de dependências
//    do `useMemo` dos cartões esquecer `finalizados`, ele congela no número
//    antigo, porque nenhuma das outras três contagens mudou;
//  - avançar o status de um pedido pede a releitura dos números (coalescida)
//    e essa releitura é só de contagens de cabeçalho: a `get_admin_analytics_v2`
//    nunca entra no caminho do avanço.
import { ATRASO_COALESCENCIA_NUMEROS_MS } from "@/hooks/useNumerosDosPedidos";
import { avisarAnulacao } from "@/lib/avisa-anulacao-do-balcao";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  construtorDeContagens,
  contagensDoTopo,
  zerarContagensDoTopo,
} from "./apoio/contagens-do-topo";

const { rpcEspiao, fetchExecutiveSummary, updateOrderStatus } = vi.hoisted(
  () => ({
    rpcEspiao: vi.fn(),
    fetchExecutiveSummary: vi.fn(),
    updateOrderStatus: vi.fn(),
  }),
);

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcEspiao,
    from: vi.fn(() => construtorDeContagens()),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, error: null, fetchExecutiveSummary }),
}));

let mockOrders: Order[] = [];

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: mockOrders,
    loadOrders: vi.fn(),
    updateOrderStatus,
    totalOrders: mockOrders.length,
    isLoaded: true,
    loading: false,
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function pedidoACaminho(): Order {
  return {
    id: "pedido-a-caminho",
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    paymentStatus: "pago",
    // Dinheiro já registrado: o cartão oferece "Avançar", não "Marcar como recebido".
    pagamentoRecebidoEm: new Date(0).toISOString(),
    status: "shipping",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    cancelledAfterShipping: false,
  };
}

// Cada passo é um `act` próprio: dentro de um `act` só, o React segura as
// atualizações de estado até ele terminar e o cartão nunca mudaria no meio.
async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 4000, passoMs = 20 } = {},
) {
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

describe("AdminOrdersView — os números do topo andam com a ação da lojista", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    zerarContagensDoTopo();
    rpcEspiao.mockReset();
    rpcEspiao.mockResolvedValue({ data: null, error: null });
    fetchExecutiveSummary.mockReset();
    updateOrderStatus.mockReset();
    updateOrderStatus.mockResolvedValue(undefined);
    mockOrders = [pedidoACaminho()];
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.stubGlobal("ResizeObserver", ObservadorStub);
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    Element.prototype.scrollIntoView =
      vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    contagensDoTopo.entregues = 3;
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await esperarAte(() => valorDoCartao("Finalizados") === "3");
  }, 60_000);

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    mockOrders = [];
    zerarContagensDoTopo();
  });

  /** O valor (h3) do cartão cujo rótulo é exatamente `rotulo`. */
  function valorDoCartao(rotulo: string): string | null {
    const p = Array.from(hospedeiro.querySelectorAll("p")).find(
      (el) => el.textContent === rotulo,
    );
    return (
      p?.parentElement?.parentElement?.querySelector("h3")?.textContent ?? null
    );
  }

  const chamouAAnalitica = () =>
    fetchExecutiveSummary.mock.calls.length > 0 ||
    rpcEspiao.mock.calls.some(([nome]) => nome === "get_admin_analytics_v2");

  it("venda do balcão anulada: só 'Finalizados' muda (3 -> 4) e o cartão acompanha", async () => {
    // Os outros três cartões seguem em 0: nenhuma dependência além de
    // `finalizados` dispara o recálculo dos cartões.
    expect(valorDoCartao("Para preparar")).toBe("0");
    contagensDoTopo.entregues = 4;

    await act(async () => {
      avisarAnulacao("BAL-1");
    });
    await esperarAte(() => valorDoCartao("Finalizados") === "4", {
      timeoutMs: ATRASO_COALESCENCIA_NUMEROS_MS + 3000,
    });

    expect(valorDoCartao("Finalizados")).toBe("4");
    expect(valorDoCartao("Para preparar")).toBe("0");
  });

  it("avançar o pedido até 'Finalizado' relê os números do topo e nunca chama a RPC analítica", async () => {
    const botao = Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Avançar"),
    );
    expect(botao).toBeTruthy();
    contagensDoTopo.entregues = 4;

    // Só o relógio é falso: o `setTimeout` segue real para o temporizador de
    // coalescência dos números do topo (criado depois do clique) disparar de
    // verdade depois que o relógio volta ao normal.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await act(async () => {
        botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      const confirmar = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Sim, finalizar",
      );
      expect(confirmar).toBeTruthy();
      await act(async () => {
        confirmar!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
      });
    } finally {
      vi.useRealTimers();
    }
    expect(updateOrderStatus).toHaveBeenCalledTimes(1);
    expect(updateOrderStatus.mock.calls[0]?.[1]).toBe("delivered");

    await esperarAte(() => valorDoCartao("Finalizados") === "4", {
      timeoutMs: ATRASO_COALESCENCIA_NUMEROS_MS + 3000,
    });

    expect(valorDoCartao("Finalizados")).toBe("4");
    expect(chamouAAnalitica()).toBe(false);
  });
});
