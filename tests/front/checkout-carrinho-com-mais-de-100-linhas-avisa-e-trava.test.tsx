// @vitest-environment jsdom
//
// Carrinho já salvo com mais de 100 linhas (aparelho antigo, ou duas listas
// juntadas ao entrar na conta) NÃO chega ao erro cru do servidor. O banco
// recusa pedido com mais de 100 linhas com "Quantidade inválida para um dos
// itens." (migration 20261696000000), que não diz o motivo. O checkout avisa
// antes, no molde do aviso das mais de 10 unidades do visitante
// (checkout-convidado-10-acende-e-11-apaga-o-finalizar.test.tsx).
//
// A cliente COM conta é a que prova o botão: sem o teto de 10 unidades do
// visitante no meio, o formulário fica válido, o frete está marcado, e a ÚNICA
// diferença entre as duas montagens é 100 x 101 linhas.
//   1. exatamente 100 linhas: o Finalizar está aceso e não há aviso;
//   2. 101 e 120 linhas: aviso com a conta e "Remova alguns itens para
//      continuar", Finalizar apagado, porta de volta ao carrinho, RPC nunca
//      chamada;
//   3. a visitante tem o mesmo comportamento (o teto vale para todos): com o
//      formulário dela preenchido e válido, 100 linhas acende e 101 apaga. O
//      teto de 10 unidades dela (100 linhas somam 100 unidades) é posto lá em
//      cima só neste arquivo, para o teto de linhas ser o ÚNICO motivo do botão.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { concluirBuscaDeCepSemEndereco } from "./duble-busca-de-cep";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

import {
  MAX_LINHAS_DO_CARRINHO,
  avisoDeLinhasDemais,
} from "@/lib/limite-de-quantidade";

const { estado, novoProduto } = vi.hoisted(() => {
  const novoProduto = (i: number) => ({
    id: `prod-${i}`,
    name: `Produto Teste ${i}`,
    description: "",
    price: 10,
    images: [],
    category: "geral",
    stock: 50,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
  });
  return {
    novoProduto,
    estado: {
      user: null as null | { id: string },
      enderecos: [] as unknown[],
      cart: [] as unknown[],
      cartTotal: 0,
      config: {
        shippingCoverage: "local",
        originCep: "38500-000",
        localCepRange: "01310-100",
        enableCoupons: false,
        whatsappNumber: "",
      } as Record<string, unknown>,
    },
  };
});

const createOrder = vi.fn();
const clearCart = vi.fn();
const removeFromCart = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: estado.config, isLoaded: true }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: estado.enderecos,
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: estado.user, profile: null, loading: false }),
}));

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: estado.cart,
      cartTotal: estado.cartTotal,
      shippingFee: 0,
      clearCart,
      removeFromCart,
      addToCart: vi.fn(),
      selectedShippingOption: {
        id: "local-delivery",
        name: "Entrega Local",
        price: 0,
        deliveryDays: 1,
        provider: "local",
      },
      shippingCep: "01310-100",
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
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
    useOrders: () => ({ createOrder, updateOrderStatus: vi.fn() }),
  };
});

