import { instalarConsumidorDoAtalhoDoIcone } from "@/lib/atalho-do-icone";
// @vitest-environment jsdom
//
// Defeito 1 — launch_handler (focus-existing) com o PWA já aberto:
// links com `?id=` (/order-details?id=B, /product-detail?id=B,
// /admin-orders?id=B, /admin-devolucoes?id=B) ou `/?category=X` perdiam o
// parâmetro ou eram ignorados quando o app já estava no mesmo caminho.
// Agora o consumidor leva `id`/`category` junto, só ignora quando
// tela + id + category forem iguais à URL atual, e respeita as guardas do
// roteador (checkout enviando e formulário sujo no painel).
import {
  AVISO_ENVIO_DO_CHECKOUT_EM_CURSO,
  marcarEnvioDoCheckout,
} from "@/lib/envio-do-checkout-em-curso";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { estadoAuth, toastInfo } = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  estadoAuth: {
    user: { id: "lojista-1" } as { id: string } | null,
    isAdmin: true,
    adminStatus: "admin" as string,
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
  HomeView: ({ selectedCategory }: { readonly selectedCategory: string }) => (
    <div data-testid="home" data-categoria={selectedCategory} />
  ),
}));
vi.mock("@/views/customer/CartView", () => ({
  CartView: () => <div data-testid="tela-carrinho" />,
}));
vi.mock("@/views/customer/ProductView", () => ({
  ProductView: ({ product }: { readonly product: { readonly id: string } }) => (
    <div data-testid="tela-produto" data-produto={product.id} />
  ),
}));
vi.mock("@/views/customer/OrderDetailsView", () => ({
  OrderDetailsView: ({ orderId }: { readonly orderId: string }) => (
    <div data-testid="tela-pedido" data-pedido={orderId} />
  ),
}));
vi.mock("@/views/customer/CheckoutView", () => ({
  CheckoutView: () => <div data-testid="tela-checkout" />,
}));
vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: ({
    currentView,
    selectedProductId,
    setIsAdminDirty,
  }: {
    readonly currentView: string;
    readonly selectedProductId: string | null;
    readonly setIsAdminDirty: (dirty: boolean) => void;
  }) => (
    <div
      data-testid="painel"
      data-tela={currentView}
      data-id={selectedProductId ?? ""}
    >
      <button
        type="button"
        data-testid="sujar-formulario"
        onClick={() => setIsAdminDirty(true)}
      >
        Sujar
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
    info: toastInfo,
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
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({
    open,
    children,
  }: {
    readonly open?: boolean;
    readonly children?: React.ReactNode;
  }) => (open ? <div data-testid="dialogo-sujo">{children}</div> : null),
  AlertDialogContent: ({
    children,
  }: { readonly children?: React.ReactNode }) => <div>{children}</div>,
  AlertDialogHeader: ({
    children,
  }: { readonly children?: React.ReactNode }) => <div>{children}</div>,
  AlertDialogTitle: ({ children }: { readonly children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogDescription: ({
    children,
  }: { readonly children?: React.ReactNode }) => <div>{children}</div>,
  AlertDialogFooter: ({
    children,
  }: { readonly children?: React.ReactNode }) => <div>{children}</div>,
  AlertDialogCancel: ({
    children,
  }: { readonly children?: React.ReactNode }) => (
    <button type="button" data-testid="permanecer">
      {children}
    </button>
  ),
  AlertDialogAction: ({
    children,
    onClick,
  }: {
    readonly children?: React.ReactNode;
    readonly onClick?: () => void;
  }) => (
    <button type="button" data-testid="descartar-e-sair" onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock("@/contexts/StoreContext", () => ({
  StoreProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
  useStore: () => ({ config: null, incluirProduto: () => {} }),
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
  useProducts: () => ({
    products: [{ id: "A" }, { id: "B" }],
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
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
    }),
    removeChannel: () => {},
  },
}));

import App from "@/App";

type Consumidor = (params: { targetURL?: string }) => void;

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

describe("atalho-do-icone — unidade: preserva id e category e só ignora quando tudo é igual", () => {
  let consumidor: Consumidor | undefined;
  let desinstalar: (() => void) | undefined;

  beforeEach(() => {
    consumidor = undefined;
    vi.stubGlobal("launchQueue", {
      setConsumer: (c: Consumidor) => {
        consumidor = c;
      },
    });
    globalThis.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    desinstalar?.();
    desinstalar = undefined;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    globalThis.history.replaceState(null, "", "/");
  });

  const origem = () => globalThis.location.origin;

  function ligar() {
    const navegar = vi.fn();
    desinstalar = instalarConsumidorDoAtalhoDoIcone({ navegar });
    return navegar;
  }

  it.each([
    ["/order-details?id=A", "/order-details?id=B", "order-details", "B"],
    ["/product-detail?id=A", "/product-detail?id=B", "product-detail", "B"],
    ["/admin-orders?id=A", "/admin-orders?id=B", "admin-orders", "B"],
    [
      "/admin-devolucoes?id=A",
      "/admin-devolucoes?id=B",
      "admin-devolucoes",
      "B",
    ],
  ])(
    "mesmo caminho com outro id (%s -> %s) navega levando o id novo",
    (atual, destino, view, id) => {
      globalThis.history.replaceState(null, "", atual);
      const navegar = ligar();
      consumidor?.({ targetURL: `${origem()}${destino}` });
      expect(navegar).toHaveBeenCalledTimes(1);
      expect(navegar).toHaveBeenCalledWith(view, id);
    },
  );

  it.each([
    "/order-details?id=B",
    "/product-detail?id=B",
    "/admin-orders?id=B",
    "/admin-devolucoes?id=B",
  ])("mesmo caminho e mesmo id (%s) é ignorado", (url) => {
    globalThis.history.replaceState(null, "", url);
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}${url}` });
    expect(navegar).not.toHaveBeenCalled();
  });

  it("Home sem filtro recebe /?category=Bebidas e leva category", () => {
    globalThis.history.replaceState(null, "", "/");
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/?category=Bebidas` });
    expect(navegar).toHaveBeenCalledTimes(1);
    expect(navegar).toHaveBeenCalledWith("home", undefined, {
      category: "Bebidas",
    });
  });

  it("Home com /?category=Bebidas recebe /?category=Bebidas e ignora", () => {
    globalThis.history.replaceState(null, "", "/?category=Bebidas");
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/?category=Bebidas` });
    expect(navegar).not.toHaveBeenCalled();
  });

  it("Home com /?category=Bebidas recebe /?category=Calcados e troca a categoria", () => {
    globalThis.history.replaceState(null, "", "/?category=Bebidas");
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/?category=Calcados` });
    expect(navegar).toHaveBeenCalledWith("home", undefined, {
      category: "Calcados",
    });
  });

  it("Home com /?category=Bebidas recebe / (sem categoria) e pede 'Todas'", () => {
    globalThis.history.replaceState(null, "", "/?category=Bebidas");
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/` });
    expect(navegar).toHaveBeenCalledWith("home", undefined, {
      category: "Todas",
    });
  });

  it("Home sem filtro ignora /?category=Todas e /?category= (equivalentes)", () => {
    globalThis.history.replaceState(null, "", "/");
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/?category=Todas` });
    consumidor?.({ targetURL: `${origem()}/?category=` });
    expect(navegar).not.toHaveBeenCalled();
  });

  it("já na vitrine sem filtro, / continua ignorado", () => {
    globalThis.history.replaceState(null, "", "/");
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/` });
    expect(navegar).not.toHaveBeenCalled();
  });

  it.each(["/", "/?category=Todas"])(
    "fora da vitrine (/cart), link %s navega para a Home pedindo 'Todas'",
    (destino) => {
      globalThis.history.replaceState(null, "", "/cart");
      const navegar = ligar();
      consumidor?.({ targetURL: `${origem()}${destino}` });
      expect(navegar).toHaveBeenCalledTimes(1);
      expect(navegar).toHaveBeenCalledWith("home", undefined, {
        category: "Todas",
      });
    },
  );

  it("tela que não aceita id ignora ?id= na comparação e na chamada", () => {
    globalThis.history.replaceState(null, "", "/cart");
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/cart?id=lixo` });
    expect(navegar).not.toHaveBeenCalled();
  });

  it("rota fora da lista permitida continua ignorada mesmo com ?id=", () => {
    const navegar = ligar();
    consumidor?.({ targetURL: `${origem()}/rota-inventada?id=B` });
    expect(navegar).not.toHaveBeenCalled();
  });
});

