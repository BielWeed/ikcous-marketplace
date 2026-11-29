import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");
import { CONSULTAS_DE_ROL_FECHADO } from "../scripts/frota/publicar-release.mjs";
const nome = "20261676000000_o_prazo_de_troca_vale_o_da_compra.sql";
const anterior = "20261658000000_o_frete_de_ida_so_volta_com_reembolso.sql";
const fichas = [
  "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado",
  "229b-antes-o-prazo-de-troca-vale-o-da-compra-base-vigente",
] as const;
const ler = (arquivo: string) =>
  Deno.readTextFileSync(new URL(`../${arquivo}`, import.meta.url)).replace(
    /\r/g,
    "",
  );

function definicao(sql: string, fn: string) {
  const inicio = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  assert.ok(inicio >= 0, `função ${fn} ausente`);
  const abre = sql.indexOf("AS $$", inicio);
  const fim = sql.indexOf("\n$$;", abre);
  assert.ok(abre > inicio && fim > abre, fn);
  return sql.slice(inicio, fim + 4);
}

const hashDoCorpo = (d: string) =>
  createHash("md5")
    .update(d.slice(d.indexOf("AS $$") + 5, -3))
    .digest("hex");

Deno.test("1676: as duas portas usam a mesma regra, conservam o contrato e voltam byte a byte", () => {
  const nomes = Array.from(
    Deno.readDirSync(new URL("../supabase/migrations", import.meta.url)),
    (a) => a.name,
  );
  const ultima = nomes
    .filter((a) => /^\d+_/.test(a) && a <= nome)
    .sort()
    .at(-1);
  assert.equal(
    ultima,
    nome,
    "falta a migration que troca a política atual pela regra do pedido",
  );
  const sql = ler(`supabase/migrations/${nome}`);
  const rb = ler(`supabase/migrations/rollback-manual-${nome}`);
  assert.equal(
    avaliarFase0({ sqlMigration: sql, sqlRollback: rb, temRollback: true })
      .recusado,
    false,
  );
  for (const fn of ["devolucao_elegibilidade", "solicitar_devolucao"]) {
    const deAntes = definicao(ler(`supabase/migrations/${anterior}`), fn);
    const nova = definicao(sql, fn);
    assert.equal(definicao(rb, fn), deAntes, fn);
    assert.equal(nova.split("AS $$")[0], deAntes.split("AS $$")[0], fn);
    assert.equal(
      nova.replace(
        "SELECT * INTO v_pol FROM public.devolucao__politica_do_pedido(v_o.created_at);",
        "SELECT * INTO v_pol FROM public.politica_devolucao WHERE id = 1;",
      ),
      deAntes,
      `${fn}: só muda a origem da política`,
    );
    assert.ok(
      ler(`scripts/publicacao/consultas/${fichas[0]}.sql`).includes(
        hashDoCorpo(nova),
      ),
    );
    assert.ok(
      ler(`scripts/publicacao/consultas/${fichas[1]}.sql`).includes(
        hashDoCorpo(deAntes),
      ),
    );
  }
});

Deno.test("1676: a publicação só segue com as fichas de rol fechado", () => {
  const workflow = ler(".github/workflows/conferir-banco-da-loja.yml");
  const registro = ler("scripts/frota/canais-de-backend.json");
  for (const ficha of fichas) {
    assert.ok(
      CONSULTAS_DE_ROL_FECHADO.has(ficha),
      `${ficha} fora do rol fechado`,
    );
    assert.ok(workflow.includes(`- ${ficha}`), ficha);
    assert.ok(registro.includes(ficha), ficha);
  }
  assert.ok(registro.includes("20261676000000"));
});
