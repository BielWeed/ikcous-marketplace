// @vitest-environment jsdom
//
// P43 — alvo de toque pequeno no tablet (768 a 1023 px), medido em Chromium:
// Painel > Vitrines: o interruptor "Exibir na loja" tinha 44x26 px sem área
// extra; 1 px fora da borda vertical o toque caía no botão "Editar vitrine"
// (que fica atrás) e abria a edição em vez de ligar/desligar.
//
// (O X de "Limpar busca" também media 28x36 px no tablet, mas ampliá-lo na
// horizontal repete a regressão do laudo M1 de 07/09: o toque no fim do campo
// apagaria o texto. Fica como está de propósito.)
//
// 01/12/2026 (pedido do dono, print do celular): LIGADO, o interruptor ficava
// todo branco — trilho `bg-foreground` (branco no tema Escuro) e a bolinha
// branca do Switch base, 1,04:1 — e não dava para saber que estava ativo. Ele
// passou a usar a chave do painel inteiro (`chave-do-painel`, desenho aprovado
// em 29/11): trilho verde ligado, cinza desligado, bolinha branca com sombra,
// nos três temas. A área de toque dela é 44×44 (o trilho de 26 + 9 px em cima
// e embaixo), o que cobre o P43 sem a área invisível só de tablet de antes e
// sem alargar além dos 44 px do trilho.
//
// O jsdom não calcula CSS: a classe é provada no componente montado e as
// medidas/cores, lendo a folha da chave com postcss.
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// O Reorder do framer-motion precisa de um grupo e de ponteiro de verdade.
vi.mock("framer-motion", async (importOriginal) => {
  const real = await importOriginal<typeof import("framer-motion")>();
  return {
    ...real,
    Reorder: {
      Group: (props: { children: React.ReactNode }) =>
        createElement("div", null, props.children),
      Item: (props: { children: React.ReactNode }) =>
        createElement("div", null, props.children),
    },
  };
});

const { CartaoDaVitrine } = await import(
  "@/components/admin/vitrines/CartaoDaVitrine"
);

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

