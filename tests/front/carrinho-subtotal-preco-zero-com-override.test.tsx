// @vitest-environment jsdom
//
// T29-01 (BLOQUEIA — CartView.tsx): produto com `price: 0` e variação com
// `priceOverride > 0` tinha seu subtotal zerado pela guarda
// `if (!item?.product?.price) return sum;`, divergindo de CartContext.cartTotal,
// CartItemsList, CheckoutView e da RPC.
//
// Ao mesmo tempo, linhas corrompidas com `price: undefined` (ou NaN/Infinity) e
// sem `priceOverride` finito precisam continuar fora da soma, sem "R$ NaN".
import type { CartItem, ProductVariant } from "@/types";
import type { CartView as CartViewComponent } from "@/views/customer/CartView";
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

type Opcao = { id: string; name: string; price: number } | null;

const estado = vi.hoisted(() => ({
  cart: [] as CartItem[],
  user: { id: "u1" } as { id: string } | null,
  config: { shippingFee: 10, freeShippingMin: 200 } as Record<string, unknown>,
  frete: 18.37,
  freteIndefinido: false,
  freteGratis: false,
  opcao: null as Opcao,
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: estado.config, isLoaded: true }),
}));

vi.mock("@/contexts/CartContext", () => ({
  useCartContext: () => ({ cartTotal: 0 }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ getFreeShippingEligibleProducts: () => [] }),
}));

vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: estado.cart,
    shippingFee: estado.frete,
    freteIndefinido: estado.freteIndefinido,
    freteGratis: estado.freteGratis,
    cartTotal: 0,
    updateQuantity: vi.fn(),
    removeFromCart: vi.fn(),
    clearCart: vi.fn(),
    selectedShippingOption: estado.opcao,
    setSelectedShippingOption: vi.fn(),
    shippingCep: null,
    setShippingCep: vi.fn(),
    enderecoSelecionadoId: null,
    setEnderecoSelecionadoId: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: async () => {},
    loading: false,
  }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    fetchUserOrders: vi.fn().mockResolvedValue([]),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: estado.user }),
}));
vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));

