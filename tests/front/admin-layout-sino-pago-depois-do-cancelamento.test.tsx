// @vitest-environment jsdom
//
// A bolinha do sino (AdminLayout) conta o pedido cancelado cujo pagamento
// chegou depois (`pago_apos_expirar`) — a MESMA regra da lista de
// Notificações (`@/lib/pagos-depois-do-cancelamento`). Sem isto, o PIX pago
// depois que a varredura cancelou o pedido vencido não acendia nada. Quando a
// devolução sai, o pagamento vira `estornado` e a bolinha apaga.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  // As linhas `pago_apos_expirar` do banco e o ledger (`order_refunds`).
  pagosDepois: [] as Array<Record<string, unknown>>,
  ledger: [] as Array<Record<string, unknown>>,
  // `pedido_reembolsos_e_saldo` (LOTE-753c): o veredito do servidor. `null`
  // = o padrão (as linhas do ledger, nada em dúvida, nada por fora).
  saldo: null as unknown,
}));

function linhaJulgada(
  linha: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    id: linha.id ?? "linha-sem-id",
    status: linha.status,
    amount: linha.amount,
    pode_ter_saido: false,
    por_fora_liberado_em: null,
    por_fora_apos_espera_liberado: false,
    substituida_por_manual: false,
    eh_pix: true,
    ...extra,
  };
}

function saldoDoServidor(linhas: Array<Record<string, unknown>>, emDuvida = 0) {
  return {
    total: 100,
    valor_estornado: 0,
    em_voo: 0,
    em_duvida: emDuvida,
    manual: 0,
    disponivel: 0,
    reservado_por_fora: 0,
    linhas,
  };
}

const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

function linha(extra: Record<string, unknown> = {}) {
  return {
    id: PEDIDO,
    customer_name: "Maria Silva",
    total: 100,
    valor_estornado: 0,
    paid_at: "2026-11-28T15:00:00.000Z",
    updated_at: "2026-11-28T15:00:01.000Z",
    status: "cancelled",
    payment_status: "pago_apos_expirar",
    ...extra,
  };
}

function criarBuilder(tabela?: string) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: any = {};
  for (const nome of [
    "select",
    "eq",
    "in",
    "gte",
    "is",
    "or",
    "order",
    "limit",
  ]) {
    // eslint-disable-next-line security/detect-object-injection -- chave de uma lista fixa de métodos do dublê
    builder[nome] = vi.fn((...argumentos: unknown[]) => {
      calls.push([nome, ...argumentos]);
      return builder;
    });
  }
  const pedeOsPagosDepois = () =>
    calls.some(
      (c) => c[0] === "eq" && c[1] === "status" && c[2] === "cancelled",
    ) &&
    calls.some(
      (c) =>
        c[0] === "eq" &&
        c[1] === "payment_status" &&
        c[2] === "pago_apos_expirar",
    );
  builder.maybeSingle = vi.fn(() => Promise.resolve({ data: null }));
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve(
      tabela === "order_refunds"
        ? { data: estado.ledger, error: null }
        : pedeOsPagosDepois()
          ? {
              data: estado.pagosDepois,
              count: estado.pagosDepois.length,
              error: null,
            }
          : { count: 0, error: null },
    ).then(resolve, reject);
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => criarBuilder(tabela)),
    rpc: vi.fn((nome: string) =>
      Promise.resolve(
        nome === "pedido_reembolsos_e_saldo"
          ? (estado.saldo ?? {
              data: saldoDoServidor(
                estado.ledger.map((linha) => linhaJulgada(linha)),
              ),
              error: null,
            })
          : {
              data:
                nome === "admin_devolucoes_listar"
                  ? { total: 0, itens: [], contagem: { solicitada: 0 } }
                  : nome === "admin_desistencias_listar"
                    ? { total: 0, itens: [] }
                    : { total_count: 0 },
              error: null,
            },
      ),
    ),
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

// Cada passo num `act` próprio: dentro de um `act` só, o React segura a
// pintura até ele terminar e a condição sobre o DOM nunca mudaria.
async function esperarAte(condicao: () => boolean, timeoutMs = 5000) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(`condição não ficou verdadeira em ${timeoutMs}ms`);
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

