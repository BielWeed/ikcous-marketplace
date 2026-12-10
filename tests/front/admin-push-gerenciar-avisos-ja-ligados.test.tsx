// @vitest-environment jsdom
//
// Regressão: quando o aparelho já tinha inscrição no navegador (`subscription`
// preenchida e `permission === "granted"`), fechar o cartão do Início ou
// recarregar o painel escondia o cartão permanentemente e `AdminPushView`
// também escondia "Ajustes", deixando a lojista sem nenhum controle no painel
// para desligar ou religar uma inscrição defeituosa.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { hook, selectDeInscritos } = vi.hoisted(() => ({
  hook: {
    isSupported: true,
    permission: "granted" as NotificationPermission,
    subscription: { endpoint: "https://push.example/quebrada" } as unknown,
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  },
  selectDeInscritos: { vezes: 0 },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { realTimeSalesAlerts: false },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({
    isSupported: hook.isSupported,
    permission: hook.permission,
    subscription: hook.subscription,
    subscribe: hook.subscribe,
    unsubscribe: hook.unsubscribe,
  }),
}));
vi.mock("@/hooks/useVOR", () => ({
  useVOR: () => ({ recordAction: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "push_notifications_log") {
        return {
          select: () => ({
            not: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      if (tabela === "vw_produtos_public") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                order: () => ({
                  range: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
          eq: () => ({
            order: () =>
              Object.assign(Promise.resolve({ data: [], error: null }), {
                range: () => Promise.resolve({ data: [], error: null }),
              }),
          }),
        }),
      };
    },
    rpc: (nome: string, args?: { p_segment?: string }) => {
      if (nome === "get_segmented_push_count" && args?.p_segment === "all") {
        selectDeInscritos.vezes += 1;
        return Promise.resolve({ data: 2, error: null });
      }
      return Promise.resolve({ data: 0, error: null });
    },
    functions: { invoke: vi.fn() },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function esperar(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("AdminPushView — aparelho já inscrito pode religar ou desligar em Ajustes", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    hook.isSupported = true;
    hook.permission = "granted";
    hook.subscription = { endpoint: "https://push.example/quebrada" };
    hook.subscribe = vi.fn();
    hook.unsubscribe = vi.fn();
    selectDeInscritos.vezes = 0;

    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function abrirTela() {
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(<AdminPushView onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await esperar(50);
    });
  }

  const texto = () => hospedeiro.textContent ?? "";
  const botaoCom = (parte: string) =>
    Array.from(hospedeiro.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => (b.textContent ?? "").includes(parte),
    );

  it("exibe Ajustes com Religar e Desligar (sem mostrar 'Ligar avisos neste aparelho')", async () => {
    await abrirTela();

    const ajustes = botaoCom("Ajustes");
    expect(ajustes).toBeDefined();
    await act(async () => {
      ajustes!.click();
    });

    expect(texto()).not.toContain("Ligar avisos neste aparelho");
    expect(botaoCom("Religar avisos neste aparelho")).toBeDefined();
    expect(botaoCom("Desligar avisos neste aparelho")).toBeDefined();
  });

  it("Religar avisos neste aparelho chama unsubscribe antes de subscribe e atualiza a contagem", async () => {
    const ordem: string[] = [];
    hook.unsubscribe = vi.fn(async () => {
      ordem.push("unsubscribe");
      return true;
    });
    hook.subscribe = vi.fn(async () => {
      ordem.push("subscribe");
      return { endpoint: "https://push.example/nova" };
    });

    await abrirTela();
    await act(async () => {
      botaoCom("Ajustes")!.click();
    });
    const antes = selectDeInscritos.vezes;

    await act(async () => {
      botaoCom("Religar avisos neste aparelho")!.click();
    });
    await act(async () => {
      await esperar(50);
    });

    expect(ordem).toEqual(["unsubscribe", "subscribe"]);
    expect(selectDeInscritos.vezes).toBeGreaterThan(antes);
  });

  it("Desligar avisos neste aparelho chama unsubscribe e atualiza a contagem", async () => {
    hook.unsubscribe = vi.fn(async () => true);

    await abrirTela();
    await act(async () => {
      botaoCom("Ajustes")!.click();
    });
    const antes = selectDeInscritos.vezes;

    await act(async () => {
      botaoCom("Desligar avisos neste aparelho")!.click();
    });
    await act(async () => {
      await esperar(50);
    });

    expect(hook.unsubscribe).toHaveBeenCalledTimes(1);
    expect(hook.subscribe).not.toHaveBeenCalled();
    expect(selectDeInscritos.vezes).toBeGreaterThan(antes);
  });
});
