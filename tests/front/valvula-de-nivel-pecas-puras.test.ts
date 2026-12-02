// LOTE Q, tarefa Q8a (02/12/2026) — as TRÊS PEÇAS PURAS da válvula de nível.
// Q8b (`valvula-de-nivel-no-fluxo.test.ts`) as LIGOU ao porteiro, desligadas
// por padrão; este arquivo continua provando só as peças, isoladas.
//
// O que a válvula será (Q8b): se o banco de uma loja está ATRÁS do nível que
// o código no ar exige (`nivel_do_banco()` < `nivel-exigido.json`), o porteiro
// responde 503 "em atualização" em vez de deixar o código novo falar com um
// banco velho. Duas regras mandam em tudo aqui:
//
//   1. DESLIGADA POR PADRÃO. Sem interruptor (ou com lixo nele) a válvula não
//      vale para loja nenhuma.
//   2. DÚVIDA = COMPORTAMENTO DE HOJE. Qualquer nível ilegível (null, texto,
//      NaN, negativo, BigInt, objeto, falha de leitura) NUNCA fecha a loja:
//      uma leitura estragada não pode derrubar uma loja que está saudável.
//
// ESTADO QUE ESTE ARQUIVO ASSUME (dito em voz alta):
//   - As 3 peças são puras e idempotentes: sem rede, sem env, sem relógio,
//     sem cache. Chamar duas vezes com a mesma entrada dá a mesma saída.
//   - O porteiro (`porteiro.ts`) as importa desde o Q8b, e o `middleware.ts`
//     as alcança só por ele. O bloco "ligada ao fluxo" abaixo INVERTEU o antigo
//     "NÃO está ligada" (que o Q8b devia remover) e PROVA isso.
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  decidirValvula,
  respostaEmAtualizacao,
  valvulaLigadaPara,
} from "../../src/hospedagem/valvula-de-nivel";

const REF = "abcdefghijklmnopqrst";
const OUTRO = "tsrqponmlkjihgfedcba";
const EXIGIDO = 20261693000000;

// ─── decidirValvula ─────────────────────────────────────────────────────────

