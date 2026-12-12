// @vitest-environment jsdom
//
// `fetchPedidosCancelados` com rede pendurada: sem prazo, o voo ficava preso
// em `buscaCanceladosEmVooRef`, `pedidosCanceladosIncompleto` ficava falso e
// as buscas seguintes encadeavam atras dele para sempre.
import { PRAZO_DA_LISTA_DO_PAINEL_MS, useOrders } from "@/hooks/useOrders";
import type { Order } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PEDIDO_ID = "22222222-2222-4222-8222-222222222222";
const CLIENTE_ID = "33333333-3333-4333-8333-333333333333";

const { ADMIN_ID, rede, toasts } = vi.hoisted(() => ({
  ADMIN_ID: "11111111-1111-4111-8111-111111111111",
  rede: {
    modo: "pendurado" as "pendurado" | "ok",
    chamadas: 0,
    sinais: [] as AbortSignal[],
    resposta: {
      data: [] as Record<string, unknown>[],
      total_count: 0,
      fora_da_janela: 0,
    },
  },
  toasts: { erro: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({ data: [], error: null }),
          single: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
    rpc: (nome: string) => {
      if (nome === "get_admin_orders_cancelados_recentes") {
        rede.chamadas += 1;
        return {
          abortSignal: (sinal: AbortSignal) => {
            rede.sinais.push(sinal);
            if (rede.modo === "pendurado") {
              return new Promise<never>(() => undefined);
            }
            return Promise.resolve({ data: rede.resposta, error: null });
          },
        };
      }
      return Promise.resolve({ data: null, error: null });
    },
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
      unsubscribe: () => {},
    }),
    removeChannel: () => Promise.resolve("ok"),
    functions: {
      invoke: () => Promise.resolve({ data: null, error: null }),
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: ADMIN_ID }, isAdmin: true }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: () => {} }));

vi.mock("sonner", () => ({
  toast: {
    error: toasts.erro,
    info: toasts.info,
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const exposto = {
  fetchPedidosCancelados: null as
    | null
    | ((forcar?: boolean) => Promise<Order[]>),
  pedidosCancelados: [] as Order[],
  pedidosCanceladosIncompleto: false,
  carregandoPedidosCancelados: false,
};

function Alvo() {
  const hook = useOrders(true, true);
  useEffect(() => {
    exposto.fetchPedidosCancelados = hook.fetchPedidosCancelados;
    exposto.pedidosCancelados = hook.pedidosCancelados;
    exposto.pedidosCanceladosIncompleto = hook.pedidosCanceladosIncompleto;
    exposto.carregandoPedidosCancelados = hook.carregandoPedidosCancelados;
  });
  return null;
}

describe("useOrders — busca de cancelados com prazo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  async function montar() {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<Alvo />);
    });
  }

  async function passar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    rede.modo = "pendurado";
    rede.chamadas = 0;
    rede.sinais.length = 0;
    rede.resposta = { data: [], total_count: 0, fora_da_janela: 0 };
    toasts.erro.mockClear();
    toasts.info.mockClear();
    exposto.fetchPedidosCancelados = null;
    exposto.pedidosCancelados = [];
    exposto.pedidosCanceladosIncompleto = false;
    exposto.carregandoPedidosCancelados = false;
    localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("pendurada: marca incompleto, aborta depois e solta o voo", async () => {
    await montar();

    let promessa: Promise<Order[]> | null = null;
    await act(async () => {
      promessa = exposto.fetchPedidosCancelados!();
    });
    const marca = { terminou: false };
    void promessa!.then(() => {
      marca.terminou = true;
    });

    await passar(PRAZO_DA_LISTA_DO_PAINEL_MS - 1);
    expect(exposto.carregandoPedidosCancelados).toBe(true);
    expect(exposto.pedidosCanceladosIncompleto).toBe(false);
    expect(rede.sinais.at(0)?.aborted).toBe(false);
    expect(marca.terminou).toBe(false);

    await passar(1);
    expect(marca.terminou).toBe(true);
    await expect(promessa).resolves.toEqual([]);
    expect(exposto.carregandoPedidosCancelados).toBe(false);
    expect(exposto.pedidosCanceladosIncompleto).toBe(true);
    expect(rede.sinais.at(0)?.aborted).toBe(true);
    expect(toasts.erro).not.toHaveBeenCalled();

    rede.modo = "ok";
    rede.resposta = {
      data: [
        {
          id: PEDIDO_ID,
          user_id: CLIENTE_ID,
          status: "cancelled",
          created_at: new Date(0).toISOString(),
          updated_at: new Date(0).toISOString(),
        },
      ],
      total_count: 1,
      fora_da_janela: 0,
    };
    await act(async () => {
      await exposto.fetchPedidosCancelados!();
    });

    expect(rede.chamadas).toBe(2);
    expect(exposto.pedidosCanceladosIncompleto).toBe(false);
    expect(exposto.pedidosCancelados.map((p) => p.id)).toEqual([PEDIDO_ID]);
  });
});
