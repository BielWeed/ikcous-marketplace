// @vitest-environment jsdom
//
// Regressão (Lote 360 #1): com formulário sujo no painel, o 1º Voltar físico
// abre "Alterações Não Salvas"; o 2º Voltar com o aviso JÁ aberto não pode
// sobrescrever o destino pendente nem manter o diálogo travado — precisa fechar
// o aviso (equivale a "Permanecer") mantendo a URL e o formulário.
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USUARIO_ADMIN_ID = "36000001-0001-4000-8000-000000000001";
const PRODUTO_ID = "36000001-0002-4000-8000-000000000002";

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

vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: ({
    currentView,
    selectedProductId,
    onNavigate,
    setIsAdminDirty,
  }: {
    readonly currentView: string;
    readonly selectedProductId?: string | null;
    readonly onNavigate: (view: string, id?: string) => void;
    readonly setIsAdminDirty: (dirty: boolean) => void;
  }) => (
    <div
      data-testid="admin-area"
      data-view={currentView}
      data-id={selectedProductId ?? ""}
    >
      <div className="active-scroll-container" />
      <button
        type="button"
        data-testid="sujar-formulario"
        onClick={() => setIsAdminDirty(true)}
      >
        Editar
      </button>
      <button
        type="button"
        data-testid="tocar-clientes"
        onClick={() => onNavigate("admin-customers")}
      >
        Clientes
      </button>
    </div>
  ),
}));

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: () => <div data-testid="home" />,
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

const dialogo = vi.hoisted(() => ({
  fechar: null as null | ((aberto: boolean) => void),
}));
vi.mock("@/components/ui/alert-dialog", () => {
  const Caixa = ({ children }: { readonly children?: ReactNode }) => (
    <div>{children}</div>
  );
  return {
    AlertDialog: ({
      open,
      onOpenChange,
      children,
    }: {
      readonly open?: boolean;
      readonly onOpenChange?: (aberto: boolean) => void;
      readonly children?: ReactNode;
    }) => {
      dialogo.fechar = onOpenChange ?? null;
      return open ? (
        <div data-testid="dialogo-de-descarte">{children}</div>
      ) : null;
    },
    AlertDialogAction: ({
      onClick,
      children,
    }: {
      readonly onClick?: () => void;
      readonly children?: ReactNode;
    }) => (
      <button type="button" data-testid="descartar-e-sair" onClick={onClick}>
        {children}
      </button>
    ),
    AlertDialogCancel: ({ children }: { readonly children?: ReactNode }) => (
      <button
        type="button"
        data-testid="permanecer"
        onClick={() => dialogo.fechar?.(false)}
      >
        {children}
      </button>
    ),
    AlertDialogContent: Caixa,
    AlertDialogDescription: Caixa,
    AlertDialogFooter: Caixa,
    AlertDialogHeader: Caixa,
    AlertDialogTitle: Caixa,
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
const mockUser = { id: USUARIO_ADMIN_ID };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mockUser,
    isAdmin: true,
    adminStatus: "admin",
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
  consulta.maybeSingle = () => Promise.resolve({ data: null, error: null });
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

describe("App — botão Voltar com o aviso Alterações Não Salvas já aberto", () => {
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
  });

  const assentar = async (voltas = 10) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const esperarAte = async (
    condicao: () => boolean,
    { timeoutMs = 10000, passoMs = 10 } = {},
  ) => {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > timeoutMs) {
        throw new Error(
          `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
        );
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, passoMs));
      });
    }
  };

  const areaAdmin = () =>
    container?.querySelector<HTMLDivElement>('[data-testid="admin-area"]') ??
    null;
  const view = () => areaAdmin()?.getAttribute("data-view");
  const dialogoAberto = () =>
    container?.querySelector('[data-testid="dialogo-de-descarte"]') != null;
  const rota = () => globalThis.location.pathname + globalThis.location.search;

  const abrirNaPilha = async (
    pilha: ReadonlyArray<{ caminho: string; estado: Record<string, unknown> }>,
  ) => {
    pilha.forEach(({ caminho, estado }, i) => {
      if (i === 0) globalThis.history.replaceState(estado, "", caminho);
      else globalThis.history.pushState(estado, "", caminho);
    });
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
    await esperarAte(() => areaAdmin() !== null);
  };

  const clicar = async (testId: string) => {
    const botao = container?.querySelector<HTMLButtonElement>(
      `[data-testid="${testId}"]`,
    );
    if (!botao) throw new Error(`botão ${testId} não encontrado`);
    await act(async () => {
      botao.click();
    });
    await assentar();
  };

  const voltarDoAparelho = async () => {
    await act(async () => {
      globalThis.history.back();
    });
    await assentar(20);
  };

  const BASE = {
    caminho: "/admin-settings",
    estado: { view: "admin-settings" },
  };
  const PEDIDOS = {
    caminho: "/admin-orders",
    estado: { view: "admin-orders", from: "admin-settings" },
  };
  const FORMULARIO = {
    caminho: `/admin-product-form?id=${PRODUTO_ID}`,
    estado: {
      view: "admin-product-form",
      id: PRODUTO_ID,
      from: "admin-orders",
    },
  };

  it("2º Voltar com o aviso aberto fecha o diálogo (equivale a Permanecer) e um 3º Voltar pergunta de novo", async () => {
    await abrirNaPilha([BASE, PEDIDOS, FORMULARIO]);
    await clicar("sujar-formulario");

    // 1º Voltar: abre o aviso.
    await voltarDoAparelho();
    expect(dialogoAberto()).toBe(true);
    expect(view()).toBe("admin-product-form");
    expect(rota()).toBe(`/admin-product-form?id=${PRODUTO_ID}`);

    // 2º Voltar: fecha só o aviso e mantém o formulário na mesma URL.
    await voltarDoAparelho();
    expect(dialogoAberto()).toBe(false);
    expect(view()).toBe("admin-product-form");
    expect(rota()).toBe(`/admin-product-form?id=${PRODUTO_ID}`);

    // 3º Voltar: a guarda continua ativa e pergunta de novo; descartar vai ao
    // destino original (Pedidos) sem duplicar entradas.
    await voltarDoAparelho();
    expect(dialogoAberto()).toBe(true);
    await clicar("descartar-e-sair");
    await esperarAte(() => view() === "admin-orders");
    expect(dialogoAberto()).toBe(false);
    expect(rota()).toBe("/admin-orders");

    await voltarDoAparelho();
    expect(view()).toBe("admin-settings");
  });

  it("aviso aberto por toque em aba + Voltar físico fecha o aviso sem sobrescrever nem navegar", async () => {
    await abrirNaPilha([BASE, PEDIDOS, FORMULARIO]);
    await clicar("sujar-formulario");

    await clicar("tocar-clientes");
    expect(dialogoAberto()).toBe(true);
    expect(view()).toBe("admin-product-form");

    // Voltar físico fecha o aviso (não troca o destino para Pedidos nem trava aberto).
    await voltarDoAparelho();
    expect(dialogoAberto()).toBe(false);
    expect(view()).toBe("admin-product-form");
    expect(rota()).toBe(`/admin-product-form?id=${PRODUTO_ID}`);

    // Novo toque na aba reabre o aviso e descartar leva à aba tocada.
    await clicar("tocar-clientes");
    expect(dialogoAberto()).toBe(true);
    await clicar("descartar-e-sair");
    await esperarAte(() => view() === "admin-customers");
    expect(rota()).toBe("/admin-customers");
  });
});
