// @vitest-environment jsdom
//
// Achado 3: cancelamento pela cliente de pedido pagar na entrega já em
// `shipping` (sem etiqueta Melhor Envio) ficava invisível no sino, na bolinha
// e na lista de Notificações — deixando o entregador na rua e o estoque preso.
//
// O que este teste prova (falha antes da correção, passa depois):
// 1. A seleção e o montador de avisos incluem o pedido com
//    `situacao: "ja_saiu_sem_pagamento"`, `contaNoCracha: true` e orientação de
//    avisar o transporte e tocar em "O produto voltou"; quando o retorno é
//    confirmado (`returned_to_seller_at`), o aviso some.
// 2. A bolinha do sino (`AdminLayout`) acende só por esse cancelamento e apaga
//    quando `returned_to_seller_at` é preenchido.
// 3. A lista de Notificações (`AdminNotificationsView`) mostra o aviso no topo
//    (bloco `cancelados`), com "Avise o transporte", levando ao pedido.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type Aviso,
  type LinhaDeCancelamento,
  montarAvisos,
  selecionarCancelamentosDoCliente,
} from "@/utils/avisos-do-lojista";

const CLIENTE = "c1111111-1111-4111-8111-111111111111";
const ADMIN = "a1111111-1111-4111-8111-111111111111";
const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

const estado = vi.hoisted(() => ({
  historico: [] as LinhaDeCancelamento[],
  perfis: [] as Array<{ id: string; role: string }>,
  avisosParaTela: [] as Aviso[],
}));

function linhaEntregaJaSaida(
  extraPedido: Record<string, unknown> = {},
  extraLinha: Partial<LinhaDeCancelamento> = {},
): LinhaDeCancelamento {
  return {
    id: "h-entrega-1",
    order_id: PEDIDO,
    old_status: "shipping",
    created_by: CLIENTE,
    created_at: "2026-12-10T11:50:00.000Z",
    marketplace_orders: {
      id: PEDIDO,
      user_id: CLIENTE,
      customer_name: "Ana Costa",
      total: 89.9,
      payment_status: null,
      status: "cancelled",
      cancelled_after_shipping: true,
      returned_to_seller_at: null,
      pickup_address: null,
      shipping_label_id: null,
      shipping_label_url: null,
      ...extraPedido,
    },
    ...extraLinha,
  };
}

