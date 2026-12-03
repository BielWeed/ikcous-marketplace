// @ts-nocheck
/* eslint-disable security/detect-object-injection -- Todas as chaves indexadas (A260, B260 e os nomes fixos dos 7 indices) sao constantes literais fechadas deste teste. */
// INDICES PARA BANCO GRANDE (Grupo 1 — Escala 300 / Lojas de 15k-50k pedidos, 03/12/2026):
// prova offline da migration 20261707000000_indices_banco_grande.sql, do rollback-manual,
// das consultas 260a/260b (rol fechado), da prova viva no rpc-ci e do registro no portao.
//
// Escopo estrito do parecer cetico aprovado (Grupo 1):
//   - EXCLUSIVAMENTE os 7 indices aditivos puros confirmados (4 em marketplace_orders,
//     1 em marketplace_order_history, 1 em devolucoes com INCLUDE, 1 em reviews);
//   - ZERO alteracao de corpo de RPC, ZERO tabela/coluna/DML, ZERO indice descartado;
//   - lock_timeout = '5s' e statement_timeout = '30s', sem BEGIN/COMMIT de topo,
//     sem CONCURRENTLY, ordem consistente de locks entre tabelas (marketplace_orders
//     -> marketplace_order_history -> devolucoes -> reviews) na migration E no rollback
//     (evitando ciclo de deadlock 40P01 com checkout/cancelamento/devolucao, mesmo
//     padrao de rollback-manual-20261530000000);
//   - rollback-manual com pre-voo/pos-voo fail-closed e os 7 DROP INDEX IF EXISTS sem CASCADE;
//   - prova viva PG 17 em tests/banco/indices-banco-grande-viva.cjs ligada ao rpc-ci.yml.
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
const VERSAO = "20261707000000";
const NOME = `${VERSAO}_indices_banco_grande.sql`;
const ROLLBACK_NOME = `rollback-manual-${NOME}`;
const A260 = "260a-conferir-indices-banco-grande-aplicado";
const B260 = "260b-antes-indices-banco-grande-ausente";
const PROVA_VIVA = "tests/banco/indices-banco-grande-viva.cjs";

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

