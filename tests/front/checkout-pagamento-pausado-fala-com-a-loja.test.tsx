// @vitest-environment jsdom
import type { ConfigDoCartao } from "@/lib/config-do-cartao";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { esquecerRecusaDoPagamentoPeloApp } from "@/lib/pagamento-pelo-app-na-sessao";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const MENSAGEM_PAUSA =
  "A loja pausou o pagamento pelo app. Fale com a loja para combinar o pagamento.";
const PRAZO_FUTURO = "2999-01-01T00:00:00.000Z";

const createOrder = vi
  .fn()
  .mockResolvedValue({ id: "ped-999", totalAmount: 120 });
const criarPagamento = vi.fn();
const updateOrderStatus = vi.fn().mockResolvedValue(undefined);
const lerPedido = vi.fn();
const lerPoll = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();
const refreshStoreConfig = vi.fn().mockResolvedValue(undefined);
const pagamentoOnlineProps: Array<Record<string, unknown>> = [];

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

let mockWhatsappNumber: string | undefined;
let mockPagamentoOnline: boolean | undefined;
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "local",
      originCep: "38500-000",
      enableCoupons: false,
      whatsappNumber: mockWhatsappNumber,
      pagamentoOnline: mockPagamentoOnline,
    },
    isLoaded: true,
    refresh: refreshStoreConfig,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: [
        {
          id: "addr-1",
          user_id: "user-1",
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

const mockUser: { id: string; email?: string } = {
  id: "user-1",
  email: "cliente@exemplo.com",
};
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser, profile: null, loading: false }),
}));

let mockCart: Array<Record<string, unknown>> = [];
let mockCartTotal = 100;
let mockShippingFee = 20;
let mockSelectedShippingOption: {
  id: string;
  name: string;
  price: number;
  deliveryDays: number;
  provider: string;
} | null = null;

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
        mockSelectedShippingOption = null;
      },
      addToCart: vi.fn(),
      selectedShippingOption: mockSelectedShippingOption,
      shippingCep: "38500-000",
    })),
  };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: () => ({ createOrder, updateOrderStatus, criarPagamento }),
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

const mockConfigDoCartao: ConfigDoCartao = {
  credito: true,
  debito: true,
  parcelasMax: 6,
};
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return { useConfigDoCartao: () => estadoPronto(mockConfigDoCartao) };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => lerPedido(),
          single: () => lerPoll(),
          in: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

