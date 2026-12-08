import { act } from "react";

export function cabecalhoDaConfiguracaoMp(raiz: ParentNode = document) {
  const cabecalho = raiz.querySelector<HTMLButtonElement>(
    'section[aria-label="Configurar Mercado Pago"] > button[aria-expanded]',
  );
  if (!cabecalho) throw new Error("Configurar Mercado Pago não está na tela.");
  return cabecalho;
}

export function botaoVisivelMp(texto: string, raiz: ParentNode = document) {
  const guia = raiz.querySelector("#guia-mercado-pago") ?? raiz;
  const botao = [...guia.querySelectorAll("button")].find(
    (el) =>
      el.textContent?.trim() === texto &&
      !el.closest("[hidden], details:not([open])"),
  );
  if (!botao) throw new Error(`Botão "${texto}" não está visível.`);
  return botao;
}

export async function abrirConfiguracaoMp(raiz: ParentNode = document) {
  const cabecalho = cabecalhoDaConfiguracaoMp(raiz);
  if (cabecalho.getAttribute("aria-expanded") === "false") {
    await act(async () => cabecalho.click());
  }
  return cabecalho;
}

export async function avancarPassoMp(raiz: ParentNode = document) {
  await act(async () => botaoVisivelMp("Já fiz, próximo passo", raiz).click());
}

export async function voltarPassoMp(raiz: ParentNode = document) {
  await act(async () => botaoVisivelMp("Voltar", raiz).click());
}

export async function abrirConferenciaMp(raiz: ParentNode = document) {
  await abrirConfiguracaoMp(raiz);
  await avancarPassoMp(raiz);
  await avancarPassoMp(raiz);
}
