// @vitest-environment jsdom
import { MENSAGEM_TELEFONE_ESTRANGEIRO } from "@/lib/telefone-br";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "national",
      originCep: "38500-000",
      enableCoupons: false,
    },
    isLoaded: true,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: vi.fn(async () => {}),
    addAddress: vi.fn(),
    updateAddress: vi.fn(),
    loading: false,
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, profile: null, loading: false }),
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: [
      {
        product: {
          id: "prod-1",
          name: "Produto Teste",
          description: "",
          price: 100,
          images: [],
          category: "geral",
          stock: 10,
          sold: 0,
          isActive: true,
          isBestseller: false,
          freeShipping: false,
          createdAt: new Date(0).toISOString(),
        },
        quantity: 1,
      },
    ],
    cartTotal: 100,
    shippingFee: 0,
    clearCart: vi.fn(),
    selectedShippingOption: null,
    shippingCep: "",
  }),
}));
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return { useConfigDoCartao: () => estadoPronto(null) };
});
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useDeferredRender", () => ({
  useDeferredRender: () => true,
}));
vi.mock("@/hooks/useEconomiaDoFreteExibida", () => ({
  useEconomiaDoFreteExibida: () => 0,
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder: vi.fn() }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("CheckoutView — recusa WhatsApp de outro país na entrada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    for (const nome of ["localStorage", "sessionStorage"]) {
      const dados = new Map<string, string>();
      vi.stubGlobal(nome, {
        getItem: (k: string) => dados.get(k) ?? null,
        setItem: (k: string, v: string) => void dados.set(k, v),
        removeItem: (k: string) => void dados.delete(k),
      });
    }
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function drenar() {
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  }

  async function montar() {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView onNavigate={vi.fn()} onSetBackOverride={vi.fn()} />,
      );
    });
    await drenar();
  }

  it("recusa +51 987 654 321 sem mascarar como DDD 51 e limpa ao colar +55", async () => {
    await montar();
    const campo = document.getElementById("checkout-tel") as HTMLInputElement;

    await act(async () => {
      digitar("checkout-tel", "+51 987 654 321");
    });
    await drenar();

    expect(campo.value).toBe("");
    expect(campo.value).not.toBe("(51) 98765-4321");
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(campo.getAttribute("aria-describedby")).toBe("erro-checkout-tel");
    expect(document.getElementById("erro-checkout-tel")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => {
      digitar("checkout-tel", "+55 34 99999-1234");
    });
    await drenar();

    expect(campo.value).toBe("(34) 99999-1234");
    expect(campo.getAttribute("aria-invalid")).toBeNull();
    expect(document.getElementById("erro-checkout-tel")).toBeNull();
  });

  it("preserva número já preenchido quando cola número estrangeiro e aceita +55 (011)", async () => {
    await montar();
    const campo = document.getElementById("checkout-tel") as HTMLInputElement;

    await act(async () => {
      digitar("checkout-tel", "+55 34 99999-1234");
    });
    await drenar();
    expect(campo.value).toBe("(34) 99999-1234");

    await act(async () => {
      digitar("checkout-tel", "+51 987 654 321");
    });
    await drenar();

    expect(campo.value).toBe("(34) 99999-1234");
    expect(document.getElementById("erro-checkout-tel")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => {
      digitar("checkout-tel", "+55 (011) 99999-8888");
    });
    await drenar();

    expect(campo.value).toBe("(11) 99999-8888");
    expect(document.getElementById("erro-checkout-tel")).toBeNull();
  });
});
