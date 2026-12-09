// @vitest-environment jsdom
//
// Território 4 — Lote A (Achado 1): cancelamento de pedido na tela de pagamento
// precisa de guarda pós-`await` (desmonte e troca/queda de conta), trava de
// navegação (`haEnvioDoCheckoutEmCurso` + guarda no histórico + `backOverride`)
// e soltura síncrona da bandeira ANTES de `onNavigate("cart")` no sucesso.
import {
  AVISO_CANCELAMENTO_DO_CHECKOUT_EM_CURSO,
  haEnvioDoCheckoutEmCurso,
  marcarEnvioDoCheckout,
} from "@/lib/envio-do-checkout-em-curso";
import type { CheckoutView } from "@/views/customer/CheckoutView";
import { type ComponentProps, type ComponentType, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const { toastInfo } = vi.hoisted(() => ({
  toastInfo: vi.fn(),
}));

let mockUser: { id: string } | null = { id: "user-1" };
const createOrder = vi.fn().mockResolvedValue({ id: "ped-999" });
const updateOrderStatus = vi.fn().mockResolvedValue(undefined);
const clearCart = vi.fn();
const addToCart = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();
const confettiMock = vi.fn();
const relerStatus = vi.fn();
const filtrarPedido = vi.fn(() => ({ single: relerStatus }));
const selecionarStatus = vi.fn(() => ({ eq: filtrarPedido }));
const consultarTabela = vi.fn(() => ({ select: selecionarStatus }));
const pagamentoOnlineOnErro: Array<
  (msg: string, categoria: "recuperavel" | "terminal") => void
> = [];

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: toastInfo },
}));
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
  useAuth: () => ({
    user: mockUser,
    profile: null,
    loading: false,
  }),
}));

const itemDoPedido = {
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
  quantity: 2,
  variantId: "var-azul",
  variantNames: "Cor: Azul",
};
let mockCart = [itemDoPedido];
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: mockCart,
      cartTotal: mockCart.length ? 100 : 0,
      shippingFee: mockCart.length ? 20 : 0,
      clearCart: () => {
        clearCart();
        mockCart = [];
      },
      addToCart,
      selectedShippingOption: mockCart.length
        ? {
            id: "opt-mock",
            name: "Entrega Padrão",
            price: 20,
            deliveryDays: 3,
            provider: "flat_fee",
          }
        : null,
      shippingCep: "38500-000",
    })),
  };
});
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return { ...real, useOrders: () => ({ createOrder, updateOrderStatus }) };
});
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { from: consultarTabela },
}));
vi.mock("canvas-confetti", () => ({ default: confettiMock }));
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));
vi.mock("@/components/checkout/PagamentoOnline", () => ({
  PagamentoOnline: (props: {
    onErro: (msg: string, categoria: "recuperavel" | "terminal") => void;
  }) => {
    pagamentoOnlineOnErro.push(props.onErro);
    return null;
  },
}));

// @ts-expect-error flag interna do React, como nos testes vizinhos.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type CheckoutViewProps = ComponentProps<typeof CheckoutView>;

let CheckoutViewComponente: ComponentType<CheckoutViewProps>;
let CheckoutViewDaContaComponente: ComponentType<CheckoutViewProps>;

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

