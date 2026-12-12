// @vitest-environment jsdom
//
// Carrinho com peça local + leitura do carrinho salvo da conta falhando:
// antes o aviso só aparecia quando o carrinho estava vazio. Quem entrou na
// conta já tendo uma peça local via só essa peça, sem saber que o carrinho
// salvo ainda não carregou, e podia fechar o pedido sem as peças salvas.
//
// Agora CartView (ramo com itens) e CheckoutView (topo do formulário) mostram
// a faixa compacta com "Tentar de novo" chamando `relerCarrinhoSalvo`, sem
// bloquear o botão Finalizar.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CartItem, View } from "@/types";

// Referências ESTÁVEIS entre renders para não reativar efeitos em laço.
const {
  usuario,
  itensNoCarrinho,
  pedidosVazios,
  enderecosVazios,
  elegiveisVazios,
  configDaLoja,
  estado,
  mocks,
} = vi.hoisted(() => {
  const usuario = { id: "user-1" };
  const itensNoCarrinho: CartItem[] = [
    {
      product: {
        id: "prod-1",
        name: "Camiseta Teste",
        description: "",
        price: 50,
        images: [],
        category: "Roupas",
        stock: 10,
        sold: 0,
        isActive: true,
        isBestseller: false,
        freeShipping: false,
        createdAt: new Date(0).toISOString(),
      },
      quantity: 1,
    },
  ];
  return {
    usuario,
    itensNoCarrinho,
    pedidosVazios: [] as unknown[],
    enderecosVazios: [] as unknown[],
    elegiveisVazios: [] as unknown[],
    configDaLoja: {
      shippingFee: 10,
      freeShippingMin: 0,
      shippingCoverage: "local",
      originCep: "38500-000",
      enableCoupons: false,
      whatsappNumber: "34999998888",
      formasPagamentoEntrega: ["pix", "card", "cash"],
    },
    estado: {
      user: usuario as { id: string } | null,
      carrinhoSalvoNaoLido: false,
    },
    mocks: {
      relerCarrinhoSalvo: vi.fn<() => Promise<void>>(),
      renovarCarrinhoPeloCatalogo: vi.fn<() => Promise<void>>(),
      updateQuantity: vi.fn(),
      removeFromCart: vi.fn(),
      clearCart: vi.fn(),
      concluirCompra: vi.fn(),
      addToCart: vi.fn(),
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
      fetchAddresses: vi.fn(() => Promise.resolve()),
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      fetchUserOrders: vi.fn().mockResolvedValue([]),
      createOrder: vi.fn(),
      updateOrderStatus: vi.fn(),
      validateCoupon: vi.fn(),
      fetchProfile: vi.fn(),
      refreshStore: vi.fn(),
    },
  };
});

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: configDaLoja,
    isLoaded: true,
    refresh: mocks.refreshStore,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: estado.user,
    profile: null,
    loading: false,
    fetchProfile: mocks.fetchProfile,
  }),
}));

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: itensNoCarrinho,
      isLoading: false,
      carrinhoSalvoNaoLido: estado.carrinhoSalvoNaoLido,
      relerCarrinhoSalvo: mocks.relerCarrinhoSalvo,
      cartTotal: 50,
      shippingFee: 10,
      freteIndefinido: false,
      freteGratis: false,
      updateQuantity: mocks.updateQuantity,
      removeFromCart: mocks.removeFromCart,
      clearCart: mocks.clearCart,
      concluirCompra: mocks.concluirCompra,
      addToCart: mocks.addToCart,
      selectedShippingOption: null,
      freteEscolhidoPelaCliente: false,
      setSelectedShippingOption: mocks.setSelectedShippingOption,
      shippingCep: null,
      setShippingCep: mocks.setShippingCep,
      renovarCarrinhoPeloCatalogo: mocks.renovarCarrinhoPeloCatalogo,
    })),
  };
});

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: enderecosVazios,
    fetchAddresses: mocks.fetchAddresses,
    addAddress: mocks.addAddress,
    updateAddress: mocks.updateAddress,
    loading: false,
    erroAoCarregar: false,
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    fetchUserOrders: mocks.fetchUserOrders,
    orders: pedidosVazios,
    ordersLoadError: null,
    loading: false,
    createOrder: mocks.createOrder,
    updateOrderStatus: mocks.updateOrderStatus,
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    getFreeShippingEligibleProducts: () => elegiveisVazios,
  }),
}));

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: mocks.validateCoupon }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));

vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { ESTADO_PRONTO_SEM_CARTAO } = await import(
    "./duble-use-config-do-cartao"
  );
  return { useConfigDoCartao: () => ESTADO_PRONTO_SEM_CARTAO };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
          single: () => Promise.resolve({ data: null, error: null }),
          in: () => Promise.resolve({ data: [], error: null }),
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
        in: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => Promise.resolve(),
  },
}));

vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

