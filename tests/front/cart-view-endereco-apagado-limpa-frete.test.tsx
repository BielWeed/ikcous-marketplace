// @vitest-environment jsdom
//
// Lote 338 (item B) — apagar o único endereço deixa o frete antigo no total do
// carrinho. A ShippingCalculator preserva a opção de propósito enquanto os
// endereços carregam; quem limpa o frete de ENTREGA quando a conta tem a lista
// de endereços CONFIRMADA vazia (`contaSemEnderecoSalvo`) é a CartView — sem
// tocar na retirada na loja, sem limpar durante carregamento ou em erro, e sem
// limpar quando há endereço na lista.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAddresses } from "@/hooks/useAddresses";
import type { CartItem, Product, ShippingOption, View } from "@/types";

const { conta, banco, invoke, inicial, espelho } = vi.hoisted(() => ({
  conta: {
    usuario: { id: "conta-a", user_metadata: { name: "Cliente A" } },
  },
  banco: {
    linhas: [] as Array<Record<string, unknown>>,
    leituras: 0,
    modo: "ok" as "ok" | "falha" | "pendente",
  },
  invoke: vi.fn(),
  inicial: {
    selecionada: null as ShippingOption | null,
    cep: null as string | null,
    daCliente: true,
  },
  espelho: {
    selecionada: null as ShippingOption | null,
    shippingCep: null as string | null,
    limpezasDeOpcao: 0,
    limpezasDeCep: 0,
    freteGratis: false,
  },
}));

const PRODUTO: Product = {
  id: "prod-1",
  name: "Blusa Teste",
  description: "",
  price: 100,
  images: [],
  category: "Roupas",
  stock: 50,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date(0).toISOString(),
};
const CARRINHO: CartItem[] = [{ product: PRODUTO, quantity: 1 }];

const PAC: ShippingOption = {
  id: "melhorenvio-pac",
  name: "PAC",
  price: 20,
  deliveryDays: 5,
  provider: "melhor_envio",
};

const ENTREGA_LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega local",
  price: 10,
  deliveryDays: 1,
  provider: "local",
};

const RETIRADA: ShippingOption = {
  id: "store-pickup",
  name: "Retirar na loja",
  price: 0,
  deliveryDays: 0,
  provider: "local",
};

const CASA = {
  id: "end-casa",
  user_id: "conta-a",
  name: "Casa",
  recipient_name: "Cliente A",
  cep: "38500-000",
  street: "Rua Casa",
  number: "10",
  complement: "",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "",
  is_default: true,
};

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "national",
      originCep: "38500-000",
      freeShippingMin: 0,
      enableCoupons: false,
    },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    getFreeShippingEligibleProducts: vi.fn(() => []),
  }),
}));

vi.mock("@/hooks/useDeferredRender", () => ({
  useDeferredRender: () => true,
}));

vi.mock("@/hooks/useCart", async () => {
  const { useCallback, useEffect, useState } = await import("react");
  const fixos = {
    updateQuantity: vi.fn(),
    removeFromCart: vi.fn(),
    clearCart: vi.fn(),
    addToCart: vi.fn(),
    getCartTotal: vi.fn(() => 100),
    getCartCount: vi.fn(() => 1),
  };
  function useCartComEstado() {
    const [selecionada, setSelecionadaEstado] = useState<ShippingOption | null>(
      () => inicial.selecionada,
    );
    const [daCliente, setDaCliente] = useState<boolean>(
      () => inicial.daCliente,
    );
    const [shippingCep, setShippingCepEstado] = useState<string | null>(
      () => inicial.cep,
    );
    const [enderecoSelecionadoId, setEnderecoSelecionadoIdEstado] = useState<
      string | null
    >(null);

    const setSelectedShippingOption = useCallback(
      (
        opcao: ShippingOption | null,
        origem: "cliente" | "automatica" = "automatica",
      ) => {
        if (opcao === null) espelho.limpezasDeOpcao++;
        setSelecionadaEstado(opcao);
        setDaCliente(opcao !== null && origem === "cliente");
      },
      [],
    );
    const setShippingCep = useCallback((cep: string | null) => {
      if (cep === null) espelho.limpezasDeCep++;
      setShippingCepEstado(cep);
    }, []);
    const setEnderecoSelecionadoId = useCallback((id: string | null) => {
      setEnderecoSelecionadoIdEstado(id);
    }, []);

    const freteGratis = selecionada !== null && selecionada.price === 0;
    useEffect(() => {
      espelho.selecionada = selecionada;
      espelho.shippingCep = shippingCep;
      espelho.freteGratis = freteGratis;
    }, [selecionada, shippingCep, freteGratis]);

    return {
      ...fixos,
      cart: CARRINHO,
      cartTotal: 100,
      cartCount: 1,
      isLoading: false,
      shippingFee: selecionada?.price ?? 0,
      freteIndefinido: !selecionada,
      freteGratis,
      selectedShippingOption: selecionada,
      freteEscolhidoPelaCliente: daCliente,
      shippingCep,
      enderecoSelecionadoId,
      enderecoEscolhidoPelaCliente: false,
      setSelectedShippingOption,
      setShippingCep,
      setEnderecoSelecionadoId,
    };
  }
  return { useCart: useCartComEstado };
});

