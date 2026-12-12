// @vitest-environment jsdom
//
// Achado 4 — primeira compra logada sem endereço salvo: com um CEP de 8 dígitos
// já preenchido (`ikcous_last_shipping_cep`, rascunho de visitante ou digitado
// em `#checkout-cep-conta`), a calculadora cota e auto-seleciona a entrega
// (`!ehRetirada`). A barra fixa inferior mostrava Total fechado com "Finalizar
// Pedido" desabilitado e NENHUMA explicação (o único aviso ficava no cartão
// recolhido no topo).
//
// Contrato provado aqui:
//   1. conta nova (0 endereços, nome e WhatsApp preenchidos) + CEP de 8 dígitos
//      com entrega auto-selecionada: o Total fecha, o botão "Finalizar Pedido"
//      segue desabilitado e a barra fixa mostra a pendência
//      "Cadastre um endereço de entrega para finalizar";
//   2. tocar na pendência da barra abre "Seus dados e entrega" e leva o foco
//      ao botão "Novo" (`#checkout-novo-endereco`);
//   3. trocar para "Retirar na loja" remove a pendência e acende o botão;
//      voltar para "Entrega local" apaga o botão e devolve a pendência;
//   4. falha na leitura dos endereços (`erroAoCarregar: true`) mostra na barra
//      "Não carregamos seus endereços para finalizar" (nunca pede cadastro em
//      duplicata); enquanto carrega (`loading: true`), a barra não pisca;
//   5. controle: conta COM endereço salvo não mostra pendência e habilita o
//      Finalizar.
import type { Address, CartItem, Product, ShippingOption } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const { estadoEnderecos, invoke, espelho, inicial } = vi.hoisted(() => ({
  estadoEnderecos: {
    lista: [] as Address[],
    leituraConfirma: true,
    erroAoCarregar: false,
    loading: false,
  },
  invoke: vi.fn(),
  espelho: {
    selecionada: null as ShippingOption | null,
    shippingCep: null as string | null,
  },
  inicial: {
    selecionada: null as ShippingOption | null,
    shippingCep: null as string | null,
  },
}));

const PRODUTO: Product = {
  id: "prod-1",
  name: "Blusa Teste",
  description: "",
  price: 128.25,
  images: [],
  category: "Roupas",
  stock: 50,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date(0).toISOString(),
};
const CARRINHO: CartItem[] = [{ product: PRODUTO, quantity: 2 }];

const CASA: Address = {
  id: "end-casa",
  user_id: "user-1",
  name: "Casa",
  recipient_name: "Cliente Teste",
  cep: "38500-000",
  street: "Rua Principal",
  number: "100",
  complement: "",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "",
  is_default: true,
};

const LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega local",
  price: 5,
  deliveryDays: 1,
  provider: "local",
};
const RETIRADA: ShippingOption = {
  id: "store-pickup",
  name: "Retirar na loja",
  price: 0,
  deliveryDays: 0,
  provider: "pickup",
  pickupAddress: "Rua Fictícia de Teste, 100 — Centro",
};

const USUARIA = { id: "user-1", user_metadata: { name: "Cliente Teste" } };
const PERFIL = {
  id: "user-1",
  full_name: "Cliente Teste",
  whatsapp: "34999999999",
};

vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => false,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "national",
      originCep: "38500-000",
      localDeliveryFee: 5,
      enableCoupons: false,
      formasPagamentoEntrega: ["pix", "card", "cash"],
    },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: estadoEnderecos.lista,
    erroAoCarregar: estadoEnderecos.erroAoCarregar,
    loading: estadoEnderecos.loading,
    fetchAddresses: async (opcoes?: {
      aoLer?: (enderecos: Address[]) => void;
    }) => {
      if (estadoEnderecos.leituraConfirma) {
        opcoes?.aoLer?.(estadoEnderecos.lista);
      }
    },
    addAddress: vi.fn(),
    updateAddress: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: USUARIA,
    profile: PERFIL,
    loading: false,
  }),
}));

