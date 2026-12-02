// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/auto-resolucao.mjs — a decisão da D11 da
 * SPEC-T6-FROTA-NO-JOB-01-12 (tarefa T6l): o apply INCERTO que veio de um job
 * anterior se resolve SOZINHO só nos dois casos que a atomicidade do ledger
 * decide (cada ARQUIVO é uma transação que grava a sua versão no ledger).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - todas as versões do apply no ledger + ficha "a" POSITIVA = "rodou",
 *    com a trava do banco em qualquer estado;
 *  - nenhuma versão do apply no ledger + ficha "a" NEGATIVA + a trava do
 *    apply (20261201,1) lida e LIVRE = "nao-rodou"; trava ocupada, ausente,
 *    não lida ou torta = null;
 *  - todo o resto é null (decide o humano, pelo input `resolucoes`): ledger
 *    parcial, contraditório com a ficha, não lido ou de forma desconhecida;
 *    ficha ausente, SEM_EVIDENCIA, JANELA_ESTOUROU, com `ok` que desmente o
 *    estado ou sem o run; lote vazio; versão repetida, com espaço, nome de
 *    arquivo no lugar da versão, ou versão no ledger que não é do apply;
 *  - a função não muda o que recebe.
 *
 * As formas são as que já existem: a ficha é o retorno de evidenciaDaProva
 * (publicar-release.mjs); o ledger é o `prova.ledger` de provaDoApply
 * (orquestrar-release.mjs: { lido, doApply }) mais `versoes`, as versões do
 * apply (a lista de onde o doApply é filtrado). Nenhuma rede.
 */
import { assertStrictEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { decidirAutoResolucao } from "../scripts/frota/orquestrador/job/auto-resolucao.mjs";

const A = "20261201000000";
const B = "20261202000000";
const C = "20261203000000";

const ledger = (versoes, doApply, lido = true) => ({ lido, versoes, doApply });

const run = (databaseId = 7) => ({
  databaseId,
  createdAt: "2026-12-01T12:00:00Z",
  updatedAt: "2026-12-01T12:03:00Z",
  status: "completed",
  conclusion: "success",
  headSha: "a".repeat(40),
  displayTitle: "conferir 81a em loja-x",
});

const POSITIVA = Object.freeze({
  ok: true,
  estado: "POSITIVA",
  motivo: "run 7: 7 linhas, todas ok=true",
  run: run(),
});
const NEGATIVA = Object.freeze({
  ok: false,
  estado: "NEGATIVA",
  motivo: "run 7: 7 linha(s) ok=false de 7",
  run: run(),
});

const TODAS = () => ledger([A, B], [A, B]);
const NENHUMA = () => ledger([A, B], []);

/** A leitura do pg_locks da trava do apply (20261201,1) no banco da loja. */
const LIVRE = Object.freeze({ lida: true, livre: true });
const OCUPADA = Object.freeze({ lida: true, livre: false });

/**
 * Os casos de ledger e ficha rodam com a trava LIVRE: o null deles tem de
 * vir do ledger ou da ficha, nunca da trava. Os casos da trava chamam
 * decidirAutoResolucao direto (o padrão aqui esconderia o `undefined`).
 */
const decidir = (l, f, t = LIVRE) => decidirAutoResolucao(l, f, t);

/** As duas fichas válidas: o caso que nunca pode decidir com NENHUMA delas. */
const nuncaDecide = (l) => {
  assertStrictEquals(decidir(l, POSITIVA), null);
  assertStrictEquals(decidir(l, NEGATIVA), null);
};

// ── os dois casos que a atomicidade decide ──────────────────────────────────

Deno.test("todas as versões no ledger + ficha POSITIVA = rodou", () => {
  assertStrictEquals(decidir(TODAS(), POSITIVA), "rodou");
});

Deno.test("nenhuma versão no ledger + ficha NEGATIVA = nao-rodou", () => {
  assertStrictEquals(decidir(NENHUMA(), NEGATIVA), "nao-rodou");
});

Deno.test("lote de uma versão: os dois casos decidem igual", () => {
  assertStrictEquals(decidir(ledger([A], [A]), POSITIVA), "rodou");
  assertStrictEquals(decidir(ledger([A], []), NEGATIVA), "nao-rodou");
});

Deno.test("a ordem do doApply não importa (é um conjunto)", () => {
  assertStrictEquals(decidir(ledger([A, B, C], [C, A, B]), POSITIVA), "rodou");
});

// ── parcial: nunca se resolve sozinho ───────────────────────────────────────

Deno.test("ledger parcial + POSITIVA = null (nunca rodou)", () => {
  assertStrictEquals(decidir(ledger([A, B], [A]), POSITIVA), null);
  assertStrictEquals(decidir(ledger([A, B, C], [A, C]), POSITIVA), null);
});

Deno.test("ledger parcial + NEGATIVA = null (nunca nao-rodou)", () => {
  assertStrictEquals(decidir(ledger([A, B], [B]), NEGATIVA), null);
});

// ── contraditório: ledger e ficha discordam ─────────────────────────────────

Deno.test("todas no ledger + ficha NEGATIVA = null (contradição)", () => {
  assertStrictEquals(decidir(TODAS(), NEGATIVA), null);
});

Deno.test("nenhuma no ledger + ficha POSITIVA = null (contradição)", () => {
  assertStrictEquals(decidir(NENHUMA(), POSITIVA), null);
});

// ── ledger não lido ou de forma desconhecida ────────────────────────────────

Deno.test("ledger não lido = null, mesmo com a lista vazia e a ficha NEGATIVA", () => {
  assertStrictEquals(decidir(ledger([A, B], [], false), NEGATIVA), null);
  assertStrictEquals(decidir(ledger([A, B], [A, B], false), POSITIVA), null);
});

Deno.test("lido que não é exatamente true = null", () => {
  // objeto montado à mão: `undefined` no ledger() cairia no padrão true
  for (const lido of ["true", 1, "sim", null, undefined]) {
    nuncaDecide({ lido, versoes: [A, B], doApply: [A, B] });
    nuncaDecide({ lido, versoes: [A, B], doApply: [] });
  }
  nuncaDecide({ versoes: [A, B], doApply: [A, B] });
  nuncaDecide({ versoes: [A, B], doApply: [] });
});

Deno.test("ledger ausente ou que não é objeto = null", () => {
  for (const l of [null, undefined, "ledger", 0, true, [A, B]]) nuncaDecide(l);
});

Deno.test("o prova.ledger de provaDoApply sem `versoes` = null (sem o total)", () => {
  nuncaDecide({ lido: true, doApply: [A, B] });
  nuncaDecide({ lido: true, doApply: [] });
});

Deno.test("versoes ou doApply que não são lista = null", () => {
  nuncaDecide(ledger("20261201000000", [A]));
  nuncaDecide(ledger([A], "20261201000000"));
  nuncaDecide(ledger([A], null));
  nuncaDecide(ledger([A], undefined));
  nuncaDecide(ledger(new Set([A]), [A]));
});

// ── lote vazio ──────────────────────────────────────────────────────────────

Deno.test("lote vazio = null (todas e nenhuma ao mesmo tempo)", () => {
  nuncaDecide(ledger([], []));
});

// ── duplicatas ──────────────────────────────────────────────────────────────

Deno.test("versão repetida no doApply = null (a contagem não engana)", () => {
  // [A, A] tem o tamanho de [A, B]: contar elementos diria "todas".
  nuncaDecide(ledger([A, B], [A, A]));
  nuncaDecide(ledger([A, B], [A, B, B]));
});

Deno.test("versão repetida nas versões do apply = null", () => {
  nuncaDecide(ledger([A, A], [A, A]));
  nuncaDecide(ledger([A, A], [A]));
  nuncaDecide(ledger([A, A], []));
});

Deno.test("versão no doApply que não é do apply = null", () => {
  nuncaDecide(ledger([A, B], [A, B, C]));
  nuncaDecide(ledger([A], [C]));
});

// ── forma da versão: regra estrita, sem normalizar ──────────────────────────

Deno.test("versão com espaço = null (não se apara)", () => {
  nuncaDecide(ledger([` ${A}`, B], [` ${A}`, B]));
  nuncaDecide(ledger([A, B], [`${A} `, B]));
  nuncaDecide(ledger([`${A}\n`], []));
});

Deno.test("nome de arquivo, caixa ou dígitos fora do padrão = null", () => {
  nuncaDecide(ledger([`${A}_a_venda.sql`], [`${A}_a_venda.sql`]));
  nuncaDecide(ledger([`${A}_A_VENDA.SQL`], []));
  nuncaDecide(ledger(["2026120100000a"], ["2026120100000a"]));
  nuncaDecide(ledger(["2026120100000A"], []));
  nuncaDecide(ledger(["202612010000"], ["202612010000"])); // 12 dígitos
  nuncaDecide(ledger(["202612010000000"], [])); // 15 dígitos
  nuncaDecide(ledger([20261201000000], [20261201000000])); // número
  nuncaDecide(ledger([""], []));
});

Deno.test("versão de 13 dígitos (a forma antiga do RE_VERSAO_DO_ARQUIVO) decide", () => {
  assertStrictEquals(
    decidir(ledger(["2026120100000"], ["2026120100000"]), POSITIVA),
    "rodou",
  );
});

// ── a ficha ─────────────────────────────────────────────────────────────────

Deno.test("ficha ausente = null", () => {
  for (const f of [null, undefined, "POSITIVA", 1, []]) {
    assertStrictEquals(decidir(TODAS(), f), null);
    assertStrictEquals(decidir(NENHUMA(), f), null);
  }
});

Deno.test("ficha SEM_EVIDENCIA, JANELA_ESTOUROU ou estado desconhecido = null", () => {
  for (const estado of [
    "SEM_EVIDENCIA",
    "JANELA_ESTOUROU",
    "positiva",
    "negativa",
    " POSITIVA",
    "",
    undefined,
  ]) {
    const f = { ...POSITIVA, estado, ok: false };
    const g = { ...POSITIVA, estado, ok: true };
    for (const l of [TODAS(), NENHUMA()]) {
      assertStrictEquals(decidir(l, f), null);
      assertStrictEquals(decidir(l, g), null);
    }
  }
});

Deno.test("ficha com `ok` que desmente o estado = null", () => {
  assertStrictEquals(decidir(TODAS(), { ...POSITIVA, ok: false }), null);
  assertStrictEquals(decidir(TODAS(), { ...POSITIVA, ok: undefined }), null);
  assertStrictEquals(decidir(NENHUMA(), { ...NEGATIVA, ok: true }), null);
  assertStrictEquals(decidir(NENHUMA(), { ...NEGATIVA, ok: "false" }), null);
});

Deno.test("ficha sem o run que a produziu = null", () => {
  const semRun = [
    undefined,
    null,
    { ...run(), databaseId: 0 },
    { ...run(), databaseId: -3 },
    { ...run(), databaseId: "7" },
    { ...run(), databaseId: 1.5 },
    { ...run(), databaseId: Number.MAX_SAFE_INTEGER + 1 },
    { ...run(), createdAt: "ontem" },
    { ...run(), createdAt: undefined },
  ];
  for (const r of semRun) {
    assertStrictEquals(decidir(TODAS(), { ...POSITIVA, run: r }), null);
    assertStrictEquals(decidir(NENHUMA(), { ...NEGATIVA, run: r }), null);
  }
});

// ── a trava do apply no banco (pg_locks, (20261201,1)) ──────────────────────

Deno.test("nenhuma + NEGATIVA + trava livre = nao-rodou", () => {
  assertStrictEquals(
    decidirAutoResolucao(NENHUMA(), NEGATIVA, { lida: true, livre: true }),
    "nao-rodou",
  );
});

Deno.test("nenhuma + NEGATIVA + trava ocupada = null (o apply pode estar rodando)", () => {
  assertStrictEquals(decidirAutoResolucao(NENHUMA(), NEGATIVA, OCUPADA), null);
});

Deno.test("nenhuma + NEGATIVA sem a trava lida = null (ausente, não lida ou torta)", () => {
  assertStrictEquals(decidirAutoResolucao(NENHUMA(), NEGATIVA), null);
  for (const t of [
    undefined,
    null,
    "livre",
    true,
    [],
    {},
    { livre: true },
    { lida: true },
    { lida: false, livre: true },
    { lida: false, livre: false },
    { lida: true, livre: "true" },
    { lida: "true", livre: true },
    { lida: 1, livre: 1 },
    { lida: true, livre: null },
  ])
    assertStrictEquals(decidirAutoResolucao(NENHUMA(), NEGATIVA, t), null);
});

Deno.test("todas + POSITIVA = rodou com a trava ocupada, ausente ou torta (o ledger comitado é fato)", () => {
  for (const t of [
    OCUPADA,
    LIVRE,
    undefined,
    null,
    { lida: false, livre: false },
    { lida: true, livre: "true" },
  ])
    assertStrictEquals(decidirAutoResolucao(TODAS(), POSITIVA, t), "rodou");
  assertStrictEquals(decidirAutoResolucao(TODAS(), POSITIVA), "rodou");
});

Deno.test("a trava livre não salva parcial nem contradição", () => {
  assertStrictEquals(
    decidirAutoResolucao(ledger([A, B], [A]), NEGATIVA, LIVRE),
    null,
  );
  assertStrictEquals(decidirAutoResolucao(NENHUMA(), POSITIVA, LIVRE), null);
  assertStrictEquals(
    decidirAutoResolucao(ledger([A, B], [], false), NEGATIVA, LIVRE),
    null,
  );
});

// ── pureza ──────────────────────────────────────────────────────────────────

Deno.test("não muda o que recebe (entradas congeladas, mesma resposta duas vezes)", () => {
  const congelar = (o) => {
    for (const v of Object.values(o))
      if (v && typeof v === "object") congelar(v);
    return Object.freeze(o);
  };
  const l = congelar(ledger([A, B], [B, A]));
  const f = congelar(structuredClone(POSITIVA));
  const antes = JSON.stringify([l, f]);
  assertStrictEquals(decidir(l, f), "rodou");
  assertStrictEquals(decidir(l, f), "rodou");
  assertStrictEquals(JSON.stringify([l, f]), antes);
});
