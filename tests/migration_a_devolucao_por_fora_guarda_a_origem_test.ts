import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");
const nome =
  "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql";
const ler = (arquivo: string) =>
  Deno.readTextFileSync(new URL(`../${arquivo}`, import.meta.url)).replace(
    /\r/g,
    "",
  );

const sql = ler(`supabase/migrations/${nome}`);
const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
const antes = "228b-antes-a-devolucao-por-fora-guarda-a-origem-base-vigente";
const depois = "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado";
const fichas = [antes, depois];

function corpo(s: string, funcao: string) {
  const [, texto] = s.split(`CREATE OR REPLACE FUNCTION public.${funcao}(`);
  assert(texto, funcao);
  const as = texto.indexOf("\nAS $");
  assert(as >= 0, funcao);
  const inicio = texto.indexOf("\n", as + 1);
  const delimitador = texto.slice(as + 4, inicio);
  const fim = texto.indexOf(`${delimitador};`, inicio + 1);
  assert(fim > inicio, funcao);
  return texto.slice(inicio, fim);
}

const hash = (s: string) => createHash("md5").update(s).digest("hex");

Deno.test("1675: corpos protegidos com hash e rollback exato, sem transação própria", () => {
  assertEquals(
    avaliarFase0({
      sqlMigration: sql,
      sqlRollback: rollback,
      temRollback: true,
    }).recusado,
    false,
  );
  assertStringIncludes(sql, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(rollback, "ORIGEM_DA_DEVOLUCAO_EM_USO");
  for (const [nome, anterior, novo] of [
    [
      "fin__caixa_calculo",
      "5c07e33346e674148a51548ebf9a6fae",
      "4477e23f0bd10b672486a1847b5b1508",
    ],
    [
      "fin__movimentos",
      "26473edd94ad6547d95de43433088304",
      "4facb25c7f90c172e5094b35e9428667",
    ],
    [
      "fin_dre",
      "a27c9649621b3ac1502f458576120259",
      "a104bfab477480c3d2fd5bf94e70d550",
    ],
    [
      "registrar_estorno_externo_do_mp",
      "ce8d4089aa20c71c7dc9ffb1566e6dac",
      "3d4f690191c5b7761eb50ba77e9a251e",
    ],
    ["fin__conta_da_saida", null, "918d9c9179dcd974912f280208012deb"],
    [
      "admin_devolucao_reembolso_por_fora_com_origem",
      null,
      "3578ed2be9bc625882ed3e78453d0fa6",
    ],
    [
      "admin_devolucao_concluir_com_origem",
      null,
      "477abc9a5051c592e8ca5121881730ef",
    ],
    [
      "registrar_estorno_manual_com_origem",
      null,
      "9ac7d0981c2767e25bc54256d368f185",
    ],
  ] as const) {
    assertEquals(hash(corpo(sql, nome)), novo, nome);
    assertStringIncludes(sql, novo);
    assertStringIncludes(
      ler(`scripts/publicacao/consultas/${depois}.sql`),
      novo,
    );
    if (anterior !== null) {
      assertEquals(hash(corpo(rollback, nome)), anterior, nome);
      assertStringIncludes(sql, anterior);
      assertStringIncludes(
        ler(`scripts/publicacao/consultas/${antes}.sql`),
        anterior,
      );
    }
  }
});

Deno.test("1675: as portas novas exigem admin atual e não sobrecarregam as portas antigas", () => {
  for (const novo of [
    "admin_devolucao_concluir_com_origem",
    "admin_devolucao_reembolso_por_fora_com_origem",
    "registrar_estorno_manual_com_origem",
  ]) {
    assertStringIncludes(
      corpo(sql, novo),
      "IF NOT public.is_admin_atual() THEN",
    );
    assertStringIncludes(corpo(sql, novo), novo.replace("_com_origem", ""));
    assert(
      sql
        .split("\n")
        .some(
          (linha) =>
            linha.startsWith(`GRANT EXECUTE ON FUNCTION public.${novo}(`) &&
            linha.endsWith(" TO authenticated;"),
        ),
      novo,
    );
    assert(
      !sql.includes(
        `CREATE OR REPLACE FUNCTION public.${novo.replace("_com_origem", "")}(`,
      ),
    );
  }
});

Deno.test("1675: a publicação exige as duas fichas e a prova viva roda no clone", () => {
  for (const nome of fichas) {
    for (const arquivo of [
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "scripts/publicacao/conferir-banco.cjs",
      ".github/workflows/conferir-banco-da-loja.yml",
      ".github/workflows/rpc-ci.yml",
    ])
      assertStringIncludes(ler(arquivo), nome);
  }
  assertStringIncludes(ler("scripts/db-apply.cjs"), nome);
  assertStringIncludes(
    ler(".github/workflows/rpc-ci.yml"),
    "rodar-isolado.cjs tests/banco/origem-da-devolucao-viva.cjs",
  );
});