describe("decidirValvula: só fecha com DOIS níveis legíveis e o banco ATRÁS", () => {
  const tabela: ReadonlyArray<readonly [string, unknown, unknown, boolean]> = [
    // O único caminho que fecha a loja.
    ["1 abaixo do exigido", EXIGIDO - 1, EXIGIDO, true],
    ["uma migration inteira atrás", 20261692000000, EXIGIDO, true],
    ["bem atrás (mês anterior)", 20261593000000, EXIGIDO, true],
    // Em dia: NUNCA fecha.
    ["IGUAL ao exigido (fronteira)", EXIGIDO, EXIGIDO, false],
    ["1 acima do exigido", EXIGIDO + 1, EXIGIDO, false],
    [
      "banco adiantado (migration nova ainda sem release)",
      20271231235959,
      EXIGIDO,
      false,
    ],
    // Nível do banco ilegível.
    ["banco null", null, EXIGIDO, false],
    ["banco undefined", undefined, EXIGIDO, false],
    ["banco NaN", Number.NaN, EXIGIDO, false],
    ["banco -Infinity", Number.NEGATIVE_INFINITY, EXIGIDO, false],
    ["banco +Infinity", Number.POSITIVE_INFINITY, EXIGIDO, false],
    ["banco negativo", -1, EXIGIDO, false],
    ["banco zero", 0, EXIGIDO, false],
    ["banco menos zero", -0, EXIGIDO, false],
    [
      "banco 1 (pequeno demais para ser versão de migration)",
      1,
      EXIGIDO,
      false,
    ],
    ["banco fracionário", EXIGIDO - 0.5, EXIGIDO, false],
    ["banco string numérica", String(EXIGIDO - 1), EXIGIDO, false],
    ["banco string vazia", "", EXIGIDO, false],
    ["banco texto", "abc", EXIGIDO, false],
    ["banco BigInt", BigInt(EXIGIDO - 1), EXIGIDO, false],
    ["banco objeto vazio", {}, EXIGIDO, false],
    ["banco Number embrulhado", new Number(EXIGIDO - 1), EXIGIDO, false],
    [
      "banco objeto com valueOf",
      { valueOf: () => EXIGIDO - 1 },
      EXIGIDO,
      false,
    ],
    ["banco array de um número", [EXIGIDO - 1], EXIGIDO, false],
    ["banco booleano", true, EXIGIDO, false],
    [
      "banco além de 2^53 (precisão perdida)",
      Number.MAX_SAFE_INTEGER + 2,
      EXIGIDO,
      false,
    ],
    // Nível exigido ilegível.
    ["exigido null", EXIGIDO - 1, null, false],
    ["exigido undefined", EXIGIDO - 1, undefined, false],
    ["exigido NaN", EXIGIDO - 1, Number.NaN, false],
    ["exigido +Infinity", EXIGIDO - 1, Number.POSITIVE_INFINITY, false],
    ["exigido zero", EXIGIDO - 1, 0, false],
    ["exigido negativo", EXIGIDO - 1, -5, false],
    ["exigido string numérica", EXIGIDO - 1, String(EXIGIDO), false],
    ["exigido BigInt", EXIGIDO - 1, BigInt(EXIGIDO), false],
    ["exigido objeto", EXIGIDO - 1, { nivel: EXIGIDO }, false],
    [
      "exigido 16 dígitos (fora do formato de migration)",
      EXIGIDO - 1,
      Number.MAX_SAFE_INTEGER,
      false,
    ],
    ["exigido minúsculo", 1, 2, false],
    // Os dois ilegíveis.
    ["os dois null", null, null, false],
    ["os dois NaN", Number.NaN, Number.NaN, false],
  ];

  it.each(tabela)("%s", (_nome, banco, exigido, esperado) => {
    const r = decidirValvula({ nivelDoBanco: banco, nivelExigido: exigido });
    expect(r.emAtualizacao).toBe(esperado);
    expect(typeof r.motivo).toBe("string");
    expect(r.motivo).not.toBe("");
  });

  // A janela de "nível legível" é de EXATAMENTE 14 dígitos (10^13 a 10^14 - 1).
  // Cada fronteira se prova dos DOIS lados e pelo motivo (o `emAtualizacao`
  // sozinho não vê um 15 dígitos no banco, que daria "em dia" em vez de "ilegível").
  // 13 dígitos hoje é ILEGÍVEL = a loja serve como hoje; este teste fixa isso.
  const JANELA: ReadonlyArray<
    readonly [string, unknown, unknown, boolean, string]
  > = [
    // Lado do banco (exigido legível).
    [
      "banco 13 dígitos (2026169800000)",
      2026169800000,
      EXIGIDO,
      false,
      "nivel-do-banco-ilegivel",
    ],
    [
      "banco 13 dígitos, o maior (9.999.999.999.999)",
      9_999_999_999_999,
      EXIGIDO,
      false,
      "nivel-do-banco-ilegivel",
    ],
    [
      "banco 14 dígitos, o menor (10^13) já é lido e está atrás",
      10_000_000_000_000,
      EXIGIDO,
      true,
      "banco-abaixo-do-exigido",
    ],
    [
      "banco 14 dígitos, o maior (10^14 - 1) é lido e está adiantado",
      99_999_999_999_999,
      EXIGIDO,
      false,
      "banco-em-dia",
    ],
    [
      "banco 15 dígitos, o menor (10^14) é ilegível",
      100_000_000_000_000,
      EXIGIDO,
      false,
      "nivel-do-banco-ilegivel",
    ],
    [
      "banco 15 dígitos (202616980000000)",
      202616980000000,
      EXIGIDO,
      false,
      "nivel-do-banco-ilegivel",
    ],
    // Lado do exigido (banco legível e atrás de qualquer exigido legível).
    [
      "exigido 13 dígitos (2026169800000)",
      EXIGIDO - 1,
      2026169800000,
      false,
      "nivel-exigido-ilegivel",
    ],
    [
      "exigido 14 dígitos, o menor (10^13) é lido e o banco está adiante",
      EXIGIDO - 1,
      10_000_000_000_000,
      false,
      "banco-em-dia",
    ],
    [
      "exigido 14 dígitos, o maior (10^14 - 1) é lido e o banco está atrás",
      EXIGIDO - 1,
      99_999_999_999_999,
      true,
      "banco-abaixo-do-exigido",
    ],
    [
      "exigido 15 dígitos, o menor (10^14) é ilegível",
      EXIGIDO - 1,
      100_000_000_000_000,
      false,
      "nivel-exigido-ilegivel",
    ],
    [
      "exigido 15 dígitos (202616930000000)",
      EXIGIDO - 1,
      202616930000000,
      false,
      "nivel-exigido-ilegivel",
    ],
  ];

  it.each(JANELA)(
    "janela de 14 dígitos: %s",
    (_nome, banco, exigido, emAtualizacao, motivo) => {
      expect(
        decidirValvula({ nivelDoBanco: banco, nivelExigido: exigido }),
      ).toEqual({ emAtualizacao, motivo });
    },
  );

  it("a tabela tem pelo menos 20 entradas hostis", () => {
    expect(tabela.length).toBeGreaterThanOrEqual(20);
  });

  it("o motivo diz POR QUE (diagnóstico), com valores fechados", () => {
    expect(
      decidirValvula({ nivelDoBanco: EXIGIDO - 1, nivelExigido: EXIGIDO }),
    ).toEqual({ emAtualizacao: true, motivo: "banco-abaixo-do-exigido" });
    expect(
      decidirValvula({ nivelDoBanco: EXIGIDO, nivelExigido: EXIGIDO }),
    ).toEqual({ emAtualizacao: false, motivo: "banco-em-dia" });
    expect(
      decidirValvula({ nivelDoBanco: null, nivelExigido: EXIGIDO }).motivo,
    ).toBe("nivel-do-banco-ilegivel");
    expect(
      decidirValvula({ nivelDoBanco: EXIGIDO, nivelExigido: "x" }).motivo,
    ).toBe("nivel-exigido-ilegivel");
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["texto", "20261693000000"],
    ["número", 1],
    ["array", []],
    ["objeto sem os campos", {}],
  ])(
    "a entrada inteira ilegível (%s) nunca fecha e nunca lança",
    (_n, entrada) => {
      expect(decidirValvula(entrada as never).emAtualizacao).toBe(false);
    },
  );

  it("é pura: a mesma entrada dá a mesma saída e a entrada não é alterada", () => {
    const entrada = { nivelDoBanco: EXIGIDO - 1, nivelExigido: EXIGIDO };
    const copia = { ...entrada };
    const a = decidirValvula(entrada);
    const b = decidirValvula(entrada);
    expect(a).toEqual(b);
    expect(entrada).toEqual(copia);
  });
});

