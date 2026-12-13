// @vitest-environment jsdom
import { GuiaMercadoPagoEtapas } from "@/components/admin/settings/GuiaMercadoPagoEtapas";
import { PROMPT_PARA_AGENTE_MP } from "@/components/admin/settings/mercado-pago-conteudo";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("mantém os campos e as ações dentro da etapa em que são usados", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <GuiaMercadoPagoEtapas
          endereco="https://exemplo.invalid/notificacoes"
          chaves={<input aria-label="Chave pública" />}
          senhaDosAvisos={<input aria-label="Senha dos avisos" />}
          conferencia={<button type="button">Salvar chaves</button>}
          progresso={{ publica: "salva", token: "rascunho", avisos: "falta" }}
        />,
      ),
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
    expect(
      host.querySelector(
        "[data-etapa-guia]:not([hidden]) [aria-label='Chave pública']",
      ),
    ).not.toBeNull();
    clicar("Já fiz, próximo passo");
    expect(
      host.querySelector(
        "[data-etapa-guia]:not([hidden]) [aria-label='Senha dos avisos']",
      ),
    ).not.toBeNull();
    clicar("Já fiz, próximo passo");
    const etapa = host.querySelector("[data-etapa-guia]:not([hidden])");
    expect(etapa?.textContent).toContain("Salva");
    expect(etapa?.textContent).toContain("Falta salvar");
    expect(etapa?.textContent).toContain("Falta preencher");
    expect(etapa?.querySelector("button")?.textContent).toBe("Salvar chaves");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("os passos 1 e 2 dizem onde fica o botão de salvar, que só existe no passo 3", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <GuiaMercadoPagoEtapas
          endereco="https://exemplo.invalid/notificacoes"
          chaves={null}
          senhaDosAvisos={null}
          conferencia={<button type="button">Salvar chaves</button>}
        />,
      ),
    );
    const visivel = () =>
      host.querySelector("[data-etapa-guia]:not([hidden])")?.textContent ?? "";
    const avancar = () =>
      act(() =>
        [...host.querySelectorAll("button")]
          .find((el) => el.textContent?.trim() === "Já fiz, próximo passo")!
          .click(),
      );
    expect(visivel()).toContain(
      "Ainda não precisa salvar: o botão “Salvar chaves” está no passo 3, o último.",
    );
    avancar();
    expect(visivel()).toContain(
      "Para salvar, toque em “Já fiz, próximo passo” e depois em “Salvar chaves”.",
    );
    avancar();
    expect(visivel()).not.toContain("Ainda não precisa salvar");
    expect(visivel()).not.toContain("Para salvar, toque em");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

// Os nomes são os do painel do Mercado Pago: a cobrança da loja nasce na Orders
// API, e o webhook ainda atende o tópico `payment` dos pagamentos clássicos.
it("o guia e o prompt chamam os avisos pelo nome que o painel usa", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <GuiaMercadoPagoEtapas
          endereco="https://exemplo.invalid/notificacoes"
          chaves={null}
          senhaDosAvisos={null}
          conferencia={null}
        />,
      ),
    );
    expect(host.textContent).toContain(
      "Marque Order (Mercado Pago) e, se aparecer, Pagamentos, e salve no Mercado Pago.",
    );
    expect(PROMPT_PARA_AGENTE_MP).toContain(
      'marcar os eventos de pagamento ("Order (Mercado Pago)" e, se aparecer, "Pagamentos")',
    );
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("seleciona o endereço se o navegador bloquear a cópia", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const clipboardOriginal = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  const writeText = vi.fn().mockRejectedValue(new Error("Indisponível"));
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  try {
    const endereco = "https://exemplo.invalid/webhook";
    act(() =>
      root.render(
        <GuiaMercadoPagoEtapas
          endereco={endereco}
          chaves={null}
          senhaDosAvisos={null}
          conferencia={null}
        />,
      ),
    );
    const botao = (rotulo: string) =>
      [...host.querySelectorAll("button")].find(
        (el) => el.textContent?.trim() === rotulo,
      )!;
    act(() => botao("Já fiz, próximo passo").click());
    await act(async () => botao("Copiar endereço").click());
    const campo = host.querySelector<HTMLInputElement>("input[readonly]")!;
    expect(writeText).toHaveBeenCalledWith(endereco);
    expect(document.activeElement).toBe(campo);
    expect(campo.selectionEnd).toBe(endereco.length);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Endereço selecionado",
    );
  } finally {
    act(() => root.unmount());
    host.remove();
    if (clipboardOriginal)
      Object.defineProperty(navigator, "clipboard", clipboardOriginal);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
