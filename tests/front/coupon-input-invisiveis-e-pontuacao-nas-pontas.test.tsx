// @vitest-environment jsdom
//
// CouponInput: invisíveis colados do WhatsApp e pontuação nas pontas.
//  - invisível no fim de "BÔNUS10" sai na 1ª consulta com acento preservado;
//  - só invisíveis deixa o botão Aplicar desabilitado e não chama onApply;
//  - `"BEMVINDA10"` e `BEMVINDA10.` preservam a pontuação na 1ª consulta e
//    enviam "BEMVINDA10" como alternativo na 2ª tentativa.
import { CouponInput } from "@/components/ui/custom/CouponInput";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.restoreAllMocks();
});

async function render(props: Parameters<typeof CouponInput>[0]) {
  await act(async () => {
    raiz.render(<CouponInput {...props} />);
  });
}

async function digitar(texto: string) {
  const campo = hospedeiro.querySelector<HTMLInputElement>(
    "#coupon-code-input",
  ) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    setter?.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const botaoAplicar = () =>
  hospedeiro.querySelector<HTMLButtonElement>('button[type="submit"]');

async function enviar(): Promise<Event> {
  const envio = new Event("submit", { bubbles: true, cancelable: true });
  await act(async () => {
    hospedeiro.querySelector("form")?.dispatchEvent(envio);
  });
  return envio;
}

describe("CouponInput — invisíveis e pontuação nas pontas", () => {
  it("invisível no fim de 'BÔNUS10' é filtrado na 1ª consulta preservando o acento", async () => {
    const onApply = vi.fn();
    await render({ onApply, onRemove: vi.fn() });
    await digitar("BÔNUS10\u200b");
    expect(botaoAplicar()?.disabled).toBe(false);

    await enviar();
    expect(onApply).toHaveBeenCalledExactlyOnceWith("BÔNUS10", "BONUS10");
  });

  it("só invisíveis: botão fica desabilitado e Enter não chama onApply", async () => {
    const onApply = vi.fn();
    await render({ onApply, onRemove: vi.fn() });

    for (const entrada of [
      "\u200b",
      "\u200b\u200e\u2060\ufeff",
      " \u202a\u2066\u00ad ",
    ]) {
      await digitar(entrada);
      expect(botaoAplicar()?.disabled, entrada).toBe(true);
      const evento = await enviar();
      expect(evento.defaultPrevented).toBe(true);
    }

    expect(onApply).not.toHaveBeenCalled();

    // Mesmo com `aplicando: true`, só invisíveis mantém o botão desabilitado.
    await render({ onApply, onRemove: vi.fn(), aplicando: true });
    expect(botaoAplicar()?.disabled).toBe(true);
    expect(botaoAplicar()?.hasAttribute("aria-disabled")).toBe(false);
  });

  it('"BEMVINDA10" preserva aspas na 1ª consulta e manda BEMVINDA10 como alternativo', async () => {
    const onApply = vi.fn();
    await render({ onApply, onRemove: vi.fn() });
    await digitar('"BEMVINDA10"');

    await enviar();
    expect(onApply).toHaveBeenCalledExactlyOnceWith(
      '"BEMVINDA10"',
      "BEMVINDA10",
    );
  });

  it("BEMVINDA10. preserva o ponto final na 1ª consulta e manda BEMVINDA10 como alternativo", async () => {
    const onApply = vi.fn();
    await render({ onApply, onRemove: vi.fn() });
    await digitar("BEMVINDA10.");

    await enviar();
    expect(onApply).toHaveBeenCalledExactlyOnceWith(
      "BEMVINDA10.",
      "BEMVINDA10",
    );
  });

  it("pontuação só no meio ou só pontuação não inventa alternativo igual ou vazio", async () => {
    const onApply = vi.fn();
    await render({ onApply, onRemove: vi.fn() });

    await digitar("BEM.VINDA10");
    await enviar();
    expect(onApply).toHaveBeenNthCalledWith(1, "BEM.VINDA10");
    expect(onApply.mock.calls[0]).toEqual(["BEM.VINDA10"]);

    await digitar('..."!');
    await enviar();
    expect(onApply.mock.calls[1]).toEqual(['..."!']);
  });

  it("só combinante (U+034F) desabilita o botão e não aplica", async () => {
    const onApply = vi.fn();
    await render({ onApply, onRemove: vi.fn() });

    for (const entrada of ["\u034f", "\u034f\u0301\u200b "]) {
      await digitar(entrada);
      expect(botaoAplicar()?.disabled, entrada).toBe(true);
      const evento = await enviar();
      expect(evento.defaultPrevented).toBe(true);
    }

    expect(onApply).not.toHaveBeenCalled();

    await render({ onApply, onRemove: vi.fn(), aplicando: true });
    expect(botaoAplicar()?.disabled).toBe(true);
    expect(botaoAplicar()?.hasAttribute("aria-disabled")).toBe(false);
  });

  it("*BEMVINDA10* mantém 1ª consulta e manda BEMVINDA10", async () => {
    const onApply = vi.fn();
    await render({ onApply, onRemove: vi.fn() });
    await digitar("*BEMVINDA10*");

    await enviar();
    expect(onApply).toHaveBeenCalledExactlyOnceWith(
      "*BEMVINDA10*",
      "BEMVINDA10",
    );
  });
});
