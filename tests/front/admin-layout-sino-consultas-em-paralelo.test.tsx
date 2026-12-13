// @vitest-environment jsdom
//
// O sino do painel fazia SEIS consultas em fila (pedidos, perguntas,
// avaliações, devoluções, privacidade, recebimentos). O teste agora mede
// também o pagamento que chegou depois do cancelamento, a fila de desistências
// e as pendências sem prazo (reembolso parado, devolução a fazer, produto por
// voltar e dinheiro de pedido cancelado).
// No 3G, cada ida e volta esperava a anterior e o sino levava segundos para
// ficar certo. Elas são independentes, então saem juntas — e uma que falha
// não pode apagar nem zerar a contagem das outras.
//
// Cada consulta falsa demora 100 ms (relógio falso): em fila seriam 1.200 ms;
// em paralelo, ~100 ms.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ATRASO_MS = 100;
const PEDIDOS_PARA_PREPARAR = 4;
const RPC_DESISTENCIAS = "admin_desistencias_listar";

let iniciadas: string[] = [];
let respondidas: string[] = [];
let avaliacoesFalham = false;
let pedidosParaPreparar = PEDIDOS_PARA_PREPARAR;
let desistenciasPorConferir = 0;
let desistenciasFalhamComAtraso = false;

function criarBuilder(tabela: string) {
  const builder: any = {};
  let contaPedidosParaPreparar = false;
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.in = vi.fn((coluna: string) => {
    if (tabela === "marketplace_orders" && coluna === "status") {
      contaPedidosParaPreparar = true;
    }
    return builder;
  });
  builder.or = vi.fn(() => builder);
  builder.is = vi.fn(() => builder);
  builder.gte = vi.fn(() => builder);
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn(() => builder);
  // A janela do sino (política de devolução) é lida antes da consulta de
  // recebimentos; responde na hora para não somar tempo à consulta.
  builder.maybeSingle = vi.fn(() => Promise.resolve({ data: null }));
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: any, reject?: any) => {
    iniciadas.push(tabela);
    const resposta =
      tabela === "reviews" && avaliacoesFalham
        ? { count: null, error: { message: "falhou" } }
        : {
            count: contaPedidosParaPreparar ? pedidosParaPreparar : 0,
            data: [],
            error: null,
          };
    return new Promise((ok) =>
      setTimeout(() => {
        respondidas.push(tabela);
        ok(resposta);
      }, ATRASO_MS),
    ).then(resolve, reject);
  };
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => criarBuilder(tabela)),
    rpc: vi.fn((nome: string) => {
      iniciadas.push(nome);
      const falhou = nome === RPC_DESISTENCIAS && desistenciasFalhamComAtraso;
      const data =
        nome === RPC_DESISTENCIAS
          ? { total: desistenciasPorConferir, itens: [] }
          : nome === "admin_devolucoes_listar"
            ? { total: 0, itens: [], contagem: { solicitada: 0 } }
            : { total_count: 0 };
      const atraso = falhou ? ATRASO_MS * 2 : ATRASO_MS;
      return new Promise((ok) =>
        setTimeout(() => {
          respondidas.push(nome);
          ok(
            falhou
              ? { data: null, error: { message: "falhou" } }
              : { data, error: null },
          );
        }, atraso),
      );
    }),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AdminLayout — o sino consulta as fontes em paralelo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    iniciadas = [];
    respondidas = [];
    avaliacoesFalham = false;
    pedidosParaPreparar = PEDIDOS_PARA_PREPARAR;
    desistenciasPorConferir = 0;
    desistenciasFalhamComAtraso = false;
    vi.useFakeTimers();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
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
    vi.useRealTimers();
  });

  async function montar() {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
  }

  const textoDePedidos = () =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Pedidos"),
    )?.textContent ?? "";

  it("as doze consultas simuladas saem juntas, sem esperar uma pela outra", async () => {
    await montar();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(iniciadas).toHaveLength(12);
    expect(iniciadas).toContain(RPC_DESISTENCIAS);
    expect(iniciadas.filter((fonte) => fonte === "devolucoes")).toHaveLength(2);
  });

  it("o sino fica pronto em ~1 atraso, não em 12", async () => {
    await montar();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ATRASO_MS + 50);
    });
    expect(respondidas).toHaveLength(12);
    expect(textoDePedidos()).toContain(`Pedidos${PEDIDOS_PARA_PREPARAR}`);
  });

  it("uma fonte que falha não derruba nem zera as outras", async () => {
    avaliacoesFalham = true;
    await montar();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ATRASO_MS + 50);
    });
    expect(respondidas).toHaveLength(12);
    expect(textoDePedidos()).toContain(`Pedidos${PEDIDOS_PARA_PREPARAR}`);
  });

  it("Pedidos mostra a contagem durante a demora das desistências e mantém após a falha", async () => {
    desistenciasFalhamComAtraso = true;
    await montar();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ATRASO_MS + 50);
    });
    expect(iniciadas).toContain(RPC_DESISTENCIAS);
    expect(respondidas).not.toContain(RPC_DESISTENCIAS);
    expect(
      hospedeiro.querySelector('button[title="Falha ao conferir avisos"]'),
    ).toBeNull();
    expect(textoDePedidos()).toContain(`Pedidos${PEDIDOS_PARA_PREPARAR}`);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ATRASO_MS);
    });
    expect(
      hospedeiro.querySelector('button[title="Falha ao conferir avisos"]'),
    ).not.toBeNull();
    expect(textoDePedidos()).toContain(`Pedidos${PEDIDOS_PARA_PREPARAR}`);
  });

  it("uma desistência por conferir acende o sino mesmo sem outras pendências", async () => {
    pedidosParaPreparar = 0;
    desistenciasPorConferir = 1;
    await montar();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ATRASO_MS + 50);
    });
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Notificações, há avisos para conferir"]',
      ),
    ).not.toBeNull();
  });
});
