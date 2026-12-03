// @vitest-environment jsdom
//
// Blindagem L14 da fila offline de pedidos (`src/hooks/useOrders.ts`):
// 1. `sessaoAindaEhDoDono`, releitura e RPCs têm prazo (`aguardarComPrazo`)
//    para uma rede "pendurada" não prender a fila por 2 minutos.
// 2. `sincronizacaoEmVoo` expira em `PRAZO_DA_TRAVA_DA_FILA_MS` (120 s) e
//    `passadaAindaAtiva()` impede que uma passada vencida escreva no
//    `localStorage`, emita toasts ou continue enviando depois dos 120 s.
// 3. Na mescla final, `localStorage.getItem === null` vira `[]` (fila
//    esvaziada por outra aba não ressuscita), diferente de JSON corrompido
//    (`null`), que preserva a reserva em memória.
import { paradasPelaRede } from "@/lib/religar-fila-offline";
import { PRAZO_DA_TRAVA_DA_FILA_MS } from "@/lib/trava-entre-abas";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  sessaoId: "lojista-1" as string | null,
  travarSessao: false,
  resolverSessao: null as null | (() => void),
  travarReleitura: false,
  statusServidor: "pending",
  travarRpc: false,
  atrasoRpcMs: 0,
  erroRpc: null as unknown,
  rpcs: [] as { nome: string; args: Record<string, unknown> }[],
  aoReceberRpc: null as
    | null
    | ((nome: string, args: Record<string, unknown>) => void),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => {
        if (mock.travarSessao) {
          await new Promise<void>((resolve) => {
            mock.resolverSessao = resolve;
          });
        }
        return {
          data: {
            session: mock.sessaoId ? { user: { id: mock.sessaoId } } : null,
          },
          error: null,
        };
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => {
            if (mock.travarReleitura) return new Promise<never>(() => {});
            return Promise.resolve({
              data: { status: mock.statusServidor },
              error: null,
            });
          },
        }),
      }),
    }),
    rpc: (nome: string, args: Record<string, unknown>) => {
      mock.rpcs.push({ nome, args });
      mock.aoReceberRpc?.(nome, args);
      if (mock.travarRpc) return new Promise<never>(() => {});
      if (mock.atrasoRpcMs > 0) {
        const atraso = mock.atrasoRpcMs;
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve({ data: null, error: mock.erroRpc });
          }, atraso);
        });
      }
      return Promise.resolve({ data: null, error: mock.erroRpc });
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
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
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

const DONO = "lojista-1";
const CHAVE = `orders_offline_updates_queue:${DONO}`;
const CHAVE_B = "orders_offline_updates_queue:lojista-2";

function itemPedido(
  orderId: string,
  status: "processing" | "cancelled" = "processing",
) {
  return {
    orderId,
    status,
    statusEsperado: "pending",
    silent: false,
    timestamp: Date.now(),
  };
}

async function carregarSync() {
  vi.resetModules();
  const [modulo, religador] = await Promise.all([
    import("@/hooks/useOrders"),
    import("@/lib/religar-fila-offline"),
  ]);
  return {
    sync: modulo._syncOfflineOrderUpdatesParaTeste,
    paradasDaInstancia: religador.paradasPelaRede,
  };
}

