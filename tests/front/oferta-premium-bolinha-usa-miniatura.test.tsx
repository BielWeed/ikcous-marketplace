// @vitest-environment jsdom
//
// A bolinha que voa até o carrinho quando a cliente toca em "Adicionar" numa
// OFERTA (PremiumOffers.tsx, `useAcoesDaOferta`, que serve a todos os layouts
// da faixa) saía com a foto CRUA do produto: o arquivo original, de centenas
// de kB, baixado só para virar um círculo de 50 px que dura 0,75 s. As outras
// telas de compra já usam a miniatura (`miniaturaDeCompra`, 160 px). Agora a
// oferta usa a mesma, e `triggerFlyingCartAnimation` volta à foto original se
// a miniatura falhar (cópia reduzida ausente, transformação desligada).
//
// Dois testes, no mesmo arquivo:
//  1. render de verdade da faixa: o voo recebe a miniatura + a original;
//  2. a função real do voo: no `error` da miniatura, o `<img>` volta à original.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { miniaturaDeCompra } from "@/lib/miniatura-de-compra";
import type { Product } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const voar = vi.fn();

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { enableReviews: false } }),
}));
vi.mock("@/utils/cartAnimation", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("@/utils/cartAnimation")>()),
  triggerFlyingCartAnimation: (...args: unknown[]) => voar(...args),
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light() {}, medium() {}, heavy() {} },
}));

// Projeto que transforma foto (lista medida em imageUrl.ts): lá a miniatura é
// um endereço diferente do original, e o teste enxerga a diferença.
const FOTO_ORIGINAL =
  "https://gnjsrucsmjkajijrakzr.supabase.co/storage/v1/object/public/produtos/camiseta.png";

function criarProduto(): Product {
  return {
    id: "prod-camiseta",
    name: "Camiseta",
    description: "Descrição de teste",
    price: 50,
    originalPrice: 80,
    images: [FOTO_ORIGINAL],
    category: "roupas",
    stock: 10,
    sold: 3,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
  };
}

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("Oferta premium -- a bolinha do carrinho usa a miniatura", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    voar.mockClear();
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
    document.querySelectorAll(".cart-flyer-container").forEach((n) => {
      n.remove();
    });
    document.getElementById("bottom-nav-cart")?.remove();
    vi.unstubAllGlobals();
  });

  it("'Adicionar' voa com a miniatura de 160 px e guarda a foto original para o caso de falha", async () => {
    vi.useFakeTimers();
    try {
      const { PremiumOffers } = await import(
        "@/components/ui/custom/PremiumOffers"
      );
      await act(async () => {
        raiz.render(
          <PremiumOffers
            products={[criarProduto()]}
            favorites={[]}
            onToggleFavorite={() => {}}
            onProductClick={() => {}}
            onAddToCart={() => 1}
            onQuickBuy={() => {}}
          />,
        );
      });

      const adicionar = Array.from(
        hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
      ).find((b) => b.textContent?.includes("Adicionar"))!;
      await act(async () => {
        adicionar.click();
      });

      expect(voar).toHaveBeenCalledTimes(1);
      const [, imagemDoVoo, original] = voar.mock.calls[0];
      expect(imagemDoVoo).toBe(miniaturaDeCompra(FOTO_ORIGINAL));
      expect(imagemDoVoo).toContain("width=160");
      expect(imagemDoVoo).not.toBe(FOTO_ORIGINAL);
      expect(original).toBe(FOTO_ORIGINAL);
    } finally {
      vi.useRealTimers();
    }
  });

  it("se a miniatura falha, a bolinha volta à foto original (uma vez só)", async () => {
    const alvo = document.createElement("span");
    alvo.id = "bottom-nav-cart";
    document.body.appendChild(alvo);
    const { triggerFlyingCartAnimation } = await vi.importActual<
      typeof import("@/utils/cartAnimation")
    >("@/utils/cartAnimation");

    const miniatura = miniaturaDeCompra(FOTO_ORIGINAL);
    triggerFlyingCartAnimation(
      document.createElement("button"),
      miniatura,
      FOTO_ORIGINAL,
    );

    const bolinha =
      document.querySelector<HTMLImageElement>(".cart-flyer-img")!;
    expect(bolinha.src).toBe(miniatura);

    bolinha.dispatchEvent(new Event("error"));
    expect(bolinha.src).toBe(FOTO_ORIGINAL);

    // A original também falhou: não entra em laço, a bolinha só segue.
    bolinha.dispatchEvent(new Event("error"));
    expect(bolinha.src).toBe(FOTO_ORIGINAL);
  });
});
