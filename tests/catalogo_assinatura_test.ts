// @ts-nocheck
/**
 * A assinatura da lista aprovada (scripts/catalogo/assinaturaDaLista.ts). É o
 * que amarra a aprovação da lojista ao que vai para o banco: um centavo, a
 * loja de destino ou uma foto trocada depois da aprovação têm de mudar o
 * número.
 */
import {
  assertEquals,
  assertMatch,
  assertNotEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { assinaturaDaLista } from "../scripts/catalogo/assinaturaDaLista.ts";

const REF = "refdalojanovaaaaaaaa";
const base = () => ({
  ref: REF,
  produtos: [
    {
      numero: 1,
      nome: "Vestido Exemplo",
      preco: "49,90",
      estoque: 3,
      fotos: ["fotos/a.jpg"],
    },
  ],
});
const FOTOS = new Map([["fotos/a.jpg", "a".repeat(64)]]);
const assinar = (lista, fotos = FOTOS) => assinaturaDaLista(lista, fotos);
const comProduto = (mais) => {
  const l = base();
  l.produtos[0] = { ...l.produtos[0], ...mais };
  return l;
};

Deno.test("é um SHA-256 em hexadecimal e se repete", () => {
  assertMatch(assinar(base()), /^[0-9a-f]{64}$/);
  assertEquals(assinar(base()), assinar(base()));
});

Deno.test("um centavo muda a assinatura", () => {
  assertNotEquals(assinar(comProduto({ preco: "49,91" })), assinar(base()));
});

Deno.test("a ordem das chaves não muda a assinatura", () => {
  const l = base();
  const virado = {
    produtos: [Object.fromEntries(Object.entries(l.produtos[0]).reverse())],
    ref: l.ref,
  };
  assertEquals(assinar(virado), assinar(l));
});

Deno.test("a loja de destino está dentro da assinatura", () => {
  assertNotEquals(
    assinar({ ...base(), ref: "outralojaaaaaaaaaaaa" }),
    assinar(base()),
  );
});

Deno.test("foto trocada depois da aprovação muda a assinatura", () => {
  assertNotEquals(
    assinar(base(), new Map([["fotos/a.jpg", "b".repeat(64)]])),
    assinar(base()),
  );
});

Deno.test("foto que a lista não usa não entra na conta", () => {
  assertEquals(
    assinar(base(), new Map([...FOTOS, ["fotos/z.jpg", "c".repeat(64)]])),
    assinar(base()),
  );
});

Deno.test("sem o SHA-256 de uma foto da lista não há assinatura", () => {
  assertThrows(() => assinar(base(), new Map()));
  assertThrows(() => assinar(base(), new Map([["fotos/a.jpg", "curto"]])));
});

Deno.test("valor que o JSON deformaria não é assinado", () => {
  assertThrows(() => assinar(comProduto({ estoque: Number.NaN })));
});