vi.mock("@/hooks/useCart", async () => {
  const { useEffect, useState } = await import("react");
  function useCartComEstado() {
    const [selecionada, setSelecionada] = useState<ShippingOption | null>(
      inicial.selecionada,
    );
    const [shippingCep, setShippingCep] = useState<string | null>(
      inicial.shippingCep,
    );
    const [enderecoSelecionadoId, setEnderecoSelecionadoId] = useState<
      string | null
    >(null);
    useEffect(() => {
      espelho.selecionada = selecionada;
      espelho.shippingCep = shippingCep;
    }, [selecionada, shippingCep]);
    return {
      cart: CARRINHO,
      cartTotal: 256.5,
      shippingFee: selecionada?.price ?? 0,
      freteIndefinido: !selecionada,
      freteGratis: false,
      clearCart: vi.fn(),
      addToCart: vi.fn(),
      selectedShippingOption: selecionada,
      shippingCep,
      enderecoSelecionadoId,
      setEnderecoSelecionadoId,
      setSelectedShippingOption: setSelecionada,
      setShippingCep,
    };
  }
  return { useCart: useCartComEstado };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder: vi.fn(), updateOrderStatus: vi.fn() }),
}));
vi.mock("@/hooks/useEconomiaDoFreteExibida", () => ({
  useEconomiaDoFreteExibida: () => 0,
}));
vi.mock("@/hooks/useDeferredRender", () => ({
  useDeferredRender: () => true,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
  },
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SELETOR_PENDENCIA = "[data-testid='checkout-pendencia-identificacao']";

describe("CheckoutView — barra fixa explica falta de endereço da conta logada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  async function drenar() {
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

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
    await drenar();
  }

  function botaoFinalizar(): HTMLButtonElement {
    return document.querySelector(
      'button[aria-label="Finalizar pedido"]',
    ) as HTMLButtonElement;
  }

  function barraFixa(): HTMLElement {
    return botaoFinalizar().closest(".bottom-docked-navigation") as HTMLElement;
  }

  function botaoPendenciaDaBarra(): HTMLButtonElement | null {
    return barraFixa().querySelector(
      SELETOR_PENDENCIA,
    ) as HTMLButtonElement | null;
  }

  function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
    return [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    ) as HTMLButtonElement | undefined;
  }

  function botaoTrocarFrete(): HTMLButtonElement | undefined {
    const secao = document.querySelector(
      'section[aria-label="Entrega e frete"]',
    );
    return [...(secao?.querySelectorAll("button") ?? [])].find((b) =>
      b.textContent?.includes("Trocar"),
    ) as HTMLButtonElement | undefined;
  }

  async function clicar(el: HTMLElement | null | undefined) {
    expect(el, "elemento clicável deveria existir").toBeTruthy();
    await act(async () => {
      el?.click();
    });
    await drenar();
  }

  async function digitar(id: string, valor: string) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    expect(el, `campo #${id} deveria existir`).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(el, valor);
      el?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await drenar();
  }

  beforeEach(() => {
    estadoEnderecos.lista = [];
    estadoEnderecos.leituraConfirma = true;
    estadoEnderecos.erroAoCarregar = false;
    estadoEnderecos.loading = false;
    espelho.selecionada = null;
    espelho.shippingCep = null;
    inicial.selecionada = null;
    inicial.shippingCep = null;
    invoke.mockReset();
    invoke.mockImplementation(
      (_nome: string, opts: { body: { cep: string } }) =>
        Promise.resolve({
          data: {
            options: opts.body.cep === "38500000" ? [LOCAL, RETIRADA] : [],
            cotacaoIncompleta: false,
          },
          error: null,
        }),
    );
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
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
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
  });

  it("conta nova (0 endereços) com CEP já preenchido e entrega auto-selecionada: mostra Total fechado, explica o botão apagado na barra e leva o foco a Novo", async () => {
    armazem.set("ikcous_last_shipping_cep", "38500-000");

    await montar();

    expect(espelho.selecionada?.id).toBe("local-delivery");
    expect(barraFixa().textContent).toContain("R$ 261,50");
    expect(barraFixa().textContent).not.toContain("a calcular");
    expect(botaoFinalizar().disabled).toBe(true);

    const pendencia = botaoPendenciaDaBarra();
    expect(pendencia).not.toBeNull();
    expect(pendencia?.textContent).toContain(
      "Cadastre um endereço de entrega para finalizar",
    );

    // Seção começa recolhida; tocar na pendência da barra abre a seção e foca "Novo".
    expect(document.getElementById("secao-dados-e-entrega")?.hidden).toBe(true);
    await clicar(pendencia);
    expect(document.getElementById("secao-dados-e-entrega")?.hidden).toBe(
      false,
    );
    expect(document.activeElement?.id).toBe("checkout-novo-endereco");
  });

  it("trocar para Retirar na loja limpa o aviso da barra e acende o Finalizar; voltar para Entrega devolve o aviso", async () => {
    armazem.set("ikcous_last_shipping_cep", "38500-000");
    await montar();
    expect(botaoFinalizar().disabled).toBe(true);
    expect(botaoPendenciaDaBarra()?.textContent).toContain(
      "Cadastre um endereço de entrega para finalizar",
    );

    await clicar(botaoTrocarFrete());
    await clicar(botaoPorTexto("Retirar na loja"));
    expect(espelho.selecionada?.id).toBe("store-pickup");
    expect(botaoPendenciaDaBarra()).toBeNull();
    expect(botaoFinalizar().disabled).toBe(false);

    await clicar(botaoTrocarFrete());
    await clicar(botaoPorTexto("Entrega local"));
    expect(espelho.selecionada?.id).toBe("local-delivery");
    expect(botaoFinalizar().disabled).toBe(true);
    expect(botaoPendenciaDaBarra()?.textContent).toContain(
      "Cadastre um endereço de entrega para finalizar",
    );
  });

  it("CEP digitado em #checkout-cep-conta: sem destino não mostra linha na barra; ao cotar entrega passa a explicar na barra", async () => {
    await montar();
    // Sem CEP e sem frete: a barra continua limpa (sem engordar).
    expect(botaoPendenciaDaBarra()).toBeNull();

    await digitar("checkout-cep-conta", "38500000");
    expect(espelho.selecionada?.id).toBe("local-delivery");
    expect(botaoFinalizar().disabled).toBe(true);
    expect(botaoPendenciaDaBarra()?.textContent).toContain(
      "Cadastre um endereço de entrega para finalizar",
    );
  });

  it("falha ao carregar endereços com entrega selecionada: avisa a falha na barra sem pedir cadastro em duplicata", async () => {
    estadoEnderecos.leituraConfirma = false;
    estadoEnderecos.erroAoCarregar = true;
    inicial.selecionada = LOCAL;
    inicial.shippingCep = "38500-000";

    await montar();

    expect(botaoFinalizar().disabled).toBe(true);
    const pendencia = botaoPendenciaDaBarra();
    expect(pendencia).not.toBeNull();
    expect(pendencia?.textContent).toContain(
      "Não carregamos seus endereços para finalizar",
    );
    expect(pendencia?.textContent).not.toContain(
      "Cadastre um endereço de entrega",
    );

    await clicar(pendencia);
    expect(document.getElementById("secao-dados-e-entrega")?.hidden).toBe(
      false,
    );
  });

  it("enquanto a leitura dos endereços está em curso (loading), a barra não pisca pedido de cadastro", async () => {
    estadoEnderecos.leituraConfirma = false;
    estadoEnderecos.loading = true;
    inicial.selecionada = LOCAL;
    inicial.shippingCep = "38500-000";

    await montar();

    expect(botaoFinalizar().disabled).toBe(true);
    expect(botaoPendenciaDaBarra()).toBeNull();
  });

  it("controle — conta com endereço salvo: sem pendência na barra e Finalizar habilitado", async () => {
    estadoEnderecos.lista = [CASA];

    await montar();

    expect(espelho.selecionada?.id).toBe("local-delivery");
    expect(botaoPendenciaDaBarra()).toBeNull();
    expect(botaoFinalizar().disabled).toBe(false);
  });

  it("o botão de pendência da barra tem área de toque mínima (min-h-11 e py-2)", async () => {
    armazem.set("ikcous_last_shipping_cep", "38500-000");

    await montar();

    const pendencia = botaoPendenciaDaBarra();
    expect(pendencia).not.toBeNull();
    expect(pendencia?.classList.contains("min-h-11")).toBe(true);
    expect(pendencia?.classList.contains("py-2")).toBe(true);
  });
});
