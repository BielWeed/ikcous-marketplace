// @vitest-environment jsdom
// A tela real: ao exportar, a planilha busca o tamanho/cor das peças pelos
// variantId dos itens; se essa busca falhar, avisa e NÃO baixa uma planilha
// sem tamanho/cor (quem separa o pedido por ela ficaria sem a informação).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  em: vi.fn(),
  erro: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "admin-teste" } } },
      }),
    },
    from: mocks.from,
    channel: vi.fn(),
    removeChannel: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-teste" },
    isAdmin: true,
    contaAindaTemAcessoAdmin: (id: string) => id === "admin-teste",
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
  clearAnalyticsCache: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: mocks.erro, success: vi.fn(), info: vi.fn() },
}));

import { AdminOrdersView } from "@/views/admin/AdminOrdersView";

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function pedido(
  numero: number,
  variantId: string,
  historico?: {
    variacao_nome_na_compra: string | null;
    variacao_valor_na_compra: string | null;
  },
) {
  return {
    id: `pedido-${String(numero).padStart(6, "0")}`,
    customer_name: `Cliente ${numero}`,
    customer_data: { whatsapp: "11999999999" },
    items: [
      {
        product_id: "produto-1",
        variant_id: variantId,
        ...historico,
        product_name: "Camiseta Básica",
        quantity: 1,
        price: 49.9,
      },
    ],
    total: 49.9,
    status: "pending",
    payment_status: "aguardando",
    payment_method: "pix",
    created_at: "2026-09-01T12:00:00.000Z",
    updated_at: "2026-09-01T12:00:00.000Z",
  };
}
function consulta<T>(resultado: Promise<T>) {
  return Object.assign(resultado, { abortSignal: () => resultado });
}

