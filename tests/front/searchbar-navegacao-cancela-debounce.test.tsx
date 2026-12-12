// @vitest-environment jsdom
import type { Product, View } from "@/types";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do ambiente de testes React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const estado = vi.hoisted(() => ({
  computador: false,
}));

const catalogo: Product[] = [
  {
    id: "p-camiseta",
    name: "Camiseta Azul",
    description: "",
    price: 100,
    images: [],
    category: "Roupas",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  },
];

vi.mock("@/hooks/useTelaDeComputador", () => ({
  useTelaDeComputador: () => estado.computador,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste", logoUrl: null } }),
}));
vi.mock("@/contexts/NotificationContextCore", () => ({
  useNotificationCenter: () => ({ unreadCount: 0 }),
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({ cart: [] }),
  useCartState: () => ({ cartCount: 0 }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], isLoading: false }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: catalogo }),
}));
vi.mock("@/components/pwa/IlhaDeAtualizacao", () => ({
  IlhaDeAtualizacao: () => null,
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { CabecalhoCliente } from "@/components/desktop/CabecalhoCliente";
import { SearchBar } from "@/components/ui/custom/SearchBar";

describe("SearchBar — mudanca de tela cancela debounce pendente", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    estado.computador = false;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
  });

  const campo = () =>
    hospedeiro.querySelector("#global-search") as HTMLInputElement;

  async function digitar(texto: string) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      campo().focus();
      setter?.call(campo(), texto);
      campo().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const avancar = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("home -> cart antes de 150ms via CabecalhoCliente cancela debounce, restaura valor e fecha dropdown", async () => {
    const onSearch = vi.fn();

    function Casca({ view }: { view: View }) {
      const [query] = useState("");
      return (
        <CabecalhoCliente
          currentView={view}
          onNavigate={() => {}}
          searchQuery={query}
          onSearch={onSearch}
          selectedCategory="Todas"
          onCategorySelect={() => {}}
          onCategoryChange={() => {}}
          onOpenNotifications={() => {}}
        >
          <SearchBar value={query} onChange={onSearch} />
        </CabecalhoCliente>
      );
    }

    await act(async () => {
      raiz.render(<Casca view="home" />);
    });

    await digitar("camiseta");
    expect(hospedeiro.textContent).toContain("Camiseta Azul");

    await avancar(80);
    await act(async () => {
      raiz.render(<Casca view="cart" />);
    });

    await avancar(200);

    expect(onSearch).not.toHaveBeenCalled();
    expect(campo().value).toBe("");
    expect(hospedeiro.textContent).not.toContain("Camiseta Azul");
  });

  it("favorites -> home sem busca emitida via CabecalhoCliente desktop cancela debounce e restaura campo", async () => {
    estado.computador = true;
    const onSearch = vi.fn();

    function CascaDesktop({ view }: { view: View }) {
      const [query] = useState("");
      return (
        <CabecalhoCliente
          currentView={view}
          onNavigate={() => {}}
          searchQuery={query}
          onSearch={onSearch}
          selectedCategory="Todas"
          onCategorySelect={() => {}}
          onCategoryChange={() => {}}
          onOpenNotifications={() => {}}
        >
          <span />
        </CabecalhoCliente>
      );
    }

    await act(async () => {
      raiz.render(<CascaDesktop view="favorites" />);
      await import("@/components/desktop/CabecalhoDoComputador");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    await digitar("camiseta");
    await avancar(50);

    // Simula clique no Logo / Inicio sem ter emitido busca em favorites
    await act(async () => {
      raiz.render(<CascaDesktop view="home" />);
    });

    await avancar(200);

    expect(onSearch).not.toHaveBeenCalled();
    expect(campo().value).toBe("");
    expect(hospedeiro.textContent).not.toContain("Camiseta Azul");
  });

  it("controle positivo (enviouNaTelaRef): emitiu busca em favorites e seguiu digitando antes de chegar na home NAO descarta o texto", async () => {
    const onSearch = vi.fn();

    function CascaComTransicao({ view }: { view: View }) {
      const [query, setQuery] = useState("");
      return (
        <CabecalhoCliente
          currentView={view}
          onNavigate={() => {}}
          searchQuery={query}
          onSearch={(termo) => {
            onSearch(termo);
            setQuery(termo);
          }}
          selectedCategory="Todas"
          onCategorySelect={() => {}}
          onCategoryChange={() => {}}
          onOpenNotifications={() => {}}
        >
          <SearchBar
            value={query}
            onChange={(termo) => {
              onSearch(termo);
              setQuery(termo);
            }}
          />
        </CabecalhoCliente>
      );
    }

    await act(async () => {
      raiz.render(<CascaComTransicao view="favorites" />);
    });

    await digitar("camis");
    // Dispara debounce em "favorites" -> registra enviouNaTelaRef = "favorites"
    await avancar(160);
    expect(onSearch).toHaveBeenCalledWith("camis");

    // Continua digitando enquanto a ida para a Home ainda esta em andamento
    await digitar("camiseta");
    await avancar(50);

    // Chega na Home: prev === "favorites" === enviouNaTelaRef.current -> protege!
    await act(async () => {
      raiz.render(<CascaComTransicao view="home" />);
    });

    expect(campo().value).toBe("camiseta");

    await avancar(150);
    expect(onSearch).toHaveBeenLastCalledWith("camiseta");
    expect(campo().value).toBe("camiseta");
  });

  it("controle positivo via Enter: enviouNaTelaRef protege continuacao da digitacao ao ir para Home", async () => {
    const onSearch = vi.fn();

    function CascaEnter({ view }: { view: View }) {
      const [query, setQuery] = useState("");
      return (
        <CabecalhoCliente
          currentView={view}
          onNavigate={() => {}}
          searchQuery={query}
          onSearch={(termo) => {
            onSearch(termo);
            setQuery(termo);
          }}
          selectedCategory="Todas"
          onCategorySelect={() => {}}
          onCategoryChange={() => {}}
          onOpenNotifications={() => {}}
        >
          <SearchBar
            value={query}
            onChange={(...args) => {
              const [termo] = args;
              onSearch(...args);
              setQuery(termo);
            }}
          />
        </CabecalhoCliente>
      );
    }

    await act(async () => {
      raiz.render(<CascaEnter view="favorites" />);
    });

    await digitar("camis");
    await act(async () => {
      campo().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(onSearch).toHaveBeenCalledWith("camis", true);

    await digitar("camiseta azul");
    await act(async () => {
      raiz.render(<CascaEnter view="home" />);
    });
    expect(campo().value).toBe("camiseta azul");

    await avancar(200);
    expect(onSearch).toHaveBeenLastCalledWith("camiseta azul");
  });

  it("controle positivo via sugestao de texto e Ver todos com prop telaAtual", async () => {
    const onSearch = vi.fn();

    function WrapperDireto({ view }: { view: View }) {
      const [query, setQuery] = useState("");
      return (
        <SearchBar
          telaAtual={view}
          value={query}
          onChange={(...args) => {
            const [termo] = args;
            onSearch(...args);
            setQuery(termo);
          }}
        />
      );
    }

    await act(async () => {
      raiz.render(<WrapperDireto view="cart" />);
    });

    await digitar("camis");
    const chipSugestao = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Camiseta",
    );
    expect(chipSugestao).toBeDefined();
    await act(async () => {
      chipSugestao?.click();
    });
    expect(onSearch).toHaveBeenCalledWith("Camiseta", true);

    await digitar("Camiseta A");
    await act(async () => {
      raiz.render(<WrapperDireto view="home" />);
    });
    expect(campo().value).toBe("Camiseta A");

    // Tambem valida "Ver todos" saindo de notifications -> home
    await act(async () => {
      raiz.render(<WrapperDireto view="notifications" />);
    });
    await digitar("camis");
    const botaoVerTodos = Array.from(
      hospedeiro.querySelectorAll("button"),
    ).find((b) => b.textContent?.includes("Ver todos os resultados"));
    expect(botaoVerTodos).toBeDefined();
    await act(async () => {
      botaoVerTodos?.click();
    });
    expect(onSearch).toHaveBeenCalledWith("camis", true);

    await digitar("camiseta");
    await act(async () => {
      raiz.render(<WrapperDireto view="home" />);
    });
    expect(campo().value).toBe("camiseta");

    await avancar(200);
    expect(onSearch).toHaveBeenLastCalledWith("camiseta");
  });

  it("busca emitida em search + novo rascunho < 150ms + search -> home cancela debounce, restaura value e fecha dropdown", async () => {
    const onSearch = vi.fn();

    function CascaSearch({ view }: { view: View }) {
      const [query, setQuery] = useState("");
      return (
        <CabecalhoCliente
          currentView={view}
          onNavigate={() => {}}
          searchQuery={query}
          onSearch={(termo) => {
            onSearch(termo);
            setQuery(termo);
          }}
          selectedCategory="Todas"
          onCategorySelect={() => {}}
          onCategoryChange={() => {}}
          onOpenNotifications={() => {}}
        >
          <SearchBar
            value={query}
            onChange={(termo) => {
              onSearch(termo);
              setQuery(termo);
            }}
          />
        </CabecalhoCliente>
      );
    }

    await act(async () => {
      raiz.render(<CascaSearch view="search" />);
    });

    // Emite busca dentro da view "search" (App.handleSearch nao navega para home)
    await digitar("camis");
    await avancar(160);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenLastCalledWith("camis");

    // Digita novo rascunho < 150ms e clica no Logo/Inicio ("search" -> "home")
    await digitar("camiseta");
    expect(hospedeiro.textContent).toContain("Camiseta Azul");
    await avancar(50);

    await act(async () => {
      raiz.render(<CascaSearch view="home" />);
    });

    await avancar(200);

    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(campo().value).toBe("camis");
    expect(hospedeiro.textContent).not.toContain("Camiseta Azul");
  });

  it("controle null -> home (sem provider e depois telaAtual='home') cancela debounce, restaura value e fecha dropdown", async () => {
    const onSearch = vi.fn();

    function SemProvider({ view }: { view?: View }) {
      const [query] = useState("");
      return <SearchBar telaAtual={view} value={query} onChange={onSearch} />;
    }

    await act(async () => {
      raiz.render(<SemProvider />);
    });

    await digitar("camiseta");
    expect(hospedeiro.textContent).toContain("Camiseta Azul");
    await avancar(50);

    await act(async () => {
      raiz.render(<SemProvider view="home" />);
    });

    await avancar(200);

    expect(onSearch).not.toHaveBeenCalled();
    expect(campo().value).toBe("");
    expect(hospedeiro.textContent).not.toContain("Camiseta Azul");
  });
});
