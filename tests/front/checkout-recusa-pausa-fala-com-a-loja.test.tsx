// @vitest-environment jsdom

import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { concluirBuscaDeCepSemEndereco } from "./duble-busca-de-cep";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const { estado, produto } = vi.hoisted(() => {
  const produto = {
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
  };
  return {
    produto,
    estado: {
      cart: [{ product: produto, quantity: 1 }] as unknown[],
      cartTotal: 100,
      config: {
        shippingCoverage: "local",
        originCep: "38500-000",
        localCepRange: "01310-100",
        enableCoupons: false,
        whatsappNumber: "(11) 99999-8888",
      } as Record<string, unknown>,
    },
  };
});

const createOrder = vi.fn();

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
      addresses: [],
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, profile: null, loading: false }),
}));
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: estado.cart,
      cartTotal: estado.cartTotal,
      shippingFee: 0,
      clearCart: vi.fn(),
      removeFromCart: vi.fn(),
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
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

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
    (b.textContent ?? "").includes(texto),
  );
}

async function preencherEClicarFinalizar() {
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
  await act(async () => {
    botaoPorTexto("Finalizar Pedido")!.click();
    await esperarMicrotarefas();
    await esperarMicrotarefas();
  });
}

describe("Item 5 — CheckoutView oferece 'Falar com a loja' na recusa aguardar_a_loja quando há WhatsApp", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  async function montar() {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView onNavigate={vi.fn()} onSetBackOverride={vi.fn()} />,
      );
    });
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    createOrder.mockReset();
    estado.cart = [{ product: produto, quantity: 1 }];
    estado.cartTotal = 100;
    estado.config = {
      shippingCoverage: "local",
      originCep: "38500-000",
      localCepRange: "01310-100",
      enableCoupons: false,
      whatsappNumber: "(11) 99999-8888",
    };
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

  it.each([
    "A loja está em manutenção. Tente de novo mais tarde.",
    "Esta loja não está aceitando pedidos agora.",
  ])(
    "com WhatsApp válido na recusa '%s' oferece 'Falar com a loja' e abre o wa.me",
    async (mensagemDoBanco) => {
      const abrir = vi.fn();
      vi.spyOn(globalThis, "open").mockImplementation(
        abrir as unknown as typeof globalThis.open,
      );
      createOrder.mockRejectedValueOnce({
        code: "P0001",
        message: mensagemDoBanco,
      });

      await montar();
      await preencherEClicarFinalizar();

      expect(
        document.body.querySelector('button[data-acao="aguardar_a_loja"]'),
      ).not.toBeNull();
      const botaoWhatsapp = botaoPorTexto("Falar com a loja");
      expect(botaoWhatsapp).toBeDefined();

      await act(async () => {
        botaoWhatsapp?.click();
      });

      expect(abrir).toHaveBeenCalledTimes(1);
      const [url, alvo, janela] = abrir.mock.calls[0] as [
        string,
        string,
        string,
      ];
      expect(url.startsWith("https://wa.me/5511999998888?text=")).toBe(true);
      const texto = decodeURIComponent(url.split("?text=")[1] ?? "");
      expect(texto).not.toContain("#");
      expect(alvo).toBe("_blank");
      expect(janela).toBe("noopener,noreferrer");
    },
  );

  it.each(["", "(00) 99999-8888"])(
    "sem WhatsApp válido ('%s') na recusa aguardar_a_loja não mostra 'Falar com a loja'",
    async (numero) => {
      estado.config.whatsappNumber = numero;
      createOrder.mockRejectedValueOnce({
        code: "P0001",
        message: "Esta loja não está aceitando pedidos agora.",
      });

      await montar();
      await preencherEClicarFinalizar();

      expect(
        document.body.querySelector('button[data-acao="aguardar_a_loja"]'),
      ).not.toBeNull();
      expect(botaoPorTexto("Falar com a loja")).toBeUndefined();
    },
  );
});
