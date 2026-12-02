// @vitest-environment jsdom
//
// Guarda da drenagem do foco do Radix (`setup-foco-do-radix.ts`) contra o
// padrão que reprovou 4 arquivos no CI do PR #2294 com "Hook timed out":
// espiar `globalThis.setTimeout` COM o relógio falso ligado e, no
// `afterEach`, voltar ao relógio real e DEPOIS chamar `vi.restoreAllMocks()`.
// O restore devolve ao global o que o espião guardou como original — o
// `setTimeout` FALSO de um relógio já desinstalado, que nunca dispara. `vi.isFakeTimers()` diz `false`, e uma
// drenagem que use o `setTimeout` do global trava até o `hookTimeout`.
// (Mesmo padrão de `banner-agendado-muda-com-a-loja-aberta`,
// `global-error-boundary-chunk-sem-trava` e
// `lider-nao-duplica-quando-abas-seguidoras-correm-pela-vaga`.)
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("o diálogo abre com o setTimeout espionado sob o relógio falso", () => {
  const agendar = vi.spyOn(globalThis, "setTimeout");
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
  expect(agendar).toBeDefined();
});
