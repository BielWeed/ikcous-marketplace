import {
  codificarPunycode,
  corpoPunycodeValido,
  decodificarPunycode,
} from "@/lib/punycode-rotulo";
import { describe, expect, it } from "vitest";

describe("Punycode de rótulo (RFC 3492)", () => {
  it.each([
    ["bücher", "bcher-kva"],
    ["café", "caf-dma"],
    ["münchen", "mnchen-3ya"],
    ["mañana", "maana-pta"],
    ["日本語", "wgv71a119e"],
    ["😀", "e28h"],
    ["рф", "p1ai"],
  ])("codifica e decodifica %s como %s", (unicode, corpo) => {
    expect(codificarPunycode(unicode)).toBe(corpo);
    expect(decodificarPunycode(corpo)).toBe(unicode);
    expect(corpoPunycodeValido(corpo)).toBe(true);
  });

  it.each(["0", "-", "zz9999999999", "caf-dm!"])(
    "detecta corpo malformado: %j",
    (corpo) => expect(decodificarPunycode(corpo)).toBeNull(),
  );

  it("decodifica caracteres de controle, mas não os aceita no rótulo", () => {
    expect(decodificarPunycode("ab")).toBe("\u0081\u0080");
    expect(codificarPunycode("\u0081\u0080")).toBe("ab");
    expect(corpoPunycodeValido("ab")).toBe(false);
  });

  it.each(["", "abc-", "6a", "CAF-DMA"])(
    "recusa corpo que não representa um rótulo canônico permitido: %j",
    (corpo) => expect(corpoPunycodeValido(corpo)).toBe(false),
  );
});
