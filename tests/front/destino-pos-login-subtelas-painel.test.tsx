// @vitest-environment jsdom
//
// Defeito 2 — lojista deslogada abrindo subtelas do painel por link/aviso
// (`/admin-devolucoes?id=<uuid>`, `/admin-notifications`, `/admin-qa`,
// `/admin-reviews`, `/admin-user-detail?id=<uuid>`):
//   · preserva o destino e, nas telas com ficha (`admin-devolucoes` e
//     `admin-user-detail`), preserva apenas UUID válido;
//   · rejeita destinos arbitrários fora da lista fechada e ids malformados;
//   · cliente NÃO-admin continua barrada pelas guardas do App e nunca monta
//     o painel nem recebe o id na URL.
import {
  destinoPosLogin,
  idDeDevolucaoDoPainel,
  idDeUsuarioDoPainel,
  idDoDestinoPosLogin,
} from "@/lib/destinoPosLogin";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { estadoAuth, avisoErro } = vi.hoisted(() => ({
  avisoErro: vi.fn(),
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
vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: ({
    currentView,
    selectedProductId,
  }: {
    readonly currentView: string;
    readonly selectedProductId: string | null;
  }) => (
    <div
      data-testid="painel"
      data-tela={currentView}
      data-id={selectedProductId ?? ""}
    />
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
    error: avisoErro,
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

const DEVOLUCAO = "4f8d2b1c-9a30-4e71-8c2d-1a2b3c4d5e6f";
const USUARIO = "7c1a9e3b-5d42-4b88-9f01-2b3c4d5e6f70";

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

describe("destinoPosLogin — unidade: devoluções, notificações, Q&A, avaliações e ficha do cliente", () => {
  it("admin-devolucoes retoma destino com UUID válido (minúsculo ou maiúsculo) e sem id abre lista", () => {
    const state = {
      view: "auth",
      requested: "admin-devolucoes",
      id: DEVOLUCAO,
    };
    expect(destinoPosLogin(state)).toBe("admin-devolucoes");
    expect(idDoDestinoPosLogin("admin-devolucoes", state)).toBe(DEVOLUCAO);
    expect(idDeDevolucaoDoPainel(DEVOLUCAO.toUpperCase())).toBe(
      DEVOLUCAO.toUpperCase(),
    );

    expect(
      destinoPosLogin({ view: "auth", requested: "admin-devolucoes" }),
    ).toBe("admin-devolucoes");
    expect(
      idDoDestinoPosLogin("admin-devolucoes", {
        view: "auth",
        requested: "admin-devolucoes",
        id: "javascript:alert(1)",
      }),
    ).toBeUndefined();
  });

  it("admin-notifications, admin-qa e admin-reviews retomam destino e nunca recebem id", () => {
    for (const tela of [
      "admin-notifications",
      "admin-qa",
      "admin-reviews",
    ] as const) {
      const state = { view: "auth", requested: tela, id: DEVOLUCAO };
      expect(destinoPosLogin(state), tela).toBe(tela);
      expect(idDoDestinoPosLogin(tela, state), tela).toBeUndefined();
    }
  });

  it("admin-user-detail exige UUID válido: com UUID retoma, sem UUID cai no perfil/from", () => {
    const stateValido = {
      view: "auth",
      requested: "admin-user-detail",
      id: USUARIO,
    };
    expect(destinoPosLogin(stateValido)).toBe("admin-user-detail");
    expect(idDoDestinoPosLogin("admin-user-detail", stateValido)).toBe(USUARIO);
    expect(idDeUsuarioDoPainel("invalido")).toBeUndefined();

    expect(
      destinoPosLogin({ view: "auth", requested: "admin-user-detail" }),
    ).toBe("profile");
    expect(
      destinoPosLogin({
        view: "auth",
        from: "cart",
        requested: "admin-user-detail",
        id: "javascript:alert(1)",
      }),
    ).toBe("cart");
    expect(
      idDoDestinoPosLogin("admin-user-detail", {
        view: "auth",
        requested: "admin-user-detail",
        id: "javascript:alert(1)",
      }),
    ).toBeUndefined();
  });

  it("isolamento: UUID guardado para outra tela não vaza para admin-devolucoes nem admin-user-detail", () => {
    const stateDePedido = {
      view: "auth",
      requested: "admin-orders",
      id: DEVOLUCAO,
    };
    expect(
      idDoDestinoPosLogin("admin-devolucoes", stateDePedido),
    ).toBeUndefined();
    expect(
      idDoDestinoPosLogin("admin-user-detail", stateDePedido),
    ).toBeUndefined();
  });
});

describe("App — subtelas do painel atravessam o login preservando UUID e barrando não-admin", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    estadoAuth.user = null;
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "not-admin";
    estadoAuth.loading = false;
    avisoErro.mockClear();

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

  const entrarEmDoisPassos = async (comoAdmin: boolean) => {
    estadoAuth.user = { id: "pessoa-logada" };
    estadoAuth.loading = true;
    estadoAuth.adminStatus = "not-admin";
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();

    estadoAuth.isAdmin = comoAdmin;
    estadoAuth.adminStatus = comoAdmin ? "admin" : "not-admin";
    estadoAuth.loading = false;
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
  };

  const tela = (marca: string) =>
    container?.querySelector(`[data-testid="${marca}"]`) ?? null;

  it("lojista deslogada em /admin-devolucoes?id=<uuid>: entra e cai na ficha com o UUID", async () => {
    await abrirEm(`/admin-devolucoes?id=${DEVOLUCAO}`);

    expect(globalThis.location.pathname).toBe("/auth");
    expect(globalThis.history.state).toMatchObject({
      view: "auth",
      requested: "admin-devolucoes",
      id: DEVOLUCAO,
    });

    await entrarEmDoisPassos(true);

    expect(tela("painel")?.getAttribute("data-tela")).toBe("admin-devolucoes");
    expect(tela("painel")?.getAttribute("data-id")).toBe(DEVOLUCAO);
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/admin-devolucoes?id=${DEVOLUCAO}`,
    );
  });

  it("lojista deslogada em /admin-devolucoes?id=lixo: entra e abre a lista sem ?id", async () => {
    await abrirEm("/admin-devolucoes?id=javascript:alert(1)");
    expect(globalThis.history.state?.id).toBeUndefined();

    await entrarEmDoisPassos(true);

    expect(tela("painel")?.getAttribute("data-tela")).toBe("admin-devolucoes");
    expect(tela("painel")?.getAttribute("data-id")).toBe("");
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/admin-devolucoes",
    );
  });

  it.each(["admin-notifications", "admin-qa", "admin-reviews"] as const)(
    "lojista deslogada em /%s: entra e retoma a subtela sem ?id",
    async (subtela) => {
      await abrirEm(`/${subtela}?id=${DEVOLUCAO}`);
      expect(globalThis.location.pathname).toBe("/auth");
      expect(globalThis.history.state?.requested).toBe(subtela);
      expect(globalThis.history.state?.id).toBeUndefined();

      await entrarEmDoisPassos(true);

      expect(tela("painel")?.getAttribute("data-tela")).toBe(subtela);
      expect(globalThis.location.pathname + globalThis.location.search).toBe(
        `/${subtela}`,
      );
    },
  );

  it("lojista deslogada em /admin-user-detail?id=<uuid>: entra e abre a ficha do cliente", async () => {
    await abrirEm(`/admin-user-detail?id=${USUARIO}`);
    expect(globalThis.history.state).toMatchObject({
      view: "auth",
      requested: "admin-user-detail",
      id: USUARIO,
    });

    await entrarEmDoisPassos(true);

    expect(tela("painel")?.getAttribute("data-tela")).toBe("admin-user-detail");
    expect(tela("painel")?.getAttribute("data-id")).toBe(USUARIO);
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/admin-user-detail?id=${USUARIO}`,
    );
  });

  it("lojista deslogada em /admin-user-detail?id=invalido: não abre ficha vazia e cai no perfil", async () => {
    await abrirEm("/admin-user-detail?id=nao-e-uuid");
    expect(globalThis.history.state?.id).toBeUndefined();

    await entrarEmDoisPassos(true);

    expect(tela("painel")).toBeNull();
    expect(tela("tela-perfil-proprio")).not.toBeNull();
    expect(globalThis.location.pathname).toBe("/profile");
  });

  it.each([
    `/admin-devolucoes?id=${DEVOLUCAO}`,
    `/admin-user-detail?id=${USUARIO}`,
    "/admin-notifications",
    "/admin-qa",
    "/admin-reviews",
  ])(
    "cliente NÃO-admin que abre %s e entra nunca monta o painel e vai à vitrine sem id",
    async (endereco) => {
      await abrirEm(endereco);

      await entrarEmDoisPassos(false);

      expect(tela("painel")).toBeNull();
      expect(tela("home")).not.toBeNull();
      expect(globalThis.location.pathname).not.toContain("admin");
      expect(globalThis.location.href).not.toContain(DEVOLUCAO);
      expect(globalThis.location.href).not.toContain(USUARIO);
      expect(avisoErro).toHaveBeenCalledWith(
        "Acesso restrito a administradores.",
      );
    },
  );
});
