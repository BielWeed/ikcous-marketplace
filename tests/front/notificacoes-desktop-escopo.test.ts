import { existsSync, readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const folha = "src/views/customer/notificacoes-desktop.css";

describe("caixa de entrada da loja no computador", () => {
  it("não aplica o redesenho ao celular, tablet ou painel", () => {
    expect(existsSync(folha)).toBe(true);
    const css = postcss.parse(readFileSync(folha, "utf8"), { from: folha });
    expect(css.nodes).toHaveLength(1);
    expect(css.first).toMatchObject({
      type: "atrule",
      name: "media",
      params: "(width >= 1024px)",
    });
    css.walkRules((regra) => {
      for (const seletor of regra.selectors) {
        expect(seletor, regra.selector).toMatch(
          /^\[data-notificacoes-desktop\]/,
        );
      }
    });
  });
});