// Os 7 indices aditivos puros do Grupo 1, na ordem exata de locks entre tabelas
// (marketplace_orders -> marketplace_order_history -> devolucoes -> reviews),
// com a definicao canonica de pg_get_indexdef(...) apos ' USING ' medida no PostgreSQL 17.
const INDICES = [
  {
    nome: "idx_marketplace_orders_entregues_sem_pagamento",
    tabela: "public.marketplace_orders",
    indnatts: 2,
    indnkeyatts: 2,
    parcial: true,
    ddl: "CREATE INDEX IF NOT EXISTS idx_marketplace_orders_entregues_sem_pagamento ON public.marketplace_orders (updated_at DESC, id) WHERE status = 'delivered' AND payment_status IS NULL;",
    defPg17:
      "btree (updated_at DESC, id) WHERE ((status = 'delivered'::text) AND (payment_status IS NULL))",
    rotulo260a:
      "idx_marketplace_orders_entregues_sem_pagamento: indice parcial valido em marketplace_orders (updated_at DESC, id) WHERE status delivered e payment_status nulo",
  },
  {
    nome: "idx_marketplace_orders_cancelados_pagos",
    tabela: "public.marketplace_orders",
    indnatts: 2,
    indnkeyatts: 2,
    parcial: true,
    ddl: "CREATE INDEX IF NOT EXISTS idx_marketplace_orders_cancelados_pagos ON public.marketplace_orders (payment_status, paid_at) WHERE status = 'cancelled' AND payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega');",
    defPg17:
      "btree (payment_status, paid_at) WHERE ((status = 'cancelled'::text) AND (payment_status = ANY (ARRAY['pago'::text, 'pago_apos_expirar'::text, 'recebido_na_entrega'::text])))",
    rotulo260a:
      "idx_marketplace_orders_cancelados_pagos: indice parcial valido em marketplace_orders (payment_status, paid_at) WHERE status cancelled e payment_status pago",
  },
  {
    nome: "idx_marketplace_orders_reconciliacao_pendente",
    tabela: "public.marketplace_orders",
    indnatts: 1,
    indnkeyatts: 1,
    parcial: true,
    ddl: "CREATE INDEX IF NOT EXISTS idx_marketplace_orders_reconciliacao_pendente ON public.marketplace_orders (expires_at DESC) WHERE gateway_payment_id IS NOT NULL AND paid_at IS NULL AND payment_status IN ('aguardando', 'expirado');",
    defPg17:
      "btree (expires_at DESC) WHERE ((gateway_payment_id IS NOT NULL) AND (paid_at IS NULL) AND (payment_status = ANY (ARRAY['aguardando'::text, 'expirado'::text])))",
    rotulo260a:
      "idx_marketplace_orders_reconciliacao_pendente: indice parcial valido em marketplace_orders (expires_at DESC) WHERE gateway_payment_id nao nulo, paid_at nulo e payment_status aguardando ou expirado",
  },
  {
    nome: "idx_marketplace_orders_payment_status_created_id",
    tabela: "public.marketplace_orders",
    indnatts: 3,
    indnkeyatts: 3,
    parcial: false,
    ddl: "CREATE INDEX IF NOT EXISTS idx_marketplace_orders_payment_status_created_id ON public.marketplace_orders (payment_status, created_at DESC, id ASC);",
    defPg17: "btree (payment_status, created_at DESC, id)",
    rotulo260a:
      "idx_marketplace_orders_payment_status_created_id: indice valido em marketplace_orders (payment_status, created_at DESC, id)",
  },
  {
    nome: "idx_order_history_cancelado_por_pedido",
    tabela: "public.marketplace_order_history",
    indnatts: 2,
    indnkeyatts: 2,
    parcial: true,
    ddl: "CREATE INDEX IF NOT EXISTS idx_order_history_cancelado_por_pedido ON public.marketplace_order_history (order_id, created_at DESC NULLS LAST) WHERE new_status = 'cancelled';",
    defPg17:
      "btree (order_id, created_at DESC NULLS LAST) WHERE (new_status = 'cancelled'::text)",
    rotulo260a:
      "idx_order_history_cancelado_por_pedido: indice parcial valido em marketplace_order_history (order_id, created_at DESC NULLS LAST) WHERE new_status cancelled",
  },
  {
    nome: "idx_devolucoes_reembolso_manual_concluida",
    tabela: "public.devolucoes",
    indnatts: 2,
    indnkeyatts: 1,
    parcial: true,
    ddl: "CREATE INDEX IF NOT EXISTS idx_devolucoes_reembolso_manual_concluida ON public.devolucoes (order_id) INCLUDE (valor_reembolso) WHERE status = 'concluida' AND reembolso_manual;",
    defPg17:
      "btree (order_id) INCLUDE (valor_reembolso) WHERE ((status = 'concluida'::text) AND reembolso_manual)",
    rotulo260a:
      "idx_devolucoes_reembolso_manual_concluida: indice parcial covering valido em devolucoes (order_id) INCLUDE (valor_reembolso) WHERE status concluida e reembolso_manual",
  },
  {
    nome: "idx_reviews_status_pendente",
    tabela: "public.reviews",
    indnatts: 1,
    indnkeyatts: 1,
    parcial: true,
    ddl: "CREATE INDEX IF NOT EXISTS idx_reviews_status_pendente ON public.reviews (created_at DESC) WHERE status = 'pendente';",
    defPg17: "btree (created_at DESC) WHERE (status = 'pendente'::text)",
    rotulo260a:
      "idx_reviews_status_pendente: indice parcial valido em reviews (created_at DESC) WHERE status pendente",
  },
];

const emLiteralSql = (s) => s.replaceAll("'", "''");

