// @vitest-environment jsdom
//
// Lote 376 (item 2): antes de criar o pedido quando a cliente escolheu
// cartão, o CheckoutView relê a configuração do cartão. Se a loja desligou
// o cartão, avisa ANTES de criar o pedido; se a releitura falhar (rede),
// segue sem bloquear a compra.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

import {
  type ConfigDoCartao,
  esquecerConfigDoCartao,
} from "@/lib/config-do-cartao";

const PEDIDO_ID = "00000000-0000-4000-8000-000000000201";
const USUARIO_ID = "00000000-0000-4000-8000-000000000202";
const ENDERECO_ID = "00000000-0000-4000-8000-000000000203";
const PRODUTO_ID = "00000000-0000-4000-8000-000000000204";

const { createOrder, lerLinhaConfig, toastError } = vi.hoisted(() => ({
  createOrder: vi.fn(),
  lerLinhaConfig: vi.fn(),
  toastError: vi.fn(),
}));

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();
const propsDoPagamento: Array<Record<string, unknown>> = [];

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "national",
      originCep: "38500-000",
      localCepRange: "01310-100",
      enableCoupons: false,
      pagamentoOnline: true,
      formasPagamentoEntrega: undefined,
    },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: [
        {
          id: ENDERECO_ID,
          user_id: USUARIO_ID,
          name: "Casa",
          recipient_name: "Cliente Teste",
          cep: "38500-000",
          street: "Rua Teste",
          number: "100",
          neighborhood: "Centro",
          city: "Monte Carmelo",
          state: "MG",
          is_default: true,
        },
      ],
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));

// Objeto FIXO: um `user` novo a cada render prende o CheckoutView num laço.
const USUARIO = { id: USUARIO_ID, email: "cliente@exemplo.com" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: USUARIO, profile: null, loading: false }),
}));

const itemDoCarrinho = () => ({
  product: {
    id: PRODUTO_ID,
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
    createdAt: new Date().toISOString(),
  },
  quantity: 1,
});

const ENTREGA_LOCAL = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 20,
  deliveryDays: 1,
  provider: "local",
};

let mockCart = [itemDoCarrinho()];
let mockCartTotal = 100;
let mockShippingFee = 20;
let mockShippingOpt: typeof ENTREGA_LOCAL | null = { ...ENTREGA_LOCAL };

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: mockCart,
      cartTotal: mockCartTotal,
      shippingFee: mockShippingFee,
      clearCart: () => {
        mockCart = [];
        mockCartTotal = 0;
        mockShippingFee = 0;
        mockShippingOpt = null;
      },
      selectedShippingOption: mockShippingOpt,
      shippingCep: null,
      setSelectedShippingOption: (opt: typeof mockShippingOpt) => {
        mockShippingOpt = opt;
      },
      setShippingCep: vi.fn(),
    })),
  };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => lerLinhaConfig(tabela),
          single: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

let mockConfigDoCartao: ConfigDoCartao | null = null;
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return { useConfigDoCartao: () => estadoPronto(mockConfigDoCartao) };
});

vi.mock("@/components/checkout/PagamentoOnline", () => ({
  PagamentoOnline: (props: Record<string, unknown>) => {
    propsDoPagamento.push(props);
    return null;
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function botaoPorTexto(
  raiz: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

type TelaCheckout = typeof import("@/views/customer/CheckoutView").CheckoutView;

describe("CheckoutView — relê config do cartão antes de criar pedido", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    esquecerConfigDoCartao();
    sessionStorage.clear();
    localStorage.clear();
    createOrder.mockReset();
    createOrder.mockResolvedValue({ id: PEDIDO_ID, totalAmount: 120 });
    lerLinhaConfig.mockReset();
    toastError.mockReset();
    onNavigate.mockClear();
    propsDoPagamento.length = 0;
    mockCart = [itemDoCarrinho()];
    mockCartTotal = 100;
    mockShippingFee = 20;
    mockShippingOpt = { ...ENTREGA_LOCAL };
    mockConfigDoCartao = { credito: true, debito: true, parcelasMax: 6 };
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    esquecerConfigDoCartao();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar(Tela: TelaCheckout) {
    await act(async () => {
      raiz.render(
        <Tela onNavigate={onNavigate} onSetBackOverride={onSetBackOverride} />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  async function preencherEFinalizar() {
    await act(async () => {
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      await esperarMicrotarefas();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    const botao = botaoPorTexto(document.body, "Finalizar Pedido")!;
    expect(botao.disabled).toBe(false);
    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
  }

  it("avisa antes de criar pedido se a loja desligou o cartão", async () => {
    lerLinhaConfig.mockResolvedValueOnce({
      data: { credito: false, debito: false, parcelas_max: 1 },
      error: null,
    });
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await montar(CheckoutView);

    const opcaoCartao = botaoPorTexto(
      hospedeiro,
      "Cartão de crédito ou débito",
    )!;
    await act(async () => {
      opcaoCartao.click();
      await esperarMicrotarefas();
    });

    await preencherEFinalizar();

    expect(lerLinhaConfig).toHaveBeenCalledWith("config_pagamento_cartao");
    expect(createOrder).not.toHaveBeenCalled();
    expect(propsDoPagamento).toHaveLength(0);
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining(
        "O pagamento com cartão não está disponível nesta loja agora.",
      ),
    );
    expect(document.body.textContent).toContain(
      "O pagamento com cartão não está disponível nesta loja agora.",
    );
    expect(
      botaoPorTexto(hospedeiro, "Cartão de crédito ou débito"),
    ).toBeUndefined();
  });

  it("segue como hoje quando a releitura falha por rede", async () => {
    lerLinhaConfig.mockResolvedValueOnce({
      data: null,
      error: { message: "falha de rede" },
    });
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await montar(CheckoutView);

    const opcaoCartao = botaoPorTexto(
      hospedeiro,
      "Cartão de crédito ou débito",
    )!;
    await act(async () => {
      opcaoCartao.click();
      await esperarMicrotarefas();
    });

    await preencherEFinalizar();

    expect(lerLinhaConfig).toHaveBeenCalledWith("config_pagamento_cartao");
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(propsDoPagamento.at(-1)?.metodo).toBe("cartao");
  });

  it("repassa a config relida se só um tipo continuou ligado", async () => {
    lerLinhaConfig.mockResolvedValueOnce({
      data: { credito: false, debito: true, parcelas_max: 1 },
      error: null,
    });
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await montar(CheckoutView);

    const opcaoCartao = botaoPorTexto(
      hospedeiro,
      "Cartão de crédito ou débito",
    )!;
    await act(async () => {
      opcaoCartao.click();
      await esperarMicrotarefas();
    });

    await preencherEFinalizar();

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(propsDoPagamento.at(-1)?.configDoCartao).toEqual({
      credito: false,
      debito: true,
      parcelasMax: 1,
    });
  });

  it("não relê a config do cartão quando a cliente escolheu PIX", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await montar(CheckoutView);

    const opcaoPix = botaoPorTexto(hospedeiro, "Pagar agora com PIX")!;
    await act(async () => {
      opcaoPix.click();
      await esperarMicrotarefas();
    });

    await preencherEFinalizar();

    expect(lerLinhaConfig).not.toHaveBeenCalled();
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(propsDoPagamento.at(-1)?.metodo).toBe("pix");
  });
});
