import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const fonte = readFileSync("src/views/admin/AdminReviewsView.tsx", "utf8");
const css = readFileSync("src/views/admin/clientes-desktop.css", "utf8");

describe("avaliações no painel", () => {
  it("mantém controles de busca, lista e ações na mesma árvore responsiva", () => {
    expect(fonte).toContain("clientes-atendimento-faixa");
    expect(fonte).toContain("data-avaliacoes-lista");
    expect(fonte).toContain("lg:flex-none");
    expect(fonte).toContain("lg:min-w-48");
    expect(css).toMatch(
      /\.clientes-atendimento-acoes button \{[^}]*white-space: normal;/,
    );
  });

  it("usa uma coluna na lista estreita e ocupa a linha toda quando sobra um cartão", () => {
    expect(css).toMatch(
      /\.clientes-perguntas-lista,\s*\.clientes-atendimento \[data-avaliacoes-lista\] \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);/,
    );
    const largo = css.split(
      "@container atendimento-clientes (width >= 54rem)",
    )[1];
    expect(largo).toMatch(
      /\.clientes-perguntas-lista,[\s\S]*?\[data-avaliacoes-lista="compacto"\] \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
    );
    expect(largo).toMatch(
      /li:last-child:nth-child\(odd\) \{\s*grid-column: 1 \/ -1;/,
    );
  });
});
