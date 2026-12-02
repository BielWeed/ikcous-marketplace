// Pedido do dono ("controles do painel feios/gordos"), LOTE-755: caixas de
// marcar, botão de opção e áreas de toque no padrão que os Ajustes já usam.
// Só aparência: a caixa de marcar tem 20 px, cor de destaque igual à do texto
// do tema e a linha inteira (≥44 px) é clicável; todo alvo de toque das telas
// listadas mede pelo menos 44 px — pelo tamanho do botão ou, quando o desenho
// é um ícone pequeno que não pode engordar, por um pseudo-elemento invisível.
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

function ler(caminho: string) {
  // Caminhos vêm apenas das listas literais deste arquivo, nunca de entrada externa.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  return readFileSync(caminho, "utf8");
}

type Alvo = { linha: number; tag: string; classe: string; size?: string };

/** Todo <button>, <a> e <Button> do arquivo, com a classe literal e o `size`. */
function alvosDe(caminho: string): Alvo[] {
  const fonte = ts.createSourceFile(
    caminho,
    ler(caminho),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const alvos: Alvo[] = [];
  function texto(no: ts.JsxAttribute | undefined) {
    const valor = no?.initializer;
    if (!valor) return "";
    if (ts.isStringLiteral(valor)) return valor.text;
    return valor.getText(fonte);
  }
  function visitar(no: ts.Node) {
    if (ts.isJsxOpeningElement(no) || ts.isJsxSelfClosingElement(no)) {
      const tag = no.tagName.getText(fonte);
      if (tag === "button" || tag === "a" || tag === "Button") {
        const atributos = no.attributes.properties.filter(ts.isJsxAttribute);
        const porNome = (nome: string) =>
          atributos.find((a) => a.name.getText(fonte) === nome);
        alvos.push({
          linha: fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1,
          tag,
          classe: texto(porNome("className")),
          size: porNome("size") ? texto(porNome("size")) : undefined,
        });
      }
    }
    ts.forEachChild(no, visitar);
  }
  visitar(fonte);
  return alvos;
}

/**
 * Altura do alvo de toque em px, quando a classe a define (h-N, size-N,
 * min-h-N, ou o `size` do <Button>), somada à sobra de um pseudo-elemento
 * `after:-inset-N`/`after:-inset-y-N`. `null` = a classe não diz a altura.
 */
function alturaDoAlvo(alvo: Alvo): number | null {
  const fichas = alvo.classe
    .split(/\s+/)
    .filter((f) => !f.includes(":") || f.startsWith("after:"));
  let altura: number | null = null;
  for (const f of fichas) {
    const m = /^(?:min-h|h|size)-(\d+(?:\.5)?)$/.exec(f);
    if (m) altura = Math.max(altura ?? 0, Number(m[1]) * 4);
  }
  if (altura === null && alvo.tag === "Button") {
    altura = alvo.size === "sm" || alvo.size === "icon-sm" ? 32 : 36;
  }
  if (altura === null) return null;
  for (const f of fichas) {
    const m = /^after:-inset-(?:y-)?(\d+(?:\.5)?)$/.exec(f);
    if (m) altura += Number(m[1]) * 4 * 2;
  }
  return altura;
}

function pequenos(caminho: string) {
  return alvosDe(caminho)
    .map((a) => ({ ...a, altura: alturaDoAlvo(a) }))
    .filter((a) => a.altura !== null && a.altura < 44)
    .map((a) => `${a.linha} <${a.tag}> ${a.altura}px: ${a.classe}`);
}

describe("caixa de marcar e botão de opção no padrão dos Ajustes", () => {
  it("Financeiro: 'Escolher outra data' tem caixa de 20 px e linha clicável de 44 px", () => {
    const fonte = ler("src/components/admin/financeiro/FolhasDeLancamento.tsx");
    const bloco = fonte.slice(
      fonte.lastIndexOf(
        "<label",
        fonte.indexOf('htmlFor="fin-baixa-outra-data"'),
      ),
      fonte.indexOf("Escolher outra data"),
    );
    expect(bloco).toMatch(
      /<label\s+htmlFor="fin-baixa-outra-data"\s+className="[^"]*\bmin-h-11\b[^"]*\bcursor-pointer\b/,
    );
    expect(bloco).toMatch(
      /id="fin-baixa-outra-data"[\s\S]*className="size-5 accent-foreground"/,
    );
  });

  it("Frete grátis: o botão de opção usa a cor do texto do tema (some no Escuro com zinc-900)", () => {
    const fonte = ler("src/views/admin/AdminFreeShippingCardView.tsx");
    expect(fonte).not.toContain("accent-zinc-900");
    expect(fonte).toMatch(
      /type="radio"[\s\S]{0,200}className="size-5 accent-foreground"/,
    );
  });
});

describe("áreas de toque de pelo menos 44 px", () => {
  it.each([
    "src/components/admin/orders/OrderDetail.tsx",
    "src/components/admin/orders/EstornoCard.tsx",
    "src/views/admin/AlertasCancelados.tsx",
    "src/components/admin/primitivos/lista-de-escolha/CorpoDaLista.tsx",
  ])("%s não tem alvo menor que 44 px", (caminho) => {
    expect(pequenos(caminho)).toEqual([]);
  });

  it("ficha do pedido: o 'X' de cancelar a edição também tem 44 px de largura", () => {
    // Medido no navegador: só o ícone + px-2.5 do `size="sm"` dava 36 px.
    const xis = alvosDe("src/components/admin/orders/OrderDetail.tsx").filter(
      (a) => a.classe.includes("text-zinc-300 hover:text-white"),
    );
    expect(xis).toHaveLength(2);
    for (const a of xis) expect(a.classe.split(/\s+/)).toContain("min-w-11");
  });

  it("ícone pequeno cresce só na área tocável: o desenho continua do mesmo tamanho", () => {
    const alavanca = alvosDe("src/views/admin/AlertasCancelados.tsx").find(
      (a) =>
        a.classe.includes("border-amber-500/30 bg-amber-500/10 text-amber-500"),
    );
    expect(alavanca?.classe).toMatch(/\brelative\b.*\bsize-9\b/);
    expect(alavanca?.classe).toContain("after:-inset-1");

    const limpar = alvosDe(
      "src/components/admin/primitivos/lista-de-escolha/CorpoDaLista.tsx",
    ).find((a) => a.classe.includes("right-1.5"));
    expect(limpar?.classe).toContain("size-9");
    expect(limpar?.classe).toContain("after:-inset-1");
  });
});

describe("Balcão: campo de quantidade", () => {
  it("o '−' e o '+' têm o mesmo tamanho de ícone", () => {
    const fonte = ler("src/components/admin/pdv/CupomDaVenda.tsx");
    const menos = /<Minus aria-hidden="true" className="(size-\d+)" \/>/.exec(
      fonte,
    );
    const lixo = /<Trash2 aria-hidden="true" className="(size-\d+)" \/>/.exec(
      fonte,
    );
    const mais =
      /aria-label=\{`Aumentar quantidade[\s\S]*?<Plus aria-hidden="true" className="(size-\d+)" \/>/.exec(
        fonte,
      );
    expect(menos?.[1]).toBeTruthy();
    expect(mais?.[1]).toBe(menos?.[1]);
    expect(lixo?.[1]).toBe(menos?.[1]);
  });
});
