import { readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const css = postcss.parse(
  readFileSync("src/views/admin/banners-desktop.css", "utf8"),
);

describe("banners no desktop do painel", () => {
  it("preserva o celular e os ajustes das outras telas", () => {
    css.walkRules((regra) => {
      expect(regra.parent).toMatchObject({
        type: "atrule",
        name: "media",
        params: "(width >= 1280px)",
      });
      for (const seletor of regra.selectors) {
        expect(seletor).toMatch(
          /^(\[data-porta-ajustes="banners"\]|\[data-ajuste-banner-dialogo|\[data-editor-foto="banner"\]|\[role="dialog"\]:has\(\[data-ajuste-banner-ajuda\]\))/,
        );
      }
    });
  });

  it("coloca a prévia e os campos do editor em uma grade própria", () => {
    const layouts: string[] = [];
    css.walkRules(
      '[data-porta-ajustes="banners"] [data-ajuste-banner-estudio]',
      (regra) => {
        regra.walkDecls("display", ({ value }) => {
          layouts.push(value);
        });
      },
    );
    expect(layouts).toContain("grid");
  });
});
