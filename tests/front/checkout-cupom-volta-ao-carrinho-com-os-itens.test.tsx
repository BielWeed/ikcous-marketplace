// @vitest-environment jsdom
//
// Lote 359 (1): ao voltar ao carrinho depois de criar o pedido (cancelar após
// falha, pagamento não concluído ou pedido morto no servidor), o CÓDIGO do
// cupom volta no rascunho junto com o DONO dele — nunca some em silêncio e
// nunca vaza para outra conta. Ao reabrir o checkout, a conferência já
// existente revalida contra o servidor (aplica o desconto se ainda vale, ou
// recusa com o motivo na tela se não vale mais).
import { marcarEnvioDoCheckout } from "@/lib/envio-do-checkout-em-curso";
import {
  lerRascunhoDoCheckout,
  limparRascunhoDoCheckout,
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import type { CartItem, Product, ShippingOption } from "@/types";
import { type ComponentType, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const {
  mockConfig,
  userAna,
  userBia,
  quemEstaLogado,
  mockValidateCoupon,
  createOrder,
  updateOrderStatus,
  clearCartSpy,
  addToCartSpy,
  onNavigate,
  onSetBackOverride,
  tempoReal,
} = vi.hoisted(() => {
  const userAna = { id: "a1a1a1a1-1111-4111-8111-111111111111" };
  const userBia = { id: "b2b2b2b2-2222-4222-8222-222222222222" };
  return {
    mockConfig: {
      shippingCoverage: "local" as const,
      originCep: "38500-000",
      localCepRange: "38500-000",
      enableCoupons: true,
      whatsappNumber: "34999998888",
      formasPagamentoEntrega: ["pix", "card", "cash"],
    },
    userAna,
    userBia,
    quemEstaLogado: { user: userAna as { id: string } | null },
    mockValidateCoupon: vi.fn(),
    createOrder: vi.fn(),
    updateOrderStatus: vi.fn(),
    clearCartSpy: vi.fn(),
    addToCartSpy: vi.fn(),
    onNavigate: vi.fn(),
    onSetBackOverride: vi.fn(),
    tempoReal: { avisar: null as null | ((evento: unknown) => void) },
  };
});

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

const PRODUTO: Product = {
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
};

const ITEM_INICIAL: CartItem = {
  product: PRODUTO,
  quantity: 1,
  variantId: "var-p",
  variantNames: "Tamanho: P",
};

let mockCart: CartItem[] = [ITEM_INICIAL];
let mockSelectedShippingOption: ShippingOption | null = OPCAO_LOCAL;

let pagamentoOnlineProps: {
  onErro?: (msg: string, categoria: "recuperavel" | "terminal") => void;
  onVoltarAoCarrinho?: () => void;
} = {};

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: mockConfig, isLoaded: true }),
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
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: quemEstaLogado.user,
    profile: null,
    loading: false,
  }),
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
        clearCartSpy();
        mockCart = [];
        mockSelectedShippingOption = null;
        // Espelha CartContext.clearCart: zera cupom/conta se houver rascunho.
        const rascunho = lerRascunhoDoCheckout(sessionStorage);
        if (rascunho) {
          salvarRascunhoDoCheckout(sessionStorage, {
            ...rascunho,
            cupom: null,
            contaDoCupom: null,
          });
        }
      },
      addToCart: (
        product: Product,
        quantity: number,
        variantId?: string,
        variantNames?: string,
      ) => {
        addToCartSpy(product, quantity, variantId, variantNames);
        mockCart = [
          ...mockCart,
          { product, quantity, variantId, variantNames },
        ];
        mockSelectedShippingOption = OPCAO_LOCAL;
      },
      selectedShippingOption: mockSelectedShippingOption,
      shippingCep: "38500-000",
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
    })),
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
vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: (
      _ligado: boolean,
      _admin: boolean,
      opcoes?: { onRealtimeEvent?: (evento: unknown) => void },
    ) => {
      if (opcoes?.onRealtimeEvent) tempoReal.avisar = opcoes.onRealtimeEvent;
      return { createOrder, updateOrderStatus };
    },
  };
});
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({ data: { status: "cancelled" }, error: null }),
        }),
      }),
    }),
  },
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
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));
vi.mock("@/components/checkout/PagamentoOnline", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@/components/checkout/PagamentoOnline")
    >();
  return {
    ...real,
    PagamentoOnline: (props: {
      onErro?: (msg: string, categoria: "recuperavel" | "terminal") => void;
      onVoltarAoCarrinho?: () => void;
    }) => {
      pagamentoOnlineProps = props;
      return null;
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperar(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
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

function localizarBotaoPorTexto(raiz: ParentNode, texto: string) {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function localizarBotaoFinalizar() {
  return [...document.body.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === "Finalizar pedido",
  ) as HTMLButtonElement | undefined;
}

describe("CheckoutView — cupom não some ao voltar ao carrinho e respeita o dono", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    marcarEnvioDoCheckout(false);
    globalThis.history.replaceState(null, "", "/checkout");
    quemEstaLogado.user = userAna;
    mockCart = [ITEM_INICIAL];
    mockSelectedShippingOption = OPCAO_LOCAL;
    pagamentoOnlineProps = {};
    tempoReal.avisar = null;
    mockValidateCoupon.mockReset().mockResolvedValue({
      valid: true,
      discount: 15,
    });
    createOrder.mockReset().mockResolvedValue({
      id: "c3c3c3c3-3333-4333-8333-333333333333",
      totalAmount: 85,
      discount: 15,
    });
    updateOrderStatus.mockReset().mockResolvedValue(undefined);
    clearCartSpy.mockReset();
    addToCartSpy.mockReset();
    onNavigate.mockReset();
    onSetBackOverride.mockReset();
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
    act(() => raiz.unmount());
    hospedeiro.remove();
    marcarEnvioDoCheckout(false);
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function criarPedidoOnlineComCupom(
    opcoes: { cupom?: string | null; semRemontar?: boolean } = {},
  ) {
    const { cupom = "VIP15", semRemontar = false } = opcoes;
    if (cupom) {
      salvarRascunhoDoCheckout(sessionStorage, {
        ...rascunhoVazio(),
        cupom,
        contaDoCupom: userAna.id,
      });
    }
    const { CheckoutView, CheckoutViewDaConta } = await import(
      "@/views/customer/CheckoutView"
    );
    const Tela: ComponentType<{
      onNavigate: typeof onNavigate;
      onSetBackOverride: typeof onSetBackOverride;
    }> = semRemontar ? CheckoutViewDaConta : CheckoutView;

    await act(async () => {
      raiz.render(
        <Tela onNavigate={onNavigate} onSetBackOverride={onSetBackOverride} />,
      );
    });
    await act(async () => {
      await esperar(420);
    });
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Pagar agora com PIX")!.click();
      digitar("checkout-name", "Ana Teste");
      digitar("checkout-tel", "34999999999");
      await esperar(0);
      await esperar(0);
    });
    if (cupom) {
      expect(hospedeiro.textContent).toContain(`${cupom} aplicado`);
    }
    const botaoFinalizar = localizarBotaoFinalizar()!;
    expect(botaoFinalizar.disabled).toBe(false);
    await act(async () => {
      botaoFinalizar.click();
      await esperar(20);
    });
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder.mock.calls[0][0].couponCode).toBe(cupom ?? undefined);
    expect(clearCartSpy).toHaveBeenCalledTimes(1);
    // `limparCompraCriada` apagou o rascunho e esvaziou o carrinho.
    expect(lerRascunhoDoCheckout(sessionStorage)).toBeNull();
    expect(mockCart).toHaveLength(0);
    return { CheckoutView, CheckoutViewDaConta };
  }

  it("caminho 1 (cancelar após falha): devolve os itens, regrava o cupom com o dono e o restaura ao reabrir o checkout", async () => {
    const { CheckoutView } = await criarPedidoOnlineComCupom();

    await act(async () => {
      pagamentoOnlineProps.onErro?.("Pagamento recusado.", "terminal");
    });
    const botaoCancelar = localizarBotaoPorTexto(
      hospedeiro,
      "Cancelar pedido e voltar ao carrinho",
    )!;
    expect(botaoCancelar).toBeDefined();

    await act(async () => {
      botaoCancelar.click();
      await esperar(20);
    });

    expect(addToCartSpy).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("cart");
    const rascunho = lerRascunhoDoCheckout(sessionStorage);
    expect(rascunho?.cupom).toBe("VIP15");
    expect(rascunho?.contaDoCupom).toBe(userAna.id);

    // Simula a cliente voltando do carrinho para o checkout na MESMA conta.
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    mockValidateCoupon.mockClear();
    mockValidateCoupon.mockResolvedValueOnce({ valid: true, discount: 15 });

    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await act(async () => {
      await esperar(420);
    });

    expect(mockValidateCoupon).toHaveBeenCalledWith("VIP15", 100);
    expect(hospedeiro.textContent).toContain("VIP15 aplicado");
  });

  it("se o cupom não valer mais ao reabrir o checkout após voltar ao carrinho, recusa e mostra o motivo na tela", async () => {
    const { CheckoutView } = await criarPedidoOnlineComCupom();

    await act(async () => {
      pagamentoOnlineProps.onVoltarAoCarrinho?.();
    });
    expect(lerRascunhoDoCheckout(sessionStorage)?.cupom).toBe("VIP15");

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    mockValidateCoupon.mockClear();
    mockValidateCoupon.mockResolvedValueOnce({
      valid: false,
      discount: 0,
      message: "Cupom esgotado",
    });

    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await act(async () => {
      await esperar(420);
    });

    expect(mockValidateCoupon).toHaveBeenCalledWith("VIP15", 100);
    expect(hospedeiro.textContent).not.toContain("VIP15 aplicado");
    expect(hospedeiro.textContent).toContain(
      "O cupom VIP15 foi removido: Cupom esgotado",
    );
    expect(lerRascunhoDoCheckout(sessionStorage)?.cupom ?? null).toBeNull();
  });

  it("caminho 2 (pagamento não concluído -> AvisoDePixEncerrado): clicar em 'Voltar ao carrinho' regrava o cupom com o dono", async () => {
    await criarPedidoOnlineComCupom();

    await act(async () => {
      tempoReal.avisar?.({
        eventType: "UPDATE",
        new: {
          id: "c3c3c3c3-3333-4333-8333-333333333333",
          payment_status: "recusado",
        },
      });
    });

    const botaoVoltar = localizarBotaoPorTexto(
      hospedeiro,
      "Voltar ao carrinho",
    )!;
    expect(botaoVoltar).toBeDefined();
    await act(async () => {
      botaoVoltar.click();
    });

    expect(addToCartSpy).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("cart");
    const rascunho = lerRascunhoDoCheckout(sessionStorage);
    expect(rascunho?.cupom).toBe("VIP15");
    expect(rascunho?.contaDoCupom).toBe(userAna.id);
  });

  it("caminho 3 (PagamentoOnline onVoltarAoCarrinho): regrava o cupom com o dono antes de navegar", async () => {
    await criarPedidoOnlineComCupom();

    expect(pagamentoOnlineProps.onVoltarAoCarrinho).toBeTypeOf("function");
    await act(async () => {
      pagamentoOnlineProps.onVoltarAoCarrinho?.();
    });

    expect(addToCartSpy).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("cart");
    const rascunho = lerRascunhoDoCheckout(sessionStorage);
    expect(rascunho?.cupom).toBe("VIP15");
    expect(rascunho?.contaDoCupom).toBe(userAna.id);
  });

  it("OUTRA conta abrindo o checkout na mesma aba nunca reaplica o cupom da conta anterior", async () => {
    const { CheckoutView } = await criarPedidoOnlineComCupom();

    await act(async () => {
      pagamentoOnlineProps.onVoltarAoCarrinho?.();
    });
    expect(lerRascunhoDoCheckout(sessionStorage)).toMatchObject({
      cupom: "VIP15",
      contaDoCupom: userAna.id,
    });

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    quemEstaLogado.user = userBia;
    mockValidateCoupon.mockClear();

    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await act(async () => {
      await esperar(420);
    });

    expect(mockValidateCoupon).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).not.toContain("VIP15");
    expect(lerRascunhoDoCheckout(sessionStorage)?.cupom ?? null).toBeNull();
  });

  it("visitante abrindo o checkout na mesma aba nunca vê nem valida o cupom da conta anterior", async () => {
    const { CheckoutView } = await criarPedidoOnlineComCupom();

    await act(async () => {
      pagamentoOnlineProps.onVoltarAoCarrinho?.();
    });
    expect(lerRascunhoDoCheckout(sessionStorage)).toMatchObject({
      cupom: "VIP15",
      contaDoCupom: userAna.id,
    });

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    quemEstaLogado.user = null;
    mockValidateCoupon.mockClear();

    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await act(async () => {
      await esperar(420);
    });

    expect(mockValidateCoupon).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).not.toContain("VIP15");
  });

  it("se a conta mudar antes de voltar ao carrinho na mesma instância, o cupom da conta anterior não é gravado", async () => {
    const { CheckoutViewDaConta } = await criarPedidoOnlineComCupom({
      semRemontar: true,
    });

    quemEstaLogado.user = userBia;
    await act(async () => {
      raiz.render(
        <CheckoutViewDaConta
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });

    // O rascunho que a Ana deixou ao aplicar o cupom não é o que se testa:
    // limpa antes, para provar que VOLTAR (já na conta da Bia) não grava nada.
    limparRascunhoDoCheckout(sessionStorage);
    await act(async () => {
      pagamentoOnlineProps.onVoltarAoCarrinho?.();
    });

    expect(lerRascunhoDoCheckout(sessionStorage)).toBeNull();
  });

  it("controle: pedido sem cupom volta ao carrinho sem gravar cupom no rascunho", async () => {
    createOrder.mockResolvedValueOnce({
      id: "c3c3c3c3-3333-4333-8333-333333333333",
      totalAmount: 100,
      discount: 0,
    });
    await criarPedidoOnlineComCupom({ cupom: null });

    await act(async () => {
      pagamentoOnlineProps.onVoltarAoCarrinho?.();
    });

    expect(addToCartSpy).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("cart");
    expect(lerRascunhoDoCheckout(sessionStorage)).toBeNull();
  });
});
