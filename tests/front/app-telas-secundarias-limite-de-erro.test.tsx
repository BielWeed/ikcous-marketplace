// @vitest-environment jsdom
//
// Telas secundárias do cliente (detalhe do pedido, busca, notificações, conta
// etc.), montadas por `renderCustomerSecondaryView` em `src/App.tsx`, precisam
// do mesmo `<LocalErrorBoundary variante="cliente">` das 4 abas principais,
// nos dois ramos (View Transitions e Framer Motion). Sem ele, uma falha de
// chunk em rede ruim sobe ao `GlobalErrorBoundary`, derruba cabeçalho/voltar/
// barra inferior e força recarga. E a `key` por tela (e por id nas telas com
// id na URL) garante que navegar depois do erro não fique preso no erro.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  falhaDeChunk:
    "Failed to fetch dynamically imported module: https://loja.test/assets/OrderDetails-abc.js",
  suportada: false,
  usuario: { id: "cliente-1" },
  chunkFalhando: new Set<string>(),
  renderFalhando: new Set<string>(),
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
    MotionConfig: AnimatePresence,
    usePresence: () => [true],
    useReducedMotion: () => true,
  };
});

vi.mock("@/hooks/useViewTransition", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/hooks/useViewTransition")>();
  return {
    ...real,
    useViewTransition: () => ({
      ...real.useViewTransition(),
      isSupported: estado.suportada,
    }),
  };
});

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: ({
    onNavigate,
    isActive,
  }: {
    readonly onNavigate: (view: string, id?: string) => void;
    readonly isActive?: boolean;
  }) => (
    <div data-testid="tela-home" data-ativo={String(Boolean(isActive))}>
      <button
        type="button"
        data-testid="ir-detalhe-pedido-1"
        onClick={() => onNavigate("order-details", "pedido-1")}
      >
        Abrir pedido 1
      </button>
    </div>
  ),
}));

vi.mock("@/views/customer/CartView", () => ({
  CartView: ({
    isActive,
    initialTab,
  }: {
    readonly isActive?: boolean;
    readonly initialTab?: string;
  }) => (
    <div
      data-testid="tela-carrinho"
      data-ativo={String(Boolean(isActive))}
      data-aba={initialTab ?? "cart"}
    />
  ),
}));

vi.mock("@/views/customer/OrderDetailsView", () => ({
  OrderDetailsView: ({ orderId }: { readonly orderId: string }) => {
    if (estado.chunkFalhando.has(`order-details:${orderId}`)) {
      throw new TypeError(estado.falhaDeChunk);
    }
    return <div data-testid="tela-detalhe-pedido" data-pedido={orderId} />;
  },
}));

vi.mock("@/views/customer/NotificationsView", () => ({
  NotificationsView: () => <div data-testid="tela-notificacoes" />,
}));

vi.mock("@/views/customer/AccountSettingsView", () => ({
  AccountSettingsView: () => {
    if (estado.chunkFalhando.has("account-settings")) {
      throw new TypeError(estado.falhaDeChunk);
    }
    return <div data-testid="tela-conta" />;
  },
}));

vi.mock("@/views/customer/SearchView", () => ({
  SearchView: () => {
    if (estado.renderFalhando.has("search")) {
      throw new Error("cannot read properties of undefined (reading 'x')");
    }
    return <div data-testid="tela-busca" />;
  },
}));

vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: () => null,
}));
vi.mock("@/components/pwa/PWAUpdateGate", () => ({
  PWAUpdateManager: () => null,
}));
vi.mock("@/components/pwa/PushNotificationBanner", () => ({
  PushNotificationBanner: () => null,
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

vi.mock("@/components/ui/custom/Header", () => ({
  Header: ({
    showBackButton,
    onBack,
    onNavigate,
    onOpenNotifications,
  }: {
    readonly showBackButton?: boolean;
    readonly onBack?: () => void;
    readonly onNavigate?: (view: string, id?: string) => void;
    readonly onOpenNotifications?: () => void;
  }) => (
    <header data-testid="cabecalho-cliente">
      {showBackButton && (
        <button type="button" data-testid="botao-voltar" onClick={onBack}>
          Voltar
        </button>
      )}
      <button
        type="button"
        data-testid="cabecalho-notificacoes"
        onClick={onOpenNotifications}
      >
        Notificações
      </button>
      <button
        type="button"
        data-testid="cabecalho-pedido-1"
        onClick={() => onNavigate?.("order-details", "pedido-1")}
      >
        Pedido 1
      </button>
      <button
        type="button"
        data-testid="cabecalho-pedido-2"
        onClick={() => onNavigate?.("order-details", "pedido-2")}
      >
        Pedido 2
      </button>
      <button
        type="button"
        data-testid="cabecalho-conta"
        onClick={() => onNavigate?.("account-settings")}
      >
        Conta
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
    <nav data-testid="barra-inferior" aria-label="Navegação principal">
      <button
        type="button"
        data-testid="aba-inicio"
        onClick={() => onNavigate("home")}
      >
        Início
      </button>
      <button
        type="button"
        data-testid="aba-carrinho"
        onClick={() => onNavigate("cart")}
      >
        Carrinho
      </button>
    </nav>
  ),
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
  useStore: () => ({ config: {}, incluirProduto: () => {} }),
}));
vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
  useCartState: () => ({ cart: [], cartCount: 0 }),
  useCartActions: () => ({ addToCart: () => 0 }),
  useCartContext: () => ({ cart: [], cartCount: 0, addToCart: () => 0 }),
}));
vi.mock("@/contexts/FavoritesContext", () => ({
  FavoritesProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));

vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({ cart: [], cartCount: 0, addToCart: () => 0 }),
  useCartState: () => ({ cart: [], cartCount: 0 }),
  useCartActions: () => ({ addToCart: () => 0 }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: estado.usuario,
    isAdmin: false,
    adminStatus: "not-admin",
    adminVerificacaoFalhou: false,
    loading: false,
    isPasswordRecovery: false,
    linkDeRecuperacaoVencido: false,
    linkDeConfirmacaoVencido: false,
    restaurarDestinoGoogle: () => {},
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
vi.mock("@/hooks/useBehavioralPrefetch", () => ({
  useBehavioralPrefetch: () => {},
}));
vi.mock("@/hooks/useCacheWarmer", () => ({ useCacheWarmer: () => {} }));
vi.mock("@/hooks/usePredictiveNavigation", () => ({
  usePredictiveNavigation: () => {},
}));
vi.mock("@/hooks/useSwipeBack", () => ({ useSwipeBack: () => {} }));
vi.mock("@/hooks/useWebVitals", () => ({ useWebVitals: () => {} }));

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
import { GlobalErrorBoundary } from "@/components/ui/custom/GlobalErrorBoundary";

class ObservadorDeInterseccao {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

function criarArmazem(): Storage {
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
  } as Storage;
}

const espionarGlobalCatch = () =>
  vi.spyOn(GlobalErrorBoundary.prototype, "componentDidCatch");

describe.each([
  ["Framer Motion (sem View Transitions)", false],
  ["View Transitions", true],
])(
  "App — telas secundárias isoladas no LocalErrorBoundary (%s)",
  (_ramo, suportada) => {
    let raiz: Root | null = null;
    let container: HTMLDivElement | null = null;
    let onLineOriginal: boolean;
    let globalCatchEspiao: ReturnType<typeof espionarGlobalCatch>;

    const definirOnLine = (valor: boolean) => {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => valor,
      });
    };

    beforeEach(() => {
      estado.suportada = suportada;
      estado.chunkFalhando.clear();
      estado.renderFalhando.clear();
      onLineOriginal = navigator.onLine;
      definirOnLine(true);
      globalCatchEspiao = espionarGlobalCatch();
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubGlobal("localStorage", criarArmazem());
      vi.stubGlobal("sessionStorage", criarArmazem());
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        }),
      );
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

      // @ts-expect-error flag interna do React para o `act`.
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
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => onLineOriginal,
      });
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

    // No jsdom, `useViewTransition` cai no timer de 350 ms para soltar
    // `isTransitioningRef`; aguardamos esse prazo antes de um `popstate` ou de
    // uma segunda navegação entre telas secundárias.
    const esperarTransicaoDestravar = async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 420));
      });
      await assentar(4);
    };

    const abrir = async () => {
      await act(async () => {
        raiz?.render(
          <GlobalErrorBoundary>
            <App />
          </GlobalErrorBoundary>,
        );
      });
      await assentar();
    };

    const clicar = async (testid: string) => {
      const botao = container?.querySelector<HTMLButtonElement>(
        `[data-testid="${testid}"]`,
      );
      expect(botao, testid).not.toBeNull();
      await act(async () => {
        botao?.click();
      });
      await assentar();
    };

    const botaoPorTexto = (texto: string) =>
      [...(container?.querySelectorAll("button") ?? [])].find((b) =>
        b.textContent?.includes(texto),
      );

    it("falha de chunk em tela secundária fica contida no limite local e mantém cabeçalho, voltar e barra inferior usáveis", async () => {
      await abrir();
      expect(
        container
          ?.querySelector('[data-testid="tela-home"]')
          ?.getAttribute("data-ativo"),
      ).toBe("true");

      definirOnLine(false);
      estado.chunkFalhando.add("order-details:pedido-1");

      await clicar("ir-detalhe-pedido-1");

      expect(globalCatchEspiao).not.toHaveBeenCalled();
      expect(localStorage.getItem("pwa_reload_reason")).toBeNull();

      const alerta = container?.querySelector('[role="alert"]');
      expect(alerta?.textContent).toContain(
        "Não conseguimos carregar esta tela.",
      );
      expect(alerta?.textContent).toContain("Verifique sua conexão.");
      expect(container?.textContent).not.toContain("Recuperando o aplicativo");
      expect(container?.textContent).not.toContain("Você está sem internet");

      expect(
        container?.querySelector('[data-testid="cabecalho-cliente"]'),
      ).not.toBeNull();
      expect(
        container?.querySelector('[data-testid="botao-voltar"]'),
      ).not.toBeNull();
      expect(
        container?.querySelector('[data-testid="barra-inferior"]'),
      ).not.toBeNull();

      await esperarTransicaoDestravar();
      await clicar("botao-voltar");

      expect(globalThis.location.pathname).toBe("/");
      expect(container?.querySelector('[role="alert"]')).toBeNull();
      expect(
        container
          ?.querySelector('[data-testid="tela-home"]')
          ?.getAttribute("data-ativo"),
      ).toBe("true");
    });

    it("trocar de tela secundária após erro (para outra secundária, outro id ou aba inferior) não fica preso no erro", async () => {
      definirOnLine(false);
      estado.chunkFalhando.add("order-details:pedido-1");
      estado.chunkFalhando.add("account-settings");
      globalThis.history.replaceState(
        { view: "order-details", id: "pedido-1" },
        "",
        "/order-details?id=pedido-1",
      );

      await abrir();

      expect(globalCatchEspiao).not.toHaveBeenCalled();
      expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
        "Não conseguimos carregar esta tela.",
      );

      // 1. Outra tela secundária (order-details -> notifications) monta limpa.
      await clicar("cabecalho-notificacoes");
      expect(container?.querySelector('[role="alert"]')).toBeNull();
      expect(
        container?.querySelector('[data-testid="tela-notificacoes"]'),
      ).not.toBeNull();

      // 2. Mesma rota parametrizada com erro (pedido-1) -> outro id saudável (pedido-2).
      await esperarTransicaoDestravar();
      await clicar("cabecalho-pedido-1");
      expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
        "Não conseguimos carregar esta tela.",
      );

      await esperarTransicaoDestravar();
      await clicar("cabecalho-pedido-2");
      expect(container?.querySelector('[role="alert"]')).toBeNull();
      expect(
        container
          ?.querySelector('[data-testid="tela-detalhe-pedido"]')
          ?.getAttribute("data-pedido"),
      ).toBe("pedido-2");

      // 3. Tela secundária com erro (account-settings) -> aba principal pela barra inferior.
      await esperarTransicaoDestravar();
      await clicar("cabecalho-conta");
      expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
        "Não conseguimos carregar esta tela.",
      );

      await clicar("aba-carrinho");
      expect(container?.querySelector('[role="alert"]')).toBeNull();
      expect(
        container
          ?.querySelector('[data-testid="tela-carrinho"]')
          ?.getAttribute("data-ativo"),
      ).toBe("true");
      expect(globalCatchEspiao).not.toHaveBeenCalled();
    });

    it("erro de renderização em tela secundária usa a variante cliente e recupera ao tentar de novo", async () => {
      estado.renderFalhando.add("search");
      globalThis.history.replaceState({ view: "search" }, "", "/search");

      await abrir();

      expect(globalCatchEspiao).not.toHaveBeenCalled();
      const texto = container?.textContent ?? "";
      expect(texto).toContain("Algo deu errado nesta tela");
      expect(texto).not.toContain("Esta parte não abriu");
      expect(texto).not.toContain("cannot read properties");
      expect(
        container?.querySelector('[data-testid="cabecalho-cliente"]'),
      ).not.toBeNull();
      // Em /search no celular o Voltar e a busca do topo saem de cena de
      // proposito (a SearchView desenha os seus; ver
      // busca-celular-header-sem-duplicar). Com a SearchView quebrada nao ha
      // Voltar no topo, mas a barra inferior e o "Tentar de novo" seguem de saida.
      expect(
        container?.querySelector('[data-testid="botao-voltar"]'),
      ).toBeNull();
      expect(
        container?.querySelector('[data-testid="barra-inferior"]'),
      ).not.toBeNull();

      estado.renderFalhando.delete("search");
      const tentarDeNovo = botaoPorTexto("Tentar de novo");
      expect(tentarDeNovo).toBeDefined();
      await act(async () => {
        tentarDeNovo?.click();
      });
      await assentar();

      expect(container?.querySelector('[role="alert"]')).toBeNull();
      expect(
        container?.querySelector('[data-testid="tela-busca"]'),
      ).not.toBeNull();
    });
  },
);
