// @vitest-environment jsdom
//
// Peça 5 do TREM 8 — Testes de regressão no <App /> real para:
// - Achado 3: `handlePopState` repõe o estado espelho limpo da entrada atual
//   (nunca `globalThis.history.state` da página anterior) usando
//   `caminhoDaHomeRef.current()` nos dois blocos (dirty e trava de transição).
// - Achado 4: duplo clique síncrono ou durante `animate-out` em "Descartar e
//   Sair" é consumido uma única vez (`descarteConsumidoRef`) sem disparar
//   `history.back()` 2x nem descartar a tela destino; também limpa
//   `bloquearSaidaDoFormularioRef` no ramo de navegação normal.
// - Achado 5: tocar na aba ativa ou `popstate` em `syncWithUrl` cancela o
//   preload pendente (atualizando `latestTargetViewRef` e limpando
//   `loaderTimeoutRef`/`safetyTimeoutRef`), preservando o fluxo >800ms em 3G.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prova = vi.hoisted(() => {
  const estado = {
    chunkPendente: null as Promise<void> | null,
    manterBotaoMontadoAoFechar: false,
    aboutStoreMontagens: 0,
    descartarRascunhoDeTexto: vi.fn(),
    descartarRascunhoDoProduto: vi.fn(),
    produtos: [{ id: "prod-antigo" }],
    segurarViewTransition: false,
    atualizarAntesDeSegurarFim: false,
    liberarViewTransition: null as (() => void) | null,
  };
  (
    document as unknown as {
      startViewTransition: (atualizar: () => void) => unknown;
    }
  ).startViewTransition = (atualizar: () => void) => {
    if (!estado.segurarViewTransition) {
      const terminou = new Promise<void>((resolver) => {
        setTimeout(() => {
          atualizar();
          resolver();
        }, 0);
      });
      return { ready: terminou, finished: terminou, skip: () => {} };
    }
    const terminou = new Promise<void>((resolver) => {
      if (estado.atualizarAntesDeSegurarFim) {
        estado.atualizarAntesDeSegurarFim = false;
        setTimeout(() => {
          atualizar();
        }, 0);
        estado.liberarViewTransition = resolver;
      } else {
        estado.liberarViewTransition = () => {
          atualizar();
          resolver();
        };
      }
    });
    return { ready: terminou, finished: terminou, skip: () => {} };
  };
  return estado;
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

vi.mock("@/lib/rascunho-de-texto", async (importarOriginal) => {
  const original =
    await importarOriginal<typeof import("@/lib/rascunho-de-texto")>();
  return {
    ...original,
    descartarRascunhoDeTexto: (...args: unknown[]) => {
      prova.descartarRascunhoDeTexto(...args);
      return (original.descartarRascunhoDeTexto as (...a: unknown[]) => void)(
        ...args,
      );
    },
  };
});

vi.mock("@/lib/rascunho-do-produto", async (importarOriginal) => {
  const original =
    await importarOriginal<typeof import("@/lib/rascunho-do-produto")>();
  return {
    ...original,
    descartarRascunhoDoProduto: (...args: unknown[]) => {
      prova.descartarRascunhoDoProduto(...args);
      return (original.descartarRascunhoDoProduto as (...a: unknown[]) => void)(
        ...args,
      );
    },
  };
});

