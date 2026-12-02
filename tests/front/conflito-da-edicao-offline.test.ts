// Regras puras da edição offline que encontra o produto mudado no servidor
// (`src/lib/conflito-da-edicao-offline.ts`). A leitura do servidor e a gravação
// ficam em `useProducts` e têm o teste de fila ao lado.
import {
  camposEmConflito,
  mensagemDoConflitoDaEdicao,
} from "@/lib/conflito-da-edicao-offline";
import { describe, expect, it } from "vitest";

describe("camposEmConflito — o servidor já tem o valor digitado", () => {
  it("campo cujo valor no servidor já é o digitado NÃO é conflito (a gravação foi feita e a resposta se perdeu na rede)", () => {
    expect(
      camposEmConflito({ price: 35 }, { price: 30 }, { price: 35 }),
    ).toEqual([]);
  });

  it("vale para texto e lista também (comparação por valor)", () => {
    expect(
      camposEmConflito(
        { description: "Caneca nova", tags: ["a", "b"] },
        { description: "Caneca", tags: ["a"] },
        { description: "Caneca nova", tags: ["a", "b"] },
      ),
    ).toEqual([]);
  });

  it("só o campo que difere do digitado E da base continua em conflito", () => {
    expect(
      camposEmConflito(
        { price: 35, description: "Caneca nova" },
        { price: 30, description: "Caneca" },
        { price: 32, description: "Caneca nova" },
      ),
    ).toEqual(["price"]);
  });

  it("estoque e vendidos seguem SEMPRE em conflito, mesmo com o número igual ao digitado", () => {
    expect(
      camposEmConflito(
        { stock: 6, sold: 3 },
        { stock: 8, sold: 1 },
        { stock: 6, sold: 3 },
      ),
    ).toEqual(["stock", "sold"]);
  });

  it("campo sem base e diferente do servidor segue em conflito", () => {
    expect(camposEmConflito({ price: 35 }, undefined, { price: 30 })).toEqual([
      "price",
    ]);
  });

  it("campo sem base mas igual ao servidor não é conflito (nada a perder em gravar o mesmo valor)", () => {
    expect(camposEmConflito({ price: 35 }, undefined, { price: 35 })).toEqual(
      [],
    );
  });

  it("campo que não mudou desde a base continua passando", () => {
    expect(
      camposEmConflito({ price: 35 }, { price: 30 }, { price: 30 }),
    ).toEqual([]);
  });
});

describe("mensagemDoConflitoDaEdicao — o que a lojista deve fazer", () => {
  const mensagem = mensagemDoConflitoDaEdicao(
    "Caneca",
    { price: 35 },
    "o produto mudou em outro lugar",
  );

  it("manda DESCARTAR a edição e editar de novo (a reedição herdaria a base antiga e conflitaria outra vez)", () => {
    expect(mensagem).toContain("descarte esta edição e edite de novo");
    expect(mensagem).not.toContain("confira o produto e edite de novo");
  });

  it("segue mostrando o que foi digitado", () => {
    expect(mensagem).toContain("preço R$ 35,00");
    expect(mensagem).toContain("NÃO foi aplicada");
  });
});