describe("AdminLayout — pagamento que chegou depois do cancelamento acende o sino", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.pagosDepois = [];
    estado.ledger = [];
    estado.saldo = null;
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
  });

  async function montarSino() {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-dashboard" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    const sino = hospedeiro.querySelector(
      'header button[aria-label^="Notificações"]',
    );
    expect(sino).toBeTruthy();
    return sino as HTMLButtonElement;
  }

  it("um pedido pago depois de cancelado acende; devolvido (estornado), apaga", async () => {
    estado.pagosDepois = [linha()];
    const sino = await montarSino();
    await esperarAte(() => sino.querySelector("span") !== null);
    expect(sino.getAttribute("aria-label")).toBe(
      "Notificações, há avisos para conferir",
    );

    // A devolução saiu: o pedido deixa de ser `pago_apos_expirar`.
    estado.pagosDepois = [];
    act(() => {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
    });
    await esperarAte(() => sino.querySelector("span") === null);
    expect(sino.getAttribute("aria-label")).toBe("Notificações");
  });

  it("controle: nada pago depois de cancelado, nada pendente — o sino não acende", async () => {
    const sino = await montarSino();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(sino.querySelector("span")).toBeNull();
  });

  // Revisão de 29/11/2026: a bolinha segue a MESMA regra da lista — conta o
  // que ainda falta devolver, não o `payment_status` cru.
  async function esperarRodada() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
  }

  it("R$ 40 de R$ 100 já devolvidos: ainda falta, o sino acende", async () => {
    estado.pagosDepois = [linha({ valor_estornado: 40 })];
    const sino = await montarSino();
    await esperarAte(() => sino.querySelector("span") !== null);
  });

  it("tudo já devolvido (ainda pago_apos_expirar): o sino NÃO acende", async () => {
    estado.pagosDepois = [linha({ valor_estornado: 100 })];
    const sino = await montarSino();
    await esperarRodada();
    expect(sino.querySelector("span")).toBeNull();
    expect(sino.getAttribute("aria-label")).toBe("Notificações");
  });

  it("devolução em andamento no Mercado Pago: nada a fazer, o sino NÃO acende", async () => {
    estado.pagosDepois = [linha()];
    estado.ledger = [
      {
        order_id: PEDIDO,
        amount: 100,
        status: "em_processamento",
        solicitado_por: "admin",
        tentativas: 1,
      },
    ];
    const sino = await montarSino();
    await esperarRodada();
    expect(sino.querySelector("span")).toBeNull();
    expect(sino.getAttribute("aria-label")).toBe("Notificações");
  });

  // LOTE-753c (revisão Opus, 29/11/2026): devolução que pode já ter saído
  // (linha parada que pode ter saído, ou devolvida "por fora" em parte) PEDE
  // ato — abrir o pedido — mesmo quando a conta da tela daria "nada a fazer".
  it("por fora em parte numa linha ainda em processamento, resto em andamento: o sino ACENDE", async () => {
    estado.pagosDepois = [linha()];
    const porFora = {
      id: "r-fora",
      order_id: PEDIDO,
      amount: 60,
      status: "em_processamento",
      solicitado_por: "admin",
      tentativas: 2,
    };
    const resto = {
      id: "r-resto",
      order_id: PEDIDO,
      amount: 40,
      status: "solicitado",
      solicitado_por: "admin",
      tentativas: 0,
    };
    estado.ledger = [porFora, resto];
    estado.saldo = {
      data: saldoDoServidor([
        linhaJulgada(porFora, {
          pode_ter_saido: true,
          por_fora_liberado_em: "2026-11-20T12:00:00.000Z",
        }),
        linhaJulgada(resto),
      ]),
      error: null,
    };
    const sino = await montarSino();
    await esperarAte(() => sino.querySelector("span") !== null);
    expect(sino.getAttribute("aria-label")).toBe(
      "Notificações, há avisos para conferir",
    );
  });

  // LOTE-772 (mutante vivo do trem-256): a linha parada que a leitura de
  // `order_refunds` trouxe mas o servidor não julgou (leituras em instantes
  // diferentes) é EM DÚVIDA. Só o teste do painel pegava; aqui o sino. O resto
  // está todo em andamento, então sem a dúvida a conta daria "nada a fazer".
  it("linha FALHOU que o servidor não julgou, resto em andamento: o sino ACENDE", async () => {
    estado.pagosDepois = [linha()];
    const falhou = {
      id: "r-nao-julgada",
      order_id: PEDIDO,
      amount: 40,
      status: "falhou",
    };
    const andando = {
      id: "r-andando",
      order_id: PEDIDO,
      amount: 100,
      status: "em_processamento",
      solicitado_por: "admin",
      tentativas: 1,
    };
    estado.ledger = [falhou, andando];
    estado.saldo = {
      data: saldoDoServidor([linhaJulgada(andando)]),
      error: null,
    };
    const sino = await montarSino();
    await esperarAte(() => sino.querySelector("span") !== null);
    expect(sino.getAttribute("aria-label")).toBe(
      "Notificações, há avisos para conferir",
    );
  });

  it("linha FALHOU que pode ter saído: o sino acende (abrir o pedido)", async () => {
    estado.pagosDepois = [linha()];
    const falhou = {
      id: "r-a",
      order_id: PEDIDO,
      amount: 40,
      status: "falhou",
    };
    estado.ledger = [falhou];
    estado.saldo = {
      data: saldoDoServidor(
        [linhaJulgada(falhou, { pode_ter_saido: true })],
        40,
      ),
      error: null,
    };
    const sino = await montarSino();
    await esperarAte(() => sino.querySelector("span") !== null);
  });
});
