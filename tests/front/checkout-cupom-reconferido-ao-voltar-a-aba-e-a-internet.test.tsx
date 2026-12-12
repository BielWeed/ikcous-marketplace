// @vitest-environment jsdom
//
// Lote 359 (2): o cupom já aplicado e conferido é conferido de novo ao voltar
// à aba (respeitando a espera mínima de 20 s, a mesma de `useCuponsDoCheckout`)
// ou ao voltar à internet (transição de `isOffline` ou evento `online` do
// navegador) — atualizando o selo/desconto na tela ou removendo com o motivo
// se deixou de valer, sem disparar durante o envio ou após concluir a compra.
import { marcarEnvioDoCheckout } from "@/lib/envio-do-checkout-em-curso";
import {
  lerRascunhoDoCheckout,
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import type { CartItem, Product, ShippingOption } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

type RespostaDoCupom = {
  valid: boolean;
  discount: number;
  message?: string;
  networkError?: boolean;
};

const {
  mockConfig,
  userAna,
  rede,
  mockValidateCoupon,
  createOrder,
  onNavigate,
  onSetBackOverride,
} = vi.hoisted(() => ({
  mockConfig: {
    shippingCoverage: "local" as const,
    originCep: "38500-000",
    localCepRange: "38500-000",
    enableCoupons: true,
    formasPagamentoEntrega: ["pix", "card", "cash"],
  },
  userAna: { id: "a1a1a1a1-1111-4111-8111-111111111111" },
  rede: { offline: false },
  mockValidateCoupon: vi.fn(),
  createOrder: vi.fn(),
  onNavigate: vi.fn(),
  onSetBackOverride: vi.fn(),
}));

const ENDERECO_PADRAO = [
  {
    id: "addr-1",
    user_id: "a1a1a1a1-1111-4111-8111-111111111111",
    name: "Casa",
    recipient_name: "Ana Teste",
    cep: "38500-000",
    street: "Rua Teste",
    number: "100",
    neighborhood: "Centro",
    city: "Monte Carmelo",
    state: "MG",
    is_default: true,
  },
];

const OPCAO_LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 0,
  deliveryDays: 1,
  provider: "local",
};

const ITEM_CARRINHO: CartItem = {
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

let mockCart: CartItem[] = [ITEM_CARRINHO];

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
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
  useAuth: () => ({ user: userAna, profile: null, loading: false }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: ENDERECO_PADRAO,
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));
vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: () => ({ createOrder, updateOrderStatus: vi.fn() }),
  };
});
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
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { ESTADO_PRONTO_SEM_CARTAO } = await import(
    "./duble-use-config-do-cartao"
  );
  return { useConfigDoCartao: () => ESTADO_PRONTO_SEM_CARTAO };
});
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => rede.offline,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) },
}));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => false,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: mockCart,
      cartTotal: mockCart.reduce(
        (soma, item) => soma + item.product.price * item.quantity,
        0,
      ),
      shippingFee: 0,
      clearCart: () => {
        mockCart = [];
      },
      addToCart: vi.fn(),
      selectedShippingOption: OPCAO_LOCAL,
      shippingCep: "38500-000",
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
    })),
  };
});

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

function localizarBotaoFinalizar() {
  return [...document.body.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === "Finalizar pedido",
  ) as HTMLButtonElement | undefined;
}

const totalDaBarra = () =>
  /TotalR\$\s*([\d.,]+)/.exec(document.body.textContent ?? "")?.[1] ?? null;

