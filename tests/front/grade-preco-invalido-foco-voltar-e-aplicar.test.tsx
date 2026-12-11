// @vitest-environment jsdom
//
// Ressalva de revisão na grade de variações:
//  - quando uma linha fica com preço "NaN" (ex.: "1,2,"), salvar nomeia a linha
//    na mensagem de erro e foca `#grade-linha-preco-INDICE`;
//  - Voltar + Gerar não preserva preço "NaN" (o campo remonta vazio e o estado
//    acompanha, sem travar o salvar com erro invisível);
//  - "Aplicar para todas" só com estoque não esconde o preço inválido da linha
//    (só um preço aplicado sobrescreve e sincroniza os campos de preço).
import {
  type LinhaProntaDaGrade,
  ModalVarianteGrade,
} from "@/components/admin/products/ModalVarianteGrade";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOTAO_GERAR_GRADE, casaOTexto } from "./helpers/gerar-grade";

const { toastErro, toastInfo } = vi.hoisted(() => ({
  toastErro: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    info: toastInfo,
    success: vi.fn(),
    error: toastErro,
    warning: vi.fn(),
    loading: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function campo<T extends HTMLElement = HTMLInputElement>(seletor: string): T {
  const el = document.body.querySelector<T>(seletor);
  if (!el) throw new Error(`Campo não achado: ${seletor}`);
  return el;
}

function botao(texto: string | RegExp): HTMLButtonElement {
  const achado = [...document.body.querySelectorAll("button")].find((b) =>
    typeof texto === "string"
      ? (b.textContent ?? "").trim().startsWith(texto)
      : casaOTexto(b.textContent, texto),
  );
  if (!achado) throw new Error(`Botão não achado: ${texto}`);
  return achado;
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

async function digitarTeclaATecla(el: HTMLInputElement, texto: string) {
  const alterar = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => el.focus());
  for (const [i, tecla] of [...texto].entries()) {
    await act(async () => {
      const anterior = i === 0 ? "" : el.value;
      alterar?.call(el, anterior + tecla);
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: tecla,
        }),
      );
    });
  }
  await act(async () => el.blur());
}

describe("ModalVarianteGrade — preço inválido (NaN), foco, Voltar+Gerar e Aplicar para todas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onEfetivar = vi.fn<
    (linhas: LinhaProntaDaGrade[], precoDoProduto?: number) => boolean
  >(() => true);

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

  async function abrirNoPasso2() {
    await act(async () => {
      raiz.render(
        <ModalVarianteGrade
          aberto
          onFechar={vi.fn()}
          variantesExistentes={[]}
          sugestoesDeAtributo={[]}
          grupoUnicoEmUso={null}
          skusDaLoja={[]}
          precoDoProduto="100.00"
          onEfetivar={onEfetivar}
        />,
      );
    });
    await act(async () => botao("Tamanho").click());
    for (const valor of ["P", "M"]) {
      digitar(campo("#grade-valor-0"), valor);
      await act(async () => {
        campo<HTMLButtonElement>(
          'button[aria-label="Adicionar valor do atributo 1"]',
        ).click();
      });
    }
    await act(async () => botao(BOTAO_GERAR_GRADE).click());
  }

  it("efetivar nomeia a linha com preço inválido e leva o foco a grade-linha-preco-INDICE", async () => {
    await abrirNoPasso2();

    const precoM = campo("#grade-linha-preco-1");
    await digitarTeclaATecla(precoM, "1,2,");
    expect(precoM.value).toBe("1,2,");
    expect(document.activeElement).not.toBe(precoM);

    await act(async () => botao("Salvar").click());

    expect(onEfetivar).not.toHaveBeenCalled();
    expect(toastErro).toHaveBeenCalledWith(
      'Use um preço válido em "M", como 12,50.',
    );
    expect(document.activeElement).toBe(precoM);
  });

  it("Voltar + Gerar não preserva preço NaN (mantém estoque e preços válidos e deixa salvar)", async () => {
    await abrirNoPasso2();

    await digitarTeclaATecla(campo("#grade-linha-preco-0"), "49,90");
    digitar(campo("#grade-linha-estoque-1"), "7");
    await digitarTeclaATecla(campo("#grade-linha-preco-1"), "1,2,");

    await act(async () => botao("← Voltar").click());
    await act(async () => botao(BOTAO_GERAR_GRADE).click());

    expect(campo("#grade-linha-preco-0").value).toBe("49,90");
    expect(campo("#grade-linha-estoque-1").value).toBe("7");
    expect(campo("#grade-linha-preco-1").value).toBe("");

    await act(async () => botao("Salvar").click());

    expect(toastErro).not.toHaveBeenCalled();
    expect(onEfetivar).toHaveBeenCalledTimes(1);
    expect(onEfetivar.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ value: "P", priceOverride: 49.9 }),
      expect.objectContaining({
        value: "M",
        stockIncrement: 7,
        priceOverride: undefined,
      }),
    ]);
  });

  it("Aplicar para todas só com estoque não esconde o preço inválido da linha, e aplicar preço depois o substitui", async () => {
    await abrirNoPasso2();

    const precoM = campo("#grade-linha-preco-1");
    await digitarTeclaATecla(precoM, "1,2,");

    digitar(campo("#grade-aplicar-estoque"), "5");
    await act(async () => botao("Aplicar para todas").click());

    expect(campo("#grade-linha-estoque-0").value).toBe("5");
    expect(campo("#grade-linha-estoque-1").value).toBe("5");
    expect(precoM.value).toBe("1,2,");

    await act(async () => botao("Salvar").click());
    expect(onEfetivar).not.toHaveBeenCalled();
    expect(toastErro).toHaveBeenCalledWith(
      'Use um preço válido em "M", como 12,50.',
    );
    expect(document.activeElement).toBe(precoM);

    toastErro.mockClear();
    await digitarTeclaATecla(campo("#grade-aplicar-preco"), "39,90");
    await act(async () => botao("Aplicar para todas").click());

    expect(campo("#grade-linha-preco-0").value).toBe("39,90");
    expect(precoM.value).toBe("39,90");

    await act(async () => botao("Salvar").click());
    expect(toastErro).not.toHaveBeenCalled();
    expect(onEfetivar).toHaveBeenCalledTimes(1);
    expect(onEfetivar.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({
        value: "P",
        stockIncrement: 5,
        priceOverride: 39.9,
      }),
      expect.objectContaining({
        value: "M",
        stockIncrement: 5,
        priceOverride: 39.9,
      }),
    ]);
  });

  it("preço inválido em Aplicar para todas aponta o campo, foca grade-aplicar-preco e limpa após Voltar + Gerar", async () => {
    await abrirNoPasso2();

    const aplicarPreco = campo("#grade-aplicar-preco");
    await digitarTeclaATecla(aplicarPreco, "1,2,");

    await act(async () => botao("Salvar").click());
    expect(onEfetivar).not.toHaveBeenCalled();
    expect(toastErro).toHaveBeenCalledWith(
      "Use um preço válido, como 12,50.",
      expect.objectContaining({
        description: expect.stringContaining('"Aplicar para todas"'),
      }),
    );
    expect(document.activeElement).toBe(aplicarPreco);

    toastErro.mockClear();
    await act(async () => botao("← Voltar").click());
    await act(async () => botao(BOTAO_GERAR_GRADE).click());

    expect(campo("#grade-aplicar-preco").value).toBe("");
    await act(async () => botao("Salvar").click());
    expect(toastErro).not.toHaveBeenCalled();
    expect(onEfetivar).toHaveBeenCalledTimes(1);
  });
});