vi.mock("@/components/layouts/AdminAreaGate", async () => {
  const React = await import("react");
  function AboutStoreStub() {
    React.useEffect(() => {
      prova.aboutStoreMontagens += 1;
    }, []);
    return <div data-testid="about-store-stub" />;
  }
  return {
    AdminAreaGate: ({
      currentView,
      selectedProductId,
      onNavigate,
      setIsAdminDirty,
      descarteDaTela,
    }: {
      readonly currentView: string;
      readonly selectedProductId?: string | null;
      readonly onNavigate: (view: string, id?: string) => void;
      readonly setIsAdminDirty: (dirty: boolean) => void;
      readonly descarteDaTela?: ReadonlyMap<string, number>;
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
          Sujar
        </button>
        <button
          type="button"
          data-testid="ir-orders"
          onClick={() => onNavigate("admin-orders")}
        >
          Pedidos
        </button>
        <button
          type="button"
          data-testid="ir-settings"
          onClick={() => onNavigate("admin-settings")}
        >
          Ajustes
        </button>
        <button
          type="button"
          data-testid="ir-about-store"
          onClick={() => onNavigate("admin-about-store")}
        >
          Minha loja
        </button>
        {currentView === "admin-about-store" && (
          <AboutStoreStub key={descarteDaTela?.get("admin-about-store") ?? 0} />
        )}
      </div>
    ),
  };
});

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: ({
    onNavigate,
    onProductClick,
  }: {
    readonly onNavigate?: (view: string) => void;
    readonly onProductClick?: (id: string) => void;
  }) => (
    <div data-testid="home">
      <button
        type="button"
        data-testid="home-abrir-produto"
        onClick={() => onProductClick?.("prod-antigo")}
      >
        Produto
      </button>
      <button
        type="button"
        data-testid="home-ir-notificacoes"
        onClick={() => onNavigate?.("notifications")}
      >
        Notificações
      </button>
      <button
        type="button"
        data-testid="home-tocar-aba-ativa"
        onClick={() => onNavigate?.("home")}
      >
        Início
      </button>
    </div>
  ),
}));

vi.mock("@/views/customer/NotificationsView", () => ({
  NotificationsView: () => <div data-testid="tela-notificacoes" />,
}));

vi.mock("@/views/customer/CartView", () => ({
  CartView: () => <div data-testid="tela-carrinho" />,
}));

