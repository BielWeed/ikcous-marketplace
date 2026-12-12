// @vitest-environment jsdom
//
// PREÇO E CUPOM MUDARAM JUNTOS AO FINALIZAR (lote 331): quando a lojista muda
// o preço do item E o cupom com o checkout aberto, a RPC recusa com "Os
// valores do pedido mudaram..." e informa no DETAIL o subtotal novo conferido
// no servidor. Revalidar o cupom aqui com o subtotal VELHO da tela causaria
// dois enganos:
//   1. cupom % novo (10% -> 20%) calculado sobre 100 em vez de 150 mostraria
//      desconto falso (R$ 20,00) / total falso (R$ 80,00) e trocaria
//      "Atualizar o carrinho" por "Tirar o cupom";
//   2. cupom com mínimo novo (120, ainda válido para 150) devolveria
//      `valid: false` sobre 100 e mandaria tirar um cupom ainda válido.
// Quando o subtotal conferido pelo servidor difere do subtotal da tela, a tela
// não revalida sobre o subtotal velho: mantém "Atualizar o carrinho" e deixa a
// revalidação para depois que o carrinho atualizar os preços.
import {
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import type { CartItem, Product, ShippingOption } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const createOrder = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();
const toastError = vi.fn();

const { mockConfig } = vi.hoisted(() => ({
  mockConfig: {
    shippingCoverage: "national" as "national" | "local",
    originCep: "38500-000",
    localCepRange: undefined as string | undefined,
    localDeliveryFee: 12.9 as number | undefined,
    freeShippingMin: 0.01,
    enableCoupons: true as boolean | undefined,
  },
}));

const { mockUseCartOverrides } = vi.hoisted(() => ({
  mockUseCartOverrides: {
    freteGratis: true,
    selectedShippingOption: {
      id: "local-delivery",
      name: "Entrega Local",
      price: 0,
      deliveryDays: 1,
      provider: "local",
    } as ShippingOption | null,
    freteIndefinido: false,
  },
}));

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: mockConfig, isLoaded: true }),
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
          cep: "01310-100",
          street: "Av Paulista",
          number: "1000",
          neighborhood: "Bela Vista",
          city: "São Paulo",
          state: "SP",
          is_default: true,
        },
      ],
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));

const { mockUser } = vi.hoisted(() => ({
  mockUser: { id: "user-1" },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mockUser,
    profile: null,
    loading: false,
  }),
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
      shippingCep: null,
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
      ...mockUseCartOverrides,
    })),
  };
});

type RespostaDoCupom = {
  valid: boolean;
  discount: number;
  message?: string;
  networkError?: boolean;
};

const { mockValidateCoupon } = vi.hoisted(() => ({
  mockValidateCoupon: vi.fn(),
}));
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: mockValidateCoupon }),
}));

vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: () => ({ createOrder, updateOrderStatus: vi.fn() }),
  };
});

vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    error: toastError,
    success: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const MENSAGEM_VALORES_MUDARAM =
  "Os valores do pedido mudaram. Atualize o carrinho e tente novamente.";

function recusaComSubtotalNoServidor(
  calculado: number,
  subtotalServidor: number,
  descontoServidor: number,
  fornecido: number,
) {
  return {
    code: "P0001",
    message: MENSAGEM_VALORES_MUDARAM,
    details: `Divergência de total. Calculado: ${calculado.toFixed(2)} (subtotal ${subtotalServidor.toFixed(2)} + frete 0.00 - desconto ${descontoServidor.toFixed(2)}), Fornecido: ${fornecido.toFixed(2)}. Autenticado: true. Opção de frete: local-delivery.`,
  };
}

