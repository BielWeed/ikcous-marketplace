import { readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const pasta = "src/views/customer";
const caminho = `${pasta}/conta-desktop.css`;
const css = postcss.parse(readFileSync(caminho, "utf8"), { from: caminho });

describe("Conta no computador", () => {
  it("não altera os estilos do celular nem os do tablet abaixo de 1024 px", () => {
    expect(css.nodes.filter((no) => no.type !== "comment")).toHaveLength(1);
    css.walkRules((regra) => {
      expect(regra.parent?.type).toBe("atrule");
      if (regra.parent?.type !== "atrule") return;
      expect(regra.parent.name).toBe("media");
      expect(regra.parent.params).toBe("(width >= 1024px)");
    });
  });

  it("formata os documentos só no painel da página, não na folha compartilhada", () => {
    const pagina = readFileSync(`${pasta}/PoliticaDaLojaView.tsx`, "utf8");
    const conteudo = readFileSync(
      "src/components/politicas/ConteudoDaPolitica.tsx",
      "utf8",
    );
    expect(pagina).toMatch(
      /<article data-conta-documento[^>]*>\s*<ConteudoDaPolitica/,
    );
    expect(conteudo).not.toContain("data-conta-documento");
    css.walkRules((regra) => {
      for (const seletor of regra.selectors) {
        if (seletor.includes("[data-politica-versao]")) {
          expect(seletor).toContain("[data-conta-documento]");
        }
      }
    });
  });
});