vi.mock("@/views/customer/ProductView", () => ({
  ProductView: ({
    product,
    onNavigate,
  }: {
    readonly product: { id: string };
    readonly onNavigate?: (view: string) => void;
  }) => (
    <div data-testid="tela-produto" data-id={product.id}>
      <button
        type="button"
        data-testid="produto-ir-novo-produto"
        onClick={() => onNavigate?.("admin-product-form")}
      >
        Ir para form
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

// Simula o `unmountSuspended` do Radix Dialog/Presence: quando
// `manterBotaoMontadoAoFechar` está ligado, os botões ficam no DOM mesmo após
// `open` ir para `false` durante o `animate-out`.
vi.mock("@/components/ui/alert-dialog", async () => {
  const React = await import("react");
  type MudarAberto = (aberto: boolean) => void;
  const ContextoDoDialogo = React.createContext<MudarAberto>(() => {});
  function AlertDialog({
    children,
    open,
    onOpenChange,
  }: {
    readonly children?: unknown;
    readonly open?: boolean;
    readonly onOpenChange?: MudarAberto;
  }) {
    const [jaAbriu, setJaAbriu] = React.useState(false);
    React.useEffect(() => {
      if (open) setJaAbriu(true);
    }, [open]);
    if (!open && !(prova.manterBotaoMontadoAoFechar && jaAbriu)) return null;
    return React.createElement(
      ContextoDoDialogo.Provider,
      { value: onOpenChange ?? (() => {}) },
      children as React.ReactNode,
    );
  }
  function BotaoDoDialogo({
    children,
    onClick,
  }: {
    readonly children?: unknown;
    readonly onClick?: () => void;
  }) {
    return (
      <ContextoDoDialogo.Consumer>
        {(mudarAberto) => (
          <button
            type="button"
            onClick={() => {
              onClick?.();
              mudarAberto(false);
            }}
          >
            {children as React.ReactNode}
          </button>
        )}
      </ContextoDoDialogo.Consumer>
    );
  }
  const passaFilhos = ({ children }: { readonly children?: unknown }) => (
    <>{children as React.ReactNode}</>
  );
  const nada = () => null;
  return {
    AlertDialog,
    AlertDialogAction: BotaoDoDialogo,
    AlertDialogCancel: BotaoDoDialogo,
    AlertDialogContent: passaFilhos,
    AlertDialogDescription: nada,
    AlertDialogFooter: passaFilhos,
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
const mockUser = { id: "lojista-1" };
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
  useProducts: () => ({ products: prova.produtos, loading: false }),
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
    prefetchViewPromise: () => prova.chunkPendente ?? Promise.resolve(),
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
      rpc: () => Promise.resolve({ data: true, error: null }),
      functions: { invoke: () => Promise.resolve({ data: {}, error: null }) },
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

describe("App: state mirror no popstate, idempotência de Descartar e Sair e cancelamento de preload", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    prova.chunkPendente = null;
    prova.manterBotaoMontadoAoFechar = false;
    prova.aboutStoreMontagens = 0;
    prova.segurarViewTransition = false;
    prova.atualizarAntesDeSegurarFim = false;
    prova.liberarViewTransition = null;
    prova.descartarRascunhoDeTexto.mockReset();
    prova.descartarRascunhoDoProduto.mockReset();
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

  const assentar = async (voltas = 8) => {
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

  const montar = async (pronto: () => boolean) => {
    await act(async () => {
      raiz?.render(<App />);
    });
    await esperarAte(pronto);
    await assentar();
  };

  const clicar = async (testid: string) => {
    const botao = container?.querySelector<HTMLElement>(
      `[data-testid="${testid}"]`,
    );
    if (!botao)
      throw new Error(`Botão [data-testid="${testid}"] não encontrado`);
    await act(async () => {
      botao.click();
    });
    await assentar();
  };

  const acharBotaoPorTexto = (texto: string) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === texto,
    );

  const areaAdmin = () =>
    container?.querySelector<HTMLElement>('[data-testid="admin-area"]');

  it("Achado 3 (dirty): popstate bloqueado repõe o state espelho da tela atual e NÃO grava o state da página anterior", async () => {
    globalThis.history.replaceState({ view: "home" }, "", "/");
    await montar(
      () => container?.querySelector('[data-testid="home"]') !== null,
    );

    await clicar("home-abrir-produto");
    await esperarAte(
      () => container?.querySelector('[data-testid="tela-produto"]') !== null,
    );
    await clicar("produto-ir-novo-produto");
    await esperarAte(() => areaAdmin()?.dataset.view === "admin-product-form");

    // Suja o formulário do novo produto (sem id).
    await clicar("sujar-formulario");

    // Simula o navegador recuando para `/product-detail?id=prod-antigo` (onde
    // `history.state` já passa a ser o do produto anterior).
    await act(async () => {
      globalThis.history.replaceState(
        {
          view: "product-detail",
          id: "prod-antigo",
          from: "home",
          modal: "vazado",
        },
        "",
        "/product-detail?id=prod-antigo",
      );
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: globalThis.history.state,
        }),
      );
    });
    await assentar();

    // A URL voltou para `/admin-product-form` e o state NÃO pode ter sido
    // contaminado pelo `id: "prod-antigo"` nem `view: "product-detail"` nem `modal`.
    expect(globalThis.location.pathname).toBe("/admin-product-form");
    expect(globalThis.history.state).toMatchObject({
      view: "admin-product-form",
      from: "product-detail",
    });
    expect(globalThis.history.state?.id).toBeUndefined();
    expect(globalThis.history.state?.modal).toBeUndefined();
  });

  it("Achado 3 (trava de transição): popstate bloqueado em home com categoria usa caminhoDaHomeRef e espelho limpo", async () => {
    globalThis.history.replaceState(
      { view: "home", trap: true },
      "",
      "/?category=Tenis",
    );
    await montar(
      () => container?.querySelector('[data-testid="home"]') !== null,
    );

    // Inicia navegação cujo chunk não resolve ainda -> trava `isTransitioningRef`.
    prova.chunkPendente = new Promise<void>(() => {});
    await act(async () => {
      container
        ?.querySelector<HTMLElement>('[data-testid="home-ir-notificacoes"]')
        ?.click();
    });
    await assentar(2);

    // Simula popstate para uma entrada anterior com `isBase` e `modal`.
    await act(async () => {
      globalThis.history.replaceState(
        { view: "auth", isBase: true, modal: "antigo" },
        "",
        "/auth",
      );
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: globalThis.history.state,
        }),
      );
    });
    await assentar(2);

    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/?category=Tenis",
    );
    expect(globalThis.history.state).toMatchObject({ view: "home" });
    expect(globalThis.history.state?.isBase).toBeUndefined();
    expect(globalThis.history.state?.modal).toBeUndefined();
  });

  it("Achado 4a (duplo clique síncrono viaPopstate): history.back() é chamado só 1 vez", async () => {
    globalThis.history.replaceState(
      { view: "admin-orders" },
      "",
      "/admin-orders",
    );
    globalThis.history.pushState(
      { view: "admin-settings", from: "admin-orders" },
      "",
      "/admin-settings",
    );
    await montar(() => areaAdmin()?.dataset.view === "admin-settings");
    await clicar("sujar-formulario");

    await act(async () => {
      window.history.back();
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "admin-orders" } }),
      );
    });
    await esperarAte(
      () => acharBotaoPorTexto("Descartar e Sair") !== undefined,
    );

    const backSpy = vi
      .spyOn(globalThis.history, "back")
      .mockImplementation(() => {});
    const btn = acharBotaoPorTexto("Descartar e Sair");
    expect(btn).toBeDefined();

    // Duplo clique síncrono no mesmo render.
    await act(async () => {
      btn?.click();
      btn?.click();
    });
    await assentar();

    expect(backSpy).toHaveBeenCalledTimes(1);
  });

  it("Achado 4b (clique durante animate-out): 2º clique NÃO descarta a tela destino", async () => {
    prova.manterBotaoMontadoAoFechar = true;
    globalThis.history.replaceState(
      { view: "admin-settings" },
      "",
      "/admin-settings",
    );
    await montar(() => areaAdmin()?.dataset.view === "admin-settings");
    await clicar("sujar-formulario");

    // Tenta ir para `admin-about-store` -> abre diálogo em `admin-settings`.
    await clicar("ir-about-store");
    await esperarAte(
      () => acharBotaoPorTexto("Descartar e Sair") !== undefined,
    );

    const btn1 = acharBotaoPorTexto("Descartar e Sair");
    expect(btn1).toBeDefined();

    // 1º clique: descarta `admin-settings` e navega para `admin-about-store`.
    await act(async () => {
      btn1?.click();
    });
    await esperarAte(() => areaAdmin()?.dataset.view === "admin-about-store");
    await assentar();

    expect(prova.descartarRascunhoDeTexto).toHaveBeenCalledTimes(1);
    expect(prova.descartarRascunhoDeTexto).toHaveBeenCalledWith(
      "politica-de-devolucao",
      "lojista-1",
    );
    const montagensAntesDoSegundoClique = prova.aboutStoreMontagens;

    // Durante os 200ms de `animate-out`, o botão ainda está no DOM. O 2º clique
    // NÃO pode rodar descartarRascunhoDeTexto("sobre-a-loja") nem remontar a
    // tela destino!
    const btn2 = acharBotaoPorTexto("Descartar e Sair");
    expect(btn2).toBeDefined();
    await act(async () => {
      btn2?.click();
    });
    await assentar();

    expect(prova.descartarRascunhoDeTexto).toHaveBeenCalledTimes(1);
    expect(prova.aboutStoreMontagens).toBe(montagensAntesDoSegundoClique);
  });

  it("Achado 5a: tocar na aba ativa cancela preload pendente e chunk antigo não puxa o usuário", async () => {
    globalThis.history.replaceState({ view: "home" }, "", "/");
    await montar(
      () => container?.querySelector('[data-testid="home"]') !== null,
    );

    let liberarChunk = () => {};
    prova.chunkPendente = new Promise<void>((resolver) => {
      liberarChunk = resolver;
    });

    // Inicia navegação para `notifications` cujo chunk ainda não chegou.
    await act(async () => {
      container
        ?.querySelector<HTMLElement>('[data-testid="home-ir-notificacoes"]')
        ?.click();
    });
    await assentar(2);
    expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();

    // Usuário desiste e toca na aba ativa (`home`).
    await clicar("home-tocar-aba-ativa");

    // Chunk antigo de `notifications` finalmente resolve.
    await act(async () => {
      liberarChunk();
    });
    await assentar(4);

    expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();
    expect(
      container?.querySelector('[data-testid="tela-notificacoes"]'),
    ).toBeNull();
    expect(globalThis.location.pathname).toBe("/");
  });

  it("Achado 5b: popstate em syncWithUrl na mesma view cancela preload pendente", async () => {
    globalThis.history.replaceState({ view: "home" }, "", "/");
    await montar(
      () => container?.querySelector('[data-testid="home"]') !== null,
    );

    let liberarChunk = () => {};
    prova.chunkPendente = new Promise<void>((resolver) => {
      liberarChunk = resolver;
    });

    await act(async () => {
      container
        ?.querySelector<HTMLElement>('[data-testid="home-ir-notificacoes"]')
        ?.click();
    });

    // Passa dos 800ms do safetyTimeout (3G lento): a trava de transição solta,
    // mas o chunk ainda está baixando.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 850));
    });

    // Popstate que cai na própria home (mesma view) antes do chunk resolver.
    await act(async () => {
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "home" } }),
      );
    });
    await assentar(2);

    await act(async () => {
      liberarChunk();
    });
    await assentar(4);

    expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();
    expect(
      container?.querySelector('[data-testid="tela-notificacoes"]'),
    ).toBeNull();
    expect(globalThis.location.pathname).toBe("/");
  });

  it("Achado 5 controle (3G >800ms): chunk que resolve após 800ms sem cancelamento ainda navega normalmente", async () => {
    globalThis.history.replaceState({ view: "home" }, "", "/");
    await montar(
      () => container?.querySelector('[data-testid="home"]') !== null,
    );

    let liberarChunk = () => {};
    prova.chunkPendente = new Promise<void>((resolver) => {
      liberarChunk = resolver;
    });

    await act(async () => {
      container
        ?.querySelector<HTMLElement>('[data-testid="home-ir-notificacoes"]')
        ?.click();
    });

    // Passa dos 800ms do safetyTimeoutRef (ex: rede 3G lenta).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 900));
    });

    await act(async () => {
      liberarChunk();
    });
    await esperarAte(
      () =>
        container?.querySelector('[data-testid="tela-notificacoes"]') !== null,
    );

    expect(globalThis.location.pathname).toBe("/notifications");
  });

  it("Achado 3 (View Transition): 2º popstate durante volta do produto não re-injeta id no state da Home", async () => {
    globalThis.history.replaceState({ view: "home", trap: true }, "", "/");
    globalThis.history.pushState(
      { view: "product-detail", id: "prod-antigo", from: "home" },
      "",
      "/product-detail?id=prod-antigo",
    );
    await montar(
      () => container?.querySelector('[data-testid="tela-produto"]') !== null,
    );

    // View Transition em voo: `setCurrentView("home")` roda no próximo tick,
    // enquanto `onFinished` (que zera `selectedProductId` e `isTransitioningRef`)
    // permanece pendente.
    prova.segurarViewTransition = true;
    prova.atualizarAntesDeSegurarFim = true;

    await act(async () => {
      globalThis.history.replaceState({ view: "home", trap: true }, "", "/");
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "home", trap: true } }),
      );
    });
    await esperarAte(
      () => container?.querySelector('[data-testid="home"]') !== null,
      { passoMs: 0 },
    );

    // 2º popstate enquanto `currentViewRef` já é `"home"`, mas
    // `selectedProductIdRef` ainda guarda `"prod-antigo"` e `isTransitioningRef`
    // ainda é `true`.
    await act(async () => {
      globalThis.history.replaceState(
        { view: "product-detail", id: "prod-antigo" },
        "",
        "/product-detail?id=prod-antigo",
      );
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { view: "product-detail", id: "prod-antigo" },
        }),
      );
    });
    await assentar(2);

    expect(globalThis.location.pathname).toBe("/");
    expect(globalThis.history.state).toMatchObject({ view: "home" });
    expect(globalThis.history.state?.id).toBeUndefined();

    await act(async () => {
      prova.liberarViewTransition?.();
    });
    await assentar();
  });

  it("Achado 3 (View Transition): reporEntradaAtual não mistura espelho de outra view quando view diverge", async () => {
    globalThis.history.replaceState({ view: "home", trap: true }, "", "/");
    globalThis.history.pushState(
      { view: "product-detail", id: "prod-antigo", from: "home" },
      "",
      "/product-detail?id=prod-antigo",
    );
    await montar(
      () => container?.querySelector('[data-testid="tela-produto"]') !== null,
    );

    // View Transition pendente ANTES de `atualizar()` rodar: `syncWithUrl` já
    // atualizou `estadoAtualDoHistoricoRef` para `{ view: "home", trap: true }`,
    // mas `currentViewRef.current` ainda é `"product-detail"`.
    prova.segurarViewTransition = true;
    prova.atualizarAntesDeSegurarFim = false;

    await act(async () => {
      globalThis.history.replaceState({ view: "home", trap: true }, "", "/");
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "home", trap: true } }),
      );
    });
    await assentar(2);

    // 2º popstate bloqueado enquanto `currentViewRef` ainda é `"product-detail"`.
    await act(async () => {
      globalThis.history.replaceState({ view: "home", trap: true }, "", "/");
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "home", trap: true } }),
      );
    });
    await assentar(2);

    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/product-detail?id=prod-antigo",
    );
    expect(globalThis.history.state).toMatchObject({
      view: "product-detail",
      id: "prod-antigo",
    });
    expect(globalThis.history.state?.trap).toBeUndefined();

    await act(async () => {
      prova.liberarViewTransition?.();
    });
    await assentar();
  });

  it("Achado 4c: 2º descarte legítimo consecutivo na mesma sessão funciona normalmente", async () => {
    globalThis.history.replaceState(
      { view: "admin-settings" },
      "",
      "/admin-settings",
    );
    await montar(() => areaAdmin()?.dataset.view === "admin-settings");
    await clicar("sujar-formulario");

    await clicar("ir-about-store");
    await esperarAte(
      () => acharBotaoPorTexto("Descartar e Sair") !== undefined,
    );
    await act(async () => {
      acharBotaoPorTexto("Descartar e Sair")?.click();
    });
    await esperarAte(() => areaAdmin()?.dataset.view === "admin-about-store");
    await assentar();

    expect(prova.descartarRascunhoDeTexto).toHaveBeenCalledTimes(1);
    expect(prova.descartarRascunhoDeTexto).toHaveBeenLastCalledWith(
      "politica-de-devolucao",
      "lojista-1",
    );

    // Abre um 2º formulário sujo e confirma um 2º descarte legítimo.
    await clicar("sujar-formulario");
    await clicar("ir-orders");
    await esperarAte(
      () => acharBotaoPorTexto("Descartar e Sair") !== undefined,
    );
    await act(async () => {
      acharBotaoPorTexto("Descartar e Sair")?.click();
    });
    await esperarAte(() => areaAdmin()?.dataset.view === "admin-orders");
    await assentar();

    expect(prova.descartarRascunhoDeTexto).toHaveBeenCalledTimes(2);
    expect(prova.descartarRascunhoDeTexto).toHaveBeenLastCalledWith(
      "sobre-a-loja",
      "lojista-1",
    );
  });
});
