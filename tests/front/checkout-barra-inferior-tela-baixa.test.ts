// Barra fixa inferior do checkout: em celular deitado (altura <= 500px,
// abaixo de lg) não pode cobrir a tela inteira; ganha max-height e rolagem
// própria sem mexer no celular em pé (> 500px) nem no computador (>= 1024px)
// e sem alterar nenhum literal de className congelado pelo P32.
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

describe("CheckoutView — barra fixa inferior em tela baixa", () => {
  it("marca a barra fixa inferior e aplica max-height + overflow-y-auto só em < 1024px e altura <= 500px", () => {
    const checkout = readFileSync(
      "src/views/customer/CheckoutView.tsx",
      "utf8",
    );
    expect(checkout).toContain('data-checkout-barra-inferior=""');

    const css = postcss.parse(readFileSync("src/index.css", "utf8"));
    const regrasEncontradas: Array<{
      media: string | null;
      decls: Record<string, string>;
    }> = [];

    css.walkRules("[data-checkout-barra-inferior]", (regra) => {
      const pai = regra.parent;
      const media =
        pai?.type === "atrule" && pai.name === "media" ? pai.params : null;
      const decls: Record<string, string> = {};
      regra.walkDecls((decl) => {
        decls[decl.prop] = decl.value;
      });
      regrasEncontradas.push({ media, decls });
    });

    expect(regrasEncontradas).toHaveLength(1);
    expect(regrasEncontradas[0].media).toBe(
      "(width < 1024px) and (height <= 500px)",
    );
    expect(regrasEncontradas[0].decls["max-height"]).toBe("50dvh");
    expect(regrasEncontradas[0].decls["overflow-y"]).toBe("auto");
  });
});
