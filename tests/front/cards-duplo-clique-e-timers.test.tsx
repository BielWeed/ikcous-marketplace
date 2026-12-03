// @vitest-environment jsdom
//
// ProductCard e PremiumOffers (`useAcoesDaOferta`):
// - duplo clique síncrono no mesmo `act` dispara `onAddToCart` /
//   `onAddToCartWithVariants` só 1 vez;
// - `entrou === 0` NÃO trava a ref (toque seguinte segue passando);
// - troca de `product.id` limpa timers e reseta o estado/ref para `idle`;
// - unmount durante loading/success limpa timers em `PremiumOffers` e
//   `ProductCard` (zero timer pendente e zero setState após unmount);
// - se `triggerFlyingCartAnimation` lançar erro, os timers já foram agendados
//   antes e o botão não fica preso em loading.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Product, ProductVariant } from "@/types";

const voar = vi.fn();
const vibrar = vi.fn();

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    message: vi.fn(),
    custom: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

vi.mock("@/utils/cartAnimation", () => ({
  triggerFlyingCartAnimation: (...args: unknown[]) => voar(...args),
  pontoDeSaidaVisivel: () => true,
}));

vi.mock("@/utils/haptic", () => ({
  haptic: {
    success: () => vibrar("success"),
    medium: () => vibrar("medium"),
    light: () => vibrar("light"),
    heavy: () => vibrar("heavy"),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const variantes: ProductVariant[] = [
  {
    id: "var-p",
    productId: "prod-1",
    name: "Tamanho",
    value: "P",
    stockIncrement: 5,
    active: true,
  },
  {
    id: "var-m",
    productId: "prod-1",
    name: "Tamanho",
    value: "M",
    stockIncrement: 3,
    active: true,
  },
];

function criarProduto(extra: Partial<Product> = {}): Product {
  return {
    id: "prod-1",
    name: "Camiseta Base",
    description: "Descrição de teste",
    price: 50,
    originalPrice: 80,
    images: ["https://example.com/img.png"],
    category: "roupas",
    stock: 10,
    sold: 3,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
    ...extra,
  };
}

describe("ProductCard — duplo clique síncrono, entrada 0, troca de produto e timers", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    voar.mockReset();
    vibrar.mockReset();
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    expect(vi.isFakeTimers()).toBe(false);
    expect(vi.isMockFunction(globalThis.setTimeout)).toBe(false);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1);
    });
  });

  async function renderizar(
    produto: Product,
    props: {
      onAddToCart?: (p: Product, e: React.MouseEvent) => unknown;
      onAddToCartWithVariants?: (
        p: Product,
        variantId: string | undefined,
        variantNames: string,
        quantity?: number,
      ) => unknown;
    } = {},
  ) {
    const { ProductCard } = await import("@/components/ui/custom/ProductCard");
    await act(async () => {
      raiz.render(
        <ProductCard
          product={produto}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onClick={vi.fn()}
          showRating={false}
          onAddToCart={props.onAddToCart}
          onAddToCartWithVariants={props.onAddToCartWithVariants}
        />,
      );
    });
  }

  const botao = () =>
    hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="product-card-action"]',
    )!;
  const cta = () =>
    document.querySelector<HTMLButtonElement>(
      'button[data-testid="product-card-options-add"]',
    )!;
  const chip = (texto: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === texto,
    )!;

  it("duplo clique síncrono no botão 'Carrinho' dispara onAddToCart só 1 vez", async () => {
    vi.useFakeTimers();
    const onAddToCart = vi.fn(() => 1);
    await renderizar(criarProduto(), { onAddToCart });

    await act(async () => {
      botao().click();
      botao().click();
    });

    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(voar).toHaveBeenCalledTimes(1);

    // Após concluir 600ms + 1500ms, volta a idle e aceita novo clique.
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    await act(async () => {
      botao().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(2);
  });

  it("duplo clique síncrono no 'Adicionar' da FolhaDeOpcoes dispara onAddToCartWithVariants só 1 vez e trava troca de opção no mesmo quadro", async () => {
    vi.useFakeTimers();
    const onAddToCartWithVariants = vi.fn(() => 1);
    await renderizar(criarProduto({ stock: 99, variants: variantes }), {
      onAddToCartWithVariants,
    });

    await act(async () => {
      botao().click();
    });
    await act(async () => {
      chip("M").click();
    });
    // Reabre o eixo Tamanho para que o chip "P" esteja clicável no mesmo quadro
    const gatilhoTamanho = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.getAttribute("aria-label")?.includes("Tamanho: M"))!;
    await act(async () => {
      gatilhoTamanho.click();
    });
    const chipP = chip("P");
    await act(async () => {
      cta().click();
      cta().click();
      chipP.click();
    });

    expect(onAddToCartWithVariants).toHaveBeenCalledTimes(1);
    // A escolha permaneceu "M" porque escolherOpcaoDoEixo checou cartStatusRef.current.
    expect(
      Array.from(document.querySelectorAll<HTMLButtonElement>("button")).some(
        (b) => b.getAttribute("aria-label")?.includes("Tamanho: M"),
      ),
    ).toBe(true);
  });

  it("entrou === 0 não trava cartStatusRef: dois cliques síncronos seguem chamando onAddToCart", async () => {
    vi.useFakeTimers();
    const onAddToCart = vi.fn(() => 0);
    await renderizar(criarProduto(), { onAddToCart });

    await act(async () => {
      botao().click();
      botao().click();
    });

    expect(onAddToCart).toHaveBeenCalledTimes(2);
    expect(voar).not.toHaveBeenCalled();
  });

  it("trocar product.id durante loading limpa timers e reseta o card para idle", async () => {
    vi.useFakeTimers();
    const onAddToCart = vi.fn(() => 1);
    await renderizar(criarProduto({ id: "prod-a" }), { onAddToCart });

    await act(async () => {
      botao().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(botao().textContent).toMatch(/salvando/i);

    await renderizar(criarProduto({ id: "prod-b" }), { onAddToCart });
    expect(botao().textContent).toMatch(/carrinho/i);

    await act(async () => {
      botao().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(2);
  });

  it("agenda o timer de saída do loading ANTES de chamar triggerFlyingCartAnimation", async () => {
    vi.useFakeTimers();
    let timersNoMomentoDoVoo = -1;
    voar.mockImplementationOnce(() => {
      timersNoMomentoDoVoo = vi.getTimerCount();
    });
    const onAddToCart = vi.fn(() => 1);
    await renderizar(criarProduto(), { onAddToCart });

    await act(async () => {
      botao().click();
    });

    expect(timersNoMomentoDoVoo).toBeGreaterThan(0);
  });

  it("unmount durante loading limpa timers pendentes sem disparar callback ou setState pós-unmount", async () => {
    vi.useFakeTimers();
    const erroDeConsole = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const setSpy = vi.spyOn(globalThis, "setTimeout");
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    const onAddToCart = vi.fn(() => 1);
    await renderizar(criarProduto(), { onAddToCart });

    setSpy.mockClear();
    clearSpy.mockClear();

    await act(async () => {
      botao().click();
    });
    expect(botao().textContent).toMatch(/salvando/i);
    const indiceLoading = setSpy.mock.calls.findIndex(
      ([, delay]) => delay === 600,
    );
    expect(indiceLoading).toBeGreaterThanOrEqual(0);
    const handleLoading = setSpy.mock.results.at(indiceLoading)?.value;
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    setSpy.mockClear();
    clearSpy.mockClear();

    act(() => {
      raiz.unmount();
    });

    expect(clearSpy).toHaveBeenCalledWith(handleLoading);
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(setSpy).not.toHaveBeenCalled();
    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(erroDeConsole).not.toHaveBeenCalled();
  });
});

describe("PremiumOffers (useAcoesDaOferta) — duplo clique síncrono, entrada 0, troca de produto e cleanup de timers", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    voar.mockReset();
    vibrar.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montar(produto: Product, onAddToCart: () => unknown) {
    const { useAcoesDaOferta } = await import(
      "@/components/ui/custom/PremiumOffers"
    );
    function Sonda({ prod }: { prod: Product }) {
      const acoes = useAcoesDaOferta({
        product: prod,
        onProductClick: () => {},
        onToggleFavorite: () => {},
        onAddToCart,
      });
      return (
        <button type="button" onClick={acoes.handleAddToCartClick}>
          {acoes.cartStatus}
        </button>
      );
    }
    await act(async () => {
      raiz.render(<Sonda prod={produto} />);
    });
    return {
      botao: () => hospedeiro.querySelector<HTMLButtonElement>("button")!,
      rerender: async (novoProd: Product) => {
        await act(async () => {
          raiz.render(<Sonda prod={novoProd} />);
        });
      },
    };
  }

  it("duplo clique síncrono no mesmo act dispara onAddToCart só 1 vez", async () => {
    vi.useFakeTimers();
    const onAddToCart = vi.fn(() => 1);
    const { botao } = await montar(criarProduto(), onAddToCart);

    await act(async () => {
      botao().click();
      botao().click();
    });

    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(voar).toHaveBeenCalledTimes(1);
    expect(botao().textContent).toBe("loading");

    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(botao().textContent).toBe("success");

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(botao().textContent).toBe("idle");

    await act(async () => {
      botao().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(2);
  });

  it("entrou === 0 não trava cartStatusRef: cliques seguintes continuam aceitos", async () => {
    vi.useFakeTimers();
    const onAddToCart = vi.fn(() => 0);
    const { botao } = await montar(criarProduto(), onAddToCart);

    await act(async () => {
      botao().click();
      botao().click();
    });

    expect(onAddToCart).toHaveBeenCalledTimes(2);
    expect(botao().textContent).toBe("idle");
    expect(voar).not.toHaveBeenCalled();
  });

  it("trocar product.id limpa timers pendentes e reseta cartStatus para idle", async () => {
    vi.useFakeTimers();
    const onAddToCart = vi.fn(() => 1);
    const { botao, rerender } = await montar(
      criarProduto({ id: "oferta-1" }),
      onAddToCart,
    );

    await act(async () => {
      botao().click();
    });
    expect(botao().textContent).toBe("loading");
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await rerender(criarProduto({ id: "oferta-2" }));
    expect(botao().textContent).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      botao().click();
    });
    expect(onAddToCart).toHaveBeenCalledTimes(2);
  });

  it("agenda o timer de saída do loading ANTES de chamar triggerFlyingCartAnimation", async () => {
    vi.useFakeTimers();
    let timersNoMomentoDoVoo = -1;
    voar.mockImplementationOnce(() => {
      timersNoMomentoDoVoo = vi.getTimerCount();
    });
    const onAddToCart = vi.fn(() => 1);
    const { botao } = await montar(criarProduto(), onAddToCart);

    await act(async () => {
      botao().click();
    });

    expect(timersNoMomentoDoVoo).toBeGreaterThan(0);
  });

  it("unmount durante loading limpa os timers (zero timer pendente e zero setState após unmount)", async () => {
    vi.useFakeTimers();
    const erroDeConsole = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const onAddToCart = vi.fn(() => 1);
    const { botao } = await montar(criarProduto(), onAddToCart);

    await act(async () => {
      botao().click();
    });
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    act(() => {
      raiz.unmount();
    });
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(erroDeConsole).not.toHaveBeenCalled();
  });
});
