// @vitest-environment jsdom
/**
 * Lote 1.5.314: cancelar pedido a partir da tela da cliente (`OrderDetailsView`
 * -> `executarCancelamento` -> `useOrders` real -> edge `criar-pagamento`) mantém
 * a operação sensível `"cancelamento-de-pedido"` ativa enquanto a edge não
 * responde e a libera ao terminar em sucesso, erro ou prazo estourado (30 s).
 *
 * Molde de `order-details-cancelar-pela-edge.test.tsx`, mas usando o `useOrders`
 * real em vez de dublá-lo.
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  desligarCaixaDeCancelamento,
  ligarCaixaDeCancelamento,
} from "./duble-caixa-de-cancelamento";

const { invoke, rpc, usuario, linhaDoBanco } = vi.hoisted(() => ({
  invoke: vi.fn(),
  rpc: vi.fn(),
  usuario: { id: "user-1" },
  linhaDoBanco: {
    id: "pedido-online",
    user_id: "user-1",
    customer_name: "Cliente Teste",
    customer_data: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [
      {
        id: "item-1",
        product_id: "prod-1",
        product_name: "Blusa Teste",
        price: 100,
        quantity: 1,
        image_url: "",
      },
    ],
    subtotal: 100,
    shipping: 20,
    discount: 0,
    total: 120,
    payment_method: "online",
    payment_status: "aguardando",
    status: "pending",
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
    cancelled_after_shipping: false,
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    rpc: (...args: unknown[]) => rpc(...args),
    auth: {
      getSession: async () => ({ data: { session: { user: usuario } } }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
    channel: () => {
      const canal: any = {
        on: () => canal,
        subscribe: () => canal,
        unsubscribe: () => {},
      };
      return canal;
    },
    removeChannel: () => Promise.resolve(),
    from: (tabela: string) => {
      if (tabela === "marketplace_orders") {
        const consulta: Record<string, unknown> = {};
        consulta.select = () => consulta;
        consulta.eq = () => consulta;
        consulta.order = () => consulta;
        consulta.range = () => consulta;
        consulta.limit = () => consulta;
        consulta.abortSignal = () =>
          Promise.resolve({ data: [linhaDoBanco], error: null });
        consulta.single = () =>
          Promise.resolve({ data: linhaDoBanco, error: null });
        consulta.maybeSingle = () =>
          Promise.resolve({ data: linhaDoBanco, error: null });
        return consulta;
      }
      if (tabela === "order_refunds") {
        return {
          select: () => ({
            eq: () => ({
              order: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
        };
      }
      const vazia: Record<string, unknown> = {};
      vazia.select = () => vazia;
      vazia.eq = () => vazia;
      vazia.in = () => Promise.resolve({ data: [], error: null });
      return vazia;
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: usuario,
    isAdmin: false,
    loading: false,
    profile: null,
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: () => {} }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false, whatsappNumber: "34999999999" },
  }),
}));
vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

import { PRAZO_DO_CANCELAMENTO_MS } from "@/hooks/useOrders";
import {
  haOperacaoSensivel,
  motivosDeOperacaoSensivel,
} from "@/lib/atualizacao/operacao-sensivel";
import { OrderDetailsView } from "@/views/customer/OrderDetailsView";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("OrderDetailsView — cancelar pela edge marca operação sensível", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    invoke.mockReset();
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: null });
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
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    ligarCaixaDeCancelamento();
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    desligarCaixaDeCancelamento();
    await act(async () => {
      raiz.unmount();
      await vi.advanceTimersByTimeAsync(4001);
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderizar() {
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId="pedido-online"
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  function botaoCancelar() {
    return Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Cancelar Pedido"),
    );
  }

  async function iniciarCancelamento() {
    const botao = botaoCancelar();
    expect(botao).toBeDefined();
    await act(async () => {
      botao?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("sucesso: mantém operação sensível ativa enquanto pendente e desativa ao concluir", async () => {
    let responder!: (v: unknown) => void;
    invoke.mockReturnValue(
      new Promise((resolve) => {
        responder = resolve;
      }),
    );
    await renderizar();
    expect(haOperacaoSensivel()).toBe(false);

    await iniciarCancelamento();

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(haOperacaoSensivel()).toBe(true);
    expect(motivosDeOperacaoSensivel()).toEqual(["cancelamento-de-pedido"]);

    await act(async () => {
      responder({
        data: { cancelamento: "cancelado", mensagem: "Pedido cancelado." },
        error: null,
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(haOperacaoSensivel()).toBe(false);
    expect(botaoCancelar()).toBeUndefined();
  });

  it("erro: libera a operação sensível quando a chamada falha", async () => {
    let rejeitar!: (e: Error) => void;
    invoke.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejeitar = reject;
      }),
    );
    await renderizar();

    await iniciarCancelamento();

    expect(haOperacaoSensivel()).toBe(true);

    await act(async () => {
      rejeitar(new Error("falha de rede"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(haOperacaoSensivel()).toBe(false);
    expect(botaoCancelar()).toBeDefined();
  });

  it("prazo estourado (30 s): mantém ativa até o limite e desativa ao vencer", async () => {
    invoke.mockReturnValue(new Promise(() => {}));
    await renderizar();

    await iniciarCancelamento();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DO_CANCELAMENTO_MS - 1);
    });
    expect(haOperacaoSensivel()).toBe(true);
    expect(motivosDeOperacaoSensivel()).toEqual(["cancelamento-de-pedido"]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(haOperacaoSensivel()).toBe(false);
    expect(botaoCancelar()).toBeDefined();
  });
});
