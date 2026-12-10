// @vitest-environment jsdom
//
// Achado 5: convidada precisa encontrar o formulário "Quero desistir da compra"
// (EntradaDaDesistencia) tanto na ficha do próprio pedido (OrderDetailsView)
// quanto na consulta sem conta dentro de "Meus pedidos" (ConsultaSemContaNaConta),
// inclusive em loja nova sem WhatsApp configurado. Regras de cancelamento e
// devolução da conta dona não mudam.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Order } from "@/types";

const { fetchUserOrders, estado } = vi.hoisted(() => ({
  fetchUserOrders: vi.fn(),
  estado: {
    user: null as { id: string } | null,
    loading: false,
    whatsappNumber: "",
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({
          in: () => Promise.resolve({ data: [], error: null }),
          order: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));
vi.mock("@/hooks/useOrders", () => ({
  ErroCancelamentoNaoConcluido: class extends Error {},
  useOrders: () => ({
    orders: [],
    ordersLoadError: null,
    fetchUserOrders,
    updateOrderStatus: vi.fn(),
    reenviarComprovante: vi.fn(),
    generateOrderOtp: vi.fn(),
    fetchOrdersByOtp: vi.fn(),
    idDaConta: estado.user?.id ?? null,
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: estado.user, loading: estado.loading }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      enableReviews: false,
      storeAddress: "Rua A, 10",
      storeSupportEmail: "",
      whatsappNumber: estado.whatsappNumber,
    },
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: () => {}, medium: () => {}, heavy: () => {} },
}));

const ID = "pedido-desistencia-convidada";
const pedidoComStatus = (status: Order["status"]): Order => ({
  id: ID,
  customer: { name: "Cliente", whatsapp: "34999999999" },
  items: [],
  subtotal: 100,
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "cash",
  paymentStatus: null,
  status,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T11:00:00Z",
  cancelledAfterShipping: false,
});

function armazem() {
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

let raiz: Root;
let hospedeiro: HTMLDivElement;

function guardarRetratoDoConvidado(status: Order["status"]) {
  sessionStorage.setItem(
    "guest_tracked_orders",
    JSON.stringify({
      consultadoEm: Date.now(),
      pedidos: [pedidoComStatus(status)],
    }),
  );
}

async function abrirFicha() {
  const { OrderDetailsView } = await import(
    "@/views/customer/OrderDetailsView"
  );
  await act(async () => {
    raiz.render(
      <OrderDetailsView orderId={ID} onBack={vi.fn()} onNavigate={vi.fn()} />,
    );
  });
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const botaoQueContem = (trecho: string) =>
  Array.from(hospedeiro.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent?.includes(trecho),
  );

async function abrirFolhaDeDesistencia(botao: HTMLButtonElement) {
  await act(async () => {
    botao.click();
    await import("@/components/devolucao/DesistirDaCompraSheet");
  });
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')).not.toBeNull(),
  );
  return document.querySelector('[role="dialog"]')!;
}

beforeAll(async () => {
  await import("@/views/customer/OrderDetailsView");
}, 60_000);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("sessionStorage", armazem());
  vi.stubGlobal("localStorage", armazem());
  vi.clearAllMocks();
  estado.user = null;
  estado.loading = false;
  estado.whatsappNumber = "";
  fetchUserOrders.mockResolvedValue([]);
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(async () => {
  await act(async () => {
    raiz.unmount();
  });
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

describe("EntradaDaDesistencia — ficha do pedido e consulta sem conta dentro da conta", () => {
  it.each(["processing", "delivered"] as const)(
    "ficha do pedido de convidada (%s) em loja sem WhatsApp: mostra 'Quero desistir da compra' e abre o formulário sem liberar 'Cancelar Pedido'",
    async (status) => {
      guardarRetratoDoConvidado(status);
      await abrirFicha();

      expect(hospedeiro.textContent).toContain("Meu pedido");
      expect(botaoQueContem("Cancelar Pedido")).toBeUndefined();
      expect(botaoQueContem("Falar com a loja")).toBeUndefined();

      const blocoAcoes = hospedeiro.querySelector(
        '[data-pedido-detalhe-bloco="acoes"]',
      );
      expect(blocoAcoes).not.toBeNull();
      const entrada = botaoQueContem("Quero desistir da compra");
      expect(entrada).toBeDefined();
      expect(blocoAcoes?.contains(entrada!)).toBe(true);

      const folha = await abrirFolhaDeDesistencia(entrada!);
      expect(folha.textContent).toContain("Quero desistir da compra");
    },
  );

  it("ficha de pedido de convidada consultado dentro de outra conta também oferece 'Quero desistir da compra'", async () => {
    estado.user = { id: "outra-conta" };
    guardarRetratoDoConvidado("processing");
    await abrirFicha();

    expect(botaoQueContem("Cancelar Pedido")).toBeUndefined();
    const entrada = botaoQueContem("Quero desistir da compra");
    expect(entrada).toBeDefined();

    const folha = await abrirFolhaDeDesistencia(entrada!);
    expect(folha.textContent).toContain("Quero desistir da compra");
  });

  it("limites na ficha: pedido já cancelado, pedido da própria conta e sessão carregando não mostram 'Quero desistir da compra'", async () => {
    // 1. Já cancelado sem conta
    guardarRetratoDoConvidado("cancelled");
    await abrirFicha();
    expect(hospedeiro.textContent).toContain("Meu pedido");
    expect(botaoQueContem("Quero desistir da compra")).toBeUndefined();

    // 2. Sessão carregando
    await act(async () => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    estado.loading = true;
    guardarRetratoDoConvidado("processing");
    await abrirFicha();
    expect(hospedeiro.textContent).toContain("Meu pedido");
    expect(botaoQueContem("Quero desistir da compra")).toBeUndefined();

    // 3. Pedido da própria conta
    await act(async () => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    estado.loading = false;
    estado.user = { id: "dona-1" };
    sessionStorage.clear();
    fetchUserOrders.mockResolvedValue([pedidoComStatus("processing")]);
    await abrirFicha();
    expect(botaoQueContem("Cancelar Pedido")).toBeDefined();
    expect(botaoQueContem("Quero desistir da compra")).toBeUndefined();
  });

  it("consulta sem conta dentro de Meus pedidos (ConsultaSemContaNaConta) em loja sem WhatsApp mostra 'Quero desistir da compra' e abre o formulário", async () => {
    estado.user = { id: "cliente-logada" };
    const { ConsultaSemContaNaConta } = await import(
      "@/components/ui/custom/ConsultaSemContaNaConta"
    );
    await act(async () => {
      raiz.render(
        <ConsultaSemContaNaConta
          onNavigate={vi.fn()}
          whatsappDaLoja=""
          onFechar={vi.fn()}
        />,
      );
    });

    const entrada = botaoQueContem("Quero desistir da compra");
    expect(entrada).toBeDefined();
    expect(botaoQueContem("Falar com a loja no WhatsApp")).toBeUndefined();

    const folha = await abrirFolhaDeDesistencia(entrada!);
    expect(folha.textContent).toContain("Quero desistir da compra");
  });
});
