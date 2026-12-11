// @vitest-environment jsdom

import App from "@/App";
import { MaintenanceView } from "@/components/pwa/MaintenanceView";
import {
  destinoPosLogin,
  ehTelaDoPainel,
  entradaDoPainelEmManutencao,
} from "@/lib/destinoPosLogin";
import {
  guardarPedidoPendenteDoCheckout,
  lerPedidoPendenteDoCheckout,
} from "@/lib/pedido-pendente-do-checkout";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { estado } = vi.hoisted(() => ({
  estado: {
    manutencao: true,
    auth: {
      user: null as { id: string; email?: string } | null,
      isAdmin: false,
      adminStatus: "not-admin" as "unknown" | "admin" | "not-admin",
      adminVerificacaoFalhou: false,
      loading: false,
      isPasswordRecovery: false,
      estadoDaRecuperacao: "ociosa" as
        | "ociosa"
        | "validando"
        | "pronta"
        | "erro-rede",
      linkDeRecuperacaoVencido: false,
      linkDeConfirmacaoVencido: false,
    },
  },
}));

vi.mock("framer-motion", async () => {
  const React = await import("react");
  const PROPS_ANIMACAO = new Set([
    "initial",
    "animate",
    "exit",
    "transition",
    "variants",
    "whileTap",
    "whileHover",
  ]);
  const criar = (tag: string) =>
    function DubleMotion({ children, ...resto }: Record<string, unknown>) {
      const limpo = Object.fromEntries(
        Object.entries(resto).filter(([chave]) => !PROPS_ANIMACAO.has(chave)),
      );
      return React.createElement(tag, limpo, children as ReactNode);
    };
  const cache = new Map<string, unknown>();
  const motion = new Proxy({} as Record<string, unknown>, {
    get: (_alvo, tag) => {
      if (typeof tag !== "string") return undefined;
      if (!cache.has(tag)) cache.set(tag, criar(tag));
      return cache.get(tag);
    },
  });
  return {
    motion,
    AnimatePresence: ({ children }: { readonly children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    useReducedMotion: () => true,
  };
});

vi.mock("@/config/configuracaoDaLoja", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/configuracaoDaLoja")>()),
  modoManutencao: () => estado.manutencao,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    ...estado.auth,
    login: vi.fn(async () => ({ success: false })),
    loginComGoogle: vi.fn(async () => false),
    entrarComPasskey: vi.fn(async () => ({ ok: false })),
    mensagemRetornoGoogle: null,
    restaurarDestinoGoogle: vi.fn(),
    signUp: vi.fn(async () => ({ success: false })),
    resetPassword: vi.fn(async () => ({
      success: true,
      status: "success" as const,
      message: "Enviado",
    })),
    updatePassword: vi.fn(async () => true),
    logout: vi.fn(async () => undefined),
    resendConfirmationEmail: vi.fn(async () => true),
    setIsPasswordRecovery: vi.fn(),
    tentarValidarLinkDeRecuperacao: vi.fn(),
    limparLinkDeRecuperacaoVencido: vi.fn(() => {
      estado.auth.linkDeRecuperacaoVencido = false;
    }),
    limparLinkDeConfirmacaoVencido: vi.fn(() => {
      estado.auth.linkDeConfirmacaoVencido = false;
    }),
    tentarVerificarAdminDeNovo: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/google-login", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-login")>()),
  googleLigadoNestaLoja: async () => false,
}));
vi.mock("@/lib/passkey-login", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/passkey-login")>()),
  passkeyLigadoNestaLoja: async () => false,
}));
vi.mock("@/contexts/StoreContext", () => ({
  StoreProvider: ({ children }: { children: ReactNode }) => children,
  useStore: () => ({ config: { whatsappNumber: "(11) 99999-8888" } }),
}));
vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/contexts/FavoritesContext", () => ({
  FavoritesProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [],
    loading: false,
    fetchProducts: vi.fn(),
  }),
}));
vi.mock("@/hooks/useCart", () => ({
  useCartState: () => ({ cart: [], cartCount: 0 }),
  useCartActions: () => ({ addToCart: vi.fn() }),
  useCart: () => ({ renovarCarrinhoPeloCatalogo: vi.fn() }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    favorites: [],
    toggleFavorite: vi.fn(),
    isFavorite: () => false,
    loading: false,
  }),
}));
vi.mock("@/hooks/useViewTransition", () => ({
  useViewTransition: () => ({
    navigate: (fn: () => void) => {
      fn();
      return null;
    },
    isSupported: false,
  }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({
    prefetchView: vi.fn(),
    prefetchAll: vi.fn(),
    prefetchViewPromise: () => Promise.resolve(),
  }),
}));
vi.mock("@/hooks/useCacheWarmer", () => ({ useCacheWarmer: vi.fn() }));
vi.mock("@/hooks/usePredictiveNavigation", () => ({
  usePredictiveNavigation: vi.fn(),
}));
vi.mock("@/hooks/useBehavioralPrefetch", () => ({
  useBehavioralPrefetch: vi.fn(),
}));
vi.mock("@/hooks/useUpdateCheck", () => ({
  useUpdateCheck: () => ({ checkUpdate: vi.fn(), updateAvailable: false }),
}));
vi.mock("@/hooks/useRealtimeUpdate", () => ({ useRealtimeUpdate: vi.fn() }));
vi.mock("@/hooks/useVoltaDaManutencao", () => ({
  useVoltaDaManutencao: vi.fn(),
}));
vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: ({ currentView }: { readonly currentView: string }) => (
    <div data-testid="painel-admin" data-tela={currentView} />
  ),
}));
vi.mock("@/views/customer/HomeView", () => ({
  HomeView: () => <div data-testid="vitrine-home" />,
}));
vi.mock("@/components/ui/custom/Header", () => ({
  Header: () => <header data-testid="barra-topo" />,
}));
vi.mock("@/components/ui/custom/BottomNav", () => ({
  BottomNav: () => <nav data-testid="barra-baixo" />,
}));
vi.mock("@/components/ui/custom/CartReminder", () => ({
  CartReminder: () => <div data-testid="lembrete-carrinho" />,
}));
vi.mock("@/components/pwa/PushNotificationBanner", () => ({
  PushNotificationBanner: () => <div data-testid="convite-notificacao" />,
}));

