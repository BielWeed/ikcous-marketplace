// Safari/iOS só entende lookbehind (`(?<=` e `(?<!`) a partir da 16.4. Em
// iPhone antigo o build NÃO traduz isso: o literal vira `new RegExp(...)`, que
// LANÇA em execução — e se roda durante o desenho de uma tela, a tela cai no
// erro (foi assim que o Início do painel da lojista quebrou, PR #2351). Os
// testes rodam em Node, que entende lookbehind, e por isso nunca pegam.
//
// Este teste é a trava da CLASSE: nenhum arquivo de `src/` pode ter lookbehind.
// Use lookahead, ou uma alternância com callback no `replace`.
//
// A varredura usa import.meta.glob ?raw (sem API de Node), como os outros
// testes de varredura do projeto.
import { describe, expect, it } from "vitest";

const FONTES = import.meta.glob<string>("/src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Tira comentários de bloco e de linha (comentário pode CITAR lookbehind). */
function semComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, (bloco) => bloco.replace(/[^\n]/g, ""))
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, "$1");
}

/** Linhas (1-based) que têm lookbehind fora de comentário. */
function linhasComLookbehind(codigo: string): number[] {
  const achadas: number[] = [];
  semComentarios(codigo)
    .split("\n")
    .forEach((linha, i) => {
      if (/\(\?<[=!]/.test(linha)) achadas.push(i + 1);
    });
  return achadas;
}

describe("detector de lookbehind", () => {
  it("pega a linha velha do whatsapp-do-cliente", () => {
    const velha = 'x.replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")';
    expect(linhasComLookbehind(velha)).toEqual([1]);
  });

  it("pega lookbehind positivo e o escrito dentro de new RegExp", () => {
    expect(linhasComLookbehind("const a = /(?<=$)d+/;")).toEqual([1]);
    expect(linhasComLookbehind('new RegExp("(?<!a)b")')).toEqual([1]);
  });

  it("aponta a linha certa em arquivo de várias linhas", () => {
    expect(linhasComLookbehind("a\nb\nconst r = /(?<!x)y/;\n")).toEqual([3]);
  });

  it("ignora comentário que apenas cita lookbehind", () => {
    expect(linhasComLookbehind("// usa (?<!x) aqui\nconst a = 1;")).toEqual([]);
    expect(linhasComLookbehind("/* (?<=x)\n(?<!y) */\nconst a = 1;")).toEqual(
      [],
    );
    expect(linhasComLookbehind("const a = 1; // (?<=x)")).toEqual([]);
  });

  it("não confunde grupo nomeado nem lookahead", () => {
    expect(linhasComLookbehind("/(?<ano>[0-9]{4})(?=-)(?!x)/")).toEqual([]);
  });
});

describe("src/ sem lookbehind em regex", () => {
  it("a varredura enxerga os arquivos de src (não varre o vazio)", () => {
    expect(Object.keys(FONTES).length).toBeGreaterThan(100);
  });

  it("nenhum arquivo de src/ usa (?<= ou (?<! fora de comentário", () => {
    const achados = Object.entries(FONTES).flatMap(([arquivo, codigo]) =>
      linhasComLookbehind(codigo).map((linha) => `${arquivo}:${linha}`),
    );
    expect(
      achados,
      "lookbehind não existe no Safari/iOS < 16.4 e LANÇA em execução; use lookahead ou alternância com callback",
    ).toEqual([]);
  });
});
