import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");
import { CONSULTAS_DE_ROL_FECHADO } from "../scripts/frota/publicar-release.mjs";
const nome = "20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql";
const anterior = "20261676000000_o_prazo_de_troca_vale_o_da_compra.sql";
const fichas = [
  "237a-conferir-a-categoria-sem-troca-vale-a-da-compra-aplicado",
  "237b-antes-a-categoria-sem-troca-vale-a-da-compra-base-vigente",
] as const;
const ler = (arquivo: string) =>
  Deno.readTextFileSync(new URL(`../${arquivo}`, import.meta.url)).replace(
    /\r/g,
    "",
  );
const migration = () => ler(`supabase/migrations/${nome}`);
const rollback = () => ler(`supabase/migrations/rollback-manual-${nome}`);
const ficha = (n: string) => ler(`scripts/publicacao/consultas/${n}.sql`);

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

const BLOCO_DA_1676 = `    IF v_tipo = 'troca' AND cardinality(v_pol.categorias_sem_troca) > 0 THEN
      SELECT p.categoria INTO v_categoria FROM public.produtos p WHERE p.id = v_oi.product_id;`;

Deno.test("1684: sem BEGIN/COMMIT, com trava curta e rollback no par", () => {
  const sql = migration();
  assert.equal(
    avaliarFase0({
      sqlMigration: sql,
      sqlRollback: rollback(),
      temRollback: true,
    }).recusado,
    false,
  );
  assert.ok(sql.indexOf("SET LOCAL lock_timeout = '5s';") >= 0);
  assert.ok(
    sql.indexOf("SET LOCAL lock_timeout = '5s';") <
      sql.indexOf("DO $preflight_20261684000000$"),
    "a trava vem antes do pré-voo",
  );
  for (const texto of [sql, rollback()])
    assert.doesNotMatch(texto, /^\s*(BEGIN|COMMIT)\s*;/im);
  // O gatilho nasce antes do backfill: o lock dele fecha a janela de salvamento.
  assert.ok(
    sql.indexOf("CREATE OR REPLACE TRIGGER tr_produto_historico_de_categoria") <
      sql.indexOf("'-infinity'::timestamptz, NULL, 'migracao'"),
  );
  assert.ok(
    ler(`supabase/migrations/rollback-manual-destrutivo-${nome}`).includes(
      "DROP TABLE IF EXISTS public.produto_historico_categoria;",
    ),
  );
});

Deno.test("1684: solicitar_devolucao só troca o bloco da categoria e o rollback repõe a 1676 byte a byte", () => {
  const fn = "solicitar_devolucao";
  const deAntes = definicao(ler(`supabase/migrations/${anterior}`), fn);
  const nova = definicao(migration(), fn);
  assert.equal(nova.split("AS $$")[0], deAntes.split("AS $$")[0]);
  assert.ok(deAntes.includes(BLOCO_DA_1676));
  assert.ok(!nova.includes("v_categoria"), "a variável sem uso sai");
  const recusa = nova.match(
    /IF v_tipo = 'troca' AND public\.devolucao__produto_sem_troca\(v_oi\.product_id, v_o\.created_at\) THEN\n {6}RAISE EXCEPTION 'O produto % não aceita troca pela política da loja\.', COALESCE\(v_oi\.product_name, ''\)\n {8}USING ERRCODE = '22023';\n {4}END IF;/,
  );
  assert.ok(recusa, "a recusa usa a regra da compra com a mesma mensagem");
  // Tirando o bloco novo e o antigo, o resto do corpo é o mesmo.
  const semBloco = (d: string, inicio: string, fim: string) =>
    d.slice(0, d.indexOf(inicio)) + d.slice(d.indexOf(fim, d.indexOf(inicio)));
  assert.equal(
    semBloco(
      nova,
      "    -- 20261684000000:",
      "    -- Achado A: snapshot rateado",
    ),
    semBloco(
      deAntes.replace("  v_categoria text;\n", ""),
      BLOCO_DA_1676,
      "    -- Achado A: snapshot rateado",
    ),
  );
  assert.equal(definicao(rollback(), fn), deAntes);
  assert.equal(hashDoCorpo(deAntes), "9a86881fe8aebc93e6373e278f2b528b");
  assert.ok(migration().includes(hashDoCorpo(nova)), "pré/pós-voo");
  assert.ok(rollback().includes(hashDoCorpo(nova)), "pré-voo do rollback");
  assert.ok(ficha(fichas[0]).includes(hashDoCorpo(nova)));
  assert.ok(ficha(fichas[1]).includes(hashDoCorpo(deAntes)));
  // As fichas das antecessoras aceitam a sucessora (estado da árvore).
  for (const antiga of [
    "144a-conferir-o-item-que-nao-veio-pode-ser-devolvido-de-novo-aplicado",
    "157a-conferir-a-devolucao-integral-nao-perde-o-centavo-do-cupom-aplicado",
    "214a-conferir-o-frete-de-ida-so-volta-com-reembolso-aplicado",
    "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado",
  ])
    assert.ok(ficha(antiga).includes(hashDoCorpo(nova)), antiga);
  // Os marcadores da 1b seguem no corpo.
  for (const marcador of [
    "OR split_part(v_foto, '/', 1) <> v_uid::text",
    "RAISE EXCEPTION 'Fora do prazo de arrependimento a loja aceita troca ou vale-troca.' USING ERRCODE = '22023';",
  ])
    assert.equal(nova.split(marcador).length - 1, 1, marcador);
});

