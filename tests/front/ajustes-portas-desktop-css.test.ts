import { readFileSync } from "node:fs";
import postcss from "postcss";
import { expect, it } from "vitest";

it("restringe o novo layout das portas de Ajustes ao desktop", () => {
  const caminho = "src/views/admin/portas-de-ajustes-desktop.css";
  const css = postcss.parse(readFileSync(caminho, "utf8"), { from: caminho });
  const seletoresDeDesktop: string[] = [];

  css.walkRules((regra) => {
    if (regra.parent?.type === "atrule" && regra.parent.name === "media") {
      expect(regra.parent.params).toBe("(width >= 1280px)");
      seletoresDeDesktop.push(regra.selector);
      return;
    }
    regra.walkDecls((declaracao) => {
      // Fora do desktop, só some a marcação complementar que não existia.
      expect(declaracao.prop).toBe("display");
      expect(declaracao.value).toBe("none");
    });
  });

  // Banners têm folha própria e cobertura em admin-banners-jornada-desktop.
  for (const porta of ["vitrines", "cor", "frete-gratis"]) {
    expect(seletoresDeDesktop.some((s) => s.includes(`="${porta}"`))).toBe(
      true,
    );
  }
});

it("não aplica as novas grades ou barras de Minha loja no celular", () => {
  const caminho = "src/views/admin/minha-loja-desktop.css";
  const css = postcss.parse(readFileSync(caminho, "utf8"), { from: caminho });
  const regrasGlobais: string[] = [];
  css.walkRules((regra) => {
    if (regra.parent?.type === "atrule") {
      expect(regra.parent.name).toBe("media");
      expect(regra.parent.params).toMatch(/^\(width >= (1024|1280|1536)px\)$/);
    } else {
      regrasGlobais.push(...regra.selectors);
      regra.walkDecls((decl) => {
        expect([decl.prop, decl.value]).toEqual(["display", "none"]);
      });
    }
  });
  expect(regrasGlobais).toEqual([
    "[data-minha-loja-indice]",
    "[data-minha-loja-sobretitulo]",
    "[data-minha-loja-subtitulo]",
  ]);
});
