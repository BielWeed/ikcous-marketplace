// @vitest-environment jsdom
//
// O bloco "Comprar como Convidado" do carrinho só promete o que vale (lote 238,
// caça 11-D #3).
//
// DEFEITO MEDIDO: o texto dizia a todo visitante "Finalize sua compra
// instantaneamente sem precisar criar senha ou cadastro". É falso: numa loja
// sem nenhuma forma de pagamento na entrega/retirada o pedido só fecha pagando
// pelo app, e isso exige conta (política P6, aviso do painel "precisa ter conta
// para isso"); e fora da cidade a entrega também exige conta. O visitante
// preenchia nome, WhatsApp e CEP e só no fim achava o botão travado.
//
// Render de verdade (react-dom/client + jsdom), medindo o texto NA ÁRVORE.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CartItem } from "@/types";

// O texto do convidado sem forma de pagar pelo app.
const PAGA_AO_RECEBER = "Sem conta, você paga na hora de receber.";

const itemNoCarrinho: CartItem = {
  product: {
    id: "prod-1",
    name: "Blusa Teste",
    description: "",
    price: 100,
    images: [],
    category: "Roupas",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  },
  quantity: 1,
};

// Quantas unidades e qual entrega estão no carrinho do caso da vez.
let quantidade = 1;
let opcaoEscolhida: { id: string; name: string; price: number } | null = null;

// A fábrica roda no momento do import (dentro de cada `it`), e `useStore` é
// chamada no render — o valor corrente de `configDaLoja` é o da vez.
let configDaLoja: {
  shippingFee: number;
  freeShippingMin: number;
  formasPagamentoEntrega: ("pix" | "card" | "cash")[];
  pagamentoOnline?: boolean;
  pagamentoNaEntregaLiberado?: boolean;
  entregaLocalLiberada?: boolean;
  shippingCoverage?: string;
} = {
  shippingFee: 10,
  freeShippingMin: 0,
  formasPagamentoEntrega: ["pix", "card", "cash"],
};

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: configDaLoja }),
}));

// O pagamento pelo app: desligado salvo onde o caso o liga.
let pagamentoOnline = false;
vi.mock("@/lib/flags", async (original) => ({
  ...(await original<typeof import("@/lib/flags")>()),
  pagamentoOnlineLigado: () => pagamentoOnline,
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ getFreeShippingEligibleProducts: () => [] }),
}));

vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: [{ ...itemNoCarrinho, quantity: quantidade }],
    shippingFee: 10,
    updateQuantity: vi.fn(),
    removeFromCart: vi.fn(),
    selectedShippingOption: opcaoEscolhida,
    setSelectedShippingOption: vi.fn(),
    setShippingCep: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ fetchUserOrders: vi.fn().mockResolvedValue([]) }),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));

vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

