// @vitest-environment jsdom
//
// B1 e B3 da revisão de risco pré-publicação (26/09/2026, PR #666) —
// RODADA 2 (achado money: a rodada 1 piorou o B1).
//
// B1, rodada 1: em modo cartão, a caixa de erro não oferecia PIX nenhum
// jeito de sair de um Brick bloqueado pelo COEP. Correção da rodada 1: um
// botão "Pagar com PIX" sempre que `metodoDoPedido === "cartao"`.
//
// B1, rodada 2 (achado BLOQUEANTE — dinheiro): a correção da rodada 1
// oferecia "Pagar com PIX" para QUALQUER erro em modo cartão — inclusive a
// resposta terminal "Seu cartão pode ter sido cobrado…" (achado N7) e um 502
// ambíguo do POST de cartão que pode ter chegado aprovado no Mercado Pago
// (reproduzido: duas cobranças vivas). Correção: só oferece PIX quando o
// erro carrega o sinal `semCobranca` — Brick que não montou, validação
// local, ou a URL de desafio fora do Mercado Pago (a edge cancela essa vaga
// sozinha ao pedir PIX). Nunca em erro terminal, nunca com `cartaoEmAnalise`.
//
// B3 — cancelar um pedido com o cartão ainda em análise é DINHEIRO: o 409
// "Há um pagamento com cartão em análise para este pedido." (ou o terminal
// N7, "Seu cartão pode ter sido cobrado…") aparecia como erro comum, com
// "Cancelar pedido" logo abaixo. Correção: detectar pelo sinal
// `cartaoEmAnalise` (contrato do lado da edge) OU pelo texto exato como
// reserva (funciona antes e depois da edge mandar o sinal) — NUNCA
// "Cancelar pedido". Reforço da rodada 2: quando recuperável, a caixa ganha
// "Tentar de novo" (re-pede a MESMA cobrança — a edge responde o mesmo 409
// enquanto o cartão vive, 'pago' se aprovou, ou cria o PIX quando o cartão
// finalmente morreu); quando TERMINAL (N7), nenhum botão — só a mensagem,
// porque tentar de novo bateria na mesma resposta e a loja já vai conferir
// na mão. A verificação periódica que o CheckoutView já roda continua de pé
// (não é tocada por este teste) e leva à confirmação sozinha se o banco
// aprovar.
//
// RODADA 3 (achado 1, BLOQUEANTE — a rodada 2 julgava `cartaoEmAnalise` por
// ERRO, não por PEDIDO): a sequência que quebrava isso — (1) 502 ambíguo do
// POST de cartão; (2) "Tentar de novo"; (3) a segunda tentativa falha numa
// validação LOCAL, marcada `semCobranca` corretamente PARA ESTE erro; (4)
// "Pagar com PIX" reaparecia, e a edge antiga criava o PIX na vaga vazia:
// duas cobranças vivas. Correção: `pedidoTemCobrancaIncerta`, um marcador
// POR PEDIDO (não por erro) que, uma vez `true`, nunca mais permite "Pagar
// com PIX" nem "Cancelar pedido" neste pedido — só reseta com um `orderId`
// novo. Achado 2 (should-fix, mesma rodada): um erro do POST de cartão SEM
// corpo nenhum (rede caiu antes da resposta chegar) é tão incerto quanto
// `cartaoEmAnalise` explícito — vai para a caixa âmbar, só com "Tentar de
// novo" e o aviso "Se nada mudar em alguns minutos, toque em Tentar de
// novo.".
//
// Andaime: MESMO modelo de checkout-view-cancelar-pagamento-falho.test.tsx
// (PagamentoOnline mocado, expõe `onErro`) somado ao mock de
// useConfigDoCartao de checkout-view-cartao-online.test.tsx (para chegar em
// `metodoDoPedido === "cartao"` pela UI de verdade).
import { esquecerRecusaDoPagamentoPeloApp } from "@/lib/pagamento-pelo-app-na-sessao";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

import type { ConfigDoCartao } from "@/lib/config-do-cartao";

const createOrder = vi
  .fn()
  .mockResolvedValue({ id: "ped-999", totalAmount: 120 });
// C5 (front B2): a dúvida do cartão abre a verificação de VERDADE, que
// consulta por `criarPagamento({ orderId, metodo: "verificar" })`.
const criarPagamento = vi.fn();
const updateOrderStatus = vi.fn().mockResolvedValue(undefined);
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();
const pagamentoOnlineProps: Array<Record<string, unknown>> = [];

// A conferência da sessão antes de enviar (caça 7) tem suíte própria
// (checkout-pedido-chave-voltar-e-sessao.test.tsx); aqui a sessão está viva.
vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

