// @vitest-environment jsdom
// Guardas de contraste WCAG 2.1 para os três temas do painel:
// - foco da barra de ações usa var(--lit-t-a5d7e9, #a5d7e9);
// - --admin-accent no Claro garante >= 4,5:1 sobre branco e vira o texto de
//   .bg-admin-accent.text-zinc-950 para #ffffff fora de [data-tema-fixo];
// - --admin-text-soft do Confortável (66%) e --admin-gold do Claro (26% / #855600);
// - estados de ação no painel (AlertasCancelados e AdminUserDetailView) usam -300.
import { readFileSync } from "node:fs";
import { parse } from "postcss";
import { describe, expect, it } from "vitest";

function hslParaRgb(canais: string): [number, number, number] {
  const [h, s, l] = canais
    .trim()
    .split(/\s+/)
    .map((n) => Number.parseFloat(n));
  const sf = s / 100;
  const lf = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sf * Math.min(lf, 1 - lf);
  const f = (n: number) =>
    lf - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((x) => Math.round(x * 255)) as [
    number,
    number,
    number,
  ];
}

function luminancia([r, g, b]: readonly number[]): number {
  const canal = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
}

function contraste(a: readonly number[], b: readonly number[]): number {
  const [claro, escuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (escuro + 0.05);
}

describe("contraste WCAG nos temas do painel — foco, accent e estados", () => {
  it("foco dos botões da barra de ações usa var(--lit-t-a5d7e9, #a5d7e9)", () => {
    const css = readFileSync("src/index.css", "utf8");
    const folha = parse(css);
    let outlineEncontrado: string | undefined;
    folha.walkRules(".admin-acoes-da-barra button:focus-visible", (regra) => {
      regra.walkDecls("outline", (d) => {
        outlineEncontrado = d.value;
      });
    });
    expect(outlineEncontrado).toBe("2px solid var(--lit-t-a5d7e9, #a5d7e9)");
  });

  it("Claro define --admin-accent: 161 94% 22% e vira .bg-admin-accent.text-zinc-950 para #ffffff", () => {
    const css = readFileSync(
      "src/components/layouts/temas-do-painel.css",
      "utf8",
    );
    const folha = parse(css);

    let accentClaro: string | undefined;
    let corBotaoClaro: string | undefined;
    let seletorBotaoClaro: string | undefined;

    folha.walkRules((regra) => {
      if (regra.selector === 'html.admin-mode[data-admin-tema="claro"]') {
        regra.walkDecls("--admin-accent", (d) => {
          accentClaro = d.value;
        });
      }
      if (
        regra.selector.includes('html.admin-mode[data-admin-tema="claro"]') &&
        regra.selector.includes(".bg-admin-accent.text-zinc-950")
      ) {
        seletorBotaoClaro = regra.selector;
        regra.walkDecls("color", (d) => {
          corBotaoClaro = d.value.toLowerCase();
        });
      }
    });

    expect(accentClaro).toBe("161 94% 22%");
    expect(seletorBotaoClaro).toContain(
      ":not([data-tema-fixo], [data-tema-fixo] *)",
    );
    expect(corBotaoClaro).toBe("#ffffff");

    const rgbAccent = hslParaRgb(accentClaro as string);
    expect(contraste(rgbAccent, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
  });

  it("Confortável usa --admin-text-soft: 38.3 19.1% 66% e Claro usa --admin-gold: 39.1 100% 26% (#855600)", () => {
    const css = readFileSync(
      "src/components/layouts/temas-do-painel.css",
      "utf8",
    );
    const folha = parse(css);

    let softConfortavel: string | undefined;
    let goldClaro: string | undefined;

    folha.walkRules((regra) => {
      if (regra.selector === 'html.admin-mode[data-admin-tema="confortavel"]') {
        regra.walkDecls("--admin-text-soft", (d) => {
          softConfortavel = d.value;
        });
      }
      if (regra.selector === 'html.admin-mode[data-admin-tema="claro"]') {
        regra.walkDecls("--admin-gold", (d) => {
          goldClaro = d.value;
        });
      }
    });

    expect(softConfortavel).toBe("38.3 19.1% 66%");
    expect(goldClaro).toBe("39.1 100% 26%");

    const cssAparencia = readFileSync(
      "src/components/admin/settings/aparencia-do-painel.css",
      "utf8",
    );
    expect(cssAparencia).toContain("#855600");
    expect(cssAparencia).not.toContain("#8a5a00");
  });

  it("AlertasCancelados e AdminUserDetailView usam tons -300 em vez de -500 nos textos de estado", () => {
    const alertas = readFileSync(
      "src/views/admin/AlertasCancelados.tsx",
      "utf8",
    );
    expect(alertas).not.toMatch(/(?:^|[\s"'])text-emerald-500(?:[\s"']|$)/);
    expect(alertas).toContain("text-emerald-300");

    const detalhe = readFileSync(
      "src/views/admin/AdminUserDetailView.tsx",
      "utf8",
    );
    expect(detalhe).not.toMatch(/(?:^|[\s"'])text-red-500(?:[\s"']|$)/);
    expect(detalhe).toContain("text-red-300");
  });
});
