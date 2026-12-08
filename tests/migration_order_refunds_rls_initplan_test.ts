// @ts-nocheck
/* eslint-disable security/detect-object-injection -- Todas as chaves indexadas (A262, B262) sao constantes literais fechadas deste teste. */
// ORDER_REFUNDS RLS INITPLAN (Escala 300 — T48-01, 03/12/2026):
// prova offline da migration 20261709000000_order_refunds_rls_initplan.sql, do rollback-manual,
// das consultas 262a/262b (rol fechado), da prova viva no rpc-ci e do registro no portao.
//
// Escopo estrito (T48-01):
//   - Fecha a ultima policy RLS viva do schema public com auth.uid() nu:
//       ALTER POLICY order_refunds_cliente_le ON public.order_refunds
//         USING (order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = (SELECT auth.uid())));
//   - Preserva nome, comando (SELECT), permissividade e papel (authenticated), sem DROP POLICY (zero janela sem policy);
//   - ZERO alteracao em order_refunds_admin_all, RPCs, tabelas, colunas, GRANT/REVOKE ou dados;
//   - lock_timeout = '5s' e statement_timeout = '30s', sem BEGIN/COMMIT de topo, pre-voo e pos-voo fail-closed PG 17;
//   - NAO marca aplicarSozinho: true em canais-de-backend.json (publicar-release.mjs recusa ALTER POLICY em aplicarSozinho);
//   - rollback-manual restaura user_id = auth.uid() com lock_timeout 5s, pre-voo/pos-voo fail-closed e sem DROP POLICY;
//   - prova viva PG 17 em tests/banco/order-refunds-rls-initplan-viva.cjs ligada ao job bloqueante contrato-dinheiro do rpc-ci.yml.
import { createRequire } from "node:module";
import { fromFileUrl } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");
const {
  contarStatements,
  listarConsultas,
  ROL_FECHADO_POR_CONSULTA,
  veredictoDaConsulta,
} = require("../scripts/publicacao/conferir-banco.cjs");

const DIR = fromFileUrl(new URL(".", import.meta.url));
const RAIZ = `${DIR}..`;
const VERSAO = "20261709000000";
const NOME = `${VERSAO}_order_refunds_rls_initplan.sql`;
const ROLLBACK_NOME = `rollback-manual-${NOME}`;
const A262 = "262a-conferir-order-refunds-rls-initplan-aplicado";
const B262 = "262b-antes-order-refunds-rls-initplan-base-vigente";
const PROVA_VIVA = "tests/banco/order-refunds-rls-initplan-viva.cjs";

const lerBruto = (rel) => Deno.readTextFileSync(`${RAIZ}/${rel}`);
const ler = (rel) => lerBruto(rel).replace(/\r/g, "");
const norm = (s) => s.replace(/\s+/g, " ").trim();
const codigo = (s) => norm(removerRuido(s));
const sqlSemComentarios = (s) =>
  norm(
    s
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n"),
  );

// Expressao canonica PG 17 de pg_get_expr(polqual, polrelid) sob search_path = pg_catalog.
const QUAL_ANTES_PG17 =
  "(order_id IN ( SELECT marketplace_orders.id\n   FROM public.marketplace_orders\n  WHERE (marketplace_orders.user_id = auth.uid())))";
const QUAL_DEPOIS_PG17 =
  "(order_id IN ( SELECT marketplace_orders.id\n   FROM public.marketplace_orders\n  WHERE (marketplace_orders.user_id = ( SELECT auth.uid() AS uid))))";

// Forma compactada (sem 'public.' e sem espacos) usada pelas consultas 262a/262b, imune ao search_path da sessao.
const QUAL_ANTES_COMPACTO =
  "(order_idIN(SELECTmarketplace_orders.idFROMmarketplace_ordersWHERE(marketplace_orders.user_id=auth.uid())))";
const QUAL_DEPOIS_COMPACTO =
  "(order_idIN(SELECTmarketplace_orders.idFROMmarketplace_ordersWHERE(marketplace_orders.user_id=(SELECTauth.uid()ASuid))))";

const DDL_MIGRATION =
  "ALTER POLICY order_refunds_cliente_le ON public.order_refunds USING (order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = (SELECT auth.uid())));";
