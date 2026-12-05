// @vitest-environment jsdom
//
// Achado #8 (Território 11): produto com duas escolhas separadas (Cor + Tamanho
// em linhas distintas de `product_variants`, chave `variantId~outraVariantId`).
// Três assinaturas do front liam só `item.variantId`, perdendo `outrasVariantIds`:
//   1. `CartContext` (`composicaoDoCarrinho`): trocar "Azul P" por "Azul M"
//      mantinha a mesma assinatura (`p1:vc-azul`) e não limpava a escolha de frete.
//   2. `ShippingCalculator` (`cartSignature`): duas linhas com mesma variação
//      principal empatavam na ordenação (assinatura sensível à ordem do array),
//      e trocar a 2ª escolha batia no cache da anterior.
//   3. `useEconomiaDoFreteExibida` (`assinaturaDoCarrinhoParaExibicao`): trocar
//      "Azul P" por "Azul M" com mesma quantidade acertava o cache da anterior.
//
// Para 0 ou 1 variação, `chaveDaLinha` é idêntico byte a byte ao formato antigo;
// e o preço do frete continua sendo o da variação principal (`item.variantId`).
import {
  ShippingCalculator,
  chaveDoCacheDeFrete,
} from "@/components/ui/custom/ShippingCalculator";
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import {
  _limparCacheDeEconomiaDoFreteParaTeste,
  useEconomiaDoFreteExibida,
} from "@/hooks/useEconomiaDoFreteExibida";
import { chaveDaVariacao } from "@/lib/escolhas-do-item";
import type { CartItem, Product, ShippingOption } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => invoke(...args),
    },
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { shippingFee: 0, freeShippingMin: 0, originCep: "38500-000" },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const AZUL = "vc-azul";
const ROSA = "vc-rosa";
const TAM_P = "vt-p";
const TAM_M = "vt-m";
const CEP_DESTINO = "01310-100";
const CEP_DIGITOS = "01310100";
const REVISAO_FIXA = "rev-duas-escolhas";

function produtoComGrade(sobre: Partial<Product> = {}): Product {
  return {
    id: "p1",
    name: "Camiseta Grade",
    description: "",
    price: 50,
    images: [],
    category: "Roupas",
    stock: 30,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
    variants: [
      {
        id: AZUL,
        productId: "p1",
        name: "Cor",
        value: "Azul",
        priceOverride: 65,
        stockIncrement: 20,
        active: true,
      },
      {
        id: ROSA,
        productId: "p1",
        name: "Cor",
        value: "Rosa",
        priceOverride: 70,
        stockIncrement: 20,
        active: true,
      },
      {
        id: TAM_P,
        productId: "p1",
        name: "Tamanho",
        value: "P",
        priceOverride: 99,
        stockIncrement: 20,
        active: true,
      },
      {
        id: TAM_M,
        productId: "p1",
        name: "Tamanho",
        value: "M",
        priceOverride: 120,
        stockIncrement: 20,
        active: true,
      },
    ],
    ...sobre,
  };
}

function itemCarrinho(
  product: Product,
  quantity: number,
  variantId?: string,
  outrasVariantIds?: string[],
): CartItem {
  return {
    product,
    quantity,
    ...(variantId ? { variantId } : {}),
    ...(outrasVariantIds && outrasVariantIds.length > 0
      ? { outrasVariantIds }
      : {}),
    lastModifiedAt: Date.now(),
  };
}

const OPCAO_PAC: ShippingOption = {
  id: "melhorenvio-pac",
  name: "PAC",
  price: 20,
  deliveryDays: 5,
  provider: "melhorenvio",
};

