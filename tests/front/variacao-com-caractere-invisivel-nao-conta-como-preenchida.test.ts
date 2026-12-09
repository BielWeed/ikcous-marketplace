// Nome ou valor de variação feito só de caractere invisível (U+200B, U+2800,
// U+3164 — o "espaço em branco" que a lojista copia do Instagram) passava nas
// duas travas, porque elas usavam só `.trim()`, que não tira esses caracteres:
//  - `validarAtributos` (modal de variante composta) aceitava o par, e a cliente
//    via um grupo sem título e o aviso "Escolha a opção de (nome invisível) antes de adicionar";
//  - `gerarGrade` (grade de combinações) criava as linhas com o nome invisível.
// A régua é a mesma do nome do produto: `nomeTemConteudoVisivel`.
import {
  contarCombinacoesDaGrade,
  gerarGrade,
} from "@/utils/grade-de-combinacoes";
import {
  alinharPelaOrdemGravada,
  juntarAtributos,
  validarAtributos,
} from "@/utils/variante-composta";
import { describe, expect, it } from "vitest";

const NADA_PREENCHIDO =
  "Preencha o atributo (ex: Cor) e o valor (ex: Espacial Grey).";
const NOME_OBRIGATORIO = "O nome do atributo (ex: Cor, Tamanho) é obrigatório.";
const VALOR_OBRIGATORIO =
  "O valor do atributo (ex: Espacial Grey) é obrigatório.";

const INVISIVEIS = [
  ["espaço de largura zero (U+200B)", "\u200B"],
  ["Braille em branco (U+2800)", "\u2800"],
  ["preenchimento Hangul (U+3164)", "\u3164"],
  ["mistura com espaço comum", " \u200B\u2800\u3164 "],
] as const;

describe("validarAtributos — caractere invisível não é preenchido", () => {
  it.each(INVISIVEIS)("nome só de %s: o nome é obrigatório", (_, invisivel) => {
    expect(validarAtributos([{ name: invisivel, value: "Branca" }])).toBe(
      NOME_OBRIGATORIO,
    );
  });

  it.each(INVISIVEIS)(
    "valor só de %s: o valor é obrigatório",
    (_, invisivel) => {
      expect(validarAtributos([{ name: "Cor", value: invisivel }])).toBe(
        VALOR_OBRIGATORIO,
      );
    },
  );

  it.each(INVISIVEIS)(
    "nome e valor só de %s é sobra: nada preenchido",
    (_, invisivel) => {
      expect(validarAtributos([{ name: invisivel, value: invisivel }])).toBe(
        NADA_PREENCHIDO,
      );
    },
  );

  it.each(INVISIVEIS)(
    "nome só de %s com valor vazio é sobra, não 'valor obrigatório'",
    (_, invisivel) => {
      expect(validarAtributos([{ name: invisivel, value: "" }])).toBe(
        NADA_PREENCHIDO,
      );
      expect(validarAtributos([{ name: "", value: invisivel }])).toBe(
        NADA_PREENCHIDO,
      );
    },
  );

  it("sobra invisível ao lado de um par completo não atrapalha", () => {
    expect(
      validarAtributos([
        { name: "Cor", value: "Branca" },
        { name: "\u200B", value: "\u2800" },
      ]),
    ).toBeNull();
  });

  it("nome e valor normais, com acento, seguem valendo", () => {
    expect(
      validarAtributos([{ name: "Estampa", value: "Floral Pérola" }]),
    ).toBeNull();
    expect(
      validarAtributos([
        { name: "Cor", value: "Âmbar" },
        { name: "Tamanho", value: "P" },
      ]),
    ).toBeNull();
  });

  it("controle: nome com invisível NO MEIO de texto visível continua valendo", () => {
    expect(
      validarAtributos([{ name: "Co\u200Br", value: "Branca" }]),
    ).toBeNull();
  });
});

