// @vitest-environment jsdom
//
// Folha rápida "Escolher opções": bolinhas de cor reaproveitam `coresDoNome`
// (a mesma função da página do produto) e tratam "Estampa" como a página
// trata (sem bolinha no eixo Estampa nem no valor Estampa/Estampado).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CorpoDaFolhaDeOpcoes,
  FolhaDeOpcoes,
} from "@/components/ui/custom/FolhaDeOpcoes";
import type { ProductVariant } from "@/types";
import { coresDoNome, estiloDaAmostra } from "@/utils/cor-da-variacao";
import { criarEixosDaVariacao } from "@/utils/eixos-da-variacao";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "local" } }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const variante = (
  name: string,
  value: string,
  stockIncrement = 5,
): ProductVariant => ({
  id: `${name}:${value}`,
  productId: "p",
  name,
  value,
  stockIncrement,
  active: true,
});

function hexParaRgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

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

function abrirEixo(
  variantes: ProductVariant[],
  nomeDoEixo: string,
  escolhido?: string,
) {
  const modelo = criarEixosDaVariacao(variantes);
  const eixo = modelo.eixos.find((e) => e.nome === nomeDoEixo)!;
  const escolhas =
    escolhido === undefined
      ? new Map<string, string>()
      : new Map([[eixo.chave, escolhido]]);
  act(() => {
    raiz.render(
      <FolhaDeOpcoes aberta onMudar={() => {}}>
        <CorpoDaFolhaDeOpcoes
          id="f"
          product={
            { id: "p", name: "Vestido", price: 120, images: [] } as never
          }
          modelo={modelo}
          escolhas={escolhas}
          eixoAberto={eixo.chave}
          aviso={null}
          imagem=""
          preco={120}
          estoque={10}
          quantidade={1}
          indisponivel={false}
          cartStatus="idle"
          avisoDeAdicionado=""
          onAbrirEixo={() => {}}
          onEscolher={() => {}}
          onQuantidade={() => {}}
          onAdicionar={() => {}}
          onDetalhes={() => {}}
        />
      </FolhaDeOpcoes>,
    );
  });
  const cabecalho = document.querySelector<HTMLButtonElement>(
    `button[aria-controls="f-${eixo.chave}"]`,
  ) as HTMLButtonElement;
  const painel = document.getElementById(`f-${eixo.chave}`) as HTMLElement;
  return { cabecalho, painel };
}

const bolinhaDe = (el: Element) =>
  el.querySelector<HTMLElement>('span[aria-hidden="true"].rounded-full');

describe("FolhaDeOpcoes — cores resolvidas pela mesma função da página do produto", () => {
  const NOMES_DE_ROUPA = [
    "Preta",
    "Off-White",
    "Vinho",
    "Nude",
    "Terracota",
    "Caramelo",
    "Lilás",
    "Jeans",
    "Mostarda",
  ];

  it("resolve os nomes de cor de loja de roupa (feminino, compostos e tons) no painel e no cabeçalho", () => {
    const variantes = NOMES_DE_ROUPA.map((cor) => variante("Cor", cor));
    const { cabecalho, painel } = abrirEixo(variantes, "Cor", "Terracota");

    const doCabecalho = bolinhaDe(cabecalho);
    expect(doCabecalho).not.toBeNull();
    expect(doCabecalho?.style.backgroundColor).toBe(
      hexParaRgb(coresDoNome("Terracota")[0]!),
    );

    const botoes = [
      ...painel.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
    ];
    expect(botoes).toHaveLength(NOMES_DE_ROUPA.length);
    for (const nome of NOMES_DE_ROUPA) {
      const botao = botoes.find((b) => b.getAttribute("aria-label") === nome)!;
      const bolinha = bolinhaDe(botao);
      expect(bolinha, nome).not.toBeNull();
      expect(bolinha?.style.backgroundColor, nome).toBe(
        hexParaRgb(coresDoNome(nome)[0]!),
      );
    }
  });

  it("nome composto ganha bolinha na folha e usa o mesmo degradê de faixas da página", () => {
    const composto = "Xadrez Preto, Cinza e Branco";
    const { cabecalho, painel } = abrirEixo(
      [variante("Cor", composto), variante("Cor", "Preta")],
      "Cor",
      composto,
    );

    expect(bolinhaDe(cabecalho)).not.toBeNull();
    const botao = painel.querySelector<HTMLButtonElement>(
      `button[aria-label="${composto}"]`,
    )!;
    expect(bolinhaDe(botao)).not.toBeNull();

    const estilo = estiloDaAmostra(coresDoNome(composto));
    expect(estilo.backgroundColor).toBeUndefined();
    expect(estilo.backgroundImage).toContain("linear-gradient(to bottom");
    expect(estilo.backgroundImage?.match(/#[0-9a-f]{6}/gi)?.length).toBe(3);
  });

  it("eixo 'Estampa' não desenha bolinha nem chip pílula, igual à página do produto", () => {
    const { cabecalho, painel } = abrirEixo(
      [variante("Estampa", "Floral Preto"), variante("Estampa", "Azul")],
      "Estampa",
      "Floral Preto",
    );

    expect(bolinhaDe(cabecalho)).toBeNull();
    const botoes = [
      ...painel.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
    ];
    expect(botoes).toHaveLength(2);
    for (const botao of botoes) {
      expect(bolinhaDe(botao)).toBeNull();
      expect(botao.classList.contains("rounded-xl")).toBe(true);
      expect(botao.classList.contains("rounded-full")).toBe(false);
    }
  });

  it("valor 'Estampa' ou 'Estampado' no eixo Cor fica sem bolinha, só texto", () => {
    const { cabecalho, painel } = abrirEixo(
      [
        variante("Cor", "Estampa"),
        variante("Cor", "Estampado"),
        variante("Cor", "Vinho"),
      ],
      "Cor",
      "Estampa",
    );

    expect(bolinhaDe(cabecalho)).toBeNull();
    for (const valor of ["Estampa", "Estampado"]) {
      const botao = painel.querySelector<HTMLButtonElement>(
        `button[aria-label="${valor}"]`,
      )!;
      expect(bolinhaDe(botao), valor).toBeNull();
      expect(botao.textContent).toContain(valor);
    }
    const vinho = painel.querySelector<HTMLButtonElement>(
      'button[aria-label="Vinho"]',
    )!;
    expect(bolinhaDe(vinho)?.style.backgroundColor).toBe(
      hexParaRgb(coresDoNome("Vinho")[0]!),
    );
  });

  it.each(["Cor", "Cores", "Color", " cor "])(
    "eixo '%s' ganha bolinha como na página do produto",
    (nome) => {
      const { painel } = abrirEixo([variante(nome, "Nude")], nome);
      const botao = painel.querySelector<HTMLButtonElement>(
        'button[aria-label="Nude"]',
      )!;
      expect(bolinhaDe(botao)?.style.backgroundColor).toBe(
        hexParaRgb(coresDoNome("Nude")[0]!),
      );
    },
  );
});
