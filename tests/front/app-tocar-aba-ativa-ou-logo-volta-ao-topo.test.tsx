// @vitest-environment jsdom
//
// Defeito 5 (vitrine no celular): nas abas principais da cliente (Início,
// Favoritos, Carrinho, Pedidos, Perfil), `<main>` recebe `overflow-y-hidden` e
// quem rola de fato é o `<TabWrapper>` (`.active-scroll-container`). Antes,
// `handleNavigate` só procurava `.active-scroll-container` quando a rota
// começava com `"admin"`, e nas abas da cliente chamava `mainRef.current.scrollTo`
// (no-op porque `<main>` não tem rolagem). Tocar no logo ou na aba ativa não
// voltava ao topo.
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
  HomeView: () => <div data-testid="tela-home">Vitrine</div>,
}));
vi.mock("@/views/customer/FavoritesView", () => ({
  FavoritesView: () => <div data-testid="tela-favoritos">Favoritos</div>,
}));
vi.mock("@/views/customer/CartView", () => ({
  CartView: () => <div data-testid="tela-carrinho" />,
}));
vi.mock("@/views/customer/ProductView", () => ({
  ProductView: () => <div data-testid="tela-produto" />,
}));

vi.mock("@/components/debug/DebugPanel", () => ({ DebugPanel: () => null }));
vi.mock("@/components/pwa/PushNotificationBanner", () => ({
  PushNotificationBanner: () => null,
}));
vi.mock("@/components/pwa/UpdateNotification", () => ({
  UpdateNotification: () => null,
}));
vi.mock("@/components/ui/custom/Header", () => ({
  Header: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string) => void;
  }) => (
    <header>
      <button
        type="button"
        data-testid="logo-da-loja"
        onClick={() => onNavigate("home")}
      >
        Logo
      </button>
    </header>
  ),
}));
vi.mock("@/components/ui/custom/BottomNav", () => ({
  BottomNav: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string) => void;
  }) => (
    <nav>
      <button
        type="button"
        data-testid="aba-inicio"
        onClick={() => onNavigate("home")}
      >
        Início
      </button>
      <button
        type="button"
        data-testid="aba-favoritos"
        onClick={() => onNavigate("favorites")}
      >
        Favoritos
      </button>
    </nav>
  ),
}));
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
  useStore: () => ({ config: null, incluirProduto: () => {} }),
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
  useAuth: () => ({
    user: null,
    isAdmin: false,
    adminStatus: "not-admin",
    loading: false,
    isPasswordRecovery: false,
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [{ id: "produto-A" }],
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

vi.mock("@/lib/supabase", () => {
  const consulta: Record<string, unknown> = {};
  consulta.select = () => consulta;
  consulta.eq = () => consulta;
  consulta.single = () => Promise.resolve({ data: null, error: null });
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

describe("App — tocar na aba ativa ou no logo volta o container rolável ao topo", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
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

    globalThis.history.replaceState(null, "", "/");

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
  });

  async function esperarPor(seletor: string): Promise<HTMLElement> {
    for (let volta = 0; volta < 100; volta++) {
      const achado = container?.querySelector<HTMLElement>(seletor);
      if (achado) return achado;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    throw new Error(`elemento ${seletor} não apareceu`);
  }

  async function montarNaHome() {
    await act(async () => {
      raiz?.render(<App />);
    });
    await esperarPor('[data-testid="tela-home"]');
    const main = container?.querySelector<HTMLElement>("main");
    const painelAtivo = container?.querySelector<HTMLElement>(
      ".active-scroll-container",
    );
    expect(main).not.toBeNull();
    expect(painelAtivo).not.toBeNull();
    return { main: main!, painelAtivo: painelAtivo! };
  }

  it('tocar em "Início" na barra inferior quando já está na Home rola .active-scroll-container ao topo (não o <main>)', async () => {
    const { main, painelAtivo } = await montarNaHome();
    const scrollDoMain = vi
      .spyOn(main, "scrollTo")
      .mockImplementation(() => {});
    const scrollDoPainel = vi
      .spyOn(painelAtivo, "scrollTo")
      .mockImplementation(() => {});

    const botaoInicio = await esperarPor('[data-testid="aba-inicio"]');
    await act(async () => {
      botaoInicio.click();
    });

    expect(scrollDoPainel).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    expect(scrollDoMain).not.toHaveBeenCalled();
  });

  it("tocar no logo da loja quando já está na Home rola .active-scroll-container ao topo", async () => {
    const { main, painelAtivo } = await montarNaHome();
    const scrollDoMain = vi
      .spyOn(main, "scrollTo")
      .mockImplementation(() => {});
    const scrollDoPainel = vi
      .spyOn(painelAtivo, "scrollTo")
      .mockImplementation(() => {});

    const logo = await esperarPor('[data-testid="logo-da-loja"]');
    await act(async () => {
      logo.click();
    });

    expect(scrollDoPainel).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    expect(scrollDoMain).not.toHaveBeenCalled();
  });

  it('em Favoritos, tocar em "Favoritos" rola o .active-scroll-container de Favoritos ao topo', async () => {
    const { main, painelAtivo: painelDaHome } = await montarNaHome();
    const botaoFavoritos = await esperarPor('[data-testid="aba-favoritos"]');

    await act(async () => {
      botaoFavoritos.click();
    });
    await esperarPor('[data-testid="tela-favoritos"]');

    const painelDeFavoritos = container?.querySelector<HTMLElement>(
      ".active-scroll-container",
    );
    expect(painelDeFavoritos).not.toBeNull();
    expect(painelDeFavoritos).not.toBe(painelDaHome);

    const scrollDoMain = vi
      .spyOn(main, "scrollTo")
      .mockImplementation(() => {});
    const scrollDaHome = vi
      .spyOn(painelDaHome, "scrollTo")
      .mockImplementation(() => {});
    const scrollDeFavoritos = vi
      .spyOn(painelDeFavoritos!, "scrollTo")
      .mockImplementation(() => {});

    await act(async () => {
      botaoFavoritos.click();
    });

    expect(scrollDeFavoritos).toHaveBeenCalledWith({
      top: 0,
      behavior: "smooth",
    });
    expect(scrollDoMain).not.toHaveBeenCalled();
    expect(scrollDaHome).not.toHaveBeenCalled();
  });
});
