// @vitest-environment jsdom
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { estadoAuth, estadoTeste, avisoErro, spyCheckoutBack } = vi.hoisted(
  () => ({
    avisoErro: vi.fn(),
    spyCheckoutBack: vi.fn(),
    estadoTeste: {
      restaurarRascunhoNoMount: false,
      ultimoPwaAdminDirty: undefined as boolean | undefined,
    },
    estadoAuth: {
      user: { id: "admin-1" } as { id: string } | null,
      isAdmin: true,
      adminStatus: "admin" as "admin" | "not-admin" | "unknown",
      loading: false,
      isPasswordRecovery: false,
      adminVerificacaoFalhou: false,
      tentarVerificarAdminDeNovo: vi.fn(),
    },
  }),
);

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
    onNavigate,
    setIsAdminDirty,
    setPublicacaoDeProdutoEmAndamento,
    setRascunhoDePedidoPendente,
  }: {
    readonly currentView: string;
    readonly onNavigate: (
      view: string,
      id?: string,
      bypassDirtyCheck?: boolean,
    ) => void;
    readonly setIsAdminDirty: (dirty: boolean) => void;
    readonly setPublicacaoDeProdutoEmAndamento?: (pendente: boolean) => void;
    readonly setRascunhoDePedidoPendente?: (pendente: boolean) => void;
  }) => {
    useEffect(() => {
      if (estadoTeste.restaurarRascunhoNoMount) {
        setIsAdminDirty(true);
      }
    }, [setIsAdminDirty]);

    return (
      <div data-testid="admin-area" data-view={currentView}>
        <button
          type="button"
          data-testid="sujar-formulario"
          onClick={() => setIsAdminDirty(true)}
        >
          Sujar
        </button>
        <button
          type="button"
          data-testid="ligar-publicacao"
          onClick={() => setPublicacaoDeProdutoEmAndamento?.(true)}
        >
          Publicar
        </button>
        <button
          type="button"
          data-testid="ligar-rascunho-pedido"
          onClick={() => setRascunhoDePedidoPendente?.(true)}
        >
          Rascunho pedido
        </button>
        <button
          type="button"
          data-testid="ir-para-pedidos"
          onClick={() => onNavigate("admin-orders")}
        >
          Pedidos
        </button>
        <button
          type="button"
          data-testid="ir-para-vitrine"
          onClick={() => onNavigate("home")}
        >
          Vitrine
        </button>
        <button
          type="button"
          data-testid="ir-para-vitrine-bypass"
          onClick={() => onNavigate("home", undefined, true)}
        >
          Vitrine direto
        </button>
      </div>
    );
  },
}));

vi.mock("@/components/pwa/PWAUpdateGate", () => ({
  PWAUpdateManager: ({
    adminDirty,
  }: {
    readonly currentView: string;
    readonly adminDirty?: boolean;
  }) => {
    estadoTeste.ultimoPwaAdminDirty = adminDirty;
    return null;
  },
}));

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: ({
    onNavigate,
  }: {
    readonly onNavigate: (view: string, id?: string) => void;
  }) => (
    <div data-testid="home">
      <button
        type="button"
        data-testid="ir-para-carrinho"
        onClick={() => onNavigate("cart")}
      >
        Carrinho
      </button>
      <button
        type="button"
        data-testid="ir-para-ajustes"
        onClick={() => onNavigate("admin-settings")}
      >
        Ajustes
      </button>
    </div>
  ),
}));

vi.mock("@/views/customer/CartView", () => ({
  CartView: () => <div data-testid="tela-carrinho" />,
}));

vi.mock("@/views/customer/ProductView", () => ({
  ProductView: () => <div data-testid="tela-produto" />,
}));

vi.mock("@/views/customer/CheckoutView", () => ({
  CheckoutView: ({
    onSetBackOverride,
  }: {
    readonly onSetBackOverride?: (fn: (() => void) | null) => void;
  }) => {
    useEffect(() => {
      onSetBackOverride?.(() => spyCheckoutBack);
      return () => onSetBackOverride?.(null);
    }, [onSetBackOverride]);
    return <div data-testid="tela-checkout" />;
  },
}));

