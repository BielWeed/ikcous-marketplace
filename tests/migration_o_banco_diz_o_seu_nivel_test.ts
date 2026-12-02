// @ts-nocheck
// O BANCO DIZ O SEU NIVEL — prova offline do par 20261694000000 + rollback.
// O COMPORTAMENTO (maior numero do ledger, linha torta ignorada, NULL sem linha, anon executa e nao escreve, PUBLIC e service_role nao,
// SECURITY DEFINER le o ledger que o papel de fora nao le, search_path vazio, reaplicar, rollback, pre-voo, fichas 247a/247b e mutantes)
// e' provado em tests/banco/o-banco-diz-o-seu-nivel-viva.cjs. Aqui fica o que se prova so lendo o texto.
//
// Riscos: funcao aberta ao visitante (so UM numero, so leitura, nada de escrita); SECURITY DEFINER sem search_path vazio (desvio por
// operador sombra); PUBLIC com EXECUTE; migration que apaga ou reescreve algo (tem de ser ADITIVA); BEGIN/COMMIT de nivel superior;
// rollback que derruba funcao alheia; fichas, canais, workflows e tipos fora do lugar.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const DIR = new URL("../", import.meta.url);
const VERSAO = "20261694000000";
const NOME = `${VERSAO}_o_banco_diz_o_seu_nivel.sql`;
const ler = (n) =>
  Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR)).replace(
    /\r\n/g,
    "\n",
  );
const lerRepo = (rel) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const migration = ler(NOME);
const rollback = ler(`rollback-manual-${NOME}`);
const limpo = (s) => removerRuido(s).replace(/\s+/g, " ");
const md5 = (s) => createHash("md5").update(s).digest("hex");
const A = "247a-conferir-o-banco-diz-o-seu-nivel-aplicado";
const B = "247b-antes-o-banco-diz-o-seu-nivel-ausente";
const PROVA = "tests/banco/o-banco-diz-o-seu-nivel-viva.cjs";

/** O corpo (entre as aspas de dolar) da UNICA funcao nivel_do_banco do arquivo. */
function corpo(sql) {
  // no comeco da linha: o cabecalho da migration (comentario) tambem cita o nome
  const marca = "\nCREATE OR REPLACE FUNCTION public.nivel_do_banco(";
  assert.equal(sql.split(marca).length - 1, 1, "uma definicao");
  const ini = sql.indexOf(marca) + 1;
  const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini));
  const abre = ini + m.index + m[0].length;
  return sql.slice(abre, sql.indexOf(m[1], abre));
}
const MD5 = md5(corpo(migration));
const semComentario = (sql) =>
  sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");

Deno.test("1694: avaliarFase0 nao recusa o par migration+rollback", () => {
  const res = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assert.equal(
    res.recusado,
    false,
    `motivos: ${(res.motivos || []).join("; ")}`,
  );
});

Deno.test("1694: nenhum arquivo do par abre ou fecha transacao de nivel superior; os dois tem lock_timeout", () => {
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(migration)).achados,
    [],
  );
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(rollback)).achados,
    [],
  );
  for (const sql of [migration, rollback])
    assert.ok(sql.includes("SET LOCAL lock_timeout = '5s';"));
});

Deno.test("1694: a funcao e' so leitura, STABLE, SECURITY DEFINER, search_path vazio, sem argumento, devolve bigint e le SO o ledger", () => {
  const f = semComentario(migration);
  const cabecalho =
    /CREATE OR REPLACE FUNCTION public\.nivel_do_banco\(\)([\s\S]*?)AS \$nivel\$/.exec(
      f,
    )[1];
  assert.match(cabecalho, /RETURNS bigint/);
  assert.match(cabecalho, /LANGUAGE plpgsql/);
  assert.match(cabecalho, /\bSTABLE\b/);
  assert.doesNotMatch(cabecalho, /\b(VOLATILE|IMMUTABLE)\b/);
  assert.match(cabecalho, /SECURITY DEFINER/);
  assert.match(cabecalho, /SET search_path TO ''/);
  // O corpo: um SELECT do maior numero do ledger, so linha de 14 digitos, nenhum nome sem esquema.
  // (removerRuido apaga o texto entre aspas; aqui a regex do filtro e' o que importa, entao so se tiram os comentarios `--`)
  const c = corpo(migration)
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  assert.equal(
    c,
    "BEGIN RETURN ( SELECT max(m.version)::bigint FROM supabase_migrations.schema_migrations m WHERE m.version ~ '^[0-9]{14}$' ); END;",
  );
  assert.doesNotMatch(
    c,
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|PERFORM|EXECUTE|NOTIFY|set_config)\b/i,
  );
  // Nada devolve linha nem nome do ledger.
  assert.doesNotMatch(
    c,
    /\bversion,|\bname\b|\bstatements\b|string_agg|array_agg/i,
  );
});

