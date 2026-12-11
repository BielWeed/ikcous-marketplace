// @vitest-environment jsdom
//
// Recusa definitiva de regra do banco (`error.code === "P0001"`, inclusive
// `FRETE_COTACAO_DESATUALIZADA`) no catch de `enviarPedido` (CheckoutView):
//   - esquece a chave de idempotência SÓ quando ela nasceu NESTA tentativa
//     (`!reenvio && !chaveReutilizada`) e a recusa é provadamente definitiva,
//     destravando a atualização do carrinho;
//   - NUNCA esquece se uma tentativa anterior com a mesma chave terminou
//     incerta (rede/timeout -> `chaveReutilizada` ou `reenvio`), evitando
//     pedido duplicado caso a anterior ainda esteja gravando no banco;
//   - NUNCA esquece em erro de rede/timeout, `conferir_antes`,
//     `reenviar_mesma_compra` ou `TOTAL_DO_PEDIDO_INDISPONIVEL`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  criarGerenciadorDeChave,
  haChaveDoPedidoVigente,
} from "@/lib/chave-do-pedido";
import { classificarRecusaDoPedido } from "@/lib/recusaDoPedido";
import { concluirBuscaDeCepSemEndereco } from "./duble-busca-de-cep";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const { estado, produto } = vi.hoisted(() => {
  const produto = {
    id: "prod-1",
    name: "Caneca Teste",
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
  };
  return {
    produto,
    estado: {
      user: { id: "user-1" } as null | { id: string },
      enderecos: [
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
      ] as unknown[],
      opcaoDeFrete: {
        id: "local-delivery",
        name: "Entrega Local",
        price: 10,
        deliveryDays: 1,
        provider: "local",
      } as null | {
        id: string;
        name: string;
        price: number;
        deliveryDays: number;
        provider: string;
      },
    },
  };
});

