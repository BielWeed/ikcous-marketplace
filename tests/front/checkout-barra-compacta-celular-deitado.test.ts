// Celular deitado (740x360): topo 53px + caixa do total 180px + menu 65px
// deixavam ~62px de formulário. SÓ em tela baixa E deitada, abaixo do
// computador, a caixa fica compacta: Total e Finalizar na mesma linha;
// Subtotal/Entrega seguem no "ver mais", e os avisos que bloqueiam a compra
// continuam na caixa. Em pé e no computador nada muda.
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const DEITADO =
  "(width < 1024px) and (height <= 500px) and (orientation: landscape)";

const css = postcss.parse(readFileSync("src/index.css", "utf8"));
const checkout = readFileSync("src/views/customer/CheckoutView.tsx", "utf8");

/** Seletor -> declarações, só das regras dentro do bloco do celular deitado. */
function regrasDeitado() {
  const regras = new Map<string, Record<string, string>>();
  css.walkAtRules("media", (media) => {
    if (media.params !== DEITADO) return;
    media.walkRules((regra) => {
      const decls: Record<string, string> = {};
      regra.walkDecls((decl) => {
        decls[decl.prop] = decl.value;
      });
      regras.set(regra.selector, decls);
    });
  });
  return regras;
}

describe("CheckoutView — caixa do total compacta no celular deitado", () => {
  const barra = "[data-checkout-barra-inferior]";

  it("põe Total e Finalizar na mesma linha, quebrando se a letra for grande", () => {
    const regras = regrasDeitado();
    expect(regras.get(`${barra} .checkout-barra`)).toMatchObject({
      "flex-direction": "row",
      "flex-wrap": "wrap",
      "align-items": "center",
    });
    expect(regras.get(`${barra} .checkout-finalizar`)).toMatchObject({
      flex: "1 1 12rem",
    });
  });

  it("tira Subtotal/Entrega da vista sem tirá-los do leitor de tela", () => {
    const regra = regrasDeitado().get(
      `${barra} .checkout-values > div:first-child`,
    );
    expect(regra).toMatchObject({
      position: "absolute",
      "clip-path": "inset(50%)",
    });
    expect(regra?.display).toBeUndefined();
  });

  it("não esconde o Total, o botão nem aviso nenhum", () => {
    const regras = regrasDeitado();
    expect(regras.size).toBeGreaterThan(0);
    for (const [seletor, decls] of regras) {
      expect(decls.display, seletor).not.toBe("none");
      expect(decls.visibility, seletor).not.toBe("hidden");
    }
  });

  it('abre o "ver mais" por cima da caixa, para Subtotal e Entrega aparecerem', () => {
    expect(checkout).toContain('data-checkout-resumo=""');
    expect(
      Number(regrasDeitado().get("[data-checkout-resumo]")?.["z-index"]),
      // A caixa do total é z-[110]; o resumo (z-[106]) ficava atrás dela.
    ).toBeGreaterThan(110);
  });
});
