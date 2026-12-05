// @ts-nocheck
/* eslint-disable security/detect-object-injection -- Todas as chaves indexadas (A261, B261 e os nomes fixos dos 2 indices) sao constantes literais fechadas deste teste. */
// INDICES PARA BANCO GRANDE — FASE 2 (Escala 300 — T48-04 + apoio a 1682, 03/12/2026):
// prova offline da migration 20261708000000_indices_banco_grande_fase2.sql, do rollback-manual,
// das consultas 261a/261b (rol fechado), da prova viva no rpc-ci e do registro no portao.
//
// Escopo estrito da Fase 2:
//   - EXCLUSIVAMENTE os 2 indices aditivos puros:
//       (1) idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id, id) WHERE status = 'delivered'
//       (2) idx_questions_created_at_desc ON public.questions (created_at DESC)
//   - ZERO alteracao de corpo de RPC, ZERO tabela/coluna/policy/trigger/DML;
//   - lock_timeout = '5s' e statement_timeout = '30s', sem BEGIN/COMMIT de topo,
//     sem CONCURRENTLY, ordem fixa de locks na migration (marketplace_orders -> questions)
//     e ordem inversa no rollback (questions -> marketplace_orders; nenhuma transacao de
//     escrita trava marketplace_orders e questions juntas);
//   - rollback-manual com pre-voo/pos-voo fail-closed e os 2 DROP INDEX IF EXISTS sem CASCADE;
//   - prova viva PG 17 em tests/banco/indices-banco-grande-fase2-viva.cjs ligada ao rpc-ci.yml.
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
const VERSAO = "20261708000000";
const NOME = `${VERSAO}_indices_banco_grande_fase2.sql`;
const ROLLBACK_NOME = `rollback-manual-${NOME}`;
const A261 = "261a-conferir-indices-banco-grande-fase2-aplicado";
const B261 = "261b-antes-indices-banco-grande-fase2-ausente";
const PROVA_VIVA = "tests/banco/indices-banco-grande-fase2-viva.cjs";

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

// Os 2 indices aditivos puros da Fase 2, na ordem fixa de locks da migration
// (marketplace_orders -> questions), com a definicao canonica de
// pg_get_indexdef(...) apos ' USING ' no PostgreSQL 17.
const INDICES = [
  {
    nome: "idx_marketplace_orders_user_delivered",
    tabela: "public.marketplace_orders",
    indnatts: 2,
    indnkeyatts: 2,
    parcial: true,
    ddl: "CREATE INDEX IF NOT EXISTS idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id, id) WHERE status = 'delivered';",
    defPg17: "btree (user_id, id) WHERE (status = 'delivered'::text)",
    rotulo261a:
      "idx_marketplace_orders_user_delivered: indice parcial valido em marketplace_orders (user_id, id) WHERE status delivered",
  },
  {
    nome: "idx_questions_created_at_desc",
    tabela: "public.questions",
    indnatts: 1,
    indnkeyatts: 1,
    parcial: false,
    ddl: "CREATE INDEX IF NOT EXISTS idx_questions_created_at_desc ON public.questions (created_at DESC);",
    defPg17: "btree (created_at DESC)",
    rotulo261a:
      "idx_questions_created_at_desc: indice valido em questions (created_at DESC)",
  },
];

const COLUNAS_PRE_VOO = [
  ["marketplace_orders", "id", "uuid"],
  ["marketplace_orders", "user_id", "uuid"],
  ["marketplace_orders", "status", "text"],
  ["questions", "created_at", "timestamp with time zone"],
];

const emLiteralSql = (s) => s.replaceAll("'", "''");

Deno.test("1708: arquivos existem em LF puro (sem CR) e nomes dos 2 indices cabem em NAMEDATALEN (<= 63 bytes)", () => {
  for (const rel of [
    `supabase/migrations/${NOME}`,
    `supabase/migrations/${ROLLBACK_NOME}`,
    `scripts/publicacao/consultas/${A261}.sql`,
    `scripts/publicacao/consultas/${B261}.sql`,
    PROVA_VIVA,
  ]) {
    const bruto = lerBruto(rel);
    assert(bruto.length > 0, `${rel} vazio`);
    assert(!bruto.includes("\r"), `${rel} contem CRLF (CR_COUNT > 0)`);
  }
  const nomesUnicos = new Set(INDICES.map((i) => i.nome));
  assertEquals(nomesUnicos.size, 2);
  for (const ix of INDICES) {
    assert(
      new TextEncoder().encode(ix.nome).length <= 63,
      `${ix.nome} excede 63 bytes (NAMEDATALEN do PostgreSQL)`,
    );
  }
});

