// @vitest-environment jsdom
//
// Achado 3 — useOrders:
// 1. Quando o canal recebe `CLOSED`, `handleReconnect()` -> `setupRealtime()`
//    precisa recriar e reassinar um canal NOVO (não retornar no `existing` morto),
//    tirando o selo de `"reconectando"` de volta para `"conectado"` e voltando
//    a entregar eventos.
// 2. Com DUAS montagens vivas compartilhando o mesmo canal (`refCount = 2`),
//    `CLOSED` reconecta criando UM único canal novo, entrega eventos 1 vez a
//    cada montagem e preserva `refCount` (desmontar só A mantém B viva).
// 3. No teardown após debounce de 4 s, remontar rápido antes de o servidor
//    confirmar `removeChannel` espera a saída antes de criar o canal novo
//    (e desmontar durante a espera não abre canal órfão).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: { id: "u-init" } as { id: string },
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
  chamadasChannel: 0,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: h.user, isAdmin: false }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  const builder = () => {
    const promessa = Promise.resolve({ data: [], error: null, count: 0 });
    const alvo: Record<string, unknown> = {
      select: () => alvo,
      eq: () => alvo,
      order: () => alvo,
      range: () => alvo,
      limit: () => alvo,
      or: () => alvo,
      in: () => alvo,
      abortSignal: () => alvo,
      single: () => alvo,
      maybeSingle: () => alvo,
    };
    // biome-ignore lint/suspicious/noThenProperty: query builder thenable do Supabase
    alvo.then = (res: (v: unknown) => unknown, rej?: (r: unknown) => unknown) =>
      promessa.then(res, rej);
    return alvo;
  };
  return {
    supabase: {
      from: () => builder(),
      rpc: () => builder(),
      channel: (nome: string) => {
        h.chamadasChannel += 1;
        return h.tempoReal!.channel(nome);
      },
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
      functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: h.user.id } } },
          error: null,
        }),
      },
    },
  };
});

import { useOrders } from "@/hooks/useOrders";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const resultados = vi.hoisted(
  () => new Map<string, ReturnType<typeof useOrders>>(),
);

function Sonda({
  nome,
  onRealtimeEvent,
}: {
  nome: string;
  onRealtimeEvent?: (payload: unknown) => void;
}) {
  resultados.set(nome, useOrders(true, false, { onRealtimeEvent }));
  return null;
}

