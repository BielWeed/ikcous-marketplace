// @vitest-environment jsdom
//
// Território 4 — Lote B (`CartView.tsx` — Resíduo Achado 2):
//   1. [A, B] -> clica lixeira de A (t=0) -> clica "Finalizar Compra" (t=100ms):
//      conclui a remoção de A imediatamente (1 chamada), sem timer sobrando aos
//      300ms, e segue ao checkout com B.
//   2. Único item [A] (ou todos os itens marcados) -> lixeira (t=0) ->
//      "Finalizar Compra" (t=100ms): conclui a remoção na hora e NÃO chama
//      onNavigate("checkout") nem relê o catálogo.
//   3. [A, B] -> clica lixeira de A (t=0) -> troca para aba "Meus pedidos" ou
//      isActive=false (t=100ms): conclui a remoção imediatamente (sem item
//      fantasma ao voltar e sem timer aos 300ms).
//   4. Controle: troca de usuarioId simultânea a isActive=false continua
//      cancelando sem remover (preserva contrato do commit 517903d55).
//   5. Variações distintas do mesmo produto: remover apenas uma variação e ir
//      ao checkout conclui só a variação marcada e prossegue com a restante.
import type { CartItem } from "@/types";
import type { CartView as CartViewComponent } from "@/views/customer/CartView";
import { act, useEffect, useState } from "react";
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
  user: { id: "u1" } as null | { id: string },
  removeFromCart: vi.fn(),
  clearCart: vi.fn(),
  renovarCarrinhoPeloCatalogo: vi.fn<() => Promise<void>>(),
  fetchUserOrders: vi.fn().mockResolvedValue([]),
  fetchAddresses: vi.fn(),
  pedidosVazios: [] as never[],
  enderecosVazios: [] as never[],
}));

vi.mock("framer-motion", async (importOriginal) => {
  const real = await importOriginal<typeof import("framer-motion")>();
  const { createElement, forwardRef } = await import("react");
  const motion = Object.fromEntries(
    ["div", "span", "button"].map((tag) => [
      tag,
      forwardRef<HTMLElement, Record<string, unknown>>((props, ref) => {
        const dom = { ...props };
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
          // eslint-disable-next-line security/detect-object-injection -- teste: lista fixa de props de animacao
          delete dom[chave];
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

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 10, freeShippingMin: 0 } }),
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
    renovarCarrinhoPeloCatalogo: estado.renovarCarrinhoPeloCatalogo,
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
    fetchUserOrders: estado.fetchUserOrders,
    orders: estado.pedidosVazios,
    ordersLoadError: null,
    loading: false,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: estado.enderecosVazios,
    fetchAddresses: estado.fetchAddresses,
    loading: false,
    erroAoCarregar: false,
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: estado.user }),
}));
vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function item(id: string, variantId?: string, variantNames?: string): CartItem {
  return {
    product: {
      id,
      name: `Item ${id}`,
      description: "",
      price: 10,
      images: [],
      category: "Teste",
      stock: 5,
      sold: 0,
      isActive: true,
      isBestseller: false,
      freeShipping: false,
      createdAt: new Date(0).toISOString(),
    },
    quantity: 1,
    ...(variantId ? { variantId } : {}),
    ...(variantNames ? { variantNames } : {}),
  };
}

