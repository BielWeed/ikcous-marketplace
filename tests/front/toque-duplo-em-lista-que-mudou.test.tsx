// @vitest-environment jsdom
//
// Três botões do painel gravam com 1 toque e ficam (ou passam a ficar) sob o
// dedo que acabou de tocar: o "Excluir" da confirmação que nasce no lugar da
// lixeira, o "Aprovar" da próxima avaliação que sobe na fila de moderação e o
// "Pausar"/"Ativar" do produto depois que a lista muda. O segundo toque de um
// toque duplo é ignorado por 450 ms contados da MUDANÇA na tela, não do clique:
// a releitura pode demorar.
import { ConfirmarExclusao } from "@/components/admin/atendimento/controles";
import { act, useState } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  avaliacoesIniciais: [] as any[],
  definirAvaliacoes: (_l: any) => {},
  getAllReviews: vi.fn(),
  aprovarReview: vi.fn(),
  produtosIniciais: [] as any[],
  definirProdutos: (_l: any) => {},
  loadProducts: vi.fn(),
  toggleProductStatus: vi.fn(),
}));

vi.mock("@/hooks/useReviews", async () => {
  const { useState } = await import("react");
  const subscribeToReviews = () => () => {};
  const deleteReview = vi.fn();
  const addMerchantReply = vi.fn();
  return {
    useReviews: () => {
      const [adminReviews, definir] = useState(h.avaliacoesIniciais);
      h.definirAvaliacoes = definir;
      return {
        adminReviews,
        loading: false,
        getAllReviews: h.getAllReviews,
        deleteReview,
        aprovarReview: h.aprovarReview,
        addMerchantReply,
        subscribeToReviews,
      };
    },
  };
});
vi.mock("@/hooks/useProducts", async () => {
  const { useState } = await import("react");
  const estaveis = {
    deleteProduct: vi.fn(),
    addProduct: vi.fn(),
    loadProductsSemCusto: vi.fn(),
    copiarImagemParaDuplicacao: vi.fn(),
  };
  return {
    useProducts: () => {
      const [products, definir] = useState(h.produtosIniciais);
      h.definirProdutos = definir;
      return {
        ...estaveis,
        products,
        loading: false,
        loadProducts: h.loadProducts,
        toggleProductStatus: h.toggleProductStatus,
      };
    },
  };
});
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    fetchExecutiveSummary: vi.fn().mockResolvedValue(null),
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], addCategory: vi.fn() }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/lib/supabase", () => {
  const contagem = () => Promise.resolve({ count: 2, error: null });
  return {
    supabase: {
      from: () => ({
        select: () => ({ eq: contagem, or: contagem, is: contagem }),
      }),
      rpc: vi.fn(),
    },
  };
});
vi.mock("@/components/ui/dropdown-menu", () => {
  const Passa = ({ children }: { children: ReactNode }) => <>{children}</>;
  return {
    DropdownMenu: Passa,
    DropdownMenuTrigger: Passa,
    DropdownMenuContent: () => null,
    DropdownMenuItem: () => null,
  };
});
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let raiz: Root;
let hospedeiro: HTMLDivElement;
let agora = 10_000;

beforeEach(() => {
  vi.clearAllMocks();
  agora = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => agora);
  const armazem = new Map<string, string>([
    ["admin_products_view_mode", "detailed"],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (c: string) => armazem.get(c) ?? null,
    setItem: (c: string, v: string) => {
      armazem.set(c, v);
    },
    removeItem: (c: string) => {
      armazem.delete(c);
    },
  });
  vi.stubGlobal("ResizeObserver", ObservadorFalso);
  vi.stubGlobal("IntersectionObserver", ObservadorFalso);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  Element.prototype.scrollIntoView = vi.fn();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function passar(ms: number) {
  agora += ms;
}

const esperar = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function porRotulo(rotulo: string): HTMLButtonElement {
  const achado = hospedeiro.querySelector<HTMLButtonElement>(
    `button[aria-label="${rotulo}"]`,
  );
  if (!achado) throw new Error(`sem o botão "${rotulo}"`);
  return achado;
}

/** `detail` 1+ é dedo/mouse; 0 é teclado e leitor de tela. */
async function tocar(botao: HTMLButtonElement, detail = 1) {
  await act(async () => {
    botao.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail }),
    );
  });
}

