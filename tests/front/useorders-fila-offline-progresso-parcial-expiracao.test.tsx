// @vitest-environment jsdom
//
// Defeito 1 (pedidos): quando a trava de 2 min expira no meio de uma passada
// longa, pedidos já avançados ou cancelados no banco não podem ficar na fila
// com `statusEsperado` antigo — na passada seguinte a releitura os descartaria
// com falso aviso de conflito ou de "confirme o cancelamento novamente".
import {
  CHAVE_BASE_DA_FILA_DE_PEDIDOS,
  chaveDoUsuario,
} from "@/lib/fila-offline-por-usuario";
import { PRAZO_DA_TRAVA_DA_FILA_MS } from "@/lib/trava-entre-abas";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DONO = "lojista-1";
const CHAVE = chaveDoUsuario(CHAVE_BASE_DA_FILA_DE_PEDIDOS, DONO);

const mock = vi.hoisted(() => ({
  atrasoSessaoMs: 0,
  atrasoReleituraMs: 0,
  atrasoRpcMs: 0,
  statusNoServidor: new Map<string, string>(),
  rpcs: [] as { nome: string; args: Record<string, unknown> }[],
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => {
        if (mock.atrasoSessaoMs > 0) {
          const atraso = mock.atrasoSessaoMs;
          await new Promise<void>((resolve) => setTimeout(resolve, atraso));
        }
        return { data: { session: { user: { id: DONO } } }, error: null };
      }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: () => {} } },
      })),
    },
    from: () => ({
      select: () => ({
        eq: (_coluna: string, orderId: string) => ({
          single: () => {
            const responder = () => ({
              data: {
                status: mock.statusNoServidor.get(orderId) ?? "pending",
                user_id: null,
                endereco_de_retirada: null,
              },
              error: null,
            });
            if (mock.atrasoReleituraMs > 0) {
              const atraso = mock.atrasoReleituraMs;
              return new Promise((resolve) =>
                setTimeout(() => resolve(responder()), atraso),
              );
            }
            return Promise.resolve(responder());
          },
        }),
      }),
    }),
    rpc: (nome: string, args: Record<string, unknown>) => {
      mock.rpcs.push({ nome, args });
      const executar = () => {
        const orderId = String(args.p_order_id);
        const novoStatus =
          nome === "avancar_status_do_pedido"
            ? String(args.p_new_status)
            : "cancelled";
        mock.statusNoServidor.set(orderId, novoStatus);
        return { data: null, error: null };
      };
      if (mock.atrasoRpcMs > 0) {
        const atraso = mock.atrasoRpcMs;
        return new Promise((resolve) =>
          setTimeout(() => resolve(executar()), atraso),
        );
      }
      return Promise.resolve(executar());
    },
    functions: { invoke: vi.fn() },
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
      unsubscribe: () => {},
    }),
    removeChannel: () => {},
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: DONO }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(() => "toast-sync"),
    dismiss: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

function itemPedido(
  orderId: string,
  status: "processing" | "cancelled" = "processing",
) {
  return {
    orderId,
    status,
    statusEsperado: "pending",
    silent: true,
    timestamp: Date.now(),
  };
}

async function carregarSync() {
  vi.resetModules();
  const modulo = await import("@/hooks/useOrders");
  return modulo._syncOfflineOrderUpdatesParaTeste;
}

describe("fila offline de pedidos — progresso parcial sobrevive à expiração da trava", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const armazenamento = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazenamento.get(chave) ?? null,
      setItem: (chave: string, valor: string) =>
        armazenamento.set(chave, valor),
      removeItem: (chave: string) => armazenamento.delete(chave),
      clear: () => armazenamento.clear(),
    });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    Reflect.deleteProperty(navigator, "locks");
    mock.atrasoSessaoMs = 0;
    mock.atrasoReleituraMs = 0;
    mock.atrasoRpcMs = 0;
    mock.statusNoServidor = new Map([
      ["ped-avanco", "pending"],
      ["ped-cancela", "pending"],
      ["ped-lento", "pending"],
    ]);
    mock.rpcs = [];
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("pedidos já avançados/cancelados antes da trava vencer no item seguinte não geram falso descarte nem pedido de reconfirmar cancelamento", async () => {
    const sync = await carregarSync();
    const itens = [
      itemPedido("ped-avanco", "processing"),
      itemPedido("ped-cancela", "cancelled"),
      itemPedido("ped-lento", "processing"),
    ];
    localStorage.setItem(CHAVE, JSON.stringify(itens));

    // 3 itens × 41 s (sessão 9 s + releitura 9 s + sessão2 9 s + RPC 14 s):
    // ped-avanco grava em 41 s, ped-cancela grava em 82 s, ped-lento inicia
    // em 82 s (38 s >= 30 s) e cruza 120 s em 123 s.
    mock.atrasoSessaoMs = 9_000;
    mock.atrasoReleituraMs = 9_000;
    mock.atrasoRpcMs = 14_000;

    const primeiraPassada = sync(DONO);
    await vi.advanceTimersByTimeAsync(PRAZO_DA_TRAVA_DA_FILA_MS + 5_000);
    expect(await primeiraPassada).toBe(false);

    // Os dois primeiros já gravaram no servidor e saíram da fila.
    expect(mock.statusNoServidor.get("ped-avanco")).toBe("processing");
    expect(mock.statusNoServidor.get("ped-cancela")).toBe("cancelled");
    const restante = JSON.parse(localStorage.getItem(CHAVE) ?? "[]") as {
      orderId: string;
    }[];
    expect(restante.map((i) => i.orderId)).toEqual(["ped-lento"]);

    // Na passada seguinte (rede normalizada), só ped-lento é tentado e não há
    // falso toast.info ("não se aplicam mais" / "confirme o cancelamento").
    mock.atrasoSessaoMs = 0;
    mock.atrasoReleituraMs = 0;
    mock.atrasoRpcMs = 0;
    // Simula que ped-lento ainda estava pending (ex.: estourara antes de gravar).
    mock.statusNoServidor.set("ped-lento", "pending");
    vi.mocked(toast.info).mockClear();

    expect(await sync(DONO)).toBe(true);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
  });
});
