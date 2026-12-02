// @vitest-environment jsdom
//
// lote-752 (29/11/2026) — o caminho REAL da sessão que cai com o Pix na tela.
//
// O App monta o checkout com `key` por conta (`chaveDaTelaDoCheckout`, a MESMA
// função que o App usa): quando a sessão cai, o `user` vira `null`, a tela
// remonta como visitante e o QR some. O carrinho já foi esvaziado na criação
// do pedido, então a cliente caía em "Seu carrinho está vazio — Voltar ao
// carrinho", sem nada sobre o pagamento que tinha acabado de fazer (ou não).
//
// Aqui: o pedido nasce, o Pix aparece, a limpeza do logout roda (a mesma
// chamada que o AuthContext faz no SIGNED_OUT — o elo com o AuthContext tem
// teste próprio em auth-sessao-caiu-com-pagamento-na-tela.test.tsx), o `user`
// vira `null` e a tela remonta pela key. A cliente vê o aviso, "Entrar de
// novo", e nenhum convite a comprar de novo — até entrar ou dispensar.
import { haChaveDoPedidoVigente } from "@/lib/chave-do-pedido";
import {
  anotarSessaoQueCaiu,
  chaveDaTelaDoCheckout,
  esquecerAvisoDeSessaoQueCaiu,
  haAvisoDeSessaoQueCaiu,
  registrarPagamentoDaContaNaTela,
} from "@/lib/pagamento-na-tela-quando-a-sessao-cai";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const AVISO =
  "Sua sessão venceu. Entre de novo para conferir este pagamento — não pague de novo.";

const criarPagamento = vi.fn();
const createOrder = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

let mockUser: { id: string } | null = { id: "user-1" };

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "local",
      originCep: "38500-000",
      enableCoupons: false,
      whatsappNumber: "34999998888",
    },
    isLoaded: true,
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

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser, profile: null, loading: false }),
}));

const produto = {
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
};
let mockCart: { product: typeof produto; quantity: number }[] = [];

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: mockCart,
      cartTotal: mockCart.length > 0 ? 100 : 0,
      shippingFee: 0,
      clearCart: () => {
        mockCart = [];
      },
      // O carrinho sai na criação do pedido, como no CartContext.
      removeFromCart: (id: string) => {
        mockCart = mockCart.filter((linha) => linha.product.id !== id);
      },
      addToCart: vi.fn(),
      selectedShippingOption: {
        id: "local-delivery",
        name: "Entrega Local",
        price: 0,
        deliveryDays: 1,
        provider: "local",
      },
      shippingCep: "38500-000",
    })),
  };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    createOrder,
    updateOrderStatus: vi.fn(),
    criarPagamento,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: { payment_status: "aguardando", expires_at: null },
              error: null,
            }),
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

vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { ESTADO_PRONTO_SEM_CARTAO } = await import(
    "./duble-use-config-do-cartao"
  );
  return { useConfigDoCartao: () => ESTADO_PRONTO_SEM_CARTAO };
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

