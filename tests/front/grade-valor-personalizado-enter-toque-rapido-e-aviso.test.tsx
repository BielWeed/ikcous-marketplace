// @vitest-environment jsdom
//
// Item 5 (grade, valor personalizado):
//  - apertar Enter adiciona o valor digitado e limpa o campo mantendo o foco;
//  - tocar rápido em "+" (< 200 ms, sem blur) pega o texto atual e adiciona;
//  - quando há texto digitado ainda não incluído, o aviso diz que falta incluir
//    o texto digitado.
import { ModalVarianteGrade } from "@/components/admin/products/ModalVarianteGrade";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botaoDoAtributo } from "./helpers/atributo-da-variacao";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: toastError,
    warning: vi.fn(),
    loading: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitarSemBlur(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) throw new Error(`Campo #${id} não encontrado.`);
  el.focus();
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return el;
}

const resumo = () =>
  (document.querySelector('[data-testid="resumo-da-grade"]')?.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();

const selecionadas = () =>
  [...document.querySelectorAll('button[aria-label^="Tirar "]')].map((b) =>
    (b.getAttribute("aria-label") ?? "").replace("Tirar ", ""),
  );

describe("ModalVarianteGrade — valor personalizado (Enter, toque rápido em '+' e aviso)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  async function abrirComCor() {
    await act(async () => {
      raiz.render(
        <ModalVarianteGrade
          aberto
          onFechar={vi.fn()}
          variantesExistentes={[]}
          sugestoesDeAtributo={["Cor", "Tamanho"]}
          grupoUnicoEmUso={null}
          skusDaLoja={[]}
          precoDoProduto=""
          onEfetivar={() => true}
        />,
      );
    });
    await act(async () => botaoDoAtributo(0, "Cor").click());
  }

  it("Enter adiciona o valor digitado (<200 ms), limpa o campo e mantém o foco", async () => {
    await abrirComCor();

    let campo!: HTMLInputElement;
    await act(async () => {
      campo = digitarSemBlur("grade-valor-0", "Off-white");
      await vi.advanceTimersByTimeAsync(50);
    });

    await act(async () => {
      campo.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(selecionadas()).toEqual(["Off-white"]);
    expect(campo.value).toBe("");
    expect(document.activeElement).toBe(campo);
    expect(resumo()).toContain("1 cor = 1 opção");

    // Valor com separador " / " via Enter continua sendo recusado sem limpar.
    await act(async () => {
      digitarSemBlur("grade-valor-0", "Preto / Branco");
      campo.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(selecionadas()).toEqual(["Off-white"]);
  });

  it("toque rápido em '+' (<200 ms, sem blur) inclui o texto atual e não ressuscita o rascunho depois", async () => {
    await abrirComCor();

    let campo!: HTMLInputElement;
    await act(async () => {
      campo = digitarSemBlur("grade-valor-0", "Terracota");
      await vi.advanceTimersByTimeAsync(50);
    });

    const mais = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Adicionar valor do atributo 1"]',
    );
    if (!mais) throw new Error('Botão "+" não encontrado.');

    await act(async () => {
      mais.click();
    });

    expect(selecionadas()).toEqual(["Terracota"]);
    expect(campo.value).toBe("");

    // O timer antigo de 200 ms foi cancelado: nada volta ao campo depois.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(campo.value).toBe("");
    expect(
      document.querySelector('[data-testid="aviso-texto-pendente-da-grade"]'),
    ).toBeNull();
  });

  it("aviso diz que falta incluir o texto digitado quando há texto pendente (sozinho ou junto de opção marcada)", async () => {
    await abrirComCor();

    // Sem nenhuma opção marcada e com texto pendente (mesmo antes de 200 ms).
    await act(async () => {
      digitarSemBlur("grade-valor-0", "Off-white");
    });
    expect(resumo()).toContain('Falta incluir "Off-white"');
    expect(resumo()).toMatch(/\+.*Enter/);

    // Mesmo já havendo uma opção marcada, o texto ainda pendente segue avisado.
    const preto = document.querySelector<HTMLButtonElement>(
      '[data-testid="atributo-0"] button[aria-label="Preto"]',
    );
    await act(async () => preto?.click());
    expect(resumo()).toContain("1 cor = 1 opção");
    expect(resumo()).toContain('Falta incluir "Off-white"');

    // Depois de incluir, o aviso some.
    const mais = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Adicionar valor do atributo 1"]',
    );
    await act(async () => mais?.click());
    expect(selecionadas()).toEqual(["Preto", "Off-white"]);
    expect(
      document.querySelector('[data-testid="aviso-texto-pendente-da-grade"]'),
    ).toBeNull();
  });
});
