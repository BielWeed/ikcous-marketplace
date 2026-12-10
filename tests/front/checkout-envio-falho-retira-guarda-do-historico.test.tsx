// @vitest-environment jsdom
//
// Quando o envio do pedido no checkout falha ou é recusado e a tela volta ao
// formulário, a entrada `{ modal: "checkout-enviando" }` empurrada para reter
// o Voltar durante o envio precisa ser retirada do histórico (uma única vez,
// sem derrubar a tela, sem corrida com o envio bem-sucedido e sem dobrar um
// Voltar que a própria cliente já deu durante o envio).
//
// Sem isso, `history.state` permanecia em `{ modal: "checkout-enviando" }`
// (sem `from`), fazendo a seta Voltar do cabeçalho (App.handleBack) cair na
// vitrine em vez do carrinho e o Voltar do Android exigir N+1 toques após N
// tentativas falhas.
import {
  AVISO_ENVIO_DO_CHECKOUT_EM_CURSO,
  marcarEnvioDoCheckout,
} from "@/lib/envio-do-checkout-em-curso";
import type { CartItem, Product } from "@/types";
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

const { toastInfo, toastError } = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  toastError: vi.fn(),
}));

const createOrder = vi.fn();
const updateOrderStatus = vi.fn().mockResolvedValue(undefined);
const onNavigate = vi.fn();
let backOverride: (() => void) | null = null;
const onSetBackOverride = vi.fn();

const mockUser = { id: "user-1", email: "cliente@exemplo.com" };
const mockEnderecos = [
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
];

vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn(), info: toastInfo },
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
    refresh: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: mockEnderecos,
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser, profile: null, loading: false }),
}));
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: [],
      cartTotal: 0,
      shippingFee: 0,
      clearCart: vi.fn(),
      addToCart: vi.fn(),
      selectedShippingOption: {
        id: "local-delivery",
        name: "Entrega Local",
        price: 5,
        deliveryDays: 1,
        provider: "flat_fee",
      },
      shippingCep: "38500-000",
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
      freteIndefinido: false,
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
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: mockUser, access_token: "sessao-teste" } },
        error: null,
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: null, error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
      update: () => ({
        eq: () => ({
          is: () => ({
            setHeader: async () => ({ error: null }),
          }),
          eq: () => ({
            setHeader: async () => ({ error: null }),
          }),
        }),
      }),
    }),
  },
}));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => false,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

// @ts-expect-error flag interna do React, mesmo padrão dos testes vizinhos.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type CheckoutViewProps = ComponentProps<typeof CheckoutView>;
let CheckoutViewComponente: ComponentType<CheckoutViewProps>;

function produto(): Product {
  return {
    id: "prod-1",
    name: "Coxinha de frango",
    description: "",
    price: 20,
    images: [],
    category: "geral",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
  };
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

// A travessia do histórico no jsdom é assíncrona (tarefa, não microtarefa).
function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 25));
}

async function esperarBarraMontar() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 420));
  });
}

function localizarBotaoFinalizar() {
  return [...document.body.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === "Finalizar pedido",
  ) as HTMLButtonElement | undefined;
}

beforeAll(async () => {
  const mod = await import("@/views/customer/CheckoutView");
  CheckoutViewComponente = mod.CheckoutView;
});