describe("fila offline de pedidos — prazos, expiração da trava e fila esvaziada", () => {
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
    paradasPelaRede.clear();
    mock.sessaoId = DONO;
    mock.travarSessao = false;
    mock.resolverSessao = null;
    mock.travarReleitura = false;
    mock.statusServidor = "pending";
    mock.travarRpc = false;
    mock.atrasoRpcMs = 0;
    mock.erroRpc = null;
    mock.rpcs = [];
    mock.aoReceberRpc = null;
    vi.clearAllMocks();
  });

  afterEach(() => {
    paradasPelaRede.clear();
    localStorage.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sessaoAindaEhDoDono pendurada estoura prazo de 10 s, preserva a fila, marca parada por rede e libera próxima tentativa", async () => {
    const { sync, paradasDaInstancia } = await carregarSync();
    const item = itemPedido("p-sessao");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.travarSessao = true;

    let concluida = false;
    const passada = sync(DONO).then((r) => {
      concluida = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(9_999);
    expect(concluida).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await passada).toBe(false);
    expect(concluida).toBe(true);
    expect(mock.rpcs).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
    expect(toast.dismiss).toHaveBeenCalledWith("toast-sync");
    expect(toast.error).not.toHaveBeenCalled();
    expect(paradasDaInstancia.has(CHAVE)).toBe(true);

    // Próxima tentativa roda normalmente após a sessão voltar.
    mock.travarSessao = false;
    expect(await sync(DONO)).toBe(true);
    expect(mock.rpcs).toHaveLength(1);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("releitura pendurada estoura prazo de 10 s sem chamar RPC, trata como falha transitória e libera próxima tentativa", async () => {
    const { sync } = await carregarSync();
    const item = itemPedido("p-releitura");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.travarReleitura = true;

    let concluida = false;
    const passada = sync(DONO).then((r) => {
      concluida = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(9_999);
    expect(concluida).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await passada).toBe(false);
    expect(concluida).toBe(true);
    expect(mock.rpcs).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
    expect(toast.error).toHaveBeenCalledTimes(1);

    mock.travarReleitura = false;
    expect(await sync(DONO)).toBe(true);
    expect(mock.rpcs).toHaveLength(1);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it.each(["processing", "cancelled"] as const)(
    "RPC de %s pendurada estoura prazo de 15 s, preserva o item na fila e libera próxima tentativa",
    async (status) => {
      const { sync } = await carregarSync();
      const item = itemPedido(`p-rpc-${status}`, status);
      localStorage.setItem(CHAVE, JSON.stringify([item]));
      mock.travarRpc = true;

      let concluida = false;
      const passada = sync(DONO).then((r) => {
        concluida = true;
        return r;
      });

      await vi.advanceTimersByTimeAsync(14_999);
      expect(concluida).toBe(false);
      expect(mock.rpcs).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(await passada).toBe(false);
      expect(concluida).toBe(true);
      expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
      expect(toast.error).toHaveBeenCalledTimes(1);

      mock.travarRpc = false;
      expect(await sync(DONO)).toBe(true);
      expect(mock.rpcs).toHaveLength(2);
      expect(localStorage.getItem(CHAVE)).toBeNull();
    },
  );

  it("passada longa ultrapassa 120 s: sincronizacaoEmVoo expira, nova passada assume e a antiga não sobrescreve storage nem emite toast", async () => {
    const { sync } = await carregarSync();
    // 10 itens × 14 s cada = 140 s (> 120 s), nenhum item estoura 15 s isolado.
    const itens = Array.from({ length: 10 }, (_, i) =>
      itemPedido(`p-lento-${i}`),
    );
    localStorage.setItem(CHAVE, JSON.stringify(itens));
    mock.atrasoRpcMs = 14_000;

    const passadaAntiga = sync(DONO);
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.rpcs).toHaveLength(1);

    // Dentro dos 120 s, mesma aba/usuário compartilha a passada em voo.
    await vi.advanceTimersByTimeAsync(60_000);
    const compartilhada = sync(DONO);
    expect(compartilhada).toBe(passadaAntiga);

    // Passados 120 s, a trava do módulo expira: nova passada assume sem esperar.
    await vi.advanceTimersByTimeAsync(PRAZO_DA_TRAVA_DA_FILA_MS - 60_000);
    const rpcsAntesDaNova = mock.rpcs.length;
    mock.atrasoRpcMs = 0;
    const itemNovo = itemPedido("p-novo-da-passada-2");
    localStorage.setItem(CHAVE, JSON.stringify([itemNovo]));

    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.info).mockClear();

    const passadaNova = sync(DONO);
    expect(passadaNova).not.toBe(passadaAntiga);
    expect(await passadaNova).toBe(true);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(mock.rpcs.length).toBeGreaterThan(rpcsAntesDaNova);

    // Agora deixa a RPC da passada antiga terminar: ela já venceu e não pode
    // reescrever o localStorage, nem disparar novas RPCs, nem emitir toast.
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.info).mockClear();
    const rpcsAposNova = mock.rpcs.length;

    await vi.advanceTimersByTimeAsync(20_000);
    expect(await passadaAntiga).toBe(false);
    expect(mock.rpcs).toHaveLength(rpcsAposNova);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("outro usuário não fica preso além de 120 s quando a passada anterior vence", async () => {
    const { sync } = await carregarSync();
    const itensA = Array.from({ length: 10 }, (_, i) => itemPedido(`p-a-${i}`));
    localStorage.setItem(CHAVE, JSON.stringify(itensA));
    mock.atrasoRpcMs = 14_000;

    const passadaA = sync(DONO);
    await vi.advanceTimersByTimeAsync(PRAZO_DA_TRAVA_DA_FILA_MS);

    // Usuário B chega após a expiração da passada de A: roda imediatamente.
    mock.sessaoId = "lojista-2";
    mock.atrasoRpcMs = 0;
    localStorage.setItem(CHAVE_B, JSON.stringify([itemPedido("p-b-1")]));

    expect(await sync("lojista-2")).toBe(true);
    expect(localStorage.getItem(CHAVE_B)).toBeNull();

    await vi.advanceTimersByTimeAsync(20_000);
    expect(await passadaA).toBe(false);
  });

  it("fila esvaziada (getItem === null) durante falha transitória NÃO ressuscita o item", async () => {
    const { sync } = await carregarSync();
    const item = itemPedido("p-esvaziado");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.erroRpc = { status: 500, message: "Internal Server Error" };
    mock.aoReceberRpc = () => {
      // Outra aba já sincronizou e removeu a chave do storage.
      localStorage.removeItem(CHAVE);
    };

    await sync(DONO);

    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("fila com JSON corrompido durante falha transitória CONTINUA preservando a reserva em memória", async () => {
    const { sync } = await carregarSync();
    const item = itemPedido("p-corrompido");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.erroRpc = { status: 500, message: "Internal Server Error" };
    mock.aoReceberRpc = () => {
      localStorage.setItem(CHAVE, "{json-quebrado");
    };

    await sync(DONO);

    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
  });
});
