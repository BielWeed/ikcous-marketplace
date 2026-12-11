// @vitest-environment jsdom
//
// Regressão: App.handleBack (seta do topo e gesto de borda) ignorava
// `history.state.folhaDePolitica`. Em Minha Conta > Privacidade aberta sem
// `state.from` (ou com `loginTrocado`), a seta ou o gesto saíam da Conta para
// a vitrine e perdiam o texto digitado em vez de só fechar a seção.
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { type ReactNode, act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gestoDeVoltar = vi.hoisted(() => ({
  aoVoltar: null as (() => void) | null,
}));

vi.mock("framer-motion", async () => {
  const React = await import("react");
  const PROPS_DE_ANIMACAO = new Set([
    "initial",
    "animate",
    "exit",
    "transition",
    "variants",
    "custom",
    "layout",
    "layoutId",
    "whileTap",
    "whileHover",
    "whileInView",
    "whileDrag",
    "drag",
    "dragConstraints",
    "dragElastic",
    "onDragEnd",
    "onAnimationComplete",
    "onAnimationStart",
  ]);
  const criar = (tag: string) =>
    function DubleDeMotion({ children, ...resto }: Record<string, unknown>) {
      const limpo = Object.fromEntries(
        Object.entries(resto).filter(
          ([chave]) => !PROPS_DE_ANIMACAO.has(chave),
        ),
      );
      return React.createElement(tag, limpo, children as React.ReactNode);
    };
  const cache = new Map<string, unknown>();
  const motion = new Proxy({} as Record<string, unknown>, {
    get: (_alvo, tag) => {
      if (typeof tag !== "string") return undefined;
      if (!cache.has(tag)) cache.set(tag, criar(tag));
      return cache.get(tag);
    },
  });
  function AnimatePresence({ children }: { readonly children?: unknown }) {
    return React.createElement(
      React.Fragment,
      null,
      children as React.ReactNode,
    );
  }
  return { motion, AnimatePresence, useReducedMotion: () => true };
});

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: () => <div data-testid="home" />,
}));
vi.mock("@/views/customer/ProfileView", () => ({
  ProfileView: () => <div data-testid="perfil" />,
}));
vi.mock("@/views/customer/AccountSettingsView", () => ({
  AccountSettingsView: function ContaComPrivacidade() {
    const [nome, setNome] = useState("Nome inicial");
    const [secao, setSecao] = useState<"conta" | "privacidade">("conta");
    useVoltarFechaAFolha(secao === "privacidade", () => setSecao("conta"));
    return (
      <div data-testid="tela-conta" data-secao={secao}>
        <input
          data-testid="campo-nome"
          value={nome}
          onChange={(e) => setNome(e.target.value)}
        />
        {secao === "conta" ? (
          <button
            type="button"
            data-testid="abrir-privacidade"
            onClick={() => setSecao("privacidade")}
          >
            Privacidade e meus dados
          </button>
        ) : (
          <div data-testid="secao-privacidade">Privacidade aberta</div>
        )}
      </div>
    );
  },
}));

