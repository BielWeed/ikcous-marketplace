// @vitest-environment jsdom
//
// Aviso de UMA avaliação (14/12/2026): o destino não levava qual era, e com mais de 10 na fila a tela abria na página 1
// sem ela. Agora o aviso leva o id e a data: a tela conta no banco quantas do mesmo filtro são mais novas, vai à página
// certa, rola até o cartão e o destaca — com a tela fechada ou já montada, sem apagar a resposta que se digitava.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const paginas = new Map<number, any[]>();
  const estado = {
    adminReviews: [] as any[],
    maisNovas: 0 as number | null,
    total: 30,
  };
  const getAllReviews = vi.fn(async (pagina: number, ..._a: unknown[]) => {
    estado.adminReviews = paginas.get(pagina) ?? [];
    return {
      total: estado.total,
      globalVerifiedCount: 0,
      globalRepliedCount: 0,
      globalTotal: 30,
      globalAverageRating: 4,
      globaisDisponiveis: true,
    };
  });
  // O que se perguntou ao banco para achar a página: [filtro, data].
  const perguntasDaPagina = [] as string[][];
  return { paginas, estado, getAllReviews, perguntasDaPagina };
});

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({
    adminReviews: h.estado.adminReviews,
    loading: false,
    erroDaListagemAdmin: null,
    getAllReviews: h.getAllReviews,
    deleteReview: vi.fn(async () => true),
    aprovarReview: vi.fn(async () => true),
    addMerchantReply: vi.fn(async () => true),
    subscribeToReviews: () => () => {},
  }),
}));

vi.mock("@/lib/supabase", () => {
  const maisNovas = (filtro: string) => ({
    gt: (coluna: string, valor: string) => {
      h.perguntasDaPagina.push([filtro, `${coluna}>${valor}`]);
      return Promise.resolve(
        h.estado.maisNovas === null
          ? { count: null, error: { message: "falhou" } }
          : { count: h.estado.maisNovas, error: null },
      );
    },
  });
  const contagem = { count: 30, error: null };
  return {
    supabase: {
      from: () => ({
        select: () => ({
          eq: (coluna: string, valor: string) =>
            Object.assign(
              Promise.resolve(contagem),
              maisNovas(`${coluna}=${valor}`),
            ),
          or: (regra: string) =>
            Object.assign(
              Promise.resolve(contagem),
              maisNovas(regra.replace(".is.null", " nulo")),
            ),
        }),
      }),
    },
  };
});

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

const esperar = () => new Promise<void>((r) => setTimeout(r, 30));

const avaliacao = (id: string, nome: string) => ({
  id,
  productId: "p-1",
  helpful: 0,
  createdAt: "2026-01-02T12:00:00.000Z",
  productName: "Caneta",
  customerName: nome,
  rating: 4,
  comment: "Chegou.",
  verified: true,
  status: "publicada",
});

const CITADA = { id: "r-citada", criadaEm: "2026-01-02T12:00:00.000Z" };