Deno.test("1684: renomear_categoria renomeia o histórico antes dos produtos e o rollback repõe a 1676", () => {
  const fn = "renomear_categoria";
  const deAntes = definicao(ler(`supabase/migrations/${anterior}`), fn);
  const nova = definicao(migration(), fn);
  assert.equal(nova.split("AS $$")[0], deAntes.split("AS $$")[0]);
  const historico = nova.indexOf("UPDATE public.produto_historico_categoria h");
  const categoria = nova.indexOf("UPDATE public.categorias SET nome = v_novo");
  const produtos = nova.indexOf("UPDATE public.produtos\n");
  assert.ok(categoria > 0 && categoria < historico && historico < produtos);
  assert.match(
    nova.slice(historico, produtos),
    /WHERE public\.categoria__mesma\(h\.categoria, v_antigo, false\);/,
  );
  // Fora o bloco do histórico, o corpo é o da 1676.
  const inicio = nova.indexOf("  -- 20261684000000:");
  const fim = nova.indexOf("  -- (b) os produtos.");
  assert.equal(nova.slice(0, inicio) + nova.slice(fim), deAntes);
  const volta = definicao(rollback(), fn);
  assert.equal(volta, deAntes);
  assert.equal(hashDoCorpo(volta), "e2cc9517f780b372243ccefe4474ed79");
  assert.ok(migration().includes(hashDoCorpo(nova)));
  for (const n of [
    fichas[0],
    "38a-conferir-gestao-de-categorias-aplicado",
    "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado",
  ])
    assert.ok(ficha(n).includes(hashDoCorpo(nova)), n);
});

Deno.test("1684: as funções novas são privadas, de search_path vazio, e as fichas conhecem o corpo", () => {
  const sql = migration();
  for (const [fn, assinatura] of [
    ["devolucao__produto_sem_troca", "(uuid, timestamptz)"],
    ["registrar_historico_de_categoria", "()"],
  ]) {
    const d = definicao(sql, fn);
    assert.match(
      d.split("AS $$")[0],
      /SECURITY DEFINER\nSET search_path = ''\n$/,
    );
    assert.ok(
      sql.includes(
        `REVOKE ALL ON FUNCTION public.${fn}${assinatura} FROM PUBLIC, anon, authenticated, service_role;`,
      ),
      fn,
    );
    assert.ok(sql.includes(hashDoCorpo(d)), `${fn}: pré/pós-voo`);
    assert.ok(ficha(fichas[0]).includes(hashDoCorpo(d)), `${fn}: 237a`);
    assert.ok(rollback().includes(`DROP FUNCTION IF EXISTS public.${fn}`), fn);
  }
  // A tabela é privada: RLS, nenhum grant, nenhuma política.
  assert.ok(
    sql.includes(
      "REVOKE ALL ON TABLE public.produto_historico_categoria FROM PUBLIC, anon, authenticated, service_role;",
    ),
  );
  assert.doesNotMatch(sql, /CREATE POLICY|GRANT (SELECT|INSERT|ALL)/);
  // Nada novo cita o admin atual: a migration fica fora de POSTERIORES_A_97 (renomear_categoria já o citava na 1237).
  for (const fn of [
    "devolucao__produto_sem_troca",
    "registrar_historico_de_categoria",
  ])
    assert.doesNotMatch(definicao(sql, fn), /(is|rls)_admin_atual/i, fn);
});

Deno.test("1684: a publicação só segue com as fichas de rol fechado e as provas antigas a desfazem antes da 1676", () => {
  const workflow = ler(".github/workflows/conferir-banco-da-loja.yml");
  const registro = ler("scripts/frota/canais-de-backend.json");
  const rpc = ler(".github/workflows/rpc-ci.yml");
  for (const f of fichas) {
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(f), `${f} fora do rol fechado`);
    assert.ok(workflow.includes(`- ${f}`), f);
    assert.ok(registro.includes(f), f);
    assert.ok(rpc.includes(`scripts/publicacao/consultas/${f}.sql`), f);
  }
  const canais = JSON.parse(registro);
  const lote = canais.provasDeObjetos.find(
    (l: { consulta: string }) => l.consulta === fichas[0],
  );
  assert.deepEqual(lote?.versoes, ["20261684000000"]);
  assert.equal(lote?.ausenciaConfirmadaPor, fichas[1]);
  assert.ok(
    rpc.includes(
      "run: node tests/banco/rodar-isolado.cjs tests/banco/a-categoria-sem-troca-vale-a-da-compra-viva.cjs",
    ),
  );
  const posterior = "a-categoria-sem-troca-vale-a-da-compra-posterior.cjs";
  for (const arquivo of [
    "tests/banco/o-prazo-de-troca-posterior.cjs",
    "tests/banco/sucessoras-da-99.cjs",
    "tests/banco/estoque-do-painel-portao-viva.cjs",
  ])
    assert.ok(ler(arquivo).includes(posterior), arquivo);
});
