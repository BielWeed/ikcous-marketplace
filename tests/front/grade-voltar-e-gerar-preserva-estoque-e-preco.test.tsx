// @vitest-environment jsdom
//
// Item 4 (grade, etapa 2): clicar em "← Voltar" e depois em "Gerar combinações"
// de novo preserva o estoque e o preço já digitados das combinações que
// continuam existindo, sem zerar o trabalho da lojista.
import {
  type LinhaProntaDaGrade,
  ModalVarianteGrade,
} from "@/components/admin/products/ModalVarianteGrade";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botaoDoAtributo } from "./helpers/atributo-da-variacao";
import { BOTAO_GERAR_GRADE, casaOTexto } from "./helpers/gerar-grade";

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function botao(texto: string | RegExp): HTMLButtonElement {
  const achado = [...document.body.querySelectorAll("button")].find((b) =>
    casaOTexto(b.textContent, texto),
  ) as HTMLButtonElement | undefined;
  if (!achado) throw new Error(`Botão "${texto}" não encontrado.`);
  return achado;
}

function botaoCor(posicao: number, rotulo: string): HTMLButtonElement {
  const cartao = document.querySelector<HTMLElement>(
    `[data-testid="atributo-${posicao}"]`,
  );
  const b = cartao?.querySelector<HTMLButtonElement>(
    `[aria-label="${rotulo}"]`,
  );
  if (!b)
    throw new Error(
      `Cor "${rotulo}" não encontrada no atributo ${posicao + 1}.`,
    );
  return b;
}

function digitar(id: string, valor: string, comBlur = true) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) throw new Error(`Campo #${id} não encontrado.`);
  el.focus();
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  if (comBlur) el.blur();
}

describe("ModalVarianteGrade — Voltar e Gerar preserva estoque e preço das combinações mantidas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
  });

  it("preserva estoque e preço das combinações mantidas e inicia zeradas apenas as novas", async () => {
    const onEfetivar = vi.fn<
      (linhas: LinhaProntaDaGrade[], precoDoProduto?: number) => boolean
    >(() => true);

    await act(async () => {
      raiz.render(
        <ModalVarianteGrade
          aberto
          onFechar={vi.fn()}
          variantesExistentes={[]}
          sugestoesDeAtributo={["Cor", "Tamanho"]}
          grupoUnicoEmUso={null}
          skusDaLoja={[]}
          precoDoProduto="100.00"
          onEfetivar={onEfetivar}
        />,
      );
    });

    // Passo 1: Cor (Preto, Branco) × Tamanho (P, M) = 4 combinações.
    await act(async () => botaoDoAtributo(0, "Cor").click());
    await act(async () => botaoCor(0, "Preto").click());
    await act(async () => botaoCor(0, "Branco").click());
    await act(async () => botao("+ Adicionar outro atributo").click());
    await act(async () => botaoDoAtributo(1, "Tamanho").click());
    await act(async () => botaoDoAtributo(1, "P").click());
    await act(async () => botaoDoAtributo(1, "M").click());
    await act(async () => botao(BOTAO_GERAR_GRADE).click());

    // Passo 2: preenche Preto / P (linha 0) e Branco / M (linha 3); última edição sem blur.
    await act(async () => {
      digitar("grade-linha-preco-0", "89,50");
      digitar("grade-linha-estoque-3", "5");
      digitar("grade-linha-preco-3", "95,00");
      digitar("grade-linha-estoque-0", "12", false);
    });

    // Volta ao passo 1, tira Branco e adiciona Verde; gera de novo.
    await act(async () => botao("← Voltar").click());
    await act(async () => botaoCor(0, "Branco").click());
    await act(async () => botaoCor(0, "Verde").click());
    await act(async () => botao(BOTAO_GERAR_GRADE).click());

    // Ordem: 0 = Preto / P (mantida), 1 = Preto / M (mantida), 2 = Verde / P (nova), 3 = Verde / M (nova).
    expect(
      (document.getElementById("grade-linha-estoque-0") as HTMLInputElement)
        .value,
    ).toBe("12");
    expect(
      (document.getElementById("grade-linha-preco-0") as HTMLInputElement)
        .value,
    ).toBe("89,50");
    expect(
      (document.getElementById("grade-linha-estoque-1") as HTMLInputElement)
        .value,
    ).toBe("0");
    expect(
      (document.getElementById("grade-linha-preco-1") as HTMLInputElement)
        .value,
    ).toBe("");
    expect(
      (document.getElementById("grade-linha-estoque-2") as HTMLInputElement)
        .value,
    ).toBe("0");
    expect(
      (document.getElementById("grade-linha-preco-2") as HTMLInputElement)
        .value,
    ).toBe("");

    await act(async () => botao("Salvar 4 variações").click());
    expect(onEfetivar).toHaveBeenCalledTimes(1);
    expect(onEfetivar.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({
        value: "Preto / P",
        stockIncrement: 12,
        priceOverride: 89.5,
      }),
      expect.objectContaining({
        value: "Preto / M",
        stockIncrement: 0,
        priceOverride: undefined,
      }),
      expect.objectContaining({
        value: "Verde / P",
        stockIncrement: 0,
        priceOverride: undefined,
      }),
      expect.objectContaining({
        value: "Verde / M",
        stockIncrement: 0,
        priceOverride: undefined,
      }),
    ]);
  });
});
