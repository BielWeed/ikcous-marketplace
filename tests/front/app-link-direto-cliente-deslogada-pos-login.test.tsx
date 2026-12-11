// @vitest-environment jsdom
//
// Defeito 3 — cliente deslogada abrindo link direto para tela privada:
//   · `/account-settings` -> preserva `requested: "account-settings"` e volta
//     a `/account-settings` após login;
//   · `/address-form` (sem `?id=`) -> preserva `requested: "address-form"` e
//     abre o formulário de novo endereço após login;
//   · `/address-form?id=<uuid>` -> preserva `requested` + UUID normalizado;
//   · `/address-form?id=<inválido>` ou `/address-form?id=` -> mantém a guarda
//     existente e cai em `/profile` (nunca em cadastro novo);
//   · `/user-profile?id=<uuid>` -> preserva `requested: "user-profile"` + UUID
//     válido e volta ao perfil público após login; sem UUID válido cai em
//     `/profile`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { estadoAuth } = vi.hoisted(() => ({
  estadoAuth: {
    user: null as { id: string } | null,
    isAdmin: false,
    adminStatus: "not-admin" as string,
    loading: false,
    isPasswordRecovery: false,
    linkDeRecuperacaoVencido: false,
    linkDeConfirmacaoVencido: false,
  },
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
  return {
    motion,
    AnimatePresence,
    useReducedMotion: () => true,
    useIsPresent: () => true,
  };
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
  ProfileView: () => <div data-testid="tela-perfil-proprio" />,
}));
vi.mock("@/views/customer/AccountSettingsView", () => ({
  AccountSettingsView: () => <div data-testid="tela-account-settings" />,
}));
vi.mock("@/views/customer/AddressFormView", () => ({
  AddressFormView: ({ addressId }: { readonly addressId?: string | null }) => (
    <div data-testid="tela-address-form" data-endereco={addressId ?? ""} />
  ),
}));
vi.mock("@/views/customer/UserProfileView", () => ({
  UserProfileView: ({ userId }: { readonly userId: string }) => (
    <div data-testid="tela-user-profile" data-user-id={userId} />
  ),
}));
vi.mock("@/views/shared/AuthView", async () => {
  const React = await import("react");
  return {
    AuthView: ({ onSuccess }: { readonly onSuccess: () => void }) => {
      const user = estadoAuth.user;
      React.useEffect(() => {
        if (user) onSuccess();
      }, [user, onSuccess]);
      return <div data-testid="tela-login" />;
    },
  };
});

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

const UID = "2c13b20b-933f-418b-877f-84b3d85bd08b";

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

describe("App — cliente deslogada abrindo link direto preserva destino pós-login", () => {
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

    // @ts-expect-error bandeira interna do React para o `act`.
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

  const abrirEm = async (endereco: string) => {
    globalThis.history.replaceState(null, "", endereco);
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
  };

  const entrar = async () => {
    estadoAuth.user = { id: "cliente-1" };
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
  };

  const tela = (marca: string) =>
    container?.querySelector(`[data-testid="${marca}"]`) ?? null;

  it("cliente deslogada abre /account-settings -> entra -> volta para /account-settings", async () => {
    await abrirEm("/account-settings");

    expect(globalThis.location.pathname).toBe("/auth");
    expect(globalThis.history.state).toEqual({
      view: "auth",
      requested: "account-settings",
    });

    await entrar();

    expect(tela("tela-account-settings")).not.toBeNull();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/account-settings",
    );
  });

  it("cliente deslogada abre /address-form (sem id) -> entra -> abre cadastro de novo endereço", async () => {
    await abrirEm("/address-form");

    expect(globalThis.location.pathname).toBe("/auth");
    expect(globalThis.history.state).toEqual({
      view: "auth",
      requested: "address-form",
    });

    await entrar();

    expect(tela("tela-address-form")).not.toBeNull();
    expect(tela("tela-address-form")?.getAttribute("data-endereco")).toBe("");
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/address-form",
    );
  });

  it("cliente deslogada abre /address-form?id=<UUID maiúsculo> -> entra -> retoma edição com id normalizado", async () => {
    await abrirEm(`/address-form?id=${UID.toUpperCase()}`);

    expect(globalThis.location.pathname).toBe("/auth");
    expect(globalThis.history.state).toEqual({
      view: "auth",
      requested: "address-form",
      id: UID,
    });

    await entrar();

    expect(tela("tela-address-form")?.getAttribute("data-endereco")).toBe(UID);
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/address-form?id=${UID}`,
    );
  });

  it.each([
    "/address-form?id=",
    "/address-form?id=end-2",
    "/address-form?id=javascript:alert(1)",
  ])(
    "guarda mantida: %s NÃO vira cadastro novo e cai em /profile após login",
    async (endereco) => {
      await abrirEm(endereco);

      expect(globalThis.location.pathname).toBe("/auth");
      expect(globalThis.history.state).toEqual({ view: "auth" });

      await entrar();

      expect(tela("tela-perfil-proprio")).not.toBeNull();
      expect(tela("tela-address-form")).toBeNull();
      expect(globalThis.location.pathname + globalThis.location.search).toBe(
        "/profile",
      );
    },
  );

  it("cliente deslogada abre /user-profile?id=<uid> -> entra -> volta para /user-profile?id=<uid>", async () => {
    await abrirEm(`/user-profile?id=${UID}`);

    expect(globalThis.location.pathname).toBe("/auth");
    expect(globalThis.history.state).toEqual({
      view: "auth",
      requested: "user-profile",
      id: UID,
    });

    await entrar();

    expect(tela("tela-user-profile")?.getAttribute("data-user-id")).toBe(UID);
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/user-profile?id=${UID}`,
    );
  });

  it.each([
    "/user-profile",
    "/user-profile?id=",
    "/user-profile?id=invalido",
    "/user-profile?id=javascript:alert(1)",
  ])(
    "%s (sem UUID válido) descarta o destino e cai em /profile após login",
    async (endereco) => {
      await abrirEm(endereco);

      expect(globalThis.location.pathname).toBe("/auth");
      expect(globalThis.history.state).toEqual({ view: "auth" });

      await entrar();

      expect(tela("tela-perfil-proprio")).not.toBeNull();
      expect(tela("tela-user-profile")).toBeNull();
      expect(globalThis.location.pathname + globalThis.location.search).toBe(
        "/profile",
      );
    },
  );
});
