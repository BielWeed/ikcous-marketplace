// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e fixtures do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/orquestrador/inventario.mjs — a lista das lojas que o
 * orquestrador da frota vai atualizar (29/11/2026, tarefa 12 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - só loja ASSINANTE do lojas.json entra (os alvos legados `loja` e
 *    `sandbox` nunca), cada uma com o seu canal de canais-de-backend.json;
 *  - Almeida, Brand Meliz e Space NUNCA entram — pelo nome do projeto, pelo
 *    apelido ou pelo nome do canal, com acento, caixa ou espaço diferente
 *    (a mesma regra de nome do Lote 1, ehLojaDeTeste);
 *  - a IKCOUS sai marcada canário (a marca é a do canal); canário que ficou
 *    fora, nenhum canário ou canal sem loja viram problema escrito;
 *  - loja sem canal, com canal que aponta para outro alvo ou sem ref é
 *    recusada com o motivo, nunca some calada;
 *  - com os arquivos de verdade: IKCOUS (canário) e Savy, nada mais.
 *
 * Nenhuma rede: só os dois JSON do repositório e fixtures.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  inventarioDaFrota,
  montarInventario,
} from "../scripts/frota/orquestrador/inventario.mjs";

const IKCOUS = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const OUTRA = "abcdefghijabcdefghij";

const assinante = (projeto, ref, apelido = projeto) => ({
  projeto,
  ref,
  classe: "assinante",
  apelido,
  segredoDoToken: `SUPABASE_ACCESS_TOKEN_${projeto.toUpperCase().replace(/-/g, "_")}`,
  functionsNomeadas: true,
  refDasFunctions: ref,
});
const legado = (projeto, ref) => ({
  projeto,
  ref,
  classe: "legado",
  apelido: projeto,
  segredoDoToken: "SUPABASE_ACCESS_TOKEN",
  functionsNomeadas: false,
  refDasFunctions: ref,
});
const canal = (nome, alvo, extra = {}) => ({
  nome,
  migrations: alvo,
  functions: alvo,
  functionsPublicaveis: ["criar-pagamento"],
  ...extra,
});
const cadastroDe = (...lojas) => ({
  lojas: Object.fromEntries(lojas.map((l) => [l.projeto, l])),
});

function frotaBoa() {
  return {
    cadastro: cadastroDe(
      legado("loja", IKCOUS),
      legado("sandbox", "lofznuxcvezrhxsgjqyg"),
      assinante("ikcous-publicada", IKCOUS, "CAF"),
      assinante("savy", SAVY, "Savy"),
    ),
    canais: {
      canais: {
        [IKCOUS]: canal("IKCOUS", "ikcous-publicada", { canario: true }),
        [SAVY]: canal("Savy", "savy"),
      },
    },
  };
}

// ------------------------------------------------------------ o caminho

Deno.test("inventário: só assinantes, com o canal, a IKCOUS marcada canário; legados nunca", () => {
  const inv = montarInventario(frotaBoa());
  assertEquals(
    inv.lojas.map((l) => [l.projeto, l.ref, l.titulo, l.canario]),
    [
      ["ikcous-publicada", IKCOUS, "IKCOUS", true],
      ["savy", SAVY, "Savy", false],
    ],
  );
  assertEquals(inv.canario, IKCOUS);
  assertEquals(inv.recusadas, []);
  assertEquals(inv.problemas, []);
  assertEquals(inv.lojas[1].canal.migrations, "savy");
  assert(!inv.lojas.some((l) => ["loja", "sandbox"].includes(l.projeto)));
});

Deno.test("com os arquivos de VERDADE: IKCOUS (canário) e Savy, sem recusa nem problema", () => {
  const inv = inventarioDaFrota();
  const porRef = new Map(inv.lojas.map((l) => [l.ref, l]));
  assert(porRef.has(IKCOUS), "IKCOUS no inventário");
  assert(porRef.has(SAVY), "Savy no inventário");
  assertEquals(porRef.get(IKCOUS).canario, true);
  assertEquals(porRef.get(SAVY).canario, false);
  assertEquals(inv.canario, IKCOUS);
  assertEquals(inv.recusadas, []);
  assertEquals(inv.problemas, []);
  for (const l of inv.lojas)
    assert(
      !/almeida|meliz|space/i.test(`${l.projeto} ${l.apelido} ${l.titulo}`),
      l.projeto,
    );
});

// --------------------------------------------------- lojas de teste NUNCA

