import { act } from "react";
import { expect } from "vitest";

// A navegação mudou; os testes mantêm as mesmas guardas de dados,
// agora percorrendo escolha do jeito e o editor de uma página.
export async function escolherImagemPropria() {
  const botao = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "Usar minha imagem",
  );
  expect(botao).toBeTruthy();
  await act(async () => botao!.click());
}

export async function abrirMaisOpcoes() {
  const resumo = [...document.querySelectorAll("summary")].find(
    (s) => s.textContent?.trim() === "Mais opções",
  );
  expect(resumo).toBeTruthy();
  if (!resumo!.parentElement!.hasAttribute("open")) {
    await act(async () => resumo!.click());
  }
}

export async function configurarTextos(ativo: boolean) {
  await abrirMaisOpcoes();
  const controle = document.querySelector<HTMLButtonElement>("#banner-textos");
  expect(controle).toBeTruthy();
  if ((controle!.getAttribute("aria-checked") === "true") !== ativo) {
    await act(async () => controle!.click());
  }
}

// O único "Novo banner" mora na barra ancorada do AdminLayout, que avisa a
// tela pelo evento abaixo; os testes que montam só a AdminBannersView abrem o
// editor do mesmo jeito que a barra.
export async function abrirNovoBannerPelaBarra() {
  await act(async () => {
    window.dispatchEvent(new CustomEvent("admin:open-new-banner-dialog"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// Prova de que o salvar EXECUTOU até o fim (o editor fechou). Sem isto, um
// teste que só confere "nada de foto viajou" passaria também com o salvar inerte.
export function esperarEditorFechadoPorSalvar() {
  const rotulos = [...document.querySelectorAll("button")].map((b) =>
    b.textContent?.trim(),
  );
  expect(rotulos).not.toContain("Salvar Banner");
  expect(rotulos).not.toContain("Salvar Alterações");
}

// Com algo mexido, o "Cancelar" do editor pergunta antes de jogar fora (mesma
// regra do Esc/Voltar). Quem quer o editor fechado confirma o descarte; se a
// pergunta não aparecer, falha aqui em vez de seguir com o editor aberto.
export async function descartarNaPergunta() {
  const pergunta = document.querySelector('[role="alertdialog"]');
  expect(pergunta?.textContent).toContain("Descartar o que você escreveu?");
  const botao = [...pergunta!.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "Descartar",
  );
  expect(botao).toBeTruthy();
  await act(async () => botao!.click());
}
