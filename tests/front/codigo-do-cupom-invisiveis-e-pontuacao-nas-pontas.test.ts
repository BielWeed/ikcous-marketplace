// Primeira consulta (`codigoDigitadoDoCupom`) e segunda tentativa
// (`codigoAlternativoDoCupom`) do checkout:
//  - invisíveis colados do WhatsApp saem já na 1ª consulta, preservando acento,
//    espaço do meio e pontuação;
//  - aspas e pontuação nas PONTAS são aparadas só no alternativo (2ª tentativa),
//    sem mexer na 1ª consulta nem na pontuação do meio.
import {
  codigoAlternativoDoCupom,
  codigoDigitadoDoCupom,
  normalizarCodigoDoCupom,
} from "@/lib/codigo-do-cupom";
import { describe, expect, it } from "vitest";

const INVISIVEIS_DO_WHATSAPP = [
  "\u200b",
  "\u200c",
  "\u200d",
  "\u200e",
  "\u200f",
  "\u2060",
  "\u202a",
  "\u202b",
  "\u202c",
  "\u202d",
  "\u202e",
  "\u2066",
  "\u2067",
  "\u2068",
  "\u2069",
  "\u00ad",
  "\ufeff",
];

describe("codigoDigitadoDoCupom — invisíveis e fidelidade na 1ª consulta", () => {
  it("filtra invisível no fim de 'BÔNUS10' e preserva o acento", () => {
    expect(codigoDigitadoDoCupom("BÔNUS10\u200b")).toBe("BÔNUS10");
    expect(codigoDigitadoDoCupom("bônus10\u200e")).toBe("BÔNUS10");
  });

  it("filtra todos os invisíveis do WhatsApp preservando o acento", () => {
    for (const invisivel of INVISIVEIS_DO_WHATSAPP) {
      expect(
        codigoDigitadoDoCupom(`${invisivel}bô${invisivel}nus10${invisivel}`),
        `U+${invisivel.codePointAt(0)?.toString(16)}`,
      ).toBe("BÔNUS10");
    }
  });

  it("entrada só de invisíveis (com ou sem espaço) vira vazio", () => {
    expect(codigoDigitadoDoCupom("\u200b")).toBe("");
    expect(codigoDigitadoDoCupom("\u200b\u200e\u2060\ufeff")).toBe("");
    expect(codigoDigitadoDoCupom(" \u202a\u2066\u00ad ")).toBe("");
  });

  it("preserva ponto final, aspas e espaço do meio na 1ª consulta", () => {
    expect(codigoDigitadoDoCupom("BEMVINDA10.")).toBe("BEMVINDA10.");
    expect(codigoDigitadoDoCupom('"BEMVINDA10"')).toBe('"BEMVINDA10"');
    expect(codigoDigitadoDoCupom("bônus 10\u200b")).toBe("BÔNUS 10");
  });

  it("preserva formatação do WhatsApp nas pontas na 1ª consulta", () => {
    expect(codigoDigitadoDoCupom("*BEMVINDA10*")).toBe("*BEMVINDA10*");
    expect(codigoDigitadoDoCupom("_BEMVINDA10_")).toBe("_BEMVINDA10_");
    expect(codigoDigitadoDoCupom("`BEMVINDA10`")).toBe("`BEMVINDA10`");
    expect(codigoDigitadoDoCupom("~BEMVINDA10~")).toBe("~BEMVINDA10~");
  });
});

describe("codigoAlternativoDoCupom — aspas e pontuação só nas pontas", () => {
  it("apara aspas e ponto final das pontas em BEMVINDA10", () => {
    expect(codigoAlternativoDoCupom('"BEMVINDA10"')).toBe("BEMVINDA10");
    expect(codigoAlternativoDoCupom("BEMVINDA10.")).toBe("BEMVINDA10");
  });

  it("apara cada aspa e pontuação suportada nas duas pontas", () => {
    for (const [abre, fecha] of [
      ['"', '"'],
      ["'", "'"],
      ["\u201c", "\u201d"],
      ["\u2018", "\u2019"],
      ["\u00ab", "\u00bb"],
      ["(", ")"],
      ["[", "]"],
      [".", "."],
      [",", ","],
      ["!", "!"],
      ["?", "?"],
      [";", ";"],
      [":", ":"],
    ] as const) {
      expect(
        codigoAlternativoDoCupom(`${abre}bemvinda10${fecha}`),
        `${abre}...${fecha}`,
      ).toBe("BEMVINDA10");
    }
  });

  it("combina limpeza de invisíveis, acento, espaço e pontas juntas", () => {
    expect(codigoAlternativoDoCupom("\u200b\u201cbônus 10\u201d!\u200e")).toBe(
      "BONUS10",
    );
    expect(codigoAlternativoDoCupom("(BEMVINDA10).")).toBe("BEMVINDA10");
  });

  it("preserva pontuação no MEIO, hífen e underscore", () => {
    expect(codigoAlternativoDoCupom("BEM.VINDA!10")).toBe("BEM.VINDA!10");
    expect(codigoAlternativoDoCupom("BEM.VINDA10.")).toBe("BEM.VINDA10");
    expect(codigoAlternativoDoCupom("promo-10_a")).toBe("PROMO-10_A");
  });

  it("só pontuação ou só invisíveis devolve vazio", () => {
    expect(codigoAlternativoDoCupom('..."!')).toBe("");
    expect(codigoAlternativoDoCupom("\u200b\u2060")).toBe("");
  });

  it("controle: normalizarCodigoDoCupom não apara pontuação das pontas", () => {
    expect(normalizarCodigoDoCupom("BEMVINDA10.")).toBe("BEMVINDA10.");
    expect(normalizarCodigoDoCupom('"BEMVINDA10"')).toBe('"BEMVINDA10"');
  });

  it("apara formatação do WhatsApp nas pontas (inclusive aninhada)", () => {
    expect(codigoAlternativoDoCupom("*BEMVINDA10*")).toBe("BEMVINDA10");
    expect(codigoAlternativoDoCupom("_BEMVINDA10_")).toBe("BEMVINDA10");
    expect(codigoAlternativoDoCupom("`BEMVINDA10`")).toBe("BEMVINDA10");
    expect(codigoAlternativoDoCupom("~BEMVINDA10~")).toBe("BEMVINDA10");
    expect(codigoAlternativoDoCupom("*_BEMVINDA10_*")).toBe("BEMVINDA10");
  });

  it("não altera marca do WhatsApp no meio do código", () => {
    expect(codigoAlternativoDoCupom("BEM*VINDA")).toBe("BEM*VINDA");
  });
});
