import {
  type FormularioDoFornecedor,
  linkDoWhatsapp,
  validarFornecedor,
} from "@/lib/fornecedores";
import { describe, expect, it } from "vitest";

function formularioBase(
  overrides: Partial<FormularioDoFornecedor> = {},
): FormularioDoFornecedor {
  return {
    nome: "Malharia Brás",
    whatsapp: "",
    instagram: "",
    site: "",
    cidade: "",
    uf: "",
    observacoes: "",
    favorito: false,
    ...overrides,
  };
}

describe("linkDoWhatsapp (fornecedores)", () => {
  it("normaliza número brasileiro com zero e código de operadora (015 11 3333-4444)", () => {
    expect(linkDoWhatsapp("0151133334444")).toBe("https://wa.me/551133334444");
  });

  it("adiciona DDI 55 para celular brasileiro de 11 dígitos", () => {
    expect(linkDoWhatsapp("11999998888")).toBe("https://wa.me/5511999998888");
  });

  it("mantém igual número que já começa com DDI 55 e tem 12 ou 13 dígitos", () => {
    expect(linkDoWhatsapp("5511999998888")).toBe("https://wa.me/5511999998888");
    expect(linkDoWhatsapp("551133334444")).toBe("https://wa.me/551133334444");
  });

  it("preserva número de 12 dígitos sem zero inicial nem 55 como código de país já presente", () => {
    expect(linkDoWhatsapp("119999988880")).toBe("https://wa.me/119999988880");
  });

  it("também normaliza zero de tronco + DDD e preserva DDD 55 de 11 dígitos", () => {
    expect(linkDoWhatsapp("011999998888")).toBe("https://wa.me/5511999998888");
    expect(linkDoWhatsapp("1133334444")).toBe("https://wa.me/551133334444");
    expect(linkDoWhatsapp("55999998888")).toBe("https://wa.me/5555999998888");
  });

  it.each([
    "0000000000",
    "123456789",
    "55119999988889",
    "(11) 99999-8888",
    "abc",
    "",
    null,
    undefined,
  ])(
    "devolve null para valor inválido ou fora da regra do banco (%j)",
    (valor) => {
      expect(linkDoWhatsapp(valor)).toBeNull();
    },
  );

  it("não altera a validação do formulário nem os dígitos salvos no banco", () => {
    const res = validarFornecedor(
      formularioBase({ whatsapp: "015 11 3333-4444" }),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.dados.whatsapp).toBe("0151133334444");
    }
  });
});