describe("AdminReviewsView — chegar pelo aviso mostra a avaliação citada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const armazem = new Map<string, string>();
  const rolagem = vi.fn();

  beforeEach(async () => {
    h.paginas.clear();
    h.paginas.set(0, [avaliacao("r-nova", "Ana")]);
    h.paginas.set(2, [avaliacao("r-citada", "Bia")]);
    h.estado.adminReviews = [];
    h.estado.maisNovas = 23;
    h.estado.total = 30;
    h.getAllReviews.mockClear();
    h.perguntasDaPagina.length = 0;
    rolagem.mockClear();
    Element.prototype.scrollIntoView = rolagem;
    armazem.clear();
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  const assentar = async () => {
    await act(async () => {
      await esperar();
    });
  };
  async function montar() {
    const { AdminReviewsView } = await import("@/views/admin/AdminReviewsView");
    await act(async () => {
      raiz.render(<AdminReviewsView onNavigate={() => {}} active={true} />);
    });
    await assentar();
  }
  async function chegar(opcoes: Record<string, unknown>) {
    const { limparGuardadosAoChegarPorAviso } = await import(
      "@/utils/chegada-por-aviso"
    );
    await act(async () => {
      limparGuardadosAoChegarPorAviso("admin-reviews", opcoes);
    });
    await assentar();
  }
  const cartao = (id: string) =>
    hospedeiro.querySelector<HTMLElement>(`[data-avaliacao="${id}"]`);
  const paginaPedida = () => h.getAllReviews.mock.calls.at(-1)?.[0];

  function esperarACitadaNaTela() {
    expect(paginaPedida()).toBe(2);
    expect(cartao("r-citada")).not.toBeNull();
    expect(cartao("r-citada")?.hasAttribute("data-destacada")).toBe(true);
    expect(rolagem.mock.contexts).toContain(cartao("r-citada"));
  }

  it("tela já montada: conta as sem resposta mais novas, vai à página dela, rola e destaca", async () => {
    await montar();
    await chegar({ soSemResposta: true, avaliacaoCitada: CITADA });

    expect(h.perguntasDaPagina).toEqual([
      ["merchant_reply nulo", `created_at>${CITADA.criadaEm}`],
    ]);
    esperarACitadaNaTela();
  });

  it("tela ainda por abrir: já abre na página dela", async () => {
    const { limparGuardadosAoChegarPorAviso } = await import(
      "@/utils/chegada-por-aviso"
    );
    limparGuardadosAoChegarPorAviso("admin-reviews", {
      soSemResposta: true,
      avaliacaoCitada: CITADA,
    });
    await montar();

    esperarACitadaNaTela();
  });

  it("aguardando aprovação: a conta é só entre as pendentes", async () => {
    await montar();
    await chegar({ soEmModeracao: true, avaliacaoCitada: CITADA });

    expect(h.perguntasDaPagina).toEqual([
      ["status=pendente", `created_at>${CITADA.criadaEm}`],
    ]);
    esperarACitadaNaTela();
  });

  it("já na primeira página: só rola e destaca; a próxima abertura comum não pula", async () => {
    h.paginas.set(0, [avaliacao("r-citada", "Bia")]);
    h.estado.maisNovas = 0;
    await montar();
    await chegar({ soSemResposta: true, avaliacaoCitada: CITADA });

    expect(paginaPedida()).toBe(0);
    expect(cartao("r-citada")?.hasAttribute("data-destacada")).toBe(true);

    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    h.perguntasDaPagina.length = 0;
    await montar();
    expect(h.perguntasDaPagina).toEqual([]);
  });

  it("a contagem falha: a lista segue na primeira página, sem erro", async () => {
    h.estado.maisNovas = null;
    await montar();
    await chegar({ soSemResposta: true, avaliacaoCitada: CITADA });

    expect(paginaPedida()).toBe(0);
    expect(cartao("r-nova")).not.toBeNull();
    expect(rolagem).not.toHaveBeenCalled();
  });

  it("a resposta que estava sendo digitada continua lá depois de o aviso trocar de página", async () => {
    await montar();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-label="Responder a Ana"]')
        ?.click();
    });
    const campo = () =>
      hospedeiro.querySelector<HTMLTextAreaElement>(
        '[aria-label="Sua resposta"]',
      );
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(campo(), "Obrigada, Ana!");
      campo()?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await chegar({ soSemResposta: true, avaliacaoCitada: CITADA });
    esperarACitadaNaTela();
    // De volta à primeira página pela chegada seguinte.
    h.estado.maisNovas = 0;
    await chegar({
      soSemResposta: true,
      avaliacaoCitada: { id: "r-nova", criadaEm: CITADA.criadaEm },
    });

    expect(campo()?.value).toBe("Obrigada, Ana!");
  });
});