// ─── valvulaLigadaPara ──────────────────────────────────────────────────────

describe("valvulaLigadaPara: interruptor DESLIGADO por padrão, lista de refs", () => {
  it.each([
    ["ausente (undefined)", undefined],
    ["null", null],
    ["vazio", ""],
    ["só espaços", "   "],
    ["só quebra de linha e tab", "\n\t "],
    ["só vírgulas", ",,,"],
    ["não é texto (número)", 1],
    ["não é texto (array com o ref)", [REF]],
    ["não é texto (objeto)", { [REF]: true }],
    ["não é texto (booleano)", true],
  ])("interruptor %s = desligada para todas", (_n, interruptor) => {
    expect(valvulaLigadaPara(REF, interruptor)).toBe(false);
    expect(valvulaLigadaPara(OUTRO, interruptor)).toBe(false);
  });

  it("o ref na lista liga SÓ para ele", () => {
    expect(valvulaLigadaPara(REF, REF)).toBe(true);
    expect(valvulaLigadaPara(OUTRO, REF)).toBe(false);
  });

  it("espaços ao redor e entre os refs não atrapalham", () => {
    expect(valvulaLigadaPara(REF, `  ${REF}  `)).toBe(true);
    expect(valvulaLigadaPara(REF, `${OUTRO}, ${REF}`)).toBe(true);
    expect(valvulaLigadaPara(REF, `${OUTRO} ,${REF} ,`)).toBe(true);
    expect(valvulaLigadaPara(REF, `${OUTRO}\n${REF}`)).toBe(true);
    expect(valvulaLigadaPara(OUTRO, `${OUTRO} ${REF}`)).toBe(true);
  });

  it("lixo na lista é ignorado, o ref válido entra", () => {
    expect(
      valvulaLigadaPara(REF, `lixo,<script>alert(1)</script>, ${REF} ,123,*`),
    ).toBe(true);
  });

  it("lixo SEM ref válido = desligada", () => {
    expect(valvulaLigadaPara(REF, "lixo,<script>,123,*")).toBe(false);
  });

  it("ref malformado na lista NÃO entra (19, 21, dígito, maiúscula, símbolo)", () => {
    const malformados = [
      REF.slice(1), // 19 letras
      `${REF}u`, // 21 letras
      `${REF.slice(0, 19)}1`, // dígito
      REF.toUpperCase(), // maiúsculas
      `${REF.slice(0, 19)}-`, // símbolo
      `${REF};${OUTRO}`, // ponto e vírgula não é separador
    ];
    for (const m of malformados) {
      expect(valvulaLigadaPara(REF, m)).toBe(false);
      // e o próprio malformado, mesmo igual ao que está na lista, não liga:
      expect(valvulaLigadaPara(m, m)).toBe(false);
    }
  });

  it("MAIÚSCULAS: nada é normalizado, nem a lista nem o ref consultado", () => {
    expect(valvulaLigadaPara(REF, REF.toUpperCase())).toBe(false);
    expect(valvulaLigadaPara(REF.toUpperCase(), REF)).toBe(false);
  });

  it("valores 'especiais' NÃO ligam para todas (isso é decisão do Q15, não daqui)", () => {
    for (const v of ["*", "todas", "all", "true", "1", "on", "sim"]) {
      expect(valvulaLigadaPara(REF, v)).toBe(false);
    }
  });

  it("ref consultado malformado ou não-texto = false, sem lançar", () => {
    for (const r of [undefined, null, "", "abc", `${REF}\n`, 1, {}, [REF]]) {
      expect(valvulaLigadaPara(r, REF)).toBe(false);
    }
  });

  it("é pura e idempotente", () => {
    expect(valvulaLigadaPara(REF, REF)).toBe(valvulaLigadaPara(REF, REF));
  });
});