function localizarBotaoPorTexto(raiz: ParentNode, texto: string) {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function overrideAtual(): (() => void) | null {
  const ultima = onSetBackOverride.mock.calls.at(-1)?.[0] as
    | (() => () => void)
    | null
    | undefined;
  return typeof ultima === "function" ? ultima() : null;
}

beforeAll(async () => {
  const mod = await import("@/views/customer/CheckoutView");
  CheckoutViewComponente = mod.CheckoutView;
  CheckoutViewDaContaComponente = mod.CheckoutViewDaConta;
});

describe("CheckoutView — cancelamento em pagamento: desmonte, troca de conta e trava", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    marcarEnvioDoCheckout(false);
    globalThis.history.replaceState(null, "", "/checkout");
    mockUser = { id: "user-1" };
    createOrder.mockReset().mockResolvedValue({ id: "ped-999" });
    updateOrderStatus.mockReset().mockResolvedValue(undefined);
    onNavigate.mockReset();
    onSetBackOverride.mockReset();
    toastInfo.mockReset();
    addToCart.mockReset();
    clearCart.mockReset();
    consultarTabela.mockClear();
    relerStatus.mockReset().mockResolvedValue({
      data: { status: "cancelled" },
      error: null,
    });
    mockCart = [itemDoPedido];
    pagamentoOnlineOnErro.length = 0;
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
    vi.useRealTimers();
  });

  async function chegarAoCancelamento(
    Tela: ComponentType<CheckoutViewProps> = CheckoutViewComponente,
  ) {
    await act(async () => {
      raiz.render(
        <Tela onNavigate={onNavigate} onSetBackOverride={onSetBackOverride} />,
      );
    });
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Pagar agora com PIX")!.click();
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      digitar("checkout-cpf", "11144477735");
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    await act(async () => {
      localizarBotaoPorTexto(document.body, "Finalizar Pedido")!.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(clearCart).toHaveBeenCalledTimes(1);
    expect(mockCart).toHaveLength(0);
    await act(async () => {
      pagamentoOnlineOnErro[0](
        "Não foi possível gerar a cobrança.",
        "terminal",
      );
    });
    consultarTabela.mockClear();
    return localizarBotaoPorTexto(
      hospedeiro,
      "Cancelar pedido e voltar ao carrinho",
    )!;
  }

  it("unmount durante updateOrderStatus pendente: não relê pedido, não devolve itens, não navega e solta a bandeira", async () => {
    const botao = await chegarAoCancelamento();
    let resolverRpc!: () => void;
    updateOrderStatus.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverRpc = resolve;
        }),
    );

    await act(async () => {
      botao.click();
    });
    expect(haEnvioDoCheckoutEmCurso()).toBe(true);

    await act(async () => {
      raiz.unmount();
    });
    expect(haEnvioDoCheckoutEmCurso()).toBe(false);

    await act(async () => {
      resolverRpc();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(consultarTabela).not.toHaveBeenCalled();
    expect(addToCart).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(haEnvioDoCheckoutEmCurso()).toBe(false);
  });

  it("unmount durante releitura de status pendente: ao resolver cancelled não chama addToCart nem onNavigate", async () => {
    const botao = await chegarAoCancelamento();
    // A leitura imediata do Pix (erro terminal) já saiu: só a do cancelar conta.
    relerStatus.mockClear();
    let resolverReleitura!: (res: {
      data: { status: string };
      error: null;
    }) => void;
    relerStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverReleitura = resolve;
        }),
    );

    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
    });
    expect(relerStatus).toHaveBeenCalledTimes(1);
    expect(haEnvioDoCheckoutEmCurso()).toBe(true);

    await act(async () => {
      raiz.unmount();
    });
    expect(haEnvioDoCheckoutEmCurso()).toBe(false);

    await act(async () => {
      resolverReleitura({ data: { status: "cancelled" }, error: null });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(addToCart).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(haEnvioDoCheckoutEmCurso()).toBe(false);
  });

  it("troca de conta na mesma instância (user-1 -> user-2) durante updateOrderStatus: não relê, não devolve itens nem navega", async () => {
    const botao = await chegarAoCancelamento(CheckoutViewDaContaComponente);
    let resolverRpc!: () => void;
    updateOrderStatus.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverRpc = resolve;
        }),
    );

    await act(async () => {
      botao.click();
    });
    expect(haEnvioDoCheckoutEmCurso()).toBe(true);

    mockUser = { id: "user-2" };
    await act(async () => {
      raiz.render(
        <CheckoutViewDaContaComponente
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });

    await act(async () => {
      resolverRpc();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(consultarTabela).not.toHaveBeenCalled();
    expect(addToCart).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(haEnvioDoCheckoutEmCurso()).toBe(false);
  });

  it("queda de sessão na mesma instância (user-1 -> null) durante releitura: ao resolver cancelled não devolve itens nem navega", async () => {
    const botao = await chegarAoCancelamento(CheckoutViewDaContaComponente);
    // A leitura imediata do Pix (erro terminal) já saiu: só a do cancelar conta.
    relerStatus.mockClear();
    let resolverReleitura!: (res: {
      data: { status: string };
      error: null;
    }) => void;
    relerStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverReleitura = resolve;
        }),
    );

    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
    });
    expect(relerStatus).toHaveBeenCalledTimes(1);

    mockUser = null;
    await act(async () => {
      raiz.render(
        <CheckoutViewDaContaComponente
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });

    await act(async () => {
      resolverReleitura({ data: { status: "cancelled" }, error: null });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(addToCart).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(haEnvioDoCheckoutEmCurso()).toBe(false);
  });

  it("enquanto cancela: liga bandeira, empurra guarda no histórico e Voltar avisa e reempilha guarda sem sair para home", async () => {
    const botao = await chegarAoCancelamento();
    let resolverRpc!: () => void;
    updateOrderStatus.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverRpc = resolve;
        }),
    );
    const empurrar = vi.spyOn(globalThis.history, "pushState");

    expect(AVISO_CANCELAMENTO_DO_CHECKOUT_EM_CURSO).toBe(
      "Aguarde, estamos cancelando seu pedido.",
    );

    await act(async () => {
      botao.click();
    });

    expect(haEnvioDoCheckoutEmCurso()).toBe(true);
    expect(empurrar).toHaveBeenCalledWith(
      { modal: "checkout-enviando" },
      "",
      "/checkout",
    );

    const voltar = overrideAtual();
    expect(voltar).not.toBeNull();
    const antes = empurrar.mock.calls.length;
    voltar!();

    expect(onNavigate).not.toHaveBeenCalledWith("home");
    expect(onNavigate).not.toHaveBeenCalled();
    expect(toastInfo).toHaveBeenCalledWith(
      AVISO_CANCELAMENTO_DO_CHECKOUT_EM_CURSO,
    );
    expect(empurrar.mock.calls.length).toBe(antes + 1);
    expect(empurrar.mock.calls.at(-1)?.[0]).toEqual({
      modal: "checkout-enviando",
    });

    await act(async () => {
      resolverRpc();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
  });

  it("no sucesso do cancelamento: bandeira liga no voo e já é false no instante exato em que onNavigate('cart') é chamado", async () => {
    const botao = await chegarAoCancelamento();
    let resolverRpc!: () => void;
    updateOrderStatus.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverRpc = resolve;
        }),
    );
    let bandeiraDuranteNavigate: boolean | undefined;
    onNavigate.mockImplementation((destino: string) => {
      if (destino === "cart") {
        bandeiraDuranteNavigate = haEnvioDoCheckoutEmCurso();
      }
    });

    await act(async () => {
      botao.click();
    });
    expect(haEnvioDoCheckoutEmCurso()).toBe(true);

    await act(async () => {
      resolverRpc();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(addToCart).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("cart");
    expect(bandeiraDuranteNavigate).toBe(false);
    expect(haEnvioDoCheckoutEmCurso()).toBe(false);
  });

  it("controle: em falha do cancelamento, a bandeira volta para false e o Voltar volta a levar para home", async () => {
    const botao = await chegarAoCancelamento();
    let resolverRpc!: () => void;
    updateOrderStatus.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverRpc = resolve;
        }),
    );
    relerStatus.mockResolvedValueOnce({
      data: { status: "pending" },
      error: null,
    });

    await act(async () => {
      botao.click();
    });
    expect(haEnvioDoCheckoutEmCurso()).toBe(true);

    await act(async () => {
      resolverRpc();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(haEnvioDoCheckoutEmCurso()).toBe(false);
    expect(onNavigate).not.toHaveBeenCalled();
    toastInfo.mockReset();

    const voltar = overrideAtual();
    expect(voltar).not.toBeNull();
    voltar!();
    expect(toastInfo).not.toHaveBeenCalledWith(
      AVISO_CANCELAMENTO_DO_CHECKOUT_EM_CURSO,
    );
    expect(onNavigate).toHaveBeenCalledWith("home");
  });
});
