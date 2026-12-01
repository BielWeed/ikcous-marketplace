// @vitest-environment jsdom
//
// Guarda da drenagem do foco do Radix (`setup-foco-do-radix.ts`) quando o
// arquivo termina com o relógio FALSO ligado. A drenagem espera um
// `setTimeout(0)`; com `vi.useFakeTimers()` ativo esse timer só anda com
// `vi.advanceTimersByTime`, então uma drenagem ingênua travaria o `afterAll`
// até o `hookTimeout` e reprovaria o arquivo. Aqui o teste liga o relógio
// falso, abre um diálogo e NÃO volta ao relógio real — o arquivo tem de
// terminar verde e sem Unhandled Error.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let hospedeiro: HTMLDivElement;
let raiz: Root;

beforeEach(() => {
  vi.useFakeTimers();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

it("o diálogo abre com o relógio falso ligado até o fim do arquivo", () => {
  act(() => {
    raiz.render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Folha</DialogTitle>
          <button type="button">Dentro</button>
        </DialogContent>
      </Dialog>,
    );
  });

  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(vi.isFakeTimers()).toBe(true);
});
