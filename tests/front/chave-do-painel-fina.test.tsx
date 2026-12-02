// @vitest-environment jsdom
//
// Chave de liga/desliga do painel mais fina (pedido do dono, 29/11/2026: as
// chaves estavam "muito gordas, feias, esquisitas"). Desenho aprovado em
// docs/mockups/chaves-liga-desliga-hoje-x-novo.png: trilho visível 44×26,
// bolinha branca de 20 com sombra leve (3 px da borda desligada, 21 ligada),
// área de toque 44×44 invisível. Antes havia CINCO cópias do desenho gordo
// (Ajustes, Cupons/Fornecedor, Financeiro, Banners e "Em promoção" no produto);
// agora é UMA classe, `chave-do-painel`, em src/components/admin/chave-do-painel.css.
//
// O jsdom não calcula CSS: as medidas são provadas LENDO a folha com postcss;
// quem usa a classe é provado montando o componente ou lendo a fonte.
/* eslint-disable security/detect-non-literal-fs-filename --
   lê arquivos-fonte de caminho fixo do repositório */
import { existsSync, readFileSync } from "node:fs";
import postcss from "postcss";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { INTERRUPTOR } from "@/components/admin/coupons/apresentacao";
import { ContaFolha } from "@/components/admin/financeiro/FolhasDeCadastro";
import { InterruptorDoProduto } from "@/components/admin/products/InterruptorDoProduto";
import { Chave } from "@/components/admin/shipping/primitivas-direcao-d";

const ARQUIVO_DA_CHAVE = "src/components/admin/chave-do-painel.css";
const fonte = (caminho: string) =>
  existsSync(caminho) ? readFileSync(caminho, "utf8") : "";

/** Declarações de toda regra cujo seletor CONTÉM o trecho (e, se dado, o tema). */
function declaracoes(
  css: string,
  trecho: string,
  filtro: (seletor: string) => boolean = () => true,
): Record<string, string> {
  const achadas: Record<string, string> = {};
  postcss.parse(css).walkRules((regra) => {
    if (regra.parent?.type === "atrule") return;
    if (regra.selectors.some((s) => s.includes(trecho) && filtro(s)))
      regra.walkDecls((d) => {
        achadas[d.prop] = d.value;
      });
  });
  return achadas;
}

