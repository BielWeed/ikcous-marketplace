// @vitest-environment jsdom
//
// useRealtimeUpdate — serializacao de saida do canal `"pwa-system-signals"`:
// 1. Desmontar e remontar (ou trocar userId/lider) antes de o servidor
//    confirmar `removeChannel` nao deixa `"pwa-system-signals"` surdo apos os
//    400ms do setupRealtime.
// 2. Desmontar enquanto aguarda `confirmarSaidas` aborta sem abrir canal zumbi.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      channel: (nome: string) => h.tempoReal!.channel(nome),
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function drenarMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("useRealtimeUpdate — saida serializada de pwa-system-signals", () => {
  let raiz: Root;
  let host: HTMLDivElement;
  let aoPing: ReturnType<typeof vi.fn<(v?: string) => void>>;
  let Prova: (props: { userId?: string }) => null;

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: ((e: MessageEvent) => void) | null = null;
        postMessage = vi.fn();
        close = vi.fn();
      },
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
    aoPing = vi.fn<(v?: string) => void>();
    const { useRealtimeUpdate } = await import("@/hooks/useRealtimeUpdate");
    Prova = ({ userId }) => {
      useRealtimeUpdate(aoPing, userId);
      return null;
    };
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    h.tempoReal?.confirmarSaidas();
    await drenarMicrotasks();
    host.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("desmontar e remontar antes de confirmarSaidas volta com pwa-system-signals juntado e ouvindo", async () => {
    await act(async () => raiz.render(<Prova userId="user-1" />));
    await act(async () => vi.advanceTimersByTimeAsync(400));
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("pwa-system-signals")).toHaveLength(1);

    await act(async () => raiz.unmount());
    raiz = createRoot(host);
    await act(async () => raiz.render(<Prova userId="user-1" />));
    await act(async () => vi.advanceTimersByTimeAsync(400));

    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("pwa-system-signals")).toHaveLength(1);

    await act(async () => {
      tempoReal.emitir(undefined as unknown as string, {
        payload: { version: "2.0.1" },
      });
    });
    expect(aoPing).toHaveBeenCalledWith("2.0.1");
  });

  it("desmontar enquanto aguarda confirmarSaidas nao abre o canal depois", async () => {
    await act(async () => raiz.render(<Prova userId="user-1" />));
    await act(async () => vi.advanceTimersByTimeAsync(400));
    const tempoReal = h.tempoReal!;

    await act(async () => raiz.render(<Prova userId="user-2" />));
    await act(async () => vi.advanceTimersByTimeAsync(400));
    await act(async () => raiz.unmount());

    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("pwa-system-signals")).toHaveLength(0);
    raiz = createRoot(host);
  });
});
