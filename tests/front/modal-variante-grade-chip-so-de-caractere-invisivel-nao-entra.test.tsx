// @vitest-environment jsdom
//
// GRADE DE VARIAÇÕES, passo 1 — texto feito só de caractere invisível.
// O `trim()` só tira espaço comum. Colar U+200B (largura zero), U+2800 (Braille
// em branco) ou U+3164 (preenchimento Hangul) no campo de valor e tocar no "+"
// criava um chip em branco, já marcado; e um atributo com nome invisível
// recebia "Este produto já usa X" em vez de ser tratado como sem nome.
// O modal passa a usar a mesma régua do nome do produto (`nomeTemConteudoVisivel`).
// Acento, CJK e emoji com ZWJ continuam sendo texto válido.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModalVarianteGrade } from "@/components/admin/products/ModalVarianteGrade";
import { BOTAO_GERAR_GRADE, casaOTexto } from "./helpers/gerar-grade";

const { toast } = vi.hoisted(() => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));
vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function montar(grupoUnicoEmUso: string | null = null) {
  act(() => {
    root.render(
      <ModalVarianteGrade
        aberto
        onFechar={vi.fn()}
        variantesExistentes={[]}
        sugestoesDeAtributo={[]}
        grupoUnicoEmUso={grupoUnicoEmUso}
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
    typeof texto === "string"
      ? (b.textContent ?? "").trim().startsWith(texto)
      : casaOTexto(b.textContent, texto),
  );
  if (!achado) throw new Error(`botão não achado: ${texto}`);
  return achado;
}

function clicar(el: HTMLElement) {
  act(() => {
    el.click();
  });
}

function digitar(el: HTMLInputElement, valor: string) {
  act(() => {
    el.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    el.blur();
  });
}

const adicionarValor = (valor: string) => {
  digitar(campo("#grade-valor-0"), valor);
  clicar(
    campo<HTMLButtonElement>(
      "button[aria-label='Adicionar valor do atributo 1']",
    ),
  );
};

const chipsMarcados = () =>
  document.body.querySelectorAll('button[aria-label^="Tirar "]').length;
const contagem = () =>
  document.body.querySelector('[data-testid="contagem-do-atributo"]')
    ?.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

// Por código, não literal: o texto colado de verdade é invisível no editor.
const ZWSP = String.fromCodePoint(0x200b);
const BRAILLE_EM_BRANCO = String.fromCodePoint(0x2800);
const HANGUL_PREENCHIMENTO = String.fromCodePoint(0x3164);
const ZWJ = String.fromCodePoint(0x200d);

const INVISIVEIS: [string, string][] = [
  ["U+200B (largura zero)", ZWSP],
  ["U+2800 (Braille em branco)", BRAILLE_EM_BRANCO],
  ["U+3164 (preenchimento Hangul)", HANGUL_PREENCHIMENTO],
  [
    "vários juntos, com espaço comum",
    ` ${ZWSP}${BRAILLE_EM_BRANCO}${HANGUL_PREENCHIMENTO} `,
  ],
];

describe("grade, passo 1 — valor só de caractere invisível", () => {
  it.each(INVISIVEIS)("%s: não vira chip nem marcação", (_nome, texto) => {
    montar();
    clicar(botao("Tamanho"));
    adicionarValor(texto);
    expect(chipsMarcados()).toBe(0);
    expect(contagem()).toBe("nenhum selecionado");
    expect(botao(BOTAO_GERAR_GRADE).textContent).toBe("Gerar grade");
    expect(botao(BOTAO_GERAR_GRADE).disabled).toBe(true);
  });

  it("controle: espaço comum continua recusado", () => {
    montar();
    clicar(botao("Tamanho"));
    adicionarValor("     ");
    expect(chipsMarcados()).toBe(0);
    expect(contagem()).toBe("nenhum selecionado");
  });

  it.each([
    ["valor simples", "P"],
    ["com acento", "Água-marinha"],
    ["CJK", "红色"],
    ["emoji com ZWJ", `👨${ZWJ}👩${ZWJ}👧`],
    ["invisível no meio de texto visível", `Sob${ZWSP} medida`],
  ])("controle, %s: continua entrando como chip marcado", (_nome, texto) => {
    montar();
    clicar(botao("Tamanho"));
    adicionarValor(texto);
    expect(chipsMarcados()).toBe(1);
    expect(contagem()).toBe("1 selecionado");
    expect(botao(BOTAO_GERAR_GRADE).textContent).toBe("Gerar 1 opção");
  });
});

describe("grade, passo 1 — nome do atributo só de caractere invisível", () => {
  it.each(INVISIVEIS)(
    "%s: não recebe 'Este produto já usa' (é um atributo sem nome)",
    (_nome, texto) => {
      montar("Cor");
      clicar(botao("Outro"));
      digitar(campo("#grade-nome-0"), texto);
      adicionarValor("P");
      clicar(botao(BOTAO_GERAR_GRADE));
      const avisos = toast.error.mock.calls.map((c) => c[0]);
      expect(avisos).not.toContain('Este produto já usa "Cor"');
    },
  );

  it.each([
    ["nome comum diferente", "Material"],
    ["nome com acento", "Tamanho útil"],
    ["nome em CJK", "颜色"],
  ])(
    "controle, %s: a trava de um grupo segue recusando",
    (_nome, nomeDoAtributo) => {
      montar("Cor");
      clicar(botao("Outro"));
      digitar(campo("#grade-nome-0"), nomeDoAtributo);
      adicionarValor("P");
      clicar(botao(BOTAO_GERAR_GRADE));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error.mock.calls[0]?.[0]).toBe('Este produto já usa "Cor"');
    },
  );
});
