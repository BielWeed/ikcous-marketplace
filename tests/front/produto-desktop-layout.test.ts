import { existsSync, readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const caminho = "src/views/customer/produto-desktop.css";

describe("layout do detalhe do produto no computador", () => {
  it("restringe o redesenho ao produto a partir de 1024 px", () => {
    expect(existsSync(caminho)).toBe(true);
    const css = postcss.parse(readFileSync(caminho, "utf8"), { from: caminho });
    expect(css.nodes).toHaveLength(1);
    expect(css.first).toMatchObject({
      type: "atrule",
      name: "media",
      params: "(width >= 1024px)",
    });
    css.walkRules((regra) => {
      for (const seletor of regra.selectors)
        expect(seletor).toMatch(
          /^\[data-produto-desktop(?:="(?:tela|carregando|erro)")?\]/,
        );
    });
  });

  it("usa a mesma grade e o mesmo teto da foto no carregamento e no produto pronto", () => {
    const css = postcss.parse(readFileSync(caminho, "utf8"), { from: caminho });
    const regras = new Map<string, string>();
    css.walkRules((regra) => {
      regra.walkDecls((decl) => {
        for (const seletor of regra.selectors)
          regras.set(`${seletor}::${decl.prop}`, decl.value);
      });
    });
    for (const raiz of [
      '[data-produto-desktop="carregando"]',
      '[data-produto-desktop="tela"] [data-produto-peca="grade"]',
    ]) {
      expect(regras.get(`${raiz}::grid-template-columns`)).toBe(
        "var(--produto-colunas)",
      );
    }
    for (const peca of ["foto", "reserva-foto"]) {
      expect(
        regras.get(
          `[data-produto-desktop] [data-produto-peca="${peca}"]::max-block-size`,
        ),
      ).toBe("var(--produto-foto-max)");
    }
  });
});
