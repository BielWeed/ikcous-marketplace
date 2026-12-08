// @vitest-environment node
// O carregador do catálogo roda no Node, fora do app, e não alcança o apelido
// "@/" que `gestao-de-categorias.ts` usa. Ele tem a própria cópia das regras de
// nome de categoria; este arquivo é o que impede as duas de divergirem.
import {
  chaveDaCategoria,
  erroDoNomeDaCategoria,
  erroDoNomeReservado,
  slugDaCategoria,
} from "@/lib/gestao-de-categorias";
import { describe, expect, it } from "vitest";
import * as doCarregador from "../../scripts/catalogo/categoriaDoCatalogo.ts";

const NOMES = [
  "Vestidos",
  "  Moda   Praia  ",
  "Íntimos",
  "Intimos",
  "Calças & Shorts",
  "Todas",
  " TODAS ",
  "all",
  "Todas as peças",
  "",
  "   ",
  "✨",
  "!!!",
  "Обувь",
  "100% Algodão",
  "x".repeat(80),
  "x".repeat(81),
];

describe("as regras de categoria do carregador são as do painel", () => {
  it.each(NOMES)("mesmo resultado para %j", (nome) => {
    expect(doCarregador.slugDaCategoria(nome)).toBe(slugDaCategoria(nome));
    expect(doCarregador.chaveDaCategoria(nome)).toBe(chaveDaCategoria(nome));
    // as frases podem diferir; o que não pode diferir é aceitar ou recusar
    expect(doCarregador.erroDaCategoria(nome) === null).toBe(
      erroDoNomeReservado(nome) === null &&
        erroDoNomeDaCategoria(nome) === null,
    );
  });
});
