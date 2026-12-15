// @vitest-environment jsdom
//
// Cliente LOGADA tocava "Desistir de uma compra" em "Sobre a loja" e caía no
// formulário de quem comprou SEM conta: a busca do banco só olha pedidos sem
// conta, o pedido dela ficava solto e a lojista via "Pedido não localizado".
// A folha agora destaca o caminho para "Meus pedidos", sem tirar o formulário
// (CDC art. 49: nenhum caminho de desistência pode sumir).
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  user: null as { id: string } | null,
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
vi.mock("@/views/customer/ProfileView", () => ({
  ProfileView: () => <div data-testid="perfil" />,
}));
vi.mock("@/views/customer/CartView", () => ({
  CartView: () => <div data-testid="meus-pedidos" />,
}));

vi.mock("@/components/desktop/CabecalhoCliente", () => ({
  CabecalhoCliente: ({ children }: { readonly children?: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/components/ui/custom/Header", () => ({
  Header: ({
    showBackButton,
    onBack,
  }: {
    readonly showBackButton?: boolean;
    readonly onBack?: () => void;
  }) =>
    showBackButton ? (
      <button type="button" data-testid="seta-voltar" onClick={onBack}>
        Voltar
      </button>
    ) : null,
}));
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
  useStore: () => ({ config: { whatsappNumber: "" } }),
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
  useAuth: () => ({
    user: sessao.user,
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

describe("Sobre a loja: desistir da compra com a conta aberta", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    sessao.user = null;
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("localStorage", dubleDeArmazem());
    vi.stubGlobal("sessionStorage", dubleDeArmazem());
    vi.stubGlobal("IntersectionObserver", ObservadorDeInterseccao);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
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
    document.body.innerHTML = "";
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

  // Espera o app assentar até a condição valer (pedaços `lazy` e histórico).
  const ate = async (condicao: () => boolean) => {
    for (let i = 0; i < 100 && !condicao(); i++) {
      await assentar(1);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    if (!condicao()) {
      throw new Error(
        `Tela não chegou: ${document.body.innerHTML.slice(0, 2000)}`,
      );
    }
  };

  const folha = () => document.querySelector<HTMLElement>('[role="dialog"]');

  const botao = (onde: ParentNode | null, texto: string) =>
    Array.from(onde?.querySelectorAll("button") ?? []).find((b) =>
      (b.textContent ?? "").includes(texto),
    );

  const abrirFolhaPelaSobre = async () => {
    globalThis.history.replaceState({ view: "profile" }, "", "/profile");
    globalThis.history.pushState(
      { view: "about-store", from: "profile" },
      "",
      "/about-store",
    );
    await act(async () => {
      raiz?.render(<App />);
    });
    await ate(() => botao(container, "Desistir de uma compra") !== undefined);
    const entradas = globalThis.history.length;
    await act(async () => {
      botao(container, "Desistir de uma compra")!.click();
      await import("@/components/devolucao/DesistirDaCompraSheet");
    });
    await ate(() => folha() !== null);
    return entradas;
  };

  const formularioInteiro = () => {
    const dialogo = folha()!;
    expect(dialogo.querySelectorAll("form input")).toHaveLength(2);
    expect(dialogo.querySelector("form textarea")).not.toBeNull();
    expect(botao(dialogo, "Enviar pedido de desistência")?.disabled).toBe(
      false,
    );
  };

  it("logada: destaca o caminho de Meus pedidos antes do formulário, que continua inteiro", async () => {
    sessao.user = { id: "cliente-1" };
    await abrirFolhaPelaSobre();

    const texto = folha()!.textContent ?? "";
    expect(texto).toContain("Comprou entrando na sua conta?");
    expect(texto).toContain("Se o botão não aparecer lá");
    expect(botao(folha(), "Ir para Meus pedidos")).toBeDefined();
    expect(texto.indexOf("Ir para Meus pedidos")).toBeLessThan(
      texto.indexOf("Número do pedido"),
    );
    formularioInteiro();
  });

  it("logada: o botão leva a Meus pedidos sem deixar uma cópia da Sobre no Voltar", async () => {
    sessao.user = { id: "cliente-1" };
    const entradas = await abrirFolhaPelaSobre();

    await act(async () => {
      botao(folha(), "Ir para Meus pedidos")!.click();
    });
    await ate(
      () => globalThis.location.pathname === "/orders" && folha() === null,
    );
    await assentar(20);
    // A entrada da folha é trocada por /orders: não sobra entrada a mais.
    expect(globalThis.history.length).toBe(entradas + 1);
    expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();

    await act(async () => {
      globalThis.history.back();
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    await assentar(20);
    expect(globalThis.location.pathname).toBe("/about-store");

    await act(async () => {
      globalThis.history.back();
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    await assentar(20);
    expect(globalThis.location.pathname).toBe("/profile");
  });

  it("sem conta: nenhum desvio, só o formulário", async () => {
    await abrirFolhaPelaSobre();

    expect(folha()!.textContent).not.toContain("Meus pedidos");
    formularioInteiro();
  });
});