Deno.test("1707: arquivos existem em LF puro (sem CR) e nomes dos 7 indices cabem em NAMEDATALEN (<= 63 bytes)", () => {
  for (const rel of [
    `supabase/migrations/${NOME}`,
    `supabase/migrations/${ROLLBACK_NOME}`,
    `scripts/publicacao/consultas/${A260}.sql`,
    `scripts/publicacao/consultas/${B260}.sql`,
    PROVA_VIVA,
  ]) {
    const bruto = lerBruto(rel);
    assert(bruto.length > 0, `${rel} vazio`);
    assert(!bruto.includes("\r"), `${rel} contem CRLF (CR_COUNT > 0)`);
  }
  const nomesUnicos = new Set(INDICES.map((i) => i.nome));
  assertEquals(nomesUnicos.size, 7);
  for (const ix of INDICES) {
    assert(
      new TextEncoder().encode(ix.nome).length <= 63,
      `${ix.nome} excede 63 bytes (NAMEDATALEN do PostgreSQL)`,
    );
  }
});

Deno.test("1707: avaliarFase0 aprova o par migration + rollback e recusa mutantes com BEGIN/COMMIT de topo", () => {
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

Deno.test("1707: sem controle de transacao de topo; lock_timeout 5s e statement_timeout 30s antes dos blocos DO nos dois arquivos", () => {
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

Deno.test("1707: exatamente 7 CREATE INDEX IF NOT EXISTS na ordem segura de locks, sem CONCURRENTLY, sem UNIQUE, sem RPC, sem DML, sem descartados", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const c = codigo(migration);

  assertEquals(c.split("CREATE INDEX").length - 1, 7);
  assertEquals(c.split("CREATE INDEX IF NOT EXISTS").length - 1, 7);
  assert(
    !/CONCURRENTLY/i.test(c),
    "CONCURRENTLY e proibido dentro da transacao do aplicador",
  );
  assert(!/\bUNIQUE\b/i.test(c), "nenhum dos 7 indices e unico");
  assert(
    !/\b(CREATE\s+OR\s+REPLACE\s+FUNCTION|CREATE\s+FUNCTION|ALTER\s+TABLE|DROP\s+|INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|GRANT\s+|REVOKE\s+|CASCADE)\b/i.test(
      c,
    ),
    "migration aditiva pura de indices nao pode alterar RPC, tabela, ACL ou dado",
  );

  // Os 2 indices descartados pelo cetico NAO podem aparecer:
  // (1) reviews (rating, verified) WHERE status = 'publicada' (Achado 5C)
  // (2) marketplace_orders (created_at DESC, id ASC) (Achado 1 redundante)
  const semComentarios = sqlSemComentarios(migration);
  assert(
    !/ON\s+public\.reviews\s*\(\s*rating\s*,\s*verified\s*\)/i.test(
      semComentarios,
    ),
    "indice descartado 5C (reviews (rating, verified)) nao pode entrar",
  );
  assert(
    !/status\s*=\s*'publicada'/i.test(semComentarios),
    "indice descartado 5C (reviews WHERE status = 'publicada') nao pode entrar",
  );
  assert(
    !/ON\s+public\.marketplace_orders\s*\(\s*created_at\s+DESC\s*,\s*id/i.test(
      semComentarios,
    ),
    "indice descartado (marketplace_orders (created_at DESC, id)) nao pode entrar",
  );
  assertStringIncludes(
    migration,
    "reviews (rating, verified)",
    "cabecalho deve documentar a exclusao explicita do indice descartado 5C",
  );

  // Cada um dos 7 CREATE INDEX IF NOT EXISTS existe literalmente e na ordem exata de locks.
  const iPre = migration.indexOf(`DO $preflight_${VERSAO}$`);
  const iPos = migration.indexOf(`DO $posvoo_${VERSAO}$`);
  assert(iPre > 0 && iPos > iPre, "pre-voo antes do pos-voo");

  let posAnterior = -1;
  for (const ix of INDICES) {
    const pos = semComentarios.indexOf(ix.ddl);
    assert(pos > 0, `DDL divergente ou ausente para ${ix.nome}: ${ix.ddl}`);
    assert(
      pos > posAnterior,
      `ordem de criacao/locks violada em ${ix.nome} (esperada: marketplace_orders -> marketplace_order_history -> devolucoes -> reviews)`,
    );
    posAnterior = pos;
  }

  // Ordem no texto bruto: pre-voo < primeiro indice < ultimo indice < pos-voo.
  const iPrimeiro = migration.indexOf(INDICES[0].nome, iPre + 1);
  const iUltimo = migration.lastIndexOf(
    `CREATE INDEX IF NOT EXISTS ${INDICES[6].nome}`,
  );
  assert(iPre < iPrimeiro && iPrimeiro < iUltimo && iUltimo < iPos);
});

Deno.test("1707: pre-voo, pos-voo, pre-voo do rollback e 260a conferem tuplas exatas (indice, tabela, indnatts, indnkeyatts, parcial, pg_get_indexdef PG 17)", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const sql260a = ler(`scripts/publicacao/consultas/${A260}.sql`);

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

  for (const ix of INDICES) {
    const tuplaEsperada = `( 'public.${ix.nome}', '${ix.tabela}', ${ix.indnatts}, ${ix.indnkeyatts}, ${ix.parcial}, '${emLiteralSql(ix.defPg17)}' )`;
    for (const [onde, trecho] of [
      ["pre-voo migration", preMig],
      ["pos-voo migration", posMig],
      ["pre-voo rollback", preRb],
      ["260a", sql260a],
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
  // O indice covering de devolucoes tem indnatts=2 e indnkeyatts=1 (INCLUDE nao e chave).
  for (const trecho of [preMig, posMig, preRb]) {
    assertStringIncludes(trecho, "i.indnatts = v_indice.indnatts");
    assertStringIncludes(trecho, "i.indnkeyatts = v_indice.indnkeyatts");
  }
  assertStringIncludes(sql260a, "i.indnatts = v.indnatts");
  assertStringIncludes(sql260a, "i.indnkeyatts = v.indnkeyatts");
});

Deno.test("1707: rollback-manual derruba exatamente os 7 indices na MESMA ordem segura de locks da migration (evita deadlock 40P01), sem CASCADE e sem DML", () => {
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const c = codigo(rollback);

  assertEquals(c.split("DROP INDEX").length - 1, 7);
  assertEquals(c.split("DROP INDEX IF EXISTS").length - 1, 7);
  assertEquals(c.split("DROP ").length - 1, 7);
  assert(!/CASCADE/i.test(c), "rollback sem CASCADE");
  assert(
    !/\b(INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|CREATE|ALTER)\b/i.test(c),
    "rollback de indices nao pode rodar DML nem CREATE/ALTER/GRANT",
  );

  // MESMA ordem de locks entre tabelas da migration (igual a rollback-manual-20261530):
  // 1o marketplace_orders -> 2o marketplace_order_history -> 3o devolucoes -> 4o reviews.
  let posAnterior = -1;
  for (const ix of INDICES) {
    const stmt = `DROP INDEX IF EXISTS public.${ix.nome};`;
    const pos = c.indexOf(stmt);
    assert(pos > 0, `rollback sem ${stmt}`);
    assert(
      pos > posAnterior,
      `rollback fora da ordem segura de locks em ${ix.nome} (deve seguir marketplace_orders -> marketplace_order_history -> devolucoes -> reviews)`,
    );
    posAnterior = pos;
  }

  const iPre = rollback.indexOf(`DO $preflight_rollback_${VERSAO}$`);
  const iPrimeiroDrop = rollback.indexOf(
    `DROP INDEX IF EXISTS public.${INDICES[0].nome};`,
  );
  const iUltimoDrop = rollback.indexOf(
    `DROP INDEX IF EXISTS public.${INDICES[6].nome};`,
  );
  const iPos = rollback.indexOf(`DO $posvoo_rollback_${VERSAO}$`);
  assert(
    iPre > 0 &&
      iPre < iPrimeiroDrop &&
      iPrimeiroDrop < iUltimoDrop &&
      iUltimoDrop < iPos,
    "rollback deve seguir pre-voo -> 7 DROP INDEX na ordem segura de locks -> pos-voo",
  );
  assertStringIncludes(rollback, "40P01");
  assertStringIncludes(rollback, "ledger");
  assertStringIncludes(rollback, "aplicar-migrations.yml");
});

Deno.test("1707: consultas 260a (8 linhas) e 260b (9 linhas) — rol fechado, 1 statement, so catalogo, paridade exata dos 7 indices e pg_get_indexdef", () => {
  const consultasDisco = listarConsultas();
  assert(consultasDisco.includes(A260), `falta ${A260}`);
  assert(consultasDisco.includes(B260), `falta ${B260}`);

  const rolA = ROL_FECHADO_POR_CONSULTA[A260];
  const rolB = ROL_FECHADO_POR_CONSULTA[B260];
  assertEquals(rolA?.length, 8, "260a deve ter controle + 7 indices = 8 itens");
  assertEquals(
    rolB?.length,
    9,
    "260b deve ter controle + 7 ausencias + base pre-voo = 9 itens",
  );

  for (const [nome, rol] of [
    [A260, rolA],
    [B260, rolB],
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
      !/\bFROM\s+(public\.)?(marketplace_orders|marketplace_order_history|devolucoes|reviews)\b/i.test(
        estrutura,
      ),
      `${nome}: consulta nao pode ler linhas de tabela de usuario (somente catalogo)`,
    );

    // Contrato do veredictoDaConsulta: rol completo -> ok; faltando 1 linha -> rol=invalido.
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
  }

  // Paridade exata dos 7 indices e definicoes PG 17 em 260a, e dos 7 nomes em 260b.
  const sqlA = ler(`scripts/publicacao/consultas/${A260}.sql`);
  const sqlB = ler(`scripts/publicacao/consultas/${B260}.sql`);
  assertStringIncludes(sqlA, "pg_get_indexdef");
  for (const ix of INDICES) {
    assertStringIncludes(sqlA, `'public.${ix.nome}'`);
    assertStringIncludes(sqlA, `'${emLiteralSql(ix.defPg17)}'`);
    assertStringIncludes(sqlA, ix.rotulo260a);
    assertStringIncludes(sqlB, `'${ix.nome}'`);
  }
});

Deno.test("1707: prova viva PG 17 cobre (a)-(f) e esta ligada no job contrato-dinheiro do rpc-ci.yml e no LEIA-ME", () => {
  const viva = ler(PROVA_VIVA);
  assertStringIncludes(viva, `const NOME = "${NOME}";`);
  assertStringIncludes(viva, `const A260 = "${A260}";`);
  assertStringIncludes(viva, `const B260 = "${B260}";`);
  assertStringIncludes(viva, '"/prova_indices_banco_grande_viva"');
  assertStringIncludes(viva, "lerDatabaseUrlEfemera");
  assertStringIncludes(viva, "ROL_FECHADO_POR_CONSULTA");
  assertStringIncludes(viva, "estruturaDoRolFechado");
  assertStringIncludes(viva, "SAVEPOINT recusa1707");
  assertStringIncludes(viva, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(viva, "B2_POSVOO_DIVERGENTE");
  assertStringIncludes(viva, 'replace(/\\n/g, "\\r\\n")');
  assertStringIncludes(viva, "EXPLAIN (COSTS OFF)");
  assertStringIncludes(viva, "Index Only Scan");
  assertStringIncludes(viva, "BitmapOr");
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
  assertStringIncludes(leiaMe, "indices-banco-grande-viva.cjs");
});

Deno.test("1707: registrada no lote de provasDeObjetos, CONSULTAS_DE_ROL_FECHADO, menu do conferir-banco, rpc-ci e nivel exigido", async () => {
  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes(VERSAO),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, [VERSAO]);
  assertEquals(lotes[0].consulta, A260);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B260);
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

  for (const nome of [A260, B260]) {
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