const DDL_ROLLBACK =
  "ALTER POLICY order_refunds_cliente_le ON public.order_refunds USING (order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = auth.uid()));";

Deno.test("1709: arquivos existem em LF puro (sem CR) no caminho canonico do repositorio", () => {
  for (const rel of [
    `supabase/migrations/${NOME}`,
    `supabase/migrations/${ROLLBACK_NOME}`,
    `scripts/publicacao/consultas/${A262}.sql`,
    `scripts/publicacao/consultas/${B262}.sql`,
    PROVA_VIVA,
  ]) {
    const bruto = lerBruto(rel);
    assert(bruto.length > 0, `${rel} vazio`);
    assert(!bruto.includes("\r"), `${rel} contem CRLF (CR_COUNT > 0)`);
  }
});

Deno.test("1709: avaliarFase0 aprova o par migration + rollback e recusa mutantes com BEGIN/COMMIT de topo", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const ok = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assertEquals(ok.recusado, false, `motivos: ${(ok.motivos || []).join("; ")}`);

  const mutMig = avaliarFase0({
    sqlMigration: `BEGIN;\n${migration}\nCOMMIT;\n`,
    sqlRollback: rollback,
    temRollback: true,
  });
  assertEquals(
    mutMig.recusado,
    true,
    "Fase 0 deveria recusar BEGIN/COMMIT na migration",
  );
  const mutRb = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: `BEGIN;\n${rollback}\nCOMMIT;\n`,
    temRollback: true,
  });
  assertEquals(
    mutRb.recusado,
    true,
    "Fase 0 deveria recusar BEGIN/COMMIT no rollback",
  );
});

Deno.test("1709: sem controle de transacao de topo; lock_timeout 5s e statement_timeout 30s antes dos blocos DO nos dois arquivos", () => {
  for (const [rotulo, rel, bloco] of [
    ["migration", `supabase/migrations/${NOME}`, `DO $preflight_${VERSAO}$`],
    [
      "rollback",
      `supabase/migrations/${ROLLBACK_NOME}`,
      `DO $preflight_rollback_${VERSAO}$`,
    ],
  ]) {
    const sql = ler(rel);
    assertEquals(
      detectarTransacaoExplicita(removerRuido(sql)).achados,
      [],
      `${rotulo} contem controle de transacao de nivel superior`,
    );
    const iLock = sql.indexOf("SET LOCAL lock_timeout = '5s';");
    const iStmt = sql.indexOf("SET LOCAL statement_timeout = '30s';");
    const iPre = sql.indexOf(bloco);
    assert(iLock > 0, `${rotulo}: falta SET LOCAL lock_timeout = '5s';`);
    assert(iStmt > 0, `${rotulo}: falta SET LOCAL statement_timeout = '30s';`);
    assert(iPre > 0, `${rotulo}: falta ${bloco}`);
    assert(iLock < iPre, `${rotulo}: lock_timeout deve vir antes do pre-voo`);
    assert(
      iStmt < iPre,
      `${rotulo}: statement_timeout deve vir antes do pre-voo`,
    );
  }
});

Deno.test("1709: migration executa exatamente 1 ALTER POLICY em order_refunds_cliente_le (sem DROP POLICY, sem janela sem policy, sem tocar outras policies/tabelas/ACL/dados)", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const c = codigo(migration);

  assertEquals(c.split("ALTER POLICY").length - 1, 1);
  assert(
    !/\b(DROP\s+POLICY|CREATE\s+POLICY|DROP\s+|CREATE\s+TABLE|CREATE\s+INDEX|CREATE\s+OR\s+REPLACE|CREATE\s+FUNCTION|ALTER\s+TABLE|INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|GRANT\s+|REVOKE\s+|CASCADE)\b/i.test(
      c,
    ),
    "migration T48-01 deve fazer exclusivamente ALTER POLICY order_refunds_cliente_le (sem DROP POLICY, sem DML, sem ACL)",
  );
  assert(
    !c.includes("order_refunds_admin_all"),
    "migration nao pode tocar order_refunds_admin_all",
  );

  const semComentarios = sqlSemComentarios(migration);
  assertStringIncludes(
    semComentarios,
    DDL_MIGRATION,
    "DDL exata de ALTER POLICY divergente na migration",
  );

  const iPre = migration.indexOf(`DO $preflight_${VERSAO}$`);
  const iAlter = migration.indexOf(
    "\nALTER POLICY order_refunds_cliente_le ON public.order_refunds",
  );
  const iPos = migration.indexOf(`DO $posvoo_${VERSAO}$`);
  assert(
    iPre > 0 && iPre < iAlter && iAlter < iPos,
    "ordem obrigatoria: pre-voo -> ALTER POLICY -> pos-voo",
  );
});

