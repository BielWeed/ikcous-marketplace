// @vitest-environment jsdom
//
// LOTE 210 (caça 8) — textos e caminhos da tela de pagamento do checkout.
// NENHUM cálculo de total/frete/desconto, chave de idempotência, chamada à
// edge, status de pagamento ou estoque muda aqui: o que se prova é o que o
// COMPRADOR lê e por onde ele sai.
//
//   - PIX venceu com a tela aberta: "Voltar ao carrinho" devolve os itens
//     (mesmo mecanismo do "pagamento não concluído") e o topo deixa de dizer
//     "Seu pedido está reservado" / "Finalize o pagamento".
//   - "Seu pedido está reservado" não promete "30 minutos" fixos.
//   - "Pago na entrega": a tela de sucesso mostra o total e a forma, com
//     português simples e texto próprio para retirada.
//   - Valor recebido com ponto de milhar (R$ 1.234,50).
//
// Montagem copiada de checkout-view-pix-confirmacao.test.tsx (mesmos dublês),
// com o PagamentoOnline REAL e um `criarPagamento` que devolve um PIX.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

import type {
  DadosAdicionaisDoBrick,
  DadosDoCartaoDoBrick,
} from "@/components/checkout/PagamentoComCartao";
import type { CartItem, ShippingOption } from "@/types";

const createOrder = vi.fn();
const updateOrderStatus = vi.fn().mockResolvedValue(undefined);
const criarPagamento = vi.fn();
const clearCart = vi.fn();
const addToCart = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

type TelaCheckout = typeof import("@/views/customer/CheckoutView").CheckoutView;
type EventoRealtime = (payload: {
  eventType: string;
  new?: Record<string, unknown>;
}) => void;

let onRealtimeEventCapturado: EventoRealtime | null = null;

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

let coberturaDoFrete: "local" | "national" = "local";
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: coberturaDoFrete,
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

const { usuario } = vi.hoisted(() => ({ usuario: { id: "user-1" } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuario, profile: null, loading: false }),
}));

const ENTREGA_LOCAL = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 0,
  deliveryDays: 1,
  provider: "local",
};
const RETIRADA = {
  id: "store-pickup",
  name: "Retirar na loja",
  price: 0,
  deliveryDays: 0,
  provider: "pickup",
  pickupAddress: "Rua Fictícia, 42 — Centro",
};

const novoItem = (): CartItem => ({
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
});

let mockCart = [novoItem()];
let mockCartTotal = 100;
let mockShippingFee = 0;
let mockOpcaoDeFrete: ShippingOption | null = ENTREGA_LOCAL;

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: mockCart,
      cartTotal: mockCartTotal,
      shippingFee: mockShippingFee,
      // Como o carrinho real: limpar a compra também derruba a opção de frete.
      // O resumo do pedido entregue TEM de ter sido guardado antes disto.
      clearCart: () => {
        clearCart();
        mockCart = [];
        mockCartTotal = 0;
        mockShippingFee = 0;
        mockOpcaoDeFrete = null;
      },
      addToCart: (
        product: unknown,
        quantity: number,
        variantId?: string,
        variantNames?: string,
      ) => addToCart(product, quantity, variantId, variantNames),
      selectedShippingOption: mockOpcaoDeFrete,
      shippingCep: "38500-000",
    })),
  };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: (
    _enabled?: boolean,
    _isAdmin?: boolean,
    options?: { onRealtimeEvent?: EventoRealtime },
  ) => {
    // O PagamentoOnline REAL também chama useOrders (sem opções): só quem
    // passa o callback do realtime — o CheckoutView — o regrava.
    if (options?.onRealtimeEvent) {
      onRealtimeEventCapturado = options.onRealtimeEvent;
    }
    return { createOrder, updateOrderStatus, criarPagamento };
  },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