function botao(texto: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

type TelaCheckout = typeof import("@/views/customer/CheckoutView").CheckoutView;

describe("Checkout — a sessão cai com o Pix na tela (o caminho real, pela key do App)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let CheckoutView: TelaCheckout;

  /** Como o App monta o checkout: a `key` muda com a conta. */
  function renderizar() {
    raiz.render(
      <CheckoutView
        key={chaveDaTelaDoCheckout(mockUser?.id)}
        onNavigate={onNavigate}
        onSetBackOverride={onSetBackOverride}
      />,
    );
  }

  beforeEach(async () => {
    ({ CheckoutView } = await import("@/views/customer/CheckoutView"));
    mockUser = { id: "user-1" };
    mockCart = [{ product: produto, quantity: 1 }];
    createOrder.mockReset().mockResolvedValue({ id: "ped-999" });
    criarPagamento.mockReset().mockResolvedValue({
      paymentId: "pix-1",
      statusPagamento: "aguardando",
      expiraEm: "2099-11-17T23:59:00Z",
      qrCode: "PIX-FICTICIO",
      qrCodeBase64: "abc123",
    });
    onNavigate.mockReset();
    esquecerAvisoDeSessaoQueCaiu();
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
    vi.useFakeTimers();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    esquecerAvisoDeSessaoQueCaiu();
    sessionStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function chegarAoPix() {
    await act(async () => {
      renderizar();
    });
    await act(async () => {
      botao("Pagar agora com PIX")!.click();
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(420);
    });
    await act(async () => {
      botao("Finalizar Pedido")!.click();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(
      hospedeiro.querySelector("img[alt='QR code do Pix']"),
    ).not.toBeNull();
  }

  /** O que o SIGNED_OUT faz: a limpeza anota, e o `user` vira `null`. */
  async function aSessaoCai() {
    await act(async () => {
      anotarSessaoQueCaiu();
      mockUser = null;
      renderizar();
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("Pix na tela → a sessão cai → a tela de visitante avisa, oferece entrar de novo e não convida a comprar", async () => {
    await chegarAoPix();
    // O pedido nasceu: a chave do envio foi concluída e APAGADA (vira recibo,
    // que o logout apaga). "Chave vigente" não serve de sinal deste caso.
    expect(haChaveDoPedidoVigente("user-1")).toBe(false);
    await aSessaoCai();

    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain(AVISO);
    expect(document.activeElement?.textContent).toBe(AVISO);
    // Nenhum convite a outra compra: nem o carrinho vazio com "Voltar ao
    // carrinho", nem o formulário com "Finalizar Pedido".
    expect(texto).not.toContain("Seu carrinho está vazio");
    expect(botao("Voltar ao carrinho")).toBeUndefined();
    expect(botao("Finalizar Pedido")).toBeUndefined();
    // E nenhuma cobrança nova saiu por causa da queda.
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(criarPagamento).toHaveBeenCalledTimes(1);

    await act(async () => {
      botao("Entrar de novo")!.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("auth");
  });

  it("dispensar o aviso é explícito: só então a tela de visitante volta ao normal", async () => {
    await chegarAoPix();
    await aSessaoCai();

    await act(async () => {
      botao("Continuar sem entrar")!.click();
    });
    expect(hospedeiro.textContent).not.toContain(AVISO);
    expect(hospedeiro.textContent).toContain("Seu carrinho está vazio");
    expect(haAvisoDeSessaoQueCaiu()).toBe(false);
  });

  it("o aviso fica até entrar ou dispensar: sair do checkout e voltar como visitante mostra de novo", async () => {
    await chegarAoPix();
    await aSessaoCai();

    await act(async () => {
      raiz.render(<div />);
    });
    await act(async () => {
      renderizar();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hospedeiro.textContent).toContain(AVISO);
  });

  it("controle: a sessão cai SEM tela de pagamento aberta → carrinho vazio de sempre, sem aviso", async () => {
    mockCart = [];
    await act(async () => {
      renderizar();
    });
    await aSessaoCai();
    expect(hospedeiro.textContent).not.toContain(AVISO);
    expect(hospedeiro.textContent).toContain("Seu carrinho está vazio");
  });

  it("controle: saiu do Pix ANTES de a sessão cair → nenhuma tela de pagamento aberta, nenhum aviso", async () => {
    await chegarAoPix();
    // A cliente foi para outra tela; o checkout desmontou.
    await act(async () => {
      raiz.render(<div />);
    });
    await act(async () => {
      anotarSessaoQueCaiu();
      mockUser = null;
    });
    mockCart = [];
    await act(async () => {
      renderizar();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hospedeiro.textContent).not.toContain(AVISO);
  });

  it("uma saída SEM tela de pagamento aberta apaga o aviso de uma queda anterior (não gruda)", () => {
    const baixa = registrarPagamentoDaContaNaTela();
    anotarSessaoQueCaiu();
    expect(haAvisoDeSessaoQueCaiu()).toBe(true);
    baixa();
    anotarSessaoQueCaiu(); // saiu da conta de novo, agora sem Pix aberto
    expect(haAvisoDeSessaoQueCaiu()).toBe(false);
  });

  it("a key do checkout é uma por conta: trocar de conta, ou sair, remonta a tela", () => {
    expect(chaveDaTelaDoCheckout("u1")).not.toBe(chaveDaTelaDoCheckout("u2"));
    expect(chaveDaTelaDoCheckout("u1")).not.toBe(chaveDaTelaDoCheckout(null));
    expect(chaveDaTelaDoCheckout("u1")).toBe(chaveDaTelaDoCheckout("u1"));
    expect(chaveDaTelaDoCheckout(null)).toBe(chaveDaTelaDoCheckout(undefined));
  });
});
