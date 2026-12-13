// @vitest-environment jsdom
// A lista de Pedidos é onde a lojista separa a peça: cada cartão (compacto e
// detalhado) precisa dizer a cor/o tamanho, senão sai o tamanho errado. O
// rótulo vem do retrato da compra ou do catálogo, com UMA leitura para a
// página inteira (não uma por cartão). Dados inventados.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  em: vi.fn(),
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
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

import { limparCachesDeAdmin } from "@/utils/admin_cache";
import { AdminOrdersView } from "@/views/admin/AdminOrdersView";

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

interface Linha {
  variant_id: string;
  product_name: string;
  variacao_nome_na_compra?: string;
  variacao_valor_na_compra?: string;
}

function pedido(numero: number, linhas: Linha[]) {
  return {
    id: `pedido-${String(numero).padStart(6, "0")}`,
    customer_name: `Cliente ${numero}`,
    customer_data: { whatsapp: "11999999999" },
    items: linhas.map((linha, i) => ({
      id: `linha-${numero}-${i}`,
      product_id: `produto-${i}`,
      quantity: 1,
      price: 49.9,
      ...linha,
    })),
    total: 49.9,
    status: "pending",
    payment_status: "aguardando",
    payment_method: "pix",
    created_at: "2026-09-01T12:00:00.000Z",
    updated_at: "2026-09-01T12:00:00.000Z",
  };
}

const CATALOGO = new Map([
  ["var-m", { name: "Tamanho", value: "M" }],
  ["var-gg", { name: "Tamanho", value: "GG" }],
  ["var-azul", { name: "Cor / Tamanho", value: "Azul / P" }],
]);

describe("cartão da lista de Pedidos diz a cor e o tamanho", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  let pedidosDoBanco: ReturnType<typeof pedido>[];

  const cartoes = () => [
    ...hospedeiro.querySelectorAll('[data-testid="pedido-card"]'),
  ];

  async function montarTela() {
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    const limite = Date.now() + 5000;
    while (cartoes().length === 0 && Date.now() < limite) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    // Uma volta a mais para a leitura dos rótulos assentar.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  beforeEach(() => {
    // A lista fica guardada no módulo: sem limpar, um teste vê os pedidos do
    // anterior antes da resposta do seu.
    limparCachesDeAdmin();
    mocks.rpc.mockReset();
    mocks.from.mockReset();
    mocks.em.mockReset();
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
    pedidosDoBanco = [
      pedido(1, [{ variant_id: "var-m", product_name: "Camiseta" }]),
      pedido(2, [
        { variant_id: "var-gg", product_name: "Camiseta" },
        { variant_id: "var-azul", product_name: "Vestido" },
      ]),
    ];
    mocks.rpc.mockImplementation((nome: string) => {
      const resposta = Promise.resolve({
        data:
          nome === "get_admin_orders_paged"
            ? { data: pedidosDoBanco, total_count: pedidosDoBanco.length }
            : { data: [], total_count: 0 },
        error: null,
      });
      return Object.assign(resposta, { abortSignal: () => resposta });
    });
    mocks.from.mockImplementation((tabela: string) => ({
      select: () => ({
        in: (_coluna: string, ids: string[]) => {
          if (tabela !== "product_variants")
            return Promise.resolve({ data: [], error: null });
          mocks.em([...ids]);
          return Promise.resolve({
            data: ids.map((id) => ({ id, ...CATALOGO.get(id) })),
            error: null,
          });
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
    vi.unstubAllGlobals();
  });

  it("no detalhado, cada peça a separar mostra o tamanho e a cor, com uma leitura só", async () => {
    armazem.set("admin_orders_view_mode", "detailed");
    await montarTela();

    const linhas = cartoes().map((cartao) =>
      [...cartao.querySelectorAll("li")].map((li) =>
        [...li.querySelectorAll("span span")].map((s) => s.textContent),
      ),
    );
    expect(linhas).toEqual([
      [["Tamanho M"]],
      [["Tamanho GG"], ["Cor Azul · Tamanho P"]],
    ]);
    expect(mocks.em).toHaveBeenCalledTimes(1);
    expect(mocks.em).toHaveBeenCalledWith(["var-azul", "var-gg", "var-m"]);
  });

  it("no compacto, o resumo diz o tamanho da primeira peça", async () => {
    await montarTela();

    const resumos = cartoes().map((cartao) =>
      cartao
        .querySelector("[data-abrir-pedido] span.block")
        ?.textContent?.trim(),
    );
    expect(resumos).toEqual([
      "Camiseta (Tamanho M)",
      "Camiseta (Tamanho GG) + 1 item",
    ]);
    expect(mocks.em).toHaveBeenCalledTimes(1);
  });

  it("vale o retrato da compra, sem ler o catálogo", async () => {
    armazem.set("admin_orders_view_mode", "detailed");
    pedidosDoBanco = [
      pedido(1, [
        {
          variant_id: "var-m",
          product_name: "Camiseta",
          variacao_nome_na_compra: "Tamanho",
          variacao_valor_na_compra: "Médio",
        },
      ]),
    ];
    await montarTela();

    expect(cartoes()[0].querySelector("li")?.textContent).toContain(
      "Tamanho Médio",
    );
    expect(mocks.em).not.toHaveBeenCalled();
  });
});
