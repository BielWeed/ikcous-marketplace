// @vitest-environment jsdom
//
// No celular, entrar em /search empilhava dois botoes "Voltar" e duas barras
// de busca: o Header (vindo de CabecalhoCliente) e o cabecalho proprio da
// SearchView (lg:hidden). Agora o App esconde Voltar e busca so no <Header>
// em "search", preservando o CabecalhoCliente do computador (>= 1024px) e as
// demais telas secundarias no celular.
import { type ReactNode, act } from "react";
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
  HomeView: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string, id?: string) => void;
  }) => (
    <div data-testid="home">
      <button
        type="button"
        data-testid="ir-busca"
        onClick={() => onNavigate("search")}
      >
        Ir para busca
      </button>
      <button
        type="button"
        data-testid="ir-sobre"
        onClick={() => onNavigate("about-store")}
      >
        Sobre a loja
      </button>
    </div>
  ),
}));
vi.mock("@/views/customer/AboutStoreView", () => ({
  AboutStoreView: () => <div data-testid="tela-sobre-a-loja" />,
}));

vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ children }: { readonly children: ReactNode }) => <>{children}</>,
  SheetTrigger: ({ children }: { readonly children: ReactNode }) => (
    <>{children}</>
  ),
  SheetContent: () => null,
  SheetHeader: () => null,
  SheetTitle: () => null,
}));

vi.mock("@/components/debug/DebugPanel", () => ({ DebugPanel: () => null }));
vi.mock("@/components/pwa/IlhaDeAtualizacao", () => ({
  IlhaDeAtualizacao: () => null,
  useIlhaDeAtualizacaoAtiva: () => false,
}));
vi.mock("@/components/pwa/PushNotificationBanner", () => ({
  PushNotificationBanner: () => null,
}));
vi.mock("@/components/pwa/UpdateNotification", () => ({
  UpdateNotification: () => null,
}));
vi.mock("@/components/ui/custom/BottomNav", () => ({
  BottomNav: () => null,
}));
vi.mock("@/components/ui/custom/CartReminder", () => ({
  CartReminder: () => null,
}));
vi.mock("@/components/ui/custom/LocalErrorBoundary", () => ({
  LocalErrorBoundary: ({ children }: { readonly children?: unknown }) =>
    children as never,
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

vi.mock("@/contexts/NotificationContextCore", () => ({
  useNotificationCenter: () => ({ unreadCount: 0 }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  StoreProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
  useStore: () => ({
    config: {
      storeName: "Loja Teste",
      logoUrl: null,
      shippingFee: 10,
      freeShippingMin: 0,
      enableReviews: false,
    },
    loadingProducts: false,
    catalogoErro: false,
    catalogoParcial: false,
    fetchProducts: () => Promise.resolve(),
  }),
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

const catalogo = vi.hoisted(() => [
  {
    id: "produto-1",
    name: "Bolsa Preta",
    description: "",
    category: "Bolsas",
    price: 120,
    images: [],
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  },
]);
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: catalogo,
    loading: false,
    getFreeShippingEligibleProducts: () => [],
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  categoriasEmMemoria: () => [],
  useCategories: () => ({ categories: [], isLoading: false }),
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

describe("Header em /search no celular não duplica Voltar nem campo de busca", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;
  let telaComputador = false;

  beforeEach(() => {
    telaComputador = false;
    vi.stubGlobal("localStorage", dubleDeArmazem());
    vi.stubGlobal("sessionStorage", dubleDeArmazem());
    vi.stubGlobal("IntersectionObserver", ObservadorDeInterseccao);
    vi.stubGlobal("ResizeObserver", ObservadorDeInterseccao);
    vi.stubGlobal("scrollTo", () => {});
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: telaComputador && consulta === "(min-width: 1024px)",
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

    // @ts-expect-error bandeira interna do React para o `act`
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
    globalThis.history.replaceState(null, "", "/");
  });

  const aguardar = async (condicao: () => void) => {
    // @ts-expect-error bandeira interna do React para o `act`
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      await vi.waitFor(condicao, { timeout: 8000, interval: 20 });
    } finally {
      // @ts-expect-error bandeira interna do React para o `act`
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    }
    await act(async () => {});
  };

  const abrirNaHome = async () => {
    await act(async () => {
      raiz?.render(<App />);
    });
    await aguardar(() => {
      expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();
      expect(container?.querySelector("header #global-search")).not.toBeNull();
    });
  };

  const clicarBotao = async (testId: string) => {
    const botao = container?.querySelector<HTMLButtonElement>(
      `[data-testid="${testId}"]`,
    );
    if (!botao) throw new Error(`botão ${testId} não encontrado`);
    await act(async () => {
      botao.click();
    });
  };

  it("no celular em /search, só a SearchView mostra Voltar e campo de busca e o slot central do Header fica vazio", async () => {
    await abrirNaHome();
    await clicarBotao("ir-busca");

    await aguardar(() => {
      expect(globalThis.location.pathname).toBe("/search");
      expect(container?.querySelector("main #search-input")).not.toBeNull();
    });

    const cabecalho = container?.querySelector("header");
    expect(cabecalho).not.toBeNull();
    expect(cabecalho?.querySelector('button[aria-label="Voltar"]')).toBeNull();
    expect(cabecalho?.querySelector("#global-search")).toBeNull();

    const slotCentral = cabecalho?.querySelector(
      "#checkout-header-center-slot",
    );
    expect(slotCentral).not.toBeNull();
    expect(slotCentral?.childNodes.length).toBe(0);

    const botoesVoltar =
      container?.querySelectorAll('button[aria-label="Voltar"]') ?? [];
    expect(botoesVoltar).toHaveLength(1);
    expect(
      container?.querySelector('main button[aria-label="Voltar"]'),
    ).not.toBeNull();

    const camposDeBusca =
      container?.querySelectorAll("#global-search, #search-input") ?? [];
    expect(camposDeBusca).toHaveLength(1);
  });

  it("controle no celular: outras telas secundárias (/about-store) mantêm Voltar e busca no Header", async () => {
    await abrirNaHome();
    await clicarBotao("ir-sobre");

    await aguardar(() => {
      expect(globalThis.location.pathname).toBe("/about-store");
      expect(
        container?.querySelector('[data-testid="tela-sobre-a-loja"]'),
      ).not.toBeNull();
    });

    const cabecalho = container?.querySelector("header");
    expect(
      cabecalho?.querySelector('button[aria-label="Voltar"]'),
    ).not.toBeNull();
    expect(cabecalho?.querySelector("#global-search")).not.toBeNull();
  });

  it("controle no computador: /search mantém Voltar e busca no cabeçalho do computador", async () => {
    telaComputador = true;
    await abrirNaHome();
    await aguardar(() => {
      expect(
        container?.querySelector(
          'header nav[aria-label="Navegação do computador"]',
        ),
      ).not.toBeNull();
    });

    await clicarBotao("ir-busca");
    await aguardar(() => {
      expect(globalThis.location.pathname).toBe("/search");
      expect(container?.querySelector("main #search-input")).not.toBeNull();
    });

    const cabecalho = container?.querySelector("header");
    expect(
      cabecalho?.querySelector('button[aria-label="Voltar"]'),
    ).not.toBeNull();
    expect(cabecalho?.querySelector("#global-search")).not.toBeNull();
  });
});