const TEXTO_MANUTENCAO = "Loja em manutenção";
const PEDIDO_PENDENTE_UUID = "11111111-2222-3333-4444-555555555555";

let raiz: Root;
let container: HTMLDivElement;

function resetarEstado() {
  estado.manutencao = true;
  estado.auth = {
    user: null,
    isAdmin: false,
    adminStatus: "not-admin",
    adminVerificacaoFalhou: false,
    loading: false,
    isPasswordRecovery: false,
    estadoDaRecuperacao: "ociosa",
    linkDeRecuperacaoVencido: false,
    linkDeConfirmacaoVencido: false,
  };
}

beforeEach(() => {
  resetarEstado();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.append(container);
  raiz = createRoot(container);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  container.remove();
  globalThis.history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function abrirApp(caminho: string, state: unknown = null) {
  globalThis.history.replaceState(state, "", caminho);
  await act(async () => raiz.render(<App />));
  await act(async () => vi.dynamicImportSettled());
}

async function rerenderizarApp() {
  await act(async () => raiz.render(<App />));
  await act(async () => vi.dynamicImportSettled());
}

function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((b) =>
    (b.textContent ?? "").includes(texto),
  );
}

describe("Item 1 — botão 'Acessar painel' na tela de manutenção para lojista logada", () => {
  it("MaintenanceView só mostra 'Acessar painel' com callback e usa tokens do tema", async () => {
    await act(async () => raiz.render(<MaintenanceView />));
    expect(botaoPorTexto("Acessar painel")).toBeUndefined();

    const aoAcessar = vi.fn();
    await act(async () =>
      raiz.render(<MaintenanceView onAcessarPainel={aoAcessar} />),
    );
    const botao = botaoPorTexto("Acessar painel");
    expect(botao).toBeDefined();
    expect(botao?.type).toBe("button");
    expect(botao?.className).toContain("bg-primary");
    expect(botao?.className).toContain("text-primary-foreground");
    expect(botao?.className).not.toMatch(/text-white|text-zinc-|bg-white\//);

    await act(async () => botao?.click());
    expect(aoAcessar).toHaveBeenCalledTimes(1);
  });

  it("no App em manutenção, isAdmin vê 'Acessar painel' e entra em /admin ao clicar", async () => {
    estado.auth.user = { id: "admin-1" };
    estado.auth.isAdmin = true;
    estado.auth.adminStatus = "admin";

    await abrirApp("/");
    expect(container.textContent).toContain(TEXTO_MANUTENCAO);
    const botao = botaoPorTexto("Acessar painel");
    expect(botao).toBeDefined();

    await act(async () => {
      botao?.click();
      await Promise.resolve();
    });

    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      const painel = container.querySelector('[data-testid="painel-admin"]');
      expect(painel).not.toBeNull();
      expect(painel?.getAttribute("data-tela")).toBe("admin");
    });
    expect(globalThis.location.pathname).toBe("/admin");
  });

  it("no App em manutenção, cliente comum (não-admin) não vê 'Acessar painel'", async () => {
    estado.auth.user = { id: "cliente-1" };
    estado.auth.isAdmin = false;
    estado.auth.adminStatus = "not-admin";

    await abrirApp("/");
    expect(container.textContent).toContain(TEXTO_MANUTENCAO);
    expect(botaoPorTexto("Acessar painel")).toBeUndefined();
  });
});

