// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LocalBufferedInput,
  LocalBufferedTextarea,
} from "@/components/admin/LocalBufferedInput";
import { RascunhosBufferizados } from "@/components/admin/rascunhos-bufferizados";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe.each([
  { tag: "input", Campo: LocalBufferedInput },
  { tag: "textarea", Campo: LocalBufferedTextarea },
] as const)("rascunhos do campo $tag", ({ tag, Campo }) => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  const entregar = vi.fn<(valor: string) => void>();

  beforeEach(() => {
    vi.useFakeTimers();
    entregar.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
  });

  function montar(registro: (campo: string, pendente: boolean) => void) {
    act(() => {
      raiz.render(
        <RascunhosBufferizados.Provider value={registro}>
          <Campo value="" onFlush={entregar} />
        </RascunhosBufferizados.Provider>,
      );
    });
  }

  function digitar(texto: string) {
    const campo = hospedeiro.querySelector(tag);
    if (!campo) throw new Error(`Campo ${tag} ausente`);
    act(() => {
      campo.focus();
      const proto =
        campo instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(campo, texto);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const esperar = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it("marca o rascunho antes da entrega e limpa a marca quando entrega", () => {
    const registro = vi.fn();
    montar(registro);
    digitar("Especial");

    expect(registro).toHaveBeenLastCalledWith(expect.any(String), true);
    expect(entregar).not.toHaveBeenCalled();

    esperar(200);
    expect(entregar).toHaveBeenCalledExactlyOnceWith("Especial");
    expect(registro).toHaveBeenLastCalledWith(expect.any(String), false);
  });

  it("troca de registro sem reiniciar nem cancelar a entrega pendente", () => {
    const anterior = vi.fn();
    const atual = vi.fn();
    montar(anterior);
    digitar("Especial");
    esperar(80);
    montar(atual);
    const id = anterior.mock.calls.find(([, pendente]) => pendente)?.[0];

    expect(anterior).toHaveBeenLastCalledWith(id, false);
    expect(atual).toHaveBeenLastCalledWith(id, true);
    expect(entregar).not.toHaveBeenCalled();
    anterior.mockClear();

    esperar(120);
    expect(entregar).toHaveBeenCalledExactlyOnceWith("Especial");
    expect(atual).toHaveBeenLastCalledWith(id, false);
    expect(anterior).not.toHaveBeenCalled();
  });

  it("desmontar retira a marca, mas não entrega o rascunho", () => {
    const registro = vi.fn();
    montar(registro);
    digitar("Especial");
    act(() => raiz.render(null));
    esperar(200);

    expect(registro).toHaveBeenLastCalledWith(expect.any(String), false);
    expect(entregar).not.toHaveBeenCalled();
  });
});
