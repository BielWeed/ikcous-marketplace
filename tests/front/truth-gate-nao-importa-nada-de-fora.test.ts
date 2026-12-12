// Trava do defeito do lote 324: `src/utils/truth_gate.ts` importou
// `../lib/preco-de-vitrine` (sem extensão) e a ferramenta do dono
// `scripts/frota/carregar-catalogo.mjs`, que roda com `node` puro, passou a
// morrer com ERR_MODULE_NOT_FOUND -- o CI não via, porque o `test:unit` roda
// Deno com `--sloppy-imports` e o vitest resolve sem extensão.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CAMINHO = fileURLToPath(
  new URL("../../src/utils/truth_gate.ts", import.meta.url),
);

/** Tira comentários (o texto deles pode citar "@/" ou "../lib" à vontade). */
function semComentarios(texto: string): string {
  return texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Todo especificador de módulo que o código puxa: import/export from, import "x", import(), require(). */
function especificadores(codigo: string): string[] {
  const achados: string[] = [];
  const padroes = [
    /\b(?:import|export)\b[^;'"`]*?\bfrom\s*["'`]([^"'`]+)["'`]/g,
    /\bimport\s*["'`]([^"'`]+)["'`]/g,
    /\bimport\s*\(\s*["'`]([^"'`]+)["'`]/g,
    /\brequire\s*\(\s*["'`]([^"'`]+)["'`]/g,
  ];
  for (const padrao of padroes) {
    for (const m of codigo.matchAll(padrao)) achados.push(m[1]);
  }
  return achados;
}

describe("truth_gate.ts não importa nada de fora de si", () => {
  it("o detector enxerga os jeitos de importar (senão a trava é decorativa)", () => {
    const amostra = [
      'import { a } from "../lib/x";',
      'import b from "@/y";',
      'export { c } from "./z";',
      'import "./efeito";',
      'const d = await import("../w");',
      'const e = require("pkg");',
      'import {\n  f,\n  g,\n} from "../lib/multi";',
      '// import { h } from "../lib/comentado";',
    ].join("\n");
    expect(especificadores(semComentarios(amostra)).sort()).toEqual(
      [
        "../lib/multi",
        "../lib/x",
        "../w",
        "./efeito",
        "./z",
        "@/y",
        "pkg",
      ].sort(),
    );
  });

  it("não tem import/export-from/require/import() nenhum", () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho fixo do próprio repositório, montado de import.meta.url
    const fonte = readFileSync(CAMINHO, "utf8");
    const achados = especificadores(semComentarios(fonte));
    expect(
      achados,
      "src/utils/truth_gate.ts não pode importar NADA (nem de '../lib', nem de '@/'). " +
        "Ele é carregado por `node` puro em scripts/frota/carregar-catalogo.mjs (via " +
        "scripts/catalogo/listaDoCatalogo.ts), que NÃO resolve import sem extensão, e pelo Deno " +
        "em tests/truth_gate_test.ts, que NÃO resolve o alias '@/'. Importar de '../lib/preco-de-vitrine' " +
        "já derrubou a ferramenta do dono com ERR_MODULE_NOT_FOUND sem o CI perceber. " +
        "Precisa de uma conta de outro módulo? Copie as poucas linhas (e trave a paridade com um teste).",
    ).toEqual([]);
  });
});