vi.mock("@/components/checkout/PagamentoOnline", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/components/checkout/PagamentoOnline")
  >()),
  PagamentoOnline: (props: Record<string, unknown>) => {
    pagamentoOnlineProps.push(props);
    return null;
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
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

function botaoPorTexto(
  raiz: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

type TelaCheckout = typeof import("@/views/customer/CheckoutView").CheckoutView;

describe("CheckoutView — pagamento pausado oferece falar com a loja e esconde formas na retomada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    createOrder.mockClear();
    createOrder.mockResolvedValue({ id: "ped-999", totalAmount: 120 });
    criarPagamento.mockReset();
    criarPagamento.mockReturnValue(new Promise(() => {}));
    updateOrderStatus.mockReset();
    updateOrderStatus.mockResolvedValue(undefined);
    lerPedido.mockReset();
    lerPoll.mockReset().mockResolvedValue({
      data: {
        payment_status: "aguardando",
        status: "pending",
        expires_at: null,
      },
      error: null,
    });
    onNavigate.mockClear();
    onSetBackOverride.mockClear();
    refreshStoreConfig.mockClear();
    pagamentoOnlineProps.length = 0;
    mockWhatsappNumber = undefined;
    mockPagamentoOnline = undefined;
    mockCart = [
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
          createdAt: new Date().toISOString(),
        },
        quantity: 1,
      },
    ];
    mockCartTotal = 100;
    mockShippingFee = 20;
    mockSelectedShippingOption = {
      id: "opt-mock",
      name: "Entrega Padrão",
      price: 20,
      deliveryDays: 3,
      provider: "flat_fee",
    };
    sessionStorage.clear();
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
    sessionStorage.clear();
    esquecerRecusaDoPagamentoPeloApp();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function aguardarBotaoFinalizar() {
    return vi.waitFor(() => {
      const botao = botaoPorTexto(document.body, "Finalizar Pedido");
      expect(botao?.disabled).toBe(false);
      return botao!;
    });
  }

  async function chegarNoPagamentoComCartao(
    CheckoutViewComponente: TelaCheckout,
  ) {
    await act(async () => {
      raiz.render(
        <CheckoutViewComponente
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    const cartao = botaoPorTexto(hospedeiro, "Cartão de crédito ou débito")!;
    await act(async () => {
      cartao.click();
      await esperarMicrotarefas();
    });

    await act(async () => {
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      digitar("checkout-cpf", "11144477735");
      await esperarMicrotarefas();
    });
    const botaoFinalizar = await aguardarBotaoFinalizar();
    await act(async () => {
      botaoFinalizar.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
  }

  async function montarRetomadaEscolhendoForma() {
    mockCart = [];
    mockCartTotal = 0;
    mockShippingFee = 0;
    mockSelectedShippingOption = null;
    lerPedido.mockResolvedValue({
      data: {
        user_id: "user-1",
        total: 149.9,
        metodo_online: null,
        gateway_payment_id: null,
        payment_status: "aguardando",
        status: "pending",
        expires_at: PRAZO_FUTURO,
      },
      error: null,
    });
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
          retomarPedidoId="ped-retomada"
        />,
      );
    });
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await esperarMicrotarefas();
      });
    }
  }

  it("(a) tela de erro de pausa com WhatsApp mostra 'Falar com a loja' acima de 'Ver meus pedidos', sem retry nem cancelamento", async () => {
    mockWhatsappNumber = "34999998888";
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "terminal",
          sinal: "pagamentoPausado",
        ) => void
      )(MENSAGEM_PAUSA, "terminal", "pagamentoPausado");
    });

    expect(hospedeiro.textContent).toContain(MENSAGEM_PAUSA);
    const falarComALoja = botaoPorTexto(hospedeiro, "Falar com a loja");
    const meusPedidos = botaoPorTexto(hospedeiro, "Ver meus pedidos");
    expect(falarComALoja).toBeDefined();
    expect(meusPedidos).toBeDefined();
    const botoes = [...hospedeiro.querySelectorAll("button")];
    expect(botoes.indexOf(falarComALoja!)).toBeLessThan(
      botoes.indexOf(meusPedidos!),
    );
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();

    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    await act(async () => {
      falarComALoja!.click();
    });
    expect(openSpy).toHaveBeenCalledTimes(1);
    const url = openSpy.mock.calls[0][0] as string;
    expect(url).toContain("https://wa.me/5534999998888?text=");
    expect(openSpy).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
    // O pedido JÁ existe: a mensagem fala de pagamento pausado, não nega o pedido.
    const texto = decodeURIComponent(url.split("?text=")[1] ?? "");
    expect(texto).toContain("o pagamento pelo app está pausado");
    expect(texto).not.toContain("não está aceitando pedidos");

    await act(async () => {
      meusPedidos!.click();
    });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("orders");
  });

  it("(a) tela de erro de pausa sem WhatsApp não mostra 'Falar com a loja' e mantém 'Ver meus pedidos'", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "terminal",
          sinal: "pagamentoPausado",
        ) => void
      )(MENSAGEM_PAUSA, "terminal", "pagamentoPausado");
    });

    expect(hospedeiro.textContent).toContain(MENSAGEM_PAUSA);
    expect(botaoPorTexto(hospedeiro, "Falar com a loja")).toBeUndefined();
    const meusPedidos = botaoPorTexto(hospedeiro, "Ver meus pedidos");
    expect(meusPedidos).toBeDefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();

    await act(async () => {
      meusPedidos!.click();
    });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("orders");
  });

  it("(b) retomada com pagamento online desligado mostra 'Pagamento pelo app pausado', esconde formas e oferece 'Falar com a loja' acima de 'Ver meus pedidos'", async () => {
    mockPagamentoOnline = false;
    mockWhatsappNumber = "34999998888";

    await montarRetomadaEscolhendoForma();

    expect(hospedeiro.querySelector("h1")?.textContent).toContain(
      "Pagamento pelo app pausado",
    );
    expect(hospedeiro.textContent).not.toContain(
      "Como você quer pagar este pedido?",
    );
    expect(hospedeiro.textContent).not.toContain(
      "Nada é cobrado até você escolher e confirmar o pagamento.",
    );
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      MENSAGEM_PAUSA,
    );
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cartão de crédito ou débito"),
    ).toBeUndefined();

    const falarComALoja = botaoPorTexto(hospedeiro, "Falar com a loja");
    const meusPedidos = botaoPorTexto(hospedeiro, "Ver meus pedidos");
    expect(falarComALoja).toBeDefined();
    expect(meusPedidos).toBeDefined();
    const botoes = [...hospedeiro.querySelectorAll("button")];
    expect(botoes.indexOf(falarComALoja!)).toBeLessThan(
      botoes.indexOf(meusPedidos!),
    );

    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    await act(async () => {
      falarComALoja!.click();
    });
    expect(openSpy).toHaveBeenCalledTimes(1);
    const url = openSpy.mock.calls[0][0] as string;
    expect(url).toContain("https://wa.me/5534999998888?text=");
    expect(openSpy).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
    // O pedido JÁ existe: a mensagem cita o número e não nega o pedido.
    const texto = decodeURIComponent(url.split("?text=")[1] ?? "");
    expect(texto).toContain("o pagamento pelo app está pausado");
    expect(texto).toContain(`#${numeroDoPedido("ped-retomada")}`);
    expect(texto).not.toContain("não está aceitando pedidos");

    await act(async () => {
      meusPedidos!.click();
    });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("orders");
  });

  it("(b) retomada com pagamento online desligado e sem WhatsApp mostra o aviso e mantém 'Ver meus pedidos' como saída", async () => {
    mockPagamentoOnline = false;

    await montarRetomadaEscolhendoForma();

    expect(hospedeiro.querySelector("h1")?.textContent).toContain(
      "Pagamento pelo app pausado",
    );
    expect(hospedeiro.textContent).not.toContain(
      "Como você quer pagar este pedido?",
    );
    expect(hospedeiro.textContent).not.toContain(
      "Nada é cobrado até você escolher e confirmar o pagamento.",
    );
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      MENSAGEM_PAUSA,
    );
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cartão de crédito ou débito"),
    ).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Falar com a loja")).toBeUndefined();

    const meusPedidos = botaoPorTexto(hospedeiro, "Ver meus pedidos");
    expect(meusPedidos).toBeDefined();
    await act(async () => {
      meusPedidos!.click();
    });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("orders");
  });

  it("(c) retomada com pagamento online ligado continua mostrando 'Pagar com PIX' e cartão", async () => {
    mockPagamentoOnline = true;
    mockWhatsappNumber = "34999998888";

    await montarRetomadaEscolhendoForma();

    expect(hospedeiro.textContent).toContain(
      "Como você quer pagar este pedido?",
    );
    expect(hospedeiro.textContent).toContain(
      "Nada é cobrado até você escolher e confirmar o pagamento.",
    );
    expect(hospedeiro.textContent).not.toContain("Pagamento pelo app pausado");
    expect(hospedeiro.textContent).not.toContain(MENSAGEM_PAUSA);
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeDefined();
    expect(
      botaoPorTexto(hospedeiro, "Cartão de crédito ou débito"),
    ).toBeDefined();
    expect(botaoPorTexto(hospedeiro, "Falar com a loja")).toBeUndefined();
  });
});