Deno.test("1694: o md5 citado nos arquivos e' o do corpo REAL, e a ficha e o rollback citam o mesmo", () => {
  assert.match(MD5, /^[0-9a-f]{32}$/);
  assert.equal(migration.split(`'${MD5}'`).length - 1, 2, "pre-voo e pos-voo");
  assert.ok(migration.includes(`-- esperado: ${MD5}.`));
  assert.ok(rollback.includes(`'${MD5}'`));
  for (const sql of [
    lerRepo(`scripts/publicacao/consultas/${A}.sql`),
    lerRepo(`scripts/publicacao/consultas/${B}.sql`),
    lerRepo("scripts/frota/canais-de-backend.json"),
  ])
    assert.ok(sql.includes(MD5), "um arquivo de publicacao cita outro md5");
});

Deno.test("1694: privilegios: REVOKE de todos e GRANT SO a anon e authenticated (nunca PUBLIC nem service_role); pos-voo confere", () => {
  const f = limpo(migration);
  assert.ok(
    f.includes(
      "REVOKE ALL ON FUNCTION public.nivel_do_banco() FROM PUBLIC, anon, authenticated, service_role;",
    ),
  );
  assert.ok(
    f.includes(
      "GRANT EXECUTE ON FUNCTION public.nivel_do_banco() TO anon, authenticated;",
    ),
  );
  assert.equal(f.split("GRANT ").length - 1, 1, "um unico GRANT");
  assert.ok(f.indexOf("REVOKE ALL") < f.indexOf("GRANT EXECUTE"));
  for (const marca of [
    "g.grantee = 0",
    "has_function_privilege('anon', v_oid, 'EXECUTE')",
    "has_function_privilege('authenticated', v_oid, 'EXECUTE')",
    "has_function_privilege('service_role', v_oid, 'EXECUTE')",
    "B2_POSTFLIGHT_FAILED",
    "PERFORM public.nivel_do_banco();",
  ])
    assert.ok(migration.includes(marca), `o pos-voo nao tem ${marca}`);
});

Deno.test("1694: so aditiva: uma funcao nova; sem DROP, ALTER, DELETE, TRUNCATE, INSERT nem UPDATE; pre-voo antes da funcao e pos-voo depois", () => {
  const codigo = semComentario(migration);
  assert.doesNotMatch(
    limpo(migration),
    /\b(DROP|ALTER|TRUNCATE|INSERT INTO|DELETE FROM|UPDATE )\b/i,
  );
  assert.equal(codigo.split("CREATE OR REPLACE FUNCTION").length - 1, 1);
  assert.equal(codigo.split("CREATE ").length - 1, 1, "nada alem da funcao");
  const pre = codigo.indexOf("$preflight_20261694$");
  const fn = codigo.indexOf(
    "CREATE OR REPLACE FUNCTION public.nivel_do_banco(",
  );
  const pos = codigo.indexOf("$posvoo_20261694$");
  assert.ok(pre >= 0 && pre < fn && fn < pos, "pre-voo -> funcao -> pos-voo");
  for (const marca of [
    "B1_BASELINE_DIVERGENT: supabase_migrations.schema_migrations ausente",
    "format_type(a.atttypid, a.atttypmod) = 'text'",
    "NOTIFY pgrst, 'reload schema';",
  ])
    assert.ok(migration.includes(marca), `falta ${marca}`);
});

Deno.test("1694: o rollback so derruba esta funcao, recusa corpo alheio ou sobrecarga e confere que sumiu", () => {
  const f = limpo(rollback);
  assert.equal(f.split("DROP FUNCTION IF EXISTS").length - 1, 1);
  assert.ok(f.includes("DROP FUNCTION IF EXISTS public.nivel_do_banco();"));
  assert.doesNotMatch(
    f,
    /\b(ALTER|TRUNCATE|DELETE FROM|INSERT INTO|UPDATE |CASCADE)\b/i,
  );
  // (o cabecalho em comentario tambem cita DROP FUNCTION: ancora no comeco da linha)
  const drop = rollback.indexOf(
    "\nDROP FUNCTION IF EXISTS public.nivel_do_banco();",
  );
  assert.ok(drop > 0);
  assert.ok(
    rollback.indexOf("DO $preflight_rollback_20261694$") < drop &&
      drop < rollback.indexOf("DO $posvoo_rollback_20261694$"),
  );
  assert.ok(rollback.includes("B1_BASELINE_DIVERGENT"));
  assert.ok(rollback.includes("B2_POSTFLIGHT_FAILED"));
});

Deno.test("1694: scripts/db-apply.cjs tem entrada para a funcao, e cada marcador aparece o numero de vezes declarado", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(NOME);
  assert.ok(entrada, "sem entrada em VERIFICACOES o apply nao confere o corpo");
  assert.deepEqual(
    entrada.map((e) => e.funcao),
    ["nivel_do_banco"],
  );
  for (const m of entrada[0].esperado)
    assert.equal(
      corpo(migration).split(m.texto).length - 1,
      m.vezes,
      `marcador ${m.texto}`,
    );
});

