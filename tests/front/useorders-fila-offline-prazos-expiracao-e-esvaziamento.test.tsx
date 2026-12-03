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
import { act } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  sessaoId: "lojista-1" as string | null,
  travarSessao: false,
  atrasoSessaoMs: 0,
  resolverSessao: null as null | (() => void),
  travarReleitura: false,
  atrasoReleituraMs: 0,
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
        if (mock.atrasoSessaoMs > 0) {
          const atraso = mock.atrasoSessaoMs;
          await new Promise<void>((resolve) => setTimeout(resolve, atraso));
        }
        return {
          data: {
            session: mock.sessaoId ? { user: { id: mock.sessaoId } } : null,
          },
          error: null,
        };
      }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: () => {} } },
      })),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            abortSignal: () => Promise.resolve({ data: [], error: null }),
          }),
          single: () => {
            if (mock.travarReleitura) return new Promise<never>(() => {});
            if (mock.atrasoReleituraMs > 0) {
              const atraso = mock.atrasoReleituraMs;
              return new Promise((resolve) =>
                setTimeout(
                  () =>
                    resolve({
                      data: { status: mock.statusServidor },
                      error: null,
                    }),
                  atraso,
                ),
              );
            }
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

// @ts-expect-error flag interna do React, sem tipo público — padrão do projeto.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function carregarSync() {
  vi.resetModules();
  const [modulo, religador, recuo] = await Promise.all([
    import("@/hooks/useOrders"),
    import("@/lib/religar-fila-offline"),
    import("@/lib/recuo-da-fila-offline"),
  ]);
  return {
    sync: modulo._syncOfflineOrderUpdatesParaTeste,
    useOrders: modulo.useOrders,
    paradasDaInstancia: religador.paradasPelaRede,
    falhasDaInstancia: recuo.falhasPassageirasDaFila,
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
    mock.atrasoSessaoMs = 0;
    mock.resolverSessao = null;
    mock.travarReleitura = false;
    mock.atrasoReleituraMs = 0;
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

  it("passada longa que cruza 120 s: sincronizacaoEmVoo expira, nova passada assume e a antiga não sobrescreve storage nem emite toast", async () => {
    const { sync, falhasDaInstancia } = await carregarSync();
    // 3 itens × 41 s (sessão 9 s + releitura 9 s + sessão2 9 s + RPC 14 s):
    // item 0 (0..41 s), item 1 (41..82 s), item 2 inicia em 82 s (38 s >= 30 s)
    // e cruza o teto de 120 s em 123 s.
    const itens = [
      itemPedido("p-lento-0"),
      itemPedido("p-lento-1"),
      itemPedido("p-lento-2"),
    ];
    localStorage.setItem(CHAVE, JSON.stringify(itens));
    mock.atrasoSessaoMs = 9_000;
    mock.atrasoReleituraMs = 9_000;
    mock.atrasoRpcMs = 14_000;

    const passadaAntiga = sync(DONO);
    await vi.advanceTimersByTimeAsync(60_000);

    // Dentro dos 120 s, mesma aba/usuário compartilha a passada em voo.
    const compartilhada = sync(DONO);
    expect(compartilhada).toBe(passadaAntiga);

    // Passados 120 s, a trava do módulo expira: nova passada assume sem esperar.
    await vi.advanceTimersByTimeAsync(PRAZO_DA_TRAVA_DA_FILA_MS - 60_000);
    const rpcsAntesDaNova = mock.rpcs.length;
    mock.atrasoSessaoMs = 0;
    mock.atrasoReleituraMs = 0;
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

    // Agora deixa a RPC da passada antiga terminar: como foi substituída na
    // mesma aba, não reescreve storage, não marca falhasPassageirasDaFila, nem
    // dispara novas RPCs ou toasts.
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.info).mockClear();
    const rpcsAposNova = mock.rpcs.length;

    await vi.advanceTimersByTimeAsync(20_000);
    expect(await passadaAntiga).toBe(false);
    expect(mock.rpcs).toHaveLength(rpcsAposNova);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(falhasDaInstancia.has(CHAVE)).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("outro usuário não fica preso além de 120 s quando a passada anterior vence", async () => {
    const { sync } = await carregarSync();
    const itensA = [
      itemPedido("p-a-0"),
      itemPedido("p-a-1"),
      itemPedido("p-a-2"),
    ];
    localStorage.setItem(CHAVE, JSON.stringify(itensA));
    mock.atrasoSessaoMs = 9_000;
    mock.atrasoReleituraMs = 9_000;
    mock.atrasoRpcMs = 14_000;

    const passadaA = sync(DONO);
    await vi.advanceTimersByTimeAsync(PRAZO_DA_TRAVA_DA_FILA_MS);

    // Usuário B chega após a expiração da passada de A: roda imediatamente.
    mock.sessaoId = "lojista-2";
    mock.atrasoSessaoMs = 0;
    mock.atrasoReleituraMs = 0;
    mock.atrasoRpcMs = 0;
    localStorage.setItem(CHAVE_B, JSON.stringify([itemPedido("p-b-1")]));

    expect(await sync("lojista-2")).toBe(true);
    expect(localStorage.getItem(CHAVE_B)).toBeNull();

    await vi.advanceTimersByTimeAsync(20_000);
    expect(await passadaA).toBe(false);
  });

  it("fila esvaziada (getItem === null) durante falha transitória NÃO ressuscita o item nem exibe toast.error/toast.success falso", async () => {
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
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.dismiss).toHaveBeenCalledWith("toast-sync");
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

  it("parada cooperativa antes de 120 s salva progresso no storage e continua automaticamente sem reenviar os gravados", async () => {
    const { useOrders } = await carregarSync();
    // 10 pedidos × 14 s = 140 s (> 120 s); com margem de 30 s, para
    // cooperativamente após 7 itens (98 s), grava os 3 restantes e continua.
    const itens = Array.from({ length: 10 }, (_, i) =>
      itemPedido(`p-coop-${i}`),
    );
    localStorage.setItem(CHAVE, JSON.stringify(itens));
    mock.atrasoRpcMs = 14_000;

    function Sonda() {
      useOrders(false, true);
      return null;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Sonda />);
      });
      // 1 s da passada inicial + 98 s dos 7 primeiros itens.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000 + 98_000);
      });
      // Progresso dos 7 já gravados foi persistido: só os 3 restantes na fila.
      const restanteAposParada = JSON.parse(
        localStorage.getItem(CHAVE) ?? "[]",
      ) as { orderId: string }[];
      expect(restanteAposParada.map((i) => i.orderId)).toEqual([
        "p-coop-7",
        "p-coop-8",
        "p-coop-9",
      ]);
      expect(mock.rpcs).toHaveLength(7);

      // A continuação automática dispara 1 s depois com nova trava e conclui os 3.
      mock.atrasoRpcMs = 0;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(localStorage.getItem(CHAVE)).toBeNull();
      expect(mock.rpcs.map((r) => r.args.p_order_id)).toEqual(
        itens.map((i) => i.orderId),
      );
      expect(toast.success).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("fallback quando 1 item cruza 120 s em aba única marca falhasPassageirasDaFila e recuo retenta em 30 s", async () => {
    const { useOrders, falhasDaInstancia } = await carregarSync();
    // 3 itens × 41 s (sessão 9 s + releitura 9 s + sessão2 9 s + RPC 14 s):
    // item 0 (0..41 s), item 1 (41..82 s), item 2 inicia em 82 s (38 s >= 30 s)
    // e cruza o teto de 120 s em 123 s.
    const itens = [
      itemPedido("p-cruza-0"),
      itemPedido("p-cruza-1"),
      itemPedido("p-cruza-2"),
    ];
    localStorage.setItem(CHAVE, JSON.stringify(itens));
    mock.atrasoSessaoMs = 9_000;
    mock.atrasoReleituraMs = 9_000;
    mock.atrasoRpcMs = 14_000;

    function Sonda() {
      useOrders(false, true);
      return null;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Sonda />);
      });
      // 1 s do agendamento + 125 s para o 3º item retornar depois dos 120 s.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000 + 125_000);
      });
      expect(falhasDaInstancia.has(CHAVE)).toBe(true);
      expect(localStorage.getItem(CHAVE)).not.toBeNull();

      // Rede normaliza; o recuo de 30 s (+ 1 s da passada) retenta sozinho.
      mock.atrasoSessaoMs = 0;
      mock.atrasoReleituraMs = 0;
      mock.atrasoRpcMs = 0;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      expect(localStorage.getItem(CHAVE)).toBeNull();
      expect(toast.success).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("segunda passada que sai cedo (rede cai antes dela) preserva falhasPassageirasDaFila da primeira passada", async () => {
    const { sync, falhasDaInstancia } = await carregarSync();
    const item1 = itemPedido("p-falhou-1");
    const item2 = { ...itemPedido("p-novo-2"), timestamp: Date.now() + 1 };
    localStorage.setItem(CHAVE, JSON.stringify([item1]));
    mock.erroRpc = { status: 500, message: "Internal Server Error" };
    let online = true;
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
    mock.aoReceberRpc = () => {
      // Entra item2 durante a 1ª RPC; a rede cai logo após o erro para que a
      // 2ª passada (se disparada) ou saída antecipada não limpe a marca.
      localStorage.setItem(CHAVE, JSON.stringify([item1, item2]));
      // Na chamada da 2ª passada, a leitura de `localStorage` lança SecurityError.
      const realGetItem = localStorage.getItem;
      let leituras = 0;
      vi.spyOn(localStorage, "getItem").mockImplementation((k: string) => {
        leituras += 1;
        // 1ª leitura pós-RPC é a mescla da 1ª passada; 2ª é o início da 2ª passada.
        if (leituras >= 2) {
          throw new DOMException("bloqueado", "SecurityError");
        }
        return realGetItem(k);
      });
    };

    await sync(DONO);

    expect(falhasDaInstancia.has(CHAVE)).toBe(true);
    online = true;
  });

  it("troca rápida A -> B -> A enquanto A está saudável NÃO invalida a primeira passada de A", async () => {
    const { sync } = await carregarSync();
    localStorage.setItem(CHAVE, JSON.stringify([itemPedido("p-a-saudavel")]));
    localStorage.setItem(CHAVE_B, JSON.stringify([itemPedido("p-b-meio")]));
    mock.atrasoRpcMs = 5_000;

    // A começa em t = 0 (saudável).
    const passadaA1 = sync(DONO);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mock.rpcs).toHaveLength(1);

    // Em t = 1 s entra B; em t = 2 s entra A novamente (enfileirado atrás de B).
    const passadaB = sync("lojista-2");
    await vi.advanceTimersByTimeAsync(1_000);
    const passadaA2 = sync(DONO);

    // Antes de A1 terminar, troca a sessão para B (para B rodar assim que A1
    // concluir a RPC em t = 5 s — A1 já passou pela conferência de sessão).
    mock.sessaoId = "lojista-2";
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await passadaA1).toBe(true);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.success).toHaveBeenCalledTimes(1);

    // B executa em seguida e esvazia a fila de B.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await passadaB).toBe(true);
    expect(localStorage.getItem(CHAVE_B)).toBeNull();

    // A2 executa por fim com a fila de A já vazia.
    mock.sessaoId = DONO;
    expect(await passadaA2).toBe(false);
  });
});