// ─── respostaEmAtualizacao ──────────────────────────────────────────────────

describe("respostaEmAtualizacao: 503 curto, sem cache, sem HTML injetado", () => {
  it("status 503 e cabeçalhos EXATOS (nem a mais, nem a menos)", () => {
    const r = respostaEmAtualizacao();
    expect(r.status).toBe(503);
    expect(Object.fromEntries(r.headers.entries())).toEqual({
      "cache-control": "no-store",
      "content-type": "text/html; charset=utf-8",
      "retry-after": "30",
      "x-ikcous-porteiro": "em-atualizacao",
    });
  });

  it("os cabeçalhos valem igual com contato", () => {
    const r = respostaEmAtualizacao("11999998888");
    expect(r.status).toBe(503);
    expect(r.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("retry-after")).toBe("30");
  });

  it("a frase é a pedida, em português, e a página recarrega sozinha SEM script", async () => {
    const corpo = await respostaEmAtualizacao().text();
    expect(corpo).toContain("Loja em atualização, volta em instantes");
    expect(corpo).toContain('<html lang="pt-BR">');
    expect(corpo).toContain('http-equiv="refresh"');
    // CSP de produção: só 1 hash em script-src. Sem script, sem evento.
    expect(corpo).not.toMatch(/<script/i);
    expect(corpo).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["vazio", ""],
    ["espaços", "   "],
    ["texto sem número", "falar com a Maria"],
    ["número curto demais", "123"],
    ["número longo demais", "1234567890123456789"],
    ["não é texto", 5511999998888],
    ["objeto", { a: 1 }],
  ])(
    "sem contato utilizável (%s): texto, nenhum link para fora",
    async (_n, contato) => {
      const corpo = await respostaEmAtualizacao(contato as never).text();
      expect(corpo).toContain("Loja em atualização, volta em instantes");
      expect(corpo).not.toContain("wa.me");
      expect(corpo).not.toContain("https://");
    },
  );

  it("o corpo NUNCA é vazio, para qualquer entrada", async () => {
    for (const c of [
      undefined,
      null,
      "",
      "  ",
      "<>",
      '"',
      "x".repeat(10_000),
      "\u0000",
      {},
      [],
    ]) {
      const corpo = await respostaEmAtualizacao(c as never).text();
      expect(corpo.length).toBeGreaterThan(300);
      expect(corpo.startsWith("<!DOCTYPE html>")).toBe(true);
    }
  });

  it.each([
    ["celular com máscara", "(11) 99999-8888", "5511999998888"],
    ["celular só dígitos", "11999998888", "5511999998888"],
    ["fixo com DDD", "1133334444", "551133334444"],
    ["com +55", "+55 11 99999-8888", "5511999998888"],
    ["com 55 sem +", "5511999998888", "5511999998888"],
  ])(
    "contato válido (%s) vira link https://wa.me/<dígitos>",
    async (_n, contato, digitos) => {
      const corpo = await respostaEmAtualizacao(contato).text();
      expect(corpo).toContain(`href="https://wa.me/${digitos}"`);
      expect(corpo).toContain('rel="noopener noreferrer"');
    },
  );

  it("o contato aparece como texto ESCAPADO ao lado do link", async () => {
    const corpo = await respostaEmAtualizacao("(11) 99999-8888").text();
    expect(corpo).toContain("(11) 99999-8888");
  });

  it("contato malicioso (<script>) é ESCAPADO, nunca vira tag", async () => {
    const corpo = await respostaEmAtualizacao(
      "<script>alert(1)</script>",
    ).text();
    expect(corpo).not.toMatch(/<script/i);
    expect(corpo).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(corpo).not.toContain("wa.me");
  });

  it("contato com aspas não escapa do atributo nem abre atributo novo", async () => {
    const corpo = await respostaEmAtualizacao(
      '11999998888" onmouseover="alert(1)',
    ).text();
    // O texto "onmouseover=" fica como TEXTO (escapado); o que não pode é
    // existir dentro de uma tag (`<...>`), isto é, virar atributo.
    expect(corpo).not.toMatch(/<[^>]*\sonmouseover\s*=/i);
    expect(corpo).toContain("&quot;");
    expect(corpo).not.toContain("wa.me");
  });

  it("contato com tag de imagem e apóstrofo é escapado", async () => {
    const corpo = await respostaEmAtualizacao(
      `'"><img src=x onerror=alert(1)>`,
    ).text();
    expect(corpo).not.toMatch(/<img/i);
    expect(corpo).toContain("&lt;img");
    expect(corpo).toContain("&#39;");
  });

  it("dígitos misturados com lixo NÃO viram um número 'montado' (link errado é pior que nenhum)", async () => {
    const corpo = await respostaEmAtualizacao(
      "<script>alert(1)</script>5511999998888",
    ).text();
    expect(corpo).not.toContain("wa.me");
    expect(corpo).not.toMatch(/<script/i);
  });

  it("dígitos que só fecham a conta com a ajuda do lixo também NÃO viram link", async () => {
    // Sem a lista permitida de caracteres, tirar o lixo deixaria 11 dígitos
    // (11999998888) e o link sairia certo-por-acaso com tag no meio.
    const corpo = await respostaEmAtualizacao("11<b>9</b>99998888").text();
    expect(corpo).not.toContain("wa.me");
    expect(corpo).not.toMatch(/<b>/i);
  });

  it("estrangeiro (12 ou 13 dígitos que NÃO começam com 55) aparece como texto, SEM link de WhatsApp", async () => {
    // Sem o `startsWith("55")`, +44... (12 dígitos) viraria wa.me/442079460958:
    // link para o país errado é pior que nenhum.
    for (const contato of [
      "+44 20 7946 0958", // 12 dígitos
      "+1 (415) 555-0132 99", // 13 dígitos
      "441234567890",
    ]) {
      const corpo = await respostaEmAtualizacao(contato).text();
      expect(corpo, contato).not.toContain("<a href");
      expect(corpo, contato).not.toContain("wa.me");
      expect(corpo, contato).toContain("Fale com a loja:");
    }
    // O texto do contato continua aparecendo, escapado e sem link.
    expect(await respostaEmAtualizacao("+44 20 7946 0958").text()).toContain(
      "Fale com a loja: +44 20 7946 0958",
    );
  });

  it("o contato é cortado em EXATAMENTE 40 caracteres (nem 39, nem 41)", async () => {
    const corpo = await respostaEmAtualizacao("a".repeat(41)).text();
    expect(corpo).toContain(`Fale com a loja: ${"a".repeat(40)}</small>`);
    expect(corpo).not.toContain("a".repeat(41));
    // E o que cabe em 40 passa inteiro.
    const justo = await respostaEmAtualizacao("a".repeat(40)).text();
    expect(justo).toContain(`Fale com a loja: ${"a".repeat(40)}</small>`);
  });

  it('o botão "Tentar de novo" recarrega a MESMA página (href vazio, nunca "#") e a página se recarrega a cada 30 s', async () => {
    for (const contato of [undefined, "(11) 99999-8888"]) {
      const corpo = await respostaEmAtualizacao(contato).text();
      expect(corpo).toContain('<a class="botao" href="">Tentar de novo</a>');
      expect(corpo).not.toContain('href="#"');
      expect(corpo).toContain('<meta http-equiv="refresh" content="30">');
    }
  });

  it("contato enorme é cortado (a página não incha)", async () => {
    const corpo = await respostaEmAtualizacao("a".repeat(50_000)).text();
    expect(corpo.length).toBeLessThan(5_000);
  });

  it("é pura: duas chamadas iguais dão corpo e cabeçalhos iguais", async () => {
    const a = respostaEmAtualizacao("11999998888");
    const b = respostaEmAtualizacao("11999998888");
    expect(await a.text()).toBe(await b.text());
    expect(Object.fromEntries(a.headers)).toEqual(
      Object.fromEntries(b.headers),
    );
  });
});