Deno.test("1708: avaliarFase0 aprova o par migration + rollback e recusa mutantes com BEGIN/COMMIT de topo", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const ok = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assertEquals(ok.recusado, false, `motivos: ${(ok.motivos || []).join("; ")}`);

  // Controle negativo (mutante): injetar BEGIN/COMMIT de topo tem de ser RECUSADO.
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

Deno.test("1708: sem controle de transacao de topo; lock_timeout 5s e statement_timeout 30s antes dos blocos DO nos dois arquivos", () => {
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

Deno.test("1708: exatamente 2 CREATE INDEX IF NOT EXISTS na ordem fixa de locks (marketplace_orders -> questions), sem CONCURRENTLY, sem UNIQUE, sem RPC e sem DML", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const c = codigo(migration);

  assertEquals(c.split("CREATE INDEX").length - 1, 2);
  assertEquals(c.split("CREATE INDEX IF NOT EXISTS").length - 1, 2);
  assert(
    !/CONCURRENTLY/i.test(c),
    "CONCURRENTLY e proibido dentro da transacao do aplicador",
  );
  assert(!/\bUNIQUE\b/i.test(c), "nenhum dos 2 indices e unico");
  assert(
    !/\b(CREATE\s+OR\s+REPLACE\s+FUNCTION|CREATE\s+FUNCTION|ALTER\s+TABLE|ALTER\s+POLICY|CREATE\s+POLICY|DROP\s+|INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|GRANT\s+|REVOKE\s+|CASCADE)\b/i.test(
      c,
    ),
    "migration aditiva pura de indices nao pode alterar RPC, tabela, policy, ACL ou dado",
  );

  // Cada um dos 2 CREATE INDEX IF NOT EXISTS existe literalmente e na ordem fixa de locks.
  const semComentarios = sqlSemComentarios(migration);
  const iPre = migration.indexOf(`DO $preflight_${VERSAO}$`);
  const iPos = migration.indexOf(`DO $posvoo_${VERSAO}$`);
  assert(iPre > 0 && iPos > iPre, "pre-voo antes do pos-voo");

  let posAnterior = -1;
  for (const ix of INDICES) {
    const pos = semComentarios.indexOf(ix.ddl);
    assert(pos > 0, `DDL divergente ou ausente para ${ix.nome}: ${ix.ddl}`);
    assert(
      pos > posAnterior,
      `ordem de criacao/locks violada em ${ix.nome} (esperada: marketplace_orders -> questions)`,
    );
    posAnterior = pos;
  }

  // Ordem no texto bruto: pre-voo < 1o indice < 2o indice < pos-voo.
  const iPrimeiro = migration.indexOf(
    `CREATE INDEX IF NOT EXISTS ${INDICES[0].nome}`,
  );
  const iUltimo = migration.lastIndexOf(
    `CREATE INDEX IF NOT EXISTS ${INDICES[1].nome}`,
  );
  assert(iPre < iPrimeiro && iPrimeiro < iUltimo && iUltimo < iPos);
});

Deno.test("1708: pre-voo, pos-voo, pre-voo do rollback e 261a conferem tuplas exatas (indice, tabela, indnatts, indnkeyatts, parcial, pg_get_indexdef PG 17)", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const sql261a = ler(`scripts/publicacao/consultas/${A261}.sql`);
  const sql261b = ler(`scripts/publicacao/consultas/${B261}.sql`);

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

  for (const [tabela, coluna, tipo] of COLUNAS_PRE_VOO) {
    assertStringIncludes(
      norm(preMig),
      `('public.${tabela}', '${coluna}', '${tipo}')`,
      `pre-voo migration: falta conferir public.${tabela}.${coluna} (${tipo})`,
    );
    assertStringIncludes(
      norm(sql261b),
      `('${tabela}', '${coluna}', '${tipo}')`,
      `261b: falta conferir ${tabela}.${coluna} (${tipo})`,
    );
  }

  for (const ix of INDICES) {
    const tuplaEsperada = `( 'public.${ix.nome}', '${ix.tabela}', ${ix.indnatts}, ${ix.indnkeyatts}, ${ix.parcial}, '${emLiteralSql(ix.defPg17)}' )`;
    for (const [onde, trecho] of [
      ["pre-voo migration", preMig],
      ["pos-voo migration", posMig],
      ["pre-voo rollback", preRb],
      ["261a", sql261a],
    ]) {
      const normalizado = norm(trecho);
      assertStringIncludes(
        normalizado,
        tuplaEsperada,
        `${onde}: tupla (indice, tabela, indnatts=${ix.indnatts}, indnkeyatts=${ix.indnkeyatts}, parcial=${ix.parcial}, defPg17) divergente para ${ix.nome}`,
      );
      assertStringIncludes(
        trecho,
        "pg_get_indexdef",
        `${onde}: deve validar por pg_get_indexdef`,
      );
    }
    assertStringIncludes(
      posRb,
      `to_regclass('public.${ix.nome}')`,
      `pos-voo rollback: falta checar ausencia de ${ix.nome}`,
    );
  }

  for (const trecho of [preMig, posMig, preRb]) {
    assertStringIncludes(trecho, "i.indnatts = v_indice.indnatts");
    assertStringIncludes(trecho, "i.indnkeyatts = v_indice.indnkeyatts");
  }
  assertStringIncludes(sql261a, "i.indnatts = v.indnatts");
  assertStringIncludes(sql261a, "i.indnkeyatts = v.indnkeyatts");
});

Deno.test("1708: rollback-manual derruba exatamente os 2 indices na ordem inversa (questions -> marketplace_orders), sem CASCADE e sem DML", () => {
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const c = codigo(rollback);

  assertEquals(c.split("DROP INDEX").length - 1, 2);
  assertEquals(c.split("DROP INDEX IF EXISTS").length - 1, 2);
  assertEquals(c.split("DROP ").length - 1, 2);
  assert(!/CASCADE/i.test(c), "rollback sem CASCADE");
  assert(
    !/\b(INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|CREATE|ALTER)\b/i.test(c),
    "rollback de indices nao pode rodar DML nem CREATE/ALTER/GRANT",
  );

  // Ordem inversa da criacao: 1o questions -> 2o marketplace_orders.
  const ordemRollback = [...INDICES].reverse();
  let posAnterior = -1;
  for (const ix of ordemRollback) {
    const stmt = `DROP INDEX IF EXISTS public.${ix.nome};`;
    const pos = c.indexOf(stmt);
    assert(pos > 0, `rollback sem ${stmt}`);
    assert(
      pos > posAnterior,
      `rollback fora da ordem inversa em ${ix.nome} (esperada: idx_questions_created_at_desc -> idx_marketplace_orders_user_delivered)`,
    );
    posAnterior = pos;
  }

  const iPre = rollback.indexOf(`DO $preflight_rollback_${VERSAO}$`);
  const iPrimeiroDrop = rollback.indexOf(
    `DROP INDEX IF EXISTS public.${ordemRollback[0].nome};`,
  );
  const iUltimoDrop = rollback.indexOf(
    `DROP INDEX IF EXISTS public.${ordemRollback[1].nome};`,
  );
  const iPos = rollback.indexOf(`DO $posvoo_rollback_${VERSAO}$`);
  assert(
    iPre > 0 &&
      iPre < iPrimeiroDrop &&
      iPrimeiroDrop < iUltimoDrop &&
      iUltimoDrop < iPos,
    "rollback deve seguir pre-voo -> 2 DROP INDEX na ordem inversa -> pos-voo",
  );
  assertStringIncludes(rollback, "ledger");
  assertStringIncludes(rollback, "aplicar-migrations.yml");
});

Deno.test("1708: consultas 261a (3 linhas) e 261b (4 linhas) — rol fechado, 1 statement, so catalogo, paridade exata dos 2 indices e pg_get_indexdef", () => {
  const consultasDisco = listarConsultas();
  assert(consultasDisco.includes(A261), `falta ${A261}`);
  assert(consultasDisco.includes(B261), `falta ${B261}`);

  const rolA = ROL_FECHADO_POR_CONSULTA[A261];
  const rolB = ROL_FECHADO_POR_CONSULTA[B261];
  assertEquals(rolA?.length, 3, "261a deve ter controle + 2 indices = 3 itens");
  assertEquals(
    rolB?.length,
    4,
    "261b deve ter controle + 2 ausencias + base pre-voo = 4 itens",
  );

  for (const [nome, rol] of [
    [A261, rolA],
    [B261, rolB],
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
      !/\bFROM\s+(public\.)?(marketplace_orders|questions)\b/i.test(estrutura),
      `${nome}: consulta nao pode ler linhas de tabela de usuario (somente catalogo)`,
    );

    // Contrato do veredictoDaConsulta: rol completo -> ok; faltando 1 linha -> rol=invalido; ok false -> ok_false=1.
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

  // Paridade exata dos 2 indices e definicoes PG 17 em 261a, e dos 2 nomes em 261b.
  const sqlA = ler(`scripts/publicacao/consultas/${A261}.sql`);
  const sqlB = ler(`scripts/publicacao/consultas/${B261}.sql`);
  assertStringIncludes(sqlA, "pg_get_indexdef");
  assertStringIncludes(sqlA, "i.indisvalid");
  assertStringIncludes(sqlA, "i.indisready");
  for (const ix of INDICES) {
    assertStringIncludes(sqlA, `'public.${ix.nome}'`);
    assertStringIncludes(sqlA, `'${emLiteralSql(ix.defPg17)}'`);
    assertStringIncludes(sqlA, ix.rotulo261a);
    assertStringIncludes(sqlB, `'${ix.nome}'`);
  }
});

Deno.test("1708: prova viva PG 17 cobre (a)-(f) e esta ligada no job contrato-dinheiro do rpc-ci.yml e no LEIA-ME", () => {
  const viva = ler(PROVA_VIVA);
  assertStringIncludes(viva, `const NOME = "${NOME}";`);
  assertStringIncludes(viva, `const A261 = "${A261}";`);
  assertStringIncludes(viva, `const B261 = "${B261}";`);
  assertStringIncludes(viva, '"/prova_indices_banco_grande_fase2_viva"');
  assertStringIncludes(viva, "lerDatabaseUrlEfemera");
  assertStringIncludes(viva, "ROL_FECHADO_POR_CONSULTA");
  assertStringIncludes(viva, "estruturaDoRolFechado");
  assertStringIncludes(viva, "SAVEPOINT recusa1708");
  assertStringIncludes(viva, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(viva, "B2_POSVOO_DIVERGENTE");
  assertStringIncludes(viva, 'replace(/\\n/g, "\\r\\n")');
  assertStringIncludes(viva, "EXPLAIN (COSTS OFF)");
  assertStringIncludes(viva, "Index Only Scan");
  assertStringIncludes(viva, "55P03");
  for (const ix of INDICES) {
    assertStringIncludes(
      viva,
      `"${ix.nome}"`,
      `prova viva sem cobertura de ${ix.nome}`,
    );
  }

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
  assertStringIncludes(leiaMe, "indices-banco-grande-fase2-viva.cjs");
});

Deno.test("1708: registrada no lote de provasDeObjetos, CONSULTAS_DE_ROL_FECHADO, menu do conferir-banco, rpc-ci e nivel exigido", async () => {
  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes(VERSAO),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, [VERSAO]);
  assertEquals(lotes[0].consulta, A261);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B261);
  assert(
    !("backfillLedger" in lotes[0]) &&
      !("nuncaAplicar" in lotes[0]) &&
      !("soNosRefs" in lotes[0]) &&
      !("aplicarSozinho" in lotes[0]),
    "lote de apply normal sem flags proibidas",
  );

  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const menu = ler(".github/workflows/conferir-banco-da-loja.yml");
  const rpc = ler(".github/workflows/rpc-ci.yml");

  for (const nome of [A261, B261]) {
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