// Achado 4, rodada 4: `whatsappNumber` mutável — `undefined` por padrão (a
// maioria dos testes já verifica que a saída de WhatsApp NÃO aparece sem
// configuração), sobrescrito só nos testes que precisam da loja com
// WhatsApp.
let mockWhatsappNumber: string | undefined;
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "local",
      originCep: "38500-000",
      enableCoupons: false,
      whatsappNumber: mockWhatsappNumber,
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

const mockUser: { id: string; email?: string } = {
  id: "user-1",
  email: "cliente@exemplo.com",
};
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser, profile: null, loading: false }),
}));

let mockCart = [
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
let mockCartTotal = 100;
let mockShippingFee = 20;
let mockSelectedShippingOption: {
  id: string;
  name: string;
  price: number;
  deliveryDays: number;
  provider: string;
} | null = {
  id: "opt-mock",
  name: "Entrega Padrão",
  price: 20,
  deliveryDays: 3,
  provider: "flat_fee",
};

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

// Achado 1, rodada 6: `mensagemAmigavelErroAtualizacaoStatus` fica com a
// implementação REAL (via `importOriginal`) — só `useOrders` é trocado pelo
// dublê. É ela quem `handleCancelarPedidoESairDoPagamento` chama quando a
// guarda P0001 barra a gravação (ver o teste da guarda, abaixo) — sem isto,
// a chamada seria `undefined(...)` e o teste quebraria por TypeError, não
// pela asserção.
vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: () => ({ createOrder, updateOrderStatus, criarPagamento }),
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

// `null` = cartão não oferecido — sobrescrito por teste que precisa dele.
let mockConfigDoCartao: ConfigDoCartao | null = {
  credito: true,
  debito: true,
  parcelasMax: 6,
};
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return { useConfigDoCartao: () => estadoPronto(mockConfigDoCartao) };
});

// Achado 1, rodada 6: mutável — nenhum teste existente até aqui CLICA em
// "Cancelar pedido" (só confere presença/ausência do botão), então o padrão
// "cancelled" preserva o comportamento de todos eles; o teste da guarda
// P0001 (abaixo) sobrescreve para "pending".
let mockStatusAposCancelar = "cancelled";
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: { status: mockStatusAposCancelar },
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

// O resto do módulo fica REAL (C5): a verificação usa o `comTempoLimite`.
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

