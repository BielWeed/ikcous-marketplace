// @vitest-environment jsdom
//
// Botão "Comprar" das ofertas (handleQuickBuy em src/App.tsx):
// Antes, ia direto ao checkout com preço/estoque em memória. Agora passa pelo
// mesmo caminho de releitura que o carrinho já usa (`useIrAoCarrinhoRelido` ->
// `relerOCarrinhoComTeto` + `renovarCarrinhoPeloCatalogo`):
// - espera a releitura antes de abrir o checkout;
// - se a releitura falhar ou estourar o teto (sem internet / rede pendurada),
//   não trava e segue ao checkout;
// - se a releitura esvaziar o carrinho (produto pausado/esgotado), fica na
//   vitrine sem abrir checkout vazio;
// - se a releitura tirar a oferta clicada mas outro item continuar no carrinho,
//   fica na vitrine sem abrir o pagamento só com o item antigo;
// - com pedido em curso (`haChaveDoPedidoVigente`), não relê para não girar a
//   chave e vai direto ao checkout;
// - ignora duplo toque durante a releitura e não arrasta quem já mudou de tela.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const carrinho = vi.hoisted(() => {
  let linhas: {
    product: { id: string; stock: number; price?: number };
    quantity: number;
    variantId?: string;
  }[] = [];
  const ouvintes = new Set<() => void>();
  return {
    ler: () => linhas,
    gravar: (novas: typeof linhas) => {
      linhas = novas;
      for (const ouvinte of ouvintes) ouvinte();
    },
    assinar: (ouvinte: () => void) => {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    addToCart: vi.fn(
      (product: { id: string; stock: number; price?: number }) => {
        if (product.stock <= 0) return 0;
        const atual = linhas.find((item) => item.product.id === product.id);
        if (atual) {
          if (atual.quantity >= product.stock) return 0;
          linhas = linhas.map((item) =>
            item.product.id === product.id
              ? { ...item, quantity: item.quantity + 1 }
              : item,
          );
        } else {
          linhas = [...linhas, { product, quantity: 1 }];
        }
        for (const ouvinte of ouvintes) ouvinte();
        return 1;
      },
    ),
    renovarCarrinhoPeloCatalogo: vi.fn<() => Promise<void>>(),
  };
});

const chaveDoPedido = vi.hoisted(() => ({
  vigente: false,
}));

const avisos = vi.hoisted(() => ({
  warning: vi.fn(),
  dismiss: vi.fn(),
}));