const createOrder = vi.fn();
const clearCart = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();
const toastError = vi.fn();
const setSelectedShippingOption = vi.fn((opt: typeof estado.opcaoDeFrete) => {
  estado.opcaoDeFrete = opt;
});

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
      localCepRange: "01310-100",
      enableCoupons: false,
      whatsappNumber: "",
    },
    isLoaded: true,
    refresh: vi.fn().mockResolvedValue(undefined),
  }),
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
      cart: [{ product: produto, quantity: 1 }],
      cartTotal: 100,
      shippingFee: estado.opcaoDeFrete?.price ?? 0,
      clearCart,
      addToCart: vi.fn(),
      renovarCarrinhoPeloCatalogo: vi.fn().mockResolvedValue(undefined),
      selectedShippingOption: estado.opcaoDeFrete,
      shippingCep: "01310-100",
      setSelectedShippingOption,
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

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn(), info: vi.fn() },
}));
vi.mock("@/components/checkout/PagamentoOnline", () => ({
  PagamentoOnline: () => null,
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

function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("podeEsquecerChaveNaRecusa — guarda pura contra pedido duplicado", () => {
  it("libera só P0001 definitivo (inclusive frete desatualizado) na primeira tentativa com a chave", async () => {
    const { podeEsquecerChaveNaRecusa } = await import(
      "@/views/customer/CheckoutView"
    );

    const freteDesatualizado = {
      code: "P0001",
      message: "FRETE_COTACAO_DESATUALIZADA: revisão mudou",
    };
    expect(
      podeEsquecerChaveNaRecusa(
        freteDesatualizado,
        classificarRecusaDoPedido(freteDesatualizado),
        { reenvio: false, chaveReutilizada: false },
      ),
    ).toBe(true);

    for (const mensagem of [
      "Os valores do pedido mudaram. Atualize o carrinho e tente novamente.",
      "Estoque insuficiente para o produto Caneca (Disponível: 1, Solicitado: 2)",
      "Esta forma de pagamento não está disponível nesta loja. Escolha outra.",
      "O cupom PROMO10 já atingiu o limite de usos.",
      "A loja está em manutenção. Tente de novo mais tarde.",
    ]) {
      const erro = { code: "P0001", message: mensagem };
      expect(
        podeEsquecerChaveNaRecusa(erro, classificarRecusaDoPedido(erro), {
          reenvio: false,
          chaveReutilizada: false,
        }),
      ).toBe(true);
    }
  });

  it("nunca esquece quando a chave veio de tentativa anterior, reenvio ou erro proibido", async () => {
    const { decidirSaidaDoCheckout, podeEsquecerChaveNaRecusa } = await import(
      "@/views/customer/CheckoutView"
    );

    const freteDesatualizado = {
      code: "P0001",
      message: "FRETE_COTACAO_DESATUALIZADA: revisão mudou",
    };
    const precoMudou = {
      code: "P0001",
      message:
        "Os valores do pedido mudaram. Atualize o carrinho e tente novamente.",
    };

    // Tentativa anterior incerta com a mesma chave (chaveReutilizada ou reenvio).
    expect(
      podeEsquecerChaveNaRecusa(
        freteDesatualizado,
        classificarRecusaDoPedido(freteDesatualizado),
        { reenvio: false, chaveReutilizada: true },
      ),
    ).toBe(false);
    expect(
      podeEsquecerChaveNaRecusa(
        precoMudou,
        classificarRecusaDoPedido(precoMudou),
        { reenvio: true, chaveReutilizada: false },
      ),
    ).toBe(false);

    // Rede, timeout, P0001 desconhecido (conferir_antes), P0001 sem mensagem,
    // TOTAL_DO_PEDIDO_INDISPONIVEL e reenviar_mesma_compra.
    const casosProibidos: Array<{ erro: unknown; semConta?: boolean }> = [
      { erro: { code: "", message: "TypeError: Failed to fetch" } },
      {
        erro: {
          code: "PEDIDO_SEM_RESPOSTA",
          message: "O pedido ficou sem resposta do servidor.",
        },
      },
      { erro: {} },
      { erro: { code: "P0001", message: "Regra nova desconhecida no front." } },
      { erro: { code: "P0001", message: "   " } },
      { erro: { code: "P0001" } },
      {
        erro: {
          code: "",
          message: "FRETE_COTACAO_DESATUALIZADA sem P0001",
        },
      },
      {
        erro: {
          code: "TOTAL_DO_PEDIDO_INDISPONIVEL",
          pedidoId: "ped-1",
          message: "Não foi possível ler o total.",
        },
      },
      { erro: {}, semConta: true },
    ];

    for (const { erro, semConta } of casosProibidos) {
      const saida = decidirSaidaDoCheckout(erro, { semConta });
      expect(
        podeEsquecerChaveNaRecusa(erro, saida, {
          reenvio: false,
          chaveReutilizada: false,
        }),
      ).toBe(false);
    }

    // Resultado incerto ou reenviar_mesma_compra explícito na saída.
    expect(
      podeEsquecerChaveNaRecusa(
        precoMudou,
        { acao: "reenviar_mesma_compra", resultado: "incerto", mensagem: "x" },
        { reenvio: false, chaveReutilizada: false },
      ),
    ).toBe(false);
  });

  it("gerente.esquecer(chave) não apaga chave mais nova gravada por outra aba", () => {
    const mapa = new Map<string, string>();
    const armazem = {
      getItem: (k: string) => mapa.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mapa.set(k, v);
      },
      removeItem: (k: string) => {
        mapa.delete(k);
      },
    };
    const aba1 = criarGerenciadorDeChave(armazem, undefined, {
      dono: "user-1",
    });
    const aba2 = criarGerenciadorDeChave(armazem, undefined, {
      dono: "user-1",
    });

    const chaveAntiga = aba1.chavePara("compra-1");
    const chaveNova = aba2.chavePara("compra-2");
    expect(chaveNova).not.toBe(chaveAntiga);

    aba1.esquecer(chaveAntiga);
    expect(aba2.chavePara("compra-2")).toBe(chaveNova);
  });
});

describe("CheckoutView — chave de idempotência na recusa definitiva × tentativa anterior incerta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    sessionStorage.clear();
    createOrder.mockReset();
    clearCart.mockReset();
    onNavigate.mockReset();
    toastError.mockReset();
    setSelectedShippingOption.mockClear();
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
    estado.opcaoDeFrete = {
      id: "local-delivery",
      name: "Entrega Local",
      price: 10,
      deliveryDays: 1,
      provider: "local",
    };
    concluirBuscaDeCepSemEndereco();
    armazem = new Map<string, string>();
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
    armazem.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarEPreencherComoConta() {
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
      await esperarMicrotarefas();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    await act(async () => {
      botaoPorTexto("Dinheiro na Entrega")?.click();
      await esperarMicrotarefas();
    });
  }

  async function montarEPreencherComoConvidada() {
    estado.user = null;
    estado.enderecos = [];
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
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
  }

  async function clicarFinalizar() {
    const botao = botaoPorTexto("Finalizar Pedido")!;
    expect(botao).toBeDefined();
    expect(botao.disabled).toBe(false);
    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
  }

  it("P0001 FRETE_COTACAO_DESATUALIZADA na primeira tentativa esquece a chave e destrava o carrinho", async () => {
    createOrder.mockRejectedValueOnce({
      code: "P0001",
      message: "FRETE_COTACAO_DESATUALIZADA: revisão mudou",
    });
    await montarEPreencherComoConta();
    await clicarFinalizar();

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(haChaveDoPedidoVigente("user-1")).toBe(false);
  });

  it("P0001 de regra conhecida (valores mudaram) na primeira tentativa esquece a chave e o próximo envio gira chave nova", async () => {
    createOrder.mockRejectedValueOnce({
      code: "P0001",
      message:
        "Os valores do pedido mudaram. Atualize o carrinho e tente novamente.",
    });
    createOrder.mockRejectedValueOnce({
      code: "P0001",
      message: "Estoque insuficiente para o produto Caneca Teste",
    });

    await montarEPreencherComoConta();
    await clicarFinalizar();
    expect(haChaveDoPedidoVigente("user-1")).toBe(false);

    const primeiraChave = (
      createOrder.mock.calls[0]?.[0] as { idempotencyKey?: string }
    )?.idempotencyKey;

    await clicarFinalizar();
    expect(createOrder).toHaveBeenCalledTimes(2);
    const segundaChave = (
      createOrder.mock.calls[1]?.[0] as { idempotencyKey?: string }
    )?.idempotencyKey;
    expect(segundaChave).toBeTruthy();
    expect(segundaChave).not.toBe(primeiraChave);
    expect(haChaveDoPedidoVigente("user-1")).toBe(false);
  });

  it("tentativa anterior com erro de rede + P0001 seguinte com a MESMA chave NÃO esquece a chave", async () => {
    createOrder.mockRejectedValueOnce({
      code: "",
      message: "TypeError: Failed to fetch",
    });
    createOrder.mockRejectedValueOnce({
      code: "P0001",
      message: "FRETE_COTACAO_DESATUALIZADA: revisão mudou",
    });

    await montarEPreencherComoConta();
    await clicarFinalizar();
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(haChaveDoPedidoVigente("user-1")).toBe(true);
    const chaveOriginal = (
      createOrder.mock.calls[0]?.[0] as { idempotencyKey?: string }
    )?.idempotencyKey;

    await clicarFinalizar();
    expect(createOrder).toHaveBeenCalledTimes(2);
    expect(
      (createOrder.mock.calls[1]?.[0] as { idempotencyKey?: string })
        ?.idempotencyKey,
    ).toBe(chaveOriginal);
    // A tentativa 1 ainda pode estar gravando no banco: a chave permanece vigente.
    expect(haChaveDoPedidoVigente("user-1")).toBe(true);
  });

  it("P0001 desconhecido (conferir_antes) e convidada em reenviar_mesma_compra preservam a chave", async () => {
    createOrder.mockRejectedValueOnce({
      code: "P0001",
      message: "Mensagem desconhecida do banco",
    });
    await montarEPreencherComoConta();
    await clicarFinalizar();
    expect(haChaveDoPedidoVigente("user-1")).toBe(true);

    // Convidada: erro incerto -> reenviar_mesma_compra -> reenvio recebe P0001:
    // nunca esquece a chave da compra congelada.
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    createOrder.mockReset();
    createOrder.mockRejectedValueOnce({});
    createOrder.mockRejectedValueOnce({
      code: "P0001",
      message:
        "Os valores do pedido mudaram. Atualize o carrinho e tente novamente.",
    });

    await montarEPreencherComoConvidada();
    await clicarFinalizar();
    expect(haChaveDoPedidoVigente(null)).toBe(true);
    const botaoReenviar = document.querySelector(
      'button[data-acao="reenviar_mesma_compra"]',
    ) as HTMLButtonElement | null;
    expect(botaoReenviar).not.toBeNull();

    await act(async () => {
      botaoReenviar!.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    expect(createOrder).toHaveBeenCalledTimes(2);
    expect(haChaveDoPedidoVigente(null)).toBe(true);
  });
});
