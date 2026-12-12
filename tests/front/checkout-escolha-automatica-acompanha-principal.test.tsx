// @vitest-environment jsdom
//
// Lote 338 (item A) — escolha AUTOMÁTICA de endereço acompanha a troca do
// endereço principal; escolha EXPLÍCITA da cliente (botão "Trocar") sobrevive;
// `clearCart` zera frete e CEP mas não mexe no endereço escolhido nem na origem.
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import { enderecoDeEntregaEfetivo } from "@/lib/endereco-de-entrega";
import type { Address, CartItem, Product, ShippingOption } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const { createOrder, mockConfig, lista, usuaria } = vi.hoisted(() => ({
  createOrder: vi.fn(),
  mockConfig: {
    shippingCoverage: "national" as "national" | "local",
    originCep: "38500-000",
    localCepRange: undefined as string | undefined,
    localDeliveryFee: 12.9 as number | undefined,
    freeShippingMin: 0,
    enableCoupons: false as boolean | undefined,
    formasPagamentoEntrega: ["pix", "card", "cash"] as string[],
  },
  lista: {
    atual: [] as Address[],
    carregando: false,
  },
  usuaria: { id: "user-1" },
}));

const LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 0,
  deliveryDays: 1,
  provider: "local",
};

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => false,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/components/checkout/PagamentoOnline", () => ({
  PagamentoOnline: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: mockConfig, isLoaded: true }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: lista.atual,
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: lista.carregando,
    }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuaria, profile: null, loading: false }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder, updateOrderStatus: vi.fn() }),
}));

vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { ESTADO_PRONTO_SEM_CARTAO } = await import(
    "./duble-use-config-do-cartao"
  );
  return { useConfigDoCartao: () => ESTADO_PRONTO_SEM_CARTAO };
});

