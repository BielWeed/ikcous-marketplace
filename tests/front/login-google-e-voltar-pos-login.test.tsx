// @vitest-environment jsdom
//
// Regressão dos achados #1 e #3 do login + Voltar do celular:
//   1. Retorno do login com Google a partir do Carrinho ou Checkout não pode
//      perder o destino (cair em /profile) quando `getSession()` popula `user`
//      antes de o chunk lazy de `AuthView` montar — e o botão/gesto Voltar do
//      celular não pode sair da loja de volta para o endereço externo anterior.
//   2. Voltar físico/gesto do celular após entrar na conta a partir do
//      Carrinho ou Checkout não pode ficar morto no 1º toque (precisa pular a
//      cópia deixada pelo login; em link direto, leva à vitrine sem sair da
//      loja).
//   3. Controle e segurança: login comum pela aba Perfil continua igual, e
//      destino pós-login só pode ser tela interna da loja (nunca endereço de
//      fora nem painel pelo Google).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface SessaoFalsa {
  access_token: string;
  user: { id: string; email?: string; identities?: { provider: string }[] };
}

type OuvinteAuth = (
  event: string,
  session: SessaoFalsa | null,
) => void | Promise<void>;

const { controle, ITENS_NO_CARRINHO } = vi.hoisted(() => ({
  controle: {
    suspenderAuthView: false,
    promessaAuthView: null as Promise<void> | null,
    authViewMontou: false,
    sessaoAtual: null as SessaoFalsa | null,
    getSessionPendente: null as Promise<{
      data: { session: SessaoFalsa | null };
      error: null;
    }> | null,
    aoMudarAuth: null as OuvinteAuth | null,
    lerAuth: null as
      | (() => {
          user: { id: string } | null;
          restaurarDestinoGoogle?: () => void;
        })
      | null,
  },
  ITENS_NO_CARRINHO: [{ id: "produto-A", quantity: 1 }],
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
  return { motion, AnimatePresence, useReducedMotion: () => true };
});

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://falso.supabase.co",
  lerChaveSupabase: () => "chave-publica-falsa",
}));

vi.mock("@/lib/supabase", () => {
  const consulta: Record<string, unknown> = {};
  consulta.select = () => consulta;
  consulta.eq = () => consulta;
  consulta.single = () =>
    Promise.resolve({
      data: null,
      error: { message: "not found", code: "PGRST116" },
    });
  return {
    supabase: {
      from: () => consulta,
      rpc: (nome: string) =>
        Promise.resolve({
          data: nome === "is_admin" ? false : null,
          error: null,
        }),
      auth: {
        getSession: () => {
          if (controle.getSessionPendente) {
            const p = controle.getSessionPendente;
            controle.getSessionPendente = null;
            return p;
          }
          return Promise.resolve({
            data: { session: controle.sessaoAtual },
            error: null,
          });
        },
        getUser: () =>
          Promise.resolve({
            data: { user: controle.sessaoAtual?.user ?? null },
            error: null,
          }),
        onAuthStateChange: (cb: OuvinteAuth) => {
          controle.aoMudarAuth = cb;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
        signOut: () => Promise.resolve({ error: null }),
      },
      channel: () => ({
        on: () => ({ subscribe: () => ({}) }),
        subscribe: () => ({}),
      }),
      removeChannel: () => {},
    },
  };
});

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: ({
    onNavigate,
    onProductClick,
  }: {
    readonly onNavigate: (view: string, id?: string) => void;
    readonly onProductClick?: (id: string) => void;
  }) => (
    <div data-testid="home">
      <button
        type="button"
        data-testid="abrir-produto"
        onClick={() => onProductClick?.("produto-A")}
      >
        Produto
      </button>
      <button
        type="button"
        data-testid="ir-para-carrinho"
        onClick={() => onNavigate("cart")}
      >
        Carrinho
      </button>
      <button
        type="button"
        data-testid="ir-para-perfil"
        onClick={() => onNavigate("profile")}
      >
        Perfil
      </button>
    </div>
  ),
}));

vi.mock("@/views/customer/ProductView", () => ({
  ProductView: ({
    product,
    onNavigate,
  }: {
    readonly product: { id: string };
    readonly onNavigate: (view: string) => void;
  }) => (
    <div data-testid="tela-produto" data-produto-id={product.id}>
      <button
        type="button"
        data-testid="ir-para-carrinho-do-produto"
        onClick={() => onNavigate("cart")}
      >
        Abrir carrinho
      </button>
    </div>
  ),
}));

