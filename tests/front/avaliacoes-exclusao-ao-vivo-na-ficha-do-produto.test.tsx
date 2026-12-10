// @vitest-environment jsdom
import { useReviews } from "@/hooks/useReviews";
import {
  esquecerAvaliacoesGuardadas,
  getReviewsCache,
} from "@/lib/cache-de-avaliacoes";
import type { Product } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type AvaliacaoDoBanco = {
  id: string;
  product_id: string;
  user_id: string;
  rating: number;
  comment: string;
  verified: boolean;
  status: "publicada" | "pendente";
  helpful: number;
  created_at: string;
  merchant_reply: string | null;
  user: { nome_publico: string; avatar_url: string | null };
};

type EventoDeAvaliacao =
  | { eventType: "INSERT" | "UPDATE"; new: { product_id: string } }
  | { eventType: "DELETE"; old: { id: string } };

type OuvinteDeAvaliacao = {
  filtro: { event: string; table: string; filter?: string };
  callback: (evento: EventoDeAvaliacao) => void;
};

const h = vi.hoisted(() => {
  const ouvintesBc: Array<(evento: { data: unknown }) => void> = [];
  const enviadasBc: Array<{ nome: string; mensagem: unknown }> = [];

  class BroadcastChannelFalso {
    nome: string;
    constructor(nome: string) {
      this.nome = nome;
    }
    postMessage(mensagem: unknown): void {
      enviadasBc.push({ nome: this.nome, mensagem });
    }
    addEventListener(
      _tipo: string,
      ouvinte: (evento: { data: unknown }) => void,
    ): void {
      ouvintesBc.push(ouvinte);
    }
    removeEventListener(
      _tipo: string,
      ouvinte: (evento: { data: unknown }) => void,
    ): void {
      const indice = ouvintesBc.indexOf(ouvinte);
      if (indice !== -1) ouvintesBc.splice(indice, 1);
    }
    close(): void {}
  }

  vi.stubGlobal("BroadcastChannel", BroadcastChannelFalso);

  return {
    isLeader: true,
    ouvintes: [] as OuvinteDeAvaliacao[],
    ouvintesBc,
    enviadasBc,
    linhas: [] as AvaliacaoDoBanco[],
    porNota: [0, 0, 0, 0, 0] as number[],
    leiturasDeReviews: 0,
    recomendar: vi.fn().mockResolvedValue([]),
    rastrear: vi.fn(),
    relerProduto: vi.fn().mockResolvedValue(null),
  };
});

