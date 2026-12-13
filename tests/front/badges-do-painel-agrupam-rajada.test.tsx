// @vitest-environment jsdom
//
// Laudo novos-ângulos 01/09, achado C4 (ponta 3): o canal de badges do
// painel chamava `fetchInitialCounts` (3 consultas) a CADA evento de
// `marketplace_orders`/`questions`/`answers` — uma rajada de atualizações
// de pedido (import, reconciliação, vários clientes pagando) virava
// rajada de triplo de consultas no banco.
//
// O conserto é coalescência: a primeira conferência agenda; as que
// chegarem dentro da janela são absorvidas por ela. Montagem dispara
// conferência IMEDIATA como sempre; retorno de foco também.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let handlersPorCanal: Map<string, (payload?: any) => void> = new Map();
// O marcador de conferência é a consulta de PEDIDOS do fetchInitialCounts —
// não "qualquer consulta": a mesma conferência também lê reviews e
// perguntas, e contar tudo dobraria o número.
let conferenciasDePedidos = 0;
const statusPorCanal = new Map<string, (status: string) => void>();

function builderOrders() {
  let preparo = false;
  const builder: any = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  // "Para preparar" é o `.in("status", …)`; o dinheiro de pedido cancelado
  // também usa `.in`, noutra coluna.
  builder.in = vi.fn((coluna: string) => {
    if (coluna === "status") preparo = true;
    return builder;
  });
  builder.or = vi.fn(() => builder);
  builder.is = vi.fn(() => builder);
  builder.gte = vi.fn(() => builder);
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: any, reject?: any) => {
    if (preparo) conferenciasDePedidos += 1;
    return Promise.resolve({ count: 0, error: null }).then(resolve, reject);
  };
  return builder;
}

