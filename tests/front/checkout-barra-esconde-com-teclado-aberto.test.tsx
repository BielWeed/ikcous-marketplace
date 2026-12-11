// @vitest-environment jsdom
//
// Defeito 1: no celular, abrir o teclado virtual (ex.: focar o campo de cupom)
// precisa esconder a barra fixa inferior do checkout para ela não cobrir o
// campo `#coupon-code-input`, o botão Aplicar nem o erro `#erro-cupom`.
import type { CartItem, Product, ShippingOption } from "@/types";
import type React from "react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const { mockConfig } = vi.hoisted(() => ({
  mockConfig: {
    shippingCoverage: "local" as const,
    originCep: "38500-000",
    localCepRange: "01310-100",
    enableCoupons: true,
    formasPagamentoEntrega: ["pix", "card", "cash"],
  },
}));

const OPCAO_LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 0,
  deliveryDays: 1,
  provider: "local",
};

// No jsdom a animação de saída nunca termina: o elemento que saiu ficaria no DOM.
vi.mock("framer-motion", async (original) => ({
  ...(await original<typeof import("framer-motion")>()),
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));
vi.mock("@/components/checkout/PagamentoOnline", () => ({
  PagamentoOnline: () => null,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: mockConfig, isLoaded: true }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, profile: null, loading: false }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: [],
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder: vi.fn(), updateOrderStatus: vi.fn() }),
}));
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useCuponsDoCheckout", () => ({
  useCuponsDoCheckout: () => ({
    cupons: [],
    situacao: "pronto",
    tentarDeNovo: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) },
}));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  const item: CartItem = {
    quantity: 1,
    product: {
      id: "prod-1",
      name: "Camiseta",
      description: "",
      price: 80,
      images: [],
      category: "geral",
      stock: 10,
      sold: 0,
      isActive: true,
      isBestseller: false,
      freeShipping: false,
      createdAt: "2026-12-01T00:00:00Z",
    } as Product,
  };
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: [item],
      cartTotal: 80,
      shippingFee: 0,
      clearCart: vi.fn(),
      addToCart: vi.fn(),
      selectedShippingOption: OPCAO_LOCAL,
      shippingCep: "01310-100",
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
    })),
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Ouvinte = () => void;
function criarVisualViewport(height: number) {
  const ouvintes = new Map<string, Set<Ouvinte>>();
  return {
    height,
    offsetTop: 0,
    scale: 1,
    addEventListener: vi.fn((tipo: string, fn: Ouvinte) => {
      if (!ouvintes.has(tipo)) ouvintes.set(tipo, new Set());
      ouvintes.get(tipo)?.add(fn);
    }),
    removeEventListener: vi.fn((tipo: string, fn: Ouvinte) => {
      ouvintes.get(tipo)?.delete(fn);
    }),
    emitir(tipo: string) {
      for (const fn of ouvintes.get(tipo) ?? []) fn();
    },
  };
}

describe("CheckoutView — barra fixa esconde com teclado aberto no celular", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let viewport: ReturnType<typeof criarVisualViewport>;

  beforeEach(() => {
    vi.useFakeTimers();
    viewport = criarVisualViewport(800);
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      configurable: true,
    });
    Object.defineProperty(window, "visualViewport", {
      value: viewport,
      configurable: true,
    });
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    sessionStorage.clear();
    localStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    Reflect.deleteProperty(window, "visualViewport");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const barraVisivel = () =>
    Boolean(
      document.body.querySelector('button[aria-label="Finalizar pedido"]'),
    );

  it("oculta a barra fixa ao abrir o teclado no campo de cupom e restaura ao fechar", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });

    expect(barraVisivel()).toBe(true);

    const abrirCampo = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-controls="campo-de-cupom"]',
    );
    expect(abrirCampo).not.toBeNull();
    await act(async () => {
      abrirCampo?.click();
    });
    const campoCupom =
      hospedeiro.querySelector<HTMLInputElement>("#coupon-code-input");
    expect(campoCupom).not.toBeNull();

    await act(async () => {
      campoCupom?.focus();
      viewport.height = 480;
      viewport.emitir("resize");
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(barraVisivel()).toBe(false);

    await act(async () => {
      viewport.height = 800;
      viewport.emitir("resize");
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(barraVisivel()).toBe(true);
  });
});
