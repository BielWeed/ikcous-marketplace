// @vitest-environment jsdom
//
// Regressões do Achado 4 — rota `/login`:
// 1) `destinoPosLogin` trata `state.view === "login"` igual a `"auth"` (em vez
//    de devolver `null` e travar o pós-login na tela de entrada).
// 2) No `App`, quem já está logada e abre (ou volta via popstate para) `/login`
//    é redirecionada para `/profile`, nunca presa na tela de login.
// 3) Quem faz login em `/login` com `history.state` contendo `{ view: "login" }`
//    navega para o destino pós-login (Perfil ou origem como Checkout),
//    substituindo a entrada `/login` no histórico e ignorando a 2ª chamada de
//    `onSuccess`.
import { destinoPosLogin } from "@/lib/destinoPosLogin";
import { act } from "react";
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
vi.mock("@/views/customer/ProfileView", () => ({
  ProfileView: () => <div data-testid="tela-perfil" />,
}));
vi.mock("@/views/customer/CheckoutView", () => ({
  CheckoutView: () => <div data-testid="tela-checkout" />,
}));
vi.mock("@/views/shared/AuthView", () => ({
  AuthView: ({ onSuccess }: { readonly onSuccess?: () => void }) => (
    <div data-testid="tela-auth">
      <button
        type="button"
        data-testid="concluir-login"
        onClick={() => {
          onSuccess?.();
          onSuccess?.();
        }}
      >
        Concluir login
      </button>
    </div>
  ),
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
  usuario: null as { id: string } | null,
  loading: false,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: estadoAuth.usuario,
    isAdmin: false,
    adminStatus: "not-admin",
    loading: estadoAuth.loading,
    isPasswordRecovery: false,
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
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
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

describe("Achado 4 — destinoPosLogin com view 'login'", () => {
  it("devolve profile quando history.state tem apenas { view: 'login' }", () => {
    expect(destinoPosLogin({ view: "login" })).toBe("profile");
  });

  it("respeita from e requested quando history.state tem view 'login'", () => {
    expect(destinoPosLogin({ view: "login", from: "checkout" })).toBe(
      "checkout",
    );
    expect(
      destinoPosLogin({ view: "login", requested: "account-settings" }),
    ).toBe("account-settings");
  });

  it("controle: após sair de login (view !== 'auth' e !== 'login'), devolve null", () => {
    expect(destinoPosLogin({ view: "profile", from: "login" })).toBeNull();
  });
});

describe("Achado 4 — App na rota /login", () => {
  let raiz: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    estadoAuth.usuario = null;
    estadoAuth.loading = false;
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

  it("cliente já logada ao abrir /login não fica presa e vai para /profile", async () => {
    estadoAuth.usuario = { id: "cliente-1" };
    estadoAuth.loading = false;
    globalThis.history.replaceState({ view: "login" }, "", "/login");

    await act(async () => {
      raiz.render(<App />);
    });
    await assentar();

    expect(globalThis.location.pathname).toBe("/profile");
    expect(container.querySelector('[data-testid="tela-auth"]')).toBeNull();
  });

  it("cliente já logada que volta via popstate para /login é redirecionada para /profile", async () => {
    estadoAuth.usuario = { id: "cliente-1" };
    estadoAuth.loading = false;
    globalThis.history.replaceState({ view: "home" }, "", "/");

    await act(async () => {
      raiz.render(<App />);
    });
    await assentar();

    globalThis.history.replaceState({ view: "login" }, "", "/login");
    await act(async () => {
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "login" } }),
      );
    });
    await assentar();

    expect(globalThis.location.pathname).toBe("/profile");
    expect(container.querySelector('[data-testid="tela-auth"]')).toBeNull();
  });

  it("pós-login em /login com history.state { view: 'login' } sai para /profile substituindo a entrada /login", async () => {
    // `loading: true` segura a guarda de logado do syncWithUrl para provar
    // exclusivamente o caminho handleAuthSuccess -> destinoPosLogin.
    estadoAuth.usuario = { id: "cliente-1" };
    estadoAuth.loading = true;
    globalThis.history.replaceState({ view: "login" }, "", "/login");

    await act(async () => {
      raiz.render(<App />);
    });
    await assentar();

    expect(container.querySelector('[data-testid="tela-auth"]')).not.toBeNull();

    const espiaReplace = vi.spyOn(globalThis.history, "replaceState");
    const espiaPush = vi.spyOn(globalThis.history, "pushState");

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="concluir-login"]')
        ?.click();
    });
    await assentar();

    expect(globalThis.location.pathname).toBe("/profile");
    expect(globalThis.history.state).toMatchObject({ view: "profile" });
    expect(espiaReplace).toHaveBeenCalledWith(
      expect.objectContaining({ view: "profile" }),
      "",
      "/profile",
    );
    expect(espiaPush).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="tela-auth"]')).toBeNull();
  });

  it("pós-login em /login vindo do checkout ({ view: 'login', from: 'checkout' }) volta para /checkout", async () => {
    estadoAuth.usuario = { id: "cliente-1" };
    estadoAuth.loading = true;
    globalThis.history.replaceState(
      { view: "login", from: "checkout" },
      "",
      "/login",
    );

    await act(async () => {
      raiz.render(<App />);
    });
    await assentar();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="concluir-login"]')
        ?.click();
    });
    await assentar();

    expect(globalThis.location.pathname).toBe("/checkout");
    expect(globalThis.history.state).toMatchObject({ view: "checkout" });
    expect(container.querySelector('[data-testid="tela-auth"]')).toBeNull();
  });
});