async function drenarMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("Achado 3 — useOrders reconecta após CLOSED e espera saída pós-4s", () => {
  const raizes: Root[] = [];
  const hosts: HTMLDivElement[] = [];
  let contador = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    contador += 1;
    h.user = { id: `ord-closed-${contador}` };
    h.chamadasChannel = 0;
    resultados.clear();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    const memoria = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => memoria.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memoria.set(k, String(v));
      },
      removeItem: (k: string) => {
        memoria.delete(k);
      },
      clear: () => memoria.clear(),
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const r of raizes.splice(0)) {
      await act(async () => {
        r.unmount();
      });
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    h.tempoReal?.confirmarSaidas();
    await drenarMicrotasks();
    for (const div of hosts.splice(0)) div.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar(
    nome: string,
    onRealtimeEvent?: (payload: unknown) => void,
  ) {
    const div = document.createElement("div");
    document.body.appendChild(div);
    hosts.push(div);
    const raiz = createRoot(div);
    raizes.push(raiz);
    await act(async () => {
      raiz.render(<Sonda nome={nome} onRealtimeEvent={onRealtimeEvent} />);
    });
    await drenarMicrotasks();
    return raiz;
  }

  async function desmontar(raiz: Root) {
    await act(async () => {
      raiz.unmount();
    });
    const idx = raizes.indexOf(raiz);
    if (idx !== -1) raizes.splice(idx, 1);
  }

  it("CLOSED recria e reassina o canal, volta o status para 'conectado' e volta a receber eventos", async () => {
    const channelId = `order_updates_${h.user.id}`;
    const onEvent = vi.fn();
    await montar("A", onEvent);
    const tempoReal = h.tempoReal!;

    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("conectado");

    // Servidor fecha o canal definitivamente (CLOSED).
    await act(async () => {
      tempoReal.simularStatus(channelId, "CLOSED");
    });
    await drenarMicrotasks();
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("reconectando");
    expect(tempoReal.juntados(channelId)).toHaveLength(0);

    // Servidor confirma a saída do canal antigo e o backoff do handleReconnect vence.
    await act(async () => {
      tempoReal.confirmarSaidas();
      await vi.advanceTimersByTimeAsync(2500);
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("conectado");

    // Novo evento de atualização chega normalmente pelo canal recriado.
    await act(async () => {
      tempoReal.emitir("marketplace_orders", {
        eventType: "UPDATE",
        new: { id: "ped-1", user_id: h.user.id, status: "processing" },
        old: { id: "ped-1" },
      });
    });
    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  it("CLOSED com duas montagens vivas (refCount=2) recria UM canal só, entrega a ambas e preserva refCount", async () => {
    const channelId = `order_updates_${h.user.id}`;
    const onEventA = vi.fn();
    const onEventB = vi.fn();
    const raizA = await montar("A", onEventA);
    await montar("B", onEventB);
    const tempoReal = h.tempoReal!;

    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(h.chamadasChannel).toBe(1);

    await act(async () => {
      tempoReal.simularStatus(channelId, "CLOSED");
    });
    await drenarMicrotasks();
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("reconectando");
    expect(resultados.get("B")?.realtimeConnectionStatus).toBe("reconectando");

    await act(async () => {
      tempoReal.confirmarSaidas();
      await vi.advanceTimersByTimeAsync(3500);
    });
    await drenarMicrotasks();

    // Exatamente 1 canal recriado (sem duplicar entre os 2 timers de handleReconnect).
    expect(h.chamadasChannel).toBe(2);
    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("conectado");
    expect(resultados.get("B")?.realtimeConnectionStatus).toBe("conectado");

    await act(async () => {
      tempoReal.emitir("marketplace_orders", {
        eventType: "UPDATE",
        new: { id: "ped-2", user_id: h.user.id, status: "shipping" },
        old: { id: "ped-2" },
      });
    });
    expect(onEventA).toHaveBeenCalledTimes(1);
    expect(onEventB).toHaveBeenCalledTimes(1);

    // Desmontar só A e passar dos 4 s: B continua viva e o canal segue juntado!
    await desmontar(raizA);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(tempoReal.juntados(channelId)).toHaveLength(1);

    await act(async () => {
      tempoReal.emitir("marketplace_orders", {
        eventType: "UPDATE",
        new: { id: "ped-2", user_id: h.user.id, status: "delivered" },
        old: { id: "ped-2" },
      });
    });
    expect(onEventA).toHaveBeenCalledTimes(1);
    expect(onEventB).toHaveBeenCalledTimes(2);
  });

  it("teardown pós-4s + remonte rápido antes de confirmarSaidas espera a saída e volta a ouvir (e desmontar antes não abre canal)", async () => {
    const channelId = `order_updates_${h.user.id}`;
    const onEventB = vi.fn();
    const raizA = await montar("A");
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados(channelId)).toHaveLength(1);

    // Desmonta A e deixa o debounce de 4 s disparar removeChannel (ainda sem confirmar!).
    await desmontar(raizA);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(tempoReal.juntados(channelId)).toHaveLength(0);

    // Monta B ANTES de confirmarSaidas().
    const raizB = await montar("B", onEventB);
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(resultados.get("B")?.realtimeConnectionStatus).toBe("conectado");

    await act(async () => {
      tempoReal.emitir("marketplace_orders", {
        eventType: "UPDATE",
        new: { id: "ped-3", user_id: h.user.id, status: "processing" },
        old: { id: "ped-3" },
      });
    });
    expect(onEventB).toHaveBeenCalledTimes(1);

    // Borda: teardown pós-4s -> remonta C -> desmonta C ANTES de confirmarSaidas() não abre canal.
    await desmontar(raizB);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    const raizC = await montar("C");
    await desmontar(raizC);
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados(channelId)).toHaveLength(0);
  });
});
