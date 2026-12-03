import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classesDoCelular } from "./classes-do-celular";

const fonte = readFileSync("src/views/admin/AdminPushView.tsx", "utf8");
const layout = readFileSync("src/components/layouts/AdminLayout.tsx", "utf8");
const composicao =
  fonte.match(/className="([^"]*max-w-4xl space-y-5[^"]*)"/)?.[1] ?? "";
const grade =
  fonte.match(
    /<div className="([^"]+)">\s*<section[^>]+aria-label="Mensagem"/,
  )?.[1] ?? "";
const previa =
  fonte.match(/<div className="([^"]+)">\s*<PreviaNoCelular/)?.[1] ?? "";

describe("P12 — campanhas push no computador", () => {
  it("amplia a composição com respiro apenas a partir de lg", () => {
    expect(composicao.split(/\s+/)).toEqual(
      expect.arrayContaining(["lg:max-w-6xl", "lg:px-8", "lg:space-y-6"]),
    );
    expect(classesDoCelular(composicao)).toBe(
      "mx-auto w-full min-w-0 max-w-4xl space-y-5 px-5 pb-8 pt-4",
    );
  });

  it("preserva o celular, a árvore, os avisos e toda a lógica de envio da base", () => {
    // A fonte inteira é assinada após normalizar espaços e variantes de PC.
    // O hash inclui a validação do link de pedido e o filtro do histórico no
    // servidor. O aviso fixo de permissão negada acrescenta 4 className;
    // as classes que já existiam continuam idênticas às da base.
    // Nova mudança em texto, handler ou classe móvel continua reprovando.
    // Os avisos de push descrevem o aceite, não a chegada ao aparelho.
    // O botão e o anúncio da continuação flexionam no singular, sem mudar as classes.
    // 1.5.230: o resumo do envio separa recusa de aviso sem confirmação e mostra
    // a demora; só texto e lógica de resumo, as 208 classes ficam iguais.
    // O aviso do cupom citado reconhece o código com acento; só lógica, sem classe nova.
    // O aviso avulso no sino leva id do aparelho (queda não duplica); só lógica e texto.
    // Falha parcial do aviso da campanha diz para quantos ficou registrado; só lógica e texto.
    // LOTE-740, etapa 1: o nome completo do destinatário vem de profiles, não
    // de public_profiles. A lógica de envio e as classes continuam iguais.
    // LOTE-754: a chave liga/desliga vira a chave fina do painel (CHAVE_DO_PAINEL);
    // só a classe da chave muda, a lógica de envio continua igual.
    // Trem-256: hash recalculado sobre o arquivo juntado (#2279 + #2277); o mesmo
    // método reproduz 59f8c54b… (base com o #2279) e cda9ef59… (#2277 sozinho).
    // LOTE-778 (29/11/2026): `border-solid` no seletor do produto (o reset de
    // src/index.css apagava o contorno); só essa classe muda, continuam 208. O
    // mesmo método reproduz o hash anterior b27e9616… no arquivo da base.
    // LOTE-800 (01/12/2026): o total de "Todos os clientes" passa a vir de
    // get_segmented_push_count 'all' (a regra do envio); só lógica, continuam
    // 208. O mesmo método reproduz o hash anterior 3431a5d4… no arquivo da base.
    // LOTE-800 (revisão): o motivo do zero de "Todos" diz "nenhum aparelho de
    // cliente cadastrado ainda"; só texto, continuam 208. O mesmo método
    // reproduz o hash anterior bb1a1996… no arquivo da base.
    // PR #2397 (02/12/2026): a tela avisa quando a loja está pausada ou em manutenção
    // (useSituacaoDasVendas, só leitura, mais um <p> com ícone: +2 className, 208 -> 210).
    // Nenhum handler nem a lógica de envio mudou; o botão não é travado. O mesmo método
    // reproduz o hash anterior 71609273… no arquivo da base (parent do commit 53ee1ee7b).
    // PR #2445 / Trem 6 (02/12/2026): trava síncrona de clique duplo no envio da campanha
    // (useRef); só lógica de proteção contra duplo disparo, as 210 classes continuam iguais.
    // O mesmo método reproduz o hash anterior 6395a9c3… na base 586a21f10.
    // PR #2451 / Trem 8 (03/12/2026): guia de instalação no iOS fora do app
    // (PASSOS_PARA_INSTALAR_NO_IOS quando naoEstaLigado && Apple && !standalone, +4 className:
    // 210 -> 214). Nenhuma classe de computador, árvore ou lógica de envio mudou. O mesmo método
    // reproduz o hash anterior 4c647306… na base d04c1b3c8.
    // Territorio 7 / SPEC 2A (03/12/2026): protecoes contra corridas em fetchHistory,
    // fetchSegmentCounts e loadProducts (refs de rodada + AbortController com timeout de 20s e
    // descarte no unmount), throttle de 1500ms em remedirAoVoltar, e botao "Mudar para todos
    // os clientes" desabilitado durante loading; as 214 classes ficam iguais. O mesmo metodo
    // reproduz o hash anterior 5baf3c6a… na base 5b6a50786.
    // Trem 16 / T33-A (03/12/2026): fatiamento do envio de push em lotes seguros (<= 200 tokens
    // e <= 180 KB UTF-8) e validacao de UUID do destinatario; so logica de envio, as 214 classes
    // permanecem identicas. O mesmo metodo reproduz o hash anterior 683008ce… na base cc3adfd9c.
    const semComputador = fonte
      .replace(/\s+\b(?:lg|xl|2xl):[^\s"'\x60]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    expect(fonte.match(/\bclassName=/g)).toHaveLength(214);
    expect(createHash("sha256").update(semComputador).digest("hex")).toBe(
      "cd2e4081c69f7c7f898cfa5b1f84f41c0926fe21f04989ad4edbeb0e3f8c45e2",
    );
  });

  it("coloca a prévia ao lado dos três blocos só em xl, sem mudar o DOM", () => {
    expect(classesDoCelular(grade)).toBe("min-w-0 space-y-5");
    expect(grade.split(/\s+/)).toEqual(
      expect.arrayContaining([
        "xl:grid",
        "xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]",
        "xl:items-start",
        "xl:gap-6",
        "xl:space-y-0",
      ]),
    );
    expect(classesDoCelular(previa)).toBe("min-w-0");
    expect(previa.split(/\s+/)).toEqual(
      expect.arrayContaining(["xl:sticky", "xl:top-24", "xl:row-span-3"]),
    );
    expect(grade).not.toMatch(/(?:lg|md):grid/);
  });

  it.each([
    [1024, 1, 656, 0],
    [1280, 2, 536, 352],
    [1536, 2, 712, 352],
    [1920, 2, 712, 352],
  ])(
    "em %i px cabe o editor e a prévia sem apertar os campos",
    (janela, colunasEsperadas, editorEsperado, previaEsperada) => {
      expect(layout).toContain("hidden w-64 shrink-0");
      expect(layout).toContain("max-w-7xl");
      const limite = composicao.includes("lg:max-w-6xl") ? 1152 : 896;
      const padding = composicao.includes("lg:px-8") ? 64 : 40;
      // Margem externa conservadora de 48 px exigida pelo brief, além da
      // lateral (256 px) e do padding próprio da composição.
      const disponivel = Math.min(janela - 256, 1280) - 48;
      const util = Math.min(disponivel, limite) - padding;
      const breakpoint = grade.match(/(lg|xl|2xl):grid\b/)?.[1];
      const inicio = { lg: 1024, xl: 1280, "2xl": 1536 };
      const colunas =
        breakpoint && janela >= inicio[breakpoint as keyof typeof inicio]
          ? 2
          : 1;
      const larguraPrevia =
        colunas === 2 && grade.includes("minmax(0,22rem)") ? 352 : 0;
      const gap = colunas === 2 && grade.includes("xl:gap-6") ? 24 : 0;
      const editor = util - larguraPrevia - gap;
      expect(colunas).toBe(colunasEsperadas);
      expect(editor).toBe(editorEsperado);
      expect(larguraPrevia).toBe(previaEsperada);
      expect(editor).toBeGreaterThanOrEqual(420);
      if (colunas === 2) expect(larguraPrevia).toBeGreaterThanOrEqual(320);
    },
  );
});