function produto(overrides: Partial<Product> = {}): Product {
  return {
    id: overrides.id ?? "prod-1",
    name: overrides.name ?? "Produto Teste",
    description: "",
    price: overrides.price ?? 100,
    images: [],
    category: "geral",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

const CART: CartItem[] = [
  { product: produto({ name: "Jaqueta", price: 100 }), quantity: 1 },
];

async function esperar(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function localizarBotaoFinalizar() {
  return [...document.body.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === "Finalizar pedido",
  ) as HTMLButtonElement | undefined;
}

function propsDoReact(el: Element): { onClick?: () => void } {
  const entrada = Object.entries(el).find(([k]) =>
    k.startsWith("__reactProps$"),
  );
  return (entrada?.[1] ?? {}) as { onClick?: () => void };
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

function semearRascunhoComCupom(cupom: string | null) {
  salvarRascunhoDoCheckout(globalThis.sessionStorage, {
    ...rascunhoVazio(),
    cupom,
  });
}

let respostasPendentes: Array<(r: RespostaDoCupom) => void> = [];
function responderAConferencia(r: RespostaDoCupom) {
  const responder = respostasPendentes.shift();
  if (!responder) throw new Error("nenhuma conferência de cupom pendente");
  return act(async () => {
    responder(r);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function linhasDeDesconto(): string[] {
  return [...document.body.querySelectorAll('[aria-label^="Desconto de"]')].map(
    (el) => el.getAttribute("aria-label") ?? "",
  );
}

function painelDaRecusa(): HTMLElement | null {
  return (
    (document.body
      .querySelector("[data-acao]")
      ?.closest('[role="alert"]') as HTMLElement | null) ?? null
  );
}

describe("CheckoutView — preço e cupom mudaram juntos ao finalizar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let slotDoHeader: HTMLDivElement;

  const montar = async (subtotal = 100) => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    return (
      <CheckoutView
        cart={CART}
        subtotal={subtotal}
        shipping={0}
        total={subtotal}
        onNavigate={onNavigate}
        onSetBackOverride={onSetBackOverride}
      />
    );
  };

  const tocarEmFinalizar = async () => {
    const botao = localizarBotaoFinalizar()!;
    await act(async () => {
      propsDoReact(botao).onClick?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  /** Abre com o CUPOM10 conferido em 10% sobre R$ 100,00 (desconto R$ 10,00; total R$ 90,00). */
  const abrirComCupomConferido = async () => {
    semearRascunhoComCupom("CUPOM10");
    await act(async () => {
      raiz.render(await montar(100));
    });
    await esperar(420);
    await act(async () => {
      digitar("checkout-name", "Cliente Teste");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      digitar("checkout-tel", "34999999999");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await responderAConferencia({ valid: true, discount: 10 });
    expect(localizarBotaoFinalizar()!.disabled).toBe(false);
  };

  beforeEach(async () => {
    const { _limparCacheDeEconomiaDoFreteParaTeste } = await import(
      "@/hooks/useEconomiaDoFreteExibida"
    );
    _limparCacheDeEconomiaDoFreteParaTeste();
    const { HEADER_CENTER_SLOT_ID } = await import(
      "@/components/ui/custom/Header"
    );
    slotDoHeader = document.createElement("div");
    slotDoHeader.id = HEADER_CENTER_SLOT_ID;
    document.body.appendChild(slotDoHeader);
    createOrder.mockReset();
    createOrder.mockResolvedValue({ id: "ped-1" });
    onNavigate.mockClear();
    onSetBackOverride.mockClear();
    toastError.mockReset();
    respostasPendentes = [];
    mockValidateCoupon.mockReset();
    mockValidateCoupon.mockImplementation(
      () =>
        new Promise<RespostaDoCupom>((resolve) => {
          respostasPendentes.push(resolve);
        }),
    );
    globalThis.sessionStorage.clear();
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

  afterEach(async () => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    slotDoHeader.remove();
    const { _limparCacheDeEconomiaDoFreteParaTeste } = await import(
      "@/hooks/useEconomiaDoFreteExibida"
    );
    _limparCacheDeEconomiaDoFreteParaTeste();
    globalThis.sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("preço sobe de 100 para 150 e cupom de 10% vira 20%: não mostra desconto/total falsos sobre 100 e oferece Atualizar o carrinho", async () => {
    await abrirComCupomConferido();
    // Servidor recalculou com subtotal 150 e cupom 20% (desconto 30 -> total 120).
    createOrder.mockRejectedValueOnce(
      recusaComSubtotalNoServidor(120, 150, 30, 90),
    );
    // Se a tela revalidasse com o subtotal velho (100), o cupom de 20%
    // devolveria desconto falso de R$ 20,00 (total R$ 80,00).
    mockValidateCoupon.mockResolvedValueOnce({ valid: true, discount: 20 });

    await tocarEmFinalizar();

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder.mock.calls[0][0].totalAmount).toBe(90);
    // Não revalidou contra o subtotal velho (100).
    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);

    const painel = painelDaRecusa();
    expect(painel).not.toBeNull();
    expect(painel?.textContent).toContain(MENSAGEM_VALORES_MUDARAM);
    expect(painel?.textContent).not.toContain("O cupom CUPOM10 mudou");
    const botaoAcao = painel?.querySelector("[data-acao]");
    expect(botaoAcao?.getAttribute("data-acao")).toBe("reconferir_carrinho");
    expect(botaoAcao?.textContent).toContain("Atualizar o carrinho");

    // Não sobrescreveu o cupom com R$ 20,00 nem exibiu total falso de R$ 80,00.
    expect(linhasDeDesconto().length).toBeGreaterThan(0);
    for (const linha of linhasDeDesconto()) {
      expect(linha).toMatch(/R\$\s10,00/);
      expect(linha).not.toMatch(/R\$\s20,00/);
    }
    expect(document.body.textContent).toMatch(/R\$\s90,00/);
    expect(document.body.textContent).not.toMatch(/R\$\s80,00/);
  });

  it("preço sobe para 150 e mínimo do cupom sobe para 120 (válido para 150): não manda tirar o cupom", async () => {
    await abrirComCupomConferido();
    // Servidor recalculou com subtotal 150 e cupom 10% (válido porque 150 >= 120).
    createOrder.mockRejectedValueOnce(
      recusaComSubtotalNoServidor(135, 150, 15, 90),
    );
    // Se a tela revalidasse com o subtotal velho (100 < 120), o cupom pareceria inválido.
    mockValidateCoupon.mockResolvedValueOnce({
      valid: false,
      discount: 0,
      message: "Pedido mínimo de R$ 120,00 para este cupom.",
    });

    await tocarEmFinalizar();

    expect(mockValidateCoupon).toHaveBeenCalledTimes(1);

    const painel = painelDaRecusa();
    expect(painel).not.toBeNull();
    expect(painel?.textContent).toContain(MENSAGEM_VALORES_MUDARAM);
    expect(painel?.textContent).not.toContain("não vale mais");
    expect(painel?.textContent).not.toContain("Tirar o cupom");
    const botaoAcao = painel?.querySelector("[data-acao]");
    expect(botaoAcao?.getAttribute("data-acao")).toBe("reconferir_carrinho");
    expect(botaoAcao?.textContent).toContain("Atualizar o carrinho");

    const ultimoToast = String(toastError.mock.calls.at(-1)?.[0] ?? "");
    expect(ultimoToast).not.toContain("não vale mais");
    expect(ultimoToast).toContain(MENSAGEM_VALORES_MUDARAM);

    // O cupom continua aplicado na tela para ser revalidado após atualizar o carrinho.
    expect(linhasDeDesconto().length).toBeGreaterThan(0);
    for (const linha of linhasDeDesconto()) {
      expect(linha).toMatch(/R\$\s10,00/);
    }
  });

  it("controle — subtotal conferido igual ao da tela (só o cupom mudou): mantém a revalidação e a atualização do desconto", async () => {
    await abrirComCupomConferido();
    // Subtotal no servidor segue 100; só o cupom mudou (10% -> 20%, desconto 20, total 80).
    createOrder.mockRejectedValueOnce(
      recusaComSubtotalNoServidor(80, 100, 20, 90),
    );
    mockValidateCoupon.mockResolvedValueOnce({ valid: true, discount: 20 });

    await tocarEmFinalizar();

    expect(mockValidateCoupon).toHaveBeenCalledTimes(2);
    expect(mockValidateCoupon).toHaveBeenLastCalledWith("CUPOM10", 100);

    const painel = painelDaRecusa();
    expect(painel?.textContent).toContain(
      "O cupom CUPOM10 mudou enquanto você finalizava",
    );
    expect(painel?.textContent).toMatch(/R\$\s20,00/);
    expect(
      painel?.querySelector("[data-acao]")?.getAttribute("data-acao"),
    ).toBe("remover_cupom");
    expect(document.body.textContent).toMatch(/R\$\s80,00/);
  });
});
