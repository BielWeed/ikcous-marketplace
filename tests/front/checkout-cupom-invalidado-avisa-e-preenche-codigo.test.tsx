// @vitest-environment jsdom
//
// Defeito 4: quando mudar o carrinho invalida o cupom restaurado:
//  - o erro nomeia qual código foi removido;
//  - aparece toast e aviso na barra fixa avisando que o total subiu;
//  - o campo de cupom abre pré-preenchido com o código removido;
//  - quando a recusa é por valor mínimo, há botão "Voltar ao carrinho".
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

const { mockConfig, mockValidateCoupon, toastInfo } = vi.hoisted(() => ({
  mockConfig: {
    shippingCoverage: "local" as const,
    originCep: "38500-000",
    localCepRange: "01310-100",
    enableCoupons: true,
    formasPagamentoEntrega: ["pix", "card", "cash"],
  },
  mockValidateCoupon: vi.fn(),
  toastInfo: vi.fn(),
}));

const OPCAO_LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 0,
  deliveryDays: 1,
  provider: "local",
};

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: toastInfo,
    dismiss: vi.fn(),
  },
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

describe("CheckoutView — cupom invalidado ao mudar o carrinho avisa, nomeia e pré-preenche", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    mockValidateCoupon.mockReset();
    toastInfo.mockReset();
    onNavigate.mockReset();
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

  it("nomeia o cupom removido no erro, dispara toast e aviso na barra, pré-preenche o input e oferece Voltar ao carrinho", async () => {
    salvarRascunhoDoCheckout(sessionStorage, {
      ...rascunhoVazio(),
      cupom: "PROMO20",
    });
    mockValidateCoupon.mockResolvedValueOnce({
      valid: false,
      discount: 0,
      message:
        "Faltam R$ 20,00 em produtos para usar este cupom (mínimo de R$ 100,00).",
    });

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

    const erro = hospedeiro.querySelector("#erro-cupom");
    expect(erro?.textContent).toContain(
      "O cupom PROMO20 foi removido: Faltam R$ 20,00 em produtos para usar este cupom (mínimo de R$ 100,00).",
    );

    expect(toastInfo).toHaveBeenCalledWith(
      expect.stringContaining("O cupom PROMO20 foi removido:"),
    );

    const input =
      hospedeiro.querySelector<HTMLInputElement>("#coupon-code-input");
    expect(input?.value).toBe("PROMO20");

    const avisoBarra = document.body.querySelector(
      '[data-testid="checkout-aviso-cupom-barra"]',
    );
    expect(avisoBarra?.textContent).toContain("Cupom PROMO20 removido");

    const voltarNoCard = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Voltar ao carrinho",
    );
    expect(voltarNoCard).toBeDefined();
    await act(async () => {
      voltarNoCard?.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("cart");
  });
});
