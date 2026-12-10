// @vitest-environment jsdom
//
// Regressão de dois defeitos no Balcão ("Vender") no celular (Android):
// 1) Tocar em "+" de produto ou variação na busca (ou remover o último item do
//    cupom) devolvia o foco ao campo de texto e abria o teclado sozinho.
//    No ponteiro grosso / toque o foco não vai para o campo de texto e nunca
//    cai em `<body>`; no ponteiro fino (mouse/teclado/leitor) mantém o foco.
// 2) Na aba Buscar no celular, os cartões `.pdv-item` encolhiam até 68 px
//    (controles vazavam) e a lista não rolava até o item recém-adicionado.
import { readFileSync } from "node:fs";
import {
  BuscaDeProduto,
  type ProdutoEncontradoNaBusca,
  type VarianteEncontradaNaBusca,
} from "@/components/admin/pdv/BuscaDeProduto";
import { CupomDaVenda } from "@/components/admin/pdv/CupomDaVenda";
import {
  type EstadoDaVenda,
  type ItemDoCupom,
  estadoInicialDaVenda,
  reducerDaVenda,
} from "@/hooks/useVendaPresencial";
import postcss from "postcss";
import { act, useReducer } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function simularPonteiroGrosso(grosso: boolean): void {
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    matches: grosso && consulta === "(pointer: coarse)",
    media: consulta,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

function dispararPonteiro(
  alvo: HTMLElement,
  pointerType: "touch" | "mouse",
): void {
  const evento = new MouseEvent("pointerdown", { bubbles: true });
  Object.defineProperty(evento, "pointerType", { value: pointerType });
  alvo.dispatchEvent(evento);
}

function botaoPorTexto(texto: string): HTMLButtonElement {
  const achado = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  );
  expect(achado, `botão "${texto}"`).toBeTruthy();
  return achado!;
}

function botaoPorRotulo(rotulo: string): HTMLButtonElement {
  const achado = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${rotulo}"]`,
  );
  expect(achado, `botão "${rotulo}"`).toBeTruthy();
  return achado!;
}

const PRODUTO_SIMPLES: ProdutoEncontradoNaBusca = {
  id: "p1",
  nome: "Caneca",
  preco_venda: 25,
  estoque: 5,
  imagem_url: null,
  imagem_urls: null,
  product_variants: [],
};

const VARIANTE_M: VarianteEncontradaNaBusca = {
  id: "v1",
  name: "Tamanho",
  value: "M",
  price_override: null,
  stock_increment: 4,
  active: true,
  image_url: null,
};

const PRODUTO_COM_VARIACAO: ProdutoEncontradoNaBusca = {
  id: "p2",
  nome: "Camiseta",
  preco_venda: 59.9,
  estoque: 4,
  imagem_url: null,
  imagem_urls: null,
  product_variants: [VARIANTE_M],
};

function item(id: string, nome: string, quantidade = 1): ItemDoCupom {
  return {
    chave: `${id}::`,
    productId: id,
    variantId: null,
    nome,
    variacao: null,
    preco: 20,
    quantidade,
    estoque: 5,
    imagem: "",
  };
}

function vendaCom(itens: readonly ItemDoCupom[]): EstadoDaVenda {
  return {
    ...estadoInicialDaVenda(() => "teste-celular"),
    etapa: "cupom",
    itens,
  };
}

describe("BuscaDeProduto — foco sem abrir teclado no toque", () => {
  it("ponteiro grosso (celular): tocar em produto simples não foca o campo e mantém foco no botão", async () => {
    simularPonteiroGrosso(true);
    const despachar = vi.fn();
    await act(async () => {
      root.render(
        <BuscaDeProduto
          visivel
          despachar={despachar}
          buscarProdutos={async () => ({
            total: 1,
            produtos: [PRODUTO_SIMPLES],
          })}
        />,
      );
    });

    const campo = document.getElementById("busca-manual-de-produto")!;
    const linha = botaoPorTexto("Caneca");
    act(() => campo.focus());
    expect(document.activeElement).toBe(campo);

    act(() => {
      dispararPonteiro(linha, "touch");
      linha.click();
    });

    expect(despachar).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(campo);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(linha);
  });

  it("ponteiro grosso (celular): tocar em variação não foca o campo e mantém foco no botão da variação", async () => {
    simularPonteiroGrosso(true);
    const despachar = vi.fn();
    await act(async () => {
      root.render(
        <BuscaDeProduto
          visivel
          despachar={despachar}
          buscarProdutos={async () => ({
            total: 1,
            produtos: [PRODUTO_COM_VARIACAO],
          })}
        />,
      );
    });

    const campo = document.getElementById("busca-manual-de-produto")!;
    act(() => botaoPorTexto("Camiseta").click());
    const botaoVariacao = botaoPorTexto("Tamanho M");
    act(() => campo.focus());

    act(() => {
      dispararPonteiro(botaoVariacao, "touch");
      botaoVariacao.click();
    });

    expect(despachar).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(campo);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(botaoVariacao);
  });

  it("tela híbrida (ponteiro fino): toque não foca o campo; mouse e teclado mantêm o foco no campo", async () => {
    simularPonteiroGrosso(false);
    const despachar = vi.fn();
    await act(async () => {
      root.render(
        <BuscaDeProduto
          visivel
          despachar={despachar}
          buscarProdutos={async () => ({
            total: 1,
            produtos: [PRODUTO_SIMPLES],
          })}
        />,
      );
    });

    const campo = document.getElementById("busca-manual-de-produto")!;
    const linha = botaoPorTexto("Caneca");

    act(() => {
      dispararPonteiro(linha, "touch");
      linha.click();
    });
    expect(document.activeElement).toBe(linha);
    expect(document.activeElement).not.toBe(campo);

    act(() => {
      dispararPonteiro(linha, "mouse");
      linha.click();
    });
    expect(document.activeElement).toBe(campo);

    act(() => {
      linha.focus();
      linha.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      linha.click();
    });
    expect(document.activeElement).toBe(campo);
  });
});

