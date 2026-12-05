// @vitest-environment jsdom
//
// "NÃO SEI MEU CEP" NO CHECKOUT (caça da cliente idosa, 02/12/2026, achado 1).
//
// Quem compra como VISITANTE (chega pelo link do WhatsApp) precisa do CEP de 8
// dígitos até para só retirar na loja, e o campo dela não tinha a ajuda que o
// formulário de "Novo endereço" já tem (link para a Busca CEP dos Correios).
// Mesma coisa para a conta que ainda não salvou endereço e vai retirar.
//
// Contrato:
//   - o link é o MESMO do AddressForm (mesmo destino, abre em outra aba, sem
//     mandar nenhum dado da pessoa);
//   - aparece junto do campo de CEP da visitante (entrega e retirada) e do
//     campo de CEP da conta sem endereço salvo;
//   - some quando o CEP está completo e a busca o ACHOU: quem já sabe não
//     precisa. CEP de 8 dígitos que a busca NÃO achou (digitou um número
//     errado) continua com o link: é quem erra o CEP que mais precisa dele;
//   - conta COM endereço salvo não tem campo de CEP, então não tem o link.
//
// Nada de lógica de pedido/frete/pagamento muda: o teste só olha a tela.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address, CartItem, Product, ShippingOption } from "@/types";
import { concluirBuscaDeCepSemEndereco } from "./duble-busca-de-cep";

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const { estadoEnderecos, conta, inicial } = vi.hoisted(() => ({
  estadoEnderecos: { lista: [] as unknown[] },
  conta: {
    user: null as { id: string; user_metadata: { name: string } } | null,
    profile: null as {
      id: string;
      full_name: string;
      whatsapp: string;
    } | null,
  },
  inicial: { selecionada: null as unknown, shippingCep: null as string | null },
}));

const URL_CORREIOS =
  "https://buscacepinter.correios.com.br/app/endereco/index.php";

const produto: Product = {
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
const CARRINHO: CartItem[] = [{ product: produto, quantity: 2 }];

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

const RETIRADA: ShippingOption = {
  id: "store-pickup",
  name: "Retirar na loja",
  price: 0,
  deliveryDays: 0,
  provider: "pickup",
  pickupAddress: "Rua Fictícia de Teste, 100 — Centro",
};

vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));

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
    },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: estadoEnderecos.lista,
    fetchAddresses: async (opcoes?: {
      aoLer?: (enderecos: unknown[]) => void;
    }) => {
      opcoes?.aoLer?.(estadoEnderecos.lista);
    },
    addAddress: vi.fn(),
    updateAddress: vi.fn(),
    loading: false,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: conta.user,
    profile: conta.profile,
    loading: false,
  }),
}));

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: CARRINHO,
      cartTotal: 256.5,
      shippingFee: 0,
      freteIndefinido: !inicial.selecionada,
      freteGratis: false,
      clearCart: vi.fn(),
      addToCart: vi.fn(),
      selectedShippingOption: inicial.selecionada,
      shippingCep: inicial.shippingCep,
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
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

