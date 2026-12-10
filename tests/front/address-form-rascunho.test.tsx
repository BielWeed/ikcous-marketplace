// @vitest-environment jsdom
//
// Voltar ou Cancelar no formulário de endereço (AddressFormView no
// carrinho/perfil e AddressSelectionView no checkout — "+ Novo" e editar) não
// pode apagar o que a cliente digitou:
// - o rascunho mora SÓ em `sessionStorage` (nunca `localStorage`), com chave
//   por conta/convidado e por endereço editado;
// - reabrir restaura silenciosamente (sem diálogo novo);
// - salvar com sucesso apaga o rascunho; falha ao salvar mantém;
// - nunca restaura rascunho de outra conta, de convidado, nem de outro endereço;
// - armazenamento bloqueado ou cheio nunca quebra a tela.
import { PREFIXO_DO_RASCUNHO_DO_ENDERECO } from "@/lib/limpar-rascunhos-do-endereco";
import {
  type RascunhoDoEndereco,
  lerRascunhoDoEndereco,
  limparRascunhoDoEndereco,
  limparTodosOsRascunhosDoEndereco,
  salvarRascunhoDoEndereco,
} from "@/lib/rascunho-do-endereco";
import type { Address, CartItem, Product, ShippingOption } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { conta, estadoEnderecos, addAddress, updateAddress } = vi.hoisted(
  () => ({
    conta: {
      user: { id: "conta-a", user_metadata: { name: "Maria Silva" } } as {
        id: string;
        user_metadata?: { name?: string; full_name?: string };
      } | null,
      profile: {
        id: "conta-a",
        full_name: "Maria Silva",
        whatsapp: "11999998888",
      } as {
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
      storeName: "Loja de Teste",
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
      shippingCep: "38500-000",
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

const ENDERECOS_CEP = new Map<string, Record<string, string>>([
  [
    "38500000",
    {
      logradouro: "Rua Tiradentes",
      bairro: "Centro",
      localidade: "Monte Carmelo",
      uf: "MG",
    },
  ],
  [
    "01310100",
    {
      logradouro: "Av. Paulista",
      bairro: "Bela Vista",
      localidade: "São Paulo",
      uf: "SP",
    },
  ],
]);

const END_1: Address = {
  id: "end-1",
  user_id: "conta-a",
  name: "Casa",
  recipient_name: "Maria Silva",
  cep: "38500-000",
  street: "Rua Tiradentes",
  number: "10",
  complement: "",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "",
  is_default: true,
};

const END_2: Address = {
  id: "end-2",
  user_id: "conta-a",
  name: "Trabalho",
  recipient_name: "Maria Silva",
  cep: "01310-100",
  street: "Av. Paulista",
  number: "500",
  complement: "Conjunto 12",
  neighborhood: "Bela Vista",
  city: "São Paulo",
  state: "SP",
  reference: "",
  is_default: false,
};

const RASCUNHO_BASE: RascunhoDoEndereco = {
  name: "Casa",
  cep: "38500-000",
  street: "Rua Tiradentes",
  number: "42",
  complement: "Apto 3",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "Perto da praça",
  recipient_name: "Maria Silva",
  is_default: false,
  destinatarioEditado: false,
  apelidoOutro: false,
  camposAbertos: false,
  referenciaAberta: true,
  cepAssociado: "38500000",
  camposEditadosAMao: [],
};

describe("rascunho-do-endereco — isolamento, validade e resiliência", () => {
  beforeEach(() => {
    sessionStorage.clear();
    limparTodosOsRascunhosDoEndereco();
  });

  afterEach(() => {
    sessionStorage.clear();
    limparTodosOsRascunhosDoEndereco();
    vi.restoreAllMocks();
  });

  it("separa chave por conta/convidado e por endereço editado sem colisões literais", () => {
    salvarRascunhoDoEndereco(sessionStorage, null, null, {
      ...RASCUNHO_BASE,
      number: "1",
    });
    salvarRascunhoDoEndereco(sessionStorage, "convidado", null, {
      ...RASCUNHO_BASE,
      number: "2",
    });
    salvarRascunhoDoEndereco(sessionStorage, "conta-a", "novo", {
      ...RASCUNHO_BASE,
      number: "3",
    });
    salvarRascunhoDoEndereco(sessionStorage, "conta-a", null, {
      ...RASCUNHO_BASE,
      number: "4",
    });
    salvarRascunhoDoEndereco(sessionStorage, "conta-a", "end-1", {
      ...RASCUNHO_BASE,
      number: "5",
    });

    expect(lerRascunhoDoEndereco(sessionStorage, null, null)?.number).toBe("1");
    expect(
      lerRascunhoDoEndereco(sessionStorage, "convidado", null)?.number,
    ).toBe("2");
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "novo")?.number,
    ).toBe("3");
    expect(lerRascunhoDoEndereco(sessionStorage, "conta-a", null)?.number).toBe(
      "4",
    );
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-1")?.number,
    ).toBe("5");
    expect(lerRascunhoDoEndereco(sessionStorage, "conta-b", null)).toBeNull();
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-2"),
    ).toBeNull();
  });

  it("ignora registro adulterado de outra conta ou outro endereço e apaga vencido/ilegível", () => {
    const agora = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(agora);

    // Payload com conta diferente gravado sob a chave da conta-b.
    const chaveContaB = `${PREFIXO_DO_RASCUNHO_DO_ENDERECO}u:conta-b:novo`;
    sessionStorage.setItem(
      chaveContaB,
      JSON.stringify({
        ...RASCUNHO_BASE,
        conta: "conta-a",
        enderecoId: null,
        salvoEm: agora,
      }),
    );
    expect(lerRascunhoDoEndereco(sessionStorage, "conta-b", null)).toBeNull();

    // Payload com enderecoId diferente sob a chave de end-2.
    const chaveEnd2 = `${PREFIXO_DO_RASCUNHO_DO_ENDERECO}u:conta-a:e:end-2`;
    sessionStorage.setItem(
      chaveEnd2,
      JSON.stringify({
        ...RASCUNHO_BASE,
        conta: "conta-a",
        enderecoId: "end-1",
        salvoEm: agora,
      }),
    );
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-2"),
    ).toBeNull();

    // Registro vencido (> 2h) é removido.
    salvarRascunhoDoEndereco(sessionStorage, "conta-a", "end-1", RASCUNHO_BASE);
    vi.spyOn(Date, "now").mockReturnValue(agora + 2 * 60 * 60 * 1000 + 1);
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-1"),
    ).toBeNull();
    expect(
      sessionStorage.getItem(
        `${PREFIXO_DO_RASCUNHO_DO_ENDERECO}u:conta-a:e:end-1`,
      ),
    ).toBeNull();

    // JSON corrompido é removido sem lançar.
    const chaveCorrompida = `${PREFIXO_DO_RASCUNHO_DO_ENDERECO}convidado:novo`;
    sessionStorage.setItem(chaveCorrompida, "{invalido");
    expect(lerRascunhoDoEndereco(sessionStorage, null, null)).toBeNull();
    expect(sessionStorage.getItem(chaveCorrompida)).toBeNull();
  });

  it("preserva base completa do rascunho e ignora base incompleta ou de tipo inválido", () => {
    const baseCompleta = {
      name: "Casa",
      cep: "38500-000",
      street: "Rua Tiradentes",
      number: "10",
      complement: "",
      neighborhood: "Centro",
      city: "Monte Carmelo",
      state: "MG",
      reference: "",
      recipient_name: "Maria Silva",
      is_default: true,
    };
    salvarRascunhoDoEndereco(sessionStorage, "conta-a", "end-1", {
      ...RASCUNHO_BASE,
      base: baseCompleta,
    });
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-1")?.base,
    ).toEqual(baseCompleta);

    // Base truncada/adulterada no storage não vira base válida com campos vazios.
    const chave = `${PREFIXO_DO_RASCUNHO_DO_ENDERECO}u:conta-a:e:end-1`;
    sessionStorage.setItem(
      chave,
      JSON.stringify({
        ...RASCUNHO_BASE,
        conta: "conta-a",
        enderecoId: "end-1",
        salvoEm: Date.now(),
        base: { number: "10", is_default: "sim" },
      }),
    );
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-1")?.base,
    ).toBeUndefined();
  });

  it("nunca lança quando o armazenamento falha (SecurityError / QuotaExceededError)", () => {
    const quebrado = {
      getItem: () => {
        throw new DOMException("bloqueado", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("cheio", "QuotaExceededError");
      },
      removeItem: () => {
        throw new DOMException("bloqueado", "SecurityError");
      },
    };
    expect(() =>
      salvarRascunhoDoEndereco(quebrado, "conta-a", null, RASCUNHO_BASE),
    ).not.toThrow();
    expect(lerRascunhoDoEndereco(quebrado, "conta-a", null)).toBeNull();
    expect(() =>
      limparRascunhoDoEndereco(quebrado, "conta-a", null),
    ).not.toThrow();
  });
});