Deno.test("Almeida, Brand Meliz e Space nunca entram — pelo projeto, pelo apelido ou pelo canal, com acento/caixa/espaço", () => {
  const casos = [
    // [loja do cadastro, nome do canal]
    [assinante("almeida", OUTRA, "Loja X"), "Loja X"],
    [assinante("loja-x", OUTRA, "Almeida Store"), "Loja X"],
    [assinante("loja-x", OUTRA, "Loja X"), "ALMEÍDA STORE"],
    [assinante("brand-meliz", OUTRA, "Loja X"), "Loja X"],
    [assinante("loja-x", OUTRA, "BrandMeliz"), "Loja X"],
    [assinante("loja-x", OUTRA, "Loja X"), "Brand   Meliz"],
    [assinante("space", OUTRA, "Loja X"), "Loja X"],
    [assinante("loja-x", OUTRA, "Space Loja dos Kit"), "Loja X"],
    [assinante("loja-x", OUTRA, "Loja X"), "SPACE loja dos kit"],
  ];
  for (const [loja, nomeDoCanal] of casos) {
    const base = frotaBoa();
    base.cadastro.lojas[loja.projeto] = loja;
    base.canais.canais[OUTRA] = canal(nomeDoCanal, loja.projeto);
    const inv = montarInventario(base);
    const quem = `${loja.projeto}/${loja.apelido}/${nomeDoCanal}`;
    assert(!inv.lojas.some((l) => l.ref === OUTRA), `${quem} entrou`);
    const r = inv.recusadas.find((x) => x.ref === OUTRA);
    assert(r, `${quem}: recusada com motivo`);
    assertEquals(r.motivo, "LOJA_DE_TESTE", quem);
    // a frota boa continua inteira
    assertEquals(inv.lojas.length, 2, quem);
  }
});

Deno.test("nome que só CONTÉM as letras (spacelab, almeidas) não é loja de teste: a regra é a palavra inteira", () => {
  const base = frotaBoa();
  base.cadastro.lojas.spacelab = assinante("spacelab", OUTRA, "Spacelab");
  base.canais.canais[OUTRA] = canal("Spacelab", "spacelab");
  const inv = montarInventario(base);
  assert(inv.lojas.some((l) => l.ref === OUTRA));
});

// ------------------------------------------------- recusas com motivo

Deno.test("assinante SEM canal de backend é recusada com motivo (a release não passa por ela)", () => {
  const base = frotaBoa();
  base.cadastro.lojas.nova = assinante("nova", OUTRA, "Nova");
  const inv = montarInventario(base);
  assert(!inv.lojas.some((l) => l.ref === OUTRA));
  const r = inv.recusadas.find((x) => x.projeto === "nova");
  assertEquals(r.motivo, "SEM_CANAL");
  assertStringIncludes(r.detalhe, "canais-de-backend.json");
});

Deno.test("canal que aponta para OUTRO alvo (migrations ou functions) é recusado com motivo", () => {
  for (const extra of [{ migrations: "savy" }, { functions: "savy" }]) {
    const base = frotaBoa();
    base.cadastro.lojas.nova = assinante("nova", OUTRA, "Nova");
    base.canais.canais[OUTRA] = canal("Nova", "nova", extra);
    const inv = montarInventario(base);
    assert(!inv.lojas.some((l) => l.ref === OUTRA), JSON.stringify(extra));
    assertEquals(
      inv.recusadas.find((x) => x.projeto === "nova").motivo,
      "CANAL_DE_OUTRA_LOJA",
    );
  }
});

Deno.test("loja sem ref (ou ref torto) é recusada com motivo, nunca entra", () => {
  for (const ref of [undefined, "", "CAFKRMINFNOKVGJQTKLE", "curto"]) {
    const base = frotaBoa();
    base.cadastro.lojas.nova = { ...assinante("nova", OUTRA), ref };
    const inv = montarInventario(base);
    const r = inv.recusadas.find((x) => x.projeto === "nova");
    assertEquals(r?.motivo, "SEM_REF", String(ref));
    assertEquals(inv.lojas.length, 2);
  }
});

// -------------------------------------------------------------- canário

Deno.test("canário: declarado mas fora do inventário, ou nenhum canário = problema escrito", () => {
  const semCanario = frotaBoa();
  semCanario.canais.canais[IKCOUS].canario = undefined;
  const a = montarInventario(semCanario);
  assertEquals(a.canario, null);
  assert(
    a.problemas.some((p) => p.includes("canário")),
    String(a.problemas),
  );

  const canarioRecusado = frotaBoa();
  canarioRecusado.canais.canais[IKCOUS].migrations = "savy";
  const b = montarInventario(canarioRecusado);
  assertEquals(b.canario, null);
  assert(
    b.problemas.some((p) => p.includes(IKCOUS)),
    String(b.problemas),
  );
});

Deno.test("canal sem loja assinante no lojas.json vira problema escrito", () => {
  const base = frotaBoa();
  base.canais.canais[OUTRA] = canal("Fantasma", "fantasma");
  const inv = montarInventario(base);
  assert(
    inv.problemas.some((p) => p.includes(OUTRA)),
    String(inv.problemas),
  );
  assertEquals(inv.lojas.length, 2);
});

Deno.test("sem nenhuma assinante: lista vazia com problema escrito (nunca 'tudo certo' calado)", () => {
  const inv = montarInventario({
    cadastro: cadastroDe(legado("loja", IKCOUS)),
    canais: { canais: {} },
  });
  assertEquals(inv.lojas, []);
  assert(inv.problemas.length > 0);
});
