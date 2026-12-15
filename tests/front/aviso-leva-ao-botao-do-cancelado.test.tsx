// @vitest-environment jsdom
//
// Dois avisos mandavam para a FICHA do pedido, que não tem o botão que resolve:
// "O produto voltou" (pedido cancelado depois de sair) e "Já devolvi ao
// cliente" (pedido pago na mão e cancelado). Os dois botões moram no painel de
// cancelados da lista de Pedidos. Aqui o toque no aviso é levado até a tela
// Pedidos de verdade e se confere que o botão está à vista, no pedido certo.
import type { Order, View } from "@/types";
import { type Aviso, montarAvisos } from "@/utils/avisos-do-lojista";
import { act, useEffect, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  avisos: [] as unknown[],
  cancelados: [] as unknown[],
  foraDaJanela: 0,
  buscarAntigos: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
    from: () => ({
      select: () => Promise.resolve({ count: 0, error: null }),
    }),
    functions: { invoke: vi.fn() },
    channel: () => {
      const canal = { on: () => canal, subscribe: () => canal };
      return canal;
    },
    removeChannel: vi.fn(),
  },
}));
vi.mock("@/hooks/useAvisosDoLojista", () => ({
  useAvisosDoLojista: () => ({
    avisos: h.avisos,
    quantidadeNoCracha: h.avisos.length,
    carregando: false,
    fontesComFalha: [],
    listasCortadas: [],
    recarregar: vi.fn(),
  }),
}));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({
    isSupported: false,
    permission: "default",
    subscription: null,
    semConta: true,
    sondado: true,
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    session: { user: { id: "adm-1" } },
    profile: { full_name: "Lojista Teste" },
    isAdmin: true,
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({
    ref: { current: null },
    saveScroll: vi.fn(),
    resetRestored: vi.fn(),
    reiniciarScroll: vi.fn(),
  }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
const estaveis = vi.hoisted(() => ({
  loadOrders: () => {},
  fetchPedidosCancelados: () => Promise.resolve([]),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    totalOrders: 0,
    isLoaded: true,
    loading: false,
    loadOrders: estaveis.loadOrders,
    updateOrderStatus: vi.fn(),
    pedidosCancelados: h.cancelados,
    pedidosCanceladosIncompleto: false,
    canceladosForaDaJanela: h.foraDaJanela,
    buscarTambemCanceladosAntigos: h.buscarAntigos,
    fetchPedidosCancelados: estaveis.fetchPedidosCancelados,
  }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/useNumerosDosPedidos", () => ({
  useNumerosDosPedidos: () => ({
    paraPreparar: 0,
    aguardandoPagamento: 0,
    aCaminho: 0,
    abertosComPagamentoAConferir: 0,
    finalizados: 0,
    pagoECancelado: 0,
    falhou: { finalizados: false, pagoECancelado: false },
    recarregar: vi.fn(),
    pedirRecarga: vi.fn(),
  }),
}));
vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
}));
vi.mock("@/hooks/useEstornosEmCursoDosPedidos", () => ({
  useEstornosEmCursoDosPedidos: () => ({
    porPedido: new Map(),
    recarregar: vi.fn(),
    conferirAgora: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const ALVO = "11111111-0000-4000-8000-0000000aaaaa";
const OUTRO = "22222222-0000-4000-8000-0000000bbbbb";

function cancelado(id: string, extra: Partial<Order> = {}): Order {
  return {
    id,
    customer: { name: "Cliente Inventada", whatsapp: "34900000000" },
    items: [],
    subtotal: 80,
    shipping: 0,
    discount: 0,
    total: 80,
    paymentMethod: "pix",
    paymentStatus: null,
    status: "cancelled",
    createdAt: "2026-10-16T10:00:00Z",
    updatedAt: "2026-10-16T10:00:00Z",
    cancelledAfterShipping: true,
    returnedToSellerAt: null,
    ...extra,
  } as Order;
}

function avisoDoCancelado(id: string): Aviso {
  return {
    id: `devolucao:voltar:${id}`,
    tipo: "devolucao",
    titulo: "Pedido cancelado: o produto ainda não voltou",
    detalhe: "Toque no botão",
    quando: "2026-10-16T10:00:00Z",
    destino: { view: "admin-orders", id, noPainelDeCancelados: true },
    contaNoCracha: true,
  };
}

let hospedeiro: HTMLDivElement;
let raiz: Root;
const rolados: Element[] = [];
const navegar = vi.fn();
const casa = { ir: (_: View) => {} };

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  h.avisos = [];
  h.cancelados = [];
  h.foraDaJanela = 0;
  rolados.length = 0;
  localStorage.clear();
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
  Element.prototype.scrollIntoView = function (this: Element) {
    rolados.push(this);
  };
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

/**
 * Como no painel: Avisos é a tela da vez e Pedidos só monta na primeira visita
 * (o app "do zero"), ficando montada e inativa depois.
 */
async function montarPainel() {
  const { AdminNotificationsView } = await import(
    "@/views/admin/AdminNotificationsView"
  );
  const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
  let redesenhar = () => {};
  function Casa() {
    const [tela, setTela] = useState<View>("admin-notifications");
    const [visitou, setVisitou] = useState(false);
    const [, setVez] = useState(0);
    useEffect(() => {
      casa.ir = (destino) => {
        if (destino === "admin-orders") setVisitou(true);
        setTela(destino);
      };
      redesenhar = () => setVez((n) => n + 1);
    }, []);
    const ir = (destino: View, id?: string) => {
      navegar(...(id === undefined ? [destino] : [destino, id]));
      casa.ir(destino);
    };
    return (
      <>
        {tela === "admin-notifications" ? (
          <AdminNotificationsView onNavigate={ir} />
        ) : null}
        {visitou ? (
          <AdminOrdersView active={tela === "admin-orders"} onNavigate={ir} />
        ) : null}
      </>
    );
  }
  await act(async () => {
    raiz.render(<Casa />);
  });
  return {
    ir: (destino: View) => act(async () => casa.ir(destino)),
    redesenhar: () => act(async () => redesenhar()),
  };
}

const tocarNoAviso = (posicao = 0) =>
  act(async () => {
    hospedeiro
      .querySelectorAll<HTMLElement>("[data-aviso]")
      .item(posicao)
      .click();
  });

const painel = () => hospedeiro.querySelector('[role="dialog"]');
const emDestaque = () =>
  Array.from(hospedeiro.querySelectorAll('[aria-current="true"]'));
const textos = (el: Element) =>
  Array.from(el.querySelectorAll("button")).map((b) => b.textContent?.trim());

describe('aviso de "O produto voltou" leva ao botão', () => {
  it("abre Pedidos (do zero) com o painel aberto e o pedido do aviso em destaque, sem abrir a ficha", async () => {
    h.avisos = [avisoDoCancelado(ALVO)];
    h.cancelados = [cancelado(OUTRO), cancelado(ALVO)];
    await montarPainel();

    await tocarNoAviso();

    expect(navegar).toHaveBeenCalledExactlyOnceWith("admin-orders");
    expect(painel()).not.toBeNull();
    expect(emDestaque()).toHaveLength(1);
    expect(emDestaque()[0].textContent).toContain("#0AAAAA");
    expect(textos(emDestaque()[0])).toContain("O produto voltou");
    expect(rolados).toContain(emDestaque()[0]);
  });

  it("o Escape de troca de tela do painel não fecha o que o aviso acabou de abrir", async () => {
    h.avisos = [avisoDoCancelado(ALVO)];
    h.cancelados = [cancelado(ALVO)];
    await montarPainel();
    await tocarNoAviso();
    // Depois do `resetModules`: a mesma cópia do módulo que a tela usa.
    const { marcarEscapeSintetico } = await import("@/lib/escape-sintetico");

    await act(async () => {
      const tecla = new KeyboardEvent("keydown", { key: "Escape" });
      marcarEscapeSintetico(tecla);
      document.dispatchEvent(tecla);
    });
    expect(painel()).not.toBeNull();

    // O Escape da pessoa continua fechando.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(painel()).toBeNull();
  });

  it("lista que chega depois do toque: o painel abre quando ela chega", async () => {
    h.avisos = [avisoDoCancelado(ALVO)];
    const app = await montarPainel();
    await tocarNoAviso();
    expect(painel()).toBeNull();

    h.cancelados = [cancelado(ALVO)];
    await app.redesenhar();

    expect(painel()).not.toBeNull();
    expect(emDestaque()[0]?.textContent).toContain("#0AAAAA");
  });

  it("sair da aba fecha; voltar pelo menu não reabre; outro toque no aviso reabre no outro pedido", async () => {
    // O que o AdminLayout faz a cada troca de tela.
    const escapeDoPainel = async () => {
      const { marcarEscapeSintetico } = await import("@/lib/escape-sintetico");
      await act(async () => {
        const tecla = new KeyboardEvent("keydown", { key: "Escape" });
        marcarEscapeSintetico(tecla);
        document.dispatchEvent(tecla);
      });
    };
    h.avisos = [avisoDoCancelado(ALVO), avisoDoCancelado(OUTRO)];
    h.cancelados = [cancelado(ALVO), cancelado(OUTRO)];
    const app = await montarPainel();
    await tocarNoAviso(0);
    const primeiro = emDestaque()[0].textContent;

    await app.ir("admin-notifications");
    await escapeDoPainel();
    expect(painel()).toBeNull();
    await app.ir("admin-orders");
    expect(painel()).toBeNull();

    await app.ir("admin-notifications");
    await tocarNoAviso(1);
    expect(painel()).not.toBeNull();
    expect(emDestaque()).toHaveLength(1);
    expect(emDestaque()[0].textContent).not.toBe(primeiro);
  });

  it("pedido antigo, fora da janela da lista: pede os antigos uma vez", async () => {
    h.avisos = [avisoDoCancelado(ALVO)];
    h.cancelados = [cancelado(OUTRO)];
    h.foraDaJanela = 1;
    const app = await montarPainel();
    await tocarNoAviso();
    await app.redesenhar();

    expect(h.buscarAntigos).toHaveBeenCalledTimes(1);

    h.cancelados = [cancelado(OUTRO), cancelado(ALVO)];
    h.foraDaJanela = 0;
    await app.redesenhar();
    expect(emDestaque()[0]?.textContent).toContain("#0AAAAA");
    expect(h.buscarAntigos).toHaveBeenCalledTimes(1);
  });

  it("pedido que já está na lista não pede os antigos", async () => {
    h.avisos = [avisoDoCancelado(ALVO)];
    h.cancelados = [cancelado(ALVO)];
    h.foraDaJanela = 2;
    await montarPainel();
    await tocarNoAviso();

    expect(h.buscarAntigos).not.toHaveBeenCalled();
  });

  it('pago na mão e cancelado: o destaque é a linha com "Já devolvi ao cliente"', async () => {
    h.avisos = [avisoDoCancelado(ALVO)];
    h.cancelados = [
      cancelado(ALVO, {
        paymentStatus: "recebido_na_entrega",
        cancelledAfterShipping: false,
      }),
    ];
    await montarPainel();
    await tocarNoAviso();

    expect(emDestaque()).toHaveLength(1);
    expect(textos(emDestaque()[0])).toContain("Já devolvi ao cliente");
  });
});

describe("o recado do painel de cancelados", () => {
  it("vale uma vez, e esquecido vence", async () => {
    const lib = await import("@/lib/aviso-leva-aos-cancelados");
    lib.pedirPainelDeCancelados(ALVO, 1_000);
    expect(lib.consumirPedidoDoPainelDeCancelados(1_500)).toEqual({
      pedidoId: ALVO,
    });
    expect(lib.consumirPedidoDoPainelDeCancelados(1_600)).toBeNull();

    lib.pedirPainelDeCancelados(null, 1_000);
    expect(
      lib.consumirPedidoDoPainelDeCancelados(1_000 + 3_600_000),
    ).toBeNull();
  });
});

describe("quais avisos de cancelamento da cliente vão para o painel", () => {
  const destino = (situacao: string) =>
    montarAvisos({
      pedidos: [],
      perguntasPendentes: 0,
      avaliacoes: [],
      produtos: [],
      cancelamentosDoCliente: [
        {
          id: "h1",
          order_id: ALVO,
          customer_name: "Cliente Inventada",
          total: 80,
          created_at: "2026-10-16T10:00:00Z",
          situacao: situacao as never,
        },
      ],
    })[0].destino;

  it.each(["ja_saiu_sem_pagamento", "retirada_pronta"])(
    "%s: painel",
    (situacao) => {
      expect(destino(situacao)).toEqual({
        view: "admin-orders",
        id: ALVO,
        noPainelDeCancelados: true,
      });
    },
  );

  it.each([
    "reembolso_automatico",
    "ja_saiu",
    "sem_pagamento_online",
    "devolucao_combinada",
    "pago_depois",
  ])("%s: continua abrindo a ficha", (situacao) => {
    expect(destino(situacao)).toEqual({ view: "admin-orders", id: ALVO });
  });
});
