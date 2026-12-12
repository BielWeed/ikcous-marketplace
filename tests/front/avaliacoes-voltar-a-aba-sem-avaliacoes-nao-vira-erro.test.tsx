// @vitest-environment jsdom
import { useReviews } from "@/hooks/useReviews";
import {
  esquecerAvaliacoesGuardadas,
  getReviewsCache,
  updateReviewsCache,
} from "@/lib/cache-de-avaliacoes";
import type { Product } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage() {}
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  return {
    ler: vi.fn(),
    recomendar: vi.fn().mockResolvedValue([]),
    rastrear: vi.fn(),
    relerProduto: vi.fn().mockResolvedValue(null),
  };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ order: () => ({ limit: h.ler }) }),
      }),
    }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, isAdmin: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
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
  id: "produto-sem-avaliacoes",
  name: "Produto Sem Avaliações",
  description: "",
  price: 10,
  images: [],
  category: "geral",
  stock: 10,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: "2026-10-01T12:00:00Z",
  reviewCount: 0,
};

let raiz: Root;
let host: HTMLDivElement;
let agora = Date.parse("2026-12-10T12:00:00.000Z");

beforeEach(() => {
  agora = Date.parse("2026-12-10T12:00:00.000Z");
  vi.spyOn(Date, "now").mockImplementation(() => agora);
  h.ler.mockReset();
  h.relerProduto.mockClear();
  vi.mocked(toast.error).mockClear();
  vi.stubGlobal("localStorage", criarStorageFake());
  esquecerAvaliacoesGuardadas();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("IntersectionObserver", Observador);
  vi.stubGlobal("CSS", { escape: (s: string) => s });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => "visible",
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  host.remove();
  document.getElementById("product-structured-data")?.remove();
  esquecerAvaliacoesGuardadas();
  Reflect.deleteProperty(document, "visibilityState");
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

async function voltarAAbaDepoisDaJanela() {
  await act(async () => {
    agora += 31_000;
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

it("produto sem avaliações: voltar à aba com internet fraca mantém 'Ainda sem avaliações' sem erro nem toast", async () => {
  h.ler
    .mockResolvedValueOnce({ data: [], error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "sem rede" } });

  await mostrar();
  const secao = host.querySelector("#reviews-section")!;
  expect(secao.textContent).toContain("Ainda sem avaliações");
  expect(secao.querySelector('[role="alert"]')).toBeNull();
  expect(getReviewsCache(produto.id)).toEqual([]);
  expect(toast.error).not.toHaveBeenCalled();

  await voltarAAbaDepoisDaJanela();

  expect(h.ler).toHaveBeenCalledTimes(2);
  expect(secao.querySelector('[role="alert"]')).toBeNull();
  expect(secao.textContent).toContain("Ainda sem avaliações");
  expect(secao.textContent).not.toContain(
    "Não foi possível carregar as avaliações",
  );
  expect(toast.error).not.toHaveBeenCalled();
});

it("useReviews: lista vazia já lida com sucesso não vira erro quando uma releitura falha", async () => {
  h.ler
    .mockResolvedValueOnce({ data: [], error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "sem rede" } });

  let api: ReturnType<typeof useReviews> | undefined;
  function Sonda() {
    const atual = useReviews();
    useEffect(() => {
      api = atual;
    });
    return null;
  }

  await act(async () => {
    raiz.render(<Sonda />);
  });
  await act(async () => {
    await api!.getReviewsByProduct(produto.id);
  });
  expect(api!.reviews).toEqual([]);
  expect(api!.produtoRespondido).toBe(produto.id);
  expect(api!.erroDaListagemProduto).toBeNull();

  await act(async () => {
    await api!.getReviewsByProduct(produto.id);
  });

  expect(h.ler).toHaveBeenCalledTimes(2);
  expect(api!.erroDaListagemProduto).toBeNull();
  expect(api!.reviews).toEqual([]);
  expect(toast.error).not.toHaveBeenCalled();
});

it("controle: se a primeira carga falhou, voltar à aba sem rede mantém o erro e recupera quando a rede volta", async () => {
  h.ler
    .mockResolvedValueOnce({ data: null, error: { message: "sem rede" } })
    .mockResolvedValueOnce({ data: null, error: { message: "ainda sem rede" } })
    .mockResolvedValueOnce({ data: [], error: null });

  await mostrar();
  const secao = host.querySelector("#reviews-section")!;
  expect(secao.querySelector('[role="alert"]')).not.toBeNull();
  expect(secao.textContent).not.toContain("Ainda sem avaliações");
  expect(toast.error).toHaveBeenCalledTimes(1);

  await voltarAAbaDepoisDaJanela();
  expect(h.ler).toHaveBeenCalledTimes(2);
  expect(secao.querySelector('[role="alert"]')).not.toBeNull();
  expect(secao.textContent).not.toContain("Ainda sem avaliações");
  expect(toast.error).toHaveBeenCalledTimes(1);

  await voltarAAbaDepoisDaJanela();
  expect(h.ler).toHaveBeenCalledTimes(3);
  expect(secao.querySelector('[role="alert"]')).toBeNull();
  expect(secao.textContent).toContain("Ainda sem avaliações");
});

it("useReviews: lista guardada vazia mantém loading true até a resposta", async () => {
  const produtoUuid = "44444444-4444-4444-8444-444444444444";
  updateReviewsCache(produtoUuid, []);
  let resolver!: (res: { data: unknown[]; error: null }) => void;
  h.ler.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolver = resolve;
      }),
  );

  let api: ReturnType<typeof useReviews> | undefined;
  function Sonda() {
    const atual = useReviews();
    useEffect(() => {
      api = atual;
    });
    return null;
  }

  await act(async () => {
    raiz.render(<Sonda />);
  });
  await act(async () => {
    void api!.getReviewsByProduct(produtoUuid);
  });

  expect(api!.loading).toBe(true);

  await act(async () => {
    resolver({ data: [], error: null });
  });

  expect(api!.loading).toBe(false);
  expect(api!.produtoRespondido).toBe(produtoUuid);
});