vi.mock("@/components/ui/custom/CartItemsList", () => ({
  CartItemsList: () => <div data-testid="itens" />,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => <div data-testid="calculadora" />,
}));
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: ({
    progressPercent,
    amountToFree,
  }: {
    progressPercent: number;
    amountToFree: number;
  }) => (
    <div
      data-testid="progresso"
      data-percentual={String(progressPercent)}
      data-falta={String(amountToFree)}
    />
  ),
}));
vi.mock("@/components/ui/custom/OrderList", () => ({
  OrderList: () => <div data-testid="pedidos" />,
}));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => <div data-testid="busca-pedido" />,
}));
vi.mock("@/components/ui/custom/EmptyCart", () => ({
  EmptyCart: () => <div data-testid="carrinho-vazio" />,
}));
vi.mock("@/components/ui/custom/CartFooterSummary", () => ({
  CartFooterSummary: ({ total }: { total: number | null }) => (
    <div data-testid="rodape-total" data-total={String(total)} />
  ),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const normalizar = (t: string | null | undefined) =>
  (t ?? "").replaceAll(String.fromCharCode(160), " ").replace(/\s+/g, " ");

function criarLinha(
  id: string,
  price: number | undefined,
  quantity: number,
  extra?: { variantId?: string; variants?: ProductVariant[] },
): CartItem {
  return {
    product: {
      id,
      name: `Produto ${id}`,
      description: "",
      price: price as number,
      variants: extra?.variants ?? [],
      images: [],
      category: "Geral",
      stock: 20,
      sold: 0,
      isActive: true,
      isBestseller: false,
      freeShipping: false,
      createdAt: new Date(0).toISOString(),
    },
    quantity,
    variantId: extra?.variantId,
  };
}

function criarVariante(
  id: string,
  productId: string,
  priceOverride?: number | null,
): ProductVariant {
  return {
    id,
    productId,
    name: "Tamanho",
    value: "G",
    stockIncrement: 10,
    priceOverride: priceOverride ?? undefined,
    active: true,
  };
}

describe("CartView (T29-01) — subtotal com product.price === 0 e variant.priceOverride > 0", () => {
  let CartView: typeof CartViewComponent;
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeAll(async () => {
    ({ CartView } = await import("@/views/customer/CartView"));
  });

  beforeEach(() => {
    estado.cart = [];
    estado.user = { id: "u1" };
    estado.config = { shippingFee: 10, freeShippingMin: 200 };
    estado.frete = 18.37;
    estado.freteIndefinido = false;
    estado.freteGratis = false;
    estado.opcao = { id: "melhorenvio-pac", name: "PAC", price: 18.37 };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
  });

  async function renderizar() {
    await act(async () => {
      raiz.render(<CartView onNavigate={() => {}} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  const resumo = () =>
    Array.from(hospedeiro.querySelectorAll("h3"))
      .find((h) => h.textContent === "Resumo do Pedido")
      ?.closest(".sticky") as HTMLElement;

  const subtotalTexto = () => {
    const rotulo = Array.from(resumo().querySelectorAll("span")).find(
      (s) => s.textContent === "Subtotal",
    );
    return normalizar(rotulo?.nextElementSibling?.textContent);
  };

  const totalTexto = () =>
    normalizar(resumo().querySelector('[role="status"]')?.textContent);

  const totalRodape = () =>
    hospedeiro.querySelector<HTMLElement>('[data-testid="rodape-total"]')
      ?.dataset.total;

  it("produto com price: 0 e variante com priceOverride: 50 x 2 soma R$ 100,00 no subtotal e reflete no total", async () => {
    estado.frete = 0;
    estado.freteGratis = true;
    estado.opcao = { id: "melhorenvio-pac", name: "PAC", price: 0 };
    estado.cart = [
      criarLinha("p-zero", 0, 2, {
        variantId: "v-50",
        variants: [criarVariante("v-50", "p-zero", 50)],
      }),
    ];

    await renderizar();

    expect(subtotalTexto()).toBe("R$ 100,00");
    expect(totalTexto()).toBe("R$ 100,00");
    expect(totalRodape()).toBe("100");
  });

  it("produto com price: 0 + priceOverride: 50 x 2 soma ao frete pago no total e conta na barra de frete grátis", async () => {
    estado.frete = 18.37;
    estado.freteGratis = false;
    estado.opcao = { id: "melhorenvio-pac", name: "PAC", price: 18.37 };
    estado.cart = [
      criarLinha("p-zero", 0, 2, {
        variantId: "v-50",
        variants: [criarVariante("v-50", "p-zero", 50)],
      }),
      criarLinha("p-normal", 30, 1),
    ];

    await renderizar();

    expect(subtotalTexto()).toBe("R$ 130,00");
    expect(totalTexto()).toBe("R$ 148,37");
    expect(totalRodape()).toBe("148.37");
    const barra = hospedeiro.querySelector<HTMLElement>(
      '[data-testid="progresso"]',
    );
    expect(Number(barra?.dataset.falta)).toBeCloseTo(70, 5);
  });

  it("controle: variante brinde com priceOverride: 0 sobre produto de R$ 100,00 continua somando R$ 0,00", async () => {
    estado.frete = 0;
    estado.freteGratis = true;
    estado.cart = [
      criarLinha("p-brinde", 100, 2, {
        variantId: "v-brinde",
        variants: [criarVariante("v-brinde", "p-brinde", 0)],
      }),
    ];

    await renderizar();

    expect(subtotalTexto()).toBe("R$ 0,00");
    expect(totalTexto()).toBe("R$ 0,00");
  });

  it("linha corrompida com price: undefined e sem priceOverride continua ignorada sem NaN", async () => {
    estado.cart = [
      criarLinha("p-ok", 100, 2),
      criarLinha("p-corrompido", undefined, 3),
    ];

    await renderizar();

    expect(subtotalTexto()).toBe("R$ 200,00");
    expect(totalTexto()).toBe("R$ 218,37");
    expect(hospedeiro.textContent).not.toContain("NaN");
  });

  it("linhas corrompidas com price NaN, Infinity ou sem product ficam fora da soma sem NaN nem Infinity", async () => {
    estado.cart = [
      criarLinha("p-ok", 80, 1),
      criarLinha("p-nan", Number.NaN, 2),
      criarLinha("p-inf", Number.POSITIVE_INFINITY, 2),
      { quantity: 4 } as unknown as CartItem,
    ];

    await renderizar();

    expect(subtotalTexto()).toBe("R$ 80,00");
    expect(totalTexto()).toBe("R$ 98,37");
    expect(hospedeiro.textContent).not.toContain("NaN");
    expect(hospedeiro.textContent).not.toContain("Infinity");
  });

  it("produto com price: undefined mas variante com priceOverride finito soma normalmente", async () => {
    estado.frete = 0;
    estado.freteGratis = true;
    estado.cart = [
      criarLinha("p-undef-com-override", undefined, 2, {
        variantId: "v-45",
        variants: [criarVariante("v-45", "p-undef-com-override", 45)],
      }),
    ];

    await renderizar();

    expect(subtotalTexto()).toBe("R$ 90,00");
    expect(totalTexto()).toBe("R$ 90,00");
  });
});
