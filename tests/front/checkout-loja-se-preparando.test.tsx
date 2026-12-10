// @vitest-environment jsdom
//
// A LOJA NOVA SEM NENHUMA FORMA DE PAGAMENTO CONFIRMADA (lote 746, 29/11/2026).
//
// A loja nova nasce com o pagamento pelo app desligado e, pela migration
// 20261655000000, só oferece pagamento NA ENTREGA depois de confirmar
// (`formasNaEntregaOferecidas` devolve [] enquanto isso). Nesse estado
// ("nem online nem na entrega") o checkout tratava a loja como a que só vende
// pelo app: dizia ao convidado "Para comprar nesta loja, entre na sua conta — o
// pagamento é feito pelo app" — e, depois do login, a lista de pagamento vinha
// vazia com "Esta forma de pagamento não está disponível — escolha outra na
// lista acima". Um caminho sem saída. O "Comprar agora" chega aqui sem passar
// pelo aviso do carrinho, então o checkout tem de dizer o mesmo que o carrinho.
//
// O que este arquivo prova, com o CheckoutView REAL (só as fontes externas de
// dado são dublê — andaime de checkout-convidado-loja-so-pelo-app.test.tsx):
//   1. convidado e cliente logada leem a frase "se preparando" no lugar do
//      grupo de pagamento, e o Finalizar fica desligado;
//   2. com WhatsApp, o aviso oferece o pedido por lá;
//   3. CONTROLES que não podem mudar: com o pagamento pelo app ligado o
//      convidado continua sendo mandado entrar na conta; com o pagamento na
//      entrega liberado a lista aparece normal.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const FRASE =
  "Esta loja ainda está se preparando para receber pedidos pelo site.";
const AVISO_DE_LOGIN =
  "Para comprar nesta loja, entre na sua conta — o pagamento é feito pelo app";

const { estado } = vi.hoisted(() => ({
  estado: {
    pagamentoOnline: false,
    user: null as { id: string; email: string } | null,
    config: {} as Record<string, unknown>,
  },
}));

function lojaNova(extra: Record<string, unknown> = {}) {
  return {
    shippingCoverage: "local",
    originCep: "38500-000",
    enableCoupons: false,
    formasPagamentoEntrega: ["pix", "card", "cash"],
    // A loja nova: o pagamento na entrega ainda não foi confirmado.
    pagamentoNaEntregaLiberado: false,
    ...extra,
  };
}

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: estado.config, isLoaded: true }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: [],
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: estado.user, profile: null, loading: false }),
}));

const carrinho = [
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
      createdAt: "2026-11-29T00:00:00.000Z",
    },
    quantity: 1,
  },
];
// Entrega local escolhida: o frete não é o motivo de nenhuma trava aqui.
const entregaLocal = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 0,
  deliveryDays: 1,
  provider: "local",
};
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: carrinho,
      cartTotal: 100,
      shippingFee: 0,
      freteIndefinido: false,
      clearCart: vi.fn(),
      addToCart: vi.fn(),
      selectedShippingOption: entregaLocal,
      shippingCep: "38500-000",
    })),
  };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder: vi.fn() }),
}));

vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return { useConfigDoCartao: () => estadoPronto(null) };
});

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => estado.pagamentoOnline,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

