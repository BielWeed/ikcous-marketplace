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
  reentrarClosedNoRemove: false,
  falharProximoChannel: false,
  ultimoCanalCriado: null as null | { aoMudar?: (status: string) => void },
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
        if (h.falharProximoChannel) {
          h.falharProximoChannel = false;
          throw new Error("falha transitória ao abrir canal");
        }
        const canal = h.tempoReal!.channel(nome);
        h.ultimoCanalCriado = canal;
        return canal;
      },
      removeChannel: (canal: any) => {
        const promessa = h.tempoReal!.removeChannel(canal);
        // Replica `@supabase/phoenix@2.117.2` (`channel.js:242-251`):
        // `channel.leave()` invoca `onClose()` sincronamente e reentra no
        // callback de `subscribe("CLOSED")` antes de `removeChannel` retornar.
        if (h.reentrarClosedNoRemove) {
          canal?.aoMudar?.("CLOSED");
        }
        return promessa;
      },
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
  onReconciliar,
}: {
  nome: string;
  onRealtimeEvent?: (payload: unknown) => void;
  onReconciliar?: () => void;
}) {
  resultados.set(
    nome,
    useOrders(true, false, { onRealtimeEvent, onReconciliar }),
  );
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
    h.reentrarClosedNoRemove = false;
    h.falharProximoChannel = false;
    h.ultimoCanalCriado = null;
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
    onReconciliar?: () => void,
  ) {
    const div = document.createElement("div");
    document.body.appendChild(div);
    hosts.push(div);
    const raiz = createRoot(div);
    raizes.push(raiz);
    await act(async () => {
      raiz.render(
        <Sonda
          nome={nome}
          onRealtimeEvent={onRealtimeEvent}
          onReconciliar={onReconciliar}
        />,
      );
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

  it("reentrância síncrona de CLOSED dentro de removeChannel (@supabase/phoenix) dispara handleReconnect UMA única vez", async () => {
    const channelId = `order_updates_${h.user.id}`;
    // Zera o jitter para distinguir retryCount 0->1 (1000ms) de 0->2 (1500ms).
    vi.spyOn(Math, "random").mockReturnValue(0);
    h.reentrarClosedNoRemove = true;

    await montar("A");
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados(channelId)).toHaveLength(1);

    await act(async () => {
      tempoReal.simularStatus(channelId, "CLOSED");
    });
    await drenarMicrotasks();

    // Com reentrância barrada, handleReconnect rodou 1 vez (backoff = 1000ms).
    // Se rodou 2 vezes (bug), cancelou 1000ms e agendou 1500ms — em 1100ms
    // ainda não terá reconectado.
    await act(async () => {
      tempoReal.confirmarSaidas();
      await vi.advanceTimersByTimeAsync(1100);
    });
    await drenarMicrotasks();

    expect(h.chamadasChannel).toBe(2);
    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("conectado");
  });

  it("callback tardio (SUBSCRIBED zumbi) de canal morto enquanto channel===null é ignorado e não consome a reconciliação", async () => {
    const channelId = `order_updates_${h.user.id}`;
    const onReconciliar = vi.fn();
    await montar("A", undefined, onReconciliar);
    const tempoReal = h.tempoReal!;
    const canalMorto = h.ultimoCanalCriado!;

    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("conectado");
    onReconciliar.mockClear();

    await act(async () => {
      tempoReal.simularStatus(channelId, "CLOSED");
    });
    await drenarMicrotasks();
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("reconectando");

    // Enquanto channel===null (antes do timer recriar o novo canal), chega um
    // SUBSCRIBED zumbi no canal morto: precisa ser 100% descartado.
    await act(async () => {
      canalMorto.aoMudar?.("SUBSCRIBED");
    });
    await drenarMicrotasks();
    expect(onReconciliar).not.toHaveBeenCalled();
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("reconectando");

    // Agora sim o timer vence, recria o canal #2 e o SUBSCRIBED legítimo reconcilia.
    await act(async () => {
      tempoReal.confirmarSaidas();
      await vi.advanceTimersByTimeAsync(2500);
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(resultados.get("A")?.realtimeConnectionStatus).toBe("conectado");
    expect(onReconciliar).toHaveBeenCalledTimes(1);
  });

  it("erro no catch de abrirCanal após a criadora desmontar durante await ainda aciona handleReconnect da montagem viva", async () => {
    const channelId = `order_updates_${h.user.id}`;
    vi.spyOn(console, "error").mockImplementation(() => {});

    // 1. Deixa uma saída pendente pós-4s para que B aguarde em aguardarSaidaDoCanal.
    const raizA = await montar("A");
    const tempoReal = h.tempoReal!;
    await desmontar(raizA);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });

    // 2. B inicia setupRealtime (aguardando saída), C entra no mesmo canal (refCount=2),
    //    e B (criadora) desmonta antes da saída confirmar (refCount=1, só C viva).
    const raizB = await montar("B");
    await montar("C");
    await desmontar(raizB);

    // 3. A próxima criação do canal lança erro transitório no catch de abrirCanal.
    h.falharProximoChannel = true;
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();
    expect(resultados.get("C")?.realtimeConnectionStatus).toBe("reconectando");
    expect(tempoReal.juntados(channelId)).toHaveLength(0);

    // 4. C (viva) recebeu o aviso do catch e agendou seu próprio handleReconnect.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados(channelId)).toHaveLength(1);
    expect(resultados.get("C")?.realtimeConnectionStatus).toBe("conectado");
  });
});
