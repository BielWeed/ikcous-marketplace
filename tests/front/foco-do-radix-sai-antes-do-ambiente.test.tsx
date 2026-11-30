// @vitest-environment jsdom
//
// Guarda da drenagem do foco do Radix (`setup-foco-do-radix.ts`). Este
// arquivo faz DE PROPÓSITO o que centenas de outros fazem sem perceber:
// desmonta um diálogo do Radix no `afterEach` sem esperar nada. O FocusScope
// agenda a devolução do foco num `setTimeout(0)` ao desmontar; se esse timer
// disparar depois que o jsdom do arquivo saiu, o `dispatchEvent` recusa o
// evento ("parameter 1 is not of type 'Event'") como Unhandled Error e o job
// inteiro do CI reprova com todos os testes verdes (run 46297537909, shard 1).
//
// Esperar o erro de verdade não serve de guarda: ele depende de o timer cair
// DEPOIS do teardown, uma corrida que aqui nunca se perde e no CI se perde
// uma vez a cada milhares de arquivos. A guarda mede a condição que fecha a
// corrida: quando o último gancho do arquivo termina, o timer JÁ disparou.
// A limpeza devolvida por um `beforeAll` roda depois de TODOS os `afterAll`,
// inclusive o do setup (doc do Vitest, "Test Run Lifecycle", passo 7) — é o
// último ponto em que o arquivo ainda enxerga o próprio jsdom.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Nome do evento que o FocusScope despacha dentro do setTimeout(0).
const AO_DEVOLVER_O_FOCO = "focusScope.autoFocusOnUnmount";

let hospedeiro: HTMLDivElement;
let raiz: Root;
let focoDevolvido = false;

beforeAll(() => {
  return () => {
    expect(focoDevolvido).toBe(true);
  };
});

beforeEach(() => {
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  // Sem esperar o setTimeout(0) do FocusScope: é exatamente o que se guarda.
  act(() => raiz.unmount());
  hospedeiro.remove();
});

it("o diálogo aberto prende o foco dentro dele", () => {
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

  const dialogo = document.querySelector('[role="dialog"]');
  expect(dialogo).not.toBeNull();
  expect(dialogo?.contains(document.activeElement)).toBe(true);
  dialogo?.addEventListener(AO_DEVOLVER_O_FOCO, () => {
    focoDevolvido = true;
  });
});
