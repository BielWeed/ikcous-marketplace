// @vitest-environment jsdom
// Achado 4: na consulta de visitante (retrato OTP sem sessão dona), não
// afirmar contestação no cartão nem que a loja não devolveu sem essa prova.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { tabelasConsultadas } = vi.hoisted(() => ({
  tabelasConsultadas: [] as string[],
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
    from: (tabela: string) => {
      tabelasConsultadas.push(tabela);
      return {
        select: () => ({
          eq: () => ({
            in: () => Promise.resolve({ data: [], error: null }),
            order: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      };
    },
  },
}));

// Funções e listas estáveis: o detalhe tem efeitos que dependem delas.
const { dadosDosPedidos } = vi.hoisted(() => ({
  dadosDosPedidos: {
    orders: [] as never[],
    ordersLoadError: null,
    fetchUserOrders: () => Promise.resolve([]),
    updateOrderStatus: () => Promise.resolve(),
    reenviarComprovante: () => Promise.resolve(),
  },
}));
vi.mock("@/hooks/useOrders", () => ({
  ErroCancelamentoNaoConcluido: class extends Error {},
  useOrders: () => dadosDosPedidos,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

vi.mock("@/hooks/useDevolucaoCliente", () => ({
  useDevolucaoCliente: () => ({
    atual: null,
    devolucoes: [],
    elegibilidade: null,
    erro: null,
    carregando: false,
    aguardandoAviso: false,
    recarregar: vi.fn(),
    solicitar: vi.fn(),
    cancelar: vi.fn(),
    informarEnvio: vi.fn(),
    enviarFoto: vi.fn(),
    descartarFotos: vi.fn(),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      enableReviews: true,
      storeAddress: "Rua Exemplo, 10",
      whatsappNumber: "11900000000",
    },
  }),
}));

vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: vi.fn().mockResolvedValue(true),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ID = "pedido-visitante-otp";

function pedidoDoRetrato(extra: Partial<Order>): Order {
  return {
    id: ID,
    customer: { name: "Cliente Visitante", whatsapp: "11900000001" },
    items: [
      {
        productId: "prod-1",
        name: "Blusa Teste",
        price: 100,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "online",
    metodoOnline: null,
    status: "cancelled",
    paymentStatus: "estornado",
    createdAt: "2026-10-15T10:00:00Z",
    updatedAt: "2026-10-15T11:00:00Z",
    cancelledAfterShipping: false,
    ...extra,
  };
}

function criarStorage() {
  const dados = new Map<string, string>();
  return {
    getItem: (c: string) => dados.get(c) ?? null,
    setItem: (c: string, v: string) => {
      dados.set(c, String(v));
    },
    removeItem: (c: string) => {
      dados.delete(c);
    },
    clear: () => dados.clear(),
    key: (i: number) => Array.from(dados.keys()).at(i) ?? null,
    get length() {
      return dados.size;
    },
  };
}

describe("Consulta de visitante — cancelado pago/estornado usa texto neutro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    tabelasConsultadas.length = 0;
    vi.stubGlobal("sessionStorage", criarStorage());
    vi.stubGlobal("localStorage", criarStorage());
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function abrirDetalhe(pedido: Order) {
    sessionStorage.setItem(
      "guest_tracked_orders",
      JSON.stringify({ consultadoEm: Date.now(), pedidos: [pedido] }),
    );
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId={ID}
          onBack={vi.fn()}
          onNavigate={vi.fn()}
          onRetomarPagamento={vi.fn()}
        />,
      );
    });
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it("detalhe de visitante estornado não consulta order_refunds nem fala em contestação no cartão", async () => {
    await abrirDetalhe(pedidoDoRetrato({ paymentStatus: "estornado" }));

    const texto = hospedeiro.textContent ?? "";
    expect(tabelasConsultadas).not.toContain("order_refunds");
    expect(texto).toContain(
      "Este pedido foi cancelado e o pagamento foi estornado.",
    );
    expect(texto).not.toMatch(/contestad|banco do seu cartão/i);
  });

  it("detalhe de visitante cancelado pago não consulta order_refunds nem afirma que não há devolução", async () => {
    await abrirDetalhe(pedidoDoRetrato({ paymentStatus: "pago" }));

    const texto = hospedeiro.textContent ?? "";
    expect(tabelasConsultadas).not.toContain("order_refunds");
    expect(texto).toContain(
      "Para acompanhar a devolução do valor, entre na conta usada na compra ou fale com a loja.",
    );
    expect(texto).not.toContain("Conferindo sua devolução");
    expect(texto).not.toContain("Fale com a loja para resolver.");
  });

  it("lista de visitante e consulta por código usa texto neutro em estornado sem metodoOnline", async () => {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    const estornado = pedidoDoRetrato({ paymentStatus: "estornado" });

    for (const props of [{ isGuest: true }, { consultaPorCodigo: true }]) {
      await act(async () => {
        raiz.render(
          <OrderList orders={[estornado]} onNavigate={vi.fn()} {...props} />,
        );
      });
      const frase =
        hospedeiro.querySelector('[data-testid="cancelled-order-phrase"]')
          ?.textContent ?? "";
      expect(frase).toBe("Pagamento estornado. Toque para ver os detalhes.");
      expect(frase).not.toMatch(/cartão|contestado/i);
    }
  });
});