Deno.test("1694: publicacao: lote de apply normal 247a/247b, rol fechado de 5 linhas, so catalogo, registrado nos workflows, na liberacao e na lista de rol fechado", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) => p.versoes.includes(VERSAO));
  assert.equal(lote.length, 1, "UM lote para a 20261694000000");
  assert.deepEqual(lote[0].versoes, [VERSAO]);
  assert.equal(lote[0].consulta, A);
  assert.equal(lote[0].ausenciaConfirmadaPor, B);
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  const a = lerRepo(`scripts/publicacao/consultas/${A}.sql`);
  const b = lerRepo(`scripts/publicacao/consultas/${B}.sql`);
  for (const sql of [a, b]) {
    assert.doesNotMatch(
      limpo(sql),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.ok(sql.includes("md5(replace(p.prosrc, chr(13), ''))"));
    // nenhuma le linha do ledger nem chama a funcao
    assert.doesNotMatch(
      limpo(sql),
      /FROM supabase_migrations\.schema_migrations/i,
    );
    assert.doesNotMatch(limpo(sql), /\bnivel_do_banco\(\)\s*(AS|,|FROM)/i);
    assert.doesNotMatch(limpo(sql), /SELECT public\.nivel_do_banco/i);
  }
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const [nome, sql] of [
    [A, a],
    [B, b],
  ]) {
    const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome);
    assert.equal(rol.length, 5, `${nome}: rol fechado de 5 linhas`);
    for (const item of rol)
      assert.ok(sql.includes(`'${item}'`), `${nome}: falta a linha ${item}`);
  }
  for (const wf of [
    ".github/workflows/conferir-banco-da-loja.yml",
    ".github/workflows/rpc-ci.yml",
  ])
    for (const nome of [A, B])
      assert.ok(lerRepo(wf).includes(nome), `${wf} nao registra ${nome}`);
  // rpc-ci: as duas listas de gatilho (pull_request e push) citam as duas fichas, e a prova viva tem UM passo.
  const rpc = lerRepo(".github/workflows/rpc-ci.yml");
  for (const nome of [A, B])
    assert.equal(
      rpc.split(`consultas/${nome}.sql`).length - 1,
      2,
      `${nome} nas duas listas de gatilho`,
    );
  assert.equal(
    rpc.split(PROVA).length - 1,
    1,
    "a prova tem UM passo no rpc-ci",
  );
  const liberacao = lerRepo("scripts/frota/publicar-release.mjs");
  assert.ok(liberacao.includes(`"${A}"`) && liberacao.includes(`"${B}"`));
  const viva = lerRepo(PROVA);
  for (const marca of [`"${A}"`, `"${B}"`, "MUTANTE_NIVEL"])
    assert.ok(viva.includes(marca), `a prova viva nao tem ${marca}`);
});

Deno.test("1694: a porta do visitante esta declarada (leitura, SECURITY DEFINER, anon e authenticated) e o tipo do front existe", () => {
  const portas = JSON.parse(
    lerRepo("tests/banco/portas-do-visitante-permitidas.json"),
  );
  const entradas = portas.portas
    ? portas.portas
    : Object.values(portas).find((v) => Array.isArray(v) && v[0]?.funcao);
  const porta = entradas.filter((p) => p.funcao === "public.nivel_do_banco()");
  assert.equal(porta.length, 1);
  assert.deepEqual(porta[0].executa, ["anon", "authenticated"]);
  assert.equal(porta[0].tipo, "leitura");
  assert.equal(porta[0].secdef, true);
  assert.match(
    lerRepo("src/types/database.types.ts"),
    /nivel_do_banco: \{ Args: never; Returns: number \};/,
  );
});

Deno.test("1694: o db-ci provisiona COM o ledger (o pre-voo o exige) e o molde do instalador da loja nova, SEM", () => {
  const dbci = lerRepo(".github/workflows/db-ci.yml");
  assert.equal(
    dbci.split(
      "run: node scripts/ci/banco/provisionar-efemero.cjs --com-ledger",
    ).length - 1,
    1,
    "o db-ci tem de passar --com-ledger ao provisionador",
  );
  assert.doesNotMatch(
    dbci,
    /run: node scripts\/ci\/banco\/provisionar-efemero\.cjs\s*$/m,
    "nenhum passo do db-ci provisiona sem o ledger",
  );
  const prov = lerRepo("scripts/ci/banco/provisionar-efemero.cjs");
  assert.ok(prov.includes('process.argv.slice(2).includes("--com-ledger")'));
  // o DDL e' o mesmo de tests/banco/provisionar.cjs (a prova viva do rpc-ci)
  const ddl = "version text PRIMARY KEY, statements text[], name text";
  assert.ok(prov.includes(ddl));
  assert.ok(lerRepo("tests/banco/provisionar.cjs").includes(ddl));
  assert.ok(
    prov.includes(
      "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations",
    ),
  );
  // o instalador da loja nova chama o provisionador SEM a flag e afirma que o molde nao tem ledger
  const inst = lerRepo("tests/banco/instalador-nova-loja-viva.cjs");
  assert.ok(!inst.includes("--com-ledger"));
  assert.ok(inst.includes("sem_ledger: true"));
});
