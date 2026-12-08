// @vitest-environment jsdom
//
// Loja nova, caça de 02/12/2026: enquanto a lojista não toca "Está certo"
// (`pagamentoConfirmado === false`), o servidor RECUSA pagar na entrega
// (migration 20261655000000). O cartão "Na entrega ou retirada" dizia "3 formas
// disponíveis" e "Ligado" em cada interruptor. Só o valor exatamente `false`
// muda o texto; os interruptores seguem mostrando o que está gravado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FormasDePagamentoSection } from "@/components/admin/settings/FormasDePagamentoCard";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: { from: vi.fn<() => unknown>(), rpc: vi.fn<() => unknown>() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FRASE =
  'Ainda não aparece para as clientes. Toque em "Está certo" no Início para ligar.';

describe("FormasDePagamentoSection — loja nova que ainda não confirmou", () => {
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
  });

  async function montar(pagamentoConfirmado: boolean | undefined) {
    await act(async () => {
      raiz.render(
        <FormasDePagamentoSection
          cartaoPeloApp={<div />}
          formasNaEntrega={["pix", "card", "cash"]}
          pixLigado={false}
          pixChaveOk={false}
          isOffline={false}
          updateConfig={vi.fn<() => Promise<boolean>>()}
          pagamentoConfirmado={pagamentoConfirmado}
          onAbrirMercadoPago={() => {}}
        />,
      );
    });
    return hospedeiro.textContent ?? "";
  }

  it("false: diz a verdade em vez de '3 formas disponíveis' e 'Ligado'", async () => {
    const texto = await montar(false);
    expect(texto).toContain(FRASE);
    expect(texto).not.toContain("3 formas disponíveis");
    expect(texto).not.toContain("Ligado");
    expect(texto.match(/Ainda não vale/g)).toHaveLength(3);
  });

  it("false: os interruptores continuam mostrando o que está gravado", async () => {
    await montar(false);
    const chaves = hospedeiro.querySelectorAll('[role="switch"]');
    expect(chaves).toHaveLength(3);
    for (const chave of chaves) {
      expect(chave.getAttribute("aria-checked")).toBe("true");
    }
  });

  it.each([
    ["confirmado", true],
    ["banco sem a coluna (ausente)", undefined],
  ])("controle, %s: o texto de hoje continua", async (_nome, confirmado) => {
    const texto = await montar(confirmado);
    expect(texto).toContain("3 formas disponíveis");
    expect(texto).toContain("Ligado");
    expect(texto).not.toContain("Ainda não aparece para as clientes");
  });
});