describe("Item 2 — recuperação do painel, origem=painel e sub-rotas /admin-* em manutenção", () => {
  it("destinoPosLogin e entradaDoPainelEmManutencao cobrem sub-rotas reais do painel sem liberar rotas de cliente ou forjadas", () => {
    expect(ehTelaDoPainel("admin-products")).toBe(true);
    expect(ehTelaDoPainel("admin-dashboard")).toBe(true);
    expect(ehTelaDoPainel("admin-login")).toBe(false);
    expect(ehTelaDoPainel("admin-desconhecido")).toBe(false);
    expect(ehTelaDoPainel("profile")).toBe(false);

    // Fora de manutenção o comportamento congelado segue inalterado.
    expect(destinoPosLogin({ view: "auth", requested: "admin-products" })).toBe(
      "profile",
    );
    expect(
      destinoPosLogin({ view: "auth", requested: "admin-dashboard" }),
    ).toBe("profile");

    // Em manutenção, sub-rotas reais do painel vão à porta do painel.
    expect(
      destinoPosLogin(
        { view: "auth", requested: "admin-products" },
        { emManutencao: true },
      ),
    ).toBe("admin");
    expect(
      destinoPosLogin(
        { view: "auth", requested: "admin-coupons" },
        { emManutencao: true },
      ),
    ).toBe("admin");
    expect(
      destinoPosLogin(
        { view: "auth", requested: "admin-user-detail" },
        { emManutencao: true },
      ),
    ).toBe("admin");

    // Lixo/forjado continua recusado mesmo em manutenção.
    expect(
      destinoPosLogin(
        { view: "auth", requested: "admin-inexistente" },
        { emManutencao: true },
      ),
    ).toBe("profile");
    expect(
      destinoPosLogin(
        { view: "auth", requested: "admin-login" },
        { emManutencao: true },
      ),
    ).toBe("profile");

    // entradaDoPainelEmManutencao nunca libera telas de cliente nem requested de cliente.
    expect(entradaDoPainelEmManutencao("auth", null, "?origem=painel")).toBe(
      true,
    );
    expect(
      entradaDoPainelEmManutencao(
        "auth",
        { view: "auth", requested: "admin-products" },
        "",
      ),
    ).toBe(true);
    expect(entradaDoPainelEmManutencao("home", null, "?origem=painel")).toBe(
      false,
    );
    expect(entradaDoPainelEmManutencao("cart", null, "?origem=painel")).toBe(
      false,
    );
    expect(entradaDoPainelEmManutencao("profile", null, "?origem=painel")).toBe(
      false,
    );
    expect(
      entradaDoPainelEmManutencao(
        "auth",
        { view: "auth", requested: "profile" },
        "?origem=painel",
      ),
    ).toBe(false);
    expect(
      entradaDoPainelEmManutencao(
        "auth",
        { view: "auth", requested: "admin-forjado" },
        "",
      ),
    ).toBe(false);
  });

  it("'Esqueceu a senha?' em /admin-login abre recuperação sem cair na manutenção", async () => {
    await abrirApp("/admin-login");
    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(botaoPorTexto("Esqueceu a senha?")).toBeDefined();
    });

    await act(async () => {
      botaoPorTexto("Esqueceu a senha?")?.click();
      await Promise.resolve();
    });

    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(globalThis.location.pathname).toBe("/auth");
      expect(globalThis.location.search).toBe("?modo=recuperar&origem=painel");
      expect(
        container.querySelector('main button[type="submit"]')?.textContent,
      ).toBe("SOLICITAR LINK");
    });
    expect(container.textContent).not.toContain(TEXTO_MANUTENCAO);
  });

  it("link do e-mail com origem=painel (ativo e vencido) abre AuthView sem cair na manutenção", async () => {
    estado.auth.user = { id: "admin-1", email: "dono@loja.com" };
    estado.auth.isPasswordRecovery = true;
    estado.auth.estadoDaRecuperacao = "pronta";

    await abrirApp("/auth?type=recovery&origem=painel");
    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(
        container.querySelector('main button[type="submit"]')?.textContent,
      ).toBe("ATUALIZAR SENHA");
    });
    expect(container.textContent).not.toContain(TEXTO_MANUTENCAO);

    // Link vencido chegando fora de /auth preserva origem=painel e não cai na manutenção.
    await act(async () => raiz.unmount());
    raiz = createRoot(container);
    resetarEstado();
    estado.auth.linkDeRecuperacaoVencido = true;

    await abrirApp("/?origem=painel");
    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(globalThis.location.pathname).toBe("/auth");
      expect(globalThis.location.search).toBe("?origem=painel");
      expect(
        container.querySelector('main button[type="submit"]')?.textContent,
      ).toBe("SOLICITAR LINK");
    });
    expect(container.textContent).not.toContain(TEXTO_MANUTENCAO);
  });

  it("login vindo de sub-rota /admin-products entra no painel quando admin e cai na manutenção quando não-admin", async () => {
    await abrirApp("/admin-products");
    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(globalThis.location.pathname).toBe("/auth");
      expect(
        container.querySelector('main button[type="submit"]')?.textContent,
      ).toBe("ENTRAR AGORA");
    });
    expect(container.textContent).not.toContain(TEXTO_MANUTENCAO);

    // Entra como admin -> vai ao painel, nunca para a manutenção.
    estado.auth.user = { id: "admin-1" };
    estado.auth.isAdmin = true;
    estado.auth.adminStatus = "admin";
    await rerenderizarApp();

    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      const painel = container.querySelector('[data-testid="painel-admin"]');
      expect(painel).not.toBeNull();
      expect(painel?.getAttribute("data-tela")).toBe("admin");
    });
    expect(globalThis.location.pathname).toBe("/admin");

    // Novo ciclo: entra como cliente comum vindo de /admin-products -> barrado pela checagem de admin.
    await act(async () => raiz.unmount());
    raiz = createRoot(container);
    resetarEstado();

    await abrirApp("/admin-products");
    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(
        container.querySelector('main button[type="submit"]')?.textContent,
      ).toBe("ENTRAR AGORA");
    });

    estado.auth.user = { id: "cliente-1" };
    estado.auth.isAdmin = false;
    estado.auth.adminStatus = "not-admin";
    await rerenderizarApp();

    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(
        container.querySelector('[data-testid="painel-admin"]'),
      ).toBeNull();
      expect(container.textContent).toContain(TEXTO_MANUTENCAO);
    });
  });

  it.each(["/?origem=painel", "/cart?origem=painel", "/profile?origem=painel"])(
    "não libera tela de cliente %s mesmo com origem=painel",
    async (caminho) => {
      estado.auth.user = { id: "cliente-1" };
      await abrirApp(caminho);
      expect(container.textContent).toContain(TEXTO_MANUTENCAO);
      expect(
        container.querySelector('[data-testid="vitrine-home"]'),
      ).toBeNull();
    },
  );
});