describe("CartContext — composicaoDoCarrinho inclui outrasVariantIds via chaveDaLinha", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let atual: ReturnType<typeof useCartContext>;

  function Sonda({
    onEstado,
  }: Readonly<{ onEstado: (c: ReturnType<typeof useCartContext>) => void }>) {
    const contexto = useCartContext();
    useEffect(() => {
      onEstado(contexto);
    }, [contexto, onEstado]);
    return null;
  }

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.clear();
    sessionStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  async function montar(itens: CartItem[]) {
    localStorage.setItem("marketplace_cart_v1", JSON.stringify(itens));
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda
            onEstado={(c) => {
              atual = c;
            }}
          />
        </CartProvider>,
      );
    });
  }

  it("trocar a 2ª escolha (Azul-P -> Azul-M) com mesma variação principal limpa a escolha de frete e o CEP", async () => {
    const prod = produtoComGrade();
    await montar([itemCarrinho(prod, 1, AZUL, [TAM_P])]);

    await act(async () => {
      atual.setSelectedShippingOption(OPCAO_PAC, "cliente");
      atual.setShippingCep(CEP_DESTINO);
    });
    expect(atual.selectedShippingOption?.id).toBe(OPCAO_PAC.id);
    expect(atual.shippingCep).toBe(CEP_DESTINO);

    await act(async () => {
      atual.removeFromCart(prod.id, chaveDaVariacao(AZUL, [TAM_P]));
      atual.addToCart(prod, 1, chaveDaVariacao(AZUL, [TAM_M]), "Azul / M");
    });

    expect(atual.cart).toHaveLength(1);
    expect(atual.cart[0]?.variantId).toBe(AZUL);
    expect(atual.cart[0]?.outrasVariantIds).toEqual([TAM_M]);
    expect(atual.selectedShippingOption).toBeNull();
    expect(atual.shippingCep).toBeNull();
  });

  it("com duas linhas da mesma variação principal (Azul-P e Azul-M), remover só uma limpa frete e mudar só quantidade preserva frete", async () => {
    const prod = produtoComGrade();
    await montar([
      itemCarrinho(prod, 1, AZUL, [TAM_P]),
      itemCarrinho(prod, 2, AZUL, [TAM_M]),
    ]);

    await act(async () => {
      atual.setSelectedShippingOption(OPCAO_PAC, "cliente");
      atual.setShippingCep(CEP_DESTINO);
    });

    await act(async () => {
      atual.updateQuantity(prod.id, 3, chaveDaVariacao(AZUL, [TAM_M]));
    });
    expect(atual.selectedShippingOption?.id).toBe(OPCAO_PAC.id);

    await act(async () => {
      atual.removeFromCart(prod.id, chaveDaVariacao(AZUL, [TAM_P]));
    });
    expect(atual.cart).toHaveLength(1);
    expect(atual.cart[0]?.outrasVariantIds).toEqual([TAM_M]);
    expect(atual.selectedShippingOption).toBeNull();
    expect(atual.shippingCep).toBeNull();
  });

  it("mudar apenas a quantidade de um item com 2 escolhas preserva a escolha de frete e o CEP", async () => {
    const prod = produtoComGrade();
    await montar([itemCarrinho(prod, 1, AZUL, [TAM_P])]);

    await act(async () => {
      atual.setSelectedShippingOption(OPCAO_PAC, "cliente");
      atual.setShippingCep(CEP_DESTINO);
    });

    await act(async () => {
      atual.updateQuantity(prod.id, 3, chaveDaVariacao(AZUL, [TAM_P]));
    });

    expect(atual.cart[0]?.quantity).toBe(3);
    expect(atual.selectedShippingOption?.id).toBe(OPCAO_PAC.id);
    expect(atual.shippingCep).toBe(CEP_DESTINO);
  });

  it("controle (0 e 1 variação): quantidade preserva frete e troca da única variação limpa frete", async () => {
    const prod = produtoComGrade();
    await montar([itemCarrinho(prod, 1, AZUL)]);

    await act(async () => {
      atual.setSelectedShippingOption(OPCAO_PAC, "cliente");
      atual.setShippingCep(CEP_DESTINO);
    });

    await act(async () => {
      atual.updateQuantity(prod.id, 2, AZUL);
    });
    expect(atual.selectedShippingOption?.id).toBe(OPCAO_PAC.id);

    await act(async () => {
      atual.removeFromCart(prod.id, AZUL);
      atual.addToCart(prod, 1, ROSA, "Rosa");
    });
    expect(atual.selectedShippingOption).toBeNull();
    expect(atual.shippingCep).toBeNull();
  });
});

