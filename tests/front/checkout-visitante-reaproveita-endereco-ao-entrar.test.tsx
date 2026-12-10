// @vitest-environment jsdom
//
// Achado 3 — visitante digita o endereço no checkout e entra/cria conta (ex.:
// para liberar o Pix): ao voltar ao checkout com 0 endereços salvos e tocar em
// "Novo", o AddressForm abria em branco, perdendo tudo o que ela já digitou.
//
// Contrato provado aqui:
//   1. o endereço digitado pela própria visitante pré-preenche "Novo Endereço"
//      (CEP, rua, número, bairro, cidade, estado e complemento) e salva com
//      todos os campos, limpando o rascunho depois para o próximo "Novo";
//   2. o rascunho NÃO vaza para outra conta (nem remontando nem trocando na
//      mesma instância) e NÃO reaproveita CEP residual de localStorage sozinho;
//   3. rascunho de visitante vencido (> 2 h) e troca de CEP em
//      `#checkout-cep-conta` não carregam o endereço antigo para "Novo";
//   4. endereço parcial (ex.: faltando bairro) abre os campos preenchidos.
import {
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import type { Address, CartItem, Product, ShippingOption } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { concluirBuscaDeCepSemEndereco } from "./duble-busca-de-cep";

const { conta, estadoEnderecos, addAddress, updateAddress } = vi.hoisted(
  () => ({
    conta: {
      user: null as { id: string; user_metadata?: { name?: string } } | null,
      profile: null as {
        id: string;
        full_name: string;
        whatsapp: string;
      } | null,
      loading: false,
    },
    estadoEnderecos: {
      lista: [] as Address[],
    },
    addAddress: vi.fn(),
    updateAddress: vi.fn(),
  }),
);

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const PRODUTO: Product = {
  id: "prod-1",
  name: "Camiseta",
  description: "",
  price: 100,
  images: [],
  category: "Roupas",
  stock: 10,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date(0).toISOString(),
};
const CARRINHO: CartItem[] = [{ product: PRODUTO, quantity: 1 }];

const LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 5,
  deliveryDays: 1,
  provider: "local",
};

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "national",
      originCep: "38500-000",
      localDeliveryFee: 5,
      enableCoupons: false,
      whatsappNumber: "",
      formasPagamentoEntrega: ["pix", "card", "cash"],
    },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: estadoEnderecos.lista,
    erroAoCarregar: false,
    fetchAddresses: async (opcoes?: {
      aoLer?: (enderecos: Address[]) => void;
    }) => {
      opcoes?.aoLer?.(estadoEnderecos.lista);
    },
    addAddress: (...args: unknown[]) => addAddress(...args),
    updateAddress: (...args: unknown[]) => updateAddress(...args),
    loading: false,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: conta.user,
    profile: conta.profile,
    loading: conta.loading,
  }),
}));

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: CARRINHO,
      cartTotal: 100,
      shippingFee: 5,
      clearCart: vi.fn(),
      addToCart: vi.fn(),
      shippingCep: "01310-100",
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
      freteGratis: false,
      selectedShippingOption: LOCAL,
      freteIndefinido: false,
    })),
  };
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
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => false,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));
vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const USUARIA_A = { id: "conta-a", user_metadata: { name: "Maria Silva" } };
const PERFIL_A = {
  id: "conta-a",
  full_name: "Maria Silva",
  whatsapp: "11999998888",
};
const USUARIA_B = { id: "conta-b", user_metadata: { name: "Ana Souza" } };
const PERFIL_B = {
  id: "conta-b",
  full_name: "Ana Souza",
  whatsapp: "21988887777",
};

