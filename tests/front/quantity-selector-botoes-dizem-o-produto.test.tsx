// @vitest-environment jsdom
//
// No carrinho há um seletor de quantidade por linha. O grupo já dizia
// "Quantidade de X", mas os botões diziam só "Diminuir quantidade" e
// "Aumentar quantidade" — quem navega pela lista de botões do leitor de tela
// ouvia o mesmo nome repetido, sem saber de qual produto era cada um. Com o
// nome do produto, o botão o diz (molde do ShippingProgress); sem ele, fica o
// texto de sempre.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  act(() => raiz.unmount());
  contedor.remove();
});

function rotulos(produto?: string) {
  act(() => {
    raiz.render(
      <QuantitySelector
        quantity={2}
        maxQuantity={5}
        onChange={vi.fn()}
        produto={produto}
      />,
    );
  });
  return Array.from(contedor.querySelectorAll("button")).map((b) =>
    b.getAttribute("aria-label"),
  );
}

describe("QuantitySelector — o botão diz de qual produto é", () => {
  it("com o nome do produto, cada botão o diz", () => {
    expect(rotulos("Camiseta Azul")).toEqual([
      "Diminuir quantidade de Camiseta Azul",
      "Aumentar quantidade de Camiseta Azul",
    ]);
  });

  it("sem o nome, mantém o texto de sempre", () => {
    expect(rotulos()).toEqual(["Diminuir quantidade", "Aumentar quantidade"]);
  });
});