vi.mock("@/views/customer/CartView", () => ({
  CartView: ({
    onNavigate,
    initialTab,
  }: {
    readonly onNavigate: (view: string) => void;
    readonly initialTab: string;
  }) => (
    <div data-testid="tela-carrinho" data-aba={initialTab}>
      <button
        type="button"
        data-testid="entrar-pelo-carrinho"
        onClick={() => onNavigate("auth")}
      >
        Entrar na conta
      </button>
      <button
        type="button"
        data-testid="ir-para-checkout"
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
        data-testid="entrar-pelo-checkout"
        onClick={() => onNavigate("auth")}
      >
        Pagar com PIX
      </button>
    </div>
  ),
}));

vi.mock("@/views/customer/ProfileView", () => ({
  ProfileView: () => <div data-testid="tela-perfil-proprio" />,
}));

vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: ({ currentView }: { readonly currentView: string }) => (
    <div data-testid="painel" data-tela={currentView} />
  ),
}));

vi.mock("@/views/shared/AuthView", async () => {
  const React = await import("react");
  function AuthViewPronta({ onSuccess }: { readonly onSuccess?: () => void }) {
    const auth = controle.lerAuth?.();
    const user = auth?.user ?? null;
    const restaurarDestinoGoogle = auth?.restaurarDestinoGoogle;
    React.useEffect(() => {
      if (user) {
        restaurarDestinoGoogle?.();
        onSuccess?.();
      }
    }, [user, restaurarDestinoGoogle, onSuccess]);
    return <div data-testid="tela-login" />;
  }
  return {
    AuthView: ({ onSuccess }: { readonly onSuccess?: () => void }) => {
      if (controle.suspenderAuthView && controle.promessaAuthView) {
        throw controle.promessaAuthView;
      }
      controle.authViewMontou = true;
      return <AuthViewPronta onSuccess={onSuccess} />;
    },
  };
});

