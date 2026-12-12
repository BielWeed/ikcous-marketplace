// @vitest-environment jsdom
//
// No modo `pill`, o número ficava em `h-11 w-6` (24 px, overflow-hidden) e
// quantidades de 3 dígitos (100–500) tinham as pontas cortadas. Agora o modo
// `pill` usa `w-8` a partir de 100 e mantém `w-6` abaixo de 100; os demais
// tamanhos (como `folha`) não mudam.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { QuantitySelector } from "@/components/ui/custom/QuantitySelector";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let contedor: HTMLDivElement;

beforeEach(() => {
  contedor = document.createElement("div");
  document.body.appendChild(contedor);
  raiz = createRoot(contedor);
});

afterEach(() => {
  act(() => {
    raiz.unmount();
  });
  contedor.remove();
});

function montar(quantity: number, size: "pill" | "folha" = "pill") {
  act(() => {
    raiz.render(
      <QuantitySelector
        quantity={quantity}
        maxQuantity={500}
        onChange={() => {}}
        size={size}
      />,
    );
  });
  return contedor.querySelector('[aria-live="polite"]') as HTMLElement;
}

describe("QuantitySelector — largura do número no modo pill", () => {
  it("quantity 150 no pill usa w-8 (não corta 3 dígitos)", () => {
    const visor = montar(150, "pill");
    expect(visor.textContent).toBe("150");
    expect(visor.classList.contains("h-11")).toBe(true);
    expect(visor.classList.contains("w-8")).toBe(true);
    expect(visor.classList.contains("w-6")).toBe(false);
  });

  it("fronteira 100 no pill já usa w-8", () => {
    const visor = montar(100, "pill");
    expect(visor.classList.contains("w-8")).toBe(true);
    expect(visor.classList.contains("w-6")).toBe(false);
  });

  it.each([50, 99])("quantity %i no pill mantém w-6", (quantity) => {
    const visor = montar(quantity, "pill");
    expect(visor.textContent).toBe(String(quantity));
    expect(visor.classList.contains("h-11")).toBe(true);
    expect(visor.classList.contains("w-6")).toBe(true);
    expect(visor.classList.contains("w-8")).toBe(false);
  });

  it("modo folha não muda com 3 dígitos (mantém h-12 w-7)", () => {
    const visor = montar(150, "folha");
    expect(visor.classList.contains("h-12")).toBe(true);
    expect(visor.classList.contains("w-7")).toBe(true);
    expect(visor.classList.contains("w-8")).toBe(false);
  });
});
