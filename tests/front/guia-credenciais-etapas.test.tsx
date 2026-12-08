// @vitest-environment jsdom
import { GuiaCredenciaisEtapas } from "@/components/admin/settings/GuiaCredenciaisEtapas";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("mostra uma etapa por vez e mantém o rascunho na volta", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const raiz = createRoot(host);
  try {
    act(() =>
      raiz.render(
        <GuiaCredenciaisEtapas
          nome="Mercado Pago"
          tom="pagamento"
          passos={[
            {
              rotulo: "Credenciais",
              titulo: "Pegue as credenciais",
              conteudo: <input aria-label="Chave" />,
            },
            {
              rotulo: "Avisos",
              titulo: "Configure os avisos",
              conteudo: "Copie o endereço",
            },
          ]}
        />,
      ),
    );
    const paineis = [
      ...host.querySelectorAll<HTMLElement>("[data-etapa-guia]"),
    ];
    expect(paineis.map((el) => el.hidden)).toEqual([false, true]);
    expect(host.textContent).toContain("Passo 1 de 2");
    expect(host.querySelector("nav")).toBeNull();
    const chave = host.querySelector<HTMLInputElement>(
      'input[aria-label="Chave"]',
    )!;
    chave.value = "exemplo";
    const controle = (texto: string) =>
      [...host.querySelectorAll("button")].find(
        (el) => el.textContent?.trim() === texto,
      )!;
    act(() => controle("Já fiz, próximo passo").click());
    expect(paineis.map((el) => el.hidden)).toEqual([true, false]);
    expect(host.querySelector('[aria-current="step"]')?.textContent).toContain(
      "Passo 2 de 2",
    );
    act(() => controle("Voltar").click());
    expect(paineis.map((el) => el.hidden)).toEqual([false, true]);
    expect(chave.value).toBe("exemplo");
  } finally {
    act(() => raiz.unmount());
    host.remove();
  }
});
