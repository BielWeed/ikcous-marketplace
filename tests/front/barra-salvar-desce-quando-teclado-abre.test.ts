/* eslint-disable security/detect-non-literal-fs-filename -- Lê somente fontes locais fixas do repositório. */
// Teclado aberto em "Segurança e conta" e no formulário de endereço:
// o App desmonta <BottomNav> (nav[aria-label="Navegação principal"]) quando o
// teclado abre, mas `.bottom-docked-navigation` continuava somando `--nav-height`
// (64px) e `md:bottom-[104px]`, deixando a barra fixa de salvar flutuando por
// cima do campo digitado. Sem o <nav> no DOM (abaixo de 1024px), a barra desce
// para `safe-area-bottom + visual-bottom-offset`, sem alterar o computador nem
// o estado com teclado fechado.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const ler = (caminho: string) =>
  readFileSync(resolve(process.cwd(), caminho), "utf8");

describe("barra fixa de salvar desce quando o teclado abre (sem BottomNav no DOM)", () => {
  it("abaixo de 1024px, sem nav principal, .bottom-docked-navigation remove --nav-height e --customer-nav-offset", () => {
    const arvore = postcss.parse(ler("src/index.css"));
    const regrasSemNav: { media: string | null; bottom: string }[] = [];

    arvore.walkRules((regra) => {
      if (
        !regra.selector.includes(
          ':not(:has(nav[aria-label="Navegação principal"]))',
        ) ||
        !regra.selector.includes(".bottom-docked-navigation")
      ) {
        return;
      }
      const pai = regra.parent;
      const media =
        pai?.type === "atrule" && pai.name === "media" ? pai.params : null;
      regra.walkDecls("bottom", (decl) => {
        regrasSemNav.push({ media, bottom: decl.value });
      });
    });

    expect(regrasSemNav).toHaveLength(1);
    expect(regrasSemNav[0].media).toBe("(max-width: 1023.98px)");
    expect(regrasSemNav[0].bottom).toContain("var(--safe-area-bottom, 0px)");
    expect(regrasSemNav[0].bottom).toContain(
      "var(--visual-bottom-offset, 0px)",
    );
    expect(regrasSemNav[0].bottom).not.toContain("--nav-height");
    expect(regrasSemNav[0].bottom).not.toContain("--customer-nav-offset");
  });

  it("com teclado fechado (nav presente), a regra base .bottom-docked-navigation segue somando --nav-height", () => {
    const arvore = postcss.parse(ler("src/index.css"));
    let bottomBase = "";
    arvore.walkRules(".bottom-docked-navigation", (regra) => {
      regra.walkDecls("bottom", (decl) => {
        bottomBase = decl.value;
      });
    });

    expect(bottomBase).toContain("var(--nav-height)");
    expect(bottomBase).toContain("var(--customer-nav-offset)");
    expect(bottomBase).toContain("var(--safe-area-bottom, 0px)");
  });

  it("as telas de conta e endereço usam .bottom-docked-navigation e o App desmonta o BottomNav quando o teclado abre", () => {
    expect(ler("src/views/customer/AccountSettingsView.tsx")).toContain(
      "bottom-docked-navigation",
    );
    expect(ler("src/components/ui/custom/AddressForm.tsx")).toContain(
      "bottom-docked-navigation",
    );
    expect(ler("src/components/ui/custom/BottomNav.tsx")).toContain(
      'aria-label="Navegação principal"',
    );
    expect(ler("src/App.tsx")).toContain("!isKeyboardOpen");
  });
});
