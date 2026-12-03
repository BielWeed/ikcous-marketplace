// @vitest-environment jsdom
//
// Regressão da Peça 3 do Trem 8: no iPhone/iPad fora do app instalado na Tela
// de Início, o Safari não expõe Web Push (`isSupported === false`). Sem o ramo
// `precisaInstalarNoIos`, a seção "Ajustes" de AdminPushView sumia inteira e o
// lojista não via os passos `PASSOS_PARA_INSTALAR_NO_IOS`.
import { PASSOS_PARA_INSTALAR_NO_IOS } from "@/lib/avisos-do-aparelho";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hook = vi.hoisted(() => ({
  isSupported: false,
  permission: "default" as NotificationPermission,
  subscription: null as unknown,
  subscribe: vi.fn(),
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
  usePushNotifications: () => hook,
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
    rpc: () => Promise.resolve({ data: 0, error: null }),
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

describe("AdminPushView — instruções de instalar no iOS fora do modo standalone", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let standalone = false;
  let userAgentOriginal: PropertyDescriptor | undefined;
  let platformOriginal: PropertyDescriptor | undefined;
  let maxTouchPointsOriginal: PropertyDescriptor | undefined;

  function definirAparelho(ua: string, platform = "iPhone", touchPoints = 5) {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () => ua,
    });
    Object.defineProperty(navigator, "platform", {
      configurable: true,
      get: () => platform,
    });
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      get: () => touchPoints,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    hook.isSupported = false;
    hook.permission = "default";
    hook.subscription = null;
    hook.subscribe = vi.fn();
    standalone = false;
    userAgentOriginal = Object.getOwnPropertyDescriptor(
      Navigator.prototype,
      "userAgent",
    );
    platformOriginal = Object.getOwnPropertyDescriptor(
      Navigator.prototype,
      "platform",
    );
    maxTouchPointsOriginal = Object.getOwnPropertyDescriptor(
      Navigator.prototype,
      "maxTouchPoints",
    );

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
      matches: query === "(display-mode: standalone)" ? standalone : false,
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
    for (const [prop, desc] of [
      ["userAgent", userAgentOriginal],
      ["platform", platformOriginal],
      ["maxTouchPoints", maxTouchPointsOriginal],
    ] as const) {
      if (desc) Object.defineProperty(navigator, prop, desc);
      else Reflect.deleteProperty(navigator, prop);
    }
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

  it("iPhone no Safari (fora do app instalado): exibe Ajustes com os passos de instalação no iOS", async () => {
    definirAparelho(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );
    await abrirTela();

    const ajustes = botaoCom("Ajustes");
    expect(ajustes).toBeDefined();
    await act(async () => {
      ajustes!.click();
    });

    expect(texto()).toContain("Instalar no iOS");
    for (const passo of PASSOS_PARA_INSTALAR_NO_IOS) {
      expect(texto()).toContain(passo);
    }
    expect(botaoCom("Ligar avisos neste aparelho")).toBeUndefined();
  });

  it("iPad (MacIntel com toque, fora do app instalado): exibe os passos de instalação no iOS", async () => {
    definirAparelho(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      "MacIntel",
      5,
    );
    await abrirTela();

    const ajustes = botaoCom("Ajustes");
    expect(ajustes).toBeDefined();
    await act(async () => {
      ajustes!.click();
    });

    expect(texto()).toContain("Instalar no iOS");
    expect(texto()).toContain(PASSOS_PARA_INSTALAR_NO_IOS[0]);
  });

  it("CONTROLE — iPhone já instalado em standalone com push suportado mostra o botão de ligar, não instalar", async () => {
    definirAparelho(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );
    standalone = true;
    hook.isSupported = true;
    await abrirTela();

    const ajustes = botaoCom("Ajustes");
    expect(ajustes).toBeDefined();
    await act(async () => {
      ajustes!.click();
    });

    expect(texto()).not.toContain("Instalar no iOS");
    expect(botaoCom("Ligar avisos neste aparelho")).toBeDefined();
  });

  it("CONTROLE — iPhone já inscrito e com permissão granted não exibe instalar", async () => {
    definirAparelho(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );
    hook.permission = "granted";
    hook.subscription = { endpoint: "https://push.example/ja-inscrito" };
    await abrirTela();

    expect(botaoCom("Ajustes")).toBeUndefined();
    expect(texto()).not.toContain("Instalar no iOS");
  });
});
