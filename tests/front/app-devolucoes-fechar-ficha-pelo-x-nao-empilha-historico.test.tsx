// @vitest-environment jsdom
//
// Regressão: na tela de Devoluções do painel (`AdminDevolucoesView` + `App`),
// fechar a ficha pelo botão X chamava `onNavigate("admin-devolucoes")` e o App
// fazia `history.pushState` empilhando `/admin-devolucoes` por cima de
// `/admin-devolucoes?id=<id>` — o Voltar seguinte reabria a ficha fechada.
import { AdminDevolucoesView } from "@/views/admin/AdminDevolucoesView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, respostas } = vi.hoisted(() => ({
  rpc: vi.fn(),
  respostas: new Map<string, unknown>(),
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

vi.mock("@/components/layouts/AdminAreaGate", () => ({
  AdminAreaGate: ({
    currentView,
    onNavigate,
    selectedProductId,
    setIsAdminDirty,
    setBackOverride,
  }: {
    readonly currentView: string;
    readonly onNavigate: (
      view: string,
      id?: string,
      bypassDirtyCheck?: boolean,
    ) => void;
    readonly selectedProductId?: string | null;
    readonly setIsAdminDirty: (dirty: boolean) => void;
    readonly setBackOverride: (fn: (() => void) | null) => void;
  }) => {
    if (currentView === "admin-devolucoes") {
      return (
        <AdminDevolucoesView
          onNavigate={onNavigate as never}
          active
          selectedDevolucaoId={selectedProductId}
          onSetDirty={setIsAdminDirty}
          onSetBackOverride={setBackOverride}
        />
      );
    }
    if (currentView === "admin-orders") {
      return (
        <div
          data-testid="tela-admin-orders"
          data-pedido={selectedProductId ?? ""}
        />
      );
    }
    return <div data-testid="tela-admin-dashboard" />;
  },
}));

vi.mock("@/views/customer/HomeView", () => ({
  HomeView: () => <div data-testid="home" />,
}));
vi.mock("@/components/desktop/CabecalhoCliente", () => ({
  CabecalhoCliente: ({ children }: { readonly children?: unknown }) =>
    children as never,
}));
vi.mock("@/components/ui/custom/Header", () => ({ Header: () => null }));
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
const mockAdmin = { id: "admin-1" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mockAdmin,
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
    rpc,
    functions: { invoke: vi.fn() },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
    }),
    removeChannel: () => {},
  },
}));

import App from "@/App";

const DEV_1 = "00000000-0000-4000-8000-000000000001";

const LINHA = {
  id: DEV_1,
  protocolo: "DV260926-ABCDE",
  order_id: "o-1",
  cliente_nome: "Maria",
  cliente_whatsapp: "34999999999",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  status: "recebida",
  resolucao_desejada: "reembolso",
  metodo_retorno: "envio_proprio",
  modalidade: "nacional",
  valor_itens: 199.8,
  prazo_ate: "2026-10-01",
  created_at: "2026-09-26T10:00:00Z",
};

const DETALHE = {
  ...LINHA,
  detalhe: "Ficou apertado.",
  resolucao_final: null,
  valor_frete_ida: 20,
  valor_reembolso: null,
  refund_id: null,
  reembolso_manual: false,
  fotos: [],
  codigo_rastreio: "AB123456789BR",
  codigo_postagem: null,
  etiqueta_url: null,
  me_reverse_id: null,
  coleta_em: null,
  mensagem_loja: null,
  observacao_inspecao: null,
  entregue_em: "2026-09-24T15:00:00Z",
  politica: null,
  aprovada_em: "2026-09-26T11:00:00Z",
  postada_em: "2026-09-26T12:00:00Z",
  recebida_em: "2026-09-27T12:00:00Z",
  concluida_em: null,
  encerrada_em: null,
  itens: [
    {
      id: "di-1",
      order_item_id: "oi-1",
      product_id: "p-1",
      variant_id: null,
      product_name: "Tênis",
      image_url: null,
      quantidade: 2,
      valor_unitario: 99.9,
      condicao: null,
      reestocar: null,
      reestocado_em: null,
    },
  ],
  eventos: [],
  pedido: {
    id: "o-1",
    total: 219.8,
    shipping: 20,
    payment_method: "online",
    payment_status: "pago",
    canal: "online",
    customer_name: "Maria",
    whatsapp: "34999999999",
    shipping_label_id: null,
    shipping_option_id: null,
  },
};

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

