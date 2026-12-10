// @vitest-environment jsdom
//
// Regressões do Achado 2 — recuperação aberta fora de `/auth` (ex.: `/login` ou `/`):
// 1) Normalizar a rota para `/auth` no `App` preserva `location.hash`
//    (`#access_token=...&type=recovery`) e parâmetros de query (como
//    `?origem=painel`), sem apagar o token antes de o SDK consumi-lo.
// 2) `resetPassword` normaliza `redirectTo` para `/auth?type=recovery` mesmo
//    quando chamado a partir de `/login` (preservando `&origem=painel` quando
//    o pedido partiu da tela de entrada vindo do painel).
import { act, useContext, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/views/customer/CartView", () => ({
  CartView: () => <div data-testid="tela-carrinho" />,
}));
vi.mock("@/views/customer/ProductView", () => ({
  ProductView: () => <div data-testid="tela-produto" />,
}));
vi.mock("@/views/shared/AuthView", () => ({
  AuthView: () => <div data-testid="tela-auth" />,
}));
vi.mock("@/components/debug/DebugPanel", () => ({ DebugPanel: () => null }));
vi.mock("@/components/pwa/PushNotificationBanner", () => ({
  PushNotificationBanner: () => null,
}));
vi.mock("@/components/pwa/UpdateNotification", () => ({
  UpdateNotification: () => null,
}));
vi.mock("@/components/ui/custom/Header", () => ({ Header: () => null }));
vi.mock("@/components/ui/custom/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/components/ui/custom/CartReminder", () => ({
  CartReminder: () => null,
}));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    custom: vi.fn(),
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
  useCartState: () => ({ cartCount: 0 }),
  useCartActions: () => ({ addToCart: () => {} }),
  useCartContext: () => ({ cartCount: 0, addToCart: () => {} }),
}));
vi.mock("@/contexts/FavoritesContext", () => ({
  FavoritesProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({ cartCount: 0, addToCart: () => {} }),
  useCartState: () => ({ cartCount: 0 }),
  useCartActions: () => ({ addToCart: () => {} }),
}));

const estadoAuth = vi.hoisted(() => ({
  recuperando: false,
  usuario: null as { id: string } | null,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: estadoAuth.usuario,
    isAdmin: false,
    adminStatus: "not-admin",
    loading: false,
    isPasswordRecovery: estadoAuth.recuperando,
    linkDeRecuperacaoVencido: false,
    linkDeConfirmacaoVencido: false,
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [],
    loading: false,
    fetchProducts: () => {},
  }),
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
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({
    prefetchView: () => {},
    prefetchAll: () => {},
    prefetchViewPromise: () => Promise.resolve(),
  }),
}));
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
vi.mock("@/hooks/useSwipeBack", () => ({ useSwipeBack: () => {} }));
vi.mock("@/hooks/useWebVitals", () => ({ useWebVitals: () => {} }));
vi.mock("@/hooks/useRealtimeUpdate", () => ({ useRealtimeUpdate: () => {} }));

const supabaseAuth = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  signOut: vi.fn(),
  updateUser: vi.fn(),
}));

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
    auth: supabaseAuth,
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("Achado 2 — normalização de recuperação preserva hash e resetPassword usa /auth", () => {
  let raiz: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    estadoAuth.recuperando = false;
    estadoAuth.usuario = null;
    supabaseAuth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    supabaseAuth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
    supabaseAuth.resetPasswordForEmail.mockResolvedValue({ error: null });

    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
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

    globalThis.history.replaceState(null, "", "/");
    container = document.createElement("div");
    document.body.append(container);
    raiz = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    container.remove();
    globalThis.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const assentar = async (voltas = 15) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  it.each([
    [
      "/login?type=recovery#access_token=tok-1&type=recovery",
      "?type=recovery",
      "#access_token=tok-1&type=recovery",
    ],
    [
      "/#access_token=tok-2&type=recovery",
      "",
      "#access_token=tok-2&type=recovery",
    ],
    [
      "/login?type=recovery&origem=painel#access_token=tok-3&type=recovery",
      "?type=recovery&origem=painel",
      "#access_token=tok-3&type=recovery",
    ],
  ])(
    "App em modo recuperação aberto em '%s' normaliza pathname para /auth preservando search e hash",
    async (endereco, searchEsperado, hashEsperado) => {
      estadoAuth.recuperando = true;
      globalThis.history.replaceState(null, "", endereco);

      await act(async () => {
        raiz.render(<App />);
      });
      await assentar();

      expect(
        container.querySelector('[data-testid="tela-auth"]'),
      ).not.toBeNull();
      expect(globalThis.location.pathname).toBe("/auth");
      expect(globalThis.location.search).toBe(searchEsperado);
      expect(globalThis.location.hash).toBe(hashEsperado);
    },
  );

  it("resetPassword chamado em /login normaliza redirectTo para /auth?type=recovery", async () => {
    globalThis.history.replaceState({ view: "login" }, "", "/login");
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );

    let resetPassword!: (email: string) => Promise<unknown>;
    function Sonda() {
      const enviar = useContext(AuthContext).resetPassword;
      useEffect(() => {
        resetPassword = enviar;
      });
      return null;
    }

    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda />
        </AuthProvider>,
      );
    });
    await assentar(4);

    await act(async () => {
      await resetPassword("cliente@exemplo.com");
    });

    expect(supabaseAuth.resetPasswordForEmail).toHaveBeenCalledWith(
      "cliente@exemplo.com",
      {
        redirectTo: `${window.location.origin}/auth?type=recovery`,
      },
    );
  });

  it("resetPassword chamado em /login vindo do painel normaliza para /auth?type=recovery&origem=painel", async () => {
    globalThis.history.replaceState(
      { view: "login", requested: "admin-orders" },
      "",
      "/login",
    );
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );

    let resetPassword!: (email: string) => Promise<unknown>;
    function Sonda() {
      const enviar = useContext(AuthContext).resetPassword;
      useEffect(() => {
        resetPassword = enviar;
      });
      return null;
    }

    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda />
        </AuthProvider>,
      );
    });
    await assentar(4);

    await act(async () => {
      await resetPassword("lojista@exemplo.com");
    });

    expect(supabaseAuth.resetPasswordForEmail).toHaveBeenCalledWith(
      "lojista@exemplo.com",
      {
        redirectTo: `${window.location.origin}/auth?type=recovery&origem=painel`,
      },
    );
  });

  it("controle: resetPassword chamado em /profile (fora de /auth e /login) não inclui origem=painel", async () => {
    globalThis.history.replaceState(
      { view: "profile", requested: "admin" },
      "",
      "/profile",
    );
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );

    let resetPassword!: (email: string) => Promise<unknown>;
    function Sonda() {
      const enviar = useContext(AuthContext).resetPassword;
      useEffect(() => {
        resetPassword = enviar;
      });
      return null;
    }

    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda />
        </AuthProvider>,
      );
    });
    await assentar(4);

    await act(async () => {
      await resetPassword("cliente@exemplo.com");
    });

    expect(supabaseAuth.resetPasswordForEmail).toHaveBeenCalledWith(
      "cliente@exemplo.com",
      {
        redirectTo: `${window.location.origin}/auth?type=recovery`,
      },
    );
  });
});