vi.mock("@/lib/supabase", () => {
  const canal = { on: () => canal, subscribe: () => canal };
  const vazio = async () => ({ data: [], error: null });
  const consulta = {
    eq: vazio,
    in: () => ({ order: () => ({ range: vazio }) }),
  };
  return {
    supabase: {
      from: () => ({ select: () => consulta }),
      auth: {
        getSession: async () => ({
          data: { session: { user: usuaria } },
          error: null,
        }),
        onAuthStateChange: () => ({
          data: { subscription: { unsubscribe: () => {} } },
        }),
      },
      rpc: async () => ({ data: null, error: null }),
      functions: { invoke: vi.fn(async () => ({ data: {}, error: null })) },
      channel: () => canal,
      removeChannel: async () => {},
    },
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function endereco(
  id: string,
  name: string,
  cep: string,
  principal: boolean,
): Address {
  return {
    id,
    user_id: "user-1",
    name,
    recipient_name: "Cliente Teste",
    cep,
    street: `Rua ${name}`,
    number: "10",
    neighborhood: "Centro",
    city: "São Paulo",
    state: "SP",
    is_default: principal,
  };
}

const PRODUTO: Product = {
  id: "prod-1",
  name: "Camiseta",
  description: "",
  price: 80,
  images: [],
  category: "geral",
  stock: 10,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date(0).toISOString(),
};
const CART: CartItem[] = [{ product: PRODUTO, quantity: 1 }];

type ContextoDoCarrinho = ReturnType<typeof useCartContext>;

async function esperar(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function botaoFinalizar() {
  return [...document.body.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === "Finalizar pedido",
  ) as HTMLButtonElement | undefined;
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

describe("enderecoDeEntregaEfetivo — escolha automática cede ao novo principal", () => {
  const endA = endereco("addr-a", "Casa A", "01310-100", false);
  const endB = endereco("addr-b", "Casa B", "38500-000", true);

  it("escolha automática (false) cede quando outro endereço vira o principal", () => {
    expect(enderecoDeEntregaEfetivo([endA, endB], "addr-a", false)).toBe(endB);
  });

  it("escolha explícita da cliente (true) vence o novo principal enquanto existir", () => {
    expect(enderecoDeEntregaEfetivo([endA, endB], "addr-a", true)).toBe(endA);
  });

  it("sem origem informada (undefined), preserva o comportamento anterior", () => {
    expect(enderecoDeEntregaEfetivo([endA, endB], "addr-a")).toBe(endA);
  });
});

describe("CheckoutView + CartProvider — escolha automática acompanha a troca do principal", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let slotDoHeader: HTMLDivElement;
  let contextoAtual: ContextoDoCarrinho;

  function Sonda() {
    const contexto = useCartContext();
    useEffect(() => {
      contextoAtual = contexto;
    }, [contexto]);
    return null;
  }

  // O CartProvider faz a sua leitura de abertura da conta (e zera o endereço
  // escolhido ao assumir a conta) quando monta. No app isso acontece muito
  // antes de a cliente chegar ao checkout; aqui o provedor sobe sozinho e
  // assenta antes de o checkout montar, para o teste medir só o checkout.
  const subirOProvedor = async () => {
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda />
        </CartProvider>,
      );
    });
    await esperar(60);
  };

  const desenhar = async (chaveDaCompra: number) => {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda />
          <CheckoutView
            key={chaveDaCompra}
            cart={CART}
            subtotal={80}
            shipping={0}
            total={80}
            onNavigate={onNavigate}
            onSetBackOverride={onSetBackOverride}
          />
        </CartProvider>,
      );
    });
  };

  const botaoTrocar = () =>
    hospedeiro.querySelector<HTMLButtonElement>("#resumo-trocar-endereco");

  const cartaoDoEndereco = (nome: string) =>
    [...hospedeiro.querySelectorAll<HTMLElement>('[role="button"]')].find((c) =>
      c.textContent?.includes(nome),
    );

  const finalizar = async () => {
    await act(async () => {
      digitar("checkout-name", "Cliente Teste");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      digitar("checkout-tel", "34999999999");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(botaoFinalizar()!.disabled).toBe(false);
    await act(async () => {
      botaoFinalizar()!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  beforeEach(async () => {
    lista.atual = [];
    lista.carregando = false;
    vi.spyOn(console, "log").mockImplementation(() => {});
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
    createOrder.mockResolvedValue({ id: "ped-1", totalAmount: 80 });
    onNavigate.mockClear();
    onSetBackOverride.mockClear();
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
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
      },
    );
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

  it("escolha automática em A → clearCart → principal vira B → próxima escolha é B", async () => {
    lista.atual = [endereco("addr-a", "Casa A", "01310-100", true)];
    await subirOProvedor();
    await desenhar(1);
    await esperar(420);

    // O checkout assumiu o principal A sozinho (escolha automática).
    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(false);

    // clearCart zera frete e CEP, mas não mexe no endereço nem na origem.
    await act(async () => {
      contextoAtual.setSelectedShippingOption(LOCAL, "cliente");
      contextoAtual.setShippingCep("01310-100");
    });
    await act(async () => {
      contextoAtual.clearCart({ silencioso: true });
    });
    expect(contextoAtual.selectedShippingOption).toBeNull();
    expect(contextoAtual.shippingCep).toBeNull();
    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(false);

    // Na mesma sessão do app, a cliente marca B como novo principal.
    lista.atual = [
      endereco("addr-b", "Casa B", "38500-000", true),
      endereco("addr-a", "Casa A", "01310-100", false),
    ];
    await desenhar(2);
    await esperar(420);

    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-b");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(false);
    expect(hospedeiro.textContent).toContain("Casa B");

    await act(async () => {
      contextoAtual.setSelectedShippingOption(LOCAL, "cliente");
    });
    await finalizar();

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder.mock.calls[0][0].addressId).toBe("addr-b");
  });

  it("escolha explícita em A (botão Trocar) → clearCart → principal vira B → continua em A", async () => {
    lista.atual = [
      endereco("addr-p", "Principal Inicial", "30100-000", true),
      endereco("addr-a", "Casa A", "01310-100", false),
    ];
    await subirOProvedor();
    await desenhar(1);
    await esperar(420);

    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-p");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(false);

    // Cliente abre "Trocar" e escolhe explicitamente Casa A.
    expect(botaoTrocar()).toBeTruthy();
    await act(async () => {
      botaoTrocar()!.click();
    });
    const cartaoA = cartaoDoEndereco("Casa A");
    expect(cartaoA).toBeDefined();
    await act(async () => {
      cartaoA!.click();
    });

    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(true);

    // clearCart limpa frete e CEP, mas preserva a escolha explícita em A.
    await act(async () => {
      contextoAtual.setSelectedShippingOption(LOCAL, "cliente");
      contextoAtual.setShippingCep("01310-100");
    });
    await act(async () => {
      contextoAtual.clearCart({ silencioso: true });
    });
    expect(contextoAtual.selectedShippingOption).toBeNull();
    expect(contextoAtual.shippingCep).toBeNull();
    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(true);

    // Outro endereço (B) vira o principal da conta.
    lista.atual = [
      endereco("addr-b", "Casa B", "38500-000", true),
      endereco("addr-a", "Casa A", "01310-100", false),
    ];
    await desenhar(2);
    await esperar(420);

    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(true);
    expect(hospedeiro.textContent).toContain("Casa A");

    await act(async () => {
      contextoAtual.setSelectedShippingOption(LOCAL, "cliente");
    });
    await finalizar();

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder.mock.calls[0][0].addressId).toBe("addr-a");
  });

  it("tocar no mesmo endereço A pelo botão Trocar promove escolha automática para explícita", async () => {
    lista.atual = [
      endereco("addr-a", "Casa A", "01310-100", true),
      endereco("addr-b", "Casa B", "38500-000", false),
    ];
    await subirOProvedor();
    await desenhar(1);
    await esperar(420);

    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(false);

    await act(async () => {
      botaoTrocar()!.click();
    });
    await act(async () => {
      cartaoDoEndereco("Casa A")!.click();
    });

    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(true);

    // clearCart e troca do principal para B: a escolha explícita em A fica.
    await act(async () => {
      contextoAtual.clearCart({ silencioso: true });
    });
    lista.atual = [
      endereco("addr-b", "Casa B", "38500-000", true),
      endereco("addr-a", "Casa A", "01310-100", false),
    ];
    await desenhar(2);
    await esperar(420);

    expect(contextoAtual.enderecoSelecionadoId).toBe("addr-a");
    expect(contextoAtual.enderecoEscolhidoPelaCliente).toBe(true);

    await act(async () => {
      contextoAtual.setSelectedShippingOption(LOCAL, "cliente");
    });
    await finalizar();

    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder.mock.calls[0][0].addressId).toBe("addr-a");
  });
});