describe("CheckoutView — cupom aplicado é reconferido ao voltar à aba e à internet", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    marcarEnvioDoCheckout(false);
    rede.offline = false;
    mockCart = [ITEM_CARRINHO];
    mockValidateCoupon.mockReset().mockResolvedValue({
      valid: true,
      discount: 10,
    });
    createOrder.mockReset().mockResolvedValue({
      id: "d4d4d4d4-4444-4444-8444-444444444444",
      totalAmount: 90,
      discount: 10,
    });
    onNavigate.mockReset();
    onSetBackOverride.mockReset();
    sessionStorage.clear();
    localStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    marcarEnvioDoCheckout(false);
    sessionStorage.clear();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function visibilidade(estado: DocumentVisibilityState) {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(estado);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function abrirComCupomConferido() {
    salvarRascunhoDoCheckout(sessionStorage, {
      ...rascunhoVazio(),
      cupom: "CUPOM10",
      contaDoCupom: userAna.id,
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
    await act(async () => {
      digitar("checkout-name", "Ana Teste");
      digitar("checkout-tel", "34999999999");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);
    expect(
      hospedeiro.querySelector('[data-testid="cupom-aplicado"]')?.textContent,
    ).toMatch(/Você economiza R\$\s*10,00/);
    expect(totalDaBarra()).toBe("90,00");
    return CheckoutView;
  }

  it("voltar à aba antes dos 20 s mínimos não repete a consulta do cupom", async () => {
    await abrirComCupomConferido();

    await visibilidade("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(19_000);
    });
    await visibilidade("visible");

    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);
    expect(totalDaBarra()).toBe("90,00");
  });

  it("voltar à aba após 20 s reconfere o cupom, trava o Finalizar enquanto confere e atualiza o desconto e o total", async () => {
    await abrirComCupomConferido();

    let resolverSegunda!: (resposta: RespostaDoCupom) => void;
    mockValidateCoupon.mockImplementationOnce(
      () =>
        new Promise<RespostaDoCupom>((resolve) => {
          resolverSegunda = resolve;
        }),
    );

    await visibilidade("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await visibilidade("visible");

    expect(mockValidateCoupon).toHaveBeenCalledTimes(2);
    expect(mockValidateCoupon).toHaveBeenLastCalledWith("CUPOM10", 100);
    const cartao = hospedeiro.querySelector('[data-testid="cupom-aplicado"]');
    expect(cartao?.textContent).toContain("Conferindo o desconto");
    expect(localizarBotaoFinalizar()?.disabled).toBe(true);

    await act(async () => {
      resolverSegunda({ valid: true, discount: 5 });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(cartao?.textContent).toMatch(/Você economiza R\$\s*5,00/);
    expect(totalDaBarra()).toBe("95,00");
    expect(localizarBotaoFinalizar()?.disabled).toBe(false);
  });

  it("voltar à aba após 20 s quando o cupom deixou de valer remove o cupom com o motivo na tela", async () => {
    await abrirComCupomConferido();

    mockValidateCoupon.mockResolvedValueOnce({
      valid: false,
      discount: 0,
      message: "Cupom expirado",
    });

    await visibilidade("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await visibilidade("visible");

    expect(mockValidateCoupon).toHaveBeenCalledTimes(2);
    expect(
      hospedeiro.querySelector('[data-testid="cupom-aplicado"]'),
    ).toBeNull();
    expect(hospedeiro.textContent).toContain(
      "O cupom CUPOM10 foi removido: Cupom expirado",
    );
    expect(totalDaBarra()).toBe("100,00");
    expect(lerRascunhoDoCheckout(sessionStorage)?.cupom ?? null).toBeNull();
  });

  it("voltar à internet via transição de useOnlineStatus (offline -> online) reconfere o cupom já conferido sem esperar 20 s", async () => {
    const CheckoutView = await abrirComCupomConferido();

    rede.offline = true;
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);

    // Apenas 1 s depois (bem abaixo dos 20 s da volta à aba): voltar online já reconfere.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    mockValidateCoupon.mockResolvedValueOnce({ valid: true, discount: 4 });
    rede.offline = false;
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mockValidateCoupon).toHaveBeenCalledTimes(2);
    expect(
      hospedeiro.querySelector('[data-testid="cupom-aplicado"]')?.textContent,
    ).toMatch(/Você economiza R\$\s*4,00/);
    expect(totalDaBarra()).toBe("96,00");
  });

  it("sem internet (offline), voltar à aba mesmo após 25 s não tenta consultar o cupom", async () => {
    const CheckoutView = await abrirComCupomConferido();

    rede.offline = true;
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
    });

    await visibilidade("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    await visibilidade("visible");

    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);
  });

  it("voltar à internet via evento 'online' do navegador reconfere o cupom já conferido sem esperar 20 s", async () => {
    await abrirComCupomConferido();

    mockValidateCoupon.mockResolvedValueOnce({ valid: true, discount: 7 });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mockValidateCoupon).toHaveBeenCalledTimes(2);
    expect(
      hospedeiro.querySelector('[data-testid="cupom-aplicado"]')?.textContent,
    ).toMatch(/Você economiza R\$\s*7,00/);
    expect(totalDaBarra()).toBe("93,00");
  });

  it("não reconfere enquanto o pedido está em envio nem depois de a compra ser concluída", async () => {
    await abrirComCupomConferido();

    let criarPedidoChamado!: () => void;
    const aguardandoCreateOrder = new Promise<void>((resolve) => {
      criarPedidoChamado = resolve;
    });
    let resolverPedido!: (pedido: {
      id: string;
      totalAmount: number;
      discount: number;
    }) => void;
    createOrder.mockImplementationOnce(() => {
      criarPedidoChamado();
      return new Promise((resolve) => {
        resolverPedido = resolve;
      });
    });

    const botaoFinalizar = localizarBotaoFinalizar()!;
    expect(botaoFinalizar.disabled).toBe(false);
    await act(async () => {
      botaoFinalizar.click();
      await aguardandoCreateOrder;
    });
    expect(createOrder).toHaveBeenCalledTimes(1);

    // Durante o envio (< 30 s do prazo do pedido, >= 20 s da espera do cupom):
    await visibilidade("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    await visibilidade("visible");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);

    // Após concluir a compra: voltar à aba ou à internet não reconfere.
    await act(async () => {
      resolverPedido({
        id: "d4d4d4d4-4444-4444-8444-444444444444",
        totalAmount: 90,
        discount: 10,
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    await visibilidade("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    await visibilidade("visible");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);
  });

  it("remove os listeners de visibilidade e conexão ao desmontar", async () => {
    await abrirComCupomConferido();
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);

    await visibilidade("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    await visibilidade("visible");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);
  });
});