const fichas = (el: Element | null) =>
  (el?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

const SECAO = {
  id: "custom_1",
  title: "Kits de presente",
  active: true,
  maxItems: 6,
  productIds: [],
  isCustom: true,
};

async function interruptor(ativa: boolean) {
  await act(async () => {
    raiz.render(
      <CartaoDaVitrine
        secao={{ ...SECAO, active: ativa }}
        indice={1}
        total={3}
        produtosEmExibicao={[]}
        aoAbrir={() => {}}
        aoAlternarAtiva={() => {}}
        aoMover={() => {}}
        aoSoltar={() => {}}
        aoAlterarLayout={() => {}}
        travado={false}
      />,
    );
  });
  const el = document.querySelector<HTMLButtonElement>(
    'button[aria-label^="Exibir na loja:"]',
  );
  expect(el).toBeTruthy();
  return el as HTMLButtonElement;
}

/** Declarações de toda regra (fora de @media) com algum seletor que passa no filtro. */
function declaracoes(
  css: string,
  filtro: (seletor: string) => boolean,
): Record<string, string> {
  const achadas: Record<string, string> = {};
  postcss.parse(css).walkRules((regra) => {
    if (regra.parent?.type === "atrule") return;
    if (regra.selectors.some(filtro))
      regra.walkDecls((d) => {
        achadas[d.prop] = d.value;
      });
  });
  return achadas;
}

const CSS_DA_CHAVE = readFileSync(
  "src/components/admin/chave-do-painel.css",
  "utf8",
);
/** Seletor da regra base (sem tema) que contém todos os trechos e nenhum dos proibidos. */
const seletor =
  (contem: string[], semTrechos: RegExp = /$^/) =>
  (s: string) =>
    !s.includes("data-admin-tema") &&
    contem.every((t) => s.includes(t)) &&
    !semTrechos.test(s);

describe("Vitrines — o interruptor ligado mostra que está ativo", () => {
  it("usa a chave do painel e continua clicável por cima do cartão", async () => {
    const el = await interruptor(true);
    expect(fichas(el)).toContain("chave-do-painel");
    expect(fichas(el)).toContain("pointer-events-auto");
    expect(el.getAttribute("data-state")).toBe("checked");
  });

  it("ligado NÃO pinta o trilho com a mesma cor da bolinha (o defeito do print)", async () => {
    const lista = fichas(await interruptor(true));
    // O trilho branco do Escuro (`bg-foreground`) com a bolinha branca do
    // Switch base: nenhuma cor de trilho nem de bolinha própria pode sobrar.
    // Só fica a do Switch base, que a chave zera (`background: transparent`
    // em html.admin-mode, especificidade maior) para pintar o ::before.
    expect(lista.filter((t) => /data-\[state=checked\]:bg-/.test(t))).toEqual([
      "data-[state=checked]:bg-primary",
    ]);
    expect(lista.some((t) => t.includes("bg-foreground"))).toBe(false);
    expect(lista.some((t) => t.startsWith("[&>span]"))).toBe(false);

    // Na folha da chave, ligada: trilho verde, bolinha branca — e no Claro o
    // verde vira o --admin-accent (nunca a cor da bolinha).
    const trilhoLigado = declaracoes(
      CSS_DA_CHAVE,
      seletor(['[data-slot="switch"][data-state="checked"]::before']),
    );
    const variaveis = declaracoes(
      CSS_DA_CHAVE,
      seletor([":is(.chave-do-painel"]),
    );
    const bolinha = declaracoes(
      CSS_DA_CHAVE,
      seletor(["switch-thumb"], /checked|disabled/),
    );
    expect(trilhoLigado.background).toBe("var(--chave-ligado)");
    expect(variaveis["--chave-ligado"]).toBe("#22a982");
    expect(bolinha.background).toBe("#fff");
    expect(variaveis["--chave-ligado"]).not.toBe(bolinha.background);
    const claro = declaracoes(CSS_DA_CHAVE, (s) =>
      s.includes('[data-admin-tema="claro"]'),
    );
    expect(claro["--chave-ligado"]).toBe("hsl(var(--admin-accent))");
  });

  it("desligado também usa a chave do painel (só o estado muda)", async () => {
    const el = await interruptor(false);
    expect(fichas(el)).toContain("chave-do-painel");
    expect(el.getAttribute("data-state")).toBe("unchecked");
  });
});

describe("P43 — a área de toque cobre a borda do trilho sem alargar", () => {
  it("o botão é 44×44 e o trilho visível 44×26, centrado (9 px em cima e embaixo)", () => {
    const area = declaracoes(CSS_DA_CHAVE, (s) =>
      s.endsWith('html.admin-mode .chave-do-painel[data-slot="switch"]'),
    );
    expect(area.width).toBe("44px");
    expect(area.height).toBe("44px");
    const trilho = declaracoes(
      CSS_DA_CHAVE,
      seletor(['[data-slot="switch"]::before'], /checked|disabled|focus/),
    );
    expect(trilho.width).toBe("44px");
    expect(trilho.height).toBe("26px");
    expect(trilho.top).toBe("9px");
  });

  it("nenhuma área extra além da chave: sem classes de tamanho, md: nem after: no interruptor", async () => {
    // Sobram só o h-[1.15rem]/w-8 do Switch base, que a folha da chave
    // (html.admin-mode, especificidade maior) substitui pelos 44×44.
    const lista = fichas(await interruptor(true));
    expect(
      lista.filter(
        (t) =>
          /^(?:md|lg|xl):|after:/.test(t) || /^(?:h|w|size|min-h)-/.test(t),
      ),
    ).toEqual(["h-[1.15rem]", "w-8"]);
  });
});