// Isola o teto de linhas do teto de 10 unidades da visitante (ver o cabeçalho).
vi.mock("@/lib/recusaDoPedido", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/recusaDoPedido")>()),
  LIMITE_DE_UNIDADES_DO_VISITANTE: 100_000,
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão dos
// outros arquivos desta pasta.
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

function botaoPorTexto(texto: string) {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

const botaoFinalizar = () => botaoPorTexto("Finalizar Pedido");
const textoDaTela = () => (document.body.textContent ?? "").replace(/\s/g, " ");

describe("CheckoutView — carrinho com mais de 100 linhas avisa e trava o Finalizar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.user = null;
    estado.enderecos = [];
    createOrder.mockReset();
    onNavigate.mockClear();
    sessionStorage.clear();
    concluirBuscaDeCepSemEndereco();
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function carrinhoCom(linhas: number) {
    estado.cart = Array.from({ length: linhas }, (_, i) => ({
      product: novoProduto(i),
      quantity: 1,
    }));
    estado.cartTotal = 10 * linhas;
  }

  /** Cliente com conta, endereço salvo, dados e pagamento: formulário VÁLIDO. */
  async function montarComoClienteComConta(linhas: number) {
    carrinhoCom(linhas);
    estado.user = { id: "user-1" };
    estado.enderecos = [
      {
        id: "addr-1",
        user_id: "user-1",
        name: "Casa",
        recipient_name: "Cliente Teste",
        cep: "01310-100",
        street: "Rua Teste",
        number: "100",
        neighborhood: "Centro",
        city: "Cidade Teste",
        state: "SP",
        is_default: true,
      },
    ];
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
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      await esperarMicrotarefas();
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    await act(async () => {
      botaoPorTexto("Dinheiro na Entrega")?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
    });
  }

  it("a frase conta as linhas e diz o que fazer", () => {
    expect(MAX_LINHAS_DO_CARRINHO).toBe(100);
    expect(avisoDeLinhasDemais(120)).toBe(
      "Seu carrinho tem 120 itens diferentes e um pedido aceita até 100. Remova alguns itens para continuar.",
    );
  });

  it("exatamente 100 linhas: o Finalizar está aceso e não há aviso", async () => {
    await montarComoClienteComConta(100);

    expect(botaoFinalizar()).toBeDefined();
    expect(botaoFinalizar()!.disabled).toBe(false);
    expect(textoDaTela()).not.toContain("itens diferentes e um pedido aceita");
    expect(textoDaTela()).not.toContain("Remova alguns itens para continuar");
  });

  it("101 linhas, tudo o mais igual: o Finalizar apaga, o aviso conta as linhas e a RPC não é chamada", async () => {
    await montarComoClienteComConta(101);

    expect(botaoFinalizar()).toBeDefined();
    expect(botaoFinalizar()!.disabled).toBe(true);
    expect(textoDaTela()).toContain(avisoDeLinhasDemais(101));

    await act(async () => {
      botaoFinalizar()!.click();
      await esperarMicrotarefas();
    });
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("carrinho antigo com 120 linhas: aviso, botão apagado e porta de volta ao carrinho", async () => {
    await montarComoClienteComConta(120);

    expect(botaoFinalizar()!.disabled).toBe(true);
    expect(textoDaTela()).toContain(avisoDeLinhasDemais(120));
    expect(textoDaTela()).toContain("Remova alguns itens para continuar");

    const porta = botaoPorTexto("Voltar ao carrinho");
    expect(porta).toBeDefined();
    await act(async () => {
      porta!.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("cart");
    expect(createOrder).not.toHaveBeenCalled();
  });

  /** Visitante: formulário inteiro preenchido e válido (endereço digitado). */
  async function montarComoVisitante(linhas: number) {
    carrinhoCom(linhas);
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
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      digitar("guest-street", "Rua Teste");
      digitar("guest-number", "100");
      digitar("guest-neighborhood", "Centro");
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    await act(async () => {
      digitar("guest-cep", "01310-100");
      await esperarMicrotarefas();
    });
    await act(async () => {
      digitar("guest-city", "Cidade Teste");
      await esperarMicrotarefas();
    });
    await act(async () => {
      digitar("guest-state", "SP");
      await esperarMicrotarefas();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
    });
  }

  it("visitante com formulário válido e exatamente 100 linhas: o Finalizar está aceso e não há aviso", async () => {
    await montarComoVisitante(100);

    expect(botaoFinalizar()).toBeDefined();
    expect(botaoFinalizar()!.disabled).toBe(false);
    expect(textoDaTela()).not.toContain("itens diferentes e um pedido aceita");
  });

  it("visitante com formulário válido e 101 linhas, tudo o mais igual: o Finalizar apaga e o aviso aparece", async () => {
    await montarComoVisitante(101);

    expect(botaoFinalizar()!.disabled).toBe(true);
    expect(textoDaTela()).toContain(avisoDeLinhasDemais(101));
    expect(createOrder).not.toHaveBeenCalled();
  });
});