vi.mock("@/lib/chave-do-pedido", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/chave-do-pedido")>();
  return {
    ...real,
    haChaveDoPedidoVigente: () => chaveDoPedido.vigente,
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
  HomeView: ({
    products,
    onQuickBuy,
  }: {
    readonly products: { id: string; stock: number; price?: number }[];
    readonly onQuickBuy: (product: {
      id: string;
      stock: number;
      price?: number;
    }) => void;
  }) => (
    <div data-testid="home">
      <button
        type="button"
        data-testid="comprar"
        onClick={() => onQuickBuy(products[0])}
      >
        Comprar
      </button>
    </div>
  ),
}));
vi.mock("@/views/customer/CheckoutView", () => ({
  CheckoutView: () => <div data-testid="tela-checkout" />,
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
vi.mock("@/components/ui/custom/BottomNav", () => ({
  BottomNav: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string) => void;
  }) => (
    <button
      type="button"
      data-testid="ir-carrinho"
      onClick={() => onNavigate("cart")}
    >
      Carrinho
    </button>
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
    warning: avisos.warning,
    message: () => {},
    loading: () => {},
    dismiss: avisos.dismiss,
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
    return { cartCount: cart.length, cart };
  };
  return {
    CartProvider: ({ children }: { readonly children?: unknown }) =>
      children as never,
    useCartState,
    useCartActions: () => ({
      addToCart: carrinho.addToCart,
      renovarCarrinhoPeloCatalogo: carrinho.renovarCarrinhoPeloCatalogo,
    }),
    useCartContext: () => ({
      ...useCartState(),
      addToCart: carrinho.addToCart,
      renovarCarrinhoPeloCatalogo: carrinho.renovarCarrinhoPeloCatalogo,
    }),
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
    return { cartCount: cart.length, cart };
  };
  return {
    useCart: () => ({
      ...useCartState(),
      addToCart: carrinho.addToCart,
      renovarCarrinhoPeloCatalogo: carrinho.renovarCarrinhoPeloCatalogo,
    }),
    useCartState,
    useCartActions: () => ({
      addToCart: carrinho.addToCart,
      renovarCarrinhoPeloCatalogo: carrinho.renovarCarrinhoPeloCatalogo,
    }),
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

const catalogo = vi.hoisted(() => ({
  products: [{ id: "produto-A", stock: 5, price: 100 }] as {
    id: string;
    stock: number;
    price?: number;
  }[],
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: catalogo.products,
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
import { TETO_DA_RELEITURA_DO_CARRINHO_MS } from "@/lib/reler-o-carrinho-com-teto";
import { toast } from "sonner";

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

describe("App — botão 'Comprar' das ofertas relê preço e estoque antes do checkout", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    catalogo.products = [{ id: "produto-A", stock: 5, price: 100 }];
    carrinho.gravar([]);
    carrinho.addToCart.mockClear();
    carrinho.renovarCarrinhoPeloCatalogo.mockReset();
    carrinho.renovarCarrinhoPeloCatalogo.mockResolvedValue(undefined);
    avisos.warning.mockClear();
    avisos.dismiss.mockClear();
    chaveDoPedido.vigente = false;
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
    vi.useRealTimers();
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

  const montarNaHome = async () => {
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
  };

  const clicar = async (testId: string, comTimersFalsos = false) => {
    const botao = container?.querySelector<HTMLButtonElement>(
      `[data-testid="${testId}"]`,
    );
    if (!botao) throw new Error(`botão ${testId} não encontrado`);
    await act(async () => {
      botao.click();
    });
    if (comTimersFalsos) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    } else {
      await assentar();
    }
  };

  const naTelaDoCheckout = () =>
    container?.querySelector('[data-testid="tela-checkout"]') !== null;

  it("relê o catálogo antes de abrir o checkout e só navega depois que a releitura termina", async () => {
    let resolverReleitura!: () => void;
    carrinho.renovarCarrinhoPeloCatalogo.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverReleitura = resolve;
        }),
    );

    await montarNaHome();
    await clicar("comprar");

    expect(carrinho.addToCart).toHaveBeenCalledTimes(1);
    expect(carrinho.renovarCarrinhoPeloCatalogo).toHaveBeenCalledTimes(1);
    // Enquanto a releitura não termina, ainda não abriu o checkout com preço velho.
    expect(naTelaDoCheckout()).toBe(false);

    // Duplo toque durante a releitura não duplica item nem dispara segunda releitura.
    await clicar("comprar");
    expect(carrinho.addToCart).toHaveBeenCalledTimes(1);
    expect(carrinho.renovarCarrinhoPeloCatalogo).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolverReleitura();
    });
    await assentar();

    expect(naTelaDoCheckout()).toBe(true);
  });

  it("com a última unidade já no carrinho, ainda relê preço/estoque antes do checkout sem chamar addToCart", async () => {
    catalogo.products = [{ id: "produto-A", stock: 1, price: 100 }];
    carrinho.gravar([
      { product: { id: "produto-A", stock: 1, price: 100 }, quantity: 1 },
    ]);

    await montarNaHome();
    await clicar("comprar");

    expect(carrinho.addToCart).not.toHaveBeenCalled();
    expect(carrinho.renovarCarrinhoPeloCatalogo).toHaveBeenCalledTimes(1);
    expect(naTelaDoCheckout()).toBe(true);
  });

  it("sem internet ou quando a releitura falha, segue ao checkout sem travar", async () => {
    carrinho.renovarCarrinhoPeloCatalogo.mockRejectedValueOnce(
      new Error("offline"),
    );

    await montarNaHome();
    await clicar("comprar");

    expect(carrinho.renovarCarrinhoPeloCatalogo).toHaveBeenCalledTimes(1);
    expect(naTelaDoCheckout()).toBe(true);
  });

  it("quando a releitura pendura na rede, estoura o teto e segue ao checkout sem travar", async () => {
    carrinho.renovarCarrinhoPeloCatalogo.mockImplementationOnce(
      () => new Promise<void>(() => {}),
    );

    await montarNaHome();
    vi.useFakeTimers();
    await clicar("comprar", true);
    expect(naTelaDoCheckout()).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_DA_RELEITURA_DO_CARRINHO_MS);
    });
    vi.useRealTimers();
    await assentar();
    expect(naTelaDoCheckout()).toBe(true);
  });

  it("se a releitura esvaziar o carrinho (produto pausado ou sem estoque), não abre checkout vazio", async () => {
    let resolverReleitura!: () => void;
    carrinho.renovarCarrinhoPeloCatalogo.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverReleitura = () => {
            carrinho.gravar([]);
            resolve();
          };
        }),
    );

    await montarNaHome();
    await clicar("comprar");
    expect(carrinho.ler()).toHaveLength(1);

    await act(async () => {
      resolverReleitura();
    });
    await assentar();

    expect(naTelaDoCheckout()).toBe(false);
  });

  it("se a oferta clicada esgotar na releitura com outro item já no carrinho, não abre o pagamento só com o item antigo", async () => {
    const itemAntigo = {
      product: { id: "produto-B", stock: 3, price: 80 },
      quantity: 1,
    };
    const avisoDeSaida = '"Oferta A" esgotou e saiu do seu carrinho.';
    carrinho.gravar([itemAntigo]);

    let resolverReleitura!: () => void;
    carrinho.renovarCarrinhoPeloCatalogo.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverReleitura = () => {
            // Releitura tira só a oferta clicada e avisa que ela saiu.
            carrinho.gravar([itemAntigo]);
            toast.warning(avisoDeSaida, { id: avisoDeSaida, duration: 12000 });
            resolve();
          };
        }),
    );

    await montarNaHome();
    avisos.dismiss.mockClear();
    await clicar("comprar");
    expect(carrinho.ler().map((i) => i.product.id)).toEqual([
      "produto-B",
      "produto-A",
    ]);

    await act(async () => {
      resolverReleitura();
    });
    await assentar();

    expect(naTelaDoCheckout()).toBe(false);
    expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();
    expect(carrinho.ler().map((i) => i.product.id)).toEqual(["produto-B"]);
    expect(avisos.warning).toHaveBeenCalledWith(avisoDeSaida, {
      id: avisoDeSaida,
      duration: 12000,
    });
    expect(avisos.dismiss).not.toHaveBeenCalled();
  });

  it("com chave de pedido vigente, não relê e vai direto ao checkout", async () => {
    chaveDoPedido.vigente = true;

    await montarNaHome();
    await clicar("comprar");

    expect(carrinho.renovarCarrinhoPeloCatalogo).not.toHaveBeenCalled();
    expect(naTelaDoCheckout()).toBe(true);
  });

  it("se a cliente mudar de tela enquanto a releitura corre, não arrasta de volta ao checkout", async () => {
    let resolverReleitura!: () => void;
    carrinho.renovarCarrinhoPeloCatalogo.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverReleitura = resolve;
        }),
    );

    await montarNaHome();
    await clicar("comprar");
    expect(naTelaDoCheckout()).toBe(false);

    // Cliente foi para o carrinho enquanto a releitura ainda rodava.
    await clicar("ir-carrinho");
    expect(
      container?.querySelector('[data-testid="tela-carrinho"]'),
    ).not.toBeNull();

    await act(async () => {
      resolverReleitura();
    });
    await assentar();

    expect(naTelaDoCheckout()).toBe(false);
    expect(
      container?.querySelector('[data-testid="tela-carrinho"]'),
    ).not.toBeNull();
  });
});