vi.mock("@/contexts/CartContext", () => ({
  useCartState: () => ({ freteGratis: espelho.freteGratis }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    fetchUserOrders: vi.fn(async () => {}),
    orders: [],
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: conta.usuario, profile: null, loading: false }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    auth: {
      getSession: () =>
        Promise.resolve({
          data: {
            session: conta.usuario ? { user: { id: conta.usuario.id } } : null,
          },
          error: null,
        }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
    from: () => ({
      select: () => {
        const cadeia: any = {
          eq: () => cadeia,
          order: () => cadeia,
          // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
          then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
            banco.leituras++;
            if (banco.modo === "pendente") return new Promise(() => {});
            const resposta =
              banco.modo === "falha"
                ? { data: null, error: { message: "rede caiu" } }
                : { data: [...banco.linhas], error: null };
            return Promise.resolve(resposta).then(ok, ko);
          },
        };
        return cadeia;
      },
      delete: () => {
        let idAlvo: string | null = null;
        const cadeia: any = {
          eq: (coluna: string, valor: string) => {
            if (coluna === "id") idAlvo = valor;
            return cadeia;
          },
          select: () => cadeia,
          // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
          then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
            const apagadas = banco.linhas.filter((l) => l.id === idAlvo);
            banco.linhas = banco.linhas.filter((l) => l.id !== idAlvo);
            return Promise.resolve({
              data: apagadas.map((l) => ({ id: l.id })),
              error: null,
            }).then(ok, ko);
          },
        };
        return cadeia;
      },
    }),
  },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function semEspacoDuro(texto: string | null | undefined): string {
  return (texto ?? "").replace(/\u00A0/g, " ");
}

describe("CartView — lista confirmada vazia limpa o frete de entrega", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onNavigate = vi.fn<(view: View, id?: string) => void>();
  let apagarEnderecoEmOutraTela: ((id: string) => Promise<boolean>) | null =
    null;

  function OutraTelaDeEnderecos() {
    const { deleteAddress } = useAddresses();
    useEffect(() => {
      apagarEnderecoEmOutraTela = deleteAddress;
    }, [deleteAddress]);
    return null;
  }

  beforeEach(() => {
    banco.linhas = [];
    banco.leituras = 0;
    banco.modo = "ok";
    inicial.selecionada = PAC;
    inicial.cep = "38500000";
    inicial.daCliente = true;
    espelho.selecionada = null;
    espelho.shippingCep = null;
    espelho.limpezasDeOpcao = 0;
    espelho.limpezasDeCep = 0;
    espelho.freteGratis = false;
    apagarEnderecoEmOutraTela = null;
    invoke.mockReset();
    invoke.mockResolvedValue({ data: { options: [PAC] }, error: null });
    onNavigate.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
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

  async function montar(isActive = true, comOutraTela = false) {
    const { CartView } = await import("@/views/customer/CartView");
    await act(async () => {
      raiz.render(
        <>
          <CartView onNavigate={onNavigate} isActive={isActive} />
          {comOutraTela && <OutraTelaDeEnderecos />}
        </>,
      );
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  }

  const resumoDoComputador = () =>
    Array.from(hospedeiro.querySelectorAll("h3"))
      .find((h) => h.textContent === "Resumo do Pedido")
      ?.closest(".sticky");

  const rodapeDoCelular = () =>
    document.querySelector(".bottom-docked-navigation");

  it("lista confirmada vazia + frete de entrega (transportadora): limpa opção e CEP, e o total volta a 'A calcular'", async () => {
    banco.modo = "ok";
    banco.linhas = [];
    inicial.selecionada = PAC;
    inicial.cep = "38500000";

    await montar();

    expect(espelho.selecionada).toBeNull();
    expect(espelho.shippingCep).toBeNull();
    expect(espelho.limpezasDeOpcao).toBeGreaterThan(0);
    expect(espelho.limpezasDeCep).toBeGreaterThan(0);
    const textoResumo = semEspacoDuro(resumoDoComputador()?.textContent);
    const textoRodape = semEspacoDuro(rodapeDoCelular()?.textContent);
    expect(textoResumo).toContain("A calcular");
    expect(textoResumo).not.toContain("R$ 120,00");
    expect(textoResumo).not.toContain("R$ 20,00");
    expect(textoRodape).toContain("entra depois");
    expect(textoRodape).not.toContain("R$ 120,00");
  });

  it("lista confirmada vazia + entrega local: também limpa (entrega local depende de endereço)", async () => {
    banco.modo = "ok";
    banco.linhas = [];
    inicial.selecionada = ENTREGA_LOCAL;
    inicial.cep = "38500000";

    await montar();

    expect(espelho.selecionada).toBeNull();
    expect(espelho.shippingCep).toBeNull();
    expect(semEspacoDuro(resumoDoComputador()?.textContent)).toContain(
      "A calcular",
    );
  });

  it("apagar o único endereço em outra tela com o carrinho aberto limpa o frete antigo ao voltar", async () => {
    banco.modo = "ok";
    banco.linhas = [CASA];
    inicial.selecionada = PAC;
    inicial.cep = "38500000";

    await montar(true, true);
    expect(espelho.selecionada?.id).toBe("melhorenvio-pac");
    expect(semEspacoDuro(resumoDoComputador()?.textContent)).toContain(
      "R$ 120,00",
    );

    // Cliente sai do carrinho (aba inativa), apaga o único endereço no Perfil
    // (lista compartilhada do useAddresses) e volta ao carrinho.
    await montar(false, true);
    await act(async () => {
      await apagarEnderecoEmOutraTela?.("end-casa");
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    await montar(true, true);

    expect(espelho.selecionada).toBeNull();
    expect(espelho.shippingCep).toBeNull();
    const textoResumo = semEspacoDuro(resumoDoComputador()?.textContent);
    expect(textoResumo).toContain("A calcular");
    expect(textoResumo).not.toContain("R$ 120,00");
    expect(textoResumo).not.toContain("R$ 20,00");
  });

  it("lista ainda carregando: NÃO limpa o frete nem o CEP", async () => {
    banco.modo = "pendente";
    banco.linhas = [];
    inicial.selecionada = PAC;
    inicial.cep = "38500000";

    await montar();

    expect(espelho.selecionada?.id).toBe("melhorenvio-pac");
    expect(espelho.shippingCep).toBe("38500000");
    expect(espelho.limpezasDeOpcao).toBe(0);
    expect(espelho.limpezasDeCep).toBe(0);
  });

  it("lista com erro de leitura: NÃO limpa o frete nem o CEP", async () => {
    banco.modo = "falha";
    banco.linhas = [];
    inicial.selecionada = PAC;
    inicial.cep = "38500000";

    await montar();

    expect(espelho.selecionada?.id).toBe("melhorenvio-pac");
    expect(espelho.shippingCep).toBe("38500000");
    expect(espelho.limpezasDeOpcao).toBe(0);
    expect(espelho.limpezasDeCep).toBe(0);
  });

  it("retirada na loja + lista confirmada vazia: NÃO limpa o frete nem o CEP", async () => {
    banco.modo = "ok";
    banco.linhas = [];
    inicial.selecionada = RETIRADA;
    inicial.cep = "38500000";

    await montar();

    expect(espelho.selecionada?.id).toBe("store-pickup");
    expect(espelho.shippingCep).toBe("38500000");
    expect(espelho.limpezasDeOpcao).toBe(0);
    expect(espelho.limpezasDeCep).toBe(0);
    const textoResumo = semEspacoDuro(resumoDoComputador()?.textContent);
    expect(textoResumo).toContain("Retirada na loja");
    expect(textoResumo).toContain("R$ 100,00");
    expect(textoResumo).not.toContain("A calcular");
  });

  it("carrinho em segundo plano (checkout por cima): NÃO desfaz a cotação da conta sem endereço; ao voltar, limpa a entrega", async () => {
    banco.modo = "ok";
    banco.linhas = [];
    // A cotação que o checkout deixou no carrinho: entrega escolhida e CEP digitado.
    inicial.selecionada = PAC;
    inicial.cep = "38500-000";

    // O checkout está na frente: o carrinho segue montado, mas inativo.
    await montar(false);

    expect(espelho.selecionada?.id).toBe("melhorenvio-pac");
    expect(espelho.shippingCep).toBe("38500-000");
    expect(espelho.limpezasDeOpcao).toBe(0);
    expect(espelho.limpezasDeCep).toBe(0);

    // Voltou ao carrinho: a entrega sem endereço salvo não pode ficar no total.
    await montar(true);
    expect(espelho.selecionada).toBeNull();
    expect(espelho.shippingCep).toBeNull();
    expect(semEspacoDuro(resumoDoComputador()?.textContent)).toContain(
      "A calcular",
    );
  });

  it("lista com endereço + frete de entrega: NÃO limpa", async () => {
    banco.modo = "ok";
    banco.linhas = [CASA];
    inicial.selecionada = PAC;
    inicial.cep = "38500000";

    await montar();

    expect(espelho.selecionada?.id).toBe("melhorenvio-pac");
    // A calculadora regrava o CEP do endereço com máscara ao confirmá-lo: o que
    // importa é que continua o CEP da CASA (nunca nulo).
    expect(espelho.shippingCep).toMatch(/^38500-?000$/);
    expect(espelho.limpezasDeOpcao).toBe(0);
    expect(espelho.limpezasDeCep).toBe(0);
    expect(semEspacoDuro(resumoDoComputador()?.textContent)).toContain(
      "R$ 120,00",
    );
  });
});
