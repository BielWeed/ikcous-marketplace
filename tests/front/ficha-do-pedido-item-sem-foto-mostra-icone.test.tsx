// @vitest-environment jsdom
//
// Ficha do pedido no painel (OrderDetail): quando um item nao tem foto
// (image vazia ou so espacos, por produto sem imagem ou apagado), o
// LazyImage ficava com o esqueleto piscando para sempre porque o React 19
// nao escreve src="". Sem foto, a linha deve mostrar o icone de pacote no
// mesmo tamanho (size-12), sem <img> e sem esqueleto; com foto valida, a
// imagem continua aparecendo normalmente.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => {
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.in = vi.fn(() => Promise.resolve({ data: [], error: null }));
  builder.eq = vi.fn(() => builder);
  builder.abortSignal = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: null, error: null }),
  );
  return {
    supabase: {
      from: vi.fn(() => builder),
      rpc: vi.fn(() => Promise.resolve({ data: [], error: null })),
      functions: { invoke: vi.fn() },
      channel: vi.fn(),
      removeChannel: vi.fn(),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// LazyImage usa IntersectionObserver no mount; no jsdom disparamos como visivel
// para acionar o carregamento e o relogio de 150 ms do esqueleto.
class IntersectionObserverStub {
  private readonly aoObservar: IntersectionObserverCallback;
  constructor(aoObservar: IntersectionObserverCallback) {
    this.aoObservar = aoObservar;
  }
  observe(alvo: Element) {
    this.aoObservar(
      [{ isIntersecting: true, target: alvo } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

type ItemDoPedido = Order["items"][number];

function pedidoCom(items: ItemDoPedido[]): Order {
  const subtotal = items.reduce((soma, i) => soma + i.price * i.quantity, 0);
  return {
    id: "ped-sem-foto-123456",
    customer: {
      name: "Cliente Teste",
      whatsapp: "34999999999",
      address: "Rua das Flores",
      number: "123",
      neighborhood: "Centro",
      city: "Patos de Minas",
      state: "MG",
    },
    items,
    subtotal,
    shipping: 0,
    discount: 0,
    total: subtotal,
    paymentMethod: "pix",
    status: "pending",
    createdAt: "2026-09-01T14:32:00.000Z",
    updatedAt: "2026-09-01T14:32:00.000Z",
    cancelledAfterShipping: false,
  };
}

describe("OrderDetail — item sem foto mostra icone de pacote sem esqueleto", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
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
    vi.useRealTimers();
  });

  async function renderizarFicha(items: ItemDoPedido[]) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(
        <OrderDetail order={pedidoCom(items)} onStatusChange={vi.fn()} />,
      );
    });
    // Passa do atraso de 150 ms do esqueleto do LazyImage.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
  }

  const blocoItens = () =>
    hospedeiro.querySelector<HTMLElement>('[data-testid="bloco-itens"]');

  it("item com image vazia ou so espacos nao renderiza img nem esqueleto e mostra o icone", async () => {
    await renderizarFicha([
      {
        productId: "prod-sem-foto",
        name: "Camiseta Sem Foto",
        price: 50,
        quantity: 1,
        image: "",
      },
      {
        productId: "prod-espacos",
        name: "Calca So Espacos",
        price: 80,
        quantity: 1,
        image: "   ",
      },
    ]);

    const bloco = blocoItens();
    expect(bloco).not.toBeNull();
    expect(bloco?.querySelectorAll("img")).toHaveLength(0);
    expect(bloco?.querySelectorAll(".animate-pulse")).toHaveLength(0);

    const icones = Array.from(
      bloco?.querySelectorAll<HTMLElement>('[data-testid="item-sem-foto"]') ??
        [],
    );
    expect(icones).toHaveLength(2);
    for (const icone of icones) {
      expect(icone.className).toContain("size-12");
      const svg = icone.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("item com image valida continua renderizando a foto e sem icone substituto", async () => {
    await renderizarFicha([
      {
        productId: "prod-com-foto",
        name: "Vestido Floral",
        price: 120,
        quantity: 1,
        image: "https://example.com/vestido.jpg",
      },
    ]);

    const bloco = blocoItens();
    expect(bloco).not.toBeNull();
    const img = bloco?.querySelector<HTMLImageElement>(
      'img[alt="Vestido Floral"]',
    );
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("https://example.com/vestido.jpg");
    expect(
      bloco?.querySelectorAll('[data-testid="item-sem-foto"]'),
    ).toHaveLength(0);
  });

  it("pedido misto mostra o icone so no item sem foto e a imagem no item com foto", async () => {
    await renderizarFicha([
      {
        productId: "",
        name: "Produto Apagado",
        price: 40,
        quantity: 1,
        image: "",
      },
      {
        productId: "prod-ativo",
        name: "Produto Ativo",
        price: 60,
        quantity: 1,
        image: "https://example.com/produto-ativo.jpg",
      },
    ]);

    const bloco = blocoItens();
    expect(bloco).not.toBeNull();
    const imgs = bloco?.querySelectorAll("img") ?? [];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute("alt")).toBe("Produto Ativo");
    expect(imgs[0]?.getAttribute("src")).toBe(
      "https://example.com/produto-ativo.jpg",
    );

    // Apos a foto carregar, nenhum esqueleto permanece piscando no bloco.
    await act(async () => {
      imgs[0]?.dispatchEvent(new Event("load"));
    });
    expect(bloco?.querySelectorAll(".animate-pulse")).toHaveLength(0);
    expect(
      bloco?.querySelectorAll('[data-testid="item-sem-foto"]'),
    ).toHaveLength(1);
  });
});
