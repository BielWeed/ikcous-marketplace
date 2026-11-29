import assert from "node:assert/strict";
import { createRequire } from "node:module";

const nome = "20261683000000_aviso_ao_lojista_le_pelo_cron.sql";

function lerSql(arquivo: string): string {
  try {
    return Deno.readTextFileSync(
      new URL(`../supabase/migrations/${arquivo}`, import.meta.url),
    )
      .replace(/^\s*--.*$/gm, "")
      .trim();
  } catch (erro) {
    if (!(erro instanceof Deno.errors.NotFound)) throw erro;
    assert.fail(`Falta a migration esperada: ${arquivo}`);
  }
}

Deno.test("o cron só ganha leitura da tabela, sem transação própria", () => {
  assert.equal(
    lerSql(nome),
    "GRANT SELECT ON TABLE public.avisos_ao_lojista TO service_role;",
  );
});

Deno.test("o rollback só remove o SELECT de service_role", () => {
  assert.equal(
    lerSql(`rollback-manual-${nome}`),
    "REVOKE SELECT ON TABLE public.avisos_ao_lojista FROM service_role;",
  );
});

Deno.test("a prova do catálogo está registrada para antes e depois do grant", async () => {
  const antes = "236b-antes-aviso-ao-lojista-le-pelo-cron-base-vigente";
  const depois = "236a-conferir-aviso-ao-lojista-le-pelo-cron-aplicado";
  const ler = (arquivo: string) =>
    Deno.readTextFileSync(new URL(`../${arquivo}`, import.meta.url));
  const require = createRequire(import.meta.url);
  const {
    contarStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO, lerCanais } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  for (const consulta of [antes, depois]) {
    const caminho = `scripts/publicacao/consultas/${consulta}.sql`;
    const sql = ler(caminho);
    assert.equal(contarStatements(sql), 1);
    assert.deepEqual(
      [...sql.matchAll(/SELECT '([^']+)'/g)].map((m) => m[1]),
      // eslint-disable-next-line security/detect-object-injection -- só os dois nomes fixos acima.
      ROL_FECHADO_POR_CONSULTA[consulta],
    );
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assert.ok(
      ler(".github/workflows/conferir-banco-da-loja.yml").includes(consulta),
    );
    assert.equal(
      ler(".github/workflows/rpc-ci.yml").split(`"${caminho}"`).length,
      3,
    );
  }
  const lote = lerCanais().provasDeObjetos.find(
    (p: { consulta: string }) => p.consulta === depois,
  );
  assert.deepEqual(lote?.versoes, ["20261683000000"]);
  assert.equal(lote?.ausenciaConfirmadaPor, antes);
});
