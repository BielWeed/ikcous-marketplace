// @vitest-environment jsdom
//
// "Finalizar compra" aberto de novo PELO BOTÃO começa no topo. Antes, o App
// restaurava a rolagem da visita anterior: a cliente rolava até o fim, voltava
// ao carrinho, tocava em "Finalizar compra" e caía no rodapé, com os avisos de
// nome, WhatsApp e endereço escondidos acima.
//
// Controles (a restauração continua valendo):
//  - o Voltar/Avançar do aparelho devolve a tela onde ela estava;
//  - voltar do login (feito a partir do checkout) devolve a tela onde estava.
//
// App inteiro, só as pontas dubladas (harness de
// app-voltar-ao-checkout-vazio-depois-do-pedido). O jsdom não rola de verdade:
// o `scrollTop` do <main> vira uma propriedade comum.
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
  CartView: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string) => void;
  }) => (
    <div data-testid="tela-carrinho">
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
        data-testid="entrar"
        onClick={() => onNavigate("auth")}
      >
        Entrar
      </button>
    </div>
  ),
}));
vi.mock("@/views/shared/AuthView", () => ({
  AuthView: ({ onSuccess }: { readonly onSuccess: () => void }) => (
    <div data-testid="tela-entrada">
      <button type="button" data-testid="entrou" onClick={() => onSuccess()}>
        Entrou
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
// Carrinho com um item e referência ESTÁVEL (vazio, o Avançar até o checkout
// seria desviado para o carrinho).
const { carrinho } = vi.hoisted(() => ({
  carrinho: { cart: [{ id: "produto-A", quantity: 1 }], cartCount: 1 },
}));
vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
  useCartState: () => carrinho,
  useCartActions: () => ({ addToCart: () => {} }),
  useCartContext: () => ({ cartCount: 1, addToCart: () => {} }),
}));
vi.mock("@/contexts/FavoritesContext", () => ({
  FavoritesProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({ cartCount: 1, addToCart: () => {} }),
  useCartState: () => carrinho,
  useCartActions: () => ({ addToCart: () => {} }),
}));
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
  // Estável de propósito: o hook real devolve funções estáveis.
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
  consulta.in = () => Promise.resolve({ data: [], error: null });
  consulta.order = () => Promise.resolve({ data: [], error: null });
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

describe("App — rolagem ao reabrir o Finalizar compra", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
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
    // @ts-expect-error — bandeira interna do React para o `act`
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

  const esperar = async (ms: number) => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  };

  const esperarAte = async (condicao: () => boolean, oQue: string) => {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > 10000) {
        throw new Error(`não aconteceu em 10 s: ${oQue}`);
      }
      await esperar(10);
    }
  };

  const achar = (testId: string) =>
    container?.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? null;

  const rota = () => globalThis.location.pathname;

  // A troca de tela termina num relógio de 350 ms (o jsdom não tem View
  // Transition) e a restauração repete a posição em dois quadros.
  const chegarEm = async (caminho: string, testId: string) => {
    await esperarAte(
      () => rota() === caminho && achar(testId) !== null,
      `tela ${caminho}`,
    );
    await esperar(450);
  };

  const clicar = async (testId: string) => {
    const botao = achar(testId);
    if (!botao) throw new Error(`botão ${testId} não encontrado`);
    await act(async () => {
      botao.click();
    });
  };

  const historico = async (passo: "back" | "forward") => {
    await act(async () => {
      if (passo === "back") globalThis.history.back();
      else globalThis.history.forward();
    });
  };

  const abrirCheckoutERolarAteOFim = async () => {
    globalThis.history.replaceState({ view: "cart" }, "", "/cart");
    await act(async () => {
      raiz?.render(<App />);
    });
    await chegarEm("/cart", "tela-carrinho");

    const main = container?.querySelector<HTMLElement>("main");
    if (!main) throw new Error("sem <main>");
    Object.defineProperty(main, "scrollTop", {
      configurable: true,
      writable: true,
      value: 0,
    });

    await clicar("ir-ao-checkout");
    await chegarEm("/checkout", "tela-checkout");
    main.scrollTop = 900;
    return main;
  };

  it("voltar ao carrinho e tocar em Finalizar compra de novo abre no topo", async () => {
    const main = await abrirCheckoutERolarAteOFim();

    await historico("back");
    await chegarEm("/cart", "tela-carrinho");

    await clicar("ir-ao-checkout");
    await chegarEm("/checkout", "tela-checkout");

    expect(main.scrollTop).toBe(0);
  });

  it("Voltar e Avançar do aparelho devolvem o checkout onde ele estava", async () => {
    const main = await abrirCheckoutERolarAteOFim();

    await historico("back");
    await chegarEm("/cart", "tela-carrinho");
    expect(main.scrollTop).toBe(0);

    await historico("forward");
    await chegarEm("/checkout", "tela-checkout");

    expect(main.scrollTop).toBe(900);
  });

  it("quem entra na conta a partir do checkout volta onde estava", async () => {
    const main = await abrirCheckoutERolarAteOFim();

    await clicar("entrar");
    await chegarEm("/auth", "tela-entrada");

    await clicar("entrou");
    await chegarEm("/checkout", "tela-checkout");

    expect(main.scrollTop).toBe(900);
  });
});
