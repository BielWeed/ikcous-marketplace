import { act } from "react";

/** Injeta a rota no modelo antes de o formulário copiá-lo, sem expor campo de URL. */
export async function aplicarModeloDeAvisoComUrl(
  tela: HTMLElement,
  url: string,
): Promise<void> {
  const { MODELOS_DE_CAMPANHA } = await import("@/lib/modelos-de-campanha");
  const modelo = MODELOS_DE_CAMPANHA.auth;
  const botao = [...tela.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.includes(modelo.title),
  );
  if (!botao) throw new Error("Modelo de aviso não encontrado no formulário");

  const original = modelo.mensagem.url;
  Object.defineProperty(modelo.mensagem, "url", { value: url });
  try {
    await act(async () => botao.click());
  } finally {
    Object.defineProperty(modelo.mensagem, "url", { value: original });
  }
}