vi.mock("@/components/checkout/PagamentoOnline", () => ({
  PagamentoOnline: () => <div data-testid="pagamento-online-brick" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function textoDaTela(): string {
  return (document.body.textContent ?? "").replace(/\u00A0/g, " ");
}

function botaoPorTexto(trecho: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(trecho),
  ) as HTMLButtonElement | undefined;
}

describe("CheckoutView — loja nova sem nenhuma forma de pagamento confirmada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.pagamentoOnline = false;
    estado.user = null;
    estado.config = lojaNova();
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
      "fetch",
      vi.fn(() => new Promise(() => {})),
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    // A barra do "Finalizar Pedido" desenha com atraso proposital
    // (useDeferredRender) — microtarefas não bastam.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 900));
    });
  }

  it("convidado: lê que a loja está se preparando, nunca que deve entrar na conta para pagar pelo app; o Finalizar fica desligado", async () => {
    await montar();

    const texto = textoDaTela();
    expect(texto).toContain(FRASE);
    expect(texto).not.toContain(AVISO_DE_LOGIN);
    expect(texto).not.toContain("escolha outra na lista acima");
    expect(texto).not.toContain("Pix na Entrega");
    expect(
      document.querySelector(
        '[role="radiogroup"][aria-label="Meio de pagamento"]',
      ),
    ).toBeNull();
    expect(botaoPorTexto("Finalizar Pedido")?.disabled).toBe(true);
  });

  it("cliente logada: a mesma frase no lugar da lista vazia, sem 'escolha outra na lista acima'; o Finalizar fica desligado", async () => {
    estado.user = { id: "user-1", email: "cliente@exemplo.com" };
    await montar();

    const texto = textoDaTela();
    expect(texto).toContain(FRASE);
    expect(texto).not.toContain("escolha outra na lista acima");
    expect(texto).not.toContain(AVISO_DE_LOGIN);
    expect(botaoPorTexto("Finalizar Pedido")?.disabled).toBe(true);
  });

  it("com WhatsApp cadastrado, o aviso oferece o pedido por lá com os itens já escritos", async () => {
    estado.config = lojaNova({ whatsappNumber: "(34) 99999-0000" });
    const abrir = vi.spyOn(globalThis, "open").mockImplementation(() => null);
    await montar();

    const botao = botaoPorTexto("Pedir pelo WhatsApp");
    expect(botao).toBeDefined();
    act(() => {
      botao?.click();
    });
    expect(abrir).toHaveBeenCalledTimes(1);
    const url = String(abrir.mock.calls[0]?.[0]);
    expect(url.startsWith("https://wa.me/5534999990000?text=")).toBe(true);
    expect(decodeURIComponent(url.split("text=")[1] ?? "")).toContain(
      "- 1x Produto Teste",
    );
  });

  it("CONTROLE — pagamento pelo app ligado, convidado: continua sendo mandado entrar na conta, sem a frase 'se preparando'", async () => {
    estado.pagamentoOnline = true;
    await montar();

    const texto = textoDaTela();
    expect(texto).toContain(AVISO_DE_LOGIN);
    expect(texto).not.toContain(FRASE);
  });

  it("CONTROLE — pagamento na entrega liberado, app desligado: a lista aparece normal, sem a frase 'se preparando'", async () => {
    estado.config = lojaNova({ pagamentoNaEntregaLiberado: true });
    await montar();

    const texto = textoDaTela();
    expect(texto).toContain("Pix na Entrega");
    expect(texto).toContain("Dinheiro na Entrega");
    expect(texto).not.toContain(FRASE);
    expect(texto).not.toContain(AVISO_DE_LOGIN);
    expect(
      document.querySelector(
        '[data-testid="checkout-barra-loja-se-preparando"]',
      ),
    ).toBeNull();
    expect(
      document.querySelector('[data-testid="checkout-pendencia-identificacao"]')
        ?.textContent,
    ).toContain("Informe seu nome");
  });

  it("rodapé do checkout com loja em preparo: não manda preencher nome/WhatsApp e mostra o aviso perto do botão travado", async () => {
    await montar();

    const botao = botaoPorTexto("Finalizar Pedido");
    expect(botao?.disabled).toBe(true);
    expect(
      document.querySelector(
        '[data-testid="checkout-pendencia-identificacao"]',
      ),
    ).toBeNull();
    const rodape = botao?.parentElement?.parentElement?.textContent ?? "";
    expect(rodape).not.toContain("Informe seu nome");
    expect(rodape).not.toContain("Informe seu WhatsApp");

    const avisoNoRodape = document.querySelector(
      '[data-testid="checkout-barra-loja-se-preparando"]',
    );
    expect(avisoNoRodape?.textContent).toContain(FRASE);
    // Perto do botão travado: mesmo contêiner imediato do rodapé.
    expect(botao?.parentElement?.parentElement?.contains(avisoNoRodape)).toBe(
      true,
    );
  });
});
