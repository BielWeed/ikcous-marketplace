// @vitest-environment jsdom
//
// `LocalBufferedInput` com `mask="currency"` e `permiteNegativo`: apagar com
// Backspace não pode prender o campo em "-0,00".
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";

const setter = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  "value",
)?.set;

async function mudar(
  campo: HTMLInputElement,
  texto: string,
  inputType?: string,
) {
  await act(async () => {
    setter?.call(campo, texto);
    campo.dispatchEvent(
      inputType
        ? new InputEvent("input", { bubbles: true, inputType })
        : new Event("input", { bubbles: true }),
    );
  });
}

describe('LocalBufferedInput currency + permiteNegativo: Backspace não prende em "-0,00"', () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
  });

  it('apagar "-0,01" com Backspace sai do "-0,00", vira "-" e depois ""', async () => {
    const onFlush = vi.fn();
    await act(async () => {
      raiz.render(
        <LocalBufferedInput
          id="saldo"
          value="-0.01"
          mask="currency"
          permiteNegativo
          onFlush={onFlush}
        />,
      );
    });

    const campo = document.getElementById("saldo") as HTMLInputElement;
    expect(campo.value).toBe("-0,01");

    await act(async () => {
      campo.focus();
    });
    // Backspace no último dígito de "-0,01" entrega "-0,0".
    await mudar(campo, "-0,0", "deleteContentBackward");
    expect(campo.value).toBe("-");

    // Mais um Backspace limpa o sinal e deixa o campo livre para valor positivo.
    await mudar(campo, "", "deleteContentBackward");
    expect(campo.value).toBe("");

    await mudar(campo, "500", "insertText");
    expect(campo.value).toBe("5,00");

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(onFlush).toHaveBeenLastCalledWith("5.00");
  });

  it('se o campo já estiver em "-0,00", Backspace libera para "-" e depois ""', async () => {
    const onFlush = vi.fn();
    await act(async () => {
      raiz.render(
        <LocalBufferedInput
          id="saldo"
          value=""
          mask="currency"
          permiteNegativo
          onFlush={onFlush}
        />,
      );
    });

    const campo = document.getElementById("saldo") as HTMLInputElement;
    await act(async () => {
      campo.focus();
    });
    await mudar(campo, "-", "insertText");
    await mudar(campo, "-0", "insertText");
    expect(campo.value).toBe("-0,00");

    // Backspace em "-0,00" (também funciona sem inputType, em evento sintético).
    await mudar(campo, "-0,0");
    expect(campo.value).toBe("-");

    await mudar(campo, "");
    expect(campo.value).toBe("");
  });

  it('valor positivo "0,05" sem zeroVazio continua indo para "0,00" no Backspace', async () => {
    await act(async () => {
      raiz.render(
        <LocalBufferedInput
          id="saldo"
          value="0.05"
          mask="currency"
          permiteNegativo
          onFlush={vi.fn()}
        />,
      );
    });

    const campo = document.getElementById("saldo") as HTMLInputElement;
    await act(async () => {
      campo.focus();
    });
    await mudar(campo, "0,0", "deleteContentBackward");
    expect(campo.value).toBe("0,00");
  });
});