describe("ConfirmarExclusao — o toque duplo na lixeira não apaga", () => {
  let apagou: ReturnType<typeof vi.fn<() => void>>;
  let cancelou: ReturnType<typeof vi.fn<() => void>>;

  function Cartao() {
    const [perguntando, setPerguntando] = useState(false);
    return perguntando ? (
      <ConfirmarExclusao
        frase="Excluir? Não dá para desfazer."
        aoCancelar={cancelou}
        aoConfirmar={apagou}
      />
    ) : (
      <button
        type="button"
        aria-label="Lixeira"
        onClick={() => setPerguntando(true)}
      >
        x
      </button>
    );
  }

  const excluir = () =>
    [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent === "Excluir",
    ) as HTMLButtonElement;

  beforeEach(async () => {
    apagou = vi.fn<() => void>();
    cancelou = vi.fn<() => void>();
    act(() => raiz.render(<Cartao />));
    await tocar(porRotulo("Lixeira"));
  });

  it.each([
    [50, 2],
    [449, 1],
  ])("ignora o toque %i ms depois de a pergunta abrir", async (ms, detail) => {
    passar(ms);
    await tocar(excluir(), detail);
    expect(apagou).not.toHaveBeenCalled();
  });

  it("aos 450 ms o mesmo botão apaga", async () => {
    passar(450);
    await tocar(excluir());
    expect(apagou).toHaveBeenCalledTimes(1);
  });

  it("teclado (detail 0) apaga na hora", async () => {
    await tocar(excluir(), 0);
    expect(apagou).toHaveBeenCalledTimes(1);
  });
});

const avaliacao = (id: string) => ({
  id,
  productId: "prod-1",
  productName: "Produto A",
  customerName: `Cliente ${id}`,
  rating: 5,
  comment: "Chegou rápido",
  verified: true,
  status: "pendente",
  helpful: 0,
  createdAt: new Date("2026-08-01T10:00:00Z").toISOString(),
  merchantReply: null,
});

describe("Avaliações — o segundo toque não publica a avaliação que subiu", () => {
  const aprovarDe = (id: string) => {
    const cartao = [...hospedeiro.querySelectorAll("li")].find((li) =>
      li.textContent?.includes(`Cliente ${id}`),
    );
    const botao = cartao?.querySelector<HTMLButtonElement>(
      'button[aria-label="Aprovar e Publicar"]',
    );
    if (!botao) throw new Error(`sem Aprovar em ${id}`);
    return botao;
  };

  beforeEach(async () => {
    h.avaliacoesIniciais = [avaliacao("r1"), avaliacao("r2")];
    // Releitura "pendurada": quem muda a lista é o próprio teste.
    h.getAllReviews.mockResolvedValue({
      reviews: [],
      total: 2,
      globalTotal: 0,
      globaisDisponiveis: true,
    });
    // Como o hook de verdade: a publicada vira "publicada" antes da releitura.
    h.aprovarReview.mockImplementation(async (id: string) => {
      h.definirAvaliacoes((antes: any[]) =>
        antes.map((r) => (r.id === id ? { ...r, status: "publicada" } : r)),
      );
      return true;
    });
    const { AdminReviewsView } = await import("@/views/admin/AdminReviewsView");
    await act(async () => {
      raiz.render(<AdminReviewsView active={true} onNavigate={vi.fn()} />);
    });
    await esperar();
    passar(1000);
    await tocar(aprovarDe("r1"));
    await esperar();
    expect(h.aprovarReview).toHaveBeenCalledTimes(1);
  });

  it("o cartão da publicada encolhe na hora: o toque seguinte é ignorado", async () => {
    passar(200);
    await tocar(aprovarDe("r2"));
    expect(h.aprovarReview).toHaveBeenCalledTimes(1);
  });

  it("a releitura demorada tira o cartão: conta de novo a partir dela", async () => {
    passar(5000);
    await act(async () => h.definirAvaliacoes([avaliacao("r2")]));
    passar(449);
    await tocar(aprovarDe("r2"));
    expect(h.aprovarReview).toHaveBeenCalledTimes(1);
    passar(1);
    await tocar(aprovarDe("r2"));
    expect(h.aprovarReview).toHaveBeenLastCalledWith("r2");
    expect(h.aprovarReview).toHaveBeenCalledTimes(2);
  });

  it("releitura que traz a MESMA lista não trava o botão", async () => {
    passar(1000);
    await act(async () => h.definirAvaliacoes([avaliacao("r2")]));
    passar(1000);
    await act(async () => h.definirAvaliacoes([avaliacao("r2")]));
    await tocar(aprovarDe("r2"));
    expect(h.aprovarReview).toHaveBeenCalledTimes(2);
  });

  it("teclado (detail 0) publica na hora", async () => {
    await tocar(aprovarDe("r2"), 0);
    expect(h.aprovarReview).toHaveBeenCalledTimes(2);
  });
});