vi.mock("@/components/desktop/CabecalhoCliente", () => ({
  CabecalhoCliente: ({ children }: { readonly children?: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/components/ui/custom/Header", () => ({
  Header: ({
    showBackButton,
    onBack,
  }: {
    readonly showBackButton?: boolean;
    readonly onBack?: () => void;
  }) =>
    showBackButton ? (
      <button type="button" data-testid="seta-voltar" onClick={onBack}>
        Voltar
      </button>
    ) : null,
}));
vi.mock("@/components/ui/custom/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/components/ui/custom/CartReminder", () => ({
  CartReminder: () => null,
}));
vi.mock("@/components/debug/DebugPanel", () => ({ DebugPanel: () => null }));
vi.mock("@/components/pwa/PushNotificationBanner", () => ({
  PushNotificationBanner: () => null,
}));
vi.mock("@/components/pwa/UpdateNotification", () => ({
  UpdateNotification: () => null,
}));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, {
    error: () => {},
    success: () => {},
    info: () => {},
    warning: () => {},
    message: () => {},
    loading: () => {},
    dismiss: () => {},
    custom: () => {},
  }),
}));
vi.mock("@/components/ui/custom/LocalErrorBoundary", () => ({
  LocalErrorBoundary: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/components/ui/alert-dialog", () => {
  const nada = () => null;
  return {
    AlertDialog: nada,
    AlertDialogAction: nada,
    AlertDialogCancel: nada,
    AlertDialogContent: nada,
    AlertDialogDescription: nada,
    AlertDialogFooter: nada,
    AlertDialogHeader: nada,
    AlertDialogTitle: nada,
  };
});

vi.mock("@/contexts/StoreContext", () => ({
  StoreProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
  useStore: () => ({ config: null }),
}));
vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
  useCartState: () => ({ cart: [], cartCount: 0 }),
  useCartActions: () => ({ addToCart: () => {} }),
  useCartContext: () => ({ cartCount: 0, addToCart: () => {} }),
}));
vi.mock("@/contexts/FavoritesContext", () => ({
  FavoritesProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({ cartCount: 0, addToCart: () => {} }),
  useCartState: () => ({ cart: [], cartCount: 0 }),
  useCartActions: () => ({ addToCart: () => {} }),
}));
const mockUser = { id: "cliente-1" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mockUser,
    isAdmin: false,
    adminStatus: "not-admin",
    loading: false,
    isPasswordRecovery: false,
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [], loading: false }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    favorites: [],
    toggleFavorite: () => {},
    isFavorite: () => false,
    loading: false,
  }),
}));
vi.mock("@/hooks/useAppBadge", () => ({
  useAppBadge: () => ({ setBadge: () => {}, clearBadge: () => {} }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => {
  const api = {
    prefetchView: () => {},
    prefetchAll: () => {},
    prefetchViewPromise: () => Promise.resolve(),
  };
  return { usePrefetchOnHover: () => api };
});
vi.mock("@/hooks/useNetworkAdaptive", () => ({
  useNetworkAdaptive: () => ({ isSlow: () => false }),
}));
vi.mock("@/hooks/useUpdateCheck", () => ({
  useUpdateCheck: () => ({
    checkUpdate: () => {},
    updateAvailable: false,
    newVersion: null,
    performNuclearPurge: () => {},
  }),
}));
vi.mock("@/hooks/useBehavioralPrefetch", () => ({
  useBehavioralPrefetch: () => {},
}));
vi.mock("@/hooks/useCacheWarmer", () => ({ useCacheWarmer: () => {} }));
vi.mock("@/hooks/usePredictiveNavigation", () => ({
  usePredictiveNavigation: () => {},
}));
vi.mock("@/hooks/useSwipeBack", () => ({
  useSwipeBack: ({
    onBack,
    active,
  }: {
    readonly onBack: () => void;
    readonly active: boolean;
  }) => {
    gestoDeVoltar.aoVoltar = active ? onBack : null;
  },
}));
vi.mock("@/hooks/useWebVitals", () => ({ useWebVitals: () => {} }));
vi.mock("@/hooks/useRealtimeUpdate", () => ({ useRealtimeUpdate: () => {} }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
    rpc: () => Promise.resolve({ data: false, error: null }),
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
    }),
    removeChannel: () => {},
  },
}));

import App from "@/App";

class ObservadorDeInterseccao {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

function dubleDeArmazem() {
  const dados = new Map<string, string>();
  return {
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      dados.set(chave, String(valor));
    },
    removeItem: (chave: string) => {
      dados.delete(chave);
    },
    clear: () => {
      dados.clear();
    },
    key: (i: number) => Array.from(dados.keys()).at(i) ?? null,
    get length() {
      return dados.size;
    },
  };
}

