import {
  dividirEmAtributos,
  juntarAtributos,
  validarAtributos,
} from "@/utils/variante-composta";
import { describe, expect, it } from "vitest";

describe('validarAtributos — recusa " / " que quebra a grade na loja', () => {
  it('recusa " / " no valor de um atributo único ou composto', () => {
    const erroUnico = validarAtributos([
      { name: "Cor", value: "Cinza / Preto" },
    ]);
    expect(erroUnico).not.toBeNull();
    expect(erroUnico).toContain('" / "');
    expect(erroUnico).toContain("Cinza / Preto");

    const erroComposto = validarAtributos([
      { name: "Cor", value: "Cinza / Preto" },
      { name: "Tamanho", value: "P" },
    ]);
    expect(erroComposto).not.toBeNull();
    expect(erroComposto).toContain('" / "');
  });

  it('recusa " / " no nome do atributo', () => {
    const erro = validarAtributos([{ name: "Cor / Tamanho", value: "Preto" }]);
    expect(erro).not.toBeNull();
    expect(erro).toContain('" / "');
    expect(erro).toContain("Cor / Tamanho");
  });

  it('recusa " /" no fim do nome ou valor antes de outro atributo', () => {
    const erroNome = validarAtributos([
      { name: "Medida /", value: "P" },
      { name: "Cor", value: "Preto" },
    ]);
    expect(erroNome).not.toBeNull();
    expect(erroNome).toContain('" / "');

    const erroValor = validarAtributos([
      { name: "Tamanho", value: "P /" },
      { name: "Cor", value: "Preto" },
    ]);
    expect(erroValor).not.toBeNull();
    expect(erroValor).toContain('" / "');
  });

  it.each(["34/36", "P/M", "110/220V", "/P", "P/", "P /M", "P/ M"])(
    "aceita barra segura %j e preserva a ida e volta",
    (valorSeguro) => {
      const pares = [
        { name: "Tamanho", value: valorSeguro },
        { name: "Cor", value: "Preto" },
      ];
      expect(validarAtributos(pares)).toBeNull();
      const gravado = juntarAtributos(pares);
      expect(dividirEmAtributos(gravado.name, gravado.value)).toEqual(pares);
    },
  );

  it('aceita " /" no fim do último atributo (não forma separador ao juntar)', () => {
    const pares = [
      { name: "Cor", value: "Preto" },
      { name: "Medida /", value: "P /" },
    ];
    expect(validarAtributos(pares)).toBeNull();
    const gravado = juntarAtributos(pares);
    expect(dividirEmAtributos(gravado.name, gravado.value)).toEqual(pares);
  });
});
