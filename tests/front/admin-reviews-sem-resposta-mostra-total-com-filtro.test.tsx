// @vitest-environment jsdom
//
// Lote 357 (3): em Avaliações, o chip "Sem resposta" conta todas as sem
// resposta da loja (mesmo padrão de "Em moderação"). Com filtro de nota ou
// busca ativos, precisa qualificar o número com "(total)".
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const estado = {
    pendentesNoBanco: 3 as number | null,
    semRespostaNoBanco: 12 as number | null,
  };
  const getAllReviews = vi.fn(async (..._a: unknown[]) => ({
    total: 0,
    averageRating: 4.7,
    globalVerifiedCount: 10,
    globalRepliedCount: 6,
    globalTotal: 64,
    globalAverageRating: 4.7,
    globaisDisponiveis: true,
  }));
  return { estado, getAllReviews };
});

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({
    adminReviews: [],
    loading: false,
    erroDaListagemAdmin: null,
    getAllReviews: h.getAllReviews,
    deleteReview: vi.fn(async () => true),
    aprovarReview: vi.fn(async () => true),
    addMerchantReply: vi.fn(async () => true),
    subscribeToReviews: () => () => {},
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () =>
          Promise.resolve(
            h.estado.pendentesNoBanco === null
              ? { count: null, error: { message: "falhou" } }
              : { count: h.estado.pendentesNoBanco, error: null },
          ),
        or: () =>
          Promise.resolve(
            h.estado.semRespostaNoBanco === null
              ? { count: null, error: { message: "falhou" } }
              : { count: h.estado.semRespostaNoBanco, error: null },
          ),
      }),
    }),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true },
    isLoaded: true,
    updateConfig: vi.fn(async () => true),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("AdminReviewsView — chip 'Sem resposta' mostra '(total)' com filtro ou busca ativos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const armazem = new Map<string, string>();

  beforeEach(() => {
    h.estado.pendentesNoBanco = 3;
    h.estado.semRespostaNoBanco = 12;
    h.getAllReviews.mockClear();
    armazem.clear();
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montar() {
    const { AdminReviewsView } = await import("@/views/admin/AdminReviewsView");
    await act(async () => {
      raiz.render(<AdminReviewsView onNavigate={() => {}} active={true} />);
    });
    await act(async () => {
      await esperar();
    });
  }

  const norm = (t: string | null | undefined) =>
    (t ?? "").replace(/\s+/g, " ").trim();
  const textosDosChips = () => {
    const grupo = hospedeiro.querySelector(
      '[role="group"][aria-label="Filtrar por situação"]',
    );
    expect(grupo).not.toBeNull();
    return Array.from(grupo!.querySelectorAll("button")).map((b) =>
      norm(b.textContent),
    );
  };

  it("sem filtro de nota nem busca: chips mostram números sem '(total)'", async () => {
    await montar();
    expect(textosDosChips()).toEqual([
      "Todas",
      "Em moderação 3",
      "Sem resposta 12",
    ]);
  });

  it("com filtro de nota ativo: 'Sem resposta' e 'Em moderação' mostram '(total)'", async () => {
    armazem.set("admin_reviews_rating_filter", JSON.stringify(1));
    await montar();
    expect(textosDosChips()).toEqual([
      "Todas",
      "Em moderação 3 (total)",
      "Sem resposta 12 (total)",
    ]);
  });

  it("com busca ativa: 'Sem resposta' e 'Em moderação' mostram '(total)'", async () => {
    armazem.set("admin_reviews_search_query", JSON.stringify("caneta"));
    await montar();
    expect(textosDosChips()).toEqual([
      "Todas",
      "Em moderação 3 (total)",
      "Sem resposta 12 (total)",
    ]);
  });

  it("busca só com espaços não qualifica com '(total)'", async () => {
    armazem.set("admin_reviews_search_query", JSON.stringify("   "));
    await montar();
    expect(textosDosChips()).toEqual([
      "Todas",
      "Em moderação 3",
      "Sem resposta 12",
    ]);
  });

  it("quando a contagem falha com filtro ativo, mantém '—' (nunca '— (total)')", async () => {
    h.estado.pendentesNoBanco = null;
    h.estado.semRespostaNoBanco = null;
    armazem.set("admin_reviews_rating_filter", JSON.stringify(2));
    await montar();
    expect(textosDosChips()).toEqual([
      "Todas",
      "Em moderação —",
      "Sem resposta —",
    ]);
  });
});