// @ts-expect-error bandeira interna do React para o `act`.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("App.handleBack — respeita history.state.folhaDePolitica", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    gestoDeVoltar.aoVoltar = null;
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("localStorage", dubleDeArmazem());
    vi.stubGlobal("sessionStorage", dubleDeArmazem());
    vi.stubGlobal("IntersectionObserver", ObservadorDeInterseccao);
    vi.stubGlobal("scrollTo", () => {});
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    if (!Element.prototype.scrollTo) {
      Element.prototype.scrollTo = () => {};
    }
    container = document.createElement("div");
    document.body.append(container);
    raiz = createRoot(container);
  });

  afterEach(async () => {
    const paraDesmontar = raiz;
    await act(async () => {
      paraDesmontar?.unmount();
    });
    container?.remove();
    raiz = null;
    container = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    globalThis.history.replaceState(null, "", "/");
  });

  const assentar = async (voltas = 12) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const montar = async (
    pilha: ReadonlyArray<{ caminho: string; estado: Record<string, unknown> }>,
  ) => {
    pilha.forEach(({ caminho, estado }, i) => {
      if (i === 0) globalThis.history.replaceState(estado, "", caminho);
      else globalThis.history.pushState(estado, "", caminho);
    });
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar(20);
  };

  const digitarNome = async (valor: string) => {
    const campo = container?.querySelector<HTMLInputElement>(
      '[data-testid="campo-nome"]',
    );
    expect(campo).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(campo!, valor);
      campo!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await assentar(5);
  };

  const abrirPrivacidade = async () => {
    const botao = container?.querySelector<HTMLButtonElement>(
      '[data-testid="abrir-privacidade"]',
    );
    expect(botao).not.toBeNull();
    await act(async () => {
      botao!.click();
    });
    await assentar(10);
    expect(
      container?.querySelector('[data-testid="secao-privacidade"]'),
    ).not.toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
  };

  it("seta do topo em Minha Conta > Privacidade (sem state.from) fecha só Privacidade e mantém o digitado", async () => {
    await montar([
      { caminho: "/account-settings", estado: { view: "account-settings" } },
    ]);
    await digitarNome("Maria Alterada");
    await abrirPrivacidade();

    const seta = container?.querySelector<HTMLButtonElement>(
      '[data-testid="seta-voltar"]',
    );
    expect(seta).not.toBeNull();
    await act(async () => {
      seta!.click();
    });
    await assentar(20);

    expect(globalThis.location.pathname).toBe("/account-settings");
    expect(
      container?.querySelector('[data-testid="secao-privacidade"]'),
    ).toBeNull();
    expect(
      container?.querySelector<HTMLInputElement>('[data-testid="campo-nome"]')
        ?.value,
    ).toBe("Maria Alterada");
  });

  it("gesto de borda em Minha Conta > Privacidade (sem state.from) fecha só Privacidade e mantém o digitado", async () => {
    await montar([
      { caminho: "/account-settings", estado: { view: "account-settings" } },
    ]);
    await digitarNome("João Alterado");
    await abrirPrivacidade();

    expect(gestoDeVoltar.aoVoltar).toBeInstanceOf(Function);
    await act(async () => {
      gestoDeVoltar.aoVoltar?.();
    });
    await assentar(20);

    expect(globalThis.location.pathname).toBe("/account-settings");
    expect(
      container?.querySelector('[data-testid="secao-privacidade"]'),
    ).toBeNull();
    expect(
      container?.querySelector<HTMLInputElement>('[data-testid="campo-nome"]')
        ?.value,
    ).toBe("João Alterado");
  });

  it("seta do topo com loginTrocado e Privacidade aberta não faz go(-2) para fora da Conta", async () => {
    await montar([
      { caminho: "/profile", estado: { view: "profile" } },
      {
        caminho: "/account-settings",
        estado: { view: "account-settings", from: "profile" },
      },
      {
        caminho: "/account-settings",
        estado: {
          view: "account-settings",
          from: "profile",
          loginTrocado: true,
        },
      },
    ]);
    await digitarNome("Ana Alterada");
    await abrirPrivacidade();

    const seta = container?.querySelector<HTMLButtonElement>(
      '[data-testid="seta-voltar"]',
    );
    expect(seta).not.toBeNull();
    await act(async () => {
      seta!.click();
    });
    await assentar(20);

    expect(globalThis.location.pathname).toBe("/account-settings");
    expect(
      container?.querySelector('[data-testid="secao-privacidade"]'),
    ).toBeNull();
    expect(
      container?.querySelector<HTMLInputElement>('[data-testid="campo-nome"]')
        ?.value,
    ).toBe("Ana Alterada");
  });
});