describe("Avaliações — o segundo toque não atravessa o painel que fecha", () => {
  const botaoDe = (id: string, rotulo: string) =>
    [
      ...[...hospedeiro.querySelectorAll("li")]
        .find((li) => li.textContent?.includes(`Cliente ${id}`))!
        .querySelectorAll("button"),
    ].find(
      (b) =>
        b.getAttribute("aria-label") === rotulo ||
        b.textContent?.trim() === rotulo,
    )!;

  beforeEach(async () => {
    h.avaliacoesIniciais = [avaliacao("r1"), avaliacao("r2")];
    h.getAllReviews.mockResolvedValue({
      reviews: [],
      total: 2,
      globalTotal: 0,
      globaisDisponiveis: true,
    });
    h.aprovarReview.mockResolvedValue(true);
    const { AdminReviewsView } = await import("@/views/admin/AdminReviewsView");
    await act(async () => {
      raiz.render(<AdminReviewsView active={true} onNavigate={vi.fn()} />);
    });
    await esperar();
    passar(1000);
  });

  it.each([["Excluir avaliação de Cliente r1"], ["Responder a Cliente r1"]])(
    "'Cancelar' depois de '%s': 'Aprovar' espera 450 ms",
    async (abre) => {
      await tocar(botaoDe("r1", abre));
      passar(1000);
      await tocar(botaoDe("r1", "Cancelar"));
      passar(200);
      await tocar(botaoDe("r1", "Aprovar e Publicar"));
      expect(h.aprovarReview).not.toHaveBeenCalled();
      passar(250);
      await tocar(botaoDe("r1", "Aprovar e Publicar"));
      expect(h.aprovarReview).toHaveBeenCalledWith("r1");
    },
  );
});

const produto = (id: string) => ({
  id,
  name: `Produto ${id}`,
  isActive: true,
  stock: 2,
  price: 20,
  category: "Geral",
  images: [],
  variants: [],
});

describe("Produtos › Estoque baixo — o segundo toque não pausa nem reativa", () => {
  let chegarReleitura: () => Promise<void>;

  beforeEach(async () => {
    h.produtosIniciais = [produto("a"), produto("b")];
    h.loadProducts.mockResolvedValue({
      products: h.produtosIniciais,
      total: 2,
    });
    // Como o hook de verdade: a linha vira "pausada" antes da releitura.
    h.toggleProductStatus.mockImplementation(
      async (id: string, ativo: boolean) => {
        h.definirProdutos((antes: any[]) =>
          antes.map((p) => (p.id === id ? { ...p, isActive: !ativo } : p)),
        );
        return true;
      },
    );
    const { AdminProductsView } = await import(
      "@/views/admin/AdminProductsView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductsView
          onNavigate={vi.fn()}
          active={true}
          visaoInicial="estoque-baixo"
        />,
      );
    });
    await esperar(360);
    let resolver!: (v: unknown) => void;
    h.loadProducts.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolver = resolve;
        }),
    );
    chegarReleitura = async () => {
      await act(async () => {
        h.definirProdutos([produto("b")]);
        resolver({ products: [produto("b")], total: 1 });
      });
    };
    passar(1000);
    await tocar(porRotulo("Pausar Produto a"));
    await esperar();
    expect(h.toggleProductStatus).toHaveBeenCalledTimes(1);
  });

  it("o 'Ativar' que nasce sob o dedo não reativa no toque duplo", async () => {
    passar(200);
    await tocar(porRotulo("Ativar Produto a"));
    expect(h.toggleProductStatus).toHaveBeenCalledTimes(1);
  });

  it("passada a carência, 'Ativar' funciona mesmo com a releitura em voo", async () => {
    passar(450);
    await tocar(porRotulo("Ativar Produto a"));
    expect(h.toggleProductStatus).toHaveBeenLastCalledWith("a", false);
  });

  it("o produto que sobe quando a releitura chega tarde não é pausado", async () => {
    passar(5000);
    await chegarReleitura();
    passar(449);
    await tocar(porRotulo("Pausar Produto b"));
    expect(h.toggleProductStatus).toHaveBeenCalledTimes(1);
    passar(1);
    await tocar(porRotulo("Pausar Produto b"));
    expect(h.toggleProductStatus).toHaveBeenLastCalledWith("b", true);
    expect(h.toggleProductStatus).toHaveBeenCalledTimes(2);
  });

  it("teclado (detail 0) pausa na hora", async () => {
    await chegarReleitura();
    await tocar(porRotulo("Pausar Produto b"), 0);
    expect(h.toggleProductStatus).toHaveBeenCalledTimes(2);
  });
});
