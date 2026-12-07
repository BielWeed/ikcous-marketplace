// @vitest-environment jsdom
import { GuiaDaChaveDoProvedor } from "@/components/admin/settings/GuiaDaChaveDoProvedor";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("usa o painel do ambiente selecionado e indica o campo que falta", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <>
          <GuiaDaChaveDoProvedor
            provider="superfrete"
            modoTeste
            abertoInicial
            progresso={{
              temChaveSalva: false,
              chaveDigitada: true,
              emailPronto: false,
              cotacao: null,
            }}
          />
          <input id="chave-superfrete" />
          <input id="email-contato-superfrete" />
          <div tabIndex={-1} id="servicos-guia-superfrete" />
        </>,
      ),
    );
    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "https://sandbox.superfrete.com/#/integrations",
    );
    const clicar = (texto: string) => {
      const botao = [
        ...host.querySelectorAll<HTMLButtonElement>("button"),
      ].find(
        (el) => el.textContent?.trim() === texto && !el.closest("[hidden]"),
      );
      expect(botao, texto).toBeDefined();
      act(() => botao!.click());
    };
    clicar("Já copiei a chave");
    expect(host.querySelector('[data-etapa-guia="1"]')?.textContent).toContain(
      "Chave digitada. Falta salvar.",
    );
    expect(host.querySelector('[data-etapa-guia="1"]')?.textContent).toContain(
      "Preencha um e-mail de contato válido",
    );
    clicar("Ir para o e-mail");
    expect(document.activeElement?.id).toBe("email-contato-superfrete");
    clicar("Continuar para Serviços");
    clicar("Ir para os serviços");
    expect(document.activeElement?.id).toBe("servicos-guia-superfrete");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