vi.mock("@/components/debug/DebugPanel", () => ({ DebugPanel: () => null }));
vi.mock("@/components/pwa/PushNotificationBanner", () => ({
  PushNotificationBanner: () => null,
}));
vi.mock("@/components/pwa/UpdateNotification", () => ({
  UpdateNotification: () => null,
}));
vi.mock("@/components/ui/custom/Header", () => ({
  Header: ({ onBack }: { readonly onBack: () => void }) => (
    <button type="button" data-testid="seta-voltar" onClick={onBack}>
      Voltar
    </button>
  ),
}));
vi.mock("@/components/ui/custom/BottomNav", () => ({
  BottomNav: ({
    onNavigate,
  }: { readonly onNavigate: (view: string) => void }) => (
    <button
      type="button"
      data-testid="aba-perfil"
      onClick={() => onNavigate("profile")}
    >
      Perfil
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
vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
  useCartState: () => ({ cart: ITENS_NO_CARRINHO, cartCount: 1 }),
  useCartActions: () => ({ addToCart: () => {} }),
  useCartContext: () => ({
    cart: ITENS_NO_CARRINHO,
    cartCount: 1,
    addToCart: () => {},
  }),
}));
vi.mock("@/contexts/FavoritesContext", () => ({
  FavoritesProvider: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: ITENS_NO_CARRINHO,
    cartCount: 1,
    addToCart: () => {},
  }),
  useCartState: () => ({ cart: ITENS_NO_CARRINHO, cartCount: 1 }),
  useCartActions: () => ({ addToCart: () => {} }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [{ id: "produto-A" }],
    loading: false,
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

const SESSAO_GOOGLE: SessaoFalsa = {
  access_token: "token-falso",
  user: {
    id: "cliente-google",
    email: "cliente@example.test",
    identities: [{ provider: "google" }],
  },
};

const SESSAO_EMAIL: SessaoFalsa = {
  access_token: "token-email-falso",
  user: {
    id: "cliente-email",
    email: "cliente@example.test",
    identities: [{ provider: "email" }],
  },
};

describe("login com Google, retorno ao destino e Voltar do celular", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;
  let estadosExternosAtingidos: string[] = [];
  let ouvirExterno: ((e: PopStateEvent) => void) | null = null;

  beforeEach(() => {
    vi.resetModules();
    controle.suspenderAuthView = false;
    controle.promessaAuthView = null;
    controle.authViewMontou = false;
    controle.sessaoAtual = null;
    controle.getSessionPendente = null;
    controle.aoMudarAuth = null;
    controle.lerAuth = null;
    estadosExternosAtingidos = [];

    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("localStorage", dubleDeArmazem());
    vi.stubGlobal("sessionStorage", dubleDeArmazem());
    vi.stubGlobal("IntersectionObserver", ObservadorDeInterseccao);
    vi.stubGlobal("scrollTo", () => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ external: { google: true } }),
      }),
    );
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

    ouvirExterno = (e: PopStateEvent) => {
      if (e.state && typeof e.state.externa === "string") {
        estadosExternosAtingidos.push(e.state.externa);
      }
    };
    globalThis.addEventListener("popstate", ouvirExterno, true);

    container = document.createElement("div");
    document.body.append(container);
    raiz = createRoot(container);
  });

  afterEach(async () => {
    if (ouvirExterno) {
      globalThis.removeEventListener("popstate", ouvirExterno, true);
      ouvirExterno = null;
    }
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
    globalThis.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const assentar = async (voltas = 12) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const montarAppComAuth = async () => {
    const { AuthProvider } = await import("@/contexts/AuthContext");
    const { useAuth } = await import("@/hooks/useAuth");
    const { default: App } = await import("@/App");
    controle.lerAuth = useAuth;
    await act(async () => {
      raiz?.render(
        <AuthProvider>
          <App />
        </AuthProvider>,
      );
    });
    await assentar();
  };

  const clicar = async (marca: string) => {
    const botao = container?.querySelector<HTMLButtonElement>(
      `[data-testid="${marca}"]`,
    );
    if (!botao) throw new Error(`botão ${marca} não encontrado`);
    await act(async () => {
      botao.click();
    });
    await assentar();
  };

  const existe = (marca: string) =>
    container?.querySelector(`[data-testid="${marca}"]`) != null;

  const voltarDoAparelho = async () => {
    await act(async () => {
      globalThis.history.back();
    });
    await assentar(16);
  };

  const emitirSessao = async (evento: string, sessao: SessaoFalsa | null) => {
    controle.sessaoAtual = sessao;
    if (!controle.aoMudarAuth) throw new Error("onAuthStateChange não montado");
    await act(async () => {
      await controle.aoMudarAuth?.(evento, sessao);
    });
    await assentar();
  };

  it.each([
    ["cart", "tela-carrinho"],
    ["checkout", "tela-checkout"],
  ] as const)(
    "Achado #1: retorno do Google a partir de /%s mantém destino mesmo com AuthView suspenso e Voltar do celular fica na loja",
    async (origem, testIdEsperado) => {
      const { guardarDestinoGoogle } = await import("@/lib/google-login");
      globalThis.history.replaceState(
        { view: "auth", from: origem },
        "",
        "/auth",
      );
      guardarDestinoGoogle();

      // Simula a pilha real do retorno do OAuth: página externa atrás + /auth#access_token=...
      globalThis.history.replaceState(
        { externa: "accounts.google.com" },
        "",
        "/fora-da-loja",
      );
      globalThis.history.pushState(
        null,
        "",
        "/auth#access_token=falso&refresh_token=falso",
      );

      // Chunk lazy de AuthView ainda baixando quando getSession() resolve.
      controle.suspenderAuthView = true;
      controle.promessaAuthView = new Promise<void>(() => {});
      let resolverGetSession!: (valor: {
        data: { session: SessaoFalsa | null };
        error: null;
      }) => void;
      controle.getSessionPendente = new Promise((resolve) => {
        resolverGetSession = resolve;
      });

      await montarAppComAuth();
      expect(controle.authViewMontou).toBe(false);

      // Ordem real do SDK implícito: limpa o hash (zera history.state) e entrega a sessão.
      controle.sessaoAtual = SESSAO_GOOGLE;
      globalThis.location.hash = "";
      await act(async () => {
        resolverGetSession({ data: { session: SESSAO_GOOGLE }, error: null });
      });
      await assentar();

      expect(controle.authViewMontou).toBe(false);
      expect(globalThis.location.pathname).toBe(`/${origem}`);
      expect(existe(testIdEsperado)).toBe(true);
      expect(existe("tela-perfil-proprio")).toBe(false);

      // 1º Voltar do celular: volta para a vitrine da loja (não sai para o Google).
      await voltarDoAparelho();
      expect(globalThis.location.pathname).toBe("/");
      expect(existe("home")).toBe(true);
      expect(estadosExternosAtingidos).toEqual([]);

      // 2º Voltar na vitrine: Home Trap segura dentro da loja.
      await voltarDoAparelho();
      expect(globalThis.location.pathname).toBe("/");
      expect(existe("home")).toBe(true);
      expect(estadosExternosAtingidos).toEqual([]);
    },
  );

  it("Achado #1: retorno do Google quando AuthView monta a tempo também volta ao carrinho e o Voltar do celular não sai da loja", async () => {
    const { guardarDestinoGoogle } = await import("@/lib/google-login");
    globalThis.history.replaceState(
      { view: "auth", from: "cart" },
      "",
      "/auth",
    );
    guardarDestinoGoogle();

    globalThis.history.replaceState(
      { externa: "accounts.google.com" },
      "",
      "/fora-da-loja",
    );
    globalThis.history.pushState(
      null,
      "",
      "/auth#access_token=falso&refresh_token=falso",
    );

    await montarAppComAuth();
    expect(controle.authViewMontou).toBe(true);

    globalThis.location.hash = "";
    await emitirSessao("SIGNED_IN", SESSAO_GOOGLE);

    expect(globalThis.location.pathname).toBe("/cart");
    expect(existe("tela-carrinho")).toBe(true);

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(existe("home")).toBe(true);
    expect(estadosExternosAtingidos).toEqual([]);

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(estadosExternosAtingidos).toEqual([]);
  });

  it("Achado #3: Voltar do celular no 1º toque após login vindo do Carrinho volta direto ao produto (não fica morto)", async () => {
    await montarAppComAuth();
    await clicar("abrir-produto");
    expect(globalThis.location.pathname).toBe("/product-detail");
    await clicar("ir-para-carrinho-do-produto");
    expect(globalThis.location.pathname).toBe("/cart");
    await clicar("entrar-pelo-carrinho");
    expect(globalThis.location.pathname).toBe("/auth");

    await emitirSessao("SIGNED_IN", SESSAO_EMAIL);
    expect(globalThis.location.pathname).toBe("/cart");
    expect(existe("tela-carrinho")).toBe(true);

    // 1º toque do Voltar físico do celular: pula a cópia de /cart e cai no produto.
    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/product-detail");
    expect(existe("tela-produto")).toBe(true);

    // 2º toque: volta à vitrine.
    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(existe("home")).toBe(true);
  });

  it("Achado #3: Voltar do celular no 1º toque após login vindo do Checkout volta direto ao Carrinho", async () => {
    await montarAppComAuth();
    await clicar("ir-para-carrinho");
    await clicar("ir-para-checkout");
    await clicar("entrar-pelo-checkout");
    expect(globalThis.location.pathname).toBe("/auth");

    await emitirSessao("SIGNED_IN", SESSAO_EMAIL);
    expect(globalThis.location.pathname).toBe("/checkout");
    expect(existe("tela-checkout")).toBe(true);

    // 1º toque do Voltar físico do celular: vai direto para /cart.
    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/cart");
    expect(existe("tela-carrinho")).toBe(true);
  });

  it("Achado #3 (link direto): /cart aberto direto -> Entrar -> login -> 1º Voltar do celular leva à vitrine sem ficar morto nem sair da loja", async () => {
    globalThis.history.replaceState(
      { externa: "site-anterior" },
      "",
      "/fora-da-loja",
    );
    globalThis.history.pushState(null, "", "/cart");

    await montarAppComAuth();
    expect(existe("tela-carrinho")).toBe(true);

    await clicar("entrar-pelo-carrinho");
    expect(globalThis.location.pathname).toBe("/auth");

    await emitirSessao("SIGNED_IN", SESSAO_EMAIL);
    expect(globalThis.location.pathname).toBe("/cart");

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(existe("home")).toBe(true);
    expect(estadosExternosAtingidos).toEqual([]);

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(estadosExternosAtingidos).toEqual([]);
  });

  it("Controle: login comum pela aba Perfil continua indo ao Perfil e voltando à Home", async () => {
    await montarAppComAuth();
    await clicar("ir-para-perfil");
    expect(globalThis.location.pathname).toBe("/auth");

    await emitirSessao("SIGNED_IN", SESSAO_EMAIL);
    expect(globalThis.location.pathname).toBe("/profile");
    expect(existe("tela-perfil-proprio")).toBe(true);

    await voltarDoAparelho();
    expect(globalThis.location.pathname).toBe("/");
    expect(existe("home")).toBe(true);
  });

  it("Controle: retorno Google anterior não vaza para um login seguinte após Sair na mesma aba", async () => {
    const { guardarDestinoGoogle } = await import("@/lib/google-login");
    globalThis.history.replaceState(
      { view: "auth", from: "checkout" },
      "",
      "/auth",
    );
    guardarDestinoGoogle();
    globalThis.history.replaceState(
      null,
      "",
      "/auth#access_token=falso&refresh_token=falso",
    );

    await montarAppComAuth();
    await emitirSessao("SIGNED_IN", SESSAO_GOOGLE);
    expect(globalThis.location.pathname).toBe("/checkout");

    // Sai da conta e entra depois em /auth limpo (sem destino salvo): deve cair no Perfil.
    await emitirSessao("SIGNED_OUT", null);
    await act(async () => {
      globalThis.history.replaceState(null, "", "/auth");
      globalThis.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    await assentar();

    await emitirSessao("SIGNED_IN", SESSAO_EMAIL);
    expect(globalThis.location.pathname).toBe("/profile");
    expect(existe("tela-perfil-proprio")).toBe(true);
  });

  it.each([
    [
      "URL externa absoluta",
      { view: "auth", requested: "https://fora.invalid/roubar" },
    ],
    ["URL sem protocolo", { view: "auth", from: "//fora.invalid/phish" }],
    ["esquema javascript", { view: "auth", requested: "javascript:alert(1)" }],
    ["rota do painel (admin)", { view: "auth", requested: "admin" }],
    [
      "rota do painel (admin-orders)",
      { view: "auth", requested: "admin-orders" },
    ],
  ])(
    "Segurança: destino adulterado (%s) no retorno do Google nunca sai da loja nem abre o painel",
    async (_rotulo, estadoAdulterado) => {
      const origemDaLoja = globalThis.location.origin;
      const { guardarDestinoGoogle } = await import("@/lib/google-login");
      globalThis.history.replaceState(
        { view: "auth", from: "checkout" },
        "",
        "/auth",
      );
      guardarDestinoGoogle();
      const chave = globalThis.sessionStorage.key(0);
      expect(chave).not.toBeNull();
      globalThis.sessionStorage.setItem(
        chave as string,
        JSON.stringify({ quando: Date.now(), estado: estadoAdulterado }),
      );

      globalThis.history.replaceState(
        { externa: "accounts.google.com" },
        "",
        "/fora-da-loja",
      );
      globalThis.history.pushState(
        null,
        "",
        "/auth?next=https://fora.invalid/roubar#access_token=falso&refresh_token=falso",
      );

      controle.suspenderAuthView = true;
      controle.promessaAuthView = new Promise<void>(() => {});
      let resolverGetSession!: (valor: {
        data: { session: SessaoFalsa | null };
        error: null;
      }) => void;
      controle.getSessionPendente = new Promise((resolve) => {
        resolverGetSession = resolve;
      });

      await montarAppComAuth();
      controle.sessaoAtual = SESSAO_GOOGLE;
      globalThis.location.hash = "";
      await act(async () => {
        resolverGetSession({ data: { session: SESSAO_GOOGLE }, error: null });
      });
      await assentar();

      expect(globalThis.location.origin).toBe(origemDaLoja);
      expect(globalThis.location.pathname).toBe("/profile");
      expect(globalThis.location.href).not.toContain("fora.invalid");
      expect(globalThis.location.href).not.toContain("javascript:");
      expect(existe("tela-perfil-proprio")).toBe(true);
      expect(existe("painel")).toBe(false);

      await voltarDoAparelho();
      expect(globalThis.location.pathname).toBe("/");
      expect(existe("home")).toBe(true);
      expect(estadosExternosAtingidos).toEqual([]);
    },
  );
});