vi.mock("@/components/ui/custom/CartItemsList", () => ({
  CartItemsList: () => <div data-testid="itens" />,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => <div data-testid="calculadora" />,
}));
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: () => null,
}));
vi.mock("@/components/ui/custom/OrderList", () => ({
  OrderList: () => null,
}));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => null,
}));
vi.mock("@/components/checkout/PagamentoOnline", () => ({
  PagamentoOnline: () => null,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TEXTO_DA_FAIXA =
  "Seu carrinho salvo na conta ainda não carregou. As peças que você guardou antes podem não aparecer aqui.";

describe("Carrinho e Checkout com item — aviso de carrinho salvo não lido", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onNavigate = vi.fn<(view: View, id?: string) => void>();

  beforeEach(() => {
    estado.user = usuario;
    estado.carrinhoSalvoNaoLido = false;
    mocks.relerCarrinhoSalvo.mockReset().mockResolvedValue(undefined);
    mocks.renovarCarrinhoPeloCatalogo.mockReset().mockResolvedValue(undefined);
    onNavigate.mockReset();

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
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage = null;
        postMessage() {}
        close() {}
      },
    );
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }));
    sessionStorage.clear();

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  async function esvaziar() {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  async function montarCartView(props: { cart?: CartItem[] } = {}) {
    const { CartView } = await import("@/views/customer/CartView");
    await act(async () => {
      raiz.render(<CartView onNavigate={onNavigate} {...props} />);
    });
    await esvaziar();
  }

  async function montarCheckoutView(props: { cart?: CartItem[] } = {}) {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={() => {}}
          {...props}
        />,
      );
    });
    await esvaziar();
  }

  const faixa = () =>
    hospedeiro.querySelector<HTMLElement>(
      '[data-testid="faixa-carrinho-salvo-nao-lido"]',
    );
  const botaoTentarDeNovo = () =>
    Array.from(faixa()?.querySelectorAll("button") ?? []).find(
      (b) => (b.textContent ?? "").trim() === "Tentar de novo",
    ) as HTMLButtonElement | undefined;
  const texto = () => hospedeiro.textContent ?? "";

  it("CartView com item e carrinhoSalvoNaoLido: exibe a faixa compacta, chama relerCarrinhoSalvo e não trava Finalizar", async () => {
    estado.carrinhoSalvoNaoLido = true;
    await montarCartView();

    expect(faixa()).not.toBeNull();
    expect(faixa()?.textContent).toContain(TEXTO_DA_FAIXA);

    const tentar = botaoTentarDeNovo();
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.click();
    });
    expect(mocks.relerCarrinhoSalvo).toHaveBeenCalledTimes(1);

    const botaoFinalizar = Array.from(
      document.body.querySelectorAll("button"),
    ).find((b) => (b.textContent ?? "").includes("Finalizar compra")) as
      | HTMLButtonElement
      | undefined;
    expect(botaoFinalizar).toBeDefined();
    expect(botaoFinalizar?.disabled).toBe(false);
  });

  it("CartView com item e carrinhoSalvoNaoLido falso: não exibe o aviso", async () => {
    estado.carrinhoSalvoNaoLido = false;
    await montarCartView();

    expect(faixa()).toBeNull();
    expect(texto()).not.toContain(TEXTO_DA_FAIXA);
  });

  it("CartView recebendo propCart: não exibe o aviso mesmo com carrinhoSalvoNaoLido verdadeiro", async () => {
    estado.carrinhoSalvoNaoLido = true;
    await montarCartView({ cart: itensNoCarrinho });

    expect(faixa()).toBeNull();
    expect(texto()).not.toContain(TEXTO_DA_FAIXA);
  });

  it("CheckoutView com item e carrinhoSalvoNaoLido: exibe a faixa no topo do formulário, chama relerCarrinhoSalvo e mantém o botão Finalizar na tela", async () => {
    estado.carrinhoSalvoNaoLido = true;
    await montarCheckoutView();

    expect(hospedeiro.querySelector("h1")?.textContent).toBe(
      "Finalizar compra",
    );
    expect(texto()).not.toContain("Seu carrinho está vazio");

    const aviso = faixa();
    expect(aviso).not.toBeNull();
    expect(aviso?.textContent).toContain(TEXTO_DA_FAIXA);

    const primeiroCampo = document.getElementById("checkout-name");
    expect(primeiroCampo).not.toBeNull();
    expect(
      (aviso?.compareDocumentPosition(primeiroCampo as Node) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const tentar = botaoTentarDeNovo();
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.click();
    });
    expect(mocks.relerCarrinhoSalvo).toHaveBeenCalledTimes(1);

    const botaoFinalizar = document.body.querySelector(
      'button[aria-label="Finalizar pedido"]',
    );
    expect(botaoFinalizar).not.toBeNull();
  });

  it("CheckoutView com item e carrinhoSalvoNaoLido falso: não exibe o aviso", async () => {
    estado.carrinhoSalvoNaoLido = false;
    await montarCheckoutView();

    expect(hospedeiro.querySelector("h1")?.textContent).toBe(
      "Finalizar compra",
    );
    expect(faixa()).toBeNull();
    expect(texto()).not.toContain(TEXTO_DA_FAIXA);
  });

  it("CheckoutView recebendo propCart: não exibe o aviso mesmo com carrinhoSalvoNaoLido verdadeiro", async () => {
    estado.carrinhoSalvoNaoLido = true;
    await montarCheckoutView({ cart: itensNoCarrinho });

    expect(faixa()).toBeNull();
    expect(texto()).not.toContain(TEXTO_DA_FAIXA);
  });
});
