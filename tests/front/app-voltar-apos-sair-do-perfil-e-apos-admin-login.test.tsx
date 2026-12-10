// @vitest-environment jsdom
//
// Regressão:
//   1. Na vitrine (`/`), abrir Perfil (`/profile`), encerrar sessão (vai para
//      `/auth`) e apertar o Voltar do navegador ficava engolido em `/auth`,
//      porque `/profile` ficava atrás na pilha e `syncWithUrl("popstate")`
//      reescrevia `/profile` sem sessão de volta para `/auth`.
//   2. Abrir `/admin-login`, entrar como admin (vai para `/admin`) e apertar o
//      Voltar do navegador ficava engolido em `/admin`, porque `/admin-login`
//      ficava atrás na pilha e `syncWithUrl("popstate")` reescrevia de volta
//      para `/admin`.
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

const { estadoAuth } = vi.hoisted(() => ({
  estadoAuth: {
    user: null as { id: string } | null,
    isAdmin: false,
    adminStatus: "not-admin" as string,
    loading: false,
    isPasswordRecovery: false,
  },
}));

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string) => void;
  }) => (
    <div data-testid="home">
      <button
        type="button"
        data-testid="ir-para-perfil"
        onClick={() => onNavigate("profile")}
      >
        Perfil
      </button>
      <button
        type="button"
        data-testid="ir-para-admin-login"
        onClick={() => onNavigate("admin-login")}
      >
        Entrar no painel
      </button>
    </div>
  ),
}));
vi.mock("@/views/customer/CartView", () => ({
  CartView: () => <div data-testid="tela-carrinho" />,
}));
vi.mock("@/views/customer/ProductView", () => ({
  ProductView: () => <div data-testid="tela-produto" />,
}));
vi.mock("@/views/customer/ProfileView", async () => {
  const React = await import("react");
  return {
    // Repete o efeito real de ProfileView.tsx:689-691: sem sessão e visível,
    // navega para "auth" sem argumentos extras.
    ProfileView: ({
      onNavigate,
      isActive,
    }: {
      readonly onNavigate: (view: string) => void;
      readonly isActive?: boolean;
    }) => {
      const user = estadoAuth.user;
      const loading = estadoAuth.loading;
      React.useEffect(() => {
        if (!user && !loading && isActive) onNavigate("auth");
      }, [user, loading, isActive, onNavigate]);
      return <div data-testid="tela-perfil-proprio" />;
    },
  };
});
vi.mock("@/views/admin/AdminLoginView", () => ({
  AdminLoginView: ({ onLogin }: { readonly onLogin: () => void }) => (
    <div data-testid="tela-admin-login">
      <button type="button" data-testid="entrar-como-admin" onClick={onLogin}>
        Entrar no Sistema
      </button>
    </div>
  ),
}));
vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: ({ currentView }: { readonly currentView: string }) => (
    <div data-testid="painel" data-tela={currentView} />
  ),
}));
vi.mock("@/views/shared/AuthView", () => ({
  AuthView: () => <div data-testid="tela-login" />,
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
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => estadoAuth,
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
vi.mock("@/lib/supabase", () => {
  const consulta: Record<string, unknown> = {};
  consulta.select = () => consulta;
  consulta.eq = () => consulta;
  consulta.single = () =>
    Promise.resolve({
      data: null,
      error: { message: "not found", code: "PGRST116" },
    });
  return {
    supabase: {
      from: () => consulta,
      rpc: () => Promise.resolve({ data: false, error: null }),
      auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
      channel: () => ({
        on: () => ({ subscribe: () => ({}) }),
        subscribe: () => ({}),
      }),
      removeChannel: () => {},
    },
  };
});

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

describe("Voltar do navegador não fica engolido após sair do Perfil ou entrar por /admin-login", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    estadoAuth.user = null;
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "not-admin";
    estadoAuth.loading = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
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

    // @ts-expect-error — bandeira interna do React para o `act`
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    globalThis.history.replaceState(null, "", "/");

    container = document.createElement("div");
    document.body.append(container);
    raiz = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const paraDesmontar = raiz;
    await act(async () => {
      paraDesmontar?.unmount();
    });
    container?.remove();
    raiz = null;
    container = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const assentar = async (voltas = 10) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const clicar = async (marca: string) => {
    const botao = container?.querySelector<HTMLButtonElement>(
      `[data-testid="${marca}"]`,
    );
    if (!botao) throw new Error(`botão ${marca} não encontrado`);
    await act(async () => {
      botao.click();
    });
    await assentar();
  };

  const existe = (marca: string) =>
    container?.querySelector(`[data-testid="${marca}"]`) != null;

  const abrir = async () => {
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
  };

  const voltarDoAparelho = async () => {
    await act(async () => {
      globalThis.history.back();
    });
    await assentar();
  };

  it("vitrine -> Perfil -> Encerrar sessão (/auth) -> Voltar do navegador volta à vitrine na 1ª tentativa", async () => {
    estadoAuth.user = { id: "lojista-1" };
    await abrir();
    await clicar("ir-para-perfil");
    expect(globalThis.location.pathname).toBe("/profile");
    expect(existe("tela-perfil-proprio")).toBe(true);

    // Encerra a sessão: ProfileView redireciona para /auth.
    estadoAuth.user = null;
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();

    expect(globalThis.location.pathname).toBe("/auth");
    expect(existe("tela-login")).toBe(true);

    await voltarDoAparelho();

    expect(globalThis.location.pathname).toBe("/");
    expect(existe("home")).toBe(true);
    expect(existe("tela-login")).toBe(false);
  });

  it("vitrine -> /admin-login -> entrar como admin (/admin) -> Voltar do navegador volta à vitrine na 1ª tentativa", async () => {
    await abrir();
    await clicar("ir-para-admin-login");
    expect(globalThis.location.pathname).toBe("/admin-login");
    expect(existe("tela-admin-login")).toBe(true);

    // Estado real logo após signInWithPassword: sessão presente com veredito
    // de admin ainda pendente ("unknown"), então syncWithUrl ainda não trocou
    // /admin-login — quem faz a navegação é handleAdminLoginSuccess (onLogin).
    estadoAuth.user = { id: "lojista-1" };
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "unknown";
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
    expect(globalThis.location.pathname).toBe("/admin-login");

    await clicar("entrar-como-admin");
    expect(globalThis.location.pathname).toBe("/admin");

    // Veredito do servidor chega confirmando admin.
    estadoAuth.isAdmin = true;
    estadoAuth.adminStatus = "admin";
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
    expect(existe("painel")).toBe(true);

    await voltarDoAparelho();

    expect(globalThis.location.pathname).toBe("/");
    expect(existe("home")).toBe(true);
    expect(existe("painel")).toBe(false);
  });

  it("/admin-login aberto direto (history.state nulo) -> entrar como admin -> Voltar não recai em /admin-login nem fica engolido", async () => {
    globalThis.history.replaceState(null, "", "/");
    globalThis.history.pushState(null, "", "/admin-login");
    await abrir();
    expect(globalThis.location.pathname).toBe("/admin-login");
    expect(existe("tela-admin-login")).toBe(true);

    estadoAuth.user = { id: "lojista-1" };
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "unknown";
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
    expect(globalThis.location.pathname).toBe("/admin-login");

    await clicar("entrar-como-admin");
    expect(globalThis.location.pathname).toBe("/admin");

    estadoAuth.isAdmin = true;
    estadoAuth.adminStatus = "admin";
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
    expect(existe("painel")).toBe(true);

    await voltarDoAparelho();

    expect(globalThis.location.pathname).toBe("/");
    expect(existe("home")).toBe(true);
  });
});