describe("CheckoutView — 'Não sei meu CEP' junto do campo de CEP", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estadoEnderecos.lista = [];
    conta.user = null;
    conta.profile = null;
    inicial.selecionada = null;
    inicial.shippingCep = null;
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

  async function drenar() {
    await act(async () => {
      for (let i = 0; i < 15; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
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

  async function digitar(id: string, valor: string) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    expect(el, `campo #${id} na tela`).not.toBeNull();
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

  async function abrirSecaoDosDados() {
    const alvo =
      document.querySelector<HTMLElement>(
        "[data-testid='checkout-resumo-falta-endereco']",
      ) ?? document.getElementById("resumo-trocar-endereco");
    expect(alvo, "atalho da seção de endereço").toBeTruthy();
    await act(async () => {
      alvo?.click();
    });
    await drenar();
  }

  /** Os links "Não sei meu CEP" que existem hoje na tela. */
  const links = () =>
    [...document.querySelectorAll("a")].filter((a) =>
      a.textContent?.includes("Não sei meu CEP"),
    ) as HTMLAnchorElement[];

  /** O link tem de estar no MESMO bloco do campo (logo abaixo dele), não solto
   * em outro canto da tela. */
  function linkJuntoDoCampo(idDoCampo: string): HTMLAnchorElement | null {
    const campo = document.getElementById(idDoCampo);
    expect(campo, `campo #${idDoCampo} na tela`).not.toBeNull();
    let bloco: HTMLElement | null = campo!.parentElement;
    // Sobe até o bloco do campo (rótulo + campo + erro) sem sair da grade.
    while (bloco && !bloco.querySelector(`label[for='${idDoCampo}']`)) {
      bloco = bloco.parentElement;
    }
    expect(bloco, `bloco do campo #${idDoCampo}`).not.toBeNull();
    return (
      ([...bloco!.querySelectorAll("a")].find((a) =>
        a.textContent?.includes("Não sei meu CEP"),
      ) as HTMLAnchorElement | undefined) ?? null
    );
  }

  it("visitante sem conta: o campo de CEP traz o link 'Não sei meu CEP' para a Busca CEP dos Correios, em outra aba", async () => {
    await montar();

    const link = linkJuntoDoCampo("guest-cep");
    expect(link, "link junto do campo da visitante").not.toBeNull();
    expect(link!.href).toBe(URL_CORREIOS);
    expect(link!.target).toBe("_blank");
    expect(link!.rel).toContain("noopener");
    expect(links()).toHaveLength(1);
  });

  it("visitante que vai RETIRAR na loja: o link continua lá (era quem só queria buscar e travava no CEP)", async () => {
    inicial.selecionada = RETIRADA;
    inicial.shippingCep = null;
    await montar();

    expect(
      document.querySelector("[data-testid='checkout-retirada-sem-endereco']"),
    ).not.toBeNull();
    expect(linkJuntoDoCampo("guest-cep")).not.toBeNull();
  });

  it("conta SEM endereço salvo: o campo de CEP dela traz o mesmo link", async () => {
    conta.user = { id: "user-1", user_metadata: { name: "Cliente Teste" } };
    conta.profile = {
      id: "user-1",
      full_name: "Cliente Teste",
      whatsapp: "34999999999",
    };
    await montar();
    await abrirSecaoDosDados();

    const link = linkJuntoDoCampo("checkout-cep-conta");
    expect(link, "link junto do campo da conta").not.toBeNull();
    expect(link!.href).toBe(URL_CORREIOS);
    expect(link!.target).toBe("_blank");
    expect(link!.rel).toContain("noopener");
  });

  it("conta sem endereço que escolheu RETIRAR: a frase da retirada e o link aparecem juntos no campo de CEP", async () => {
    conta.user = { id: "user-1", user_metadata: { name: "Cliente Teste" } };
    conta.profile = {
      id: "user-1",
      full_name: "Cliente Teste",
      whatsapp: "34999999999",
    };
    inicial.selecionada = RETIRADA;
    await montar();
    await abrirSecaoDosDados();

    expect(
      document.querySelector("[data-testid='checkout-retirada-sem-endereco']"),
    ).not.toBeNull();
    const link = linkJuntoDoCampo("checkout-cep-conta");
    expect(link, "link junto do campo da conta").not.toBeNull();
    expect(link!.href).toBe(URL_CORREIOS);
  });

  it("limite — CEP completo que a busca ACHOU: quem já sabe o CEP não vê o link; com 7 dígitos ainda vê", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          logradouro: "Rua Principal",
          bairro: "Centro",
          localidade: "Monte Carmelo",
          uf: "MG",
        }),
      })),
    );
    await montar();
    await digitar("guest-cep", "3850000");
    expect(linkJuntoDoCampo("guest-cep")).not.toBeNull();
    await digitar("guest-cep", "38500000");
    expect(links()).toHaveLength(0);
    await digitar("guest-cep", "");
    expect(linkJuntoDoCampo("guest-cep")).not.toBeNull();
  });

  it("CEP de 8 dígitos que a busca NÃO achou: o link continua (quem errou o CEP é quem mais precisa dele) e some quando o CEP certo é achado", async () => {
    // O `beforeEach` já deixa a busca terminar com "esse CEP não existe".
    await montar();
    await digitar("guest-cep", "99999999");
    expect(linkJuntoDoCampo("guest-cep")).not.toBeNull();
    expect(links()).toHaveLength(1);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          logradouro: "Rua Principal",
          bairro: "Centro",
          localidade: "Monte Carmelo",
          uf: "MG",
        }),
      })),
    );
    await digitar("guest-cep", "38500000");
    expect(links()).toHaveLength(0);
  });

  it("CEP de 8 dígitos quando a busca falha por erro de rede: o link continua visível junto do campo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await montar();
    await digitar("guest-cep", "99999999");

    expect(linkJuntoDoCampo("guest-cep")).not.toBeNull();
    expect(links()).toHaveLength(1);
  });

  it("limite — conta sem endereço digita o CEP inteiro: o link some; apagou um dígito, volta", async () => {
    conta.user = { id: "user-1", user_metadata: { name: "Cliente Teste" } };
    conta.profile = {
      id: "user-1",
      full_name: "Cliente Teste",
      whatsapp: "34999999999",
    };
    await montar();
    await abrirSecaoDosDados();
    expect(linkJuntoDoCampo("checkout-cep-conta")).not.toBeNull();
    await digitar("checkout-cep-conta", "38500000");
    expect(links()).toHaveLength(0);
    await digitar("checkout-cep-conta", "3850000");
    expect(linkJuntoDoCampo("checkout-cep-conta")).not.toBeNull();
  });

  it("controle — conta COM endereço salvo não tem campo de CEP e não mostra o link", async () => {
    conta.user = { id: "user-1", user_metadata: { name: "Cliente Teste" } };
    conta.profile = {
      id: "user-1",
      full_name: "Cliente Teste",
      whatsapp: "34999999999",
    };
    estadoEnderecos.lista = [CASA];
    await montar();

    expect(document.getElementById("checkout-cep-conta")).toBeNull();
    expect(document.getElementById("guest-cep")).toBeNull();
    expect(links()).toHaveLength(0);
  });
});