Deno.test("1709: pre-voo e pos-voo da migration e do rollback sao fail-closed PG 17 (B1_BASELINE_DIVERGENT / B2_POSVOO_DIVERGENTE) com search_path salvo/restaurado", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);

  const extrairBloco = (sql, tag) => {
    const ini = sql.indexOf(`DO ${tag}`);
    const fim = sql.indexOf(`END ${tag};`, ini);
    assert(ini >= 0 && fim > ini, `bloco ${tag} ausente`);
    return sql.slice(ini, fim);
  };

  const preMig = extrairBloco(migration, `$preflight_${VERSAO}$`);
  const posMig = extrairBloco(migration, `$posvoo_${VERSAO}$`);
  const preRb = extrairBloco(rollback, `$preflight_rollback_${VERSAO}$`);
  const posRb = extrairBloco(rollback, `$posvoo_rollback_${VERSAO}$`);

  assertStringIncludes(preMig, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(posMig, "B2_POSVOO_DIVERGENTE");
  assertStringIncludes(preRb, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(posRb, "B2_POSVOO_DIVERGENTE");

  for (const [rotulo, bloco] of [
    ["pre-voo migration", preMig],
    ["pos-voo migration", posMig],
    ["pre-voo rollback", preRb],
    ["pos-voo rollback", posRb],
  ]) {
    assertStringIncludes(
      bloco,
      "set_config('search_path', 'pg_catalog', true)",
      `${rotulo}: deve fixar search_path local em pg_catalog antes de pg_get_expr`,
    );
    assertStringIncludes(
      bloco,
      "set_config('search_path', v_caminho, true)",
      `${rotulo}: deve restaurar search_path ao sair`,
    );
    assertStringIncludes(bloco, "pg_get_expr(p.polqual, p.polrelid)");
    assertStringIncludes(bloco, "order_refunds_cliente_le");
    assertStringIncludes(bloco, "authenticated");
    assertStringIncludes(bloco, "polpermissive");
    assertStringIncludes(bloco, "polwithcheck");
  }

  // Pre-voos aceitam ambos os estados (idempotencia); pos-voos exigem o estado alvo exato.
  assertStringIncludes(preMig, QUAL_ANTES_PG17);
  assertStringIncludes(preMig, QUAL_DEPOIS_PG17);
  assertStringIncludes(posMig, QUAL_DEPOIS_PG17);
  assertStringIncludes(preRb, QUAL_DEPOIS_PG17);
  assertStringIncludes(preRb, QUAL_ANTES_PG17);
  assertStringIncludes(posRb, QUAL_ANTES_PG17);
});

Deno.test("1709: rollback-manual restaura exatamente user_id = auth.uid() sem DROP POLICY nem DML e documenta limpeza do ledger via aplicar-migrations.yml", () => {
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const c = codigo(rollback);

  assertEquals(c.split("ALTER POLICY").length - 1, 1);
  assert(
    !/\b(DROP\s+POLICY|CREATE\s+POLICY|DROP\s+|CREATE\s+|ALTER\s+TABLE|INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|GRANT\s+|REVOKE\s+|CASCADE)\b/i.test(
      c,
    ),
    "rollback deve fazer exclusivamente ALTER POLICY order_refunds_cliente_le (sem DROP POLICY, sem DML)",
  );
  assertStringIncludes(
    sqlSemComentarios(rollback),
    DDL_ROLLBACK,
    "DDL exata de restauracao ausente no rollback",
  );

  const iPre = rollback.indexOf(`DO $preflight_rollback_${VERSAO}$`);
  const iAlter = rollback.indexOf(
    "\nALTER POLICY order_refunds_cliente_le ON public.order_refunds",
  );
  const iPos = rollback.indexOf(`DO $posvoo_rollback_${VERSAO}$`);
  assert(
    iPre > 0 && iPre < iAlter && iAlter < iPos,
    "rollback deve seguir pre-voo -> ALTER POLICY -> pos-voo",
  );
  assertStringIncludes(rollback, "supabase_migrations.schema_migrations");
  assertStringIncludes(rollback, "aplicar-migrations.yml");
});