describe("CheckoutView — guarda checkout-enviando retirada do histórico após falha", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  function tratarPopstate() {
    backOverride?.();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    marcarEnvioDoCheckout(false);
    createOrder.mockReset();
    updateOrderStatus.mockReset().mockResolvedValue(undefined);
    onNavigate.mockReset();
    onSetBackOverride.mockReset();
    toastInfo.mockReset();
    toastError.mockReset();
    backOverride = null;
    onSetBackOverride.mockImplementation((updater: unknown) => {
      backOverride =
        typeof updater === "function"
          ? (updater as () => (() => void) | null)()
          : null;
    });
    globalThis.addEventListener("popstate", tratarPopstate);

    vi.stubGlobal("scrollTo", () => {});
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
    sessionStorage.clear();

    // Histórico real de quem chegou ao checkout vindo do carrinho.
    globalThis.history.replaceState({ view: "cart" }, "", "/cart");
    globalThis.history.pushState(
      { view: "checkout", from: "cart" },
      "",
      "/checkout",
    );

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    globalThis.removeEventListener("popstate", tratarPopstate);
    marcarEnvioDoCheckout(false);
    sessionStorage.clear();
    globalThis.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarCheckout(
    cart: CartItem[] = [{ product: produto(), quantity: 1 }],
  ) {
    await act(async () => {
      raiz.render(
        <CheckoutViewComponente
          cart={cart}
          subtotal={20}
          shipping={5}
          total={25}
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await esperarBarraMontar();
  }

  async function preencherDadosObrigatorios() {
    await act(async () => {
      const botaoEditar = document.getElementById("resumo-editar-dados");
      if (botaoEditar) botaoEditar.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
  }

  async function iniciarEnvioControlado() {
    let resolver!: (res: {
      id: string;
      totalAmount: number;
      discount: number;
    }) => void;
    let rejeitar!: (erro: unknown) => void;
    createOrder.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          resolver = resolve;
          rejeitar = reject;
        }),
    );

    const botaoFinalizar = localizarBotaoFinalizar()!;
    expect(botaoFinalizar).toBeDefined();
    expect(botaoFinalizar.disabled).toBe(false);

    await act(async () => {
      botaoFinalizar.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(globalThis.history.state).toEqual({ modal: "checkout-enviando" });
    expect(backOverride).not.toBeNull();
    return { resolver, rejeitar };
  }

  it("erro uma vez: retira { modal: 'checkout-enviando' } uma única vez, preserva state.from e volta ao carrinho em um toque", async () => {
    await montarCheckout();
    await preencherDadosObrigatorios();

    const { rejeitar } = await iniciarEnvioControlado();
    const historyBackSpy = vi.spyOn(globalThis.history, "back");

    await act(async () => {
      rejeitar({ code: "23514", message: "Estoque insuficiente" });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    // O back() do conserto sai no fim do act acima; a travessia vem na tarefa seguinte.
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(historyBackSpy).toHaveBeenCalledTimes(1);
    expect(globalThis.location.pathname).toBe("/checkout");
    expect(globalThis.history.state).toEqual({
      view: "checkout",
      from: "cart",
    });
    expect(backOverride).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(localizarBotaoFinalizar()?.disabled).toBe(false);

    // Tanto a seta Voltar (que checa state?.from) quanto o Voltar do Android
    // agora retornam ao carrinho em um único toque.
    await act(async () => {
      globalThis.history.back();
      await esperarMicrotarefas();
    });
    expect(globalThis.location.pathname).toBe("/cart");
    expect(globalThis.history.state).toEqual({ view: "cart" });
  });

  it("erro três vezes: cada falha retira sua entrada e não acumula toques extras no Voltar", async () => {
    await montarCheckout();
    await preencherDadosObrigatorios();

    const historyBackSpy = vi.spyOn(globalThis.history, "back");

    for (let tentativa = 1; tentativa <= 3; tentativa += 1) {
      const { rejeitar } = await iniciarEnvioControlado();

      await act(async () => {
        rejeitar({ code: "23514", message: "Estoque insuficiente" });
        await esperarMicrotarefas();
        await esperarMicrotarefas();
      });
      // O back() do conserto sai no fim do act acima; a travessia vem na tarefa seguinte.
      await act(async () => {
        await esperarMicrotarefas();
      });

      expect(historyBackSpy).toHaveBeenCalledTimes(tentativa);
      expect(globalThis.location.pathname).toBe("/checkout");
      expect(globalThis.history.state).toEqual({
        view: "checkout",
        from: "cart",
      });
      expect(backOverride).toBeNull();
      expect(onNavigate).not.toHaveBeenCalled();
    }

    expect(createOrder).toHaveBeenCalledTimes(3);

    // Um único toque no Voltar do Android já volta ao carrinho (não 4).
    await act(async () => {
      globalThis.history.back();
      await esperarMicrotarefas();
    });
    expect(globalThis.location.pathname).toBe("/cart");
    expect(globalThis.history.state).toEqual({ view: "cart" });
  });

  it("sucesso: não chama history.back(), não derruba a tela de sucesso e mantém o Voltar levando para home", async () => {
    await montarCheckout();
    await preencherDadosObrigatorios();

    const { resolver } = await iniciarEnvioControlado();
    const historyBackSpy = vi.spyOn(globalThis.history, "back");

    await act(async () => {
      resolver({ id: "ped-sucesso-1", totalAmount: 25, discount: 0 });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(historyBackSpy).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Pedido recebido");
    expect(backOverride).not.toBeNull();

    backOverride!();
    expect(onNavigate).toHaveBeenCalledWith("home");
  });

  it("Voltar durante o envio (retido pelo override): após a falha o histórico volta exatamente ao estado anterior", async () => {
    await montarCheckout();
    await preencherDadosObrigatorios();

    const { rejeitar } = await iniciarEnvioControlado();

    // Cliente aperta Voltar durante o envio: o override avisa e devolve a guarda.
    await act(async () => {
      globalThis.history.back();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(toastInfo).toHaveBeenCalledWith(AVISO_ENVIO_DO_CHECKOUT_EM_CURSO);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/checkout");
    expect(globalThis.history.state).toEqual({ modal: "checkout-enviando" });

    // Quando o envio falha, a guarda devolvida é retirada uma única vez.
    const historyBackSpy = vi.spyOn(globalThis.history, "back");
    await act(async () => {
      rejeitar({ code: "23514", message: "Estoque insuficiente" });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    // O back() do conserto sai no fim do act acima; a travessia vem na tarefa seguinte.
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(historyBackSpy).toHaveBeenCalledTimes(1);
    expect(globalThis.location.pathname).toBe("/checkout");
    expect(globalThis.history.state).toEqual({
      view: "checkout",
      from: "cart",
    });
    expect(backOverride).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();

    // Um único toque no Voltar após a falha leva ao carrinho.
    await act(async () => {
      globalThis.history.back();
      await esperarMicrotarefas();
    });
    expect(globalThis.location.pathname).toBe("/cart");
    expect(globalThis.history.state).toEqual({ view: "cart" });
  });

  it("Voltar durante o envio que já consumiu a guarda não dispara segundo history.back() na falha", async () => {
    await montarCheckout();
    await preencherDadosObrigatorios();

    const { rejeitar } = await iniciarEnvioControlado();

    // Simula a entrada de guarda já consumida pelo Voltar da cliente durante o
    // envio (histórico já recuou para a entrada do checkout sem re-empilhar).
    globalThis.removeEventListener("popstate", tratarPopstate);
    await act(async () => {
      globalThis.history.back();
      await esperarMicrotarefas();
    });

    expect(globalThis.location.pathname).toBe("/checkout");
    expect(globalThis.history.state).toEqual({
      view: "checkout",
      from: "cart",
    });

    const historyBackSpy = vi.spyOn(globalThis.history, "back");
    await act(async () => {
      rejeitar({ code: "23514", message: "Estoque insuficiente" });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    // O back() do conserto sai no fim do act acima; a travessia vem na tarefa seguinte.
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(historyBackSpy).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/checkout");
    expect(globalThis.history.state).toEqual({
      view: "checkout",
      from: "cart",
    });
    expect(backOverride).toBeNull();
  });
});
