// @vitest-environment jsdom
//
// GRADE DE VARIAÇÕES — a tecla Esc não pode jogar fora, calada, a grade que a
// lojista já montou. Antes o Esc chamava `onFechar` direto e a próxima abertura
// limpava linhas, estoque, preço e código: uma grade inteira digitada sumia com
// um Esc sem querer (ou o Esc que fecharia um menu).
//
// Regra: sem nada digitado/gerado, o Esc fecha direto como sempre; com algo que
// seria perdido, o Esc pergunta "Descartar?" (a janela do app, a mesma de
// "Descartar a resposta?"). Cancelar usa a mesma proteção.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModalVarianteGrade } from "@/components/admin/products/ModalVarianteGrade";
import type { ProductVariant } from "@/types";
import { BOTAO_GERAR_GRADE, casaOTexto } from "./helpers/gerar-grade";

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const fechar = vi.fn();

const informarAlteracao = vi.fn<(valor: boolean) => void>();

function montar(variantesExistentes: ProductVariant[] = [], rodada = 0) {
  act(() => {
    root.render(
      <ModalVarianteGrade
        key={rodada}
        aberto
        onFechar={fechar}
        onTemAlgoParaPerder={informarAlteracao}
        variantesExistentes={variantesExistentes}
        sugestoesDeAtributo={[]}
        grupoUnicoEmUso={null}
        skusDaLoja={[]}
        precoDoProduto=""
        onEfetivar={() => true}
      />,
    );
  });
}

function campo<T extends HTMLElement = HTMLInputElement>(seletor: string): T {
  const el = document.body.querySelector<T>(seletor);
  if (!el) throw new Error(`campo não achado: ${seletor}`);
  return el;
}

function botao(texto: string | RegExp): HTMLButtonElement {
  const achado = [...document.body.querySelectorAll("button")].find((b) =>
    casaOTexto(b.textContent, texto),
  );
  if (!achado) throw new Error(`botão não achado: ${texto}`);
  return achado;
}

function clicar(el: HTMLElement) {
  act(() => {
    el.click();
  });
}

