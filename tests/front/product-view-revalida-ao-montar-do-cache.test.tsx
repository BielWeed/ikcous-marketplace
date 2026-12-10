// @vitest-environment jsdom
//
// Defeito 1 (vitrine no celular, rede fraca): cliente recorrente abre
// `/product-detail?id=<uuid>` com catálogo já salvo no DataVault. O
// StoreContext hidrata do cofre e marca `loadingProducts = false` antes da
// rede responder (`catalogoDaRedeAplicado = false`), então o produto pausado
// ou excluído abria como ativo sem revalidar ao montar — e, se a rede falhasse,
// ficava na tela sem nenhum aviso de dado desatualizado.
//
// Esta suíte trava, com StoreProvider + ProductView reais:
//   1. ao montar vindo do cache (com catálogo inteiro ainda pendurado), dispara
//      `relerProduto(id)` imediatamente e tira produto pausado/excluído da
//      lista e do cofre sem esperar o catálogo;
//   2. se a conferência falhar por rede, exibe aviso `role="status"` com
//      "Tentar de novo", e o botão confere de novo e limpa o aviso ao vencer;
//   3. ao voltar o evento `online`, retenta a conferência automaticamente;
//   4. controle: não dispara leitura extra quando o catálogo da rede já foi
//      aplicado ou quando o produto já veio conferido na rede (`jaConferidoNaRede`).
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";
import type { Product } from "@/types";
import { ProductView } from "@/views/customer/ProductView";

type Resposta = {
  data: unknown;
  error: { message: string; code?: string } | null;
};

type Consulta = {
  tabela: string;
  chamadas: Array<[string, unknown[]]>;
  responder: (resposta: Resposta) => void;
  promessa: Promise<Resposta>;
};

const controle = vi.hoisted(() => ({
  produtosNoCofre: [] as Product[],
  consultas: [] as Consulta[],
  put: vi.fn(),
  deleteById: vi.fn(),
  replaceAll: vi.fn(),
  getById: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isAdmin: false,
    loading: false,
    user: null,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getById: controle.getById,
      getAll: vi.fn((store: string) =>
        Promise.resolve(store === "products" ? controle.produtosNoCofre : []),
      ),
      put: controle.put,
      deleteById: controle.deleteById,
      replaceAll: controle.replaceAll,
      setLastSync: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

vi.mock("@/lib/realtimeSyncEngine", () => ({
  RealtimeSyncEngine: {
    start: vi.fn(() => () => {}),
    onSync: vi.fn(() => () => {}),
  },
}));

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({
    reviews: [],
    loading: false,
    getReviewsByProduct: vi.fn(),
    markHelpful: vi.fn(),
    subscribeToReviews: vi.fn(() => () => {}),
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    trackRecommendationClick: vi.fn(),
    fetchRecommendations: vi.fn().mockResolvedValue([]),
  }),
}));

vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({
    isFavorite: () => false,
    toggleFavorite: vi.fn(),
  }),
}));

vi.mock("@/components/ui/custom/ProductQA", () => ({
  ProductQA: () => null,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
  }),
}));

function construtor(consulta: Consulta): unknown {
  const alvo = () => undefined;
  const proxy: unknown = new Proxy(alvo, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => void, erro: (e: unknown) => void) =>
          consulta.promessa.then(ok, erro);
      }
      return (...args: unknown[]) => {
        consulta.chamadas.push([String(prop), args]);
        return proxy;
      };
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      let responder!: (r: Resposta) => void;
      const promessa = new Promise<Resposta>((resolve) => {
        responder = resolve;
      });
      const consulta: Consulta = { tabela, chamadas: [], responder, promessa };
      if (tabela === "vw_produtos_public" || tabela === "vw_produtos_admin") {
        controle.consultas.push(consulta);
      } else {
        responder({ data: [], error: null });
      }
      return construtor(consulta);
    },
    rpc: () =>
      construtor({
        tabela: "rpc",
        chamadas: [],
        responder: () => {},
        promessa: Promise.resolve({ data: null, error: null }),
      }),
  },
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produtoDoCache(id = "prod-cache"): Product {
  return {
    id,
    name: "Vestido Floral",
    description: "Descrição de teste",
    price: 50,
    images: ["https://cdn.exemplo.com/vestido.jpg"],
    category: "vestidos",
    stock: 4,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    variants: [],
  };
}