describe("CupomDaVenda — remover último item no celular não abre teclado", () => {
  function CupomComBusca({ comAbas }: { readonly comAbas: boolean }) {
    const [estado, despachar] = useReducer(
      reducerDaVenda,
      vendaCom([item("p1", "Caneca")]),
    );
    return (
      <>
        {comAbas && (
          <div role="tablist" aria-label="Adicionar produto à venda">
            <button type="button" role="tab" aria-selected="true">
              Buscar
            </button>
          </div>
        )}
        <input
          id={comAbas ? "busca-manual-de-produto" : "codigo-de-barras-manual"}
          aria-label="Entrada de produto"
        />
        <CupomDaVenda
          estado={estado}
          despachar={despachar}
          subtotal={20}
          onNavigate={() => {}}
          feedback={null}
        />
      </>
    );
  }

  it("ponteiro grosso: remover o único item vai para a aba ativa e não foca o campo de busca", async () => {
    simularPonteiroGrosso(true);
    await act(async () => {
      root.render(<CupomComBusca comAbas />);
    });

    const campo = document.getElementById("busca-manual-de-produto")!;
    const remover = botaoPorRotulo("Remover Caneca da venda");
    act(() => {
      dispararPonteiro(remover, "touch");
      remover.click();
    });

    expect(document.activeElement).not.toBe(campo);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toBe("Buscar");
  });

  it("ponteiro grosso sem abas: foco cai na seção do cupom, nunca no campo nem em body", async () => {
    simularPonteiroGrosso(true);
    await act(async () => {
      root.render(<CupomComBusca comAbas={false} />);
    });

    const campo = document.getElementById("codigo-de-barras-manual")!;
    act(() => botaoPorRotulo("Remover Caneca da venda").click());

    expect(document.activeElement).not.toBe(campo);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(host.querySelector(".pdv-cupom"));
  });

  it("ponteiro fino (mouse/teclado): remover o único item continua focando o campo de busca", async () => {
    simularPonteiroGrosso(false);
    await act(async () => {
      root.render(<CupomComBusca comAbas />);
    });

    const campo = document.getElementById("busca-manual-de-produto")!;
    act(() => botaoPorRotulo("Remover Caneca da venda").click());
    expect(document.activeElement).toBe(campo);
  });
});

