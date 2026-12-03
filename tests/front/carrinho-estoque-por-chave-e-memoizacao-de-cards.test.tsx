// @vitest-environment jsdom
//
// T29-04 (CartItemsList.tsx + CartView.tsx):
//   1. Remoção de `useStore()` morto de CartItemCard (não subscreve StoreContext).
//   2. Pré-cálculo O(N) de `estoquePorChave` em CartItemsList preservando 100% a
//      semântica exata de `estoqueDaLinha` em todos os casos de borda.
//   3. Preservação de `React.memo` em CartItemCard (sem `cart`, `removingId`,
//      `removingIds` crus) e em CartItemsList (`handleRemove` via `cartRef` e
//      `handleClearCart` em `useCallback` estável no CartView), mantendo
//      `motion.div layout={algumRemovendo}` e o estoque compartilhado vivo.
import {
  chaveDaLinha,
  chaveDoItem,
  estoqueDaLinha,
} from "@/lib/escolhas-do-item";
import type { CartItem, Product, ProductVariant } from "@/types";
import type { CartView as CartViewComponent } from "@/views/customer/CartView";
import { act, useCallback, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const estado = vi.hoisted(() => ({
  chamadasUseStore: 0,
  rendersPorProduto: new Map<string, number>(),
  maxQuantityPorProduto: new Map<string, number>(),
  dispararStatusFrete: null as
    | ((status: "ocioso" | "cotando" | "pronto" | "erro") => void)
    | null,
  removeFromCart: vi.fn(),
  clearCart: vi.fn(),
  config: { shippingFee: 10, freeShippingMin: 0 },
}));

vi.mock("framer-motion", async (importOriginal) => {
  const real = await importOriginal<typeof import("framer-motion")>();
  const { createElement, forwardRef } = await import("react");
  const motion = Object.fromEntries(
    ["div", "span", "button"].map((tag) => [
      tag,
      forwardRef<HTMLElement, Record<string, unknown>>((props, ref) => {
        const dom = { ...props };
        const layoutAtivo =
          "layout" in props ? Boolean(props.layout) : undefined;
        for (const chave of [
          "initial",
          "animate",
          "exit",
          "transition",
          "variants",
          "custom",
          "layout",
          "whileTap",
          "whileHover",
        ]) {
          // eslint-disable-next-line security/detect-object-injection -- teste: lista fixa de props de animação
          delete dom[chave];
        }
        if (layoutAtivo !== undefined) {
          dom["data-motion-layout"] = String(layoutAtivo);
        }
        return createElement(tag, { ...dom, ref });
      }),
    ]),
  );
  return {
    ...real,
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    MotionConfig: ({ children }: { children: React.ReactNode }) => children,
    usePresence: () => [true, vi.fn()],
  };
});

vi.mock("@/components/ui/custom/QuantitySelector", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@/components/ui/custom/QuantitySelector")
    >();
  return {
    ...real,
    QuantitySelector: (props: Parameters<typeof real.QuantitySelector>[0]) => {
      const chave = props.produto ?? "sem-nome";
      estado.rendersPorProduto.set(
        chave,
        (estado.rendersPorProduto.get(chave) ?? 0) + 1,
      );
      if (typeof props.maxQuantity === "number") {
        estado.maxQuantityPorProduto.set(chave, props.maxQuantity);
      }
      return real.QuantitySelector(props);
    },
  };
});

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => {
    estado.chamadasUseStore += 1;
    return { config: estado.config, isLoaded: true };
  },
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [],
    getFreeShippingEligibleProducts: () => [],
  }),
}));

vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: [],
    isLoading: false,
    carrinhoSalvoNaoLido: false,
    relerCarrinhoSalvo: vi.fn(),
    shippingFee: 10,
    freteIndefinido: false,
    freteGratis: false,
    cartTotal: 0,
    updateQuantity: vi.fn(),
    removeFromCart: estado.removeFromCart,
    clearCart: estado.clearCart,
    selectedShippingOption: null,
    freteEscolhidoPelaCliente: false,
    setSelectedShippingOption: vi.fn(),
    shippingCep: null,
    setShippingCep: vi.fn(),
    enderecoSelecionadoId: null,
    setEnderecoSelecionadoId: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    fetchUserOrders: vi.fn().mockResolvedValue([]),
    orders: [],
    ordersLoadError: null,
    loading: false,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: vi.fn(),
    loading: false,
    erroAoCarregar: false,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: ({
    onStatusChange,
  }: {
    onStatusChange?: (status: "ocioso" | "cotando" | "pronto" | "erro") => void;
  }) => {
    estado.dispararStatusFrete = onStatusChange ?? null;
    return <div data-testid="calc" />;
  },
}));
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: () => null,
}));
vi.mock("@/components/ui/custom/CartFooterSummary", () => ({
  CartFooterSummary: () => null,
}));
vi.mock("@/components/ui/custom/OrderList", () => ({ OrderList: () => null }));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => null,
}));
vi.mock(
  "@/components/ui/custom/AvisoDePedidoAguardandoPagamentoDaConta",
  () => ({
    AvisoDePedidoAguardandoPagamentoDaConta: () => null,
  }),
);
vi.mock("@/components/ui/custom/AvisoLojaSePreparando", () => ({
  AvisoLojaSePreparando: () => null,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function variacao(
  id: string,
  name: string,
  stockIncrement: number,
  extra: Partial<ProductVariant> = {},
): ProductVariant {
  return {
    id,
    productId: "prod-1",
    name,
    value: id,
    stockIncrement,
    active: true,
    ...extra,
  };
}

function produto(id: string, extra: Partial<Product> = {}): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 40,
    images: [],
    category: "Roupas",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
    ...extra,
  };
}

function estoqueReferencia(cart: CartItem[], item: CartItem): number {
  return estoqueDaLinha(
    item.product,
    item.variantId,
    item.outrasVariantIds,
    cart.filter(
      (linha) =>
        linha?.product &&
        (linha.product.id !== item.product.id ||
          chaveDaLinha(linha) !== chaveDaLinha(item)),
    ),
  );
}

describe("T29-04 — CartItemsList + CartView: estoquePorChave O(N), sem useStore morto e React.memo preservado", () => {
  let CartItemsListMod: typeof import("@/components/ui/custom/CartItemsList");
  let CartView: typeof CartViewComponent;
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeAll(async () => {
    CartItemsListMod = await import("@/components/ui/custom/CartItemsList");
    ({ CartView } = await import("@/views/customer/CartView"));
  });

  beforeEach(() => {
    estado.chamadasUseStore = 0;
    estado.rendersPorProduto.clear();
    estado.maxQuantityPorProduto.clear();
    estado.dispararStatusFrete = null;
    estado.removeFromCart.mockReset();
    estado.clearCart.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("1. remoção de useStore() morto em CartItemCard", () => {
    it("montar CartItemsList com vários itens não chama useStore nenhuma vez", async () => {
      const { CartItemsList } = CartItemsListMod;
      const itens: CartItem[] = [
        { product: produto("A"), quantity: 1 },
        { product: produto("B"), quantity: 2 },
        { product: produto("C"), quantity: 1 },
      ];

      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={itens}
            removingId={null}
            onUpdateQuantity={vi.fn()}
            onRemove={vi.fn()}
            handleClearCart={vi.fn()}
          />,
        );
      });

      expect(estado.chamadasUseStore).toBe(0);
    });
  });

  describe("2. equivalência exata de estoquePorChave O(N) com estoqueDaLinha em todos os cenários", () => {
    it("bate 100% com estoqueDaLinha em múltiplas linhas dividindo variação, outrasVariantIds, variante inativa/ausente, sem variantId, linha corrompida, chave 'default', auto-desconto e estoque estourado", () => {
      const fn = (
        CartItemsListMod as {
          calcularEstoquePorChave?: (
            cart: readonly CartItem[],
          ) => Map<string, number>;
        }
      ).calcularEstoquePorChave;

      expect(fn).toBeTypeOf("function");

      const camiseta = produto("camiseta", {
        stock: 99,
        variants: [
          variacao("v-azul", "Cor", 5, { productId: "camiseta" }),
          variacao("v-verde", "Cor", 8, { productId: "camiseta" }),
          variacao("v-p", "Tamanho", 4, { productId: "camiseta" }),
          variacao("v-m", "Tamanho", 10, { productId: "camiseta" }),
          variacao("v-g", "Tamanho", 10, { productId: "camiseta" }),
          variacao("v-off", "Cor", 10, {
            productId: "camiseta",
            active: false,
          }),
          variacao("v-tam-off", "Tamanho", 10, {
            productId: "camiseta",
            active: false,
          }),
        ],
      });

      const snapshotAntigoCamiseta = produto("camiseta", {
        stock: 99,
        variants: [
          variacao("v-azul", "Cor", 12, { productId: "camiseta" }),
          variacao("v-gg", "Tamanho", 7, { productId: "camiseta" }),
        ],
      });

      const prodComVarianteDefault = produto("literal-default", {
        stock: 9,
        variants: [
          variacao("default", "Modelo", 3, { productId: "literal-default" }),
        ],
      });

      const prodSemVariants = produto("sem-variants", {
        stock: 7,
        variants: undefined,
      });

      const prodVariantsVazio = produto("variants-vazio", {
        stock: 6,
        variants: [],
      });

      const prodEstoqueZero = produto("estoque-zero", {
        stock: 0,
        variants: undefined,
      });

      const prodComRepeticao = produto("repetido", {
        stock: 20,
        variants: [
          variacao("r-1", "Cor", 5, { productId: "repetido" }),
          variacao("r-2", "Tamanho", 6, { productId: "repetido" }),
        ],
      });

      const prodEstourado = produto("estourado", {
        stock: 50,
        variants: [
          variacao("e-cor", "Cor", 2, { productId: "estourado" }),
          variacao("e-a", "Tamanho", 10, { productId: "estourado" }),
          variacao("e-b", "Tamanho", 10, { productId: "estourado" }),
        ],
      });

      const cart: CartItem[] = [
        // Linha corrompida sem product e linha com product sem id
        { quantity: 3 } as unknown as CartItem,
        { product: { name: "Sem id" } as Product, quantity: 2 },
        // Três linhas dividindo v-azul (estoque 5) + duas dividindo v-p (estoque 4)
        {
          product: camiseta,
          quantity: 2,
          variantId: "v-azul",
          outrasVariantIds: ["v-p"],
        },
        {
          product: camiseta,
          quantity: 1,
          variantId: "v-azul",
          outrasVariantIds: ["v-m"],
        },
        {
          product: camiseta,
          quantity: 1,
          variantId: "v-azul",
          outrasVariantIds: ["v-g"],
        },
        {
          product: camiseta,
          quantity: 2,
          variantId: "v-verde",
          outrasVariantIds: ["v-p"],
        },
        // Principal inativa
        {
          product: camiseta,
          quantity: 1,
          variantId: "v-off",
          outrasVariantIds: ["v-m"],
        },
        // Segunda escolha inativa
        {
          product: camiseta,
          quantity: 1,
          variantId: "v-verde",
          outrasVariantIds: ["v-tam-off"],
        },
        // Segunda escolha inexistente no produto
        {
          product: camiseta,
          quantity: 1,
          variantId: "v-verde",
          outrasVariantIds: ["v-fantasma"],
        },
        // Principal inexistente com product.variants preenchido -> 0
        {
          product: camiseta,
          quantity: 1,
          variantId: "v-sumida",
        },
        // Snapshot diferente para o mesmo product.id (outra chave de variação)
        {
          product: snapshotAntigoCamiseta,
          quantity: 1,
          variantId: "v-azul",
          outrasVariantIds: ["v-gg"],
        },
        // Sem variantId vs variantId literalmente "default" no mesmo produto
        {
          product: prodComVarianteDefault,
          quantity: 2,
        },
        {
          product: prodComVarianteDefault,
          quantity: 1,
          variantId: "default",
        },
        // Sem lista de variants (ou vazia) com e sem variantId
        { product: prodSemVariants, quantity: 2, variantId: "v-antiga" },
        { product: prodSemVariants, quantity: 1 },
        { product: prodVariantsVazio, quantity: 1, variantId: "v-antiga" },
        { product: prodEstoqueZero, quantity: 1 },
        // Repetição de variantId dentro de outrasVariantIds (não auto-desconta em dobro)
        {
          product: prodComRepeticao,
          quantity: 3,
          variantId: "r-1",
          outrasVariantIds: ["r-1", "r-2", "r-2"],
        },
        // Estoque estourado (outra linha leva 5 de uma variante com 2 -> resultado negativo -3)
        {
          product: prodEstourado,
          quantity: 5,
          variantId: "e-cor",
          outrasVariantIds: ["e-a"],
        },
        {
          product: prodEstourado,
          quantity: 1,
          variantId: "e-cor",
          outrasVariantIds: ["e-b"],
        },
      ];

      const mapa = fn!(cart);

      for (const item of cart) {
        if (!item?.product?.id) continue;
        const esperado = estoqueReferencia(cart, item);
        expect(
          mapa.get(chaveDoItem(item)),
          `divergência em ${chaveDoItem(item)}`,
        ).toBe(esperado);
      }

      // Verificações explícitas de valores-chave para evitar acordo circular
      // v-azul tem 5; linhas usam 2 (p) + 1 (m) + 1 (g) + 1 (gg) = 5.
      // Azul+P: v-azul sobra 5 - (1+1+1) = 2; v-p tem 4 - 2 (verde+p) = 2 -> min(2, 2) = 2
      expect(mapa.get("camiseta-v-azul~v-p")).toBe(2);
      // Verde+P: v-verde tem 8 - (1+1) = 6; v-p tem 4 - 2 (azul+p) = 2 -> min(6, 2) = 2
      expect(mapa.get("camiseta-v-verde~v-p")).toBe(2);
      // Principal inativa = 0; segunda inativa = 0; segunda fantasma = 0; principal sumida = 0
      expect(mapa.get("camiseta-v-off~v-m")).toBe(0);
      expect(mapa.get("camiseta-v-verde~v-tam-off")).toBe(0);
      expect(mapa.get("camiseta-v-verde~v-fantasma")).toBe(0);
      expect(mapa.get("camiseta-v-sumida")).toBe(0);
      // Sem variantId (9) e variantId "default" (3) não colidem
      expect(mapa.get("literal-default-")).toBe(9);
      expect(mapa.get("literal-default-default")).toBe(3);
      // Sem auto-desconto na repetição (r-1: 5, r-2: 6 -> min 5)
      expect(mapa.get("repetido-r-1~r-2")).toBe(5);
      // Estoque estourado negativo preservado (-3 para e-b)
      expect(mapa.get("estourado-e-cor~e-b")).toBe(-3);
    });

    it("linha com quantity undefined/NaN não contamina com NaN o próprio estoque nem o de irmãs", () => {
      const fn = (
        CartItemsListMod as {
          calcularEstoquePorChave?: (
            cart: readonly CartItem[],
          ) => Map<string, number>;
        }
      ).calcularEstoquePorChave;

      expect(fn).toBeTypeOf("function");

      const prod = produto("p-qtd-ruim", {
        variants: [
          variacao("v-a", "Cor", 5, { productId: "p-qtd-ruim" }),
          variacao("v-p", "Tamanho", 10, { productId: "p-qtd-ruim" }),
          variacao("v-m", "Tamanho", 10, { productId: "p-qtd-ruim" }),
        ],
      });

      const cart: CartItem[] = [
        {
          product: prod,
          quantity: undefined as unknown as number,
          variantId: "v-a",
          outrasVariantIds: ["v-p"],
        },
        {
          product: prod,
          quantity: 2,
          variantId: "v-a",
          outrasVariantIds: ["v-m"],
        },
      ];

      const mapa = fn!(cart);
      expect(mapa.get("p-qtd-ruim-v-a~v-p")).toBe(3);
      expect(mapa.get("p-qtd-ruim-v-a~v-m")).toBe(5);
    });
  });

  describe("3. React.memo em CartItemsList: atualizar 1 item não re-renderiza os demais e preserva estoque compartilhado", () => {
    it("alterar a quantidade de 1 item independente re-renderiza só ele; os demais ficam em 1 render", async () => {
      const { CartItemsList } = CartItemsListMod;
      const itemA: CartItem = { product: produto("A"), quantity: 1 };
      const itemB: CartItem = { product: produto("B"), quantity: 1 };
      const itemC: CartItem = { product: produto("C"), quantity: 1 };
      const onUpdateQuantity = vi.fn();
      const onRemove = vi.fn();
      const handleClearCart = vi.fn();

      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={[itemA, itemB, itemC]}
            removingId={null}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
            handleClearCart={handleClearCart}
          />,
        );
      });

      expect(estado.rendersPorProduto.get("Produto A")).toBe(1);
      expect(estado.rendersPorProduto.get("Produto B")).toBe(1);
      expect(estado.rendersPorProduto.get("Produto C")).toBe(1);

      // Atualiza apenas itemA (mantendo as referências de itemB e itemC)
      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={[{ ...itemA, quantity: 2 }, itemB, itemC]}
            removingId={null}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
            handleClearCart={handleClearCart}
          />,
        );
      });

      expect(estado.rendersPorProduto.get("Produto A")).toBe(2);
      expect(estado.rendersPorProduto.get("Produto B")).toBe(1);
      expect(estado.rendersPorProduto.get("Produto C")).toBe(1);
    });

    it("estoque compartilhado continua re-renderizando a linha irmã que divide variação, sem re-renderizar produto alheio", async () => {
      const { CartItemsList } = CartItemsListMod;
      const camiseta = produto("camiseta", {
        stock: 99,
        variants: [
          variacao("v-azul", "Cor", 5, { productId: "camiseta" }),
          variacao("v-p", "Tamanho", 50, { productId: "camiseta" }),
          variacao("v-m", "Tamanho", 50, { productId: "camiseta" }),
        ],
      });
      const azulP: CartItem = {
        product: camiseta,
        quantity: 1,
        variantId: "v-azul",
        outrasVariantIds: ["v-p"],
        variantNames: "Cor: Azul, Tamanho: P",
      };
      const azulM: CartItem = {
        product: camiseta,
        quantity: 1,
        variantId: "v-azul",
        outrasVariantIds: ["v-m"],
        variantNames: "Cor: Azul, Tamanho: M",
      };
      const outro: CartItem = { product: produto("Alheio"), quantity: 1 };
      const onUpdateQuantity = vi.fn();
      const onRemove = vi.fn();
      const handleClearCart = vi.fn();

      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={[azulP, azulM, outro]}
            removingId={null}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
            handleClearCart={handleClearCart}
          />,
        );
      });

      const nomeP = "Produto camiseta (Cor: Azul, Tamanho: P)";
      const nomeM = "Produto camiseta (Cor: Azul, Tamanho: M)";
      expect(estado.rendersPorProduto.get(nomeP)).toBe(1);
      expect(estado.rendersPorProduto.get(nomeM)).toBe(1);
      expect(estado.rendersPorProduto.get("Produto Alheio")).toBe(1);
      expect(estado.maxQuantityPorProduto.get(nomeM)).toBe(4);

      // Aumenta Azul+P de 1 para 2: Azul+M cai de teto 4 para teto 3 ("Só 3 restantes")
      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={[{ ...azulP, quantity: 2 }, azulM, outro]}
            removingId={null}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
            handleClearCart={handleClearCart}
          />,
        );
      });

      expect(estado.rendersPorProduto.get(nomeP)).toBe(2);
      expect(estado.rendersPorProduto.get(nomeM)).toBe(2);
      expect(estado.maxQuantityPorProduto.get(nomeM)).toBe(3);
      expect(hospedeiro.textContent).toContain("Só 3 restantes");
      // O produto de outro id não foi tocado nem divide variação: não re-renderiza!
      expect(estado.rendersPorProduto.get("Produto Alheio")).toBe(1);
    });

    it("removingIds concorrente preserva motion.div layout={algumRemovendo} e não re-renderiza card alheio quando outro entra em remoção", async () => {
      const { CartItemsList } = CartItemsListMod;
      const itens: CartItem[] = [
        { product: produto("A"), quantity: 1 },
        { product: produto("B"), quantity: 1 },
        { product: produto("C"), quantity: 1 },
      ];
      const onUpdateQuantity = vi.fn();
      const onRemove = vi.fn();
      const handleClearCart = vi.fn();

      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={itens}
            removingId={null}
            removingIds={new Set()}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
            handleClearCart={handleClearCart}
          />,
        );
      });

      const layouts = () =>
        Array.from(
          hospedeiro.querySelectorAll<HTMLElement>("[data-motion-layout]"),
        ).map((el) => el.dataset.motionLayout);

      expect(layouts()).toEqual(["false", "false", "false"]);
      expect(estado.rendersPorProduto.get("Produto C")).toBe(1);

      // A entra em remoção -> algumRemovendo passa de false para true
      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={itens}
            removingId="A-default"
            removingIds={new Set(["A-default"])}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
            handleClearCart={handleClearCart}
          />,
        );
      });

      expect(layouts()).toEqual(["true", "true", "true"]);
      const rendersCAposPrimeiraRemocao =
        estado.rendersPorProduto.get("Produto C");

      // B também entra em remoção -> para C, estaRemovendo segue false e algumRemovendo segue true
      await act(async () => {
        raiz.render(
          <CartItemsList
            cart={itens}
            removingId="B-default"
            removingIds={new Set(["A-default", "B-default"])}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
            handleClearCart={handleClearCart}
          />,
        );
      });

      expect(layouts()).toEqual(["true", "true", "true"]);
      expect(estado.rendersPorProduto.get("Produto C")).toBe(
        rendersCAposPrimeiraRemocao,
      );
    });
  });

  describe("4. CartView: handleRemove estável (cartRef) e handleClearCart em useCallback preservam React.memo", () => {
    it("atualizar quantidade de 1 item em CartView não re-renderiza os demais cards", async () => {
      const onNavigate = vi.fn();

      function HospedeiroControlado() {
        const [cart, setCart] = useState<CartItem[]>(() => [
          { product: produto("A"), quantity: 1 },
          { product: produto("B"), quantity: 1 },
        ]);
        const onUpdateQuantity = useCallback(
          (productId: string, quantity: number) => {
            setCart((atual) =>
              atual.map((linha) =>
                linha.product.id === productId ? { ...linha, quantity } : linha,
              ),
            );
          },
          [],
        );
        return (
          <CartView
            cart={cart}
            onUpdateQuantity={onUpdateQuantity}
            onNavigate={onNavigate}
          />
        );
      }

      await act(async () => {
        raiz.render(<HospedeiroControlado />);
      });

      const rendersAAntes = estado.rendersPorProduto.get("Produto A") ?? 0;
      const rendersBAntes = estado.rendersPorProduto.get("Produto B") ?? 0;
      expect(rendersAAntes).toBeGreaterThanOrEqual(1);
      expect(rendersBAntes).toBeGreaterThanOrEqual(1);

      const aumentarA = hospedeiro.querySelector<HTMLButtonElement>(
        'button[aria-label="Aumentar quantidade de Produto A"]',
      );
      expect(aumentarA).not.toBeNull();

      await act(async () => {
        aumentarA?.click();
      });

      expect(estado.rendersPorProduto.get("Produto A")).toBe(rendersAAntes + 1);
      // handleRemove não muda com cart + CartItemCard não recebe cart -> Produto B intacto!
      expect(estado.rendersPorProduto.get("Produto B")).toBe(rendersBAntes);
    });

    it("re-render de CartView por estado alheio (statusDoFrete) não re-renderiza CartItemsList graças a handleClearCart estável", async () => {
      const onNavigate = vi.fn();
      const onUpdateQuantity = vi.fn();
      const cartFixo: CartItem[] = [
        { product: produto("A"), quantity: 1 },
        { product: produto("B"), quantity: 1 },
      ];

      await act(async () => {
        raiz.render(
          <CartView
            cart={cartFixo}
            onUpdateQuantity={onUpdateQuantity}
            onNavigate={onNavigate}
          />,
        );
      });

      const reduceSpy = vi.spyOn(cartFixo, "reduce");
      const rendersAAntes = estado.rendersPorProduto.get("Produto A") ?? 0;
      const rendersBAntes = estado.rendersPorProduto.get("Produto B") ?? 0;
      expect(estado.dispararStatusFrete).not.toBeNull();

      await act(async () => {
        estado.dispararStatusFrete?.("cotando");
      });

      // Com `cartFixo` inalterado, os useMemos do CartView não rodam `reduce`;
      // quem chamaria `cartFixo.reduce` seria apenas um re-render indevido do
      // próprio CartItemsList (quebra do React.memo por handleClearCart instável).
      expect(reduceSpy).not.toHaveBeenCalled();
      expect(estado.rendersPorProduto.get("Produto A")).toBe(rendersAAntes);
      expect(estado.rendersPorProduto.get("Produto B")).toBe(rendersBAntes);
    });

    it("handleRemove via cartRef lê o carrinho mais recente após mutações e devolve o foco ao vizinho certo", async () => {
      vi.useFakeTimers();
      const onNavigate = vi.fn();

      function HospedeiroComReordenacao() {
        const [cart, setCart] = useState<CartItem[]>(() => [
          { product: produto("A"), quantity: 1 },
          { product: produto("B"), quantity: 1 },
          { product: produto("C"), quantity: 1 },
        ]);
        const onRemove = useCallback((productId: string) => {
          setCart((atual) =>
            atual.filter((linha) => linha.product.id !== productId),
          );
        }, []);
        return (
          <>
            <button
              type="button"
              data-testid="inserir-no-inicio"
              onClick={() =>
                setCart((atual) => [
                  { product: produto("Z"), quantity: 1 },
                  ...atual,
                ])
              }
            >
              Inserir Z
            </button>
            <CartView cart={cart} onRemove={onRemove} onNavigate={onNavigate} />
          </>
        );
      }

      await act(async () => {
        raiz.render(<HospedeiroComReordenacao />);
      });

      // Muda o cart depois da montagem (agora B está no índice 2, seguido de C no índice 3)
      const botaoInserir = hospedeiro.querySelector<HTMLButtonElement>(
        '[data-testid="inserir-no-inicio"]',
      );
      expect(botaoInserir).not.toBeNull();
      await act(async () => {
        botaoInserir?.click();
      });

      const lixeiraB = hospedeiro.querySelector<HTMLButtonElement>(
        '[data-remover-item="B-default"]',
      );
      expect(lixeiraB).not.toBeNull();
      act(() => {
        lixeiraB?.focus();
        lixeiraB?.click();
      });

      await act(async () => {
        vi.advanceTimersByTime(350);
      });

      const lixeiraC = hospedeiro.querySelector<HTMLButtonElement>(
        '[data-remover-item="C-default"]',
      );
      expect(lixeiraC).not.toBeNull();
      expect(document.activeElement).toBe(lixeiraC);
    });
  });
});
