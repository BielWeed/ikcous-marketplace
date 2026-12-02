// @vitest-environment jsdom
//
// LOTE-783 (pedido do dono, 29/11): os textos de explicação grandes do painel
// ("Em Aberto também mostra…", "Pedidos cancelados, devolvidos…", o aviso de
// frete da barra fixa do produto…) ocupavam várias linhas e empurravam os
// números. Viraram UMA linha discreta com botão de abrir/fechar. Aqui se prova
// o componente: começa recolhido, o texto não aparece até o toque, o botão é
// um <button> de verdade (Enter e Espaço vêm de graça no navegador) e o texto
// continua no DOM para o `aria-describedby` de um campo ler mesmo fechado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
  localStorage.clear();
});

const TEXTO = "Pedidos cancelados não entram na conta.";

async function montar(props: Record<string, unknown> = {}) {
  const { AjudaRecolhivel } = await import(
    "@/components/admin/primitivos/AjudaRecolhivel"
  );
  await act(async () => {
    raiz.render(
      <AjudaRecolhivel rotulo="O que entra" {...props}>
        {TEXTO}
      </AjudaRecolhivel>,
    );
  });
  const botao = hospedeiro.querySelector("button");
  if (!botao) throw new Error("botão não montou");
  const regiao = document.getElementById(
    botao.getAttribute("aria-controls") ?? "",
  );
  if (!regiao) throw new Error("aria-controls não aponta para a região");
  return { botao, regiao };
}

describe("AjudaRecolhivel", () => {
  it("começa recolhida: só o rótulo aparece, o texto fica escondido", async () => {
    const { botao, regiao } = await montar();
    expect(botao.getAttribute("aria-expanded")).toBe("false");
    expect(botao.textContent).toContain("O que entra");
    expect(botao.textContent).not.toContain(TEXTO);
    expect(regiao.hidden).toBe(true);
    // Continua no DOM: o `aria-describedby` de um campo lê mesmo fechado.
    expect(regiao.textContent).toBe(TEXTO);
  });

  it("abre e fecha no toque, alternando aria-expanded", async () => {
    const { botao, regiao } = await montar();
    await act(async () => botao.click());
    expect(botao.getAttribute("aria-expanded")).toBe("true");
    expect(regiao.hidden).toBe(false);
    await act(async () => botao.click());
    expect(botao.getAttribute("aria-expanded")).toBe("false");
    expect(regiao.hidden).toBe(true);
  });

  it("é um <button type=button> de verdade (Enter e Espaço do teclado) com alvo de 44 px e foco visível", async () => {
    const { botao } = await montar();
    expect(botao.tagName).toBe("BUTTON");
    expect(botao.type).toBe("button");
    expect(botao.className).toContain("min-h-11");
    expect(botao.className).toContain("focus-visible:ring-2");
  });

  it("usa o id pedido na região (alvo de aria-describedby de um campo)", async () => {
    const { botao, regiao } = await montar({ idDoTexto: "ajuda-do-campo" });
    expect(regiao.id).toBe("ajuda-do-campo");
    expect(botao.getAttribute("aria-controls")).toBe("ajuda-do-campo");
  });

  it("cada visita começa recolhida: nada vai para o localStorage", async () => {
    const { botao } = await montar();
    await act(async () => botao.click());
    expect(localStorage.length).toBe(0);
  });

  it("a região nunca leva classe de display (ela anularia o atributo hidden)", async () => {
    const { regiao } = await montar();
    for (const classe of ["block", "flex", "grid", "inline", "inline-block"]) {
      expect(regiao.classList.contains(classe)).toBe(false);
    }
  });

  it("no tom de atenção usa âmbar no rótulo e no texto", async () => {
    const { botao, regiao } = await montar({ tom: "atencao" });
    expect(botao.className).toContain("text-amber-300");
    expect(regiao.className).toContain("text-amber-300");
  });

  it("a seta gira sem animação quando a pessoa pede menos movimento", async () => {
    const { botao } = await montar();
    const seta = botao.querySelector("svg:last-of-type");
    expect(seta?.getAttribute("class")).toContain(
      "motion-reduce:transition-none",
    );
  });
});