describe("atalho-do-icone + App — integração e guardas de checkout/formulário sujo", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;
  let consumidor: Consumidor | undefined;

  beforeEach(() => {
    consumidor = undefined;
    marcarEnvioDoCheckout(false);
    toastInfo.mockReset();
    estadoAuth.user = { id: "lojista-1" };
    estadoAuth.isAdmin = true;
    estadoAuth.adminStatus = "admin";
    estadoAuth.loading = false;

    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("launchQueue", {
      setConsumer: (c: Consumidor) => {
        consumidor = c;
      },
    });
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
    marcarEnvioDoCheckout(false);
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

  const assentar = async (voltas = 15) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const abrirEm = async (caminho: string) => {
    globalThis.history.replaceState(null, "", caminho);
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar(20);
  };

  const entregarLink = async (caminho: string) => {
    expect(consumidor).toBeDefined();
    await act(async () => {
      consumidor?.({ targetURL: `${globalThis.location.origin}${caminho}` });
    });
    await assentar(20);
  };

  it("já em /order-details?id=A, link para /order-details?id=B abre o pedido B", async () => {
    await abrirEm("/order-details?id=A");
    expect(
      container
        ?.querySelector('[data-testid="tela-pedido"]')
        ?.getAttribute("data-pedido"),
    ).toBe("A");

    await entregarLink("/order-details?id=B");

    expect(
      container
        ?.querySelector('[data-testid="tela-pedido"]')
        ?.getAttribute("data-pedido"),
    ).toBe("B");
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/order-details?id=B",
    );
  });

  it("já em /admin-devolucoes?id=A, link para /admin-devolucoes?id=B abre a ficha B", async () => {
    await abrirEm("/admin-devolucoes?id=A");
    expect(
      container
        ?.querySelector('[data-testid="painel"]')
        ?.getAttribute("data-id"),
    ).toBe("A");

    await entregarLink("/admin-devolucoes?id=B");

    expect(
      container
        ?.querySelector('[data-testid="painel"]')
        ?.getAttribute("data-id"),
    ).toBe("B");
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/admin-devolucoes?id=B",
    );
  });

  it("já na Home (/), link /?category=Bebidas aplica a categoria e atualiza a URL", async () => {
    await abrirEm("/");
    expect(
      container
        ?.querySelector('[data-testid="home"]')
        ?.getAttribute("data-categoria"),
    ).toBe("Todas");

    await entregarLink("/?category=Bebidas");

    expect(
      container
        ?.querySelector('[data-testid="home"]')
        ?.getAttribute("data-categoria"),
    ).toBe("Bebidas");
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/?category=Bebidas",
    );
  });

  it.each(["/", "/?category=Todas"])(
    "vindo de /cart após filtrar Bebidas, link %s limpa a categoria para Todas e volta para /",
    async (destino) => {
      await abrirEm("/?category=Bebidas");
      expect(
        container
          ?.querySelector('[data-testid="home"]')
          ?.getAttribute("data-categoria"),
      ).toBe("Bebidas");

      await entregarLink("/cart");
      expect(globalThis.location.pathname + globalThis.location.search).toBe(
        "/cart",
      );

      await entregarLink(destino);

      expect(
        container
          ?.querySelector('[data-testid="home"]')
          ?.getAttribute("data-categoria"),
      ).toBe("Todas");
      expect(globalThis.location.pathname + globalThis.location.search).toBe(
        "/",
      );
    },
  );

  it("com envio do checkout em curso, link externo para /?category=Bebidas NÃO interrompe o checkout", async () => {
    await abrirEm("/checkout");
    marcarEnvioDoCheckout(true);

    await entregarLink("/?category=Bebidas");

    expect(
      container?.querySelector('[data-testid="tela-checkout"]'),
    ).not.toBeNull();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/checkout",
    );
    expect(toastInfo).toHaveBeenCalledWith(AVISO_ENVIO_DO_CHECKOUT_EM_CURSO);
  });

  it("com formulário sujo no painel, link /?category=Bebidas pede confirmação sem perder o formulário nem mudar a URL antes de descartar", async () => {
    await abrirEm("/admin-settings");
    await act(async () => {
      container
        ?.querySelector<HTMLButtonElement>('[data-testid="sujar-formulario"]')
        ?.click();
    });
    await assentar(5);

    await entregarLink("/?category=Bebidas");

    expect(
      container?.querySelector('[data-testid="dialogo-sujo"]'),
    ).not.toBeNull();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/admin-settings",
    );

    await act(async () => {
      container
        ?.querySelector<HTMLButtonElement>('[data-testid="descartar-e-sair"]')
        ?.click();
    });
    await assentar(20);

    expect(
      container
        ?.querySelector('[data-testid="home"]')
        ?.getAttribute("data-categoria"),
    ).toBe("Bebidas");
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/?category=Bebidas",
    );
  });
});
