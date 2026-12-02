import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  classesDoCelular,
  classesDoCelularSemGradeDeTablet,
} from "./classes-do-celular";

const arquivo = "src/views/customer/SearchView.tsx";

function lerFonte() {
  return ts.createSourceFile(
    arquivo,
    readFileSync("src/views/customer/SearchView.tsx", "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function literaisDeClasse(no: ts.Node, fonte: ts.SourceFile): string[] {
  const valores: string[] = [];
  function visitar(filho: ts.Node) {
    if (ts.isJsxAttribute(filho) && filho.name.getText(fonte) === "className") {
      function coletar(valor: ts.Node) {
        if (ts.isStringLiteral(valor)) valores.push(valor.text);
        else ts.forEachChild(valor, coletar);
      }
      if (filho.initializer) coletar(filho.initializer);
    } else ts.forEachChild(filho, visitar);
  }
  visitar(no);
  return valores;
}

describe("P20 — busca sem controles duplicados no computador", () => {
  it("esconde apenas em lg a linha própria de campo e Voltar, preservando os filtros", () => {
    const fonte = lerFonte();
    const linhas: ts.JsxElement[] = [];
    function visitar(no: ts.Node) {
      if (
        ts.isJsxElement(no) &&
        no.children.some(
          (filho) =>
            ts.isJsxSelfClosingElement(filho) &&
            filho.tagName.getText(fonte) === "SearchInput",
        )
      ) {
        linhas.push(no);
      }
      ts.forEachChild(no, visitar);
    }
    visitar(fonte);
    expect(linhas).toHaveLength(1);
    // Só a linha que reúne ambos os controles: os filtros são seus irmãos.
    const classes = literaisDeClasse(linhas[0].openingElement, fonte);
    expect(classes).toEqual(["flex items-center gap-3 lg:hidden"]);
    expect(classesDoCelular(classes[0])).toBe("flex items-center gap-3");
  });

  it("mantém todos os literais de classe abaixo de lg iguais à base integrada", () => {
    const fonte = lerFonte();
    const celular = literaisDeClasse(fonte, fonte)
      .map(classesDoCelularSemGradeDeTablet)
      .filter(Boolean);
    // Mesma assinatura da base P13/P8: só literais de className, em ordem de DOM.
    // 02/12/2026 (#2413, contraste AA): "Limpar Tudo" trocou `text-red-500` por
    // `text-red-700 dark:text-red-400`; nenhuma outra classe mudou (a mesma
    // regra aplicada ao arquivo com a troca desfeita devolve 01e1f5d4…).
    // 02/12/2026 (#2398): entraram só a faixa de lista incompleta ("mb-6") e a
    // linha da ordem por preço ("mb-4 text-xs text-zinc-500"); nenhuma classe
    // antiga mudou.
    // Com as duas mudancas juntas (#2413 e #2398) a assinatura fica abaixo; sem as 2
    // classes do #2398 ela volta a ser a do #2413 (09f6df3b…).
    expect(
      createHash("sha256").update(JSON.stringify(celular)).digest("hex"),
    ).toBe("026909e91db7629b37877742d79d308b223cacf4b15873959d974ee919cbfc3f");
  });
});