describe("ShippingCalculator — cartSignature desempata duas escolhas e preserva 0/1 variação", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    localStorage.clear();
    invoke.mockReset();
    invoke.mockImplementation(
      (_nome: string, opts: { body: { action?: string } }) => {
        if (opts.body.action === "revisao_config_frete") {
          return Promise.resolve({
            data: { revisaoConfig: REVISAO_FIXA },
            error: null,
          });
        }
        return Promise.resolve({
          data: {
            options: [OPCAO_PAC],
            revisaoConfig: REVISAO_FIXA,
          },
          error: null,
        });
      },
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
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function renderizarCalculadora(cart: CartItem[], cep: string | null) {
    await act(async () => {
      raiz.render(
        <ShippingCalculator
          cart={cart}
          selectedOption={null}
          onSelectOption={() => {}}
          cepDestino={cep}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
  }

  function chamadasDeCotacao() {
    return invoke.mock.calls.filter(
      (chamada) =>
        (chamada[1] as { body?: { action?: string } })?.body?.action !==
        "revisao_config_frete",
    );
  }

  function lerAssinaturaNoCache(): string {
    const bruto = localStorage.getItem(chaveDoCacheDeFrete(CEP_DIGITOS));
    expect(bruto).not.toBeNull();
    const envelope = JSON.parse(bruto as string) as { assinatura: string };
    return envelope.assinatura;
  }

  it("duas linhas do mesmo produto com mesma variação principal e outrasVariantIds diferentes desempatam deterministicamente no sort (hit de cache em ordem invertida)", async () => {
    const prod = produtoComGrade();
    const azulP = itemCarrinho(prod, 1, AZUL, [TAM_P]);
    const azulM = itemCarrinho(prod, 2, AZUL, [TAM_M]);

    await renderizarCalculadora([azulP, azulM], CEP_DESTINO);
    expect(chamadasDeCotacao()).toHaveLength(1);
    const assinaturaOriginal = lerAssinaturaNoCache();
    expect(assinaturaOriginal).toBe(
      `p1:${AZUL}~${TAM_M}:2:65:0,p1:${AZUL}~${TAM_P}:1:65:0`,
    );

    // Remonta no mesmo CEP com a ordem invertida no array do carrinho:
    // o desempate determinístico mantém a mesma cartSignature (cache hit).
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);

    await renderizarCalculadora([azulM, azulP], CEP_DESTINO);
    expect(chamadasDeCotacao()).toHaveLength(1);
    expect(lerAssinaturaNoCache()).toBe(assinaturaOriginal);
  });

  it("trocar a 2ª escolha (Azul-P -> Azul-M) muda a cartSignature e recota o frete", async () => {
    const prod = produtoComGrade();
    const azulP = itemCarrinho(prod, 1, AZUL, [TAM_P]);
    const azulM = itemCarrinho(prod, 1, AZUL, [TAM_M]);

    await renderizarCalculadora([azulP], CEP_DESTINO);
    expect(chamadasDeCotacao()).toHaveLength(1);
    expect(lerAssinaturaNoCache()).toBe(`p1:${AZUL}~${TAM_P}:1:65:0`);

    await renderizarCalculadora([azulM], CEP_DESTINO);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(chamadasDeCotacao()).toHaveLength(2);
    expect(lerAssinaturaNoCache()).toBe(`p1:${AZUL}~${TAM_M}:1:65:0`);
  });

  it("identidade byte a byte para 0 ou 1 variação e preço lido da variação principal", async () => {
    const prodSemVar = produtoComGrade({ variants: undefined });
    await renderizarCalculadora([itemCarrinho(prodSemVar, 2)], CEP_DESTINO);
    expect(lerAssinaturaNoCache()).toBe("p1::2:50:0");

    localStorage.clear();
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);

    const prod = produtoComGrade();
    await renderizarCalculadora([itemCarrinho(prod, 1, AZUL)], CEP_DESTINO);
    expect(lerAssinaturaNoCache()).toBe(`p1:${AZUL}:1:65:0`);
  });
});

describe("useEconomiaDoFreteExibida — assinatura inclui outrasVariantIds via chaveDaLinha", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let ultimo = -1;

  type Params = Parameters<typeof useEconomiaDoFreteExibida>[0];

  function Sonda({ p }: Readonly<{ p: Params }>) {
    const valor = useEconomiaDoFreteExibida(p);
    useEffect(() => {
      ultimo = valor;
    });
    return null;
  }

  function criarParams(cart: readonly CartItem[]): Params {
    return {
      freteGratis: true,
      cepDeEntrega: CEP_DESTINO,
      temUsuario: true,
      originCep: "38500-000",
      localCepRange: undefined,
      localDeliveryFee: 12.9,
      freeShippingMin: 0.01,
      cart,
      isOffline: false,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    invoke.mockReset();
    _limparCacheDeEconomiaDoFreteParaTeste();
    ultimo = -1;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    _limparCacheDeEconomiaDoFreteParaTeste();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function renderizarHook(cart: readonly CartItem[]) {
    await act(async () => {
      raiz.render(<Sonda p={criarParams(cart)} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
  }

  it("trocar a 2ª escolha (Azul-P -> Azul-M) com mesma quantidade não serve cache da escolha anterior", async () => {
    const prod = produtoComGrade();
    invoke
      .mockResolvedValueOnce({
        data: {
          options: [{ id: "pac", name: "PAC", price: 20, deliveryDays: 5 }],
          revisaoConfig: REVISAO_FIXA,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          options: [{ id: "pac", name: "PAC", price: 25, deliveryDays: 5 }],
          revisaoConfig: REVISAO_FIXA,
        },
        error: null,
      });

    await renderizarHook([itemCarrinho(prod, 1, AZUL, [TAM_P])]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(ultimo).toBe(20);

    await renderizarHook([itemCarrinho(prod, 1, AZUL, [TAM_M])]);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(ultimo).toBe(25);
  });

  it("duas linhas com mesma variação principal em ordem invertida acertam o cache (assinatura determinística) e 0/1 variação segue idêntica", async () => {
    const prod = produtoComGrade();
    const azulP = itemCarrinho(prod, 1, AZUL, [TAM_P]);
    const azulM = itemCarrinho(prod, 2, AZUL, [TAM_M]);
    invoke.mockResolvedValue({
      data: {
        options: [{ id: "pac", name: "PAC", price: 30, deliveryDays: 5 }],
        revisaoConfig: REVISAO_FIXA,
      },
      error: null,
    });

    await renderizarHook([azulP, azulM]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(ultimo).toBe(30);

    // Remonta com ordem invertida -> mesma chave no cache de módulo (hit).
    await act(async () => {
      raiz.render(<div />);
    });
    await renderizarHook([azulM, azulP]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(ultimo).toBe(30);

    // 0 e 1 variação continuam distintas e cacheadas normalmente.
    await renderizarHook([itemCarrinho(prod, 1)]);
    expect(invoke).toHaveBeenCalledTimes(2);
    await renderizarHook([itemCarrinho(prod, 1, AZUL)]);
    expect(invoke).toHaveBeenCalledTimes(3);
    await act(async () => {
      raiz.render(<div />);
    });
    await renderizarHook([itemCarrinho(prod, 1, AZUL)]);
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});