describe("a sobra invisível também não entra na identidade da linha", () => {
  // Se `validarAtributos` trata o par invisível como sobra, o que vem depois
  // (`alinharPelaOrdemGravada`, `juntarAtributos`) tem de tratar igual — senão
  // a linha gravada sairia "Cor / (invisível)" mesmo com a trava dizendo que está tudo bem.
  const pares = [
    { name: "Cor", value: "Branca" },
    { name: "\u200B", value: "\u2800" },
  ];

  it("juntarAtributos descarta o par invisível", () => {
    expect(juntarAtributos(pares)).toEqual({ name: "Cor", value: "Branca" });
  });

  it("alinharPelaOrdemGravada ignora o par invisível ao contar os atributos", () => {
    expect(
      alinharPelaOrdemGravada(
        [
          { name: "tamanho", value: "P" },
          { name: "cor", value: "Branca" },
          { name: "\u3164", value: "\u3164" },
        ],
        "Cor / Tamanho",
      ),
    ).toEqual([
      { name: "Cor", value: "Branca" },
      { name: "Tamanho", value: "P" },
    ]);
  });

  it("controle: par normal segue sendo juntado", () => {
    expect(
      juntarAtributos([
        { name: "Cor", value: "Branca" },
        { name: "Tamanho", value: "PP" },
      ]),
    ).toEqual({ name: "Cor / Tamanho", value: "Branca / PP" });
  });
});

describe("gerarGrade — caractere invisível não é nome nem valor", () => {
  it.each(INVISIVEIS)("nome do atributo só de %s: erro", (_, invisivel) => {
    const grade = gerarGrade([{ name: invisivel, valores: ["Azul"] }], []);
    expect(grade.erro).toBe(NOME_OBRIGATORIO);
    expect(grade.linhas).toEqual([]);
  });

  it.each(INVISIVEIS)(
    "valor só de %s é ignorado como vazio; sem outro valor, pede ao menos um",
    (_, invisivel) => {
      const grade = gerarGrade([{ name: "Cor", valores: [invisivel] }], []);
      expect(grade.erro).toBe(
        'Escolha ao menos um valor para "Cor" (ex: Azul).',
      );
      expect(grade.linhas).toEqual([]);
    },
  );

  it("valor invisível ao lado de valores reais é só ignorado", () => {
    const grade = gerarGrade(
      [{ name: "Cor", valores: ["Azul", "\u200B", "\u2800", "Verde"] }],
      [],
    );
    expect(grade.erro).toBeNull();
    expect(grade.linhas).toEqual([
      { name: "Cor", value: "Azul" },
      { name: "Cor", value: "Verde" },
    ]);
  });

  it("nome e valores normais, com acento, seguem gerando a grade", () => {
    const grade = gerarGrade(
      [
        { name: "Cor", valores: ["Âmbar", "Pérola"] },
        { name: "Tamanho", valores: ["P"] },
      ],
      [],
    );
    expect(grade.erro).toBeNull();
    expect(grade.linhas).toEqual([
      { name: "Cor / Tamanho", value: "Âmbar / P" },
      { name: "Cor / Tamanho", value: "Pérola / P" },
    ]);
  });
});

describe("contarCombinacoesDaGrade — a conta ao vivo concorda com o gerador", () => {
  // O botão do modal ("Gerar N opções") lê esta conta; se ela contasse o valor
  // invisível que o gerador joga fora, o botão prometeria linhas que não saem.
  it("valor invisível não conta como valor do atributo", () => {
    const conta = contarCombinacoesDaGrade(
      [{ name: "Cor", valores: ["Azul", "\u200B", "\u3164"] }],
      [],
    );
    expect(conta).toEqual({ porAtributo: [1], novas: 1 });
  });

  it("só invisível: zero valores, zero combinações", () => {
    const conta = contarCombinacoesDaGrade(
      [{ name: "Cor", valores: ["\u2800"] }],
      [],
    );
    expect(conta).toEqual({ porAtributo: [0], novas: 0 });
  });
});