let mockRespostaPoll: {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
} = { data: { payment_status: "aguardando", expires_at: null }, error: null };

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: (coluna: string, valor: string) => ({
          single: () =>
            coluna === "id" && valor === "ped-999"
              ? Promise.resolve(mockRespostaPoll)
              : Promise.resolve({
                  data: null,
                  error: { message: "not found" },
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

const CONFIG_CARTAO = { credito: true, debito: false, parcelasMax: 1 };
let cartaoLigadoNoTeste = false;
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return {
    useConfigDoCartao: () =>
      estadoPronto(cartaoLigadoNoTeste ? CONFIG_CARTAO : null),
  };
});

vi.mock("@/components/checkout/sdk-mercado-pago", () => ({
  carregarSdkMercadoPago: async () => {},
}));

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

function botaoPorTexto(
  raiz: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("CheckoutView — lote 210: textos e caminhos do pagamento", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const texto = () => hospedeiro.textContent?.replace(/\s/g, " ") ?? "";

  beforeEach(() => {
    createOrder
      .mockReset()
      .mockResolvedValue({ id: "ped-999", totalAmount: 100 });
    criarPagamento.mockReset().mockResolvedValue({
      paymentId: "pay-1",
      statusPagamento: "aguardando",
      expiraEm: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      qrCode: "000201CODIGOCOPIAECOLA",
      qrCodeBase64: "abc123",
    });
    updateOrderStatus.mockClear();
    clearCart.mockClear();
    addToCart.mockClear();
    onNavigate.mockClear();
    onRealtimeEventCapturado = null;
    cartaoLigadoNoTeste = false;
    mockRespostaPoll = {
      data: { payment_status: "aguardando", expires_at: null },
      error: null,
    };
    mockCart = [novoItem()];
    mockCartTotal = 100;
    mockShippingFee = 0;
    mockOpcaoDeFrete = ENTREGA_LOCAL;
    coberturaDoFrete = "local";
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Escolhe a forma (texto do botão) e fecha o pedido; devolve com a tela seguinte. */
  async function fecharPedidoCom(
    CheckoutViewComponente: TelaCheckout,
    formaDePagamento: string,
    cpf?: string,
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
      botaoPorTexto(hospedeiro, formaDePagamento)!.click();
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      if (cpf) digitar("checkout-cpf", cpf);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(420);
    });
    const finalizar = botaoPorTexto(document.body, "Finalizar Pedido")!;
    expect(finalizar.disabled).toBe(false);
    await act(async () => {
      finalizar.click();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function lerOServidor(resposta: Record<string, unknown>) {
    mockRespostaPoll = {
      data: { gateway_payment_id: "pay-1", expires_at: null, ...resposta },
      error: null,
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
  }

  async function abrirFormularioDeCartao() {
    cartaoLigadoNoTeste = true;
    vi.stubEnv("VITE_MP_PUBLIC_KEY", "TEST-000000-0000-0000-0000-000000000000");
    const create = vi.fn(
      async (
        _tipo: string,
        _id: string,
        opcoes: {
          callbacks: {
            onReady: () => void;
            onSubmit: (
              dados: DadosDoCartaoDoBrick,
              adicionais: DadosAdicionaisDoBrick,
            ) => Promise<void>;
          };
        },
      ) => {
        opcoes.callbacks.onReady();
        return { unmount: vi.fn() };
      },
    );
    vi.stubGlobal("MercadoPago", function MercadoPagoDeTeste() {
      return { bricks: () => ({ create }) };
    });

    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await fecharPedidoCom(CheckoutView, "Cartão de crédito");
    expect(create).toHaveBeenCalledTimes(1);
    const [, id, { callbacks }] = create.mock.calls[0];
    const formulario = document.getElementById(id)!;
    expect(formulario.hidden).toBe(false);

    return {
      formulario,
      enviar: () =>
        callbacks.onSubmit(
          {
            token: "tok-teste",
            payment_method_id: "master",
            installments: 1,
            payer: {
              email: "cliente@exemplo.com",
              identification: { type: "CPF", number: "11144477735" },
            },
          },
          { paymentTypeId: "credit_card" },
        ),
    };
  }

  it.each([
    ["vencido", { payment_status: "expirado", status: "pending" }],
    ["cancelado", { payment_status: "aguardando", status: "cancelled" }],
  ] as const)(
    "cartão aberto: pedido %s fecha o formulário e permite refazer o pedido",
    async (caso, resposta) => {
      const { formulario, enviar } = await abrirFormularioDeCartao();
      expect(texto()).toContain("Finalize o pagamento");
      expect(botaoPorTexto(hospedeiro, "Voltar ao carrinho")).toBeUndefined();

      if (caso === "vencido") {
        await act(async () => {
          onRealtimeEventCapturado?.({
            eventType: "UPDATE",
            new: { id: "ped-999", ...resposta },
          });
        });
      } else {
        await lerOServidor({ ...resposta, gateway_payment_id: null });
      }

      expect(texto()).not.toContain("Finalize o pagamento");
      expect(formulario.hidden || !formulario.isConnected).toBe(true);
      expect(texto()).toContain("Este pedido não está aguardando pagamento");
      await act(async () => {
        await expect(enviar()).rejects.toThrow();
      });
      expect(criarPagamento).not.toHaveBeenCalled();

      await act(async () => {
        botaoPorTexto(hospedeiro, "Voltar ao carrinho")!.click();
      });
      expect(addToCart).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledWith("cart");
    },
  );

  it("não oferece refazer o pedido enquanto um envio anterior do cartão aguarda resposta", async () => {
    const { formulario, enviar } = await abrirFormularioDeCartao();
    let responder!: (resposta: unknown) => void;
    criarPagamento.mockReturnValueOnce(
      new Promise((resolve) => {
        responder = resolve;
      }),
    );
    let envio: Promise<void> | undefined;
    await act(async () => {
      envio = enviar();
    });
    expect(criarPagamento).toHaveBeenCalledTimes(1);

    await act(async () => {
      onRealtimeEventCapturado?.({
        eventType: "UPDATE",
        new: { id: "ped-999", payment_status: "expirado" },
      });
    });

    expect(formulario.hidden || !formulario.isConnected).toBe(true);
    expect(botaoPorTexto(hospedeiro, "Voltar ao carrinho")).toBeUndefined();

    await act(async () => {
      responder({ statusPagamento: "aguardando", paymentId: "pay-1" });
      await envio;
    });
    expect(texto()).toContain("Não pague de novo");
    expect(botaoPorTexto(hospedeiro, "Voltar ao carrinho")).toBeUndefined();
  });

  describe("PIX que venceu com a tela aberta", () => {
    it("CONTROLE: com o pedido vivo o topo reserva o pedido, sem '30 minutos' fixos e sem 'Voltar ao carrinho'", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");

      expect(texto()).toContain("Finalize o pagamento");
      expect(texto()).toContain("Seu pedido está reservado");
      // Item 6: o prazo real está no "Prazo informado: até HH:MM" do PIX; o
      // topo não repete um número que pode já estar errado (faltando 5 min).
      expect(texto()).not.toMatch(/\d+\s*minutos/);
      expect(texto()).toContain("Prazo informado");
      expect(botaoPorTexto(hospedeiro, "Voltar ao carrinho")).toBeUndefined();
    });

    it("payment_status 'expirado' num pedido criado nesta tela: tira o 'reservado', mostra 'Voltar ao carrinho' e o botão devolve os itens com a variante escolhida", async () => {
      const item = novoItem();
      item.product.variants = [
        {
          id: "var-tamanho-m",
          productId: item.product.id,
          name: "Tamanho",
          value: "M",
          stockIncrement: 0,
          stock: 10,
          active: true,
        },
      ];
      mockCart = [
        { ...item, variantId: "var-tamanho-m", variantNames: "Tamanho: M" },
      ];
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");
      expect(texto()).toContain("Seu pedido está reservado");

      await lerOServidor({ payment_status: "expirado", status: "pending" });

      // Item 4: pedido morto não tem "reservado" nem "Finalize o pagamento".
      expect(texto()).not.toContain("Seu pedido está reservado");
      expect(texto()).not.toContain("Finalize o pagamento");
      expect(texto()).toContain("Este código não vale mais");

      // Item 3: a saída que restaura os itens.
      const voltar = botaoPorTexto(hospedeiro, "Voltar ao carrinho");
      expect(voltar).toBeDefined();
      await act(async () => {
        voltar!.click();
      });
      expect(addToCart).toHaveBeenCalledTimes(1);
      expect(addToCart.mock.calls[0][0].id).toBe("prod-1");
      expect(addToCart.mock.calls[0][1]).toBe(1);
      expect(addToCart.mock.calls[0][2]).toBe("var-tamanho-m");
      expect(addToCart.mock.calls[0][3]).toBe("Tamanho: M");
      expect(onNavigate).toHaveBeenCalledWith("cart");
    });

    it("'aguardando' + 'cancelled' (cancelado): limpa o topo e devolve os itens ao voltar ao carrinho", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");

      await lerOServidor({ payment_status: "aguardando", status: "cancelled" });

      expect(texto()).not.toContain("Seu pedido está reservado");
      expect(texto()).not.toContain("Finalize o pagamento");

      const voltar = botaoPorTexto(hospedeiro, "Voltar ao carrinho");
      expect(voltar).toBeDefined();
      await act(async () => {
        voltar!.click();
      });
      expect(addToCart).toHaveBeenCalledTimes(1);
      expect(addToCart.mock.calls[0][0].id).toBe("prod-1");
      expect(addToCart.mock.calls[0][1]).toBe(1);
      expect(onNavigate).toHaveBeenCalledWith("cart");
    });

    // O AVISO AO VIVO (Realtime) de 'expirado': a consulta periódica pode estar
    // lenta ou falhando (o servidor responde devagar, a rede oscila) e o canal
    // ao vivo é quem avisa que o pedido venceu. A tela do PIX encerra do MESMO
    // jeito que a consulta (mesma transição: o pedido morto no servidor), sem
    // esperar a consulta que pode nunca voltar.
    async function avisoAoVivo(
      dados: Record<string, unknown>,
      tipo = "UPDATE",
    ) {
      await act(async () => {
        onRealtimeEventCapturado?.({ eventType: tipo, new: dados });
      });
    }

    it("aviso ao vivo 'expirado' com a consulta periódica sem resposta: a tela do PIX sai do ar, igual à consulta", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");
      // A consulta periódica NÃO traz nada (lenta/falhando): só o canal ao vivo.
      mockRespostaPoll = { data: null, error: { message: "timeout" } };
      expect(texto()).toContain("Seu pedido está reservado");
      expect(texto()).toContain("000201CODIGOCOPIAECOLA");

      await avisoAoVivo({ id: "ped-999", payment_status: "expirado" });

      expect(texto()).not.toContain("Seu pedido está reservado");
      expect(texto()).not.toContain("Finalize o pagamento");
      expect(texto()).not.toContain("000201CODIGOCOPIAECOLA");
      expect(texto()).toContain("Este código não vale mais");
      // A mesma saída da consulta: devolve os itens ao carrinho.
      await act(async () => {
        botaoPorTexto(hospedeiro, "Voltar ao carrinho")!.click();
      });
      expect(addToCart).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledWith("cart");
    });

    it("aviso ao vivo 'expirado' de OUTRO pedido: a tela do PIX deste pedido não muda", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");

      await avisoAoVivo({ id: "ped-outro", payment_status: "expirado" });

      expect(texto()).toContain("Seu pedido está reservado");
      expect(texto()).toContain("Finalize o pagamento");
      expect(botaoPorTexto(hospedeiro, "Voltar ao carrinho")).toBeUndefined();
    });

    it("aviso ao vivo 'expirado' que chega DEPOIS do pago: a tela segue em 'Pagamento Confirmado!'", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");
      await avisoAoVivo({ id: "ped-999", payment_status: "pago" });
      expect(texto()).toContain("Pagamento Confirmado");

      await avisoAoVivo({ id: "ped-999", payment_status: "expirado" });

      expect(texto()).toContain("Pagamento Confirmado");
      expect(texto()).not.toContain("Este código não vale mais");
      expect(botaoPorTexto(hospedeiro, "Voltar ao carrinho")).toBeUndefined();
    });

    it("aviso ao vivo 'expirado' que não é UPDATE (INSERT/DELETE): a tela do PIX não muda", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");

      await avisoAoVivo(
        { id: "ped-999", payment_status: "expirado" },
        "DELETE",
      );

      expect(texto()).toContain("Seu pedido está reservado");
    });

    it("depois do 'expirado' ao vivo, o pagamento tardio ainda troca a tela (a espera não acabou)", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");
      await avisoAoVivo({ id: "ped-999", payment_status: "expirado" });
      expect(texto()).toContain("Este código não vale mais");

      await avisoAoVivo({ id: "ped-999", payment_status: "pago_apos_expirar" });

      expect(texto()).toContain("Pagamento Recebido");
      expect(texto()).not.toContain("Este código não vale mais");
    });

    it("voltar ao carrinho só devolve UMA vez (a lista de itens é consumida)", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");
      await lerOServidor({ payment_status: "expirado", status: "pending" });

      await act(async () => {
        botaoPorTexto(hospedeiro, "Voltar ao carrinho")!.click();
      });
      await act(async () => {
        botaoPorTexto(hospedeiro, "Voltar ao carrinho")?.click();
      });
      expect(addToCart).toHaveBeenCalledTimes(1);
    });
  });

  describe("valor recebido com ponto de milhar", () => {
    it("o título de pagamento tardio cabe na largura e quebra palavras com letra grande", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");
      await act(async () => {
        onRealtimeEventCapturado?.({
          eventType: "UPDATE",
          new: { id: "ped-999", payment_status: "pago_apos_expirar" },
        });
      });
      const titulo = [...hospedeiro.querySelectorAll("h2")].find(
        (el) => el.textContent === "Pagamento Recebido",
      );
      expect(titulo).toBeDefined();
      expect(titulo?.classList.contains("max-w-full")).toBe(true);
      expect(titulo?.classList.contains("break-words")).toBe(true);
    });

    it("PIX confirmado: R$ 1.234,50 recebido (não 'R$ 1234,50')", async () => {
      createOrder.mockResolvedValue({ id: "ped-999", totalAmount: 1234.5 });
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");

      await act(async () => {
        onRealtimeEventCapturado?.({
          eventType: "UPDATE",
          new: { id: "ped-999", payment_status: "pago" },
        });
      });
      expect(texto()).toContain("Pagamento Confirmado");
      expect(texto()).toContain("R$ 1.234,50 recebido");
      expect(texto()).not.toContain("1234,50");
    });

    it("mantém o prazo da transportadora na confirmação do PIX após limpar o carrinho", async () => {
      coberturaDoFrete = "national";
      mockOpcaoDeFrete = {
        id: "melhor-envio-1",
        name: "Envio expresso",
        price: 15,
        deliveryDays: 3,
        provider: "melhor-envio",
      };
      mockShippingFee = 15;
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX", "11144477735");

      expect(mockOpcaoDeFrete).toBeNull();
      expect(texto()).not.toContain("Previsão de entrega:");
      await act(async () => {
        onRealtimeEventCapturado?.({
          eventType: "UPDATE",
          new: { id: "ped-999", payment_status: "pago" },
        });
      });
      expect(texto()).toContain("Pagamento Confirmado!");
      expect(texto()).toContain("Previsão de entrega: até 3 dias úteis");
    });

    it("pago fora do prazo: R$ 1.234,50 recebido", async () => {
      createOrder.mockResolvedValue({ id: "ped-999", totalAmount: 1234.5 });
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");

      await act(async () => {
        onRealtimeEventCapturado?.({
          eventType: "UPDATE",
          new: { id: "ped-999", payment_status: "pago_apos_expirar" },
        });
      });
      expect(texto()).toContain("Pagamento Recebido");
      expect(texto()).toContain("R$ 1.234,50 recebido");
      expect(texto()).not.toContain("1234,50");
    });

    it("valor sem milhar segue igual: R$ 100,00 recebido", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Pagar agora com PIX");
      await act(async () => {
        onRealtimeEventCapturado?.({
          eventType: "UPDATE",
          new: { id: "ped-999", payment_status: "pago" },
        });
      });
      expect(texto()).toContain("R$ 100,00 recebido");
    });
  });

  describe("tela de sucesso do pedido pago na entrega/retirada", () => {
    it.each([
      [2, "Previsão de entrega: até 2 dias"],
      [0, "Previsão de entrega: no mesmo dia"],
    ])(
      "mostra o prazo local cotado (%i dias) na confirmação",
      async (dias, previsao) => {
        mockOpcaoDeFrete = { ...ENTREGA_LOCAL, deliveryDays: dias };
        const { CheckoutView } = await import("@/views/customer/CheckoutView");
        await fecharPedidoCom(CheckoutView, "Dinheiro na Entrega");

        expect(mockOpcaoDeFrete).toBeNull();
        expect(texto()).toContain("Pedido recebido!");
        expect(texto()).toContain(previsao);
      },
    );

    it("não inventa previsão para entrega local sem prazo", async () => {
      mockOpcaoDeFrete = { ...ENTREGA_LOCAL, deliveryDays: Number.NaN };
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Dinheiro na Entrega");

      expect(texto()).toContain("Pedido recebido!");
      expect(texto()).not.toContain("Previsão de entrega:");
    });

    it("entrega: mostra o total e a forma, em português simples, sem o texto de logística", async () => {
      mockCartTotal = 1100;
      mockShippingFee = 134.5;
      createOrder.mockResolvedValue({ id: "ped-999", totalAmount: 1234.5 });
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Dinheiro na Entrega");

      // Só o total que o pedido devolveu (o mesmo que a tela mandou); nada recalculado aqui.
      expect(createOrder.mock.calls[0][0].totalAmount).toBe(1234.5);
      expect(texto()).toContain("Pedido recebido!");
      expect(texto()).toContain("Número do pedido: #ED-999");
      expect(texto()).toContain("Total a pagar na entrega: R$ 1.234,50");
      expect(texto()).toContain("Forma de pagamento: Dinheiro");
      expect(texto()).toContain("A loja vai cuidar da entrega");
      for (const velho of [
        "Pedido Celebrado",
        "Identificador",
        "Vantagem Ativa",
        "logística",
        "retirar",
        "retirada",
      ]) {
        expect(texto()).not.toContain(velho);
      }
    });

    it("entrega: mostra o total que o banco gravou, não o do carrinho (diferença de centavos)", async () => {
      // 3 × R$ 19,90 na tela; o lojista mudou para R$ 19,91 e o banco gravou
      // R$ 59,73 (aceita até R$ 0,05). createOrder devolve o total relido.
      mockCartTotal = 59.7;
      createOrder.mockResolvedValue({ id: "ped-999", totalAmount: 59.73 });
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Dinheiro na Entrega");

      expect(createOrder.mock.calls[0][0].totalAmount).toBeCloseTo(59.7, 2);
      expect(texto()).toContain("Total a pagar na entrega: R$ 59,73");
      // Desde o lote 738 a entrega também avisa a mudança; o valor do carrinho
      // aparece só nesse aviso, nunca como total a pagar.
      expect(texto()).toContain("O valor mudou de R$ 59,70 para R$ 59,73");
      expect(texto().split("R$ 59,70")).toHaveLength(2);
    });

    it("cartão na entrega usa o rótulo que o app já tem em forma-de-pagamento", async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Cartão na Entrega");
      expect(texto()).toContain("Forma de pagamento: Cartão na entrega");
      expect(texto()).toContain("Total a pagar na entrega: R$ 100,00");
    });

    it("retirada: fala de retirada (total, forma e texto), mesmo com o carrinho já limpo", async () => {
      mockOpcaoDeFrete = RETIRADA;
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Cartão na Retirada");

      // O dublê do carrinho zera a opção de frete ao limpar; a tela guardou a
      // modalidade no instante do envio.
      expect(texto()).toContain("Pedido recebido!");
      expect(texto()).toContain("Total a pagar na retirada: R$ 100,00");
      expect(texto()).toContain("Forma de pagamento: Cartão na retirada");
      expect(texto()).toContain("separar os itens para você retirar");
      expect(texto()).not.toContain("Previsão de entrega:");
      expect(texto()).not.toContain("entrega");
      expect(texto()).not.toContain("logística");
    });

    it("sem endereço gravado na resposta, a confirmação não repete o endereço da cotação", async () => {
      mockOpcaoDeFrete = RETIRADA;
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Cartão na Retirada");

      expect(texto()).toContain("Pedido recebido!");
      expect(mockOpcaoDeFrete).toBeNull();
      expect(texto()).toContain(
        "Aguarde a confirmação da loja e confira o endereço antes de sair para retirar.",
      );
      expect(texto()).not.toContain(RETIRADA.pickupAddress);
    });

    it("a confirmação da entrega não mostra endereço de retirada", async () => {
      mockOpcaoDeFrete = {
        ...ENTREGA_LOCAL,
        pickupAddress: RETIRADA.pickupAddress,
      };
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Dinheiro na Entrega");

      expect(texto()).toContain("Pedido recebido!");
      expect(texto()).not.toContain("Retire em:");
      expect(texto()).not.toContain(RETIRADA.pickupAddress);
    });

    it("total gravado zero: 'Sem valor a pagar', sem 'Total a pagar: R$ 0,00'", async () => {
      createOrder.mockResolvedValue({ id: "ped-999", totalAmount: 0 });
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await fecharPedidoCom(CheckoutView, "Dinheiro na Entrega");
      expect(texto()).toContain("Pedido recebido!");
      expect(texto()).toContain("Sem valor a pagar");
      expect(texto()).not.toContain("Total a pagar");
      // O aviso de mudança do lote 738 é o único lugar com o valor em reais.
      expect(texto()).toContain("O valor mudou de R$ 100,00 para R$ 0,00");
      expect(texto().split("R$ 0,00")).toHaveLength(2);
    });
  });
});
