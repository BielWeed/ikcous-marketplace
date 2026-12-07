// @vitest-environment jsdom
import { GuiaMercadoPagoEtapas } from "@/components/admin/settings/GuiaMercadoPagoEtapas";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("direciona cada chave ao seu campo e mostra o que ainda falta", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const irParaCampo = vi.fn();
  try {
    act(() =>
      root.render(
        <GuiaMercadoPagoEtapas
          endereco="https://exemplo.invalid/notificacoes"
          irParaCampo={irParaCampo}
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
    clicar("Ir para a chave pública");
    clicar("Ir para a chave secreta");
    clicar("Continuar para Avisos");
    clicar("Ir para a senha dos avisos");
    expect(irParaCampo.mock.calls).toEqual([
      ["publica"],
      ["token"],
      ["avisos"],
    ]);
    clicar("Continuar para Conferir");
    const etapa = host.querySelector('[data-etapa-guia="2"]');
    expect(etapa?.textContent).toContain("Salva");
    expect(etapa?.textContent).toContain("Falta salvar");
    expect(etapa?.textContent).toContain("Falta preencher");
    clicar("Preencher o que falta");
    expect(irParaCampo).toHaveBeenLastCalledWith("avisos");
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
    act(() => root.render(<GuiaMercadoPagoEtapas endereco={endereco} />));
    const botao = (rotulo: string) =>
      [...host.querySelectorAll("button")].find(
        (el) => el.textContent?.trim() === rotulo,
      )!;
    act(() => botao("Continuar para Avisos").click());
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