describe("AddressForm — rascunho em sessionStorage no AddressFormView e no CheckoutView", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let localStorageMap: Map<string, string>;

  async function drenar() {
    await act(async () => {
      for (let i = 0; i < 30; i++) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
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

  function valor(id: string): string {
    const el = document.getElementById(id) as HTMLInputElement | null;
    expect(el, `campo #${id} deveria existir`).not.toBeNull();
    return el!.value;
  }

  function botao(texto: string): HTMLButtonElement | undefined {
    return [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    ) as HTMLButtonElement | undefined;
  }

  async function clicar(el: HTMLElement | null | undefined) {
    expect(el, "elemento clicável deveria existir").toBeTruthy();
    await act(async () => {
      el?.click();
    });
    await drenar();
  }

  async function enviarFormulario() {
    const form = hospedeiro.querySelector("form");
    expect(form).not.toBeNull();
    await act(async () => {
      form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await drenar();
  }

  function desmontarERemontarRaiz() {
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
  }

  async function abrirAddressFormView(
    addressId?: string | null,
    onBack = vi.fn(),
  ) {
    const { AddressFormView } = await import(
      "@/views/customer/AddressFormView"
    );
    await act(async () => {
      raiz.render(<AddressFormView addressId={addressId} onBack={onBack} />);
    });
    await drenar();
    return onBack;
  }

  async function abrirCheckoutView() {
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

  async function voltarNoCheckout() {
    const ultima = onSetBackOverride.mock.calls.at(-1)?.[0] as
      | (() => () => void)
      | null
      | undefined;
    expect(typeof ultima).toBe("function");
    await act(async () => {
      ultima!()();
    });
    await drenar();
  }

  beforeEach(() => {
    conta.user = { id: "conta-a", user_metadata: { name: "Maria Silva" } };
    conta.profile = {
      id: "conta-a",
      full_name: "Maria Silva",
      whatsapp: "11999998888",
    };
    conta.loading = false;
    estadoEnderecos.lista = [END_1, END_2];
    addAddress.mockReset();
    updateAddress.mockReset();
    onNavigate.mockReset();
    onSetBackOverride.mockReset();
    sessionStorage.clear();
    limparTodosOsRascunhosDoEndereco();
    localStorageMap = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => localStorageMap.get(chave) ?? null,
      setItem: (chave: string, v: string) => {
        localStorageMap.set(chave, v);
      },
      removeItem: (chave: string) => {
        localStorageMap.delete(chave);
      },
      clear: () => {
        localStorageMap.clear();
      },
      key: (i: number) => Array.from(localStorageMap.keys()).at(i) ?? null,
      get length() {
        return localStorageMap.size;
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
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const cep = /(\d{8})/.exec(url)?.[1] ?? "";
        const dados = ENDERECOS_CEP.get(cep);
        if (!dados) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ erro: "true" }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => dados,
        });
      }),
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
    try {
      sessionStorage.clear();
    } catch {
      // No caso de armazenamento bloqueado o acesso lança de propósito.
    }
    limparTodosOsRascunhosDoEndereco();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("AddressFormView (novo): Cancelar/reabrir restaura sem diálogo, falha mantém, sucesso apaga e não grava em localStorage", async () => {
    const onBack = await abrirAddressFormView();
    await digitar("cep", "38500000");
    await digitar("number", "777");
    await digitar("complement", "Bloco C");
    await clicar(botao("Ponto de referência"));
    await digitar("reference", "Portão azul");
    await clicar(botao("Outro"));
    await digitar("name", "Casa da Vó");

    // Cancelar não abre diálogo novo e chama onBack direto.
    await clicar(botao("Cancelar"));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // Só sessionStorage guarda o rascunho; localStorage fica intocado.
    expect(
      Array.from(localStorageMap.keys()).some((k) =>
        k.startsWith(PREFIXO_DO_RASCUNHO_DO_ENDERECO),
      ),
    ).toBe(false);

    // Reabre a tela (desmonta e monta de novo): tudo volta preenchido.
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("cep")).toBe("38500-000");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]')?.textContent,
    ).toContain("Rua Tiradentes");
    expect(valor("number")).toBe("777");
    expect(valor("complement")).toBe("Bloco C");
    expect(valor("reference")).toBe("Portão azul");
    expect(valor("name")).toBe("Casa da Vó");

    // Salvar com falha mantém o rascunho se a cliente sair e voltar.
    addAddress.mockResolvedValueOnce(null);
    await enviarFormulario();
    expect(addAddress).toHaveBeenCalledTimes(1);
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("number")).toBe("777");
    expect(valor("name")).toBe("Casa da Vó");

    // Salvar com sucesso apaga o rascunho: próxima abertura vem limpa.
    addAddress.mockResolvedValueOnce({ ...END_1, id: "end-novo" });
    await enviarFormulario();
    expect(addAddress).toHaveBeenCalledTimes(2);
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("cep")).toBe("");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]'),
    ).toBeNull();
  });

  it("AddressFormView (edição): restaura só no mesmo endereço, envia só o que mudou e não vaza para outro endereço nem para novo", async () => {
    await abrirAddressFormView("end-1");
    await digitar("number", "99");
    await digitar("complement", "Fundos");

    // Sai e abre outro endereço (end-2): vem com os dados reais de end-2.
    desmontarERemontarRaiz();
    await abrirAddressFormView("end-2");
    expect(valor("number")).toBe("500");
    expect(valor("complement")).toBe("Conjunto 12");

    // Abre "Novo endereço": não herda o rascunho de end-1.
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("cep")).toBe("");

    // Reabre end-1: o rascunho de end-1 continua lá e envia SÓ o que mudou.
    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("99");
    expect(valor("complement")).toBe("Fundos");

    updateAddress.mockResolvedValueOnce(true);
    await enviarFormulario();
    expect(updateAddress).toHaveBeenCalledTimes(1);
    expect(updateAddress).toHaveBeenCalledWith(
      "end-1",
      { number: "99", complement: "Fundos" },
      expect.objectContaining({ original: END_1 }),
    );

    // Após salvar com sucesso, o rascunho de end-1 foi apagado.
    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("10");
    expect(valor("complement")).toBe("");
  });

  it("AddressFormView (edição): rascunho antigo não devolve número 10 por cima do 100 corrigido em outro aparelho", async () => {
    await abrirAddressFormView("end-1");
    await digitar("complement", "Fundos");
    await clicar(botao("Cancelar"));

    // Outro aparelho corrigiu o número de 10 para 100 antes de reabrir aqui.
    const end1Atualizado: Address = { ...END_1, number: "100" };
    estadoEnderecos.lista = [end1Atualizado, END_2];

    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("100");
    expect(valor("complement")).toBe("Fundos");

    updateAddress.mockResolvedValueOnce(true);
    await enviarFormulario();
    expect(updateAddress).toHaveBeenCalledTimes(1);
    expect(updateAddress).toHaveBeenCalledWith(
      "end-1",
      { complement: "Fundos" },
      expect.objectContaining({ original: end1Atualizado }),
    );
  });

  it("AddressFormView (edição): rascunho antigo preserva a troca de principal feita em outro aparelho e mantém a escolha quando a cliente mexeu", async () => {
    // 1) Cliente edita SÓ o complemento (não mexe no principal); outro aparelho
    //    tira a marca de principal de end-1.
    await abrirAddressFormView("end-1");
    await digitar("complement", "Portão lateral");
    await clicar(botao("Cancelar"));

    const end1SemPrincipal: Address = { ...END_1, is_default: false };
    estadoEnderecos.lista = [end1SemPrincipal, { ...END_2, is_default: true }];

    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    expect(
      document.getElementById("is_default")?.getAttribute("aria-checked"),
    ).toBe("false");
    expect(valor("complement")).toBe("Portão lateral");

    updateAddress.mockResolvedValueOnce(true);
    await enviarFormulario();
    expect(updateAddress).toHaveBeenCalledTimes(1);
    expect(updateAddress).toHaveBeenCalledWith(
      "end-1",
      { complement: "Portão lateral" },
      expect.objectContaining({ original: end1SemPrincipal }),
    );
    expect(updateAddress.mock.calls[0][1]).not.toHaveProperty("is_default");

    // 2) Cliente LIGA o principal de propósito em end-2; outro aparelho muda o
    //    número de 500 para 900. Ao reabrir, o 900 prevalece e só is_default vai.
    estadoEnderecos.lista = [END_1, END_2];
    desmontarERemontarRaiz();
    await abrirAddressFormView("end-2");
    await clicar(document.getElementById("is_default"));
    await clicar(botao("Cancelar"));

    const end2Atualizado: Address = { ...END_2, number: "900" };
    estadoEnderecos.lista = [END_1, end2Atualizado];

    desmontarERemontarRaiz();
    await abrirAddressFormView("end-2");
    expect(valor("number")).toBe("900");
    expect(
      document.getElementById("is_default")?.getAttribute("aria-checked"),
    ).toBe("true");

    updateAddress.mockResolvedValueOnce(true);
    await enviarFormulario();
    expect(updateAddress).toHaveBeenCalledTimes(2);
    expect(updateAddress).toHaveBeenLastCalledWith(
      "end-2",
      { is_default: true },
      expect.objectContaining({ original: end2Atualizado }),
    );
  });

  it("AddressFormView (edição): descarta rascunho de edição sem base guardada", async () => {
    salvarRascunhoDoEndereco(sessionStorage, "conta-a", "end-1", {
      ...RASCUNHO_BASE,
      number: "10",
      complement: "Velho sem base",
    });
    estadoEnderecos.lista = [
      { ...END_1, number: "100", complement: "Atual" },
      END_2,
    ];

    await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("100");
    expect(valor("complement")).toBe("Atual");
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-1"),
    ).toBeNull();
  });

  it("AddressFormView (edição): bloco do CEP na restauração acompanha o critério do ramo MESMO endereço", async () => {
    // 1) Não mexeu no bloco do CEP: recebe o bloco inteiro novo do banco.
    await abrirAddressFormView("end-1");
    await digitar("complement", "Fundos");
    await clicar(botao("Cancelar"));

    const end1OutroCep: Address = {
      ...END_1,
      cep: "01310-100",
      street: "Av. Paulista",
      number: "500",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    };
    estadoEnderecos.lista = [end1OutroCep, END_2];

    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    expect(valor("cep")).toBe("01310-100");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]')?.textContent,
    ).toContain("Av. Paulista");
    expect(valor("number")).toBe("500");
    expect(valor("complement")).toBe("Fundos");

    updateAddress.mockResolvedValueOnce(true);
    await enviarFormulario();
    expect(updateAddress).toHaveBeenCalledWith(
      "end-1",
      { complement: "Fundos" },
      expect.objectContaining({ original: end1OutroCep }),
    );

    // 2) Mexeu só na rua e outro aparelho trocou o CEP: o bloco do CEP do
    //    rascunho fica inteiro (não mistura CEP/cidade novos com rua antiga) e
    //    não puxa o número de outro imóvel.
    estadoEnderecos.lista = [END_1, END_2];
    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    await clicar(
      document.querySelector<HTMLButtonElement>(
        '[data-testid="cartao-do-endereco"] button',
      ),
    );
    await digitar("street", "Rua Tiradentes, lado B");
    await clicar(botao("Cancelar"));

    estadoEnderecos.lista = [end1OutroCep, END_2];
    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    expect(valor("cep")).toBe("38500-000");
    expect(valor("street")).toBe("Rua Tiradentes, lado B");
    expect(valor("neighborhood")).toBe("Centro");
    expect(valor("city")).toBe("Monte Carmelo");
    expect(valor("state")).toBe("MG");
    expect(valor("number")).toBe("10");

    // 3) Mesmo CEP no banco com número atualizado (10 -> 100): mantém a rua
    //    editada (bloco do CEP) e adota o número 100 sem mandar número 10.
    const end1MesmoCepNumero100: Address = { ...END_1, number: "100" };
    estadoEnderecos.lista = [end1MesmoCepNumero100, END_2];
    desmontarERemontarRaiz();
    await abrirAddressFormView("end-1");
    expect(valor("street")).toBe("Rua Tiradentes, lado B");
    expect(valor("number")).toBe("100");

    updateAddress.mockResolvedValueOnce(true);
    await enviarFormulario();
    expect(updateAddress).toHaveBeenLastCalledWith(
      "end-1",
      {
        cep: "38500-000",
        street: "Rua Tiradentes, lado B",
        neighborhood: "Centro",
        city: "Monte Carmelo",
        state: "MG",
      },
      expect.objectContaining({ original: end1MesmoCepNumero100 }),
    );
  });

  it("AddressFormView: isola rascunho entre conta A, conta B e convidado", async () => {
    // Conta A começa a preencher novo endereço e volta.
    await abrirAddressFormView();
    await digitar("cep", "38500000");
    await digitar("number", "101");

    // Conta B abre novo endereço: não vê o rascunho da Conta A.
    conta.user = { id: "conta-b", user_metadata: { name: "Ana Souza" } };
    conta.profile = {
      id: "conta-b",
      full_name: "Ana Souza",
      whatsapp: "21988887777",
    };
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("cep")).toBe("");

    // Convidado (user: null) abre novo endereço: não vê o da Conta A e guarda o próprio.
    conta.user = null;
    conta.profile = null;
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("cep")).toBe("");
    await digitar("cep", "01310100");
    await digitar("number", "202");

    // Conta A volta: vê o próprio rascunho (38500-000, nº 101), não o do convidado.
    conta.user = { id: "conta-a", user_metadata: { name: "Maria Silva" } };
    conta.profile = {
      id: "conta-a",
      full_name: "Maria Silva",
      whatsapp: "11999998888",
    };
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("cep")).toBe("38500-000");
    expect(valor("number")).toBe("101");

    // Convidado volta: vê o próprio rascunho (01310-100, nº 202).
    conta.user = null;
    conta.profile = null;
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    expect(valor("cep")).toBe("01310-100");
    expect(valor("number")).toBe("202");
  });

  it("CheckoutView (AddressSelectionView): '+ Novo' e 'Editar' preservam rascunhos separados, sem diálogo, e apagam ao salvar", async () => {
    await abrirCheckoutView();
    const abrirSecaoDados = document.getElementById("resumo-editar-dados");
    if (abrirSecaoDados) await clicar(abrirSecaoDados);

    // 1) "+ Novo": digita, cancela, reabre "+ Novo" -> restaurado.
    await clicar(document.getElementById("checkout-novo-endereco"));
    expect(document.body.textContent).toContain("Novo Endereço");
    await digitar("cep", "38500000");
    await digitar("number", "333");
    await clicar(botao("Cancelar"));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.getElementById("checkout-novo-endereco")).not.toBeNull();

    await clicar(document.getElementById("checkout-novo-endereco"));
    expect(valor("cep")).toBe("38500-000");
    expect(valor("number")).toBe("333");

    // Salva "+ Novo" com sucesso -> limpa o rascunho de novo.
    addAddress.mockResolvedValueOnce({
      ...END_1,
      id: "end-3",
      number: "333",
    });
    await enviarFormulario();
    expect(addAddress).toHaveBeenCalledTimes(1);

    await clicar(document.getElementById("checkout-novo-endereco"));
    expect(valor("cep")).toBe("");
    // Com o CEP vazio o botão Cancelar ainda não existe: volta pelo Voltar.
    await voltarNoCheckout();

    // 2) "Editar" end-1: digita complemento, cancela, abre end-2 (não vaza), volta a end-1 (restaurado) e salva.
    await clicar(document.getElementById("checkout-editar-endereco-end-1"));
    expect(document.body.textContent).toContain("Editar Endereço");
    await digitar("complement", "Casa dos fundos");
    await clicar(botao("Cancelar"));

    await clicar(document.getElementById("checkout-editar-endereco-end-2"));
    expect(valor("complement")).toBe("Conjunto 12");
    await clicar(botao("Cancelar"));

    await clicar(document.getElementById("checkout-editar-endereco-end-1"));
    expect(valor("complement")).toBe("Casa dos fundos");

    updateAddress.mockResolvedValueOnce(true);
    await enviarFormulario();
    expect(updateAddress).toHaveBeenCalledTimes(1);
    expect(updateAddress).toHaveBeenCalledWith(
      "end-1",
      { complement: "Casa dos fundos" },
      expect.objectContaining({ original: END_1 }),
    );

    // Reabrir end-1 depois de salvo não traz mais o rascunho antigo.
    await clicar(document.getElementById("checkout-editar-endereco-end-1"));
    expect(valor("complement")).toBe("");
  });

  it("sessionStorage bloqueado (SecurityError) ou cheio (QuotaExceededError) não quebra a tela nem o salvamento", async () => {
    const descOriginal = Object.getOwnPropertyDescriptor(
      globalThis,
      "sessionStorage",
    );
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("Armazenamento bloqueado", "SecurityError");
      },
    });
    try {
      await abrirAddressFormView();
      await digitar("cep", "38500000");
      await digitar("number", "88");
      addAddress.mockResolvedValueOnce({ ...END_1, id: "end-ok" });
      await enviarFormulario();
      expect(addAddress).toHaveBeenCalledTimes(1);
    } finally {
      if (descOriginal) {
        Object.defineProperty(globalThis, "sessionStorage", descOriginal);
      }
    }

    // Agora com setItem lançando QuotaExceededError: continua sem quebrar.
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("Cota estourada", "QuotaExceededError");
      },
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    });
    desmontarERemontarRaiz();
    await abrirAddressFormView();
    await digitar("cep", "38500000");
    await digitar("number", "99");
    addAddress.mockResolvedValueOnce({ ...END_1, id: "end-ok-2" });
    await enviarFormulario();
    expect(addAddress).toHaveBeenCalledTimes(2);
  });
});