describe("CheckoutView — cartão: a caixa de erro oferece PIX (B1) e não deixa cancelar com o cartão em análise (B3)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    createOrder.mockClear();
    createOrder.mockResolvedValue({ id: "ped-999", totalAmount: 120 });
    // Padrão: a consulta da verificação fica no ar (a tela mostra
    // "consultando"); quem precisa de um desfecho sobrescreve.
    criarPagamento.mockReset();
    criarPagamento.mockReturnValue(new Promise(() => {}));
    updateOrderStatus.mockReset();
    updateOrderStatus.mockResolvedValue(undefined);
    onNavigate.mockClear();
    pagamentoOnlineProps.length = 0;
    mockWhatsappNumber = undefined;
    mockStatusAposCancelar = "cancelled";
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
    esquecerRecusaDoPagamentoPeloApp();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function aguardarBotaoFinalizar() {
    return vi.waitFor(() => {
      // A barra fixa do checkout é renderizada fora do hospedeiro no celular.
      const botao = botaoPorTexto(document.body, "Finalizar Pedido");
      expect(botao?.disabled).toBe(false);
      return botao!;
    });
  }

  /** Chega em "Finalize o pagamento" já com o cartão escolhido como método. */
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
      // Compra por transportadora exige CPF do destinatário para a etiqueta
      // — sem ele o Finalizar segue travado (mesmo achado do checkout
      // compacto, 23/09/2026).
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

  // C5 (front B2, 02/10/2026): em modo cartão, o erro ambíguo NÃO abre mais
  // a caixa âmbar "Seu cartão está em análise pelo banco" com "Tentar de
  // novo" — aquele botão pedia o cartão de NOVO (token novo) sobre uma
  // cobrança em dúvida, e a frase prometia uma análise sem order nenhuma. A
  // dúvida abre a verificação do C4 (uma consulta `verificar`, só leitura).
  // Para seguir as sequências das rodadas 3 e 4 (um erro DEPOIS da dúvida,
  // no mesmo pedido), a consulta prova a vaga livre e o cliente ESCOLHE o
  // cartão de novo; o marcador por pedido continua valendo dali em diante.
  const VAGA_LIVRE = {
    verificacao: "livre",
    paymentId: null,
    expiraEm: "2999-01-01T00:00:00.000Z",
  };

  async function esvaziar() {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await esperarMicrotarefas();
      });
    }
  }

  /** A dúvida virou a verificação: nada que cobra, cancela ou promete. */
  function exigirVerificacaoSemSaidaQueCobra() {
    expect(hospedeiro.textContent).toContain("Situação do pagamento");
    expect(hospedeiro.textContent).not.toMatch(/em análise/i);
    for (const proibido of [
      "Pagar com PIX",
      "Cancelar pedido e voltar ao carrinho",
      "Tentar de novo",
      "Tentar outro cartão",
    ]) {
      expect(botaoPorTexto(hospedeiro, proibido)).toBeUndefined();
    }
    expect(criarPagamento).toHaveBeenCalledTimes(1);
    expect(criarPagamento.mock.calls[0][0]).toEqual({
      orderId: "ped-999",
      metodo: "verificar",
    });
  }

  /** A consulta provou a vaga livre: o cliente escolhe o cartão de novo. */
  async function voltarAoCartaoPelaVerificacao() {
    await esvaziar();
    expect(hospedeiro.textContent).toContain(
      "Como você quer pagar este pedido?",
    );
    await act(async () => {
      botaoPorTexto(hospedeiro, "Cartão de crédito ou débito")!.click();
    });
    await esvaziar();
    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("cartao");
  }

  // Teste (c) da rodada 3: falha de montagem NA PRIMEIRA tentativa — nada
  // foi postado ainda, o marcador `pedidoTemCobrancaIncerta` está no
  // padrão (`false`) e "Pagar com PIX" continua oferecido normalmente.
  it("B1/(c): mount failure na PRIMEIRA tentativa (sinal 'semCobranca') tem 'Pagar com PIX'; clicar troca o método e limpa o erro", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("cartao");

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
          sinal?: "cartaoEmAnalise" | "semCobranca",
        ) => void
      )("Não foi possível carregar o pagamento.", "recuperavel", "semCobranca");
    });

    const pix = botaoPorTexto(hospedeiro, "Pagar com PIX");
    expect(pix).toBeDefined();

    await act(async () => {
      pix!.click();
    });

    // Só a troca explícita para PIX apaga a explicação da falha.
    // O erro sumiu (a caixa vermelha dá lugar ao <PagamentoOnline> de novo)
    // e a próxima montagem já é em PIX.
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("pix");
  });

  it.each([
    [429, "Muitas tentativas. Tente de novo em alguns instantes."],
    [422, "Não foi possível gerar a cobrança."],
  ])(
    "erro %s mantém explicação depois da consulta provar que não há cobrança",
    async (_status, mensagem) => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await chegarNoPagamentoComCartao(CheckoutView);
      criarPagamento.mockResolvedValueOnce(VAGA_LIVRE);
      await act(async () => {
        (
          pagamentoOnlineProps.at(-1)!.onErro as (
            msg: string,
            categoria: string,
          ) => void
        )(mensagem, "recuperavel");
      });
      await esvaziar();
      expect(hospedeiro.textContent).toContain(
        "Como você quer pagar este pedido?",
      );
      expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
        "O pagamento com cartão não passou desta vez. Nenhum valor foi cobrado. Tente de novo em alguns instantes ou pague com PIX.",
      );
      expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeDefined();
    },
  );

  it.each([401, 403])(
    "credencial inválida (%s) continua terminal, sem sugerir PIX",
    async () => {
      const { CheckoutView } = await import("@/views/customer/CheckoutView");
      await chegarNoPagamentoComCartao(CheckoutView);
      await act(async () => {
        (
          pagamentoOnlineProps.at(-1)!.onErro as (
            msg: string,
            categoria: string,
          ) => void
        )("Pagamento indisponível.", "terminal");
      });
      await esvaziar();
      expect(hospedeiro.textContent).toContain("Pagamento indisponível.");
      expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
      expect(criarPagamento).not.toHaveBeenCalled();
    },
  );

  // Teste (a) da rodada 3 — achado 1 (BLOQUEANTE): a sequência exata do
  // relato. Um 502 ambíguo marca o pedido como incerto; "Tentar de novo"
  // limpa SÓ `erroPagamento`, nunca o marcador; a SEGUNDA tentativa falha
  // numa validação local (`semCobranca` correto PARA ESTE erro) — mas
  // "Pagar com PIX" não pode reaparecer, porque a vaga da PRIMEIRA cobrança
  // ambígua ainda pode virar aprovada.
  it("(a) 502 ambíguo, depois a verificação (vaga livre) e o cartão escolhido de novo, depois falha semCobranca: 'Pagar com PIX' NUNCA reaparece neste pedido", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);
    // A consulta fica no ar até o passo 2 — o passo 1 olha a tela da dúvida.
    let responderConsulta: (corpo: unknown) => void = () => {};
    criarPagamento.mockReturnValueOnce(
      new Promise((resolve) => {
        responderConsulta = resolve;
      }),
    );

    // 1. 502 ambíguo do POST de cartão (sem sinal) — marca o pedido.
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Erro de infraestrutura (502).", "recuperavel");
    });
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    exigirVerificacaoSemSaidaQueCobra();

    // 2. C5: a verificação prova a vaga livre e o cliente escolhe o cartão
    // de novo (antes: "Tentar de novo" na caixa âmbar).
    await act(async () => {
      responderConsulta(VAGA_LIVRE);
    });
    await voltarAoCartaoPelaVerificacao();
    expect(hospedeiro.textContent).not.toContain(
      "Se nada mudar em alguns minutos",
    );

    // 3. A segunda tentativa falha numa validação LOCAL — sinal
    // 'semCobranca' correto PARA ESTE erro específico.
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
          sinal?: "cartaoEmAnalise" | "semCobranca",
        ) => void
      )(
        "Confira o CPF ou CNPJ do titular do cartão e tente de novo.",
        "recuperavel",
        "semCobranca",
      );
    });

    // 4. O marcador do pedido continua de pé: nem PIX nem Cancelar, mesmo
    // este erro sendo, isoladamente, `semCobranca`.
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeDefined();
  });

  it("ao remontar depois de erro ambíguo, passa a cobrança incerta e a saída para Meus pedidos à tela online", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);
    expect(pagamentoOnlineProps.at(-1)!.cobrancaIncerta).toBe(false);
    criarPagamento.mockResolvedValueOnce(VAGA_LIVRE);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Erro de infraestrutura (502).", "recuperavel");
    });
    // C5: a remontagem vem da verificação (vaga livre -> cartão escolhido).
    await voltarAoCartaoPelaVerificacao();

    expect(pagamentoOnlineProps.at(-1)!.cobrancaIncerta).toBe(true);
    await act(async () => {
      (pagamentoOnlineProps.at(-1)!.onVerMeusPedidos as () => void)();
    });
    expect(onNavigate).toHaveBeenCalledWith("orders");
  });

  // B1, rodada 2 (achado BLOQUEANTE, dinheiro) — Caso A da revisão: a
  // resposta TERMINAL "Seu cartão pode ter sido cobrado…" (achado N7) não
  // pode ganhar "Pagar com PIX" — o cartão pode já estar cobrado, e um PIX
  // por cima duplicaria a cobrança se o banco confirmar depois.
  it("B1/B3, Caso A: terminal N7 ('Seu cartão pode ter sido cobrado…') não mostra NENHUM botão — nem PIX, nem Cancelar, nem Tentar de novo", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )(
        "Seu cartão pode ter sido cobrado; a loja vai conferir e confirmar o pedido em breve.",
        "terminal",
      );
    });

    expect(hospedeiro.textContent).toContain(
      "Seu cartão pode ter sido cobrado; a loja vai conferir e confirmar o pedido em breve.",
    );
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
  });

  // Mesmo Caso A, mas já com o sinal explícito que a edge vai mandar
  // (rodada futura dela) — prova que a detecção funciona pelos dois canais.
  it("B1/B3, Caso A com o sinal explícito 'cartaoEmAnalise' + terminal: mesma tela sem botões", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
          sinal?: "cartaoEmAnalise" | "semCobranca",
        ) => void
      )(
        "Seu cartão pode ter sido cobrado; a loja vai conferir e confirmar o pedido em breve.",
        "terminal",
        "cartaoEmAnalise",
      );
    });

    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
  });

  // Caso B da revisão (rodada 2): um 502 do POST de cartão (sem sinal
  // nenhum) já saiu para o Mercado Pago — não é seguro assumir "sem
  // cobrança". Rodada 3 (achado 2, revisão de risco pré-publicação): esse
  // erro vai para a caixa ÂMBAR (mesmo tratamento do "cartão em análise") —
  // só "Tentar de novo", nunca PIX nem Cancelar. A rodada 2 deixava esse
  // caso na caixa vermelha com "Cancelar pedido" disponível — reproduzido:
  // cancelar aí e o Mercado Pago aprovar depois vira `pago_apos_expirar`.
  it("B1, Caso B: 502 ambíguo do POST de cartão (sem sinal) abre a verificação (C5) — nunca PIX, Cancelar ou o cartão de novo", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Erro de infraestrutura (502).", "recuperavel");
    });

    await esvaziar();
    exigirVerificacaoSemSaidaQueCobra();
  });

  it("B1: em modo PIX, a caixa de erro NÃO ganha o botão 'Pagar com PIX' (já está em PIX)", async () => {
    mockConfigDoCartao = null;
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
    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("pix");

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Não foi possível gerar a cobrança.", "recuperavel");
    });

    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeDefined();
  });

  it("B3: 409 com sinal 'cartaoEmAnalise' esconde 'Cancelar pedido' e 'Pagar com PIX' e abre a verificação (C5)", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
          sinal?: "cartaoEmAnalise" | "semCobranca",
        ) => void
      )(
        "Há um pagamento com cartão em análise para este pedido.",
        "recuperavel",
        "cartaoEmAnalise",
      );
    });

    // C5 (front B2): em modo cartão, sem order na tela, nada de "em
    // análise" nem de "Tentar de novo" (o cartão de novo): a verificação,
    // que consulta a vaga ATUAL (e devolve a escolha da forma quando ela
    // deixou de estar em dúvida — o caso do achado B2 que o "Tentar de
    // novo" resolvia).
    await esvaziar();
    exigirVerificacaoSemSaidaQueCobra();
  });

  it("B3: MESMO sem o sinal (edge antiga), a mensagem exata já basta como reserva — e abre a verificação (C5)", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )(
        "Há um pagamento com cartão em análise para este pedido.",
        "recuperavel",
      );
    });

    await esvaziar();
    exigirVerificacaoSemSaidaQueCobra();
  });

  it("pausa do pagamento explica o motivo e abre Meus pedidos, sem oferecer retry ou cancelamento", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);
    const mensagem =
      "A loja pausou o pagamento pelo app. Fale com a loja para combinar o pagamento.";

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "terminal",
          sinal: "pagamentoPausado",
        ) => void
      )(mensagem, "terminal", "pagamentoPausado");
    });

    expect(hospedeiro.textContent).toContain(mensagem);
    const meusPedidos = botaoPorTexto(hospedeiro, "Ver meus pedidos");
    expect(meusPedidos).toBeDefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();

    expect(onNavigate).not.toHaveBeenCalled();
    await act(async () => meusPedidos!.click());
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("orders");
  });

  // Controle: a recusa definitiva mata a cobrança; a pausa não.
  it("controle: um terminal DEFINITIVO do cartão (sem sinal, mas categoria terminal) continua oferecendo 'Cancelar pedido' — não é ambíguo", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )(
        "O pagamento foi recusado e este pedido não aceita nova tentativa. Faça um pedido novo ou fale com a loja.",
        "terminal",
      );
    });

    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeDefined();
    expect(hospedeiro.textContent).not.toContain(
      "Seu cartão está em análise pelo banco",
    );
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeUndefined();
  });

  // Teste (d), renomeado na rodada 4 (achado 6, menor): este teste prova
  // ISOLAMENTO ENTRE SESSÕES de checkout — dois `<CheckoutView>` distintos
  // (dois `createOrder`, dois `orderId`) — não a transição de `orderId`
  // DENTRO de um mount só. `orderId` só nasce uma vez por pedido nesta
  // função (`grep setOrderId` em CheckoutView.tsx: uma chamada só), e não há
  // caminho de UI para reabrir o MESMO `<CheckoutView>` num segundo pedido
  // depois deste marcador travar "Cancelar pedido" — por isso o
  // `useEffect(() => setPedidoTemCobrancaIncerta(false), [orderId])` no
  // componente é, hoje, morto: nenhum teste alcança essa transição, e uma
  // mutação que o remova continua passando aqui (comprovado na revisão da
  // rodada 4). O que ESTE teste garante é mais simples e ainda vale: o
  // marcador é `useState` local do componente, nunca um cache por módulo —
  // uma sessão de checkout não pode contaminar a próxima.
  it("(d) isolamento entre sessões de checkout: um <CheckoutView> novo nasce sem a cobrança incerta de uma sessão anterior", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");

    // Pedido A: fica com a cobrança incerta (502 ambíguo).
    await chegarNoPagamentoComCartao(CheckoutView);
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Erro de infraestrutura (502).", "recuperavel");
    });
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();

    // Fecha a sessão do pedido A antes de abrir a do B — dois <CheckoutView>
    // vivos ao mesmo tempo duplicariam ids no DOM (checkout-name etc.), e
    // `digitar` acertaria o campo errado.
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();

    // Pedido B: sessão de checkout NOVA, outro orderId. `onClearCart()` do
    // pedido A já esvaziou o carrinho e a opção de frete do dublê de
    // useCart (módulo compartilhado no arquivo inteiro) — sem repor aqui, o
    // pedido B nasceria com carrinho vazio e sem transportadora, e o campo
    // de CPF (exigido só "para entrega por transportadora") nunca apareceria.
    createOrder.mockResolvedValueOnce({ id: "ped-outro-pedido" });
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
      id: "opt-mock-b",
      name: "Entrega Padrão",
      price: 20,
      deliveryDays: 3,
      provider: "flat_fee",
    };
    pagamentoOnlineProps.length = 0;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    await chegarNoPagamentoComCartao(CheckoutView);

    // Erro terminal comum (sem ambiguidade nenhuma) no pedido NOVO:
    // "Cancelar pedido" tem que estar disponível — se o marcador tivesse
    // vazado do pedido A, este teste falharia aqui.
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )(
        "O pagamento foi recusado e este pedido não aceita nova tentativa. Faça um pedido novo ou fale com a loja.",
        "terminal",
      );
    });
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeDefined();
  });

  // RODADA 4 — achado 2 (dinheiro): trocar para PIX com o cartão AINDA vivo
  // (desafio 3DS, "confirmando com o banco" ou "em análise"), seguido de um
  // erro do PIX SEM sinal (rede caiu), não podia deixar "Cancelar pedido"
  // reaparecer — `metodoDoPedido` já virou "pix" antes do erro chegar, fora
  // do alcance da regra "sem sinal em modo cartão é incerto". Correção:
  // `onTrocarParaPix` liga `pedidoTemCobrancaIncerta` ANTES da troca, quando
  // quem chamou diz que o cartão pode estar vivo.
  it("R2: desafio 3DS -> Pagar com PIX (cartão vivo) -> erro sem sinal no PIX -> 'Cancelar pedido' NUNCA aparece", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    // PagamentoComCartao chamaria onPagarComPix(true) na tela de desafio —
    // aqui simulamos o mesmo aviso que PagamentoOnline repassa.
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onTrocarParaPix as (
          cartaoAindaVivo: boolean,
        ) => void
      )(true);
    });
    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("pix");

    // O pedido de PIX falha sem corpo nenhum — rede caiu antes da resposta.
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Não foi possível gerar a cobrança.", "recuperavel");
    });

    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeDefined();
  });

  // Fase 3 dos pagamentos (04/10/2026, R2 da revisão): com a cobrança incerta
  // marcada e um erro RECUPERÁVEL, a caixa tinha só "Tentar de novo" — se o
  // erro se repetisse, o cliente ficava sem saída. "Ver meus pedidos" fecha o
  // beco (a tela de pedidos não cobra nada, e cancelar por lá esbarra na
  // mesma guarda); "Cancelar pedido" continua escondido.
  it("R2 (fase 3): cartão vivo -> PIX -> erro RECUPERÁVEL: 'Tentar de novo' E 'Ver meus pedidos', nunca 'Cancelar pedido'", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onTrocarParaPix as (
          cartaoAindaVivo: boolean,
        ) => void
      )(true);
    });
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Não foi possível gerar a cobrança.", "recuperavel");
    });

    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeDefined();
    expect(botaoPorTexto(hospedeiro, "Ver meus pedidos")).toBeDefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    await act(async () => {
      botaoPorTexto(hospedeiro, "Ver meus pedidos")?.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("orders");
  });

  // Controle do R2: a tela "recusado" chama com o cartão MORTO (o banco já
  // respondeu) — nesse caso a troca para PIX NÃO pode marcar o pedido, e
  // "Cancelar pedido" continua disponível se o PIX falhar depois.
  it("controle do R2: recusado (cartão morto) -> Pagar com PIX -> erro sem sinal no PIX -> 'Cancelar pedido' CONTINUA aparecendo", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onTrocarParaPix as (
          cartaoAindaVivo: boolean,
        ) => void
      )(false);
    });
    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("pix");

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Não foi possível gerar a cobrança.", "recuperavel");
    });

    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeDefined();
  });

  // RODADA 4 — achado 3: o primeiro erro do cartão já é um status
  // desconhecido/ausente num 200 — `classificarRespostaCartao` manda o
  // sinal `cartaoEmAnalise` (o cartão pode estar VIVO, só não sabemos
  // mapear o status), então a tela vai para a caixa âmbar com "Tentar de
  // novo", nunca "Cancelar pedido" sobre um cartão que pode ter sido
  // aprovado.
  it("R3: primeiro erro do cartão = status desconhecido (sinal 'cartaoEmAnalise') -> verificação (C5), nunca 'Cancelar pedido'", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
          sinal?: "cartaoEmAnalise" | "semCobranca",
        ) => void
      )(
        "Não foi possível confirmar o pagamento.",
        "recuperavel",
        "cartaoEmAnalise",
      );
    });

    await esvaziar();
    exigirVerificacaoSemSaidaQueCobra();
  });

  // RODADA 4 — achado 4: a caixa N7 (terminal, cartão pode ter sido
  // cobrado) ficava sem NENHUM botão. Com a loja configurada com WhatsApp,
  // "Falar com a loja" abre o wa.me certo, com o pedido na mensagem.
  it("achado 4: N7 com WhatsApp configurado oferece 'Falar com a loja', que abre o wa.me com o pedido na mensagem", async () => {
    mockWhatsappNumber = "34999998888";
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )(
        "Seu cartão pode ter sido cobrado; a loja vai conferir e confirmar o pedido em breve.",
        "terminal",
      );
    });

    const falarComALoja = botaoPorTexto(hospedeiro, "Falar com a loja");
    expect(falarComALoja).toBeDefined();

    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    await act(async () => {
      falarComALoja!.click();
    });

    expect(openSpy).toHaveBeenCalledTimes(1);
    const url = openSpy.mock.calls[0][0] as string;
    expect(url).toContain("https://wa.me/5534999998888");
    expect(decodeURIComponent(url)).toContain(
      "ped-999".slice(-6).toUpperCase(),
    );
    // Achado 2, rodada 5 (addendum): sem "noopener,noreferrer" a aba nova
    // do wa.me herda `window.opener` — o destino poderia navegar esta aba
    // por baixo (reverse tabnabbing).
    expect(openSpy).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
  });

  // Sem WhatsApp configurado, o N7 continua sem NENHUM botão — o achado 4
  // não inventa um contato que a loja não tem.
  it("achado 4, controle: N7 SEM WhatsApp configurado continua sem 'Falar com a loja' — mas 'Ver meus pedidos' fecha o beco (achado 1, rodada 8)", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )(
        "Seu cartão pode ter sido cobrado; a loja vai conferir e confirmar o pedido em breve.",
        "terminal",
      );
    });

    expect(botaoPorTexto(hospedeiro, "Falar com a loja")).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    const verMeusPedidos = botaoPorTexto(hospedeiro, "Ver meus pedidos");
    expect(verMeusPedidos).toBeDefined();
    await act(async () => {
      verMeusPedidos!.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("orders");
  });

  // RODADA 4 — achado 4, o outro beco sem saída (R4 da revisão): um erro
  // ambíguo (marca o pedido) seguido de um erro terminal comum — nem
  // "Tentar de novo" (categoria terminal) nem "Cancelar pedido" (marcador
  // ligado) apareciam. Com WhatsApp configurado, "Falar com a loja" evita a
  // tela vazia.
  it("achado 4: terminal DEPOIS de um erro ambíguo, com WhatsApp configurado, oferece 'Falar com a loja'", async () => {
    mockWhatsappNumber = "34999998888";
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);
    criarPagamento.mockResolvedValueOnce(VAGA_LIVRE);

    // 1. Erro ambíguo — marca o pedido.
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Falha ao falar com o gateway.", "recuperavel");
    });
    // C5: do erro ambíguo à tela do cartão de novo pela verificação.
    await voltarAoCartaoPelaVerificacao();

    // 2. Erro terminal comum (sem sinal) — o marcador continua de pé.
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("O prazo para pagar este pedido acabou.", "terminal");
    });

    expect(hospedeiro.textContent).toContain(
      "O prazo para pagar este pedido acabou.",
    );
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    const falarComALoja = botaoPorTexto(hospedeiro, "Falar com a loja");
    expect(falarComALoja).toBeDefined();

    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    await act(async () => {
      falarComALoja!.click();
    });
    expect(openSpy).toHaveBeenCalledTimes(1);
  });

  // Mesmo beco, mas SEM WhatsApp configurado: fica documentado que a tela
  // fica mesmo sem botão nenhum além do texto — não é uma regressão nova, é
  // o limite do achado 4 (só WhatsApp; "Ver meus pedidos" ainda não, porque
  // aquela tela ainda deixa cancelar até a correção do lado dela).
  it("achado 4, controle: terminal DEPOIS de um erro ambíguo, SEM WhatsApp configurado, fecha em 'Ver meus pedidos' (achado 1, rodada 8)", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);
    criarPagamento.mockResolvedValueOnce(VAGA_LIVRE);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Falha ao falar com o gateway.", "recuperavel");
    });
    // C5: do erro ambíguo à tela do cartão de novo pela verificação.
    await voltarAoCartaoPelaVerificacao();
    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("O prazo para pagar este pedido acabou.", "terminal");
    });

    expect(botaoPorTexto(hospedeiro, "Falar com a loja")).toBeUndefined();
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeUndefined();
    const verMeusPedidos = botaoPorTexto(hospedeiro, "Ver meus pedidos");
    expect(verMeusPedidos).toBeDefined();
    await act(async () => {
      verMeusPedidos!.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("orders");
  });

  // RODADA 4 — achado 4, explicação no modo cartão: "Tentar de novo" na
  // caixa âmbar remonta o Brick (pede o cartão de NOVO) — sem aviso, parecia
  // que era preciso digitar tudo de novo só para "conferir", quando a
  // verificação periódica já cobre isso sozinha.
  it("achado 4 + C5: em modo cartão o erro ambíguo não pede para redigitar o cartão — abre a verificação", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);
    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("cartao");

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
        ) => void
      )("Erro de infraestrutura (502).", "recuperavel");
    });

    // C5 (front B2): o modo cartão não chega mais à caixa âmbar — nada de
    // explicar um "Tentar de novo" que pedia o cartão de novo: a dúvida é a
    // verificação, que só consulta.
    await esvaziar();
    exigirVerificacaoSemSaidaQueCobra();
    expect(hospedeiro.textContent).not.toContain(
      "Você não precisa fazer nada agora",
    );
  });

  // Em modo PIX, a explicação de "redigitar o cartão" não faz sentido — a
  // caixa âmbar (mesmo cenário, agora com sinal explícito para chegar lá
  // depois da troca) não deve mostrá-la.
  it("achado 4, controle: caixa âmbar em modo PIX NÃO mostra a explicação de redigitar o cartão", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onTrocarParaPix as (
          cartaoAindaVivo: boolean,
        ) => void
      )(true);
    });
    expect(pagamentoOnlineProps.at(-1)!.metodo).toBe("pix");

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
          sinal?: "cartaoEmAnalise" | "semCobranca",
        ) => void
      )(
        "Há um pagamento com cartão em análise para este pedido.",
        "recuperavel",
        "cartaoEmAnalise",
      );
    });

    // Confirma que chegou mesmo na caixa âmbar (senão a ausência do aviso
    // não provaria nada).
    // C5 (front B2): sem order na tela, a caixa não promete "em análise".
    expect(hospedeiro.textContent).toContain(
      "Não conseguimos confirmar se a tentativa de pagamento com cartão deste pedido foi cobrada.",
    );
    expect(hospedeiro.textContent).not.toMatch(/em análise/i);
    expect(criarPagamento).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).not.toContain(
      "Você não precisa fazer nada agora",
    );
    expect(botaoPorTexto(hospedeiro, "Tentar de novo")).toBeDefined();
  });

  // Achado 1, rodada 6 da revisão de risco pré-publicação (26/09/2026,
  // migration 80 — outra frente): a RPC do servidor agora recusa, com
  // P0001, o cancelamento de um pedido cujo cartão pode estar em
  // confirmação — essa recusa É A PROVA de que "Cancelar pedido" bateria na
  // mesma parede de novo, então o botão precisa sumir. MAS não pode ser via
  // `pedidoTemCobrancaIncerta` (achado 1, rodada 3): esse marcador também
  // esconderia "Pagar com PIX", que o servidor ACEITA no caso da URL de
  // desafio 3DS inválida (achado 3 opcional, rodada 5) — daí o cenário
  // escolhido aqui ser um `semCobranca` (não um `cartaoEmAnalise`).
  it("achado 1, rodada 6: a guarda P0001 do servidor esconde 'Cancelar pedido' — mas 'Pagar com PIX' continua (o servidor aceita PIX mesmo com a guarda ligada)", async () => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await chegarNoPagamentoComCartao(CheckoutView);

    await act(async () => {
      (
        pagamentoOnlineProps.at(-1)!.onErro as (
          msg: string,
          categoria: "recuperavel" | "terminal",
          sinal?: "cartaoEmAnalise" | "semCobranca",
        ) => void
      )(
        "Não foi possível abrir a confirmação do seu banco.",
        "recuperavel",
        "semCobranca",
      );
    });

    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeDefined();
    const botaoCancelar = botaoPorTexto(
      hospedeiro,
      "Cancelar pedido e voltar ao carrinho",
    );
    expect(botaoCancelar).toBeDefined();

    const mensagemDaGuarda =
      "Este pedido tem uma cobrança no cartão em confirmação com o banco. Aguarde a confirmação ou fale com a loja antes de cancelar.";
    const erroDaGuarda = new Error(mensagemDaGuarda) as Error & {
      code: string;
    };
    erroDaGuarda.code = "P0001";
    updateOrderStatus.mockRejectedValueOnce(erroDaGuarda);
    mockStatusAposCancelar = "pending";

    await act(async () => {
      botaoCancelar!.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain(mensagemDaGuarda);
    expect(
      botaoPorTexto(hospedeiro, "Cancelar pedido e voltar ao carrinho"),
    ).toBeUndefined();
    // A prova central do achado: PIX continua oferecido — a guarda não é
    // `pedidoTemCobrancaIncerta`, que também mataria este botão.
    expect(botaoPorTexto(hospedeiro, "Pagar com PIX")).toBeDefined();
  });
});