// ─── A válvula ESTÁ ligada ao fluxo (Q8b), e nasce DESLIGADA ────────────────
//
// Era o bloco "NÃO está ligada" do Q8a (falhava de propósito ao ligar). Q8b o
// INVERTEU: agora prova que o porteiro importa as peças e lê o interruptor.
// Que a loja fora da lista é byte a byte a de antes é do
// `valvula-de-nivel-no-fluxo.test.ts`.

const RAIZ = resolve(__dirname, "../..");
const MODULO = resolve(RAIZ, "src/hospedagem/valvula-de-nivel.ts");
const EXTENSOES = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts"];

function semComentarios(fonte: string): string {
  return fonte
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function lerFonte(arquivo: string): string {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos do próprio repositório, nunca entrada externa.
  return readFileSync(arquivo, "utf8");
}

function especificadoresDe(arquivo: string): string[] {
  const fonte = semComentarios(lerFonte(arquivo));
  const achados = new Set<string>();
  for (const m of fonte.matchAll(
    /(?:^|\s)(?:import|export)\s[^;]*?\sfrom\s*["']([^"']+)["']/g,
  ))
    achados.add(m[1]);
  for (const m of fonte.matchAll(/(?:^|\s)import\s*["']([^"']+)["']/g))
    achados.add(m[1]);
  for (const m of fonte.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g))
    achados.add(m[1]);
  return [...achados];
}