describe("Item 4 — manutenção do cliente esconde a casca e preserva o pedido pendente do checkout", () => {
  it("esconde barra de cima, lembrete de carrinho, convite de notificação e barra de baixo em manutenção", async () => {
    await abrirApp("/");
    expect(container.textContent).toContain(TEXTO_MANUTENCAO);
    expect(container.querySelector('[data-testid="barra-topo"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="lembrete-carrinho"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="convite-notificacao"]'),
    ).toBeNull();
    expect(container.querySelector('[data-testid="barra-baixo"]')).toBeNull();

    // Controle negativo fora de manutenção: os 4 elementos montam normalmente.
    await act(async () => raiz.unmount());
    raiz = createRoot(container);
    estado.manutencao = false;

    await abrirApp("/");
    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(
        container.querySelector('[data-testid="barra-topo"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-testid="lembrete-carrinho"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-testid="convite-notificacao"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-testid="barra-baixo"]'),
      ).not.toBeNull();
    });
  });

  it("carregar fora do checkout ou navegar ali em manutenção não apaga o pedido pendente do checkout", async () => {
    estado.auth.user = { id: "cliente-1" };
    guardarPedidoPendenteDoCheckout("cliente-1", PEDIDO_PENDENTE_UUID);

    // Carga fora do checkout em manutenção preserva o registro.
    await abrirApp("/");
    expect(container.textContent).toContain(TEXTO_MANUTENCAO);
    expect(lerPedidoPendenteDoCheckout("cliente-1")).toBe(PEDIDO_PENDENTE_UUID);

    // Carga em /checkout seguida de popstate em manutenção preserva o registro.
    await act(async () => raiz.unmount());
    raiz = createRoot(container);
    await abrirApp("/checkout");
    expect(container.textContent).toContain(TEXTO_MANUTENCAO);

    await act(async () => {
      globalThis.history.replaceState({ view: "home" }, "", "/");
      globalThis.dispatchEvent(
        new PopStateEvent("popstate", { state: { view: "home" } }),
      );
      await Promise.resolve();
    });
    expect(lerPedidoPendenteDoCheckout("cliente-1")).toBe(PEDIDO_PENDENTE_UUID);

    // Carga em /checkout seguida de handleNavigate ("Acessar painel") em manutenção preserva o registro.
    await act(async () => raiz.unmount());
    raiz = createRoot(container);
    estado.auth.isAdmin = true;
    estado.auth.adminStatus = "admin";
    await abrirApp("/checkout");
    await act(async () => {
      botaoPorTexto("Acessar painel")?.click();
      await Promise.resolve();
    });
    await vi.waitFor(async () => {
      await act(async () => vi.dynamicImportSettled());
      expect(
        container.querySelector('[data-testid="painel-admin"]'),
      ).not.toBeNull();
    });
    expect(lerPedidoPendenteDoCheckout("cliente-1")).toBe(PEDIDO_PENDENTE_UUID);
  });
});
