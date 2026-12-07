import { existsSync, readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const folha = "src/views/shared/acesso-desktop.css";

describe("layout de acesso no computador", () => {
  it("mantém os estilos de acesso fora do celular, do tablet e de outras telas", () => {
    expect(existsSync(folha), "folha exclusiva do acesso desktop").toBe(true);
    const css = postcss.parse(readFileSync(folha, "utf8"), { from: folha });
    const regras = css.nodes.filter((no) => no.type !== "comment");
    expect(regras).toHaveLength(1);
    expect(regras[0]).toMatchObject({
      type: "atrule",
      name: "media",
      params: "(width >= 1024px)",
    });
    css.walkRules((regra) => {
      for (const seletor of regra.selectors) {
        expect(seletor).toMatch(/^\[data-acesso-desktop(?:=|\])/);
      }
    });
  });
});