function publicarEvento(evento: EventoDeAvaliacao) {
  for (const { filtro, callback } of h.ouvintes) {
    if (filtro.event !== "*" && filtro.event !== evento.eventType) continue;
    // Sem REPLICA IDENTITY FULL, o DELETE chega só com a PK (`old.id`) e não
    // casa com nenhum ouvinte que filtre por `product_id`.
    if (
      filtro.filter &&
      (evento.eventType === "DELETE" ||
        filtro.filter !== `product_id=eq.${evento.new.product_id}`)
    )
      continue;
    callback(evento);
  }
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: () => {
      const canal = {
        on(
          _tipo: string,
          filtro: OuvinteDeAvaliacao["filtro"],
          callback: (evento: EventoDeAvaliacao) => void,
        ) {
          if (filtro.table === "reviews") {
            h.ouvintes.push({ filtro, callback });
          }
          return canal;
        },
        subscribe: (cb?: (status: string) => void) => {
          cb?.("SUBSCRIBED");
          return canal;
        },
      };
      return canal;
    },
    removeChannel: vi.fn(() => Promise.resolve()),
    from: (tabela: string) => {
      let head = false;
      let nota = 0;
      let limite: number | undefined;
      const builder: Record<string, unknown> = {};
      builder.select = (_campos: string, opcoes?: { head?: boolean }) => {
        if (opcoes?.head) head = true;
        return builder;
      };
      builder.eq = (coluna: string, valor: unknown) => {
        if (coluna === "rating") nota = Number(valor);
        return builder;
      };
      builder.in = () => builder;
      builder.order = () => builder;
      builder.limit = (n: number) => {
        limite = n;
        return builder;
      };
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      builder.then = (resolve: (v: unknown) => unknown) => {
        if (tabela === "reviews" && head) {
          return Promise.resolve({
            data: null,
            count: h.porNota.at(nota - 1) ?? 0,
            error: null,
          }).then(resolve);
        }
        if (tabela === "reviews") {
          h.leiturasDeReviews += 1;
          const fatia =
            limite !== undefined ? h.linhas.slice(0, limite) : h.linhas;
          return Promise.resolve({ data: fatia, error: null }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return builder;
    },
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "cliente-1" }, isAdmin: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.isLeader }),
}));
vi.mock("@/utils/admin_cache", () => ({
  cachedReviewsData: null,
  setCachedReviewsData: vi.fn(),
  lerGeracaoDosCachesDeAdmin: () => 0,
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    fetchRecommendations: h.recomendar,
    trackRecommendationClick: h.rastrear,
  }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({ isFavorite: () => false, toggleFavorite: vi.fn() }),
}));
vi.mock("@/components/ui/custom/ProductQA", () => ({ ProductQA: () => null }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true },
    isLoaded: true,
    relerProduto: h.relerProduto,
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class Observador {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function criarStorageFake() {
  const dados = new Map<string, string>();
  return {
    getItem: (k: string) => dados.get(k) ?? null,
    setItem: (k: string, v: string) => {
      dados.set(k, v);
    },
    removeItem: (k: string) => {
      dados.delete(k);
    },
    clear: () => {
      dados.clear();
    },
    key: (indice: number) => [...dados.keys()].at(indice) ?? null,
    get length() {
      return dados.size;
    },
  };
}

const produto: Product = {
  id: "produto-a",
  name: "Produto Avaliado",
  description: "",
  price: 50,
  images: [],
  category: "geral",
  stock: 10,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: "2026-10-01T12:00:00Z",
  rating: 4,
  reviewCount: 2,
};

function criarLinha(id: string, comment: string, rating = 5): AvaliacaoDoBanco {
  return {
    id,
    product_id: produto.id,
    user_id: `autor-${id}`,
    rating,
    comment,
    verified: true,
    status: "publicada",
    helpful: 0,
    created_at: "2026-11-01T12:00:00Z",
    merchant_reply: null,
    user: { nome_publico: `Cliente ${id}`, avatar_url: null },
  };
}

let raiz: Root;
let host: HTMLDivElement;

beforeEach(() => {
  h.isLeader = true;
  h.ouvintes = [];
  h.ouvintesBc.length = 0;
  h.enviadasBc.length = 0;
  h.linhas = [
    criarLinha("rev-1", "Ótima compra", 5),
    criarLinha("rev-2", "Chegou rápido", 3),
  ];
  h.porNota = [0, 0, 1, 0, 1];
  h.leiturasDeReviews = 0;
  vi.stubGlobal("localStorage", criarStorageFake());
  esquecerAvaliacoesGuardadas();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("IntersectionObserver", Observador);
  vi.stubGlobal("CSS", { escape: (s: string) => s });
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  host.remove();
  document.getElementById("product-structured-data")?.remove();
  esquecerAvaliacoesGuardadas();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const navegar = vi.fn();

async function mostrar() {
  const { ProductView } = await import("@/views/customer/ProductView");
  await act(async () => {
    raiz.render(
      <ProductView
        product={produto}
        isFavorite={false}
        onToggleFavorite={navegar}
        onAddToCart={navegar}
        onBack={navegar}
      />,
    );
  });
}

it("avaliação excluída pela lojista (DELETE só com id) some ao vivo da ficha e do cache", async () => {
  await mostrar();
  const secao = host.querySelector("#reviews-section")!;
  expect(secao.textContent).toContain("Ótima compra");
  expect(secao.textContent).toContain("Chegou rápido");
  expect(secao.textContent).toContain("2 opiniões dos consumidores");
  expect(h.leiturasDeReviews).toBe(1);

  // DELETE de outro produto não mexe na lista nem consulta o banco de novo.
  await act(async () => {
    publicarEvento({
      eventType: "DELETE",
      old: { id: "rev-de-outro-produto" },
    });
  });
  expect(secao.textContent).toContain("Ótima compra");
  expect(secao.textContent).toContain("Chegou rápido");
  expect(h.leiturasDeReviews).toBe(1);
  expect(h.enviadasBc).toContainEqual({
    nome: "ikcous_reviews_sync",
    mensagem: {
      type: "reviews_change",
      avaliacaoExcluidaId: "rev-de-outro-produto",
    },
  });

  // DELETE da primeira avaliação deste produto: some ao vivo e sai do cache.
  await act(async () => {
    publicarEvento({ eventType: "DELETE", old: { id: "rev-1" } });
  });
  expect(secao.textContent).not.toContain("Ótima compra");
  expect(secao.textContent).toContain("Chegou rápido");
  expect(secao.textContent).toContain("1 opinião dos consumidores");
  expect(getReviewsCache(produto.id)?.map((r) => r.id)).toEqual(["rev-2"]);
  expect(h.leiturasDeReviews).toBe(1);
  expect(h.enviadasBc.at(-1)).toEqual({
    nome: "ikcous_reviews_sync",
    mensagem: { type: "reviews_change", avaliacaoExcluidaId: "rev-1" },
  });

  // DELETE da última avaliação: volta a exibir estado vazio honesto.
  await act(async () => {
    publicarEvento({ eventType: "DELETE", old: { id: "rev-2" } });
  });
  expect(secao.textContent).not.toContain("Chegou rápido");
  expect(secao.textContent).toContain("Ainda sem avaliações");
  expect(secao.textContent).toContain("Sem avaliações ainda");
  expect(getReviewsCache(produto.id)).toEqual([]);
});

it("aba seguidora remove só a avaliação excluída pelo repasse sem reler do banco", async () => {
  h.isLeader = false;
  await mostrar();
  const secao = host.querySelector("#reviews-section")!;
  expect(secao.textContent).toContain("Ótima compra");
  expect(secao.textContent).toContain("Chegou rápido");
  expect(h.leiturasDeReviews).toBe(1);

  await act(async () => {
    for (const ouvinte of h.ouvintesBc) {
      ouvinte({
        data: { type: "reviews_change", avaliacaoExcluidaId: "rev-1" },
      });
    }
  });

  expect(secao.textContent).not.toContain("Ótima compra");
  expect(secao.textContent).toContain("Chegou rápido");
  expect(getReviewsCache(produto.id)?.map((r) => r.id)).toEqual(["rev-2"]);
  expect(h.leiturasDeReviews).toBe(1);
});

it("produto com mais de 20 avaliações: DELETE da lista remove na hora e relê para atualizar a contagem", async () => {
  h.linhas = Array.from({ length: 25 }, (_, i) =>
    criarLinha(`rev-${i + 1}`, `Comentário ${i + 1}.`, 5),
  );
  h.porNota = [0, 0, 0, 0, 25];

  await mostrar();
  const secao = host.querySelector("#reviews-section")!;
  expect(secao.textContent).toContain("Comentário 1.");
  expect(secao.textContent).toContain("25 opiniões dos consumidores");
  expect(h.leiturasDeReviews).toBe(1);

  h.linhas = h.linhas.filter((r) => r.id !== "rev-1");
  h.porNota = [0, 0, 0, 0, 24];

  await act(async () => {
    publicarEvento({ eventType: "DELETE", old: { id: "rev-1" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(secao.textContent).not.toContain("Comentário 1.");
  expect(secao.textContent).toContain("24 opiniões dos consumidores");
  expect(h.leiturasDeReviews).toBe(2);
});

it("painel líder que recebe DELETE relê o painel e repassa avaliacaoExcluidaId uma vez às abas", async () => {
  const aoMudar = vi.fn();
  function SondaPainel() {
    const { subscribeToReviews } = useReviews();
    useEffect(
      () => subscribeToReviews(aoMudar, undefined),
      [subscribeToReviews],
    );
    return null;
  }

  await act(async () => {
    raiz.render(<SondaPainel />);
  });

  await act(async () => {
    publicarEvento({ eventType: "DELETE", old: { id: "rev-99" } });
  });

  expect(aoMudar).toHaveBeenCalledTimes(1);
  expect(h.enviadasBc).toEqual([
    {
      nome: "ikcous_reviews_sync",
      mensagem: { type: "reviews_change", avaliacaoExcluidaId: "rev-99" },
    },
  ]);
});
