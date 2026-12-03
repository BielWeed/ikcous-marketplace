// @vitest-environment jsdom
//
// FavoritesContext — efeito de tempo real:
// 1. Troca rapida de lideranca (ou saida + reentrada antes de o servidor
//    confirmar `removeChannel`) aguarda a saida pelo `realtime-saidas` e volta
//    com `favorites:<userId>` juntado e ouvindo eventos.
// 2. Desmontar enquanto aguarda a saida aborta a reabertura (nao abre canal
//    zumbi depois de `confirmarSaidas`).
// 3. Mudanca na referencia do objeto `user` mantendo o mesmo `user.id`
//    (renovacao de token) nao derruba nem reabre o canal.
// 4. Evento tardio de `.on`/BroadcastChannel apos cleanup (`cancelado`) e
//    ignorado.
import {
  FavoritesContext,
  FavoritesProvider,
} from "@/contexts/FavoritesContext";
import type { Product } from "@/types";
import { type ContextType, act, useContext, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: { id: "conta-a", email: "a@example.com" } as {
    id: string;
    email?: string;
  } | null,
  lider: true,
  leituras: 0,
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
  removeChannelSpy: vi.fn(),
  bcInstancias: [] as Array<{
    listeners: Set<(event: MessageEvent) => void>;
    postMessage: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }>,
}));

const produtos = [
  { id: "caneca", name: "Caneca azul", price: 19, images: [] },
] as unknown as Product[];

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: h.user }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: produtos,
    loading: false,
    catalogoDaRedeAplicado: true,
    catalogoErro: null,
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.lider }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      channel: (nome: string) => h.tempoReal!.channel(nome),
      removeChannel: (canal: any) => {
        h.removeChannelSpy(canal);
        return h.tempoReal!.removeChannel(canal);
      },
      auth: {
        getSession: async () => ({
          data: { session: h.user ? { user: h.user } : null },
          error: null,
        }),
      },
      from: () => ({
        select: () => ({
          eq: () => {
            h.leituras += 1;
            return Promise.resolve({
              data: [{ product_id: "caneca", created_at: "2026-01-01" }],
              error: null,
            });
          },
        }),
      }),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Sonda() {
  const ctx = useContext(FavoritesContext);
  useEffect(() => {
    void (ctx as ContextType<typeof FavoritesContext>);
  });
  return null;
}

async function drenarMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("FavoritesContext — saida serializada e estabilidade do canal", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    h.user = { id: "conta-a", email: "a@example.com" };
    h.lider = true;
    h.leituras = 0;
    h.removeChannelSpy.mockClear();
    h.bcInstancias.length = 0;
    const valores = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => valores.get(k) ?? null,
      setItem: (k: string, v: string) => {
        valores.set(k, v);
      },
      removeItem: (k: string) => {
        valores.delete(k);
      },
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        listeners = new Set<(event: MessageEvent) => void>();
        postMessage = vi.fn();
        close = vi.fn();
        constructor() {
          h.bcInstancias.push(this);
        }
        addEventListener(
          _type: string,
          listener: (event: MessageEvent) => void,
        ) {
          this.listeners.add(listener);
        }
        removeEventListener(
          _type: string,
          listener: (event: MessageEvent) => void,
        ) {
          this.listeners.delete(listener);
        }
      },
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    h.tempoReal?.confirmarSaidas();
    await drenarMicrotasks();
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function renderizar() {
    await act(async () => {
      raiz.render(
        <FavoritesProvider>
          <Sonda />
        </FavoritesProvider>,
      );
    });
    await drenarMicrotasks();
  }

  it("perder e retomar lideranca antes de confirmarSaidas volta com favorites:<userId> juntado e ouvindo", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await renderizar();
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("favorites:conta-a")).toHaveLength(1);

    h.lider = false;
    await renderizar();
    h.lider = true;
    await renderizar();

    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("favorites:conta-a")).toHaveLength(1);
    const leiturasAntes = h.leituras;
    await act(async () => {
      tempoReal.emitir("favorites");
      await vi.advanceTimersByTimeAsync(300);
    });
    await drenarMicrotasks();
    expect(h.leituras).toBe(leiturasAntes + 1);
  });

  it("desmontar enquanto aguarda confirmarSaidas nao abre canal depois da confirmacao", async () => {
    await renderizar();
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("favorites:conta-a")).toHaveLength(1);

    h.lider = false;
    await renderizar();
    h.lider = true;
    await renderizar();

    await act(async () => {
      raiz.unmount();
    });
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("favorites:conta-a")).toHaveLength(0);
    // Recria root para o afterEach desmontar sem erro.
    raiz = createRoot(hospedeiro);
  });

  it("nova referencia do objeto user com o mesmo user.id nao fecha nem reabre o canal", async () => {
    await renderizar();
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("favorites:conta-a")).toHaveLength(1);
    const saidasAntes = h.removeChannelSpy.mock.calls.length;

    // Simula TOKEN_REFRESHED / SIGNED_IN com novo objeto user de mesmo id.
    h.user = { id: "conta-a", email: "a@example.com" };
    await renderizar();

    expect(h.removeChannelSpy).toHaveBeenCalledTimes(saidasAntes);
    expect(tempoReal.juntados("favorites:conta-a")).toHaveLength(1);
  });

  it("listener do BroadcastChannel guardado apos desmontar ignora mensagem tardia", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.lider = false;
    await renderizar();
    const bc = h.bcInstancias.at(-1)!;
    const listener = Array.from(bc.listeners)[0];
    expect(listener).toBeTypeOf("function");

    await act(async () => {
      raiz.unmount();
    });
    const leiturasAntes = h.leituras;
    await act(async () => {
      listener({ data: { type: "favorites_update" } } as MessageEvent);
      await vi.advanceTimersByTimeAsync(500);
    });
    await drenarMicrotasks();
    expect(h.leituras).toBe(leiturasAntes);
    raiz = createRoot(hospedeiro);
  });
});
