import { existsSync, readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const folha = "src/views/customer/perfil-desktop.css";

describe("redesenho de perfil no computador", () => {
  it("não alcança o celular, o tablet ou elementos de outras áreas", () => {
    expect(existsSync(folha)).toBe(true);
    const css = postcss.parse(readFileSync(folha, "utf8"), { from: folha });
    expect(css.nodes).toHaveLength(1);
    const [media] = css.nodes;
    expect(media).toMatchObject({
      type: "atrule",
      name: "media",
      params: "(width >= 1024px)",
    });
    const destinos = new Set<string>();
    css.walkRules((regra) => {
      for (const seletor of regra.selectors) {
        const escopo = seletor.match(/^\[data-perfil-desktop="([a-z-]+)"\]/);
        expect(escopo, seletor).not.toBeNull();
        if (escopo) destinos.add(escopo[1]);
      }
    });
    expect(destinos).toEqual(
      new Set(["perfil", "conta", "endereco", "publico", "dialogo"]),
    );
  });
});
