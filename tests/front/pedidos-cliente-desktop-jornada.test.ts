import { readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const css = postcss.parse(
  readFileSync("src/views/customer/pedidos-lista-desktop.css", "utf8"),
);

describe("jornada de pedidos do cliente no computador", () => {
  it("não alcança celular, carrinho, perfil ou painel da loja", () => {
    css.walkRules((regra) => {
      const media = regra.parent;
      expect(media).toMatchObject({
        type: "atrule",
        name: "media",
        params: expect.stringMatching(/^\(width >= (1024|1536)px\)$/),
      });
      for (const seletor of regra.selectors) {
        expect(seletor).toMatch(/^\[data-pedidos-sem-abas\]/);
      }
    });
  });

  it("dá uma grade própria à entrada, aos dados e à confirmação do código", () => {
    for (const etapa of ["entrar", "dados", "codigo"]) {
      const grades: string[] = [];
      css.walkRules(
        `[data-pedidos-sem-abas] [data-pedidos-consulta-${etapa}]`,
        (regra) => {
          regra.walkDecls("display", ({ value }) => {
            grades.push(value);
          });
        },
      );
      expect(grades, etapa).toContain("grid");
    }
  });
});