describe("CheckoutView — visitante que entra na conta reaproveita o endereço ao tocar em Novo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let localStorageMap: Map<string, string>;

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

  async function montarMesmaInstancia() {
    const { CheckoutViewDaConta } = await import(
      "@/views/customer/CheckoutView"
    );
    await act(async () => {
      raiz.render(
        <CheckoutViewDaConta
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await drenar();
  }

  async function remontar() {
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await montar();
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

  async function esperarCepLivre(id: string) {
    for (let tentativa = 0; tentativa < 40; tentativa++) {
      const campo = document.getElementById(id);
      if (campo?.getAttribute("aria-busy") !== "true") return;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    throw new Error(`Campo #${id} continuou ocupado`);
  }

  async function clicar(el: HTMLElement | null | undefined) {
    expect(el, "elemento clicável deveria existir").toBeTruthy();
    await act(async () => {
      el?.click();
    });
    await drenar();
  }

  function valorDoCampo(id: string): string {
    const el = document.getElementById(id) as HTMLInputElement | null;
    expect(el, `campo #${id} deveria existir`).not.toBeNull();
    return el!.value;
  }

  async function abrirNovoEndereco() {
    await clicar(document.getElementById("checkout-novo-endereco"));
    expect(document.body.textContent).toContain("Novo Endereço");
  }

  async function preencherEnderecoDeVisitanteCompleto() {
    await digitar("checkout-name", "Maria Silva");
    await digitar("checkout-tel", "11999998888");
    await digitar("guest-cep", "01310100");
    await esperarCepLivre("guest-cep");
    await digitar("guest-number", "1000");
    await digitar("guest-street", "Av. Paulista");
    await digitar("guest-neighborhood", "Bela Vista");
    await digitar("guest-city", "São Paulo");
    await digitar("guest-state", "SP");
    await digitar("guest-complement", "Apto 42");
  }

  beforeEach(() => {
    conta.user = null;
    conta.profile = null;
    conta.loading = false;
    estadoEnderecos.lista = [];
    addAddress.mockReset();
    updateAddress.mockReset();
    onNavigate.mockReset();
    onSetBackOverride.mockReset();
    sessionStorage.clear();
    localStorageMap = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => localStorageMap.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        localStorageMap.set(chave, valor);
      },
      removeItem: (chave: string) => {
        localStorageMap.delete(chave);
      },
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("scrollTo", vi.fn());
    vi.spyOn(globalThis.history, "back").mockImplementation(() => {
      const ultima = onSetBackOverride.mock.calls.at(-1)?.[0] as
        | (() => () => void)
        | null
        | undefined;
      if (typeof ultima === "function") ultima()();
    });
    concluirBuscaDeCepSemEndereco();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("visitante preenche endereço, cria conta (0 endereços) e toca em Novo: pré-preenche tudo, salva e limpa para o próximo Novo", async () => {
    addAddress.mockImplementation(
      async (dados: Omit<Address, "id" | "user_id">) => {
        const criado: Address = {
          id: "addr-criado-1",
          user_id: "conta-a",
          ...dados,
        };
        estadoEnderecos.lista = [criado];
        return criado;
      },
    );

    await montar();
    await preencherEnderecoDeVisitanteCompleto();

    // Visitante cria/entra na primeira conta e volta ao checkout (remonta).
    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await remontar();

    expect(
      document.getElementById("ajuda-checkout-cep-conta")?.textContent,
    ).toBe("Para receber em casa, toque em Novo e cadastre o endereço.");

    await abrirNovoEndereco();

    expect(valorDoCampo("cep")).toBe("01310-100");
    const cartao = document.querySelector('[data-testid="cartao-do-endereco"]');
    expect(cartao?.textContent).toContain("Av. Paulista");
    expect(cartao?.textContent).toContain("Bela Vista · São Paulo – SP");
    expect(valorDoCampo("number")).toBe("1000");
    expect(valorDoCampo("complement")).toBe("Apto 42");
    expect(valorDoCampo("recipient_name")).toBe("Maria Silva");
    // Novo endereço nunca exibe aviso exclusivo de edição.
    expect(document.body.textContent).not.toContain(
      "Pedidos que você já fez guardam o endereço da compra.",
    );

    // Abrir os campos pelo botão "Editar" do cartão confirma cada campo.
    const botaoEditarCartao = [
      ...(cartao?.querySelectorAll("button") ?? []),
    ].find((b) => b.textContent?.trim() === "Editar");
    await clicar(botaoEditarCartao);
    expect(valorDoCampo("street")).toBe("Av. Paulista");
    expect(valorDoCampo("neighborhood")).toBe("Bela Vista");
    expect(valorDoCampo("city")).toBe("São Paulo");
    expect(valorDoCampo("state")).toBe("SP");

    // Salva sem redigitar nada: todos os campos vão para addAddress.
    await act(async () => {
      hospedeiro
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    await drenar();

    expect(addAddress).toHaveBeenCalledTimes(1);
    expect(addAddress).toHaveBeenCalledWith(
      expect.objectContaining({
        cep: "01310-100",
        street: "Av. Paulista",
        number: "1000",
        neighborhood: "Bela Vista",
        city: "São Paulo",
        state: "SP",
        complement: "Apto 42",
        recipient_name: "Maria Silva",
        is_default: false,
      }),
    );

    // Um segundo toque em "Novo" abre em branco (rascunho já foi consumido).
    await abrirNovoEndereco();
    expect(valorDoCampo("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
  });

  it("isolamento entre contas (remontando): endereço da visitante assumido pela Conta A NÃO aparece para a Conta B", async () => {
    await montar();
    await preencherEnderecoDeVisitanteCompleto();

    // Conta A entra no checkout e assume o rascunho da visitante, sem salvar.
    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await remontar();

    // Troca para Conta B na mesma aba: o endereço da Conta A não pode vazar.
    conta.user = USUARIA_B;
    conta.profile = PERFIL_B;
    await remontar();

    await abrirNovoEndereco();
    expect(valorDoCampo("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
  });

  it("isolamento entre contas (mesma instância): trocar de Conta A para Conta B limpa o endereço do formulário", async () => {
    await montarMesmaInstancia();
    await preencherEnderecoDeVisitanteCompleto();

    // Visitante entra na Conta A na mesma instância: ainda é a mesma pessoa.
    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await montarMesmaInstancia();

    // Troca da Conta A para a Conta B sem desmontar: limpa tudo.
    conta.user = USUARIA_B;
    conta.profile = PERFIL_B;
    await montarMesmaInstancia();

    await abrirNovoEndereco();
    expect(valorDoCampo("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
  });

  it("não reaproveita CEP residual do localStorage quando a visitante não digitou endereço", async () => {
    localStorageMap.set("ikcous_last_shipping_cep", "01310-100");

    // 1) Conta já logada com 0 endereços: "Novo" abre em branco.
    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await montar();
    await abrirNovoEndereco();
    expect(valorDoCampo("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();

    // 2) Visitante abre checkout (CEP semeado do localStorage), digita só nome
    //    sem mexer no endereço e entra na conta: "Novo" segue em branco.
    sessionStorage.clear();
    conta.user = null;
    conta.profile = null;
    await remontar();
    await digitar("checkout-name", "Maria Silva");

    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await remontar();
    await abrirNovoEndereco();
    expect(valorDoCampo("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
  });

  it("rascunho de visitante vencido (> 2 h) não pré-preenche Novo Endereço", async () => {
    const agora = Date.now();
    salvarRascunhoDoCheckout(sessionStorage, {
      ...rascunhoVazio(),
      contaDosDados: null,
      dadosDoVisitanteAlteradosEm: agora,
      enderecoDoVisitante: true,
      cep: "01310-100",
      rua: "Av. Paulista",
      numero: "1000",
      bairro: "Bela Vista",
      cidade: "São Paulo",
      estado: "SP",
    });
    vi.spyOn(Date, "now").mockReturnValue(agora + 3 * 60 * 60 * 1000);

    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await montar();

    await abrirNovoEndereco();
    expect(valorDoCampo("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
  });

  it("trocar o CEP em #checkout-cep-conta descarta o endereço do CEP anterior da visitante", async () => {
    await montar();
    await preencherEnderecoDeVisitanteCompleto();

    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await remontar();

    await digitar("checkout-cep-conta", "04538133");
    await abrirNovoEndereco();
    expect(valorDoCampo("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
  });

  it("endereço parcial da visitante (com CEP de 8 dígitos e sem bairro) abre campos expandidos preservando o que foi digitado", async () => {
    await montar();
    await digitar("guest-cep", "01310100");
    await esperarCepLivre("guest-cep");
    await digitar("guest-street", "Rua Parcial");
    await digitar("guest-number", "55");

    conta.user = USUARIA_A;
    conta.profile = PERFIL_A;
    await remontar();

    await abrirNovoEndereco();
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
    expect(valorDoCampo("cep")).toBe("01310-100");
    expect(valorDoCampo("street")).toBe("Rua Parcial");
    expect(valorDoCampo("number")).toBe("55");
  });
});