vi.mock("@/components/ui/custom/CartItemsList", () => ({
  CartItemsList: () => <div data-testid="itens" />,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => <div data-testid="calculadora" />,
}));
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: () => <div data-testid="progresso" />,
}));
vi.mock("@/components/ui/custom/CartFooterSummary", () => ({
  CartFooterSummary: () => <div data-testid="rodape" />,
}));
vi.mock("@/components/ui/custom/OrderList", () => ({
  OrderList: () => <div data-testid="pedidos" />,
}));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => <div data-testid="busca-pedido" />,
}));
vi.mock("@/components/ui/custom/EmptyCart", () => ({
  EmptyCart: () => <div data-testid="carrinho-vazio" />,
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão de
// cart-view-promessas-que-a-loja-nao-cumpre.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("CartView — o convidado só lê promessa que vale", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    quantidade = 1;
    opcaoEscolhida = null;
    pagamentoOnline = false;
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["pix", "card", "cash"],
    };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizarCarrinho() {
    const { CartView } = await import("@/views/customer/CartView");
    await act(async () => {
      raiz.render(<CartView onNavigate={() => {}} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
    return hospedeiro.textContent ?? "";
  }

  it("loja sem pagamento pelo app: diz direto que sem conta se paga ao receber, sem 'em muitos casos'", async () => {
    const texto = await renderizarCarrinho();

    // Âncora: o bloco montou.
    expect(texto).toContain("Continuar como Convidado");

    expect(texto).not.toContain("sem precisar criar senha");
    expect(texto).not.toContain("instantaneamente");
    expect(texto).not.toContain("em muitos casos");
    expect(texto).not.toContain("avisamos antes de finalizar");
    expect(texto).toContain(PAGA_AO_RECEBER);
    // Sem pagamento pelo app, entrar na conta não abre forma nenhuma.
    expect(texto).not.toContain("pelo app");
    expect(texto).not.toContain("fora da cidade");
  });

  it("com o pagamento pelo app ligado: diz o que a conta libera (pagar pelo app e receber fora da cidade)", async () => {
    pagamentoOnline = true;
    const texto = await renderizarCarrinho();

    expect(texto).toContain(
      `${PAGA_AO_RECEBER} Para pagar agora pelo app ou receber fora da cidade, entre na conta.`,
    );
    expect(texto).toContain("Continuar como Convidado");
  });

  it("loja que só entrega na região: não promete que a conta leva o pedido para fora da cidade", async () => {
    pagamentoOnline = true;
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["pix", "card", "cash"],
      shippingCoverage: "local",
    };
    const texto = await renderizarCarrinho();

    expect(texto).toContain(
      `${PAGA_AO_RECEBER} Para pagar agora pelo app, entre na conta.`,
    );
    expect(texto).not.toContain("fora da cidade");
  });

  it("entrega por transportadora escolhida: sem conta não dá — diz isso, no título e no botão", async () => {
    pagamentoOnline = true;
    opcaoEscolhida = { id: "melhorenvio-pac", name: "PAC", price: 20 };
    const texto = await renderizarCarrinho();

    expect(texto).toContain(
      "Com a entrega escolhida, o pagamento é feito pelo app: entre na sua conta para finalizar.",
    );
    expect(texto).toContain("Entre para finalizar");
    expect(texto).toContain("Ver o pedido antes de entrar");
    expect(texto).not.toContain("Continuar como Convidado");
    expect(texto).not.toContain(PAGA_AO_RECEBER);
  });

  it.each(["local-delivery", "store-pickup"])(
    "CONTROLE — entrega escolhida %s: o visitante segue podendo comprar",
    async (id) => {
      pagamentoOnline = true;
      opcaoEscolhida = { id, name: "Da loja", price: 0 };
      const texto = await renderizarCarrinho();

      expect(texto).toContain(PAGA_AO_RECEBER);
      expect(texto).toContain("Continuar como Convidado");
    },
  );

  it("mais de 10 unidades: diz o teto do visitante em vez de convidar a comprar", async () => {
    quantidade = 11;
    const texto = await renderizarCarrinho();

    expect(texto).toContain(
      "Sem entrar na conta, o pedido aceita até 10 unidades. Entre na conta para comprar mais.",
    );
    expect(texto).toContain("Entre para finalizar");
    expect(texto).not.toContain("Continuar como Convidado");
    expect(texto).not.toContain(PAGA_AO_RECEBER);
  });

  it("CONTROLE — exatamente 10 unidades ainda passa sem conta", async () => {
    quantidade = 10;
    const texto = await renderizarCarrinho();

    expect(texto).toContain(PAGA_AO_RECEBER);
    expect(texto).toContain("Continuar como Convidado");
  });

  it("loja que só recebe pelo app (nenhuma forma na entrega): diz a verdade — é preciso entrar na conta", async () => {
    pagamentoOnline = true;
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: [],
    };
    const texto = await renderizarCarrinho();

    // Lote 242 (caça 12-A #5): nem o título nem o botão prometem "convidado"
    // numa loja onde o convidado não finaliza. O botão segue levando ao
    // checkout (o pedido pode ser visto antes), mas diz isso.
    expect(texto).toContain("Entre para finalizar");
    expect(texto).toContain("Ver o pedido antes de entrar");
    expect(texto).not.toContain("Comprar como Convidado");
    expect(texto).not.toContain("Continuar como Convidado");

    expect(texto).not.toContain("sem precisar criar senha");
    expect(texto).not.toContain(PAGA_AO_RECEBER);
    expect(texto).toContain("o pagamento é feito pelo app");
    expect(texto).toContain("entrar na sua conta");
  });

  it("loja com só UMA forma na entrega ligada: ainda é a frase de quem paga ao receber, não a de só-app", async () => {
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["cash"],
    };
    const texto = await renderizarCarrinho();

    expect(texto).toContain(PAGA_AO_RECEBER);
    expect(texto).not.toContain("o pagamento é feito pelo app");
    // Controle do item acima: aqui o convidado pode comprar, título e botão ficam.
    expect(texto).toContain("Comprar como Convidado");
    expect(texto).toContain("Continuar como Convidado");
    expect(texto).not.toContain("Entre para finalizar");
  });

  // A lojista só recebia pelo app e o pausou com a sessão aberta: não sobra
  // forma nenhuma, então não há "paga ao receber" para prometer.
  it("sem forma na entrega e sem pagamento pelo app: não promete pagar ao receber", async () => {
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: [],
    };
    const texto = await renderizarCarrinho();

    // Âncora: o bloco de compra montou.
    expect(texto).toContain("Entrar na conta");
    expect(texto).not.toContain("você paga na hora de receber");
    expect(texto).not.toContain("Comprar como Convidado");
  });

  // Transportadora só se paga antes, pelo app. Sem o app, o checkout recusa o
  // pagamento na entrega: não há "paga ao receber" nem com essa escolha.
  it("transportadora escolhida e sem pagamento pelo app: não promete pagar ao receber", async () => {
    opcaoEscolhida = { id: "melhorenvio-pac", name: "PAC", price: 20 };
    const texto = await renderizarCarrinho();

    expect(texto).toContain("Entrar na conta");
    expect(texto).not.toContain("você paga na hora de receber");
    expect(texto).not.toContain("Comprar como Convidado");
  });

  // Lote 746: a loja nova nasce com o pagamento pelo app desligado e sem o
  // pagamento na entrega confirmado (20261655000000). Nenhuma forma na entrega
  // aqui NÃO quer dizer "só pelo app": entrar na conta não abre forma nenhuma.
  it("loja nova sem app e com o pagamento na entrega pendente: não manda entrar na conta para pagar pelo app", async () => {
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["pix", "card", "cash"],
      pagamentoNaEntregaLiberado: false,
    };
    const texto = await renderizarCarrinho();

    // Âncora: o aviso do topo está lá (a loja se preparando).
    expect(texto).toContain(
      "Esta loja ainda está se preparando para receber pedidos pelo site.",
    );
    expect(texto).not.toContain("Entre para finalizar");
    expect(texto).not.toContain("o pagamento é feito pelo app");
    expect(texto).not.toContain("Ver o pedido antes de entrar");
    expect(texto).not.toContain("Comprar como Convidado");
    expect(texto).not.toContain("Continuar como Convidado");
    expect(texto).not.toContain("ou se preferir");
    expect(texto).toContain("Entrar na conta");
  });

  it("loja só na cidade com entrega local pendente: também não convida a 'Comprar como Convidado'", async () => {
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["pix", "card", "cash"],
      pagamentoNaEntregaLiberado: true,
      entregaLocalLiberada: false,
      shippingCoverage: "local",
    };
    const texto = await renderizarCarrinho();

    expect(texto).toContain(
      "Esta loja ainda está se preparando para receber pedidos pelo site.",
    );
    expect(texto).not.toContain("Comprar como Convidado");
    expect(texto).not.toContain("Continuar como Convidado");
    expect(texto).toContain("Entrar na conta");
  });

  it("CONTROLE — a mesma loja nova com o pagamento pelo app ligado: continua dizendo que é preciso entrar na conta", async () => {
    pagamentoOnline = true;
    configDaLoja = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["pix", "card", "cash"],
      pagamentoNaEntregaLiberado: false,
    };
    const texto = await renderizarCarrinho();

    expect(texto).toContain("Entre para finalizar");
    expect(texto).toContain("o pagamento é feito pelo app");
    expect(texto).not.toContain("se preparando");
  });
});
