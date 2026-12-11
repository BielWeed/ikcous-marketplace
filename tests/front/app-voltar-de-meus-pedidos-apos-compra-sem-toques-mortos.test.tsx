// @vitest-environment jsdom
//
// Regressão: depois de concluir um pedido e abrir "Meus pedidos", o Voltar do
// Android passava pelas entradas repetidas do checkout vazio e do carrinho
// antigo, ficando morto por 2 toques antes de sair para a tela anterior.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const carrinho = vi.hoisted(() => {
  let itens: { id: string; quantity: number }[] = [];
  const ouvintes = new Set<() => void>();
  return {
    ler: () => itens,
    gravar: (novos: { id: string; quantity: number }[]) => {
      itens = novos;
      for (const ouvinte of ouvintes) ouvinte();
    },
    assinar: (ouvinte: () => void) => {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
  };
});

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
  CartView: ({
    initialTab,
    onNavigate,
  }: {
    readonly initialTab: string;
    readonly onNavigate: (view: string) => void;
  }) => (
    <div data-testid="tela-carrinho" data-aba={initialTab}>
      <button
        type="button"
        data-testid="ir-ao-checkout"
        onClick={() => onNavigate("checkout")}
      >
        Finalizar compra
      </button>
    </div>
  ),
}));
vi.mock("@/views/customer/CheckoutView", () => ({
  CheckoutView: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string) => void;
  }) => (
    <div data-testid="tela-checkout">
      <button
        type="button"
        data-testid="abrir-meus-pedidos"
        onClick={() => onNavigate("orders")}
      >
        Ver Meus Pedidos
      </button>
    </div>
  ),
}));

vi.mock("@/components/desktop/CabecalhoCliente", () => ({
  CabecalhoCliente: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/components/ui/custom/Header", () => ({ Header: () => null }));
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
vi.mock("@/contexts/CartContext", async () => {
  const React = await import("react");
  const useCartState = () => {
    const cart = React.useSyncExternalStore(carrinho.assinar, carrinho.ler);
    return { cart, cartCount: cart.length };
  };
  return {
    CartProvider: ({ children }: { readonly children?: unknown }) =>
      children as never,
    useCartState,
    useCartActions: () => ({ addToCart: () => {} }),
    useCartContext: () => ({ cartCount: 0, addToCart: () => {} }),
  };
});
vi.mock("@/contexts/FavoritesContext", () => ({
  FavoritesProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/hooks/useCart", async () => {
  const React = await import("react");
  const useCartState = () => {
    const cart = React.useSyncExternalStore(carrinho.assinar, carrinho.ler);
    return { cart, cartCount: cart.length };
  };
  return {
    useCart: () => ({ cartCount: 0, addToCart: () => {} }),
    useCartState,
    useCartActions: () => ({ addToCart: () => {} }),
  };
});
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

describe("Voltar de Meus pedidos após concluir pedido não tem toques mortos", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    carrinho.gravar([]);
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

  const assentar = async (voltas = 15) => {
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

  const voltarDoAparelho = async () => {
    await act(async () => {
      globalThis.history.back();
    });
    await assentar(25);
  };

  const carrinhoNaTela = () =>
    container?.querySelector<HTMLElement>('[data-testid="tela-carrinho"]') ??
    null;

  it("Home -> Carrinho -> Checkout -> Guarda -> Meus pedidos: 1º Voltar vai ao carrinho vazio e 2º já volta à Home", async () => {
    await montar([
      { caminho: "/", estado: { view: "home", trap: true } },
      { caminho: "/cart", estado: { view: "cart", from: "home" } },
      { caminho: "/checkout", estado: { view: "checkout", from: "cart" } },
      { caminho: "/checkout", estado: { modal: "checkout-enviando" } },
      { caminho: "/orders", estado: { view: "orders", from: "checkout" } },
    ]);
    expect(carrinhoNaTela()?.getAttribute("data-aba")).toBe("orders");

    // 1º toque: Meus pedidos -> Carrinho vazio (sem abrir checkout vazio).
    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/cart");
    expect(carrinhoNaTela()?.getAttribute("data-aba")).toBe("cart");

    // 2º toque: pula o checkout antigo e o carrinho duplicado e chega na Home.
    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();
  });

  it("sair do checkout para Meus pedidos com a guarda checkout-enviando substitui a guarda e evita toques mortos", async () => {
    carrinho.gravar([{ id: "prod-1", quantity: 1 }]);
    await montar([
      { caminho: "/", estado: { view: "home", trap: true } },
      { caminho: "/cart", estado: { view: "cart", from: "home" } },
    ]);

    await act(async () => {
      container
        ?.querySelector<HTMLButtonElement>('[data-testid="ir-ao-checkout"]')
        ?.click();
    });
    await assentar(15);
    expect(globalThis.location.pathname).toBe("/checkout");

    // Guarda do envio empurrada pelo CheckoutView e carrinho esvaziado no sucesso.
    globalThis.history.pushState(
      { modal: "checkout-enviando" },
      "",
      "/checkout",
    );
    await act(async () => {
      carrinho.gravar([]);
    });
    await assentar(10);

    const tamanhoComGuarda = globalThis.history.length;
    await act(async () => {
      container
        ?.querySelector<HTMLButtonElement>('[data-testid="abrir-meus-pedidos"]')
        ?.click();
    });
    await assentar(15);

    expect(globalThis.location.pathname).toBe("/orders");
    // A entrada de guarda foi substituída em vez de empilhar mais uma.
    expect(globalThis.history.length).toBe(tamanhoComGuarda);

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/cart");
    expect(carrinhoNaTela()?.getAttribute("data-aba")).toBe("cart");

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
  });

  it("sem tela anterior antes do carrinho (link direto), o 2º Voltar troca pela Home em vez de travar", async () => {
    await montar([
      { caminho: "/cart", estado: { view: "cart" } },
      { caminho: "/checkout", estado: { view: "checkout", from: "cart" } },
      { caminho: "/checkout", estado: { modal: "checkout-enviando" } },
      { caminho: "/orders", estado: { view: "orders", from: "checkout" } },
    ]);

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/cart");

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();
  });
});
