import { existsSync, readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const caminho = "src/views/customer/carrinho-desktop.css";

describe("redesenho do carrinho no computador", () => {
  it("restringe o CSS ao carrinho e a seus diálogos a partir de 1024 px", () => {
    expect(existsSync(caminho)).toBe(true);
    const css = postcss.parse(readFileSync(caminho, "utf8"), { from: caminho });
    expect(css.nodes).toHaveLength(1);
    expect(css.first).toMatchObject({
      type: "atrule",
      name: "media",
      params: "(width >= 1024px)",
    });
    css.walkRules((regra) => {
      for (const seletor of regra.selectors) {
        expect(seletor).toMatch(
          /^\[data-carrinho-desktop(?:="(?:tela|dialogo)")?\]/,
        );
      }
    });
  });
});