vi.mock("@/views/shared/AuthView", () => ({
  AuthView: () => <div data-testid="tela-login" />,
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
    AlertDialog: ({ open }: { readonly open?: boolean }) => (
      <div data-testid="dialogo-saida" data-open={String(Boolean(open))} />
    ),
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

describe("App — saída/perda de acesso do painel limpa dirty e preserva boot frio (L19b-1)", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    estadoAuth.user = { id: "admin-1" };
    estadoAuth.isAdmin = true;
    estadoAuth.adminStatus = "admin";
    estadoAuth.loading = false;
    estadoAuth.isPasswordRecovery = false;
    estadoAuth.adminVerificacaoFalhou = false;
    estadoAuth.tentarVerificarAdminDeNovo.mockReset();
    estadoTeste.restaurarRascunhoNoMount = false;
    estadoTeste.ultimoPwaAdminDirty = undefined;
    avisoErro.mockClear();
    spyCheckoutBack.mockClear();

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

    // @ts-expect-error bandeira interna do React para o `act`
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    globalThis.history.replaceState(
      { view: "admin-settings" },
      "",
      "/admin-settings",
    );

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

  const assentar = async (voltas = 8) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const renderizar = async () => {
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar();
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

  const dispararBeforeUnload = () => {
    const evento = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(evento);
    return evento.defaultPrevented;
  };

  const dialogoAberto = () =>
    container
      ?.querySelector('[data-testid="dialogo-saida"]')
      ?.getAttribute("data-open") === "true";

  const tela = (testId: string) =>
    container?.querySelector(`[data-testid="${testId}"]`) ?? null;

  const viewAdmin = () => tela("admin-area")?.getAttribute("data-view") ?? null;

  it("boot frio (isAdmin: false -> true) JAMAIS apaga rascunho restaurado pelo filho no mount", async () => {
    estadoAuth.user = { id: "admin-1" };
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "unknown";
    estadoAuth.loading = true;
    estadoTeste.restaurarRascunhoNoMount = true;

    await renderizar();
    expect(tela("admin-area")).toBeNull();
    expect(dispararBeforeUnload()).toBe(false);

    estadoAuth.loading = false;
    estadoAuth.isAdmin = true;
    estadoAuth.adminStatus = "admin";
    await renderizar();

    expect(viewAdmin()).toBe("admin-settings");
    expect(dispararBeforeUnload()).toBe(true);
    expect(estadoTeste.ultimoPwaAdminDirty).toBe(true);

    // Tentativa de navegar para outra aba continua protegida pelo rascunho.
    await clicar("ir-para-pedidos");
    expect(viewAdmin()).toBe("admin-settings");
    expect(dialogoAberto()).toBe(true);
  });

  it("revogação de acesso (isAdmin: true -> false) limpa dirty, publicação, rascunho, pendingNavigation e redireciona para vitrine sem travar", async () => {
    await renderizar();
    expect(viewAdmin()).toBe("admin-settings");

    await clicar("sujar-formulario");
    await clicar("ligar-publicacao");
    await clicar("ligar-rascunho-pedido");
    await clicar("ir-para-pedidos");

    expect(dispararBeforeUnload()).toBe(true);
    expect(dialogoAberto()).toBe(true);
    expect(estadoTeste.ultimoPwaAdminDirty).toBe(true);

    // Cargo revogado: isAdmin passa de true -> false (mesma conta logada).
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "not-admin";
    await renderizar();

    expect(avisoErro).toHaveBeenCalledWith(
      "Acesso restrito a administradores.",
    );
    expect(tela("home")).not.toBeNull();
    expect(tela("admin-area")).toBeNull();
    expect(dialogoAberto()).toBe(false);
    expect(dispararBeforeUnload()).toBe(false);
    expect(estadoTeste.ultimoPwaAdminDirty).toBe(false);

    // Na vitrine, navegar para o carrinho funciona livremente sem bloqueio.
    await clicar("ir-para-carrinho");
    expect(tela("tela-carrinho")).not.toBeNull();
    expect(dialogoAberto()).toBe(false);

    // Se o acesso admin voltar depois, não ressuscita sujeira antiga.
    estadoAuth.isAdmin = true;
    estadoAuth.adminStatus = "admin";
    globalThis.history.replaceState(
      { view: "admin-settings" },
      "",
      "/admin-settings",
    );
    await renderizar();
    await act(async () => {
      globalThis.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "admin-settings" } }),
      );
    });
    await assentar();

    expect(dispararBeforeUnload()).toBe(false);
    expect(estadoTeste.ultimoPwaAdminDirty).toBe(false);
  });

  it("expiração de sessão (SIGNED_OUT: user -> null, isAdmin: true -> false) limpa beforeunload e libera entrada sem travas", async () => {
    await renderizar();
    await clicar("sujar-formulario");
    await clicar("ligar-rascunho-pedido");
    expect(dispararBeforeUnload()).toBe(true);

    estadoAuth.user = null;
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "not-admin";
    await renderizar();

    expect(dispararBeforeUnload()).toBe(false);
    expect(dialogoAberto()).toBe(false);
    expect(estadoTeste.ultimoPwaAdminDirty).toBe(false);
    expect(tela("admin-area")).toBeNull();
  });

  it("AdminAccessDenied expulsa direto para a vitrine na revogação com dirty ativo (bypass no useEffect filho antes do pai)", async () => {
    await renderizar();
    await clicar("sujar-formulario");
    expect(dialogoAberto()).toBe(false);
    expect(dispararBeforeUnload()).toBe(true);

    // Revogação direta enquanto o formulário está sujo e SEM diálogo prévio:
    // o useEffect filho de AdminAccessDenied roda ANTES do useEffect do pai.
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "not-admin";
    await renderizar();

    expect(tela("home")).not.toBeNull();
    expect(tela("admin-area")).toBeNull();
    expect(dialogoAberto()).toBe(false);
    expect(dispararBeforeUnload()).toBe(false);
  });

  it("AdminAccessDenied com falha de verificação ('Voltar à loja') sai mesmo quando havia dirty ativo", async () => {
    await renderizar();
    await clicar("sujar-formulario");
    expect(dispararBeforeUnload()).toBe(true);

    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "unknown";
    estadoAuth.adminVerificacaoFalhou = true;
    estadoAuth.loading = false;
    await renderizar();

    const voltar = Array.from(container?.querySelectorAll("button") ?? []).find(
      (b) => /voltar à loja/i.test(b.textContent ?? ""),
    );
    expect(voltar).toBeDefined();

    await act(async () => {
      voltar?.click();
    });
    await assentar();

    expect(tela("home")).not.toBeNull();
    expect(dialogoAberto()).toBe(false);
    expect(dispararBeforeUnload()).toBe(false);
  });

  it("troca direta de conta admin (admin-1 -> admin-2) zera flags de proteção e diálogo", async () => {
    await renderizar();
    await clicar("sujar-formulario");
    await clicar("ligar-rascunho-pedido");
    await clicar("ir-para-pedidos");
    expect(dispararBeforeUnload()).toBe(true);
    expect(dialogoAberto()).toBe(true);

    estadoAuth.user = { id: "admin-2" };
    await renderizar();

    expect(dispararBeforeUnload()).toBe(false);
    expect(dialogoAberto()).toBe(false);
    expect(estadoTeste.ultimoPwaAdminDirty).toBe(false);

    await clicar("ir-para-pedidos");
    expect(viewAdmin()).toBe("admin-orders");
  });

  it("TOKEN_REFRESHED da mesma conta (novo objeto user com mesmo id) preserva trabalho sujo", async () => {
    await renderizar();
    await clicar("sujar-formulario");
    expect(dispararBeforeUnload()).toBe(true);

    // Novo objeto mantendo o mesmo user.id e isAdmin = true.
    estadoAuth.user = { id: "admin-1" };
    await renderizar();

    expect(dispararBeforeUnload()).toBe(true);
    expect(estadoTeste.ultimoPwaAdminDirty).toBe(true);

    await clicar("ir-para-pedidos");
    expect(viewAdmin()).toBe("admin-settings");
    expect(dialogoAberto()).toBe(true);
  });

  it("saída real do painel para a vitrine mantendo isAdmin=true limpa rascunhoDePedidoPendente órfão", async () => {
    await renderizar();
    await clicar("ligar-rascunho-pedido");
    expect(dispararBeforeUnload()).toBe(true);

    await clicar("ir-para-vitrine");
    expect(tela("home")).not.toBeNull();
    expect(dispararBeforeUnload()).toBe(false);
  });

  it("NÃO zera backOverride do Checkout fora do painel quando auth muda", async () => {
    globalThis.history.replaceState({ view: "checkout" }, "", "/checkout");
    estadoAuth.user = { id: "cliente-1" };
    estadoAuth.isAdmin = false;
    estadoAuth.adminStatus = "not-admin";
    await renderizar();

    expect(tela("tela-checkout")).not.toBeNull();

    // Troca de usuário fora do painel não deve apagar o backOverride do checkout.
    estadoAuth.user = { id: "cliente-2" };
    await renderizar();

    await act(async () => {
      globalThis.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "cart" } }),
      );
    });
    await assentar();

    expect(spyCheckoutBack).toHaveBeenCalledTimes(1);
  });
});