describe("CSV de pedidos com tamanho e cor", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  let textoCsv: string;
  let baixar: ReturnType<typeof vi.spyOn>;
  let variacoes: (
    ids: string[],
  ) => Promise<{ data: unknown; error: Error | null }>;
  let pedidosDoBanco: ReturnType<typeof pedido>[];

  function botao() {
    const encontrado = Array.from(
      document.body.querySelectorAll("button"),
    ).find((item) =>
      /Exportar CSV|Gerando CSV/.test(item.getAttribute("aria-label") || ""),
    );
    expect(encontrado).toBeDefined();
    return encontrado!;
  }
  async function montarTela() {
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () =>
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Filtros e ferramentas"]',
        )!
        .click(),
    );
    const limite = Date.now() + 5000;
    for (;;) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const pronto = Array.from(document.body.querySelectorAll("button")).find(
        (item) =>
          /Exportar CSV/.test(item.getAttribute("aria-label") || "") &&
          !item.disabled,
      );
      if (pronto || Date.now() > limite) break;
    }
    // Os cartões da lista também leem tamanho/cor (uma leitura por página);
    // aqui só se conta o que a EXPORTAÇÃO consulta.
    mocks.em.mockClear();
  }

  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.from.mockReset();
    mocks.em.mockReset();
    mocks.erro.mockClear();
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => armazem.set(chave, valor),
      removeItem: (chave: string) => armazem.delete(chave),
    });
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }));
    textoCsv = "";
    const BlobOriginal = globalThis.Blob;
    vi.stubGlobal(
      "Blob",
      class extends BlobOriginal {
        constructor(partes: BlobPart[], opcoes?: BlobPropertyBag) {
          super(partes, opcoes);
          textoCsv = partes.join("");
        }
      },
    );
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: vi.fn(() => "blob:csv"),
        revokeObjectURL: vi.fn(),
      }),
    );
    baixar = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    pedidosDoBanco = [pedido(1, "var-m"), pedido(2, "var-gg")];
    variacoes = async (ids) => ({
      data: ids.map((id) => ({
        id,
        name: "Tamanho",
        value: id === "var-m" ? "M" : "GG",
      })),
      error: null,
    });
    mocks.rpc.mockImplementation((nome: string, args: Record<string, number>) =>
      consulta(
        Promise.resolve({
          data:
            nome === "get_admin_orders_paged" && args.p_page_size !== 200
              ? {
                  // Como o banco: corta no tamanho da página (todos no mesmo
                  // instante, então a posição anda dentro do empate).
                  data: pedidosDoBanco.slice(
                    args.p_page * args.p_page_size,
                    (args.p_page + 1) * args.p_page_size,
                  ),
                  total_count: pedidosDoBanco.length,
                }
              : { data: [], total_count: 0 },
          error: null,
        }),
      ),
    );
    mocks.from.mockImplementation((tabela: string) => ({
      select: () => ({
        in: (_coluna: string, ids: string[]) => {
          // A tela lê outras tabelas por conta própria; só interessa a
          // consulta dos rótulos.
          if (tabela !== "product_variants")
            return Promise.resolve({ data: [], error: null });
          mocks.em(tabela, ids);
          return Promise.resolve(variacoes(ids));
        },
      }),
    }));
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("a coluna Itens diz o tamanho de cada peça, lido pelos variantId dos itens", async () => {
    await montarTela();
    await act(async () => {
      botao().click();
    });
    expect(mocks.em).toHaveBeenCalledTimes(1);
    expect(mocks.em).toHaveBeenCalledWith(
      "product_variants",
      expect.arrayContaining(["var-m", "var-gg"]),
    );
    expect(baixar).toHaveBeenCalledTimes(1);
    expect(textoCsv).toContain("Camiseta Básica - Tamanho M (1 x 49,90)");
    expect(textoCsv).toContain("Camiseta Básica - Tamanho GG (1 x 49,90)");
  });

  it("nomeia o CSV pelo dia e pela hora de Brasília, mesmo se o aparelho já virou o mês", async () => {
    await montarTela();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T01:07:00Z"));
    // Simula os campos locais de um aparelho em UTC, independente do fuso
    // da máquina que executa o teste.
    vi.spyOn(Date.prototype, "getFullYear").mockImplementation(
      Date.prototype.getUTCFullYear,
    );
    vi.spyOn(Date.prototype, "getMonth").mockImplementation(
      Date.prototype.getUTCMonth,
    );
    vi.spyOn(Date.prototype, "getDate").mockImplementation(
      Date.prototype.getUTCDate,
    );
    vi.spyOn(Date.prototype, "getHours").mockImplementation(
      Date.prototype.getUTCHours,
    );
    vi.spyOn(Date.prototype, "getMinutes").mockImplementation(
      Date.prototype.getUTCMinutes,
    );

    await act(async () => {
      botao().click();
    });

    expect(baixar).toHaveBeenCalledTimes(1);
    expect((baixar.mock.contexts[0] as HTMLAnchorElement).download).toBe(
      "pedidos-2026-11-30-22-07.csv",
    );
  });

  it("exporta o rótulo guardado e só consulta o catálogo para o item sem histórico", async () => {
    pedidosDoBanco = [
      pedido(1, "var-m", {
        variacao_nome_na_compra: "Cor original",
        variacao_valor_na_compra: "Azul",
      }),
      pedido(2, "var-gg", {
        variacao_nome_na_compra: null,
        variacao_valor_na_compra: null,
      }),
    ];
    await montarTela();
    await act(async () => {
      botao().click();
    });
    expect(mocks.em).toHaveBeenCalledExactlyOnceWith("product_variants", [
      "var-gg",
    ]);
    expect(baixar).toHaveBeenCalledTimes(1);
    expect(textoCsv).toContain(
      "Camiseta Básica - Cor original Azul (1 x 49,90)",
    );
    expect(textoCsv).toContain("Camiseta Básica - Tamanho GG (1 x 49,90)");
    expect(textoCsv).not.toContain("Tamanho M");
  });

  it("repete o mesmo variantId uma vez só e faz consultas de no máximo 100", async () => {
    pedidosDoBanco = Array.from({ length: 250 }, (_, i) =>
      pedido(i + 1, `var-${i % 230}`),
    );
    await montarTela();
    await act(async () => {
      botao().click();
    });
    const lotes = mocks.em.mock.calls.map(([, ids]) => ids as string[]);
    expect(lotes).toHaveLength(3);
    expect(Math.max(...lotes.map((l) => l.length))).toBeLessThanOrEqual(100);
    expect(new Set(lotes.flat()).size).toBe(230);
    expect(lotes.flat()).toHaveLength(230);
  });

  it("se a busca do tamanho falhar, avisa a lojista e não baixa planilha sem tamanho", async () => {
    variacoes = async () => ({ data: null, error: new Error("sem rede") });
    await montarTela();
    await act(async () => {
      botao().click();
    });
    expect(baixar).not.toHaveBeenCalled();
    expect(mocks.erro).toHaveBeenCalledTimes(1);
    expect(mocks.erro.mock.calls[0][0]).toMatch(/tamanho e a cor/);
    expect(botao().disabled).toBe(false);
  });

  describe("quando a busca do tamanho conecta e nunca responde", () => {
    const MENSAGEM_SEM_TAMANHO =
      "Não deu para ler o tamanho e a cor das peças, então a planilha não foi gerada. Tente de novo.";
    const rotulo = () => botao().getAttribute("aria-label");

    it("depois de 20 s avisa, não baixa nada e solta o botão", async () => {
      variacoes = () => new Promise(() => {});
      await montarTela();
      vi.useFakeTimers();

      await act(async () => {
        botao().click();
      });
      expect(rotulo()).toBe("Gerando CSV...");
      expect(botao().disabled).toBe(true);
      expect(mocks.erro).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });

      expect(mocks.erro).toHaveBeenCalledTimes(1);
      expect(mocks.erro).toHaveBeenCalledWith(MENSAGEM_SEM_TAMANHO);
      expect(baixar).not.toHaveBeenCalled();
      expect(rotulo()).toMatch(/Exportar CSV/);
      expect(botao().disabled).toBe(false);
    });

    it("o segundo clique refaz a consulta: a trava da exportação foi solta", async () => {
      variacoes = () => new Promise(() => {});
      await montarTela();
      vi.useFakeTimers();

      await act(async () => {
        botao().click();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(mocks.em).toHaveBeenCalledTimes(1);

      await act(async () => {
        botao().click();
      });
      expect(mocks.em).toHaveBeenCalledTimes(2);
      expect(rotulo()).toBe("Gerando CSV...");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(mocks.erro).toHaveBeenCalledTimes(2);
      expect(baixar).not.toHaveBeenCalled();
    });

    it("resposta aos 19 s ainda cabe no prazo: baixa a planilha com o tamanho", async () => {
      variacoes = (ids) =>
        new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                data: ids.map((id) => ({
                  id,
                  name: "Tamanho",
                  value: id === "var-m" ? "M" : "GG",
                })),
                error: null,
              }),
            19_000,
          );
        });
      await montarTela();
      vi.useFakeTimers();

      await act(async () => {
        botao().click();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(19_000);
      });

      expect(mocks.erro).not.toHaveBeenCalled();
      expect(baixar).toHaveBeenCalledTimes(1);
      expect(textoCsv).toContain("Camiseta Básica - Tamanho M (1 x 49,90)");
      expect(rotulo()).toMatch(/Exportar CSV/);
    });
  });
});