describe("CupomDaVenda — rolar só a lista até o item recém-adicionado", () => {
  function domRect(top: number, height: number): DOMRect {
    return {
      top,
      bottom: top + height,
      left: 0,
      right: 380,
      width: 380,
      height,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect;
  }

  it("rola ul.scrollTop até o item novo sem scrollIntoView e sem roubar foco", async () => {
    const iniciais = [
      item("p1", "Caneca"),
      item("p2", "Prato"),
      item("p3", "Garrafa"),
    ];
    const renderizar = (estado: EstadoDaVenda) => (
      <>
        <button type="button" id="botao-da-busca">
          Adicionar
        </button>
        <CupomDaVenda
          estado={estado}
          despachar={() => {}}
          subtotal={60}
          onNavigate={() => {}}
          feedback={null}
        />
      </>
    );

    await act(async () => {
      root.render(renderizar(vendaCom(iniciais)));
    });

    const botaoBusca = document.getElementById("botao-da-busca")!;
    act(() => botaoBusca.focus());
    expect(document.activeElement).toBe(botaoBusca);

    const lista = host.querySelector<HTMLUListElement>(".pdv-cupom > ul")!;
    Object.defineProperty(lista, "clientHeight", {
      configurable: true,
      value: 120,
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this === lista) return domRect(400, 120);
        if (this.tagName === "LI" && this.parentElement === lista) {
          const indice = Array.from(lista.children).indexOf(this);
          return domRect(400 + indice * 96 - lista.scrollTop, 88);
        }
        return domRect(0, 0);
      },
    );

    const scrollIntoViewOriginal = Element.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewSpy;
    try {
      const quatro = [...iniciais, item("p4", "Caderno")];
      await act(async () => {
        root.render(
          renderizar({
            ...vendaCom(quatro),
            ultimaEntrada: { chave: "p4::", codigo: "p4::", em: 100 },
          }),
        );
      });

      // Item 4 está em [288, 376] numa lista de 120 px -> rola até 256.
      expect(lista.scrollTop).toBe(256);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(botaoBusca);

      // Incrementar item 1 (acima da dobra, em [0, 88]) rola a lista de volta.
      const comPrimeiroIncrementado = [
        item("p1", "Caneca", 2),
        item("p2", "Prato"),
        item("p3", "Garrafa"),
        item("p4", "Caderno"),
      ];
      await act(async () => {
        root.render(
          renderizar({
            ...vendaCom(comPrimeiroIncrementado),
            ultimaEntrada: { chave: "p1::", codigo: "p1::", em: 200 },
          }),
        );
      });

      expect(lista.scrollTop).toBe(0);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(botaoBusca);

      // Item 1 já visível em [0, 88]: nova adição nele não desloca scrollTop.
      await act(async () => {
        root.render(
          renderizar({
            ...vendaCom([
              item("p1", "Caneca", 3),
              item("p2", "Prato"),
              item("p3", "Garrafa"),
              item("p4", "Caderno"),
            ]),
            ultimaEntrada: { chave: "p1::", codigo: "p1::", em: 300 },
          }),
        );
      });

      expect(lista.scrollTop).toBe(0);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(botaoBusca);
    } finally {
      Element.prototype.scrollIntoView = scrollIntoViewOriginal;
    }
  });
});

describe("pdv.css — cartão não encolhe no celular e cupom na busca garante item inteiro", () => {
  function declaracoes(
    seletor: string,
    media: string | null,
  ): Map<string, string> {
    const css = readFileSync("src/components/admin/pdv/pdv.css", "utf8");
    const raiz = postcss.parse(css);
    const saida = new Map<string, string>();
    raiz.walkRules((regra) => {
      const pai = regra.parent;
      const mediaDoPai =
        pai?.type === "atrule" ? (pai as postcss.AtRule).params : null;
      if (regra.selector.replace(/\s+/g, " ").trim() !== seletor) return;
      if (mediaDoPai !== media) return;
      regra.walkDecls((d) => {
        saida.set(d.prop, d.value);
      });
    });
    return saida;
  }

  it("item do cupom e cabeçalho não encolhem no celular e lista isola a rolagem", () => {
    expect(declaracoes(".pdv-item", null).get("flex-shrink")).toBe("0");
    expect(
      declaracoes(".pdv-cupom > .pdv-heading", null).get("flex-shrink"),
    ).toBe("0");
    const lista = declaracoes('.pdv-cupom[data-resumo="false"] > ul', null);
    expect(lista.get("min-height")).toBe("0");
    expect(lista.get("overscroll-behavior")).toBe("contain");
  });

  it("no modo buscar no celular, Venda atual ajusta ao conteúdo com teto e sem prender em 30%", () => {
    const base = declaracoes(
      '.pdv[data-modo="buscar"] .pdv-cupom[data-resumo="false"]',
      null,
    );
    expect(base.get("flex")).toBe("0 0 auto");
    expect(base.get("flex")).not.toContain("30%");
    expect(base.get("min-height")).toBe("8rem");

    const celular = declaracoes(
      '.pdv[data-modo="buscar"] .pdv-cupom[data-resumo="false"]',
      "(max-width: 1279px)",
    );
    expect(celular.get("max-height")).toBe("clamp(10.5rem, 25dvh, 11.5rem)");
    expect(celular.get("gap")).toBe("8px");

    const listaNaBusca = declaracoes(
      '.pdv[data-modo="buscar"] .pdv-cupom[data-resumo="false"] > ul',
      "(max-width: 1279px)",
    );
    expect(listaNaBusca.get("flex")).toBe("1 1 auto");

    const comAviso = declaracoes(
      '.pdv[data-modo="buscar"] .pdv-cupom[data-resumo="false"]:has(> .pdv-notice)',
      "(max-width: 1279px)",
    );
    expect(comAviso.get("max-height")).toBe("none");

    // O teto móvel não vaza para o bloco do computador (>= 1280 px).
    const desktop = declaracoes(
      '.pdv[data-modo="buscar"] .pdv-cupom[data-resumo="false"]',
      "(min-width: 1280px)",
    );
    expect(desktop.get("max-height")).toBeUndefined();
  });
});