const semTema = (s: string) => !s.includes("data-admin-tema");
const semEstado = (s: string) =>
  semTema(s) &&
  !/trilho|pino|switch-thumb|:is\(/.test(s) &&
  !/checked|disabled|focus/.test(s) &&
  !s.includes("::after") &&
  !s.includes("::before");

function luminancia(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe("chave do painel — o desenho novo mora numa classe só", () => {
  const css = fonte(ARQUIVO_DA_CHAVE);

  it("a área de toque é 44×44 e o trilho VISÍVEL é 44×26, todo redondo", () => {
    expect(css, `${ARQUIVO_DA_CHAVE} existe`).not.toBe("");
    const raiz = declaracoes(css, ".chave-do-painel", semEstado);
    expect(raiz.width).toBe("44px");
    expect(raiz.height).toBe("44px");
    expect(raiz["min-height"]).toBe("44px");
    expect(raiz.background).toBe("transparent");
    const trilho = declaracoes(
      css,
      ".chave-do-painel",
      (s) =>
        s.endsWith("::before") &&
        semTema(s) &&
        !/checked|disabled|focus/.test(s),
    );
    expect(trilho.width).toBe("44px");
    expect(trilho.height).toBe("26px");
    expect(trilho["border-radius"]).toBe("13px");
    // Centrado na área de 44: (44 − 26) / 2.
    expect(trilho.top).toBe("9px");
  });

  it("a bolinha é branca, 20 px, sombra leve, a 3 px desligada e 21 px ligada", () => {
    const pino = declaracoes(
      css,
      "switch-thumb",
      (s) => semTema(s) && !/checked|disabled/.test(s),
    );
    expect(pino.width).toBe("20px");
    expect(pino.height).toBe("20px");
    expect(pino.background).toBe("#fff");
    expect(pino["box-shadow"]).toBe("0 1px 2px rgba(0, 0, 0, 0.33)");
    expect(pino.transform).toBe("translateX(3px)");
    const ligado = declaracoes(
      css,
      "switch-thumb",
      (s) => semTema(s) && s.includes('[data-state="checked"]'),
    );
    expect(ligado.transform).toBe("translateX(21px)");
    // A caixa de marcar nativa ("Em promoção") desenha a bolinha no ::after.
    const pinoNativo = declaracoes(
      css,
      "input.chave-do-painel",
      (s) => s.endsWith("::after") && semTema(s) && !/checked|disabled/.test(s),
    );
    expect(pinoNativo.width).toBe("20px");
    expect(pinoNativo.transform).toBe("translateX(3px)");
    expect(
      declaracoes(css, "input.chave-do-painel:checked::after").transform,
    ).toBe("translateX(21px)");
  });

  it("cores do Escuro: ligado #22a982, desligado #4a4a56, desabilitado #2e2e36 com bolinha #6e6e7a", () => {
    const tokens = declaracoes(css, ":is(.chave-do-painel", semTema);
    expect(tokens["--chave-ligado"]).toBe("#22a982");
    expect(tokens["--chave-desligado"]).toBe("#4a4a56");
    expect(tokens["--chave-desabilitado"]).toBe("#2e2e36");
    expect(tokens["--chave-pino-desabilitado"]).toBe("#6e6e7a");
  });

  it("no tema Claro o desligado tem contraste >= 3:1 com o cartão e o fundo", () => {
    const base = declaracoes(css, ":is(.chave-do-painel", semTema);
    const claro = declaracoes(css, ":is(.chave-do-painel", (s) =>
      s.includes('[data-admin-tema="claro"]'),
    );
    const desligado = claro["--chave-desligado"] ?? base["--chave-desligado"];
    expect(desligado).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contraste(desligado, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contraste(desligado, "#f2f2f5")).toBeGreaterThanOrEqual(3);
  });

  it("o foco por teclado continua visível, desenhado em volta do trilho", () => {
    const anel = declaracoes(
      css,
      ".chave-do-painel",
      (s) => s.includes(":focus-visible") && s.endsWith("::before"),
    );
    expect(anel.outline).toMatch(/^2px solid /);
  });

  it("respeita quem pede menos movimento", () => {
    expect(css.includes("@media (prefers-reduced-motion: reduce)")).toBe(true);
  });
});

describe("chave do painel — as cinco chaves gordas usam a classe", () => {
  let raiz: Root;
  let alvo: HTMLDivElement;
  beforeEach(() => {
    alvo = document.createElement("div");
    document.body.appendChild(alvo);
    raiz = createRoot(alvo);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    alvo.remove();
  });

  it("Ajustes não guarda mais a chave gorda de 56×44 (só a caixa ✓ da política)", () => {
    const ajustes = fonte("src/components/admin/settings/ajustes.css");
    expect(/width:\s*56px/.test(ajustes)).toBe(false);
    expect(ajustes.includes("translateX(17px)")).toBe(false);
    // A caixa de marcar da política de devolução continua 44×44 com o ✓.
    expect(ajustes.includes('[data-testid="politica-devolucao"]')).toBe(true);
    expect(ajustes.includes('content: "✓"')).toBe(true);
    for (const arquivo of [
      "src/components/admin/settings/FormasDePagamentoCard.tsx",
      "src/components/admin/settings/TransportadorasCard.tsx",
    ]) {
      const tsx = fonte(arquivo);
      expect(/h-11 w-14/.test(tsx), arquivo).toBe(false);
      expect(tsx.includes("className={CHAVE_DO_PAINEL}"), arquivo).toBe(true);
    }
  });

  it("Cupons e Fornecedor: o INTERRUPTOR é a classe compartilhada", () => {
    expect(INTERRUPTOR).toBe("chave-do-painel");
  });

  it("Financeiro: a chave da conta monta com a classe compartilhada", async () => {
    await act(async () =>
      raiz.render(
        <ContaFolha
          conta={null}
          hoje="2026-11-29"
          aoFechar={vi.fn()}
          aoSalvar={vi.fn()}
          aoMudarSujo={vi.fn()}
        />,
      ),
    );
    const chave = document.querySelector('[role="switch"]');
    expect(chave?.classList.contains("chave-do-painel")).toBe(true);
    expect(chave?.className).not.toContain("w-14");
  });

  it("Banners e 'Em promoção' do produto usam a classe compartilhada", () => {
    expect(
      fonte("src/views/admin/AdminBannersView.tsx").includes(
        "className={CHAVE_DO_PAINEL}",
      ),
    ).toBe(true);
    const produto = fonte("src/views/admin/AdminProductFormView.tsx");
    const promo = produto.slice(produto.indexOf('id="product-promo-active"'));
    expect(promo.slice(0, 1200).includes("className={CHAVE_DO_PAINEL}")).toBe(
      true,
    );
    // O desenho gordo da caixa nativa (52×44, bolinha 34) saiu do CSS do formulário.
    expect(
      fonte("src/components/admin/products/formulario-produto.css").includes(
        "#product-promo-active",
      ),
    ).toBe(false);
  });
});

describe("chave do painel — as chaves que são só desenho dentro de uma linha-botão", () => {
  const css = fonte(ARQUIVO_DA_CHAVE);
  let raiz: Root;
  let alvo: HTMLDivElement;
  beforeEach(() => {
    alvo = document.createElement("div");
    document.body.appendChild(alvo);
    raiz = createRoot(alvo);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    alvo.remove();
  });

  it("o trilho solto tem o mesmo 44×26 e a mesma bolinha a 3/21 px", () => {
    const trilho = declaracoes(
      css,
      ".chave-do-painel-trilho",
      (s) => semTema(s) && !/checked|disabled|pino/.test(s),
    );
    expect(trilho.width).toBe("44px");
    expect(trilho.height).toBe("26px");
    expect(trilho["border-radius"]).toBe("13px");
    const pino = declaracoes(
      css,
      ".chave-do-painel-pino",
      (s) => semTema(s) && !/checked|disabled/.test(s),
    );
    expect(pino.width).toBe("20px");
    expect(pino.transform).toBe("translateX(3px)");
    expect(
      declaracoes(
        css,
        ".chave-do-painel-pino",
        (s) => s.includes('[data-state="checked"]') && semTema(s),
      ).transform,
    ).toBe("translateX(21px)");
  });

  it("Produto (Aparece na loja/Destaque/Frete grátis): a linha leva o trilho do painel", () => {
    act(() =>
      raiz.render(
        <InterruptorDoProduto
          rotulo="Aparece na loja"
          descricao="d"
          ligado
          onAlternar={() => {}}
        />,
      ),
    );
    const botao = alvo.querySelector('[role="switch"]');
    expect(botao?.getAttribute("aria-checked")).toBe("true");
    const trilho = botao?.querySelector(".chave-do-painel-trilho");
    expect(trilho?.getAttribute("data-state")).toBe("checked");
    expect(trilho?.getAttribute("aria-hidden")).toBe("true");
    expect(botao?.querySelector(".produto-interruptor-trilho")).toBeNull();
  });

  it("Frete: a Chave (botão e exibição) leva o trilho do painel", () => {
    act(() =>
      raiz.render(
        <>
          <Chave ligada={false} rotulo="Correios" onToggle={() => {}} />
          <Chave ligada rotulo="Só exibe" />
        </>,
      ),
    );
    const trilhos = [...alvo.querySelectorAll(".chave-do-painel-trilho")];
    expect(trilhos.map((t) => t.getAttribute("data-state"))).toEqual([
      "unchecked",
      "checked",
    ]);
    expect(alvo.innerHTML.includes("w-[46px]")).toBe(false);
  });

  it("variação do produto, Notificações, Avaliações e Devoluções usam a chave do painel", () => {
    const produto = fonte("src/views/admin/AdminProductFormView.tsx");
    const variacao = produto.slice(produto.indexOf('id="variant-status"'));
    expect(
      variacao
        .slice(0, 2000)
        .includes("<TrilhoDaChave ligada={variantFormData.active} />"),
    ).toBe(true);
    for (const arquivo of [
      "src/views/admin/AdminPushView.tsx",
      "src/views/admin/AdminReviewsView.tsx",
      "src/components/admin/devolucoes/AcoesDaDevolucao.tsx",
    ])
      expect(
        fonte(arquivo).includes("className={CHAVE_DO_PAINEL}"),
        arquivo,
      ).toBe(true);
    // "Voltar ao estoque": o texto ao lado é o <label> da chave.
    const devolucao = fonte(
      "src/components/admin/devolucoes/AcoesDaDevolucao.tsx",
    );
    expect(
      devolucao.includes("htmlFor={`${idDoReestoque}-${item.id}`}") &&
        devolucao.includes("id={`${idDoReestoque}-${item.id}`}"),
    ).toBe(true);
    // A caixa de marcar do vínculo preso segue o padrão das caixas de Ajustes.
    expect(devolucao.includes("mt-0.5 size-5 shrink-0 accent-foreground")).toBe(
      true,
    );
  });
});
