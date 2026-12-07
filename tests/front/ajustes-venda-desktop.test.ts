import { readFileSync } from "node:fs";
import postcss from "postcss";
import { expect, it } from "vitest";

it("mantém a nova apresentação acima de 1280 px, sem vazar para celular e tablet", () => {
  const caminho = "src/views/admin/ajustes-venda-desktop.css";
  const css = postcss.parse(readFileSync(caminho, "utf8"), { from: caminho });

  const regrasMoveis: string[] = [];
  css.walkRules((regra) => {
    if (regra.parent?.type === "atrule") {
      expect(regra.parent.name).toBe("media");
      expect(regra.parent.params).toBe("(width >= 1280px)");
    } else {
      regrasMoveis.push(regra.selector);
      regra.walkDecls((declaracao) => {
        expect([declaracao.prop, declaracao.value]).toEqual([
          "display",
          "none",
        ]);
      });
    }
  });
  expect(regrasMoveis).toEqual(["[data-quatro-so-desktop]"]);
});
