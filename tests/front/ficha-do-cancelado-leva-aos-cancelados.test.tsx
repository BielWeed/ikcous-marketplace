// @vitest-environment jsdom
//
// A ficha de um pedido cancelado não tem "O produto voltou" nem "Já devolvi ao
// cliente" — e é nela que caem o toque no push (`/admin-orders?id=`) e o aviso
// "o produto já saiu: avise o transporte". A própria ficha passa a levar ao
// painel de cancelados, onde os botões moram. É só navegação: nada é gravado.
import type { Order } from "@/types";
import { act, useEffect, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  orders: [] as unknown[],
  cancelados: [] as unknown[],
  atualizarStatus: vi.fn(),
  buscarCancelados: vi.fn(() => Promise.resolve([])),
  rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
  invoke: vi.fn(() => Promise.resolve({ data: null, error: null })),
}));

vi.mock("@/lib/supabase", () => {
  // Qualquer consulta encadeada responde vazio.
  const consulta = (): unknown => {
    const resposta = Promise.resolve({ data: [], error: null, count: 0 });
    const elo: unknown = new Proxy(() => {}, {
      get: (_, chave) => {
        if (chave === "then") return resposta.then.bind(resposta);
        if (chave === "single" || chave === "maybeSingle") {
          return () => Promise.resolve({ data: null, error: null });
        }
        return () => elo;
      },
    });
    return elo;
  };
  const canal = { on: () => canal, subscribe: () => canal };
  return {
    supabase: {
      from: consulta,
      rpc: h.rpc,
      functions: { invoke: h.invoke },
      channel: () => canal,
      removeChannel: vi.fn(),
    },
  };
});
vi.mock("@/components/admin/orders/EstornoCard", () => ({
  EstornoCard: () => <div data-testid="cartao-de-estorno" />,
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
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({
    ref: { current: null },
    saveScroll: vi.fn(),
    resetRestored: vi.fn(),
    reiniciarScroll: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));
const estaveis = vi.hoisted(() => ({ loadOrders: () => {} }));
vi.mock("@/hooks/useOrders", async () => {
  const real =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ErroPedidoMudou: real.ErroPedidoMudou,
    useOrders: () => ({
      orders: h.orders,
      totalOrders: h.orders.length,
      isLoaded: true,
      loading: false,
      loadOrders: estaveis.loadOrders,
      updateOrderStatus: h.atualizarStatus,
      pedidosCancelados: h.cancelados,
      pedidosCanceladosIncompleto: false,
      canceladosForaDaJanela: 0,
      buscarTambemCanceladosAntigos: vi.fn(),
      fetchPedidosCancelados: h.buscarCancelados,
    }),
  };
});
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
vi.mock("@/hooks/useDevolucoesAdmin", async () => {
  const real = await vi.importActual<
    typeof import("@/hooks/useDevolucoesAdmin")
  >("@/hooks/useDevolucoesAdmin");
  return { ...real, useDevolucoesAbertas: () => ({ abertas: 0 }) };
});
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

function pedido(extra: Partial<Order> = {}): Order {
  return {
    id: ALVO,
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

let hospedeiro: HTMLDivElement;
let raiz: Root;
const navegar = vi.fn();
const casa = { abrirFicha: (_?: string) => {} };

beforeEach(() => {
  vi.clearAllMocks();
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
  Element.prototype.scrollIntoView = () => {};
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

/** A ficha aberta como a abrem o push e o sino: pelo `id` da rota. */
async function abrirAFicha(doPedido: Order) {
  h.orders = [doPedido];
  h.cancelados = doPedido.status === "cancelled" ? [doPedido] : [];
  const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
  function Casa() {
    const [id, setId] = useState<string | undefined>(doPedido.id);
    useEffect(() => {
      casa.abrirFicha = setId;
    }, []);
    return (
      <AdminOrdersView
        active
        selectedOrderId={id}
        onNavigate={(view, novoId) => {
          navegar(view, novoId);
          setId(novoId);
        }}
      />
    );
  }
  await act(async () => {
    raiz.render(<Casa />);
  });
  expect(hospedeiro.querySelector("[data-pedidos-ficha]")).not.toBeNull();
}

const atalho = () =>
  hospedeiro.querySelector<HTMLButtonElement>(
    '[data-testid="ficha-abrir-cancelados"]',
  );
const painel = () => hospedeiro.querySelector('[role="dialog"]');
const botoesEmDestaque = () =>
  Array.from(hospedeiro.querySelectorAll('[aria-current="true"] button')).map(
    (b) => b.textContent?.trim(),
  );
const tocar = (el: HTMLElement | null) => act(async () => el?.click());

describe("ficha do cancelado: o caminho para o botão que resolve", () => {
  it.each([
    ["saiu sem pagamento", {}, "O produto voltou"],
    [
      "retirada pronta paga na loja",
      {
        paymentStatus: "recebido_na_entrega",
        retiradaNaLoja: true,
      },
      "O produto voltou",
    ],
    [
      "saiu e foi pago na mão",
      {
        paymentStatus: "recebido_na_entrega",
      },
      "O produto voltou",
    ],
    [
      "cobrança do app que nunca entrou",
      {
        paymentMethod: "online",
        paymentStatus: "expirado",
      },
      "O produto voltou",
    ],
    [
      "pago na mão, sem ter saído",
      {
        paymentStatus: "recebido_na_entrega",
        cancelledAfterShipping: false,
      },
      "Já devolvi ao cliente",
    ],
    [
      "pago na mão, produto já voltou",
      {
        paymentStatus: "recebido_na_entrega",
        returnedToSellerAt: "2026-10-17T10:00:00Z",
      },
      "Já devolvi ao cliente",
    ],
  ])("%s: abre os cancelados com o pedido marcado", async (_, extra, botao) => {
    await abrirAFicha(pedido(extra as Partial<Order>));
    expect(atalho()).not.toBeNull();

    await tocar(atalho());

    expect(navegar).toHaveBeenCalledExactlyOnceWith("admin-orders", undefined);
    expect(painel()).not.toBeNull();
    expect(botoesEmDestaque()).toContain(botao);
    // Só navegação: nada foi gravado.
    expect(h.atualizarStatus).not.toHaveBeenCalled();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("relê os cancelados ao tocar: o pedido pode ter acabado de ser cancelado", async () => {
    await abrirAFicha(pedido());
    h.buscarCancelados.mockClear();

    await tocar(atalho());

    expect(h.buscarCancelados).toHaveBeenCalledWith(true);
  });

  it("o recado vale uma vez: voltar da ficha depois não reabre o painel", async () => {
    await abrirAFicha(pedido());
    await tocar(atalho());
    await act(async () => casa.abrirFicha(ALVO));
    await act(async () => casa.abrirFicha(undefined));

    expect(hospedeiro.querySelector("[data-pedidos-ficha]")).toBeNull();
    expect(painel()).toBeNull();
  });

  it.each(["pago", "pago_apos_expirar", "estornado"])(
    "pago pelo app (%s): a ficha já tem o cartão, sem atalho",
    async (paymentStatus) => {
      await abrirAFicha(
        pedido({ paymentMethod: "online", paymentStatus } as Partial<Order>),
      );
      expect(
        hospedeiro.querySelector('[data-testid="cartao-de-estorno"]'),
      ).not.toBeNull();
      expect(atalho()).toBeNull();
    },
  );

  it.each([
    ["nunca pago nem enviado", { cancelledAfterShipping: false }],
    [
      "voltou e nunca foi pago",
      {
        returnedToSellerAt: "2026-10-17T10:00:00Z",
      },
    ],
    [
      "dinheiro já devolvido por inteiro",
      {
        paymentStatus: "recebido_na_entrega",
        cancelledAfterShipping: false,
        valorEstornado: 80,
      },
    ],
    [
      "estornado na mão, sem ter saído",
      {
        paymentStatus: "estornado",
        cancelledAfterShipping: false,
      },
    ],
    [
      "pedido em andamento",
      {
        status: "processing",
        paymentStatus: "recebido_na_entrega",
      },
    ],
  ])("%s: nada a resolver, sem atalho", async (_, extra) => {
    await abrirAFicha(pedido(extra as Partial<Order>));
    expect(atalho()).toBeNull();
  });
});
