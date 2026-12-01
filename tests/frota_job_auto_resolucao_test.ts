// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/auto-resolucao.mjs — a decisão da D11 da
 * SPEC-T6-FROTA-NO-JOB-01-12 (tarefa T6l): o apply INCERTO que veio de um job
 * anterior se resolve SOZINHO só nos dois casos que a atomicidade do ledger
 * decide (o apply grava o ledger na mesma transação das migrations).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - todas as versões do apply no ledger + ficha "a" POSITIVA = "rodou";
 *  - nenhuma versão do apply no ledger + ficha "a" NEGATIVA = "nao-rodou";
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

/** As duas fichas válidas: o caso que nunca pode decidir com NENHUMA delas. */
const nuncaDecide = (l) => {
  assertStrictEquals(decidirAutoResolucao(l, POSITIVA), null);
  assertStrictEquals(decidirAutoResolucao(l, NEGATIVA), null);
};

// ── os dois casos que a atomicidade decide ──────────────────────────────────

Deno.test("todas as versões no ledger + ficha POSITIVA = rodou", () => {
  assertStrictEquals(decidirAutoResolucao(TODAS(), POSITIVA), "rodou");
});

Deno.test("nenhuma versão no ledger + ficha NEGATIVA = nao-rodou", () => {
  assertStrictEquals(decidirAutoResolucao(NENHUMA(), NEGATIVA), "nao-rodou");
});

Deno.test("lote de uma versão: os dois casos decidem igual", () => {
  assertStrictEquals(decidirAutoResolucao(ledger([A], [A]), POSITIVA), "rodou");
  assertStrictEquals(
    decidirAutoResolucao(ledger([A], []), NEGATIVA),
    "nao-rodou",
  );
});

Deno.test("a ordem do doApply não importa (é um conjunto)", () => {
  assertStrictEquals(
    decidirAutoResolucao(ledger([A, B, C], [C, A, B]), POSITIVA),
    "rodou",
  );
});

// ── parcial: nunca se resolve sozinho ───────────────────────────────────────

Deno.test("ledger parcial + POSITIVA = null (nunca rodou)", () => {
  assertStrictEquals(decidirAutoResolucao(ledger([A, B], [A]), POSITIVA), null);
  assertStrictEquals(
    decidirAutoResolucao(ledger([A, B, C], [A, C]), POSITIVA),
    null,
  );
});

Deno.test("ledger parcial + NEGATIVA = null (nunca nao-rodou)", () => {
  assertStrictEquals(decidirAutoResolucao(ledger([A, B], [B]), NEGATIVA), null);
});

// ── contraditório: ledger e ficha discordam ─────────────────────────────────

Deno.test("todas no ledger + ficha NEGATIVA = null (contradição)", () => {
  assertStrictEquals(decidirAutoResolucao(TODAS(), NEGATIVA), null);
});

Deno.test("nenhuma no ledger + ficha POSITIVA = null (contradição)", () => {
  assertStrictEquals(decidirAutoResolucao(NENHUMA(), POSITIVA), null);
});

// ── ledger não lido ou de forma desconhecida ────────────────────────────────

Deno.test("ledger não lido = null, mesmo com a lista vazia e a ficha NEGATIVA", () => {
  assertStrictEquals(
    decidirAutoResolucao(ledger([A, B], [], false), NEGATIVA),
    null,
  );
  assertStrictEquals(
    decidirAutoResolucao(ledger([A, B], [A, B], false), POSITIVA),
    null,
  );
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
    decidirAutoResolucao(
      ledger(["2026120100000"], ["2026120100000"]),
      POSITIVA,
    ),
    "rodou",
  );
});

// ── a ficha ─────────────────────────────────────────────────────────────────

Deno.test("ficha ausente = null", () => {
  for (const f of [null, undefined, "POSITIVA", 1, []]) {
    assertStrictEquals(decidirAutoResolucao(TODAS(), f), null);
    assertStrictEquals(decidirAutoResolucao(NENHUMA(), f), null);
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
      assertStrictEquals(decidirAutoResolucao(l, f), null);
      assertStrictEquals(decidirAutoResolucao(l, g), null);
    }
  }
});

Deno.test("ficha com `ok` que desmente o estado = null", () => {
  assertStrictEquals(
    decidirAutoResolucao(TODAS(), { ...POSITIVA, ok: false }),
    null,
  );
  assertStrictEquals(
    decidirAutoResolucao(TODAS(), { ...POSITIVA, ok: undefined }),
    null,
  );
  assertStrictEquals(
    decidirAutoResolucao(NENHUMA(), { ...NEGATIVA, ok: true }),
    null,
  );
  assertStrictEquals(
    decidirAutoResolucao(NENHUMA(), { ...NEGATIVA, ok: "false" }),
    null,
  );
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
    assertStrictEquals(
      decidirAutoResolucao(TODAS(), { ...POSITIVA, run: r }),
      null,
    );
    assertStrictEquals(
      decidirAutoResolucao(NENHUMA(), { ...NEGATIVA, run: r }),
      null,
    );
  }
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
  assertStrictEquals(decidirAutoResolucao(l, f), "rodou");
  assertStrictEquals(decidirAutoResolucao(l, f), "rodou");
  assertStrictEquals(JSON.stringify([l, f]), antes);
});
