// @vitest-environment jsdom
//
// A busca do topo fica visivel em todas as telas, mas so a Home filtra a
// lista. Fora dela (num produto, no carrinho), 150 ms depois de a cliente
// parar de digitar o campo ESVAZIAVA sozinho e nada acontecia: o App zerava o
// termo sempre que ele mudava fora da Home, e a barra copiava o vazio de volta.
// Agora: buscar fora da Home leva a cliente a Home ja com o termo (uma entrada
// de historico so, nao uma por letra); abrir produto preserva a busca para
// voltar e comparar. Trocar de aba continua limpando.
//
// Aqui o App roda de verdade, com a SearchBar de verdade no lugar do Header.

import { RodapeDasPoliticas } from "@/components/politicas/RodapeDasPoliticas";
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
  HomeView: ({
    searchQuery,
    onNavigate,
    onProductClick,
    selectedCategory,
  }: {
    readonly searchQuery: string;
    readonly selectedCategory: string;
    readonly onNavigate: (view: string) => void;
    readonly onProductClick: (id: string) => void;
  }) => (
    <div
      data-testid="home"
      data-busca={searchQuery}
      data-categoria={selectedCategory}
    >
      <button
        type="button"
        data-testid="carrinho"
        onClick={() => onNavigate("cart")}
      >
        Carrinho
      </button>
      <button
        type="button"
        data-testid="produto"
        onClick={() => onProductClick("produto-A")}
      >
        Produto
      </button>
      <button
        type="button"
        data-testid="tela-de-busca"
        onClick={() => onNavigate("search")}
      >
        Busca
      </button>
      <RodapeDasPoliticas onNavigate={onNavigate} />
    </div>
  ),
}));
vi.mock("@/views/customer/AboutStoreView", () => ({
  AboutStoreView: () => <div data-testid="tela-sobre-a-loja" />,
}));
vi.mock("@/views/customer/SearchView", () => ({
  SearchView: () => <div data-testid="tela-busca" />,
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
// O Header de verdade e pesado; o que importa aqui e' a SearchBar de verdade,
// ligada nas MESMAS props que o App passa ao Header.
vi.mock("@/components/ui/custom/Header", async () => {
  const { SearchBar } = await import("@/components/ui/custom/SearchBar");
  return {
    Header: ({
      searchQuery,
      onSearch,
      onCategorySelect,
      onNavigate,
      hideSearch,
    }: {
      readonly searchQuery?: string;
      readonly onSearch?: (query: string) => void;
      readonly onCategorySelect?: (category: string) => void;
      readonly onNavigate: (view: string, id?: string) => void;
      readonly hideSearch?: boolean;
    }) =>
      hideSearch ? null : (
        <SearchBar
          value={searchQuery ?? ""}
          onChange={onSearch ?? (() => {})}
          onCategorySelect={onCategorySelect}
          onProductClick={(id) => onNavigate("product-detail", id)}
        />
      ),
  };
});
vi.mock("@/components/desktop/CabecalhoDoComputador", async () => {
  const { SearchBar } = await import("@/components/ui/custom/SearchBar");
  return {
    CabecalhoDoComputador: ({
      searchQuery,
      onSearch,
      onCategorySelect,
      onNavigate,
      hideSearch,
    }: {
      readonly searchQuery?: string;
      readonly onSearch?: (query: string) => void;
      readonly onCategorySelect?: (category: string) => void;
      readonly onNavigate: (view: string, id?: string) => void;
      readonly hideSearch?: boolean;
    }) =>
      hideSearch ? null : (
        <SearchBar
          value={searchQuery ?? ""}
          onChange={onSearch ?? (() => {})}
          onCategorySelect={onCategorySelect}
          onProductClick={(id) => onNavigate("product-detail", id)}
        />
      ),
  };
});
vi.mock("@/components/ui/custom/BottomNav", () => ({
  BottomNav: () => null,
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
  useAuth: () => ({
    user: null,
    isAdmin: false,
    adminStatus: "not-admin",
    loading: false,
    isPasswordRecovery: false,
  }),
}));
// Referencia ESTAVEL: a SearchBar tem efeitos que dependem de `products`.
const prefetchesPendentes = vi.hoisted(() => [] as Promise<void>[]);
const catalogo = vi.hoisted(() => [
  {
    id: "produto-A",
    name: "Vestido Azul",
    description: "",
    category: "Vestidos",
    price: 100,
    // Com foto: a sugestão sem foto vira o quadrado "Sem foto" (sem <img>), e
    // este teste localiza a sugestão pelo <img alt=nome>.
    images: ["https://loja.example.com/foto.jpg"],
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
  },
]);
vi.mock("@/hooks/useCategories", () => {
  const categories = [
    { id: "vestidos", name: "Vestidos", isActive: true, icone: "moda" },
  ];
  return {
    categoriasEmMemoria: () => categories,
    useCategories: () => ({ categories, isLoading: false }),
  };
});
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: catalogo, loading: false }),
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
    // A troca de tela espera o pedaco de codigo da tela: aqui ele demora 40 ms,
    // como num celular lento. E' nessa janela, com o termo ja digitado e a
    // tela ainda a antiga, que uma limpeza presa ao TERMO (e nao a troca de
    // tela) apagaria o campo.
    prefetchViewPromise: () => {
      const espera = new Promise<void>((resolve) => setTimeout(resolve, 40));
      // O teste espera cada uma terminar antes de seguir (ver `afterEach`):
      // transicao pendente de um teste vazaria para o seguinte, porque o
      // historico do jsdom e' global.
      prefetchesPendentes.push(espera);
      return espera;
    },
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

// --- Buracos do jsdom -------------------------------------------------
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

describe("a busca do topo nao apaga o que a cliente digita fora da Home", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement | null = null;
  let telaComputador = false;

  beforeEach(() => {
    telaComputador = false;
    vi.stubGlobal("localStorage", dubleDeArmazem());
    vi.stubGlobal("sessionStorage", dubleDeArmazem());
    vi.stubGlobal("IntersectionObserver", ObservadorDeInterseccao);
    vi.stubGlobal("scrollTo", () => {});
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: telaComputador && consulta === "(min-width: 1024px)",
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
    // Toda troca de tela que o teste deixou pendente (a espera do pedaco de
    // codigo da tela) termina ANTES de desmontar: senao ela empurraria uma
    // entrada no historico global do jsdom no meio do teste seguinte.
    while (prefetchesPendentes.length > 0) {
      await Promise.all(prefetchesPendentes.splice(0));
      await act(async () => {});
    }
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

  // Espera por ESTADO, nao por tempo, e FORA do `act`: dentro de um `act`
  // assincrono o React segura todas as atualizacoes ate o fim da espera e
  // junta tudo num render so -- o tempo em que o termo ja existe e a tela
  // ainda e a antiga some, e o teste nao enxerga a limpeza precoce que e' o
  // defeito. Sob carga a troca de tela demora mais; a condicao e' que manda.
  const aguardar = async (condicao: () => void) => {
    // @ts-expect-error — bandeira interna do React para o `act`
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      await vi.waitFor(condicao, { timeout: 8000, interval: 20 });
    } finally {
      // @ts-expect-error — bandeira interna do React para o `act`
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    }
    await act(async () => {});
  };
  /**
   * Espera de relogio, so para provar que ALGO NAO acontece (nao navega, nao
   * apaga). Sob carga ela pode ser curta demais, e isso so deixa o teste
   * passar mais facil -- nunca o faz falhar sem motivo.
   */
  const esperarQueNadaAconteca = async (ms: number) => {
    // @ts-expect-error — bandeira interna do React para o `act`
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      await new Promise((resolve) => setTimeout(resolve, ms));
    } finally {
      // @ts-expect-error — bandeira interna do React para o `act`
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    }
    await act(async () => {});
  };
  const abrir = async () => {
    await act(async () => {
      raiz?.render(<App />);
    });
    await aguardar(() => {
      expect(container?.querySelector('input[name="search"]')).not.toBeNull();
      expect(container?.querySelector('[data-testid="home"]')).not.toBeNull();
    });
  };
  /** Clica e espera a tela de destino CHEGAR (pelo endereco), nao um tempo. */
  const irPara = async (marca: string, endereco: string) => {
    const botao = container?.querySelector<HTMLButtonElement>(
      `[data-testid="${marca}"]`,
    );
    if (!botao) throw new Error(`botão ${marca} não encontrado`);
    await act(async () => {
      botao.click();
    });
    await aguardar(() => {
      expect(caminho()).toBe(endereco);
    });
  };
  const campo = () => {
    const input = container?.querySelector<HTMLInputElement>(
      'input[name="search"]',
    );
    if (!input) throw new Error("campo de busca não encontrado");
    return input;
  };
  const digitar = async (texto: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      campo().focus();
      setter?.call(campo(), texto);
      campo().dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  /** Digita e espera o termo CHEGAR a Home (a barra o repassa apos 150 ms). */
  const digitarEEsperar = async (texto: string) => {
    await digitar(texto);
    await aguardar(() => {
      expect(termoDaHome()).toBe(texto);
    });
  };
  const termoDaHome = () =>
    container
      ?.querySelector('[data-testid="home"]')
      ?.getAttribute("data-busca");
  const caminho = () => globalThis.location.pathname;

  /** A cliente chegou a Home com o termo e o campo o mostra. */
  const aguardarNaHomeCom = async (texto: string) => {
    await aguardar(() => {
      expect(caminho()).toBe("/");
      expect(termoDaHome()).toBe(texto);
      expect(campo().value).toBe(texto);
    });
  };

  it("no carrinho, o termo NAO some e a cliente cai na Home com ele", async () => {
    await abrir();
    await irPara("carrinho", "/cart");

    await digitar("vestido");

    await aguardarNaHomeCom("vestido");
  });

  it("no produto, o termo NAO some e a cliente cai na Home com ele", async () => {
    await abrir();
    await irPara("produto", "/product-detail");

    await digitar("vestido");

    await aguardarNaHomeCom("vestido");
  });

  it("apertar Enter fora da Home tambem leva a Home com o termo", async () => {
    await abrir();
    await irPara("carrinho", "/cart");

    await digitar("vestido");
    await act(async () => {
      campo().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    await aguardarNaHomeCom("vestido");
  });

  it("na Home o termo continua valendo e a Home nao navega", async () => {
    await abrir();
    const empurrar = vi.spyOn(globalThis.history, "pushState");

    await digitar("vestido");
    await aguardarNaHomeCom("vestido");
    await esperarQueNadaAconteca(100);

    expect(caminho()).toBe("/");
    expect(empurrar).not.toHaveBeenCalled();
  });

  it("digitar letra por letra fora da Home cria UMA entrada de historico, nao uma por termo", async () => {
    await abrir();
    await irPara("carrinho", "/cart");
    const empurrar = vi.spyOn(globalThis.history, "pushState");

    for (const texto of ["ve", "ves", "vest", "vesti"]) {
      await digitar(texto);
      await aguardarNaHomeCom(texto);
    }
    await esperarQueNadaAconteca(100);

    expect(empurrar).toHaveBeenCalledTimes(1);
  });

  it("campo so com espacos fora da Home nao navega, e e zerado como antes", async () => {
    await abrir();
    await irPara("carrinho", "/cart");

    await digitar("   ");
    // O campo volta a ficar vazio (antes o App zerava o termo, e a barra
    // copiava o vazio de volta).
    await aguardar(() => {
      expect(campo().value).toBe("");
    });
    await esperarQueNadaAconteca(250);

    expect(caminho()).toBe("/cart");
    expect(campo().value).toBe("");
  });

  it("campo so com invisivel (U+200B, U+3164) fora da Home tambem nao navega e e zerado", async () => {
    await abrir();
    await irPara("carrinho", "/cart");

    await digitar("\u200B\u3164");
    await aguardar(() => {
      expect(campo().value).toBe("");
    });
    await esperarQueNadaAconteca(250);

    expect(caminho()).toBe("/cart");
    expect(campo().value).toBe("");
  });

  it("na tela de busca, digitar no topo NAO leva a Home (ela filtra sozinha)", async () => {
    // No celular /search esconde a busca do topo; no computador ela segue lá.
    telaComputador = true;
    await abrir();
    await irPara("tela-de-busca", "/search");

    await digitar("vestido");
    await aguardar(() => {
      expect(termoDaHome()).toBe("vestido");
    });
    // Tempo para uma navegacao indevida acontecer (150 ms da barra + 40 ms
    // da espera da tela).
    await esperarQueNadaAconteca(350);

    expect(caminho()).toBe("/search");
    expect(campo().value).toBe("vestido");
  });

  it("trocar de tela SEM buscar limpa a busca, como antes", async () => {
    await abrir();
    await digitarEEsperar("vestido");

    await irPara("carrinho", "/cart");

    await aguardar(() => {
      expect(campo().value).toBe("");
      expect(termoDaHome()).toBe("");
    });
  });

  const aguardarNoSobre = async () => {
    await aguardar(() => {
      expect(caminho()).toBe("/about-store");
      expect(
        container?.querySelector('[data-testid="tela-sobre-a-loja"]'),
      ).not.toBeNull();
      expect(campo().value).toBe("");
    });
  };

  const irAoSobreEVoltar = async () => {
    const link = Array.from(
      container?.querySelectorAll<HTMLButtonElement>(
        '[data-testid="rodape-das-politicas"] button',
      ) ?? [],
    ).find((botao) => botao.textContent?.trim() === "Sobre a loja");
    if (!link) throw new Error("Sobre a loja não encontrado no rodapé");
    await act(async () => link.click());
    await aguardarNoSobre();
    await act(async () => globalThis.history.back());
  };

  const buscarVestidoNaHome = async () => {
    await digitar("vestido");
    await act(async () => {
      campo().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await aguardarNaHomeCom("vestido");
  };

  it("voltar de Sobre a loja devolve a busca à Home sem reviver termo apagado", async () => {
    await abrir();
    await buscarVestidoNaHome();

    await irAoSobreEVoltar();
    await aguardarNaHomeCom("vestido");
    expect(globalThis.location.search).toBe("");

    // O primeiro Voltar pode criar a trava já existente da Home. Nesta nova
    // ida o termo fica na entrada que será reutilizada no teste do vazio.
    await irAoSobreEVoltar();
    await aguardarNaHomeCom("vestido");

    await digitarEEsperar("");
    await irAoSobreEVoltar();
    await aguardarNaHomeCom("");
  });

  it("Avançar para Sobre a loja e voltar não revive o termo apagado na Home", async () => {
    await abrir();
    await buscarVestidoNaHome();

    // O primeiro Voltar pode criar a trava da Home e descartar o Avançar.
    // A segunda ida e volta usa a entrada já protegida.
    await irAoSobreEVoltar();
    await aguardarNaHomeCom("vestido");
    await irAoSobreEVoltar();
    await aguardarNaHomeCom("vestido");

    await digitarEEsperar("");
    await act(async () => globalThis.history.forward());
    await aguardarNoSobre();
    await act(async () => globalThis.history.back());

    await aguardarNaHomeCom("");
  });

  it.each([
    ["home", "/"],
    ["carrinho", "/cart"],
    ["produto", "/product-detail"],
    ["tela-de-busca", "/search"],
  ])(
    "chip de categoria em %s leva à Home filtrada, sem termo de texto",
    async (origem, destino) => {
      if (origem === "tela-de-busca") telaComputador = true;
      await abrir();
      if (origem !== "home") {
        await irPara(origem, destino);
      }
      // Toca ANTES do debounce: preserva a origem fora da Home.
      await digitar("vest");
      const titulo = Array.from(container?.querySelectorAll("span") ?? []).find(
        (s) => s.textContent === "Categorias Encontradas",
      );
      const chip =
        titulo?.parentElement?.parentElement?.querySelector("button");
      expect(chip?.textContent).toContain("Vestidos");
      await act(async () => chip?.click());
      await aguardarNaHomeCom("");
      expect(
        new URLSearchParams(globalThis.location.search).get("category"),
      ).toBe("Vestidos");
      expect(
        container
          ?.querySelector('[data-testid="home"]')
          ?.getAttribute("data-categoria"),
      ).toBe("Vestidos");
      await esperarQueNadaAconteca(200);
      expect(campo().value).toBe("");
      expect(termoDaHome()).toBe("");
    },
  );

  it("abrir produto pela sugestão também preserva a busca ao voltar", async () => {
    await abrir();
    await digitarEEsperar("vestido");
    const sugestao = container
      ?.querySelector<HTMLButtonElement>("button img")
      ?.closest("button");
    expect(sugestao).not.toBeNull();
    await act(async () => sugestao?.click());
    await aguardar(() => expect(caminho()).toBe("/product-detail"));
    expect(campo().value).toBe("vestido");
    await act(async () => globalThis.history.back());
    await aguardarNaHomeCom("vestido");
  });

  it("tocar na sugestao ANTES dos 150 ms e voltar: campo e lista concordam", async () => {
    await abrir();
    await digitarEEsperar("vestido");
    // Acrescenta uma palavra e toca na sugestao sem esperar o envio: o App
    // continua com "vestido" e o texto novo nunca chega a ele.
    await digitar("vestido azul");
    const sugestao = container
      ?.querySelector<HTMLButtonElement>("button img")
      ?.closest("button");
    expect(sugestao).not.toBeNull();
    await act(async () => sugestao?.click());
    await aguardar(() => expect(caminho()).toBe("/product-detail"));

    await act(async () => globalThis.history.back());
    await aguardarNaHomeCom("vestido");
    await esperarQueNadaAconteca(250);

    expect(campo().value).toBe("vestido");
    expect(termoDaHome()).toBe("vestido");
  });

  it("abrir o produto e voltar preserva a busca e o campo do topo", async () => {
    await abrir();
    await digitarEEsperar("vestido");

    await irPara("produto", "/product-detail");
    expect(campo().value).toBe("vestido");
    expect(termoDaHome()).toBe("vestido");

    await act(async () => globalThis.history.back());
    await aguardarNaHomeCom("vestido");
  });
});
