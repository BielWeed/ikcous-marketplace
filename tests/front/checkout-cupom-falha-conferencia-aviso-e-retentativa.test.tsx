// @vitest-environment jsdom
//
// Defeito 2: quando a revalidação do cupom falha por rede/timeout:
//  - o cartão aplicado para de dizer "Conferindo o desconto…";
//  - o cartão oferece "Tentar conferir de novo" sem exigir remover e redigitar;
//  - a barra fixa explica o bloqueio com atalho de rolagem para `#titulo-cupons`.
import {
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import type { CartItem, Product, ShippingOption } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const { mockConfig, mockValidateCoupon } = vi.hoisted(() => ({
  mockConfig: {
    shippingCoverage: "local" as const,
    originCep: "38500-000",
    localCepRange: "01310-100",
    enableCoupons: true,
    formasPagamentoEntrega: ["pix", "card", "cash"],
  },
  mockValidateCoupon: vi.fn(),
}));

const OPCAO_LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 0,
  deliveryDays: 1,
  provider: "local",
};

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
  useCoupons: () => ({ validateCoupon: mockValidateCoupon }),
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
      price: 100,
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
      cartTotal: 100,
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

describe("CheckoutView — falha de rede ao conferir cupom avisa na barra e permite retentar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    mockValidateCoupon.mockReset();
    sessionStorage.clear();
    localStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("separa conferência falhada de conferindo, avisa na barra com rolagem e retenta ao clicar", async () => {
    salvarRascunhoDoCheckout(sessionStorage, {
      ...rascunhoVazio(),
      cupom: "CUPOM10",
    });
    mockValidateCoupon
      .mockResolvedValueOnce({
        valid: false,
        discount: 0,
        message: "A conexão está lenta. Tente aplicar o cupom de novo.",
        networkError: true,
      })
      .mockResolvedValueOnce({ valid: true, discount: 10 });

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

    const cartao = hospedeiro.querySelector('[data-testid="cupom-aplicado"]');
    expect(cartao?.textContent).not.toContain("Conferindo o desconto");
    expect(cartao?.textContent).toContain("Desconto não conferido");

    const avisoBarra = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="checkout-aviso-cupom-barra"]',
    );
    expect(avisoBarra).not.toBeNull();
    expect(avisoBarra?.textContent).toContain(
      "Não foi possível conferir o desconto do cupom",
    );

    const tituloCupons = document.getElementById("titulo-cupons");
    const rolar = vi.fn();
    if (tituloCupons) tituloCupons.scrollIntoView = rolar;
    await act(async () => {
      avisoBarra?.click();
    });
    expect(rolar).toHaveBeenCalledTimes(1);

    const tentarDeNovo = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Tentar conferir de novo"),
    );
    expect(tentarDeNovo).toBeDefined();
    await act(async () => {
      tentarDeNovo?.click();
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(mockValidateCoupon).toHaveBeenCalledTimes(2);
    expect(cartao?.textContent).toContain("Você economiza");
    expect(
      document.body.querySelector('[data-testid="checkout-aviso-cupom-barra"]'),
    ).toBeNull();
  });
});
