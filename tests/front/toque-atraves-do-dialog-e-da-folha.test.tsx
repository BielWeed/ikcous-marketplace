// @vitest-environment jsdom
//
// Toque duplo no X (ou no fundo) de um Dialog ou de um Sheet: o 1º toque fecha
// e o 2º acerta o botão de baixo. As duas janelas têm de avisar que fecharam,
// como o AlertDialog já faz, para `toqueAtravessouJanela` contar o prazo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Dialog } from "@/components/ui/dialog";
import { Sheet } from "@/components/ui/sheet";
import { toqueAtravessouJanela } from "@/hooks/useCarenciaDeToque";

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let hospedeiro: HTMLDivElement;
let agora = 10_000;

beforeEach(() => {
  vi.spyOn(performance, "now").mockImplementation(() => agora);
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.restoreAllMocks();
});

const toque = () => ({ detail: 1, preventDefault: () => {} });

describe.each([
  ["Dialog", Dialog],
  ["Sheet", Sheet],
])("%s que fecha", (_nome, Janela) => {
  it("barra o 2º toque por um instante e depois libera", () => {
    agora += 1_000;
    act(() => raiz.render(<Janela open={true}>{null}</Janela>));
    act(() => raiz.render(<Janela open={false}>{null}</Janela>));

    agora += 200;
    expect(toqueAtravessouJanela(toque())).toBe(true);
    // Teclado e leitor de tela passam na hora.
    expect(toqueAtravessouJanela({ detail: 0, preventDefault: () => {} })).toBe(
      false,
    );
    agora += 300;
    expect(toqueAtravessouJanela(toque())).toBe(false);
  });
});