describe("AdminDevolucoesView + App — fechar ficha pelo X não empilha histórico", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    respostas.clear();
    respostas.set("admin_devolucoes_listar", {
      total: 1,
      contagem: { recebida: 1 },
      itens: [LINHA],
    });
    respostas.set("devolucao_detalhe", DETALHE);
    rpc.mockImplementation((nome: string) =>
      Promise.resolve({ data: respostas.get(nome) ?? null, error: null }),
    );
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

  const assentar = async (voltas = 15) => {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const montar = async (
    pilha: ReadonlyArray<{ caminho: string; estado: Record<string, unknown> }>,
  ) => {
    pilha.forEach(({ caminho, estado }, i) => {
      if (i === 0) globalThis.history.replaceState(estado, "", caminho);
      else globalThis.history.pushState(estado, "", caminho);
    });
    await act(async () => {
      raiz?.render(<App />);
    });
    await assentar(20);
  };

  const ficha = () =>
    container?.querySelector<HTMLElement>(
      '[data-testid="detalhe-devolucao"]',
    ) ?? null;

  const botaoFecharFicha = () =>
    container?.querySelector<HTMLButtonElement>("[data-fechar-ficha]") ?? null;

  const voltarDoAparelho = async () => {
    await act(async () => {
      globalThis.history.back();
    });
    await assentar(25);
  };

  it("abrir pela lista, fechar pelo X e apertar Voltar sai para a tela anterior sem reabrir a ficha", async () => {
    await montar([
      { caminho: "/admin-dashboard", estado: { view: "admin-dashboard" } },
      {
        caminho: "/admin-devolucoes",
        estado: { view: "admin-devolucoes", from: "admin-dashboard" },
      },
    ]);

    const cartao = container?.querySelector<HTMLElement>(
      `[data-devolucao="${DEV_1}"]`,
    );
    expect(cartao).not.toBeNull();
    await act(async () => {
      cartao!.click();
    });
    await assentar(15);

    expect(ficha()).not.toBeNull();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      `/admin-devolucoes?id=${DEV_1}`,
    );

    const fechar = botaoFecharFicha();
    expect(fechar).not.toBeNull();
    await act(async () => {
      fechar!.click();
    });
    await assentar(20);

    expect(ficha()).toBeNull();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/admin-devolucoes",
    );

    // Voltar agora deve sair para o painel anterior, nunca reabrir d-1.
    await voltarDoAparelho();
    expect(ficha()).toBeNull();
    expect(globalThis.location.pathname).toBe("/admin-dashboard");
    expect(
      container?.querySelector('[data-testid="tela-admin-dashboard"]'),
    ).not.toBeNull();
  });

  it("ficha aberta vindo de Pedidos: fechar pelo X mostra a lista e o Voltar retorna ao pedido sem reabrir a ficha", async () => {
    await montar([
      {
        caminho: "/admin-orders?id=o-1",
        estado: { view: "admin-orders", id: "o-1" },
      },
      {
        caminho: `/admin-devolucoes?id=${DEV_1}`,
        estado: {
          view: "admin-devolucoes",
          id: DEV_1,
          from: "admin-orders",
        },
      },
    ]);

    expect(ficha()).not.toBeNull();
    const fechar = botaoFecharFicha();
    expect(fechar).not.toBeNull();
    await act(async () => {
      fechar!.click();
    });
    await assentar(20);

    expect(ficha()).toBeNull();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/admin-devolucoes",
    );

    await voltarDoAparelho();
    expect(ficha()).toBeNull();
    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      "/admin-orders?id=o-1",
    );
    expect(
      container
        ?.querySelector('[data-testid="tela-admin-orders"]')
        ?.getAttribute("data-pedido"),
    ).toBe("o-1");
  });
});
