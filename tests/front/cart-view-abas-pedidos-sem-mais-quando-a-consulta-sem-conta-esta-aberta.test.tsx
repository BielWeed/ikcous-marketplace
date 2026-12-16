// @vitest-environment jsdom
//
// Meus pedidos (CartView): o "+" no contador das abas ("Em andamento (1+)")
// promete que há mais pedidos no servidor para carregar. Com a consulta de
// "pedido feito sem conta" aberta, o botão "Carregar mais pedidos" sai da tela;
// então o "+" também sai, senão a aba prometeria pedidos que não dá para
// carregar. Sem a consulta aberta, o "+" e o botão aparecem juntos (controle).
// Dados 100% inventados.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const UUID_USUARIO = "33333333-3333-4333-8333-333333333333";

const estado = vi.hoisted(() => ({
  pedidos: [] as Order[],
  temMais: false,
  fetchUserOrders: vi.fn<() => Promise<Order[]>>(),
  carregarMais: vi.fn<() => Promise<Order[]>>(),
}));

const configDaLoja = { shippingFee: 10, freeShippingMin: 0 };
const usuarioLogado = { id: UUID_USUARIO };
const valorDoCarrinho = {
  cart: [],
  shippingFee: 10,
  updateQuantity: vi.fn<() => void>(),
  removeFromCart: vi.fn<() => void>(),
  selectedShippingOption: null as null,
  setSelectedShippingOption: vi.fn<() => void>(),
  setShippingCep: vi.fn<() => void>(),
};
const enderecosMock = {
  addresses: [],
  fetchAddresses: vi.fn<() => Promise<never[]>>(async () => []),
  loading: false,
  erroAoCarregar: false,
};

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: estado.pedidos,
    loading: false,
    isLoaded: true,
    ordersLoadError: null,
    fetchUserOrders: estado.fetchUserOrders,
    temMaisPedidosDoCliente: estado.temMais,
    carregandoMaisPedidosDoCliente: false,
    erroCarregarMaisPedidosDoCliente: null,
    carregarMaisPedidosDoCliente: estado.carregarMais,
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: configDaLoja }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ getFreeShippingEligibleProducts: () => [] }),
}));
vi.mock("@/hooks/useCart", () => ({ useCart: () => valorDoCarrinho }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuarioLogado }),
}));
vi.mock("@/hooks/useAddresses", () => ({ useAddresses: () => enderecosMock }));
vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/utils/haptic", () => ({
  haptic: {
    light: vi.fn<() => void>(),
    medium: vi.fn<() => void>(),
    success: vi.fn<() => void>(),
  },
}));

vi.mock("@/components/ui/custom/CartItemsList", () => ({
  CartItemsList: () => <div />,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => <div />,
}));
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: () => <div />,
}));
vi.mock("@/components/ui/custom/CartFooterSummary", () => ({
  CartFooterSummary: () => <div />,
}));
vi.mock("@/components/ui/custom/EmptyCart", () => ({
  EmptyCart: () => <div />,
}));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => <div />,
}));
vi.mock("@/components/ui/custom/OrderList", () => ({
  OrderList: () => <div data-testid="lista-pedidos" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const pedidoEmAndamento: Order = {
  id: "00000000-0000-4000-8000-000000000001",
  customer: { name: "Cliente Inventada", whatsapp: "34999990000" },
  items: [
    {
      productId: "11111111-1111-4111-8111-111111111111",
      name: "Peça Inventada",
      price: 10,
      quantity: 1,
      image: "",
    },
  ],
  subtotal: 10,
  shipping: 0,
  discount: 0,
  total: 10,
  paymentMethod: "pix",
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  cancelledAfterShipping: false,
};

describe("CartView: contador das abas com a consulta sem conta aberta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    const criarStorage = () => {
      const mapa = new Map<string, string>();
      return {
        getItem: (chave: string) => mapa.get(chave) ?? null,
        setItem: (chave: string, valor: string) => {
          mapa.set(chave, String(valor));
        },
        removeItem: (chave: string) => {
          mapa.delete(chave);
        },
        clear: () => {
          mapa.clear();
        },
      };
    };
    vi.stubGlobal("localStorage", criarStorage());
    vi.stubGlobal("sessionStorage", criarStorage());

    estado.pedidos = [pedidoEmAndamento];
    estado.temMais = true;
    estado.fetchUserOrders.mockReset().mockResolvedValue(estado.pedidos);
    estado.carregarMais.mockReset().mockResolvedValue([]);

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

  async function esperarUmPouco() {
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  async function renderizar() {
    const { CartView } = await import("@/views/customer/CartView");
    await act(async () => {
      raiz.render(<CartView onNavigate={vi.fn()} initialTab="orders" />);
    });
    await esperarUmPouco();
  }

  const botaoComTexto = (texto: string) =>
    [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
  const textoDaAba = (prefixo: string) =>
    [...hospedeiro.querySelectorAll("[data-pedidos-filtros] button")]
      .find((b) => b.textContent?.trim().startsWith(prefixo))
      ?.textContent?.trim();

  it("com a consulta aberta o botão 'Carregar mais pedidos' sai e o '+' da aba sai junto", async () => {
    await renderizar();

    // Controle: com a lista à vista, o "+" e o botão aparecem juntos.
    expect(textoDaAba("Em andamento")).toBe("Em andamento (1+)");
    expect(botaoComTexto("Carregar mais pedidos")).toBeDefined();

    const consultar = botaoComTexto("Consultar pedido");
    expect(consultar).toBeDefined();
    await act(async () => {
      consultar?.click();
    });
    await esperarUmPouco();

    expect(botaoComTexto("Carregar mais pedidos")).toBeUndefined();
    expect(textoDaAba("Em andamento")).toBe("Em andamento (1)");
  });
});
