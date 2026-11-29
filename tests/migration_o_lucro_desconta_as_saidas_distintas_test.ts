import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");
const NOME = "20261678000000_o_lucro_desconta_as_saidas_distintas.sql";
const A = "231a-conferir-o-lucro-desconta-as-saidas-distintas-aplicado";
const B = "231b-antes-o-lucro-desconta-as-saidas-distintas-base-vigente";
const ANTECESSORA =
  "20261662000000_o_frete_de_ida_so_sai_do_lucro_quando_foi_devolvido.sql";
const CAB =
  "CREATE OR REPLACE FUNCTION public.get_admin_analytics_v2(p_limit_days integer DEFAULT 90)";
const ANTES = "AND dvp.refund_id IS NULL AND dvp.reembolso_manual) g";
const DEPOIS =
  "AND dvp.refund_id IS NULL AND dvp.reembolso_manual AND dvp.origem_saida IS NULL) g";

function ler(nome: string) {
  return Deno.readTextFileSync(
    new URL(`../supabase/migrations/${nome}`, import.meta.url),
  ).replaceAll("\r", "");
}

function definicao(sql: string) {
  const inicio = sql.indexOf(CAB);
  assert(inicio >= 0, "definição da função ausente");
  assertEquals(sql.indexOf(CAB, inicio + 1), -1);
  const fim = sql.indexOf("\n$$;", inicio);
  assert(fim > inicio, "fim da definição ausente");
  return sql.slice(inicio, fim + 4);
}

function hash(def: string) {
  const inicio = def.indexOf("AS $$") + "AS $$".length;
  return createHash("md5").update(def.slice(inicio, -3)).digest("hex");
}

Deno.test("1678: só os dois residuais preservam saídas manuais com origem própria", () => {
  const base = definicao(ler(ANTECESSORA));
  const arquivo = new URL(`../supabase/migrations/${NOME}`, import.meta.url);
  // Antes de existir a migration, a própria função da base é o controle vermelho.
  let vigente = base;
  try {
    vigente = definicao(Deno.readTextFileSync(arquivo).replaceAll("\r", ""));
  } catch (erro) {
    if (!(erro instanceof Deno.errors.NotFound)) throw erro;
  }
  assertEquals(base.split(ANTES).length - 1, 2);
  assertEquals(
    vigente.split(DEPOIS).length - 1,
    2,
    "ranking e gráfico devem preservar saídas distintas",
  );
  assertEquals(vigente.replaceAll(DEPOIS, ANTES), base);
});

Deno.test("1678: rollback restitui a definição da 1662 e os hashes vêm dos corpos", () => {
  const sqlMigration = ler(NOME);
  const sqlRollback = ler(`rollback-manual-${NOME}`);
  const base = definicao(ler(ANTECESSORA));
  const nova = definicao(sqlMigration);
  assertEquals(definicao(sqlRollback), base);
  assertEquals(hash(base), "b6cb9b487fdc4b603ce9313b46184897");
  for (const sql of [sqlMigration, sqlRollback]) {
    assert(sql.includes(hash(base)));
    assert(sql.includes(hash(nova)));
  }
  assertEquals(
    avaliarFase0({ sqlMigration, sqlRollback, temRollback: true }).recusado,
    false,
  );
});

Deno.test("1678: fichas de rol fechado, aplicador e prova viva registrados", () => {
  const lerRepo = (rel: string) =>
    Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url));
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((lote: { versoes: string[] }) =>
    lote.versoes.includes("20261678000000"),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, ["20261678000000"]);
  assertEquals(lotes[0].consulta, A);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B);
  const consultas =
    require("../scripts/publicacao/conferir-banco.cjs").ROL_FECHADO_POR_CONSULTA;
  for (const ficha of [A, B]) {
    const sql = lerRepo(`scripts/publicacao/consultas/${ficha}.sql`);
    const esperado = Object.entries(consultas).find(
      ([nome]) => nome === ficha,
    )?.[1];
    assert(Array.isArray(esperado));
    assertEquals(esperado.length, 4);
    for (const item of esperado) assert(sql.includes(`'${item}'`));
    assert(
      lerRepo("scripts/frota/publicar-release.mjs").includes(`"${ficha}"`),
    );
    assert(
      lerRepo(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${ficha}`,
      ),
    );
    assertEquals(
      lerRepo(".github/workflows/rpc-ci.yml").split(
        `"scripts/publicacao/consultas/${ficha}.sql"`,
      ).length - 1,
      2,
    );
  }
  assert(lerRepo("scripts/db-apply.cjs").includes(`"${NOME}":`));
  assert(
    lerRepo(".github/workflows/rpc-ci.yml").includes(
      "node tests/banco/rodar-isolado.cjs tests/banco/o-lucro-desconta-as-saidas-distintas-viva.cjs",
    ),
  );
});