function criarBuilder(tabela: string) {
  let ehHead = false;
  const builder: any = {};
  builder.select = vi.fn((_colunas?: string, opcoes?: { head?: boolean }) => {
    ehHead = opcoes?.head === true;
    return builder;
  });
  let querOQueNaoVoltou = false;
  builder.eq = vi.fn((coluna: string) => {
    if (coluna === "cancelled_after_shipping") querOQueNaoVoltou = true;
    return builder;
  });
  builder.in = vi.fn(() => builder);
  builder.or = vi.fn(() => builder);
  builder.is = vi.fn(() => builder);
  builder.not = vi.fn(() => builder);
  builder.gte = vi.fn(() => builder);
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: null, error: null }),
  );
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase.
  builder.then = (resolve: any, reject?: any) => {
    if (tabela === "marketplace_order_history") {
      return Promise.resolve(
        ehHead
          ? { count: estado.historico.length, error: null }
          : {
              data: estado.historico,
              count: estado.historico.length,
              error: null,
            },
      ).then(resolve, reject);
    }
    // O sino conta o "produto por voltar" direto nos pedidos (sem prazo).
    if (tabela === "marketplace_orders" && querOQueNaoVoltou) {
      return Promise.resolve({
        count: estado.historico.filter((linha) => {
          const pedido = linha.marketplace_orders;
          return !Array.isArray(pedido) && !pedido?.returned_to_seller_at;
        }).length,
        error: null,
      }).then(resolve, reject);
    }
    if (tabela === "profiles") {
      return Promise.resolve({ data: estado.perfis, error: null }).then(
        resolve,
        reject,
      );
    }
    return Promise.resolve({ count: 0, data: [], error: null }).then(
      resolve,
      reject,
    );
  };
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: ADMIN }, isAdmin: true }),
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
vi.mock("@/hooks/useOnlineStatus", async (importOriginal) => {
  const diagnostico = {
    isOffline: false,
    latency: 0,
    quality: "excellent",
  } as const;
  return {
    ...(await importOriginal<typeof import("@/hooks/useOnlineStatus")>()),
    useConnectionDiagnostics: () => diagnostico,
  };
});
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));
vi.mock("@/hooks/useAvisosDoLojista", () => ({
  useAvisosDoLojista: () => ({
    avisos: estado.avisosParaTela,
    quantidadeNoCracha: estado.avisosParaTela.filter((a) => a.contaNoCracha)
      .length,
    carregando: false,
    fontesComFalha: [],
    listasCortadas: [],
    recarregar: vi.fn(),
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => criarBuilder(tabela)),
    rpc: vi.fn((nome: string) =>
      Promise.resolve({
        data:
          nome === "admin_devolucoes_listar"
            ? { total: 0, itens: [], contagem: { solicitada: 0 } }
            : nome === "admin_desistencias_listar"
              ? { total: 0, itens: [] }
              : { total_count: 0 },
        error: null,
      }),
    ),
    channel: vi.fn(() => {
      const canal: any = {};
      canal.on = vi.fn(() => canal);
      canal.subscribe = vi.fn(() => canal);
      return canal;
    }),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 2000, passoMs = 20 } = {},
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

describe("achado 3 — cancelamento pela cliente de pedido pagar na entrega já saído", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.historico = [];
    estado.perfis = [{ id: CLIENTE, role: "customer" }];
    estado.avisosParaTela = [];
    vi.clearAllMocks();
    localStorage.clear();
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
    act(() => raiz.unmount());
    hospedeiro.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("seleciona o cancelamento na entrega sem pagamento online, marca contaNoCracha e some após 'O produto voltou'", () => {
    const selecionados = selecionarCancelamentosDoCliente(
      [linhaEntregaJaSaida()],
      new Set([ADMIN]),
    );
    expect(selecionados).toHaveLength(1);
    expect(selecionados[0].situacao).toBe("ja_saiu_sem_pagamento");

    const avisos = montarAvisos({
      pedidos: [],
      perguntasPendentes: 0,
      avaliacoes: [],
      produtos: [],
      cancelamentosDoCliente: selecionados,
    });
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({
      tipo: "cancelamento",
      titulo: "Ana Costa cancelou o pedido #4F5A6B",
      destino: { view: "admin-orders", id: PEDIDO },
      contaNoCracha: true,
    });
    expect(avisos[0].detalhe).toContain("avise o transporte");
    expect(avisos[0].detalhe).toContain("O produto voltou");
    expect(avisos[0].detalhe).not.toMatch(/pago|reembolso/i);

    // Quando a loja confirma o retorno do produto, o aviso some.
    expect(
      selecionarCancelamentosDoCliente(
        [
          linhaEntregaJaSaida({
            returned_to_seller_at: "2026-12-10T12:15:00.000Z",
          }),
        ],
        new Set([ADMIN]),
      ),
    ).toEqual([]);
  });

  it("acende a bolinha do sino no AdminLayout e apaga depois que a loja confirma 'O produto voltou'", async () => {
    estado.historico = [linhaEntregaJaSaida()];
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");

    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-dashboard" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });

    await esperarAte(
      () =>
        hospedeiro.querySelector(
          'header button[aria-label="Notificações, há avisos para conferir"]',
        ) !== null,
    );
    const sino = hospedeiro.querySelector(
      'header button[aria-label^="Notificações"]',
    );
    expect(sino?.querySelector("span")).not.toBeNull();
    expect(sino?.getAttribute("title")).not.toBe("Falha ao conferir avisos");

    // Loja confirma "O produto voltou" e a contagem é refeita.
    estado.historico = [
      linhaEntregaJaSaida({
        returned_to_seller_at: "2026-12-10T12:20:00.000Z",
      }),
    ];
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await esperarAte(
      () =>
        hospedeiro.querySelector('header button[aria-label="Notificações"]') !==
        null,
    );
    expect(
      hospedeiro
        .querySelector('header button[aria-label="Notificações"]')
        ?.querySelector("span"),
    ).toBeNull();
  });

  it("aparece no topo da tela de Notificações com orientação de transporte e abre o pedido", async () => {
    const cancelamentos = selecionarCancelamentosDoCliente(
      [linhaEntregaJaSaida()],
      new Set([ADMIN]),
    );
    estado.avisosParaTela = montarAvisos({
      pedidos: [],
      perguntasPendentes: 0,
      avaliacoes: [],
      produtos: [],
      cancelamentosDoCliente: cancelamentos,
    });
    const onNavigate = vi.fn();
    const { AdminNotificationsView } = await import(
      "@/views/admin/AdminNotificationsView"
    );

    await act(async () => {
      raiz.render(<AdminNotificationsView onNavigate={onNavigate} />);
    });

    const bloco = hospedeiro.querySelector('[data-bloco="cancelados"]');
    expect(bloco).not.toBeNull();
    expect(bloco?.textContent).toContain("Ana Costa cancelou o pedido #4F5A6B");
    expect(bloco?.textContent).toContain("Avise o transporte");
    expect(bloco?.textContent).toContain("O produto voltou");
    expect(bloco?.textContent).not.toContain("não conta no sino");

    const cartao = bloco?.querySelector<HTMLElement>(
      '[data-aviso="cancelamento"]',
    );
    expect(cartao).not.toBeNull();
    act(() => {
      cartao?.click();
    });
    // Sem o `id`: a ficha não tem o "O produto voltou". Vai para a lista, com
    // o recado de abrir o painel de cancelados neste pedido.
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("admin-orders");
    const { consumirPedidoDoPainelDeCancelados } = await import(
      "@/lib/aviso-leva-aos-cancelados"
    );
    expect(consumirPedidoDoPainelDeCancelados()).toEqual({ pedidoId: PEDIDO });
  });
});
