// @vitest-environment jsdom
//
// Concorrencia de "Marcar todas como lidas":
// 1. NotificationsView: dois cliques sincronos no mesmo tick (antes de o React
//    re-renderizar `disabled={marcandoTodas}`) disparam `markAllAsRead` UMA vez.
// 2. NotificationContext: duas chamadas concorrentes de `markAllAsRead` para a
//    mesma conta geram apenas UM UPDATE; apos o prazo de 15s (retry) ou na
//    troca direta para outra conta (A->B), a outra conta/tentativa segue livre.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  user: { id: "cliente-a" } as { id: string } | null,
  updates: [] as string[],
  updateGates: new Map<
    string,
    Promise<{ data: { id: string }[]; error: null }>
  >(),
}));

const toastMock = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: estado.user, loading: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({
    isSupported: false,
    permission: "default",
    subscription: null,
    semConta: false,
    sondado: true,
    subscribe: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => {
        let userId = "";
        let isCampanha = false;
        const q = {
          eq: (_c: string, v: string) => {
            userId = v;
            return q;
          },
          is: () => {
            isCampanha = true;
            return q;
          },
          order: () => q,
          limit: () => {
            if (isCampanha) return Promise.resolve({ data: [], error: null });
            return Promise.resolve({
              data: [
                {
                  id: `aviso-${userId}`,
                  usuario_id: userId,
                  titulo: `Aviso ${userId}`,
                  mensagem: "msg",
                  tipo: "info",
                  lida: false,
                  created_at: new Date().toISOString(),
                  acao: null,
                  dados: null,
                },
              ],
              error: null,
            });
          },
        };
        return q;
      },
      update: () => {
        let dono = "";
        const chain: any = {
          in: () => chain,
          eq: (col: string, val: unknown) => {
            if (col === "usuario_id") dono = String(val);
            return chain;
          },
          select: () => chain,
          // biome-ignore lint/suspicious/noThenProperty: mock do query builder Supabase
          then: (
            resolve: (v: { data: { id: string }[]; error: null }) => void,
            reject?: (e: unknown) => void,
          ) => {
            estado.updates.push(dono);
            const p =
              estado.updateGates.get(dono) ??
              Promise.resolve({ data: [{ id: `aviso-${dono}` }], error: null });
            return p.then(resolve, reject);
          },
        };
        return chain;
      },
    }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => Promise.resolve(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T>() {
  let resolver!: (v: T) => void;
  const promessa = new Promise<T>((res) => {
    resolver = res;
  });
  return { promessa, resolver };
}

describe("Notificacoes — trava sincrona em NotificationsView e por conta em NotificationContext", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    estado.user = { id: "cliente-a" };
    estado.updates = [];
    estado.updateGates.clear();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: ((e: MessageEvent) => void) | null = null;
        postMessage = vi.fn();
        close = vi.fn();
        addEventListener = vi.fn();
        removeEventListener = vi.fn();
      },
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("NotificationsView + NotificationContext: dois cliques sincronos no mesmo tick disparam apenas 1 UPDATE", async () => {
    const { NotificationProvider } = await import(
      "@/contexts/NotificationContext"
    );
    const { NotificationsView } = await import(
      "@/views/customer/NotificationsView"
    );

    const gateA = deferred<{ data: { id: string }[]; error: null }>();
    estado.updateGates.set("cliente-a", gateA.promessa);

    await act(async () => {
      raiz.render(
        <NotificationProvider>
          <NotificationsView />
        </NotificationProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const botao = host.querySelector<HTMLButtonElement>(
      'button[title="Marcar todas como lidas"]',
    )!;
    expect(botao).not.toBeNull();

    await act(async () => {
      botao.click();
      botao.click();
    });

    expect(estado.updates).toEqual(["cliente-a"]);

    await act(async () => {
      gateA.resolver({ data: [{ id: "aviso-cliente-a" }], error: null });
    });
  });

  it("NotificationContext: chamadas concorrentes na mesma conta geram 1 UPDATE, mas troca direta A->B nao bloqueia B", async () => {
    const { NotificationProvider } = await import(
      "@/contexts/NotificationContext"
    );
    const { useNotificationCenter } = await import(
      "@/contexts/NotificationContextCore"
    );

    let centro!: ReturnType<typeof useNotificationCenter>;
    function Sonda() {
      const ctx = useNotificationCenter();
      useEffect(() => {
        centro = ctx;
      });
      return null;
    }

    const renderizar = () =>
      act(async () => {
        raiz.render(
          <NotificationProvider>
            <Sonda />
          </NotificationProvider>,
        );
      });

    await renderizar();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const gateA = deferred<{ data: { id: string }[]; error: null }>();
    estado.updateGates.set("cliente-a", gateA.promessa);

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    await act(async () => {
      p1 = centro.markAllAsRead();
      p2 = centro.markAllAsRead();
    });
    expect(estado.updates).toEqual(["cliente-a"]);

    // Troca direta de conta A -> B enquanto A ainda esta em voo: B nao fica bloqueada por A.
    estado.user = { id: "cliente-b" };
    await renderizar();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    await act(async () => {
      await centro.markAllAsRead();
    });
    expect(estado.updates).toEqual(["cliente-a", "cliente-b"]);

    await act(async () => {
      gateA.resolver({ data: [{ id: "aviso-cliente-a" }], error: null });
      await p1;
      await p2;
    });
  });
});
