import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { classesDoCelular } from "./classes-do-celular";

const fonte = readFileSync("src/views/customer/OrderDetailsView.tsx", "utf8");

function classeDepoisDoMarcador(marcador: string) {
  const inicio = fonte.indexOf(marcador);
  expect(inicio).toBeGreaterThanOrEqual(0);
  // Primeiro literal entre aspas depois de `className=` (com ou sem `{cn(`).
  const depois = fonte.slice(inicio);
  const atributo = depois.indexOf("className=");
  if (atributo < 0) return "";
  const abre = depois.indexOf('"', atributo);
  const fecha = abre < 0 ? -1 : depois.indexOf('"', abre + 1);
  return fecha < 0 ? "" : depois.slice(abre + 1, fecha);
}

describe("detalhe do pedido no computador — P10", () => {
  it("mantém todos os estilos da ficha dentro do breakpoint de computador", () => {
    const arquivo = "src/views/customer/pedido-detalhe-desktop.css";
    const css = postcss.parse(readFileSync(arquivo, "utf8"), { from: arquivo });
    const regras = css.nodes.filter((no) => no.type !== "comment");
    expect(regras).toHaveLength(1);
    expect(regras[0]).toMatchObject({
      type: "atrule",
      name: "media",
      params: "(width >= 1024px)",
    });
    css.walkRules((regra) => {
      for (const seletor of regra.selectors) {
        expect(seletor).toMatch(/^\[data-pedido-detalhe(?:\b|-)/);
      }
    });
  });

  it("usa a cor de leitura forte sobre os fundos do andamento", () => {
    const css = postcss.parse(
      readFileSync("src/views/customer/pedido-detalhe-desktop.css", "utf8"),
    );
    const seletor = "[data-pedido-detalhe] [data-pedido-detalhe-status] p";
    const cores: string[] = [];
    css.walkRules((rule) => {
      if (rule.selectors.includes(seletor)) {
        rule.walkDecls("color", (decl) => {
          cores.push(decl.value);
        });
      }
    });
    expect(cores).toEqual(["var(--detalhe-pedido-tinta)"]);
  });

  it("distribui as ações presentes em colunas sem exigir que todas existam", () => {
    const css = postcss.parse(
      readFileSync("src/views/customer/pedido-detalhe-desktop.css", "utf8"),
    );
    const acoes = '[data-pedido-detalhe] [data-pedido-detalhe-bloco="acoes"]';
    const declaracoes = new Map<string, string>();
    css.walkRules(acoes, (regra) => {
      regra.walkDecls((declaracao) => {
        declaracoes.set(declaracao.prop, declaracao.value);
      });
    });
    expect(declaracoes.get("display")).toBe("grid");
    expect(declaracoes.get("grid-template-columns")).toMatch(
      /^repeat\(auto-fit,/,
    );
  });

  it("abre duas colunas internas sem duplicar o contêiner da casca", () => {
    const marcador = 'data-pedido-detalhe-grade=""';
    expect(fonte).toContain(marcador);
    const inicio = fonte.lastIndexOf("<div", fonte.indexOf(marcador));
    const classe = classeDepoisDoMarcador(
      fonte.slice(inicio, fonte.indexOf(marcador)),
    );
    for (const token of [
      "lg:grid",
      "lg:grid-cols-2",
      "lg:items-start",
      "lg:gap-6",
      "lg:space-y-0",
      "lg:max-w-none",
    ]) {
      expect(classe.split(" ")).toContain(token);
    }
    expect(fonte).not.toMatch(
      /(?:lg|xl|2xl):(?:sticky|fixed|order-|row-start-)/,
    );
  });

  it("mantém etapas, avisos e ações largos, com itens e resumo lado a lado", () => {
    for (const marcador of [
      'data-testid="aviso-retrato-do-convidado"',
      'role="status"\n            className="flex items-center justify-between gap-3',
      'data-testid="cartao-status"',
      'data-testid="cartao-avaliacao"',
      "transition={{ delay: 0.08 }}",
      "{/* Lista de ações */}",
      "{/* Cartão de informações: endereço e pagamento */}",
    ]) {
      expect(classeDepoisDoMarcador(marcador).split(" ")).toContain(
        "lg:col-span-2",
      );
    }
    for (const marcador of [
      '{/* Cartão "Itens do pedido" */}',
      '{/* Cartão "Resumo" */}',
    ]) {
      expect(classeDepoisDoMarcador(marcador)).not.toContain("lg:col-span-2");
    }
  });

  it("fecha as linhas de todos os filhos diretos, com ou sem blocos condicionais", () => {
    const arvore = ts.createSourceFile(
      "OrderDetailsView.tsx",
      fonte,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    let grade: ts.JsxElement | undefined;
    function localizar(no: ts.Node) {
      if (
        ts.isJsxElement(no) &&
        no.openingElement.attributes.properties.some(
          (atributo) =>
            ts.isJsxAttribute(atributo) &&
            atributo.name.getText(arvore) === "className" &&
            atributo.initializer &&
            ts.isStringLiteral(atributo.initializer) &&
            atributo.initializer.text.startsWith("mx-auto max-w-2xl "),
        )
      ) {
        grade = no;
      }
      ts.forEachChild(no, localizar);
    }
    localizar(arvore);
    expect(grade).toBeDefined();
    if (!grade) throw new Error("Grade do detalhe não encontrada");

    const filhos: { span: number; condicional: boolean }[] = [];
    function registrar(no: ts.Node, condicional: boolean) {
      if (ts.isJsxElement(no)) {
        const classe = no.openingElement.attributes.properties.find(
          (atributo) =>
            ts.isJsxAttribute(atributo) &&
            atributo.name.getText(arvore) === "className",
        );
        filhos.push({
          span: classe?.getText(arvore).includes("lg:col-span-2") ? 2 : 1,
          condicional,
        });
        return; // Não conta os descendentes de cada cartão como células.
      }
      ts.forEachChild(no, (filho) => registrar(filho, condicional));
    }
    for (const filho of grade.children) {
      if (ts.isJsxElement(filho)) registrar(filho, false);
      else if (ts.isJsxExpression(filho) && filho.expression) {
        registrar(filho.expression, true);
      }
    }

    // Retrato, erro, etapas, avaliação, devolução, itens, resumo, endereço, ações.
    expect(filhos.map(({ span }) => span)).toEqual([2, 2, 2, 2, 2, 1, 1, 2, 2]);
    expect(filhos.map(({ condicional }) => condicional)).toEqual([
      true,
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    const totalCondicionais = filhos.filter(
      (filho) => filho.condicional,
    ).length;
    for (let mascara = 0; mascara < 2 ** totalCondicionais; mascara++) {
      let condicional = 0;
      let coluna = 0;
      for (const filho of filhos) {
        if (filho.condicional && !(mascara & (1 << condicional++))) continue;
        // Um bloco largo com meia linha ocupada deixaria um buraco à direita.
        if (filho.span === 2) expect(coluna).toBe(0);
        coluna = (coluna + filho.span) % 2;
      }
      expect(coluna).toBe(0);
    }
  });

  it("preserva a assinatura das 165 classes de celular, incluindo classes condicionais", () => {
    const arvore = ts.createSourceFile(
      "OrderDetailsView.tsx",
      fonte,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const classes: string[][] = [];
    function visitar(no: ts.Node) {
      if (ts.isJsxAttribute(no) && no.name.getText(arvore) === "className") {
        const literais: string[] = [];
        function coletar(filho: ts.Node) {
          if (ts.isStringLiteral(filho)) {
            const celular = classesDoCelular(filho.text);
            if (celular) literais.push(celular);
          }
          ts.forEachChild(filho, coletar);
        }
        if (no.initializer) coletar(no.initializer);
        if (literais.length) classes.push(literais);
      }
      ts.forEachChild(no, visitar);
    }
    visitar(arvore);
    expect(classes).toHaveLength(165);
    // + 1.5.218 (19/11/2026): saem 2 `line-clamp-2` (código livre e nome do item: texto
    // longo fica completo) e entra 1 parágrafo novo (orientação de devolução ou troca
    // para quem não entrou na conta). Total 162 -> 163; nenhuma outra classe antiga mudou.
    // Base f04669a6a + parágrafo do horário de retirada (17/11/2026).
    // Única adição conferida: "text-xs text-zinc-500"; demais classes intactas.
    // + linha "Recebe: X" do cartão de endereço (18/11/2026): a única classe nova
    // é "mt-0.5 break-words text-sm font-medium text-zinc-700"; o resto segue igual.
    // + nome do comprador com `break-words` (18/11/2026): só essa classe entra no literal existente.
    // + linha do item em 320 px (27/11/2026): "group flex items-center gap-3.5" vira
    // "group flex flex-wrap items-center gap-x-3.5 gap-y-1"; na coluna `min-w-0` vira
    // `min-w-24`; o total ganha `ml-auto`; entra 1 className novo, "whitespace-nowrap",
    // no preço unitário. Total 163 -> 164; nenhuma outra classe antiga mudou.
    // + linha do tempo do cartão de topo (02/12/2026): entra 1 className novo, "sr-only",
    // com o estado de cada etapa para leitor de tela. Total 164 -> 165; nenhuma outra mudou.
    // + letra grande (13/12/2026): rastreio e cabeçalho da avaliação passam a
    // quebrar linha (7 literais trocados, com tetos que a 100% dão o mesmo
    // tamanho). Total segue 165; nenhuma outra classe mudou.
    expect(
      createHash("sha256").update(JSON.stringify(classes)).digest("hex"),
    ).toBe("8c774014f7c40cf1e678072bb33c3fea4c7a0c0a6114164f02d567a469640f83");
  });
});
