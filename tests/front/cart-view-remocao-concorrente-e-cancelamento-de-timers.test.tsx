// @vitest-environment jsdom
//
// Blindagem RISCO ALTO L13 — Achado 1 (`CartView.tsx` + `CartItemsList.tsx`):
//   1. Clique duplo no mesmo tick ou dentro dos 300ms não agenda duas remoções.
//   2. Duas remoções simultâneas (itens A e B) mantêm os dois esmaecidos e
//      travam cada lixeira sem uma limpar o estado visual da outra antes da hora.
//   3. Desmontar, trocar de conta (`usuarioId`), confirmar `clearCart` ou a
//      linha sumir do carrinho antes dos 300ms cancela o timer pendente.
//   4. `CartItemsList` preserva `removingId: string | null` e aceita
//      `removingIds?: ReadonlySet<string>` opcional, com `aria-disabled` (sem
//      atributo HTML `disabled`).
import type { CartItem } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  user: { id: "u1" } as null | { id: string },
  removeFromCart: vi.fn(),
  clearCart: vi.fn(),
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

function item(id: string): CartItem {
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
  };
}

describe("CartView + CartItemsList — remoção concorrente e cancelamento de timers", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    estado.user = { id: "u1" };
    estado.removeFromCart.mockReset();
    estado.clearCart.mockReset();
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const botaoRemover = (id: string) =>
    hospedeiro.querySelector<HTMLButtonElement>(
      `[data-remover-item="${id}-default"]`,
    );

  const cardDoItem = (id: string) =>
    botaoRemover(id)?.closest(".z-10") as HTMLElement | null;

  it("duplo clique no mesmo tick e dentro de 300ms chama onRemove uma única vez", async () => {
    const { CartView } = await import("@/views/customer/CartView");
    const onRemove = vi.fn();
    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });

    const btn = botaoRemover("A");
    expect(btn).not.toBeNull();
    // Dois cliques no mesmo tick (antes do re-render).
    act(() => {
      btn?.click();
      btn?.click();
    });
    expect(btn?.getAttribute("aria-disabled")).toBe("true");
    expect(btn?.hasAttribute("disabled")).toBe(false);

    // Terceiro clique já após o re-render, ainda dentro dos 300ms.
    act(() => {
      vi.advanceTimersByTime(100);
      botaoRemover("A")?.click();
    });

    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("A", undefined);
  });

  it("remoção concorrente de A e B mantém ambos esmaecidos e conclui os dois sem limpar B cedo", async () => {
    const { CartView } = await import("@/views/customer/CartView");
    const onRemove = vi.fn();
    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A"), item("B")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });

    act(() => {
      botaoRemover("A")?.click();
    });
    act(() => {
      vi.advanceTimersByTime(150);
      botaoRemover("B")?.click();
    });

    // Ambos estão em remoção simultânea: os dois cards ficam esmaecidos.
    expect(cardDoItem("A")?.classList.contains("opacity-50")).toBe(true);
    expect(cardDoItem("B")?.classList.contains("opacity-50")).toBe(true);
    expect(botaoRemover("A")?.getAttribute("aria-disabled")).toBe("true");
    expect(botaoRemover("B")?.getAttribute("aria-disabled")).toBe("true");

    // Aos 300ms, A dispara; B ainda falta 150ms e deve continuar esmaecido!
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("A", undefined);
    expect(cardDoItem("B")?.classList.contains("opacity-50")).toBe(true);

    // Aos 450ms totais, B dispara.
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(onRemove).toHaveBeenCalledTimes(2);
    expect(onRemove).toHaveBeenLastCalledWith("B", undefined);
    expect(cardDoItem("B")?.classList.contains("opacity-50")).toBe(false);
  });

  it("desmontar CartView antes dos 300ms cancela o timer e não remove nada", async () => {
    const { CartView } = await import("@/views/customer/CartView");
    const onRemove = vi.fn();
    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });

    act(() => {
      botaoRemover("A")?.click();
    });
    act(() => {
      raiz.unmount();
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onRemove).not.toHaveBeenCalled();
    expect(estado.removeFromCart).not.toHaveBeenCalled();
  });

  it("troca de usuarioId antes dos 300ms cancela o timer pendente e limpa esmaecimento", async () => {
    const { CartView } = await import("@/views/customer/CartView");
    const onRemove = vi.fn();
    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });

    act(() => {
      botaoRemover("A")?.click();
    });
    expect(cardDoItem("A")?.classList.contains("opacity-50")).toBe(true);

    estado.user = { id: "u2" };
    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });
    expect(cardDoItem("A")?.classList.contains("opacity-50")).toBe(false);

    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onRemove).not.toHaveBeenCalled();
  });

  it("se a linha sai do cart antes dos 300ms e volta depois, o timer antigo não remove a linha nova", async () => {
    const { CartView } = await import("@/views/customer/CartView");
    const onRemove = vi.fn();

    await act(async () => {
      raiz.render(
        <CartView
          cart={[item("A"), item("B")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });

    act(() => {
      botaoRemover("A")?.click();
    });

    // Aos 100ms, A sai do carrinho externamente (ex.: outra aba / realtime).
    await act(async () => {
      vi.advanceTimersByTime(100);
      raiz.render(
        <CartView
          cart={[item("B")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });
    // Aos 150ms, a cliente recoloca A no carrinho.
    await act(async () => {
      vi.advanceTimersByTime(50);
      raiz.render(
        <CartView
          cart={[item("A"), item("B")]}
          onNavigate={vi.fn()}
          onRemove={onRemove}
        />,
      );
    });
    // Passam os 300ms originais: o timer antigo de A foi cancelado!
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(onRemove).not.toHaveBeenCalled();
    expect(cardDoItem("A")?.classList.contains("opacity-50")).toBe(false);
  });

  it("confirmar esvaziar carrinho cancela timer de remoção em andamento", async () => {
    const { CartView } = await import("@/views/customer/CartView");
    const onRemove = vi.fn();
    // >50 itens faz aparecer o botão "Esvaziar carrinho" na lista.
    const muitos = Array.from({ length: 51 }, (_, idx) => item(`p-${idx}`));
    await act(async () => {
      raiz.render(
        <CartView cart={muitos} onNavigate={vi.fn()} onRemove={onRemove} />,
      );
    });

    act(() => {
      botaoRemover("p-0")?.click();
    });

    // Abre o AlertDialog de esvaziar carrinho.
    const botaoAbrir = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Esvaziar carrinho",
    );
    expect(botaoAbrir).toBeTruthy();
    act(() => {
      botaoAbrir?.click();
    });

    // Confirma no AlertDialog (portal no body).
    const botoesConfirmar = Array.from(
      document.body.querySelectorAll("button"),
    ).filter((b) => b.textContent?.trim() === "Esvaziar carrinho");
    const confirmar = botoesConfirmar.at(-1);
    expect(confirmar).toBeTruthy();
    act(() => {
      confirmar?.click();
    });

    expect(estado.clearCart).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("CartItemsList isolado aceita removingIds opcional (sem quebrar removingId) e bloqueia clique via aria-disabled", async () => {
    const { CartItemsList } = await import(
      "@/components/ui/custom/CartItemsList"
    );
    const onRemove = vi.fn();
    await act(async () => {
      raiz.render(
        <CartItemsList
          cart={[item("A"), item("B")]}
          removingId={null}
          removingIds={new Set(["A-default"])}
          onUpdateQuantity={vi.fn()}
          onRemove={onRemove}
          handleClearCart={vi.fn()}
        />,
      );
    });

    expect(cardDoItem("A")?.classList.contains("opacity-50")).toBe(true);
    expect(cardDoItem("B")?.classList.contains("opacity-50")).toBe(false);
    expect(botaoRemover("A")?.getAttribute("aria-disabled")).toBe("true");
    expect(botaoRemover("A")?.hasAttribute("disabled")).toBe(false);
    expect(botaoRemover("B")?.getAttribute("aria-disabled")).toBeNull();

    act(() => {
      botaoRemover("A")?.click();
    });
    expect(onRemove).not.toHaveBeenCalled();

    act(() => {
      botaoRemover("B")?.click();
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("B", undefined);
  });
});