function linhaDoBanco(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    nome: "Vestido Floral",
    descricao: "Descrição de teste",
    preco_venda: 50,
    estoque: 4,
    ativo: true,
    imagem_url: "https://cdn.exemplo.com/vestido.jpg",
    imagem_urls: ["https://cdn.exemplo.com/vestido.jpg"],
    categoria: "vestidos",
    data_cadastro: "2026-01-01T00:00:00.000Z",
    product_variants: [],
    ...extra,
  };
}

const ehConsultaPorId = (c: Consulta, id: string) =>
  c.chamadas.some(
    ([metodo, args]) => metodo === "eq" && args[0] === "id" && args[1] === id,
  );

describe("ProductView — revalidação imediata ao montar vindo do cache offline", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let estadoAtual: {
    products: Product[];
    catalogoDaRedeAplicado: boolean;
    produtoReleituraErro?: string | null;
  };

  function Palco({
    id,
    jaConferidoNaRede = false,
  }: {
    readonly id: string;
    readonly jaConferidoNaRede?: boolean;
  }) {
    const contexto = useStore();
    useEffect(() => {
      estadoAtual = contexto;
    });
    const produto = contexto.products.find((p) => p.id === id);
    if (!produto) return <div data-testid="produto-saiu" />;
    return (
      <ProductView
        product={produto}
        jaConferidoNaRede={jaConferidoNaRede}
        isFavorite={false}
        onToggleFavorite={() => {}}
        onAddToCart={() => {}}
        onBack={() => {}}
      />
    );
  }

  async function assentar() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function montar(jaConferidoNaRede = false) {
    await act(async () => {
      raiz.render(
        <StoreProvider>
          <Palco id="prod-cache" jaConferidoNaRede={jaConferidoNaRede} />
        </StoreProvider>,
      );
    });
    await assentar();
    await assentar();
  }

  async function responder(consulta: Consulta, resposta: Resposta) {
    await act(async () => {
      consulta.responder(resposta);
      await consulta.promessa;
    });
    await assentar();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    controle.produtosNoCofre = [produtoDoCache("prod-cache")];
    controle.consultas = [];
    controle.put.mockResolvedValue(undefined);
    controle.deleteById.mockResolvedValue(undefined);
    controle.replaceAll.mockResolvedValue(undefined);
    controle.getById.mockResolvedValue(null);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
      for (const consulta of controle.consultas) {
        consulta.responder({ data: [], error: null });
      }
    });
    await vi.advanceTimersByTimeAsync(0);
    hospedeiro.remove();
    document.getElementById("product-structured-data")?.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("produto pausado/excluído no cache: revalida ao montar e sai da tela e do cofre sem esperar o catálogo inteiro", async () => {
    await montar();

    // Consulta 0 = catálogo inteiro (ainda pendurado); consulta 1 = reler só o produto aberto.
    const porId = controle.consultas.filter((c) =>
      ehConsultaPorId(c, "prod-cache"),
    );
    expect(porId).toHaveLength(1);
    expect(estadoAtual.catalogoDaRedeAplicado).toBe(false);

    // O banco público não devolve a linha (pausado ou excluído), enquanto o catálogo segue pendurado.
    await responder(porId[0], { data: null, error: null });

    expect(estadoAtual.products).toEqual([]);
    expect(controle.deleteById).toHaveBeenCalledWith("products", "prod-cache");
    expect(
      hospedeiro.querySelector('[data-testid="produto-saiu"]'),
    ).not.toBeNull();
  });

  it("falha de rede na conferência: mostra aviso de dado desatualizado com 'Tentar de novo' e limpa ao atualizar", async () => {
    await montar();

    const porId = controle.consultas.filter((c) =>
      ehConsultaPorId(c, "prod-cache"),
    );
    expect(porId).toHaveLength(1);

    await responder(porId[0], {
      data: null,
      error: { message: "Failed to fetch" },
    });

    const aviso = hospedeiro.querySelector(
      '[data-produto-peca="aviso-desatualizado"]',
    );
    expect(aviso).not.toBeNull();
    expect(aviso?.getAttribute("role")).toBe("status");
    expect(aviso?.textContent).toContain("desatualizados");

    const botao = aviso?.querySelector("button");
    expect(botao?.textContent).toContain("Tentar de novo");

    await act(async () => {
      botao?.click();
    });
    await assentar();

    const releituras = controle.consultas.filter((c) =>
      ehConsultaPorId(c, "prod-cache"),
    );
    expect(releituras).toHaveLength(2);

    await responder(releituras[1], {
      data: linhaDoBanco("prod-cache", { preco_venda: 89 }),
      error: null,
    });

    expect(estadoAtual.products.find((p) => p.id === "prod-cache")?.price).toBe(
      89,
    );
    expect(
      hospedeiro.querySelector('[data-produto-peca="aviso-desatualizado"]'),
    ).toBeNull();
  });

  it("quando a internet volta (evento online), retenta conferir e remove produto pausado", async () => {
    await montar();

    const primeira = controle.consultas.find((c) =>
      ehConsultaPorId(c, "prod-cache"),
    );
    expect(primeira).toBeDefined();
    await responder(primeira!, {
      data: null,
      error: { message: "network offline" },
    });
    expect(
      hospedeiro.querySelector('[data-produto-peca="aviso-desatualizado"]'),
    ).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();

    const releituras = controle.consultas.filter((c) =>
      ehConsultaPorId(c, "prod-cache"),
    );
    expect(releituras).toHaveLength(2);

    await responder(releituras[1], { data: null, error: null });
    expect(estadoAtual.products).toEqual([]);
    expect(controle.deleteById).toHaveBeenCalledWith("products", "prod-cache");
  });

  it("controle: não dispara leitura extra quando o produto já veio conferido na rede", async () => {
    await montar(true);

    const porId = controle.consultas.filter((c) =>
      ehConsultaPorId(c, "prod-cache"),
    );
    expect(porId).toHaveLength(0);
  });

  it("controle: com o catálogo já confirmado pela rede, montar a ficha não dispara nova leitura", async () => {
    function ComAberturaTardia({ abrir }: { readonly abrir: boolean }) {
      const contexto = useStore();
      useEffect(() => {
        estadoAtual = contexto;
      });
      if (!abrir) return null;
      const produto = contexto.products.find((p) => p.id === "prod-cache");
      if (!produto) return null;
      return (
        <ProductView
          product={produto}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={() => {}}
          onBack={() => {}}
        />
      );
    }

    await act(async () => {
      raiz.render(
        <StoreProvider>
          <ComAberturaTardia abrir={false} />
        </StoreProvider>,
      );
    });
    await assentar();

    // Catálogo inteiro responde antes da ficha abrir.
    expect(controle.consultas).toHaveLength(1);
    await responder(controle.consultas[0], {
      data: [linhaDoBanco("prod-cache")],
      error: null,
    });
    expect(estadoAtual.catalogoDaRedeAplicado).toBe(true);

    await act(async () => {
      raiz.render(
        <StoreProvider>
          <ComAberturaTardia abrir={true} />
        </StoreProvider>,
      );
    });
    await assentar();

    const porId = controle.consultas.filter((c) =>
      ehConsultaPorId(c, "prod-cache"),
    );
    expect(porId).toHaveLength(0);
  });
});