Deno.test("1709: consultas 262a (5 linhas) e 262b (5 linhas) — rol fechado, 1 statement, somente catalogo, sem leitura de linhas de usuario nem schema_migrations", () => {
  const consultasDisco = listarConsultas();
  assert(consultasDisco.includes(A262), `falta ${A262}`);
  assert(consultasDisco.includes(B262), `falta ${B262}`);

  const rolA = ROL_FECHADO_POR_CONSULTA[A262];
  const rolB = ROL_FECHADO_POR_CONSULTA[B262];
  assertEquals(
    rolA?.length,
    5,
    "262a deve ter 5 linhas no rol fechado (controle, RLS order_refunds, metadados policy, USING InitPlan, zero auth.uid nu em public)",
  );
  assertEquals(
    rolB?.length,
    5,
    "262b deve ter 5 linhas no rol fechado (controle, tabela/RLS/colunas, metadados policy, USING vigente pre-1709, exatamente 2 policies conhecidas)",
  );

  for (const [nome, rol] of [
    [A262, rolA],
    [B262, rolB],
  ]) {
    const sql = ler(`scripts/publicacao/consultas/${nome}.sql`);
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    assertEquals(contarStatements(sql), 1, `${nome}: exatamente 1 statement`);

    const rotulos = [...sql.matchAll(/SELECT '([^']+)', '(?:sim|nao)'/g)].map(
      (m) => m[1],
    );
    assertEquals(
      rotulos.sort(),
      [...rol].sort(),
      `${nome}: rotulos do SQL != ROL_FECHADO_POR_CONSULTA`,
    );

    const estrutura = sql
      .replace(/--.*$/gm, "")
      .replace(/'(?:[^']|'')*'/g, "''");
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      `${nome}: consulta deve ser estritamente somente leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?(order_refunds|marketplace_orders)\b/i.test(
        estrutura,
      ),
      `${nome}: consulta nao pode ler linhas de tabela de usuario (somente catalogo)`,
    );
    assert(
      !/\bFROM\s+supabase_migrations\.schema_migrations\b/i.test(estrutura),
      `${nome}: consulta de objeto nao pode ler linhas de supabase_migrations.schema_migrations (42501 sob authenticated e vazio no efemero)`,
    );

    const linhas = rol.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const vOk = veredictoDaConsulta({
      consulta: nome,
      ref: "aaaaaaaaaaaaaaaaaaaa",
      linhas,
    });
    assertStringIncludes(vOk, "ok_false=0 ok_nao_booleano=0 rol=ok");
    const vIncompleto = veredictoDaConsulta({
      consulta: nome,
      ref: "aaaaaaaaaaaaaaaaaaaa",
      linhas: linhas.slice(1),
    });
    assertStringIncludes(vIncompleto, "rol=invalido");
    const vFalha = veredictoDaConsulta({
      consulta: nome,
      ref: "aaaaaaaaaaaaaaaaaaaa",
      linhas: [{ ...linhas[0], vivo: "nao", ok: false }, ...linhas.slice(1)],
    });
    assertStringIncludes(vFalha, "ok_false=1 ok_nao_booleano=0 rol=ok");
  }

  const sqlA = ler(`scripts/publicacao/consultas/${A262}.sql`);
  const sqlB = ler(`scripts/publicacao/consultas/${B262}.sql`);
  assertStringIncludes(sqlA, QUAL_DEPOIS_COMPACTO);
  assertStringIncludes(sqlB, QUAL_ANTES_COMPACTO);
  assertStringIncludes(sqlA, "pg_policy");
  assertStringIncludes(sqlB, "pg_policy");
  assertStringIncludes(sqlA, "COALESCE(vivo = esperado, false) AS ok");
  assertStringIncludes(sqlB, "COALESCE(vivo = esperado, false) AS ok");
});

Deno.test("1709: prova viva PG 17 cobre (a)-(f) (incluindo isolamento cliente A/B, InitPlan no EXPLAIN, zero auth.uid nu, lock_timeout 55P03) e esta ligada no rpc-ci.yml e no LEIA-ME", () => {
  const viva = ler(PROVA_VIVA);
  assertStringIncludes(viva, `const NOME = "${NOME}";`);
  assertStringIncludes(viva, `const A262 = "${A262}";`);
  assertStringIncludes(viva, `const B262 = "${B262}";`);
  assertStringIncludes(viva, '"/prova_order_refunds_rls_initplan_viva"');
  assertStringIncludes(viva, "lerDatabaseUrlEfemera");
  assertStringIncludes(viva, "ROL_FECHADO_POR_CONSULTA");
  assertStringIncludes(viva, "estruturaDoRolFechado");
  assertStringIncludes(viva, "SAVEPOINT recusa1709");
  assertStringIncludes(viva, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(viva, "B2_POSVOO_DIVERGENTE");
  assertStringIncludes(viva, 'replace(/\\n/g, "\\r\\n")');
  assertStringIncludes(viva, "EXPLAIN (COSTS OFF)");
  assertStringIncludes(viva, "InitPlan");
  assertStringIncludes(viva, "55P03");
  assertStringIncludes(viva, "order_refunds_cliente_le");
  assertStringIncludes(viva, "order_refunds_admin_all");

  const rpc = ler(".github/workflows/rpc-ci.yml");
  const passo = `run: node tests/banco/rodar-isolado.cjs ${PROVA_VIVA}`;
  assertEquals(
    rpc.split(passo).length - 1,
    1,
    "prova viva deve estar registrada exatamente 1 vez no rpc-ci.yml",
  );
  assert(
    rpc.indexOf(passo) > rpc.indexOf("\n  contrato-dinheiro:") &&
      rpc.indexOf(passo) < rpc.indexOf("\n  provas-informacionais:"),
    "prova viva deve rodar no job bloqueante contrato-dinheiro",
  );

  const leiaMe = ler("tests/banco/LEIA-ME.md");
  assertStringIncludes(leiaMe, "order-refunds-rls-initplan-viva.cjs");
});

Deno.test("1709: registrada em provasDeObjetos SEM aplicarSozinho (travaDeTextoDoLote recusa ALTER POLICY), CONSULTAS_DE_ROL_FECHADO, menu, rpc-ci e nivel exigido", async () => {
  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes(VERSAO),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, [VERSAO]);
  assertEquals(lotes[0].consulta, A262);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B262);
  assert(
    !("backfillLedger" in lotes[0]) &&
      !("nuncaAplicar" in lotes[0]) &&
      !("soNosRefs" in lotes[0]) &&
      !("aplicarSozinho" in lotes[0]),
    "lote de apply normal sem aplicarSozinho nem flags proibidas",
  );

  const { CONSULTAS_DE_ROL_FECHADO, travaDeTextoDoLote } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );

  // Guarda provada: publicar-release.mjs recusa esta migration se alguem tentar aplicarSozinho: true.
  const recusaAuto = travaDeTextoDoLote([
    { arquivo: NOME, sql: ler(`supabase/migrations/${NOME}`) },
  ]);
  assertEquals(
    recusaAuto.ok,
    false,
    "travaDeTextoDoLote DEVE recusar ALTER POLICY (por isso aplicarSozinho fica fora)",
  );

  const menu = ler(".github/workflows/conferir-banco-da-loja.yml");
  const rpc = ler(".github/workflows/rpc-ci.yml");

  for (const nome of [A262, B262]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome} precisa estar nas duas listas paths do rpc-ci.yml`,
    );
  }

  const nivelJson = JSON.parse(ler("src/hospedagem/nivel-exigido.json")).nivel;
  const mTs = /NIVEL_EXIGIDO = (\d{14});/.exec(
    ler("src/hospedagem/nivel-exigido.ts"),
  );
  assert(mTs, "NIVEL_EXIGIDO ausente em src/hospedagem/nivel-exigido.ts");
  assertEquals(Number(mTs[1]), nivelJson);
  assert(
    nivelJson >= Number(VERSAO),
    `nivel-exigido (${nivelJson}) menor que ${VERSAO}`,
  );
});