describe("CartView — flush síncrono de remoção ao ir pro checkout ou sair da aba", () => {
  let CartView: typeof CartViewComponent;
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeAll(async () => {
    ({ CartView } = await import("@/views/customer/CartView"));
  });

  beforeEach(() => {
    vi.useFakeTimers();
    estado.user = { id: "u1" };
    estado.removeFromCart.mockReset();
    estado.clearCart.mockReset();
    estado.renovarCarrinhoPeloCatalogo.mockReset();
    estado.renovarCarrinhoPeloCatalogo.mockResolvedValue(undefined);
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => void armazem.set(k, v),
      removeItem: (k: string) => void armazem.delete(k),
    });
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const botaoRemover = (chave: string) =>
    hospedeiro.querySelector<HTMLButtonElement>(
      `[data-remover-item="${chave}"]`,
    );

  const botaoFinalizar = () =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Finalizar Compra"),
    ) ?? null;

  const abaPedidos = () =>
    hospedeiro.querySelector<HTMLButtonElement>("#tab-orders");

  const abaCarrinho = () =>
    hospedeiro.querySelector<HTMLButtonElement>("#tab-cart");

  it("[A, B] -> clica lixeira de A (t=0) -> clica Finalizar Compra (t=100ms): remove A na hora, sem timer aos 300ms, e navega ao checkout com B", async () => {
    const onNavigate = vi.fn();
    const onRemoveSpy = vi.fn();
    let carrinhoAtual: CartItem[] = [];

    function CarrinhoControlado() {
      const [cart, setCart] = useState<CartItem[]>([item("A"), item("B")]);
      useEffect(() => {
        carrinhoAtual = cart;
      }, [cart]);
      return (
        <CartView
          cart={cart}
          onNavigate={onNavigate}
          onRemove={(productId, variantId) => {
            onRemoveSpy(productId, variantId);
            setCart((atual) =>
              atual.filter(
                (i) => i.product.id !== productId || i.variantId !== variantId,
              ),
            );
          }}
        />
      );
    }

    await act(async () => {
      raiz.render(<CarrinhoControlado />);
    });

    const lixeiraA = botaoRemover("A-default");
    expect(lixeiraA).not.toBeNull();
    act(() => {
      lixeiraA?.focus();
      lixeiraA?.click();
    });
    expect(onRemoveSpy).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(100);
      botaoFinalizar()?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Remoção de A concluída sincronamente no clique de Finalizar Compra.
    expect(onRemoveSpy).toHaveBeenCalledTimes(1);
    expect(onRemoveSpy).toHaveBeenCalledWith("A", undefined);
    expect(carrinhoAtual.map((i) => i.product.id)).toEqual(["B"]);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("checkout");

    // Aos 300ms+ nenhum timer velho dispara uma segunda remoção.
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(onRemoveSpy).toHaveBeenCalledTimes(1);
  });

  it("único item [A] -> clica lixeira de A (t=0) -> clica Finalizar Compra (t=100ms): remove A na hora e NÃO chama onNavigate('checkout')", async () => {
    const onNavigate = vi.fn();
    const onRemove = vi.fn();

    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A")]}
          onNavigate={onNavigate}
          onRemove={onRemove}
        />,
      );
    });

    act(() => {
      botaoRemover("A-default")?.click();
    });
    expect(onRemove).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(100);
      botaoFinalizar()?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("A", undefined);
    expect(estado.renovarCarrinhoPeloCatalogo).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("[A, B] -> marca A e B para remoção -> Finalizar Compra antes dos 300ms: remove ambos na hora e aborta ida ao checkout", async () => {
    const onNavigate = vi.fn();
    const onRemove = vi.fn();

    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A"), item("B")]}
          onNavigate={onNavigate}
          onRemove={onRemove}
        />,
      );
    });

    act(() => {
      botaoRemover("A-default")?.click();
      vi.advanceTimersByTime(50);
      botaoRemover("B-default")?.click();
    });

    await act(async () => {
      vi.advanceTimersByTime(50);
      botaoFinalizar()?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onRemove).toHaveBeenCalledTimes(2);
    expect(onRemove).toHaveBeenCalledWith("A", undefined);
    expect(onRemove).toHaveBeenCalledWith("B", undefined);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("[A, B] -> clica lixeira de A (t=0) -> troca para aba Meus pedidos (t=100ms): conclui remoção via contexto com comDesfazer, não rouba foco e sem item fantasma ao voltar", async () => {
    const onNavigate = vi.fn();

    await act(async () => {
      raiz.render(
        <CartView cart={[item("A"), item("B")]} onNavigate={onNavigate} />,
      );
    });

    const lixeiraA = botaoRemover("A-default");
    expect(lixeiraA).not.toBeNull();
    act(() => {
      lixeiraA?.focus();
      lixeiraA?.click();
    });
    expect(estado.removeFromCart).not.toHaveBeenCalled();

    const botaoAbaPedidos = abaPedidos();
    expect(botaoAbaPedidos).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(100);
      botaoAbaPedidos?.focus();
      botaoAbaPedidos?.click();
    });

    expect(estado.removeFromCart).toHaveBeenCalledTimes(1);
    expect(estado.removeFromCart).toHaveBeenCalledWith("A", undefined, {
      comDesfazer: true,
    });
    expect(document.activeElement).toBe(botaoAbaPedidos);

    // Volta à aba Carrinho (já só com B) e avança além de 300ms: nenhum timer velho dispara.
    await act(async () => {
      raiz.render(<CartView cart={[item("B")]} onNavigate={onNavigate} />);
      abaCarrinho()?.click();
      vi.advanceTimersByTime(500);
    });
    expect(estado.removeFromCart).toHaveBeenCalledTimes(1);
    expect(botaoRemover("A-default")).toBeNull();
  });

  it("[A, B] -> clica lixeira de A (t=0) -> isActive=false (t=100ms): conclui remoção imediatamente, não rouba foco para B e não dispara timer aos 300ms", async () => {
    const onNavigate = vi.fn();
    const onRemoveSpy = vi.fn();

    function CarrinhoControlado({ isActive }: { isActive: boolean }) {
      const [cart, setCart] = useState<CartItem[]>([item("A"), item("B")]);
      return (
        <CartView
          cart={cart}
          onNavigate={onNavigate}
          isActive={isActive}
          onRemove={(productId, variantId) => {
            onRemoveSpy(productId, variantId);
            setCart((atual) =>
              atual.filter(
                (i) => i.product.id !== productId || i.variantId !== variantId,
              ),
            );
          }}
        />
      );
    }

    await act(async () => {
      raiz.render(<CarrinhoControlado isActive={true} />);
    });

    const lixeiraA = botaoRemover("A-default");
    expect(lixeiraA).not.toBeNull();
    act(() => {
      lixeiraA?.focus();
      lixeiraA?.click();
    });
    expect(onRemoveSpy).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(100);
      raiz.render(<CarrinhoControlado isActive={false} />);
    });

    expect(onRemoveSpy).toHaveBeenCalledTimes(1);
    expect(onRemoveSpy).toHaveBeenCalledWith("A", undefined);
    // `concluirRemocoesPendentes()` zera `focoAoRemoverRef`: mesmo com a tela
    // escondida e B ainda no DOM, o foco NÃO é puxado para a lixeira de B.
    expect(botaoRemover("B-default")).not.toBeNull();
    expect(document.activeElement).not.toBe(botaoRemover("B-default"));

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(onRemoveSpy).toHaveBeenCalledTimes(1);
  });

  it("único item [A] -> Finalizar Compra entra em 'relendo' -> clica lixeira de A antes da releitura terminar: conclui remoção ao terminar e aborta ida ao checkout", async () => {
    let resolverReleitura!: () => void;
    estado.renovarCarrinhoPeloCatalogo.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolverReleitura = resolve;
        }),
    );

    const onNavigate = vi.fn();
    const onRemove = vi.fn();

    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A")]}
          onNavigate={onNavigate}
          onRemove={onRemove}
        />,
      );
    });

    // Inicia Finalizar Compra: releitura fica pendente (`estadoDaReleitura === "relendo"`).
    await act(async () => {
      botaoFinalizar()?.click();
    });
    expect(estado.renovarCarrinhoPeloCatalogo).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();

    // Durante a releitura, a cliente clica na lixeira do único item A.
    act(() => {
      vi.advanceTimersByTime(50);
      botaoRemover("A-default")?.click();
    });
    expect(onRemove).not.toHaveBeenCalled();

    // A releitura termina antes dos 300ms da lixeira: faz flush e aborta o checkout.
    await act(async () => {
      vi.advanceTimersByTime(50);
      resolverReleitura();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("A", undefined);
    expect(onNavigate).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("controle: troca de usuarioId simultânea a isActive=false continua cancelando sem remover", async () => {
    const onNavigate = vi.fn();
    const onRemove = vi.fn();

    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A"), item("B")]}
          onNavigate={onNavigate}
          onRemove={onRemove}
          isActive={true}
        />,
      );
    });

    act(() => {
      botaoRemover("A-default")?.click();
    });

    estado.user = { id: "u2" };
    await act(async () => {
      vi.advanceTimersByTime(100);
      raiz.render(
        <CartView
          cart={[item("A"), item("B")]}
          onNavigate={onNavigate}
          onRemove={onRemove}
          isActive={false}
        />,
      );
    });

    expect(onRemove).not.toHaveBeenCalled();
    expect(estado.removeFromCart).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(onRemove).not.toHaveBeenCalled();
    expect(estado.removeFromCart).not.toHaveBeenCalled();
  });

  it("duas variações do mesmo produto: remover só uma variação e ir ao checkout conclui apenas a variação removida e navega com a restante", async () => {
    const onNavigate = vi.fn();
    const onRemove = vi.fn();

    await act(async () => {
      raiz.render(
        <CartView
          cart={[
            item("blusa", "azul", "Cor: Azul"),
            item("blusa", "verde", "Cor: Verde"),
          ]}
          onNavigate={onNavigate}
          onRemove={onRemove}
        />,
      );
    });

    act(() => {
      botaoRemover("blusa-azul")?.click();
    });

    await act(async () => {
      vi.advanceTimersByTime(100);
      botaoFinalizar()?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("blusa", "azul");
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("checkout");
  });
});
