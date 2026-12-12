// @vitest-environment jsdom
/**
 * Lote 1.5.314: cancelar pedido pela edge (`updateOrderStatus` -> `criar-pagamento`
 * com `metodo: "cancelar"`, prazo de 30 s) precisa marcar operação sensível
 * (`"cancelamento-de-pedido"`), como criar pedido e registrar pagamento já fazem.
 * Sem a marca, minimizar o app ou trocar de tela com o botão girando disparava a
 * recarga de atualização e cortava a chamada antes de saber se chegou ao servidor.
 *
 * Molde de `use-orders-acoes-do-dinheiro-com-prazo.test.tsx` e
 * `use-orders-cancelar-pedido-com-prazo.test.tsx`.
 */
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order } from "@/types";

const rpc = vi.fn();
const from = vi.fn();
const invoke = vi.fn();

const { estadoAuth } = vi.hoisted(() => ({
  estadoAuth: {
    user: { id: "cliente-1" } as { id: string } | null,
    isAdmin: false,
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    rpc: (...args: unknown[]) => rpc(...args),
    from: (...args: unknown[]) => from(...args),
    auth: {
      getSession: async () => ({
        data: { session: estadoAuth.user ? { user: estadoAuth.user } : null },
      }),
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
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => estadoAuth,
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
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

import {
  ErroCancelamentoNaoConcluido,
  MENSAGEM_CANCELAMENTO_SEM_RESPOSTA,
  PRAZO_DO_CANCELAMENTO_MS,
  useOrders,
} from "@/hooks/useOrders";
import {
  haOperacaoSensivel,
  motivosDeOperacaoSensivel,
} from "@/lib/atualizacao/operacao-sensivel";

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoOnlineCliente(): Order {
  return {
    id: "pedido-cliente-1",
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "online",
    status: "pending",
    paymentStatus: "aguardando",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    cancelledAfterShipping: false,
  };
}

function linhaOnlineAdmin(id: string) {
  return {
    id,
    status: "pending",
    updated_at: "2026-10-16T10:00:00Z",
    created_at: "2026-10-16T09:00:00Z",
    user_id: "cliente-1",
    customer_name: "Cliente Teste",
    items: [],
    payment_method: "online",
    payment_status: "aguardando",
    cancelled_after_shipping: false,
  };
}

let atuais: ReturnType<typeof useOrders>;
function Sonda({ admin }: { readonly admin: boolean }) {
  const retorno = useOrders(admin, admin);
  useEffect(() => {
    atuais = retorno;
  });
  return null;
}

/** Dispara o cancelamento e acompanha quando termina (resolve ou rejeita). */
function disparar(acao: () => Promise<unknown>) {
  const desfecho: { settled: boolean; erro: unknown } = {
    settled: false,
    erro: null,
  };
  const promessa = acao().then(
    () => {
      desfecho.settled = true;
    },
    (erro: unknown) => {
      desfecho.settled = true;
      desfecho.erro = erro;
    },
  );
  return { desfecho, promessa };
}

describe("Cancelar pedido pela edge marca operação sensível (cliente e painel)", () => {
  let host: HTMLDivElement;
  let raiz: Root;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockReset();
    from.mockReset();
    invoke.mockReset();
    armazem = new Map();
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
    from.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: {
                status: "cancelled",
                updated_at: "2026-10-16T10:05:00Z",
              },
              error: null,
            }),
        }),
      }),
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
      await vi.advanceTimersByTimeAsync(4001);
    });
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function montarCliente() {
    estadoAuth.user = { id: "cliente-1" };
    estadoAuth.isAdmin = false;
    armazem.set(
      "ikcous_orders_cache_cliente-1",
      JSON.stringify([pedidoOnlineCliente()]),
    );
    await act(async () => {
      raiz.render(<Sonda admin={false} />);
    });
  }

  async function montarPainel(id = "pedido-admin-1") {
    estadoAuth.user = { id: "lojista-1" };
    estadoAuth.isAdmin = true;
    rpc.mockImplementation((nome: string) => {
      if (nome === "get_admin_orders_paged") {
        return {
          abortSignal: () =>
            Promise.resolve({
              data: { data: [linhaOnlineAdmin(id)], total_count: 1 },
              error: null,
            }),
        };
      }
      if (nome === "get_admin_orders_cancelados_recentes") {
        return {
          abortSignal: () =>
            Promise.resolve({
              data: { data: [], total_count: 0, fora_da_janela: 0 },
              error: null,
            }),
        };
      }
      return Promise.resolve({ data: null, error: null });
    });
    await act(async () => {
      raiz.render(<Sonda admin={true} />);
    });
    await act(async () => {
      await atuais.loadOrders(0, 12, "all");
    });
  }

  it.each<[string, boolean, string]>([
    ["cliente", false, "pedido-cliente-1"],
    ["painel", true, "pedido-admin-1"],
  ])(
    "%s: marca operação sensível durante o cancelamento e libera no sucesso",
    async (_papel, admin, orderId) => {
      let responder!: (v: unknown) => void;
      invoke.mockReturnValue(
        new Promise((resolve) => {
          responder = resolve;
        }),
      );
      if (admin) await montarPainel(orderId);
      else await montarCliente();

      expect(haOperacaoSensivel()).toBe(false);

      let clique!: ReturnType<typeof disparar>;
      await act(async () => {
        clique = disparar(() => atuais.updateOrderStatus(orderId, "cancelled"));
        await Promise.resolve();
      });

      expect(clique.desfecho.settled).toBe(false);
      expect(haOperacaoSensivel()).toBe(true);
      expect(motivosDeOperacaoSensivel()).toEqual(["cancelamento-de-pedido"]);

      await act(async () => {
        responder({
          data: { cancelamento: "cancelado", mensagem: "Pedido cancelado." },
          error: null,
        });
        await clique.promessa;
      });

      expect(clique.desfecho.erro).toBeNull();
      expect(haOperacaoSensivel()).toBe(false);
    },
  );

  it.each<
    [
      string,
      (rejeitar: (e: Error) => void, resolver: (v: unknown) => void) => void,
    ]
  >([
    ["erro de rede", (rejeitar) => rejeitar(new Error("sem rede"))],
    [
      "recusa da edge (ja_pago)",
      (_rejeitar, resolver) =>
        resolver({
          data: { cancelamento: "ja_pago", mensagem: "Pedido já pago." },
          error: null,
        }),
    ],
  ])(
    "cliente: libera a operação sensível ao terminar com %s",
    async (_tipo, encerrar) => {
      let resolver!: (v: unknown) => void;
      let rejeitar!: (e: Error) => void;
      invoke.mockReturnValue(
        new Promise((resolve, reject) => {
          resolver = resolve;
          rejeitar = reject;
        }),
      );
      await montarCliente();

      let clique!: ReturnType<typeof disparar>;
      await act(async () => {
        clique = disparar(() =>
          atuais.updateOrderStatus("pedido-cliente-1", "cancelled"),
        );
        await Promise.resolve();
      });

      expect(haOperacaoSensivel()).toBe(true);
      expect(motivosDeOperacaoSensivel()).toEqual(["cancelamento-de-pedido"]);

      await act(async () => {
        encerrar(rejeitar, resolver);
        await clique.promessa;
      });

      expect(clique.desfecho.erro).toBeInstanceOf(ErroCancelamentoNaoConcluido);
      expect(haOperacaoSensivel()).toBe(false);
    },
  );

  it.each<[string, boolean, string]>([
    ["cliente", false, "pedido-cliente-1"],
    ["painel", true, "pedido-admin-1"],
  ])(
    "%s: cancelamento pendurado mantém a operação sensível até o prazo de 30 s e libera ao estourar",
    async (_papel, admin, orderId) => {
      invoke.mockReturnValue(new Promise(() => {}));
      if (admin) await montarPainel(orderId);
      else await montarCliente();

      let clique!: ReturnType<typeof disparar>;
      await act(async () => {
        clique = disparar(() => atuais.updateOrderStatus(orderId, "cancelled"));
        await vi.advanceTimersByTimeAsync(PRAZO_DO_CANCELAMENTO_MS - 1);
      });

      // Um instante antes do prazo: chamada ainda pendente e operação sensível ativa.
      expect(clique.desfecho.settled).toBe(false);
      expect(haOperacaoSensivel()).toBe(true);
      expect(motivosDeOperacaoSensivel()).toEqual(["cancelamento-de-pedido"]);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
        await clique.promessa;
      });

      expect(clique.desfecho.settled).toBe(true);
      expect(clique.desfecho.erro).toBeInstanceOf(ErroCancelamentoNaoConcluido);
      expect((clique.desfecho.erro as Error).message).toBe(
        MENSAGEM_CANCELAMENTO_SEM_RESPOSTA,
      );
      expect(haOperacaoSensivel()).toBe(false);
    },
  );
});