/** Digita como a lojista: foca e escreve (o React vê o `input`). */
function digitarSemSair(
  el: HTMLInputElement | HTMLTextAreaElement,
  valor: string,
) {
  act(() => {
    el.focus();
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function digitar(el: HTMLInputElement, valor: string) {
  digitarSemSair(el, valor);
  act(() => {
    el.blur();
  });
}

function esc(alvo: HTMLElement) {
  act(() => {
    alvo.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

const dialogoDaGrade = () =>
  campo<HTMLElement>("#titulo-da-grade").closest(
    '[role="dialog"]',
  ) as HTMLElement;
const pergunta = () => document.body.querySelector('[role="alertdialog"]');

/** Passo 1 → passo 2 com as três combinações P, M, G (atributo "Tamanho"). */
function irParaOPasso2() {
  clicar(botao("Tamanho"));
  for (const valor of ["P", "M", "G"]) {
    digitar(campo("#grade-valor-0"), valor);
    clicar(
      campo<HTMLButtonElement>(
        "button[aria-label='Adicionar valor do atributo 1']",
      ),
    );
  }
  clicar(botao(BOTAO_GERAR_GRADE));
}

beforeEach(() => {
  fechar.mockClear();
  informarAlteracao.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

describe("grade — Esc não descarta o que foi digitado", () => {
  it("(a) grade vazia: Esc fecha direto, sem pergunta", () => {
    montar();
    esc(dialogoDaGrade());

    expect(fechar).toHaveBeenCalledTimes(1);
    expect(pergunta()).toBeNull();
  });

  it("nome personalizado digitado sem valores ativa a proteção do formulário", () => {
    montar();
    clicar(botao("Outro"));
    digitar(campo("#grade-nome-0"), "Acabamento");

    expect(dialogoDaGrade().textContent).toContain("Acabamento");
    expect(informarAlteracao).toHaveBeenLastCalledWith(true);
    esc(dialogoDaGrade());
    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()).not.toBeNull();
  });

  it("Esc protege o valor ainda em digitação ao escolher Tamanho", () => {
    montar();
    clicar(botao("Tamanho"));
    const entrada = campo("#grade-valor-0");
    digitarSemSair(entrada, "Especial");
    esc(entrada);

    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()?.textContent).toContain("Descartar a grade?");
  });

  it.each([false, true])(
    "Esc em cada campo de Outro (apagou antes de sair: %s)",
    (apagou) => {
      const entradas = () =>
        dialogoDaGrade().querySelectorAll<
          HTMLInputElement | HTMLTextAreaElement
        >("input, textarea");

      montar();
      clicar(botao("Outro"));
      const quantidade = entradas().length;
      expect(quantidade).toBeGreaterThanOrEqual(2);

      for (let i = 0; i < quantidade; i++) {
        if (i > 0) {
          montar([], i);
          clicar(botao("Outro"));
        }
        fechar.mockClear();
        informarAlteracao.mockClear();
        const entrada = entradas().item(i);
        if (!entrada) throw new Error(`Campo ${i + 1} ausente`);
        const rotulo = entrada.getAttribute("aria-label") ?? `campo ${i + 1}`;
        const valorInicial = entrada.value;
        digitarSemSair(entrada, `${valorInicial}123`);
        expect(document.activeElement, rotulo).toBe(entrada);
        expect(informarAlteracao, rotulo).toHaveBeenLastCalledWith(true);

        if (apagou) {
          digitarSemSair(entrada, valorInicial);
          expect(informarAlteracao, rotulo).toHaveBeenLastCalledWith(false);
        }
        esc(entrada);

        if (apagou) {
          expect(fechar, rotulo).toHaveBeenCalledOnce();
          expect(pergunta(), rotulo).toBeNull();
        } else {
          expect(fechar, rotulo).not.toHaveBeenCalled();
          expect(pergunta()?.textContent, rotulo).toContain(
            "Descartar a grade?",
          );
        }
      }
    },
  );

  it("Esc no campo Outro vazio fecha sem perguntar", () => {
    montar();
    clicar(botao("Outro"));
    const nome = campo("#grade-nome-0");
    act(() => nome.focus());

    esc(nome);

    expect(fechar).toHaveBeenCalledOnce();
    expect(pergunta()).toBeNull();
    expect(informarAlteracao).not.toHaveBeenCalledWith(true);
  });

  it("nome personalizado que já vem preenchido não ativa a proteção", () => {
    montar([
      {
        id: "v-1",
        productId: "p-1",
        name: "Acabamento",
        value: "Fosco",
        stockIncrement: 1,
        active: true,
      } as ProductVariant,
    ]);

    expect(campo("#grade-nome-0").value).toBe("Acabamento");
    esc(dialogoDaGrade());
    expect(informarAlteracao).not.toHaveBeenCalledWith(true);
    expect(fechar).toHaveBeenCalledOnce();
    expect(pergunta()).toBeNull();
  });

  it("(b) grade gerada e preenchida: Esc NÃO fecha, pergunta antes", () => {
    montar();
    irParaOPasso2();
    digitar(campo('input[aria-label="Estoque de M"]'), "7");
    esc(dialogoDaGrade());

    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()).not.toBeNull();
    expect(pergunta()?.textContent).toContain("Descartar");
  });

  it("(b2) confirmar o descarte fecha a grade (uma vez)", () => {
    montar();
    irParaOPasso2();
    digitar(campo('input[aria-label="Estoque de M"]'), "7");
    esc(dialogoDaGrade());
    clicar(botao("Descartar"));

    expect(fechar).toHaveBeenCalledTimes(1);
    expect(pergunta()).toBeNull();
  });

  it("(b3) recusar (Continuar editando) mantém a grade aberta com os valores", () => {
    montar();
    irParaOPasso2();
    digitar(campo('input[aria-label="Estoque de M"]'), "7");
    esc(dialogoDaGrade());
    clicar(botao("Continuar editando"));

    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()).toBeNull();
    expect(campo('input[aria-label="Estoque de M"]').value).toBe("7");
  });

  it("(b4) Esc dentro da pergunta só fecha a pergunta: a grade continua", () => {
    montar();
    irParaOPasso2();
    digitar(campo('input[aria-label="Estoque de M"]'), "7");
    esc(dialogoDaGrade());
    expect(pergunta()).not.toBeNull();
    esc(pergunta() as HTMLElement);

    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()).toBeNull();
    expect(campo('input[aria-label="Estoque de M"]').value).toBe("7");
  });

  it("(b5) fechar a pergunta devolve o foco ao diálogo da grade (o Tab não sai dela)", async () => {
    // O Radix devolve o foco num timeout ao desmontar a pergunta.
    const assentar = () =>
      act(async () => {
        await new Promise((resolver) => setTimeout(resolver, 20));
      });
    montar();
    irParaOPasso2();
    digitar(campo('input[aria-label="Estoque de M"]'), "7");
    esc(dialogoDaGrade());
    clicar(botao("Continuar editando"));
    await assentar();
    expect(dialogoDaGrade().contains(document.activeElement)).toBe(true);

    esc(dialogoDaGrade());
    esc(pergunta() as HTMLElement);
    await assentar();
    expect(dialogoDaGrade().contains(document.activeElement)).toBe(true);
  });

  it("(c) só valores escolhidos no passo 1 (ainda sem gerar) também perguntam", () => {
    montar();
    clicar(botao("Tamanho"));
    digitar(campo("#grade-valor-0"), "P");
    clicar(
      campo<HTMLButtonElement>(
        "button[aria-label='Adicionar valor do atributo 1']",
      ),
    );
    esc(dialogoDaGrade());

    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()).not.toBeNull();
  });

  it("(d) no passo 2, Cancelar pergunta mesmo sem editar as linhas", () => {
    montar();
    irParaOPasso2();
    clicar(botao("Cancelar"));

    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()?.textContent).toContain("Descartar a grade?");
    clicar(botao("Descartar"));
    expect(fechar).toHaveBeenCalledOnce();
  });

  it("Cancelar fecha direto no passo 1 intocado", () => {
    montar();
    clicar(botao("Cancelar"));

    expect(fechar).toHaveBeenCalledOnce();
    expect(pergunta()).toBeNull();
  });

  it("Cancelar pergunta no passo 1 com texto ainda no campo", () => {
    montar();
    clicar(botao("Tamanho"));
    digitarSemSair(campo("#grade-valor-0"), "Especial");
    clicar(botao("Cancelar"));

    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()?.textContent).toContain("Descartar a grade?");
    clicar(botao("Descartar"));
    expect(fechar).toHaveBeenCalledOnce();
  });

  it("o Voltar interno volta ao passo 1 sem perguntar nem fechar a grade", () => {
    montar();
    irParaOPasso2();
    digitar(campo('input[aria-label="Estoque de M"]'), "7");
    clicar(botao("← Voltar"));

    expect(botao(BOTAO_GERAR_GRADE)).toBeTruthy();
    expect(fechar).not.toHaveBeenCalled();
    expect(pergunta()).toBeNull();
  });
});
