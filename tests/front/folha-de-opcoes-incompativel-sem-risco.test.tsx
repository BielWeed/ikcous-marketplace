// @vitest-environment jsdom
//
// Folha rápida "Escolher opções": tamanho que só não combina com a cor
// escolhida fica esmaecido com borda tracejada e SEM risco (tocável para
// trocar), como na página do produto (`FileirasDeVariacao`). Só o esgotado de
// verdade (sem estoque em nenhuma cor) aparece riscado e desabilitado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CorpoDaFolhaDeOpcoes,
  FolhaDeOpcoes,
} from "@/components/ui/custom/FolhaDeOpcoes";
import type { ProductVariant } from "@/types";
import { criarEixosDaVariacao } from "@/utils/eixos-da-variacao";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "local" } }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const variante = (value: string, stockIncrement: number): ProductVariant => ({
  id: value,
  productId: "p",
  name: "Cor / Tamanho",
  value,
  stockIncrement,
  active: true,
});

// Com Cor = Verde escolhida, no eixo Tamanho:
//   PP -> estoque 5 em Azul, 0 em Verde: incompatível (tocável, tracejado, SEM risco)
//   P  -> existe só em Azul (estoque 4): incompatível (tocável, tracejado, SEM risco)
//   G  -> estoque 5 em Verde: disponível (normal, borda lisa, SEM risco)
//   GG -> estoque 0 em todas as cores: esgotado de verdade (travado, borda lisa, RISCADO)
const modelo = criarEixosDaVariacao([
  variante("Azul / PP", 5),
  variante("Verde / PP", 0),
  variante("Azul / P", 4),
  variante("Verde / G", 5),
  variante("Azul / GG", 0),
  variante("Verde / GG", 0),
]);
const eixoCor = modelo.eixos.find((e) => e.nome === "Cor")!;
const eixoTamanho = modelo.eixos.find((e) => e.nome === "Tamanho")!;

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
  document.body.innerHTML = "";
});

function abrirTamanhoComVerde(
  onEscolher: (chave: string, valor: string) => void = () => {},
) {
  act(() => {
    raiz.render(
      <FolhaDeOpcoes aberta onMudar={() => {}}>
        <CorpoDaFolhaDeOpcoes
          id="f"
          product={{ id: "p", name: "Blusa", price: 89, images: [] } as never}
          modelo={modelo}
          escolhas={new Map([[eixoCor.chave, "Verde"]])}
          eixoAberto={eixoTamanho.chave}
          aviso={null}
          imagem=""
          preco={89}
          estoque={5}
          quantidade={1}
          indisponivel={false}
          cartStatus="idle"
          avisoDeAdicionado=""
          onAbrirEixo={() => {}}
          onEscolher={onEscolher}
          onQuantidade={() => {}}
          onAdicionar={() => {}}
          onDetalhes={() => {}}
        />
      </FolhaDeOpcoes>,
    );
  });
}

const botaoDoTamanho = (valor: string) => {
  const painel = document.getElementById(`f-${eixoTamanho.chave}`)!;
  return [
    ...painel.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
  ].find(
    (b) =>
      b.getAttribute("aria-label") === valor ||
      b.getAttribute("aria-label")?.startsWith(`${valor}, `),
  )!;
};

describe("FolhaDeOpcoes — riscado só para esgotado de verdade; incompatível segue a página do produto", () => {
  it("tamanho incompatível com a cor escolhida fica tracejado e SEM risco, e continua tocável", () => {
    const onEscolher = vi.fn();
    abrirTamanhoComVerde(onEscolher);

    for (const valor of ["PP", "P"]) {
      const botao = botaoDoTamanho(valor);
      expect(botao.disabled, valor).toBe(false);
      expect(botao.classList.contains("line-through"), valor).toBe(false);
      expect(botao.classList.contains("border-dashed"), valor).toBe(true);
      expect(botao.classList.contains("border-solid"), valor).toBe(false);
      expect(botao.className, valor).not.toMatch(/(^|\s)opacity-/);
    }

    act(() => botaoDoTamanho("PP").click());
    expect(onEscolher).toHaveBeenCalledWith(eixoTamanho.chave, "PP");
  });

  it("só o esgotado de verdade fica riscado, com borda lisa e desabilitado; disponível fica normal", () => {
    abrirTamanhoComVerde();

    const disponivel = botaoDoTamanho("G");
    expect(disponivel.disabled).toBe(false);
    expect(disponivel.classList.contains("line-through")).toBe(false);
    expect(disponivel.classList.contains("border-dashed")).toBe(false);
    expect(disponivel.classList.contains("border-solid")).toBe(true);

    const esgotado = botaoDoTamanho("GG");
    expect(esgotado.disabled).toBe(true);
    expect(esgotado.classList.contains("line-through")).toBe(true);
    expect(esgotado.classList.contains("border-dashed")).toBe(false);
    expect(esgotado.classList.contains("border-solid")).toBe(true);
    expect(esgotado.classList.contains("cursor-not-allowed")).toBe(true);

    // Os três estados têm aparências visualmente distintas entre si.
    const incompativel = botaoDoTamanho("PP");
    expect(
      new Set([
        disponivel.className,
        incompativel.className,
        esgotado.className,
      ]).size,
    ).toBe(3);
  });

  it("mantém a ordem das opções intacta", () => {
    abrirTamanhoComVerde();
    const painel = document.getElementById(`f-${eixoTamanho.chave}`)!;
    const ordem = [
      ...painel.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
    ].map((b) => (b.getAttribute("aria-label") ?? "").split(",")[0]);
    expect(ordem).toEqual(["PP", "P", "G", "GG"]);
  });
});
