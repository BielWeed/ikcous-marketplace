import {
  MENSAGEM_TELEFONE_ESTRANGEIRO,
  telefoneEstrangeiroNaEntrada,
} from "@/lib/telefone-br";
import { describe, expect, it } from "vitest";

describe("telefoneEstrangeiroNaEntrada", () => {
  it("mantém a mensagem exata definida para outro país", () => {
    expect(MENSAGEM_TELEFONE_ESTRANGEIRO).toBe(
      "Número de outro país ainda não é aceito. Para o Brasil, use só DDD + número.",
    );
  });

  it.each([
    "+51 987 654 321",
    "+34 612 345 678",
    "+1 (415) 555-2671",
    "   +51 987 654 321",
    "+ 55 34 99999-1234",
    "+51",
    "+1",
  ])("recusa número com DDI estrangeiro: %j", (entrada) => {
    expect(telefoneEstrangeiroNaEntrada(entrada)).toBe(true);
  });

  it.each([
    "+55 34 99999-1234",
    "+55 (011) 99999-8888",
    "+55",
    "  +55  ",
    "+",
    "+5",
    "34 99999-1234",
    "(11) 91234-5678",
    "",
    "   ",
    null,
    undefined,
    "\u202a+55 34 99999-1234\u202c",
  ])(
    "não recusa entrada brasileira, vazia ou prefixo em digitação: %j",
    (entrada) => {
      expect(telefoneEstrangeiroNaEntrada(entrada)).toBe(false);
    },
  );

  it("recusa o número estrangeiro colado com marcas invisíveis de direção na frente", () => {
    expect(telefoneEstrangeiroNaEntrada("\u202a+51 987 654 321\u202c")).toBe(
      true,
    );
    expect(telefoneEstrangeiroNaEntrada("\ufeff+51 987 654 321")).toBe(true);
  });

  it("limite conhecido: discagem internacional com 00 ainda não é reconhecida aqui", () => {
    // A decisão cobre só o "+"; "0051 ..." segue o caminho antigo das máscaras.
    expect(telefoneEstrangeiroNaEntrada("0051 987 654 321")).toBe(false);
  });
});