function builderSemContador() {
  const builder: any = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.or = vi.fn(() => builder);
  builder.is = vi.fn(() => builder);
  builder.gte = vi.fn(() => builder);
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve({ count: 0, error: null }).then(resolve, reject);
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) =>
      tabela === "marketplace_orders" ? builderOrders() : builderSemContador(),
    ),
    rpc: vi.fn((nome: string) =>
      Promise.resolve({
        data:
          nome === "admin_devolucoes_listar"
            ? { total: 0, itens: [], contagem: { solicitada: 0 } }
            : { total_count: 0 },
        error: null,
      }),
    ),
    channel: vi.fn((_nome: string) => {
      const canal: any = {};
      canal.on = vi.fn(
        (_tipo: string, cfg: any, handler: (payload?: any) => void) => {
          handlersPorCanal.set(`${_nome}#${cfg.table}`, handler);
          return canal;
        },
      );
      canal.subscribe = vi.fn((status: (status: string) => void) => {
        statusPorCanal.set(_nome, status);
        return canal;
      });
      return canal;
    }),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos outros testes de componente deste projeto.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 5000, passoMs = 25 } = {},
) {
  await act(async () => {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > timeoutMs) {
        throw new Error(
          `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, passoMs));
    }
  });
}

describe("AdminLayout — rajada de eventos vira UMA conferência de badges", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    // Por teste (não em `beforeAll`): `unstubGlobals` desfaz a stub a cada teste.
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
    handlersPorCanal = new Map();
    statusPorCanal.clear();
    conferenciasDePedidos = 0;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  it.each(["ausente", "bloqueado"])(
    "abre o painel com canal %s sem derrubar a tela",
    async (situacao) => {
      vi.stubGlobal("BroadcastChannel", undefined);
      if (situacao === "ausente") {
        Reflect.deleteProperty(globalThis, "BroadcastChannel");
      } else {
        vi.stubGlobal(
          "BroadcastChannel",
          class {
            constructor() {
              throw new DOMException("Canal bloqueado", "SecurityError");
            }
          },
        );
      }
      const { AdminLayout } = await import("@/components/layouts/AdminLayout");
      await act(async () => {
        raiz.render(
          <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
            <span>Painel aberto</span>
          </AdminLayout>,
        );
      });
      expect(hospedeiro.textContent).toContain("Painel aberto");
    },
  );

  it("três eventos em rajada produzem uma única conferência nova", async () => {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");

    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });

    // A montagem confere na hora (comportamento preservado).
    await esperarAte(() => conferenciasDePedidos >= 1);
    const depoisDaMontagem = conferenciasDePedidos;

    const canalDePedidos = "admin-layout-orders-badge#marketplace_orders";
    const handler = handlersPorCanal.get(canalDePedidos);
    expect(handler).toBeTruthy();

    // Rajada: três eventos quase simultâneos.
    await act(async () => {
      handler!();
      handler!();
      handler!();
    });

    // Dentro da janela de coalescência ninguém corre ao banco.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(conferenciasDePedidos).toBe(depoisDaMontagem);

    // Passada a janela, EXATAMENTE uma conferência acontece.
    await esperarAte(() => conferenciasDePedidos > depoisDaMontagem);
    expect(conferenciasDePedidos).toBe(depoisDaMontagem + 1);
  });

  it.each(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"])(
    "os dois canais voltam de %s: uma conferência por confirmação, sem rajada",
    async (queda) => {
      const { AdminLayout } = await import("@/components/layouts/AdminLayout");
      await act(async () => {
        raiz.render(
          <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
            <div />
          </AdminLayout>,
        );
      });
      await esperarAte(() => conferenciasDePedidos >= 1);
      const antes = conferenciasDePedidos;
      const pedidos = statusPorCanal.get("admin-layout-orders-badge");
      const perguntas = statusPorCanal.get("admin-layout-questions-badge");
      expect(pedidos).toBeTypeOf("function");
      expect(perguntas).toBeTypeOf("function");
      // A primeira confirmação dos dois canais pede UMA releitura (a leitura
      // da montagem saiu antes de a assinatura estar pronta); os dois canais
      // juntos caem na mesma janela de agrupamento.
      await act(async () => {
        pedidos?.("SUBSCRIBED");
        perguntas?.("SUBSCRIBED");
        await new Promise((resolve) => setTimeout(resolve, 1100));
      });
      expect(conferenciasDePedidos).toBe(antes + 1);
      await act(async () => {
        pedidos?.("SUBSCRIBED");
        perguntas?.("SUBSCRIBED");
        await new Promise((resolve) => setTimeout(resolve, 1100));
      });
      // Confirmação repetida sem queda no meio: nada de novo.
      expect(conferenciasDePedidos).toBe(antes + 1);
      await act(async () => {
        pedidos?.(queda);
        perguntas?.(queda);
        pedidos?.("SUBSCRIBED");
        perguntas?.("SUBSCRIBED");
        pedidos?.("SUBSCRIBED");
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      });
      expect(conferenciasDePedidos).toBe(antes + 2);
    },
  );

  it.each(["admin-layout-orders-badge", "admin-layout-questions-badge"])(
    "%s reconecta sozinho e relê os avisos",
    async (nome) => {
      const { AdminLayout } = await import("@/components/layouts/AdminLayout");
      await act(async () => {
        raiz.render(
          <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
            <div />
          </AdminLayout>,
        );
      });
      const antes = conferenciasDePedidos;
      const status = statusPorCanal.get(nome);
      expect(status).toBeTypeOf("function");
      await act(async () => {
        status?.("SUBSCRIBED");
        status?.("CLOSED");
        status?.("SUBSCRIBED");
        await new Promise((resolve) => setTimeout(resolve, 1200));
      });
      expect(conferenciasDePedidos).toBe(antes + 1);
    },
  );

  it("um evento isolado também confere (a coalescência não engole o primeiro)", async () => {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");

    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-orders" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });

    await esperarAte(() => conferenciasDePedidos >= 1);
    const depoisDaMontagem = conferenciasDePedidos;

    const handler = handlersPorCanal.get(
      "admin-layout-questions-badge#questions",
    );
    expect(handler).toBeTruthy();
    await act(async () => {
      handler!();
    });

    await esperarAte(() => conferenciasDePedidos > depoisDaMontagem);
    expect(conferenciasDePedidos).toBe(depoisDaMontagem + 1);
  });
});
