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

Deno.test("1676: renomear aplica o mesmo nome ao histórico e o rollback repõe a 1237", () => {
  const fn = "renomear_categoria";
  const deAntes = definicao(
    ler(
      "supabase/migrations/20261237000000_a_lojista_renomeia_e_apaga_categoria_sem_deixar_produto_orfao.sql",
    ),
    fn,
  );
  const sql = ler(`supabase/migrations/${nome}`);
  const nova = definicao(sql, fn);
  assert.equal(nova.split("AS $$")[0], deAntes.split("AS $$")[0]);
  const historico = nova.indexOf("UPDATE public.politica_devolucao_versoes");
  const vigente = nova.indexOf("UPDATE public.politica_devolucao\n");
  assert.ok(historico > 0 && historico < vigente);
  assert.match(
    nova.slice(historico, vigente),
    /public\.categoria__mesma\(e\.item, v_antigo, false\)/,
  );
  const volta = definicao(
    ler(`supabase/migrations/rollback-manual-${nome}`),
    fn,
  );
  assert.equal(volta, deAntes);
  assert.equal(hashDoCorpo(volta), "09d533dd41f1528f4462af73222773c6");
  assert.ok(
    sql.includes(hashDoCorpo(nova)),
    "pré-voo e pós-voo conhecem o corpo novo",
  );
  const legado = ler(
    "scripts/publicacao/consultas/38a-conferir-gestao-de-categorias-aplicado.sql",
  );
  assert.ok(
    legado.includes(hashDoCorpo(nova)),
    "a ficha 38a aceita a sucessora",
  );
  for (const [ficha, corpo] of [
    [fichas[0], nova],
    [fichas[1], deAntes],
  ]) {
    assert.ok(
      ler(`scripts/publicacao/consultas/${ficha}.sql`).includes(
        hashDoCorpo(corpo),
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