function resolverRelativo(de: string, especificador: string): string {
  const base = resolve(dirname(de), especificador);
  for (const ext of EXTENSOES) {
    const candidato = base + ext;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos do próprio repositório.
    if (existsSync(candidato) && /\.(ts|tsx|js|mjs)$/.test(candidato))
      return candidato;
  }
  throw new Error(`import relativo nao resolvido: ${especificador} (em ${de})`);
}

function arquivosAlcancadosPor(entrada: string): string[] {
  const visitados = new Set<string>();
  const fila = [entrada];
  while (fila.length > 0) {
    const atual = fila.pop() as string;
    if (visitados.has(atual)) continue;
    visitados.add(atual);
    for (const esp of especificadoresDe(atual))
      if (esp.startsWith(".")) fila.push(resolverRelativo(atual, esp));
  }
  return [...visitados].map((a) => relative(RAIZ, a).replaceAll("\\", "/"));
}

describe("Q8b: a válvula está ligada ao fluxo pelo porteiro (e só por ele)", () => {
  it("o grafo de imports de middleware.ts alcança o módulo da válvula, via porteiro.ts", () => {
    const alcancados = arquivosAlcancadosPor(resolve(RAIZ, "middleware.ts"));
    expect(alcancados).toContain("src/hospedagem/porteiro.ts");
    expect(alcancados).toContain("src/hospedagem/valvula-de-nivel.ts");
  });

  it("porteiro.ts importa as 3 peças e lê o interruptor; middleware.ts não importa a válvula por fora do porteiro", () => {
    const porteiro = semComentarios(
      lerFonte(resolve(RAIZ, "src/hospedagem/porteiro.ts")),
    );
    for (const nome of [
      "valvulaLigadaPara",
      "decidirValvula",
      "respostaEmAtualizacao",
      "IKCOUS_VALVULA_DE_NIVEL",
    ])
      expect(porteiro, `porteiro.ts cita ${nome}`).toContain(nome);
    const middleware = semComentarios(lerFonte(resolve(RAIZ, "middleware.ts")));
    expect(middleware).not.toContain("valvula-de-nivel");
  });

  it("o módulo já nasce pronto para a borda: só import relativo, sem API de navegador, sem env", () => {
    expect(especificadoresDe(MODULO).sort()).toEqual([
      "../config/identidadeNoHtml",
    ]);
    const fonte = semComentarios(lerFonte(MODULO)).replace(
      /(["'`])(?:\\.|(?!\1)[^\\])*\1/g,
      '""',
    );
    expect(fonte).not.toMatch(
      /\b(window|document|indexedDB|localStorage|sessionStorage|navigator)\./,
    );
    // Puro: o interruptor chega por argumento, o módulo nunca lê o ambiente.
    expect(fonte).not.toMatch(/process\.env|import\.meta\.env|\bDeno\b/);
    expect(fonte).not.toMatch(/\bfetch\s*\(/);
  });
});
