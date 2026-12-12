// @vitest-environment jsdom
//
// Lote 382 (Peça C): em Meus pedidos (CartView), quando há mais pedidos no
// servidor além dos já baixados (`temMaisPedidosDoCliente`), as abas
// "Em andamento" e "Histórico" mostram "+" no contador (ex.: "Histórico (48+)")
// para deixar claro que o número é parcial. Quando tudo já foi baixado, o "+"
// some ("Histórico (48)").
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const UUID_USUARIO = "22222222-2222-4222-8222-222222222222";
const UUID_PRODUTO = "11111111-1111-4111-8111-111111111111";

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
const produtosDeFreteGratis = () => [];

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
  useProducts: () => ({
    getFreeShippingEligibleProducts: produtosDeFreteGratis,
  }),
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

function criarPedido(indice: number, status: Order["status"]): Order {
  const sufixo = String(indice).padStart(12, "0");
  const iso = new Date(
    Date.UTC(2026, 11, 1, 12, 0, 0) - indice * 60_000,
  ).toISOString();
  return {
    id: `00000000-0000-4000-8000-${sufixo}`,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [
      {
        productId: UUID_PRODUTO,
        name: `Peça ${indice}`,
        price: 50,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 50,
    shipping: 0,
    discount: 0,
    total: 50,
    paymentMethod: "pix",
    status,
    createdAt: iso,
    updatedAt: iso,
    cancelledAfterShipping: false,
  };
}

function criar50Pedidos(): Order[] {
  const lista: Order[] = [];
  for (let i = 1; i <= 2; i += 1) {
    lista.push(criarPedido(i, "pending"));
  }
  for (let i = 3; i <= 50; i += 1) {
    lista.push(criarPedido(i, "delivered"));
  }
  return lista;
}

describe("CartView — abas de Meus pedidos mostram '+' quando há mais", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onNavigate: ReturnType<typeof vi.fn<() => void>>;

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

    estado.pedidos = criar50Pedidos();
    estado.temMais = false;
    estado.fetchUserOrders.mockReset().mockResolvedValue(estado.pedidos);
    estado.carregarMais.mockReset().mockResolvedValue([]);
    onNavigate = vi.fn<() => void>();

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

  async function renderizar() {
    const { CartView } = await import("@/views/customer/CartView");
    await act(async () => {
      raiz.render(<CartView onNavigate={onNavigate} initialTab="orders" />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  const textoDaAba = (prefixo: string) =>
    [...hospedeiro.querySelectorAll("[data-pedidos-filtros] button")]
      .find((b) => b.textContent?.trim().startsWith(prefixo))
      ?.textContent?.trim();

  it("50 pedidos com temMais=true mostra 'Histórico (48+)'", async () => {
    estado.temMais = true;
    await renderizar();

    expect(textoDaAba("Histórico")).toBe("Histórico (48+)");
    expect(textoDaAba("Em andamento")).toBe("Em andamento (2+)");
  });

  it("50 pedidos com temMais=false mostra 'Histórico (48)'", async () => {
    estado.temMais = false;
    await renderizar();

    expect(textoDaAba("Histórico")).toBe("Histórico (48)");
    expect(textoDaAba("Em andamento")).toBe("Em andamento (2)");
  });

  it("quando temMais muda de true para false, remove o '+'", async () => {
    estado.temMais = true;
    await renderizar();
    expect(textoDaAba("Histórico")).toBe("Histórico (48+)");

    estado.temMais = false;
    await renderizar();
    expect(textoDaAba("Histórico")).toBe("Histórico (48)");
    expect(textoDaAba("Em andamento")).toBe("Em andamento (2)");
  });
});
