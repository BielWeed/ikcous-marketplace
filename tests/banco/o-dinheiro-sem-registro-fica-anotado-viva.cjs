"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename --
 * Toda chave indexada vem de constante do próprio teste; os únicos caminhos de arquivo são os da migration 20261701000000, dos dois
 * rollbacks dela e das consultas 252a/252b dentro do repositório. */
/**
 * PROVA VIVA da migration 20261701000000_o_dinheiro_sem_registro_fica_anotado.sql contra o Postgres EFÊMERO com as migrations aplicadas do
 * zero (rodar-isolado.cjs, clone exclusivo; nunca banco real).
 *
 * O DEFEITO: o dinheiro aprovado no Mercado Pago que o app não conhece (banco restaurado de cópia, pedido sem a cobrança gravada) só ia para
 * o log. Agora as edges anotam em public.pagamentos_sem_registro, pela porta anotar_pagamento_sem_registro (só service_role): uma linha por
 * cobrança (chave mp_id), `nova` na 1a vez e `repetida` nas seguintes.
 *
 * O QUE SE PROVA (o service_role ganha BYPASSRLS só dentro de cada transação, como no Supabase de verdade):
 *   (a) comportamento: anon e authenticated não executam a porta; ninguém de aplicação lê nem escreve a tabela (42501 mesmo com BYPASSRLS);
 *       nova/repetida; vezes soma; o tipo se atualiza; valor e pedido ficam quando o novo vem nulo; origem, primeira_vez_em e resolvida_em
 *       nunca mudam; o espaço nas pontas do mp_id é aparado; valor no limite (0, 9999999999.99), arredondado em 2 casas; 12 recusas (22023) e
 *       os CHECKs da tabela (23514) sem gravar; NaN e infinito recusados;
 *   (b) linhas que já existiam + reaplicar 3x (LF, CRLF, LF): nada muda (OID, ACL, corpo, linhas); o pós-voo não deixa linha de prova;
 *   (c) rollback comum (2x) tira só a função e mantém tabela e linhas; destrutivo só com APAGAR, só depois do comum e recusa pendência aberta;
 *       reaplicar volta;
 *   (d) pré-voo recusa estado divergente (B1_BASELINE_DIVERGENT) sem escrever; o pós-voo recusa a tabela que já existia com outro fecho
 *       (B2_POSVOO_DIVERGENTE); os rollbacks também recusam;
 *   (e) duas conexões reais na mesma cobrança (uma `nova`, uma `repetida`, vezes = 2) e 12 chamadas simultâneas (exatamente uma `nova`);
 *   (f) transação: sem COMMIT escondido; DDL aberta na tabela faz a reaplicação desistir no lock_timeout de 5 s;
 *   (g) consultas 252a/252b EXECUTADAS no catálogo real (como authenticated), com defeitos plantados;
 *   (h) MUTANTES (GRANT ao anon, tabela sem REVOKE, sem SECURITY DEFINER, tipo que não atualiza, vezes que não soma, valor que sobrescreve,
 *       resolvida_em que reabre, origem que muda, sempre `nova`, sem a guarda do valor): o comportamento cai pelo motivo certo e o pós-voo de
 *       cada um recusa sozinho.
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/o-dinheiro-sem-registro-fica-anotado-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");
const CONF = require("../../scripts/publicacao/conferir-banco.cjs");

const VERSAO = "20261701000000";
const NOME = `${VERSAO}_o_dinheiro_sem_registro_fica_anotado.sql`;
const ler = (n) =>
  fs
    .readFileSync(path.join(__dirname, "../../supabase/migrations", n), "utf8")
    .replace(/\r/g, "");
const MIGRATION = ler(NOME);
const ROLLBACK = ler(`rollback-manual-${NOME}`);
const DESTRUTIVO = ler(`rollback-manual-destrutivo-${NOME}`);
const CONSULTAS = path.join(__dirname, "../../scripts/publicacao/consultas");
const A252 = "252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado";
const B252 = "252b-antes-o-dinheiro-sem-registro-fica-anotado-ausente";

const TAB = "public.pagamentos_sem_registro";
const FN =
  "public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text)";
// Os mesmos casts que o PostgREST faz com o corpo JSON da edge: p_valor chega como TEXTO ("50.00").
const SQL_ANOTAR =
  "SELECT public.anotar_pagamento_sem_registro($1::text, $2::uuid, $3::text, $4::numeric, $5::text) AS r";
const CONFIRMAR_APAGAR =
  "SET LOCAL app.confirmo_apagar_pagamentos_sem_registro = 'APAGAR'";
const PEDIDO = "11111111-2222-4333-8444-555555555555";

// ---------------------------------------------------------------------------
// apoio
// ---------------------------------------------------------------------------
let contaSavepoint = 0;
/** Roda `fn` num SAVEPOINT sempre desfeito; devolve o erro (ou null). */
async function tentar(c, fn) {
  const sp = `sp_1701_${++contaSavepoint}`;
  await c.query(`SAVEPOINT ${sp}`);
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  } finally {
    await c.query(`ROLLBACK TO SAVEPOINT ${sp}`);
    await c.query(`RELEASE SAVEPOINT ${sp}`);
  }
}
/** Roda `fn` numa transação SEMPRE desfeita, com o service_role com BYPASSRLS (como no Supabase) só dentro dela. */
async function desfeita(c, fn) {
  await c.query("BEGIN");
  try {
    await c.query("ALTER ROLE service_role BYPASSRLS");
    return await fn();
  } finally {
    await c.query("ROLLBACK");
  }
}
/** Tenta `sql` como `papel` (num savepoint desfeito); devolve o código do erro ("ok" se passou) e as linhas. */
async function como(c, papel, sql, params = []) {
  let linhas = null;
  const e = await tentar(c, async () => {
    await c.query(`SET LOCAL ROLE ${papel}`);
    linhas = (await c.query(sql, params)).rows;
  });
  return { codigo: e ? e.code : "ok", linhas, erro: e };
}
/** Anota como service_role e MANTÉM o efeito (na transação do chamador). Devolve 'nova' ou 'repetida'. */
async function anotar(c, tipo, pedido, mpId, valor, origem) {
  await c.query("SET LOCAL ROLE service_role");
  // Um erro do banco aqui vira FALHA DE ASSERÇÃO com o contexto (a prova e os mutantes distinguem asserção de erro inesperado).
  await c.query("SAVEPOINT anotar_ok");
  try {
    const r = (await c.query(SQL_ANOTAR, [tipo, pedido, mpId, valor, origem]))
      .rows[0].r;
    await c.query("RELEASE SAVEPOINT anotar_ok");
    return r;
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT anotar_ok");
    assert.fail(`anotar(${mpId}) falhou: ${e.code} ${e.message}`);
  } finally {
    await c.query("RESET ROLE");
  }
}
/** Tenta anotar como service_role (num savepoint desfeito); devolve o código do erro ("ok" se passou). */
const tentarAnotar = (c, tipo, pedido, mpId, valor, origem) =>
  como(c, "service_role", SQL_ANOTAR, [tipo, pedido, mpId, valor, origem]);

/** A linha de uma cobrança, lida como o dono, com as datas comparadas no próprio banco (o fuso da sessão não entra). */
async function linha(c, mpId) {
  const r = await c.query(
    `SELECT mp_id, tipo, pedido_id, valor::text AS valor, origem, vezes, resolvida_em IS NULL AS aberta,
            primeira_vez_em = now() AS primeira_agora, ultima_vez_em = now() AS ultima_agora,
            primeira_vez_em = '2001-01-01T00:00:00Z'::timestamptz AS primeira_antiga,
            ultima_vez_em = '2001-02-01T00:00:00Z'::timestamptz AS ultima_antiga
       FROM ${TAB} WHERE mp_id = $1`,
    [mpId],
  );
  return r.rows[0] ?? null;
}
/** Retrato inteiro da tabela (como o dono), para "nada mudou". */
async function retrato(c) {
  if ((await c.query("SELECT to_regclass($1) IS NULL AS x", [TAB])).rows[0].x)
    return "(sem tabela)";
  return (
    await c.query(
      `SELECT count(*)::int AS n, md5(coalesce(string_agg(to_jsonb(s)::text, '|' ORDER BY s.mp_id), '')) AS h FROM ${TAB} s`,
    )
  ).rows[0];
}
/** Sementes ANTIGAS (como o dono): duas pendentes e uma já resolvida, com datas no passado. */
async function semente(c) {
  await c.query(`DELETE FROM ${TAB}`);
  await c.query(
    `INSERT INTO ${TAB} (mp_id, tipo, pedido_id, valor, origem, primeira_vez_em, ultima_vez_em, vezes, resolvida_em) VALUES
       ('seed-a', 'aprovado_sem_pedido', NULL, 10.00, 'webhook', '2001-01-01T00:00:00Z', '2001-02-01T00:00:00Z', 5, NULL),
       ('seed-b', 'estorno_sem_registro', '${PEDIDO}', NULL, 'reconciliacao', '2001-01-01T00:00:00Z', '2001-02-01T00:00:00Z', 1, '2002-01-01T00:00:00Z'),
       ('seed-c', 'aprovado_nao_confirmado', NULL, 99.90, 'varredura', '2001-01-01T00:00:00Z', '2001-02-01T00:00:00Z', 2, NULL)`,
  );
}
async function foto(c) {
  const tb = await c.query(
    `SELECT c.relname, c.oid::int AS oid, c.relowner::int AS dono, c.relacl::text AS acl, c.relrowsecurity, c.relforcerowsecurity,
            (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(a.attacl::text, '-'), ',' ORDER BY a.attnum)
               FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS colunas,
            (SELECT string_agg(k.conname || '=' || pg_get_constraintdef(k.oid), ' | ' ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid = c.oid) AS restricoes,
            (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS politicas
       FROM pg_class c WHERE c.oid = to_regclass($1)`,
    [TAB],
  );
  const fn = await c.query(
    `SELECT p.proname, p.oid::int AS oid, md5(replace(p.prosrc, E'\\r', '')) AS h, p.proacl::text AS acl, p.proowner::int AS dono,
            p.prosecdef, p.provolatile, p.proconfig::text AS config, pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro' ORDER BY 1, 2`,
  );
  return { tb: tb.rows, fn: fn.rows };
}
/** A foto sem OIDs (o que recriar do zero não preserva). */
const semOid = (f) => ({
  tb: f.tb.map(({ oid: _o, ...r }) => r),
  fn: f.fn.map(({ oid: _o, ...r }) => r),
});
async function funcoesPresentes(c) {
  return (
    await c.query(
      "SELECT count(*)::int AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro'",
    )
  ).rows[0].n;
}

// ---------------------------------------------------------------------------
// (a) comportamento (o MESMO que os mutantes têm de derrubar)
// ---------------------------------------------------------------------------
async function comportamento(c) {
  // Quem executa o quê (a tentativa; o catálogo fica com a 252a).
  for (const papel of ["anon", "authenticated"]) {
    const r = await como(c, papel, SQL_ANOTAR, [
      "aprovado_sem_pedido",
      null,
      "perm-1",
      "1.00",
      "webhook",
    ]);
    assert.equal(r.codigo, "42501", `${papel} não executa a porta da edge`);
  }
  assert.equal(
    (
      await tentarAnotar(
        c,
        "aprovado_sem_pedido",
        null,
        "perm-2",
        "1.00",
        "webhook",
      )
    ).codigo,
    "ok",
    "service_role executa a porta da edge",
  );
  for (const papel of ["anon", "authenticated", "service_role"])
    for (const [sql, rotulo] of [
      [`SELECT * FROM ${TAB}`, "SELECT"],
      [`SELECT mp_id FROM ${TAB}`, "SELECT de coluna"],
      [
        `INSERT INTO ${TAB} (mp_id, tipo, origem, primeira_vez_em, ultima_vez_em, vezes) VALUES ('direto', 'aprovado_sem_pedido', 'webhook', now(), now(), 1)`,
        "INSERT",
      ],
      [`UPDATE ${TAB} SET vezes = 99`, "UPDATE"],
      [`DELETE FROM ${TAB}`, "DELETE"],
    ])
      assert.equal(
        (await como(c, papel, sql)).codigo,
        "42501",
        `${papel} não faz ${rotulo} direto na tabela`,
      );

  await c.query(`DELETE FROM ${TAB}`);

  // 1a vez: 'nova'; a linha nasce completa.
  assert.equal(
    await anotar(c, "aprovado_sem_pedido", PEDIDO, "ORD-1", "50.00", "webhook"),
    "nova",
    "a 1a vez da cobrança é 'nova'",
  );
  assert.deepEqual(
    await linha(c, "ORD-1"),
    {
      mp_id: "ORD-1",
      tipo: "aprovado_sem_pedido",
      pedido_id: PEDIDO,
      valor: "50.00",
      origem: "webhook",
      vezes: 1,
      aberta: true,
      primeira_agora: true,
      ultima_agora: true,
      primeira_antiga: false,
      ultima_antiga: false,
    },
    "a linha nova: vezes 1, aberta, valor e pedido gravados",
  );

  // Cobrança que já existia (datas antigas, uma já resolvida): 'repetida'.
  await semente(c);
  assert.equal(
    await anotar(
      c,
      "aprovado_nao_confirmado",
      null,
      "seed-a",
      null,
      "varredura",
    ),
    "repetida",
    "a cobrança que já existia devolve 'repetida'",
  );
  assert.deepEqual(
    await linha(c, "seed-a"),
    {
      mp_id: "seed-a",
      tipo: "aprovado_nao_confirmado",
      pedido_id: null,
      valor: "10.00",
      origem: "webhook",
      vezes: 6,
      aberta: true,
      primeira_agora: false,
      ultima_agora: true,
      primeira_antiga: true,
      ultima_antiga: false,
    },
    "repetida: vezes soma 1, o tipo se atualiza, o valor fica quando o novo vem nulo, a origem é a da 1a vez e a 1a vista não muda",
  );
  // pedido: o novo pedido_id preenche a linha que não tinha; um novo nulo não apaga o que havia.
  await anotar(c, "aprovado_nao_confirmado", PEDIDO, "seed-a", null, "webhook");
  assert.equal(
    (await linha(c, "seed-a")).pedido_id,
    PEDIDO,
    "o pedido que a linha não tinha é preenchido",
  );
  await anotar(
    c,
    "aprovado_nao_confirmado",
    null,
    "seed-a",
    "11.00",
    "webhook",
  );
  const depois = await linha(c, "seed-a");
  assert.equal(
    depois.pedido_id,
    PEDIDO,
    "pedido nulo não apaga o pedido gravado",
  );
  assert.equal(depois.valor, "11.00", "valor novo substitui o antigo");
  assert.equal(depois.vezes, 8);
  // Cobrança resolvida que reaparece continua resolvida, e a data da resolução não muda.
  assert.equal(
    await anotar(
      c,
      "estorno_sem_registro",
      null,
      "seed-b",
      "3.00",
      "varredura",
    ),
    "repetida",
  );
  const resolvida = await linha(c, "seed-b");
  assert.equal(
    resolvida.aberta,
    false,
    "resolvida continua resolvida (resolvida_em nunca é mexida)",
  );
  assert.equal(resolvida.vezes, 2);
  assert.equal(
    resolvida.origem,
    "reconciliacao",
    "a origem é sempre a da 1a vez",
  );
  assert.equal(
    (
      await c.query(
        `SELECT resolvida_em = '2002-01-01T00:00:00Z'::timestamptz AS x FROM ${TAB} WHERE mp_id = 'seed-b'`,
      )
    ).rows[0].x,
    true,
    "a data da resolução fica intacta",
  );
  // Outra cobrança é outra linha.
  assert.equal(
    await anotar(
      c,
      "aprovado_sem_pedido",
      null,
      "seed-novo",
      "1.00",
      "webhook",
    ),
    "nova",
  );
  assert.equal((await retrato(c)).n, 4, "seed-a, seed-b, seed-c e seed-novo");

  // O espaço nas pontas do mp_id é aparado (a chave nunca guarda espaço): ' X ' e 'X' são a mesma cobrança.
  assert.equal(
    await anotar(
      c,
      "aprovado_sem_pedido",
      null,
      "  ORD-ESP  ",
      null,
      "webhook",
    ),
    "nova",
  );
  assert.equal(
    await anotar(c, "aprovado_sem_pedido", null, "ORD-ESP", null, "webhook"),
    "repetida",
  );
  assert.equal(
    (await linha(c, "ORD-ESP")).vezes,
    2,
    "' ORD-ESP ' e 'ORD-ESP' são a mesma linha",
  );
  assert.equal(
    await linha(c, "  ORD-ESP  "),
    null,
    "nenhuma linha com espaço na chave",
  );

  // Valor: limites e arredondamento (numeric(12,2)).
  for (const [valor, esperado] of [
    ["0", "0.00"],
    ["0.005", "0.01"],
    ["12.345", "12.35"],
    ["9999999999.99", "9999999999.99"],
    [null, null],
  ]) {
    const id = `valor-${valor}`;
    assert.equal(
      await anotar(c, "aprovado_sem_pedido", null, id, valor, "webhook"),
      "nova",
    );
    assert.equal(
      (await linha(c, id)).valor,
      esperado,
      `valor ${valor} grava ${esperado}`,
    );
  }
  // mp_id de 100 caracteres passa; 101 não.
  assert.equal(
    await anotar(
      c,
      "aprovado_sem_pedido",
      null,
      "x".repeat(100),
      null,
      "webhook",
    ),
    "nova",
    "100 caracteres cabem",
  );

  // Recusas: 22023, nada gravado.
  const antes = await retrato(c);
  for (const [args, rotulo] of [
    [[null, null, "r-1", "1.00", "webhook"], "tipo nulo"],
    [["boleto_aprovado", null, "r-1", "1.00", "webhook"], "tipo fora da lista"],
    [["aprovado_sem_pedido", null, "r-1", "1.00", null], "origem nula"],
    [
      ["aprovado_sem_pedido", null, "r-1", "1.00", "manual"],
      "origem fora da lista",
    ],
    [["aprovado_sem_pedido", null, null, "1.00", "webhook"], "mp_id nulo"],
    [["aprovado_sem_pedido", null, "", "1.00", "webhook"], "mp_id vazio"],
    [
      ["aprovado_sem_pedido", null, "    ", "1.00", "webhook"],
      "mp_id só com espaço",
    ],
    [
      ["aprovado_sem_pedido", null, "y".repeat(101), "1.00", "webhook"],
      "mp_id com 101 caracteres",
    ],
    [
      ["aprovado_sem_pedido", null, "r-1", "-0.01", "webhook"],
      "valor negativo",
    ],
    [
      ["aprovado_sem_pedido", null, "r-1", "10000000000", "webhook"],
      "valor acima de 9999999999.99",
    ],
    [["aprovado_sem_pedido", null, "r-1", "NaN", "webhook"], "valor NaN"],
    [
      ["aprovado_sem_pedido", null, "r-1", "Infinity", "webhook"],
      "valor infinito",
    ],
    [
      ["aprovado_sem_pedido", null, "r-1", "-Infinity", "webhook"],
      "valor infinito negativo",
    ],
  ]) {
    const r = await tentarAnotar(c, ...args);
    assert.equal(
      r.codigo,
      "22023",
      `recusa: ${rotulo} (${r.erro?.message ?? "gravou"})`,
    );
    assert.match(
      r.erro.detail ?? "",
      /^campo: p_/,
      `a recusa de ${rotulo} diz o campo`,
    );
  }
  // pedido_id que não é UUID nem chega à função (o cast do PostgREST recusa antes).
  assert.equal(
    (
      await tentarAnotar(
        c,
        "aprovado_sem_pedido",
        "nao-e-uuid",
        "r-2",
        "1.00",
        "webhook",
      )
    ).codigo,
    "22P02",
    "pedido_id que não é uuid é recusado no cast",
  );
  assert.deepEqual(await retrato(c), antes, "nenhuma recusa gravou");

  // Os CHECKs da tabela são a segunda fechadura: mesmo por fora da porta (como o dono), o inválido não entra.
  for (const [valores, rotulo] of [
    ["'c-1', 'tipo_estranho', 'webhook', 1.00, 1", "tipo"],
    ["'c-1', 'aprovado_sem_pedido', 'manual', 1.00, 1", "origem"],
    ["'c-1', 'aprovado_sem_pedido', 'webhook', -1.00, 1", "valor negativo"],
    ["'c-1', 'aprovado_sem_pedido', 'webhook', 'NaN', 1", "valor NaN"],
    ["'c-1', 'aprovado_sem_pedido', 'webhook', 1.00, 0", "vezes zero"],
    [
      "' c-1', 'aprovado_sem_pedido', 'webhook', 1.00, 1",
      "mp_id com espaço na ponta",
    ],
    ["'', 'aprovado_sem_pedido', 'webhook', 1.00, 1", "mp_id vazio"],
  ]) {
    const e = await tentar(c, () =>
      c.query(
        `INSERT INTO ${TAB} (mp_id, tipo, origem, valor, vezes, primeira_vez_em, ultima_vez_em) SELECT v.a, v.b, v.c, v.d::numeric, v.e, now(), now() FROM (VALUES (${valores})) AS v(a, b, c, d, e)`,
      ),
    );
    assert.equal(
      e?.code,
      "23514",
      `o CHECK recusa ${rotulo} (${e?.message ?? "entrou"})`,
    );
  }
  assert.deepEqual(await retrato(c), antes, "nenhum CHECK deixou linha");
}

// ---------------------------------------------------------------------------
// (b) linhas que já existiam + reaplicar 3x (LF e CRLF)
// ---------------------------------------------------------------------------
async function reaplicar(c) {
  await desfeita(c, async () => {
    await semente(c);
    const antesDe = await foto(c);
    const dados = await retrato(c);
    await c.query(MIGRATION);
    await c.query(MIGRATION.replace(/\n/g, "\r\n"));
    await c.query(MIGRATION);
    assert.deepEqual(
      await foto(c),
      antesDe,
      "reaplicar (LF, CRLF, LF) não muda OID, ACL, coluna, CHECK nem corpo",
    );
    assert.deepEqual(
      await retrato(c),
      dados,
      "reaplicar não toca as linhas que já existiam (nem deixa linha do pós-voo)",
    );
    assert.equal(
      (
        await c.query(
          `SELECT count(*)::int AS n FROM ${TAB} WHERE mp_id LIKE 'posvoo-%'`,
        )
      ).rows[0].n,
      0,
      "o pós-voo se desfaz por inteiro",
    );
  });
}

// ---------------------------------------------------------------------------
// (c) rollbacks
// ---------------------------------------------------------------------------
async function rollbacks(c) {
  await desfeita(c, async () => {
    await semente(c);
    const depois = await foto(c);
    const dados = await retrato(c);
    // O destrutivo recusa antes do comum, mesmo confirmado.
    let e = await tentar(c, async () => {
      await c.query(CONFIRMAR_APAGAR);
      await c.query(DESTRUTIVO);
    });
    assert.match(
      e?.message ?? "(apagou)",
      /ROLLBACK_COMUM_PRIMEIRO/,
      "destrutivo antes do comum",
    );
    for (const vez of [1, 2]) {
      await c.query(ROLLBACK);
      assert.equal(
        await funcoesPresentes(c),
        0,
        `rollback comum ${vez}: a função sai`,
      );
      assert.deepEqual(
        await retrato(c),
        dados,
        `rollback comum ${vez}: a tabela e as linhas ficam`,
      );
    }
    assert.deepEqual(
      (await foto(c)).tb,
      depois.tb,
      "o comum não mexe na tabela (OID, ACL, colunas, CHECKs)",
    );
    // Reaplicar depois do comum: a função volta e as linhas guardadas continuam lá.
    await c.query(MIGRATION);
    assert.deepEqual(
      semOid(await foto(c)),
      semOid(depois),
      "reaplicar depois do comum volta ao estado da migration",
    );
    assert.deepEqual(
      await retrato(c),
      dados,
      "e as linhas guardadas continuam",
    );
    await c.query(ROLLBACK);
    // Destrutivo: sem a confirmação.
    e = await tentar(c, () => c.query(DESTRUTIVO));
    assert.match(
      e?.message ?? "(apagou)",
      /SO_COM_O_DONO/,
      "destrutivo sem confirmação",
    );
    // Com a confirmação mas COM pendência aberta (seed-a e seed-c): recusa e nada some.
    e = await tentar(c, async () => {
      await c.query(CONFIRMAR_APAGAR);
      await c.query(DESTRUTIVO);
    });
    assert.match(
      e?.message ?? "(apagou)",
      /COM_PENDENCIA_ABERTA/,
      "destrutivo recusa pendência aberta",
    );
    assert.deepEqual(await retrato(c), dados, "a recusa não apagou nada");
    // Só a pendente de menos: ainda recusa; resolvidas todas, apaga (2x).
    await c.query(
      `UPDATE ${TAB} SET resolvida_em = now() WHERE mp_id = 'seed-a'`,
    );
    e = await tentar(c, async () => {
      await c.query(CONFIRMAR_APAGAR);
      await c.query(DESTRUTIVO);
    });
    assert.match(
      e?.message ?? "(apagou)",
      /COM_PENDENCIA_ABERTA/,
      "uma pendência só já basta para recusar",
    );
    await c.query(
      `UPDATE ${TAB} SET resolvida_em = now() WHERE resolvida_em IS NULL`,
    );
    for (const vez of [1, 2]) {
      await c.query(CONFIRMAR_APAGAR);
      await c.query(DESTRUTIVO);
      assert.equal(
        await retrato(c),
        "(sem tabela)",
        `destrutivo ${vez}: a tabela sai`,
      );
    }
    await c.query(MIGRATION);
    assert.deepEqual(
      semOid(await foto(c)),
      semOid(depois),
      "reaplicar depois do destrutivo recria tudo",
    );
    assert.equal((await retrato(c)).n, 0, "e a tabela renasce vazia");
  });
}

// ---------------------------------------------------------------------------
// (d) pré-voo da migration e dos rollbacks; pós-voo contra tabela que já existia com outro fecho
// ---------------------------------------------------------------------------
const LIMPAR = [ROLLBACK, CONFIRMAR_APAGAR, DESTRUTIVO];
const FUNCAO_OUTRO_CORPO =
  "CREATE OR REPLACE FUNCTION public.anotar_pagamento_sem_registro(p_tipo text, p_pedido_id uuid, p_mp_id text, p_valor numeric, p_origem text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN 'nova'; END $f$";
const SOBRECARGA =
  "CREATE FUNCTION public.anotar_pagamento_sem_registro(p int) RETURNS int LANGUAGE sql AS 'SELECT 1'";
const SABOTAGENS_PRE = [
  [
    "tabela com uma coluna a mais",
    [`ALTER TABLE ${TAB} ADD COLUMN intrusa int`],
  ],
  [
    "tabela com coluna de outro tipo",
    [`ALTER TABLE ${TAB} ALTER COLUMN valor TYPE numeric(14,2)`],
  ],
  [
    "tabela com coluna sem NOT NULL",
    [`ALTER TABLE ${TAB} ALTER COLUMN tipo DROP NOT NULL`],
  ],
  // O destrutivo recusa pendência aberta: as sementes saem antes (dentro do savepoint desfeito).
  [
    "outro objeto com o nome da tabela (view)",
    [
      `DELETE FROM ${TAB}`,
      ...LIMPAR,
      `CREATE VIEW ${TAB} AS SELECT 1::int AS mp_id`,
    ],
  ],
  ["porta com outro corpo", [FUNCAO_OUTRO_CORPO]],
  ["sobrecarga da porta", [SOBRECARGA]],
  ["porta só com outra assinatura", [`DROP FUNCTION ${FN}`, SOBRECARGA]],
];
// Tabela que já existia com a MESMA forma de colunas mas outro fecho: o pré-voo deixa passar (colunas iguais) e o pós-voo recusa.
// CREATE TABLE IF NOT EXISTS não conserta o que já existe, e dizer "fechada" sem conferir seria mentir.
const SABOTAGENS_POS = [
  [
    "CHECK do valor removido",
    `ALTER TABLE ${TAB} DROP CONSTRAINT pagamentos_sem_registro_valor_check`,
  ],
  [
    "CHECK do tipo removido",
    `ALTER TABLE ${TAB} DROP CONSTRAINT pagamentos_sem_registro_tipo_check`,
  ],
  [
    "default numa coluna",
    `ALTER TABLE ${TAB} ALTER COLUMN vezes SET DEFAULT 1`,
  ],
  [
    "política de leitura aberta",
    `CREATE POLICY aberta ON ${TAB} FOR SELECT TO anon USING (true)`,
  ],
  ["FORCE ROW LEVEL SECURITY", `ALTER TABLE ${TAB} FORCE ROW LEVEL SECURITY`],
  [
    "chave estrangeira em pedido_id",
    `ALTER TABLE ${TAB} ADD CONSTRAINT fk_intrusa FOREIGN KEY (pedido_id) REFERENCES public.marketplace_orders (id) NOT VALID`,
  ],
];
async function preVoo(c) {
  await desfeita(c, async () => {
    await semente(c);
    const base = await foto(c);
    const dados = await retrato(c);
    for (const [nome, sabotagem] of SABOTAGENS_PRE) {
      const e = await tentar(c, async () => {
        for (const s of sabotagem) await c.query(s);
        await c.query(MIGRATION);
      });
      assert.match(
        e?.message ?? "(aplicou)",
        /B1_BASELINE_DIVERGENT/,
        `pré-voo deveria recusar: ${nome}`,
      );
    }
    assert.deepEqual(await foto(c), base, "nenhuma recusa escreveu nada");
    assert.deepEqual(await retrato(c), dados);
    for (const [nome, sabotagem] of SABOTAGENS_POS) {
      const e = await tentar(c, async () => {
        await c.query(sabotagem);
        await c.query(MIGRATION);
      });
      assert.match(
        e?.message ?? "(aplicou)",
        /B2_POSVOO_DIVERGENTE/,
        `pós-voo deveria recusar: ${nome}`,
      );
    }
    assert.deepEqual(await foto(c), base, "nenhum pós-voo deixou escrita");
    assert.deepEqual(await retrato(c), dados);
    // A migration FECHA o que alguém abriu (REVOKE explícito): a tabela volta fechada, sem erro.
    const e2 = await tentar(c, async () => {
      await c.query(
        `GRANT SELECT, INSERT ON ${TAB} TO anon, authenticated, service_role`,
      );
      await c.query(MIGRATION);
      assert.equal(
        (await como(c, "anon", `SELECT * FROM ${TAB}`)).codigo,
        "42501",
        "reaplicar fechou o GRANT que alguém abriu",
      );
    });
    assert.equal(
      e2,
      null,
      `controle: GRANT aberto por fora é fechado pela migration (${e2?.message})`,
    );
    assert.equal(
      await tentar(c, () => c.query(MIGRATION)),
      null,
      "controle: sem sabotagem, a mesma base aplica",
    );
    // Os rollbacks: o comum recusa corpo desconhecido e sobrecarga; o destrutivo recusa tabela de outra forma.
    let r = await tentar(c, async () => {
      await c.query(FUNCAO_OUTRO_CORPO);
      await c.query(ROLLBACK);
    });
    assert.match(
      r?.message ?? "(desfez)",
      /B1_BASELINE_DIVERGENT/,
      "rollback comum recusa corpo desconhecido",
    );
    r = await tentar(c, async () => {
      await c.query(SOBRECARGA);
      await c.query(ROLLBACK);
    });
    assert.match(
      r?.message ?? "(desfez)",
      /B1_BASELINE_DIVERGENT/,
      "rollback comum recusa sobrecarga",
    );
    r = await tentar(c, async () => {
      await c.query(ROLLBACK);
      await c.query(`ALTER TABLE ${TAB} ADD COLUMN intrusa int`);
      await c.query(CONFIRMAR_APAGAR);
      await c.query(DESTRUTIVO);
    });
    assert.match(
      r?.message ?? "(apagou)",
      /B1_BASELINE_DIVERGENT/,
      "destrutivo recusa tabela de outra forma",
    );
    assert.deepEqual(
      await foto(c),
      base,
      "as recusas dos rollbacks não escreveram nada",
    );
  });
  return SABOTAGENS_PRE.length + SABOTAGENS_POS.length;
}

// ---------------------------------------------------------------------------
// (e) duas conexões reais na mesma cobrança; chamadas simultâneas
// ---------------------------------------------------------------------------
async function concorrencia(c, url) {
  await c.query("BEGIN");
  await c.query(`DELETE FROM ${TAB}`);
  await c.query("COMMIT");
  const a = new Client({ connectionString: url });
  const b = new Client({ connectionString: url });
  await a.connect();
  await b.connect();
  try {
    const pidB = (await b.query("SELECT pg_backend_pid() AS p")).rows[0].p;
    await a.query("BEGIN");
    await a.query("SET LOCAL ROLE service_role");
    const primeira = (
      await a.query(SQL_ANOTAR, [
        "aprovado_sem_pedido",
        null,
        "corrida-1",
        "7.00",
        "webhook",
      ])
    ).rows[0].r;
    await b.query("BEGIN");
    await b.query("SET LOCAL ROLE service_role");
    // B chega com a MESMA cobrança enquanto A ainda não confirmou: tem de ESPERAR a linha de A (não pode errar nem criar outra).
    const segunda = b.query(SQL_ANOTAR, [
      "aprovado_nao_confirmado",
      PEDIDO,
      "corrida-1",
      null,
      "varredura",
    ]);
    let esperando = false;
    for (let i = 0; i < 50 && !esperando; i++) {
      await new Promise((r) => setTimeout(r, 100));
      esperando =
        (
          await c.query(
            "SELECT wait_event_type = 'Lock' AS x FROM pg_stat_activity WHERE pid = $1",
            [pidB],
          )
        ).rows[0]?.x === true;
    }
    assert.equal(
      esperando,
      true,
      "a segunda anotação espera a linha da primeira",
    );
    await a.query("COMMIT");
    const resposta = (await segunda).rows[0].r;
    await b.query("COMMIT");
    assert.deepEqual(
      [primeira, resposta],
      ["nova", "repetida"],
      "uma 'nova' e uma 'repetida' (a ordem é a de quem chegou)",
    );
    assert.deepEqual(
      (
        await c.query(
          `SELECT tipo, pedido_id, valor::text AS valor, origem, vezes FROM ${TAB} WHERE mp_id = 'corrida-1'`,
        )
      ).rows,
      [
        {
          tipo: "aprovado_nao_confirmado",
          pedido_id: PEDIDO,
          valor: "7.00",
          origem: "webhook",
          vezes: 2,
        },
      ],
      "uma linha só: vezes 2, o tipo da última, o valor e a origem da primeira",
    );
  } finally {
    await a.end();
    await b.end();
  }
  // 12 chamadas SIMULTÂNEAS (autocommit, uma por conexão) na mesma cobrança: exatamente uma 'nova', 11 'repetida', vezes = 12.
  const clientes = await Promise.all(
    Array.from({ length: 12 }, async () => {
      const x = new Client({ connectionString: url });
      await x.connect();
      await x.query("SET ROLE service_role");
      return x;
    }),
  );
  try {
    const rs = await Promise.all(
      clientes.map((x, i) =>
        x.query(SQL_ANOTAR, [
          i % 2 ? "aprovado_sem_pedido" : "aprovado_nao_confirmado",
          null,
          "corrida-2",
          "5.00",
          i % 3 ? "webhook" : "varredura",
        ]),
      ),
    );
    const respostas = rs.map((r) => r.rows[0].r);
    assert.equal(
      respostas.filter((r) => r === "nova").length,
      1,
      `exatamente UMA 'nova' em 12 simultâneas (${respostas.join(",")})`,
    );
    assert.equal(
      respostas.filter((r) => r === "repetida").length,
      11,
      "e onze 'repetida'",
    );
    const l = (
      await c.query(`SELECT vezes FROM ${TAB} WHERE mp_id = 'corrida-2'`)
    ).rows;
    assert.deepEqual(
      l,
      [{ vezes: 12 }],
      "nenhuma chamada se perde: vezes = 12",
    );
    assert.equal(
      (
        await c.query(
          `SELECT count(*)::int AS n FROM ${TAB} WHERE mp_id = 'corrida-2'`,
        )
      ).rows[0].n,
      1,
      "uma linha só",
    );
  } finally {
    await Promise.all(clientes.map((x) => x.end()));
    await c.query(`DELETE FROM ${TAB}`); // o clone volta ao estado do apply: tabela vazia
  }
}

// ---------------------------------------------------------------------------
// (f) transação: sem COMMIT escondido; DDL aberta faz desistir em 5 s
// ---------------------------------------------------------------------------
async function transacao(c, url) {
  await c.query("BEGIN");
  for (const s of LIMPAR) await c.query(s);
  await c.query("COMMIT");
  try {
    await c.query("BEGIN");
    await c.query(MIGRATION);
    await c.query("ROLLBACK");
    assert.equal(
      await retrato(c),
      "(sem tabela)",
      "aplicar e desfazer não deixa a tabela: não há COMMIT dentro da migration",
    );
    assert.equal(await funcoesPresentes(c), 0, "nem a função");
    await c.query("BEGIN");
    await c.query(MIGRATION);
    await c.query("COMMIT");
    assert.equal(
      (await retrato(c)).n,
      0,
      "o apply COMMITADO não deixa linha do pós-voo",
    );
    const base = await foto(c);
    const outro = new Client({ connectionString: url });
    await outro.connect();
    try {
      await outro.query("BEGIN");
      await outro.query(`ALTER TABLE ${TAB} ENABLE ROW LEVEL SECURITY`);
      const t0 = Date.now();
      await c.query("BEGIN");
      let e = null;
      try {
        await c.query(MIGRATION);
      } catch (err) {
        e = err;
      } finally {
        await c.query("ROLLBACK");
      }
      const ms = Date.now() - t0;
      assert.equal(e?.code, "55P03", "DDL aberta na tabela: lock_timeout");
      assert(
        ms >= 4500 && ms < 20000,
        `desistiu em ${ms} ms (lock_timeout de 5 s)`,
      );
      await outro.query("ROLLBACK");
    } finally {
      await outro.end();
    }
    assert.deepEqual(await foto(c), base, "a desistência não escreveu nada");
  } finally {
    if ((await funcoesPresentes(c)) !== 1) {
      await c.query("BEGIN");
      await c.query(MIGRATION);
      await c.query("COMMIT");
    }
  }
}

// ---------------------------------------------------------------------------
// (g) as consultas 252a/252b, EXECUTADAS no catálogo real
// ---------------------------------------------------------------------------
async function consulta(c, nome) {
  const sql = fs.readFileSync(path.join(CONSULTAS, `${nome}.sql`), "utf8");
  assert.equal(CONF.contarStatements(sql), 1);
  await c.query("SAVEPOINT leitura_catalogo");
  try {
    await c.query("SET LOCAL ROLE authenticated");
    const rows = (await c.query(sql)).rows;
    assert.equal(
      CONF.estruturaDoRolFechado(rows, CONF.ROL_FECHADO_POR_CONSULTA[nome]),
      null,
      `${nome}: rol fechado`,
    );
    return rows
      .filter((r) => r.ok !== true)
      .map((r) => r.item)
      .sort();
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT leitura_catalogo");
  }
}
async function portao(c) {
  const item = (rol, inicio) => {
    const x = CONF.ROL_FECHADO_POR_CONSULTA[rol].filter((i) =>
      i.startsWith(inicio),
    );
    assert.equal(x.length, 1, `item de ${rol}: ${inicio}`);
    return x[0];
  };
  let defeitos = 0;
  const plantar = async (rol, sabotagem, esperados) => {
    await c.query("SAVEPOINT defeito");
    try {
      for (const s of [].concat(sabotagem)) await c.query(s);
      assert.deepEqual(
        await consulta(c, rol),
        esperados.map((i) => item(rol, i)).sort(),
        `${rol} com o defeito "${[].concat(sabotagem).join("; ").slice(0, 90)}" reprova exatamente o item certo`,
      );
      defeitos++;
    } finally {
      await c.query("ROLLBACK TO SAVEPOINT defeito");
    }
  };
  const FORMA = "pagamentos_sem_registro: tabela comum";
  const FECHADA = "pagamentos_sem_registro: RLS ligada";
  const CORPO = "anotar_pagamento_sem_registro: uma so";
  const EXEC = "anotar_pagamento_sem_registro: EXECUTE";
  const DONO = "a funcao tem o mesmo dono";
  await desfeita(c, async () => {
    await semente(c); // as linhas não mudam o veredito (as consultas não leem linha)
    assert.deepEqual(
      await consulta(c, A252),
      [],
      "252a positiva depois da migration",
    );
    assert.deepEqual(
      await consulta(c, B252),
      [
        item(B252, "pagamentos_sem_registro: a tabela"),
        item(B252, "anotar_pagamento_sem_registro"),
      ].sort(),
      "252b reprova só os dois objetos que a migration criou",
    );
    for (const [sabotagem, esperados] of [
      [`ALTER TABLE ${TAB} ADD COLUMN intrusa int`, [FORMA]],
      [`ALTER TABLE ${TAB} ALTER COLUMN vezes SET DEFAULT 1`, [FORMA]],
      [
        `ALTER TABLE ${TAB} DROP CONSTRAINT pagamentos_sem_registro_valor_check`,
        [FORMA],
      ],
      [
        `ALTER TABLE ${TAB} DROP CONSTRAINT pagamentos_sem_registro_tipo_check`,
        [FORMA],
      ],
      [`GRANT SELECT ON ${TAB} TO anon`, [FECHADA]],
      [`GRANT SELECT (mp_id) ON ${TAB} TO service_role`, [FECHADA]],
      [`GRANT SELECT ON ${TAB} TO PUBLIC`, [FECHADA]],
      [
        `CREATE POLICY aberta ON ${TAB} FOR SELECT TO anon USING (true)`,
        [FECHADA],
      ],
      [`ALTER TABLE ${TAB} FORCE ROW LEVEL SECURITY`, [FECHADA]],
      [FUNCAO_OUTRO_CORPO, [CORPO]],
      [`ALTER FUNCTION ${FN} SECURITY INVOKER`, [CORPO]],
      [`ALTER FUNCTION ${FN} STABLE`, [CORPO]],
      [`GRANT EXECUTE ON FUNCTION ${FN} TO anon`, [EXEC]],
      [`GRANT EXECUTE ON FUNCTION ${FN} TO authenticated`, [EXEC]],
      [`REVOKE EXECUTE ON FUNCTION ${FN} FROM service_role`, [EXEC]],
      [`GRANT EXECUTE ON FUNCTION ${FN} TO PUBLIC`, [EXEC]],
      [SOBRECARGA, [CORPO, EXEC, DONO]],
      [
        [
          "CREATE ROLE prova_1701_outro NOLOGIN",
          `ALTER FUNCTION ${FN} OWNER TO prova_1701_outro`,
        ],
        [DONO],
      ],
    ])
      await plantar(A252, sabotagem, esperados);
    // Depois dos dois rollbacks: a 252b é POSITIVA e a 252a reprova tudo menos o controle. (O destrutivo recusa pendência aberta: as sementes saem antes.)
    await c.query(`DELETE FROM ${TAB}`);
    for (const s of LIMPAR) await c.query(s);
    assert.deepEqual(
      await consulta(c, B252),
      [],
      "252b positiva antes da migration",
    );
    assert.deepEqual(
      await consulta(c, A252),
      CONF.ROL_FECHADO_POR_CONSULTA[A252]
        .filter((i) => !i.startsWith("controle"))
        .sort(),
      "252a reprova os 5 itens sem a migration",
    );
    for (const [sabotagem, esperados] of [
      [`CREATE TABLE ${TAB} (id int)`, ["pagamentos_sem_registro: a tabela"]],
      [SOBRECARGA, ["anotar_pagamento_sem_registro"]],
    ])
      await plantar(B252, sabotagem, esperados);
  });
  return defeitos;
}

// ---------------------------------------------------------------------------
// (h) MUTANTES: a MESMA prova de comportamento tem de cair com cada defeito; e o pós-voo de cada um recusa sozinho.
// ---------------------------------------------------------------------------
const SEM_CONFERENCIA = (sql) =>
  sql
    .replace(
      new RegExp(
        `DO \\$preflight_${VERSAO}\\$[\\s\\S]*?END \\$preflight_${VERSAO}\\$;\\n?`,
      ),
      "",
    )
    .replace(
      new RegExp(
        `DO \\$posvoo_${VERSAO}\\$[\\s\\S]*?END \\$posvoo_${VERSAO}\\$;\\n?`,
      ),
      "",
    );
const trocar = (sql, de, para) => {
  assert.equal(
    sql.split(de).length,
    2,
    `mutante: o trecho tem de aparecer UMA vez: ${de.slice(0, 60)}`,
  );
  return sql.replace(de, () => para);
};
const GRANT_PORTA =
  "GRANT EXECUTE ON FUNCTION public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text) TO service_role;";
const MUTANTES = [
  [
    "GRANT da porta da edge ao anon",
    (s) =>
      trocar(
        s,
        GRANT_PORTA,
        GRANT_PORTA.replace("TO service_role;", "TO service_role, anon;"),
      ),
    "anon não executa a porta da edge",
  ],
  [
    "tabela sem o REVOKE (fica aberta ao que o Supabase concede por padrão)",
    (s) =>
      trocar(
        s,
        "REVOKE ALL ON TABLE public.pagamentos_sem_registro FROM PUBLIC, anon, authenticated, service_role;",
        "-- (sem o revoke)",
      ),
    "não faz",
  ],
  [
    "porta sem SECURITY DEFINER (grava como o chamador)",
    (s) =>
      trocar(
        s,
        " SECURITY DEFINER\n SET search_path = public, pg_temp\nAS $function$",
        " SECURITY INVOKER\n SET search_path = public, pg_temp\nAS $function$",
      ),
    "service_role executa a porta da edge",
  ],
  [
    "o tipo não atualiza na repetida",
    (s) => trocar(s, "    tipo = EXCLUDED.tipo,\n", "    tipo = t.tipo,\n"),
    "o tipo se atualiza",
  ],
  [
    "vezes não soma",
    (s) => trocar(s, "vezes = t.vezes + 1", "vezes = t.vezes"),
    "vezes soma 1",
  ],
  [
    "o valor novo nulo apaga o valor antigo",
    (s) =>
      trocar(
        s,
        "valor = COALESCE(EXCLUDED.valor, t.valor),",
        "valor = EXCLUDED.valor,",
      ),
    "o valor fica quando o novo vem nulo",
  ],
  [
    "a repetida reabre a cobrança resolvida",
    (s) =>
      trocar(
        s,
        "vezes = t.vezes + 1\n",
        "vezes = t.vezes + 1,\n    resolvida_em = NULL\n",
      ),
    "resolvida continua resolvida",
  ],
  [
    "a origem anda para a última",
    (s) =>
      trocar(
        s,
        "    tipo = EXCLUDED.tipo,\n",
        "    tipo = EXCLUDED.tipo,\n    origem = EXCLUDED.origem,\n",
      ),
    "a origem é a da 1a vez",
  ],
  [
    "responde sempre 'nova'",
    (s) =>
      trocar(
        s,
        "RETURNING (xmax = 0) INTO v_nova;",
        "RETURNING true INTO v_nova;",
      ),
    "devolve 'repetida'",
  ],
  [
    "sem a guarda do valor",
    (s) =>
      trocar(
        s,
        "IF p_valor IS NOT NULL AND (p_valor < 0 OR p_valor > 9999999999.99) THEN",
        "IF false THEN",
      ),
    "recusa: valor negativo",
  ],
  [
    "sem aparar o espaço do mp_id",
    (s) => trocar(s, "v_mp_id := btrim(p_mp_id);", "v_mp_id := p_mp_id;"),
    "anotar(  ORD-ESP  ) falhou",
  ],
];
async function mutantes(c) {
  const rodar = (sql) =>
    desfeita(c, async () => {
      // Tira a função E a tabela (vazia no clone): o mutante que mexe no fecho da tabela só aparece se a tabela for recriada por ele.
      for (const s of LIMPAR) await c.query(s);
      await c.query(sql);
      await comportamento(c);
    });
  await rodar(SEM_CONFERENCIA(MIGRATION)); // controle: verde
  let mortos = 0;
  for (const [nome, muta, fragmento] of MUTANTES) {
    const alterada = SEM_CONFERENCIA(muta(MIGRATION));
    assert.notEqual(
      alterada,
      SEM_CONFERENCIA(MIGRATION),
      `mutante "${nome}" não mudou nada`,
    );
    let motivo = null;
    try {
      await rodar(alterada);
    } catch (e) {
      motivo = e;
    }
    assert(motivo, `MUTANTE SOBREVIVEU: ${nome}`);
    assert.equal(
      motivo.code,
      "ERR_ASSERTION",
      `mutante "${nome}" morreu por erro inesperado (e não por asserção): ${motivo.message}`,
    );
    assert(
      motivo.message.includes(fragmento),
      `mutante "${nome}" morreu pelo motivo errado (esperava "${fragmento}"): ${motivo.message.split("\n")[0]}`,
    );
    // O mesmo defeito COM as conferências: o pré/pós-voo recusa sem deixar nada.
    await desfeita(c, async () => {
      for (const s of LIMPAR) await c.query(s);
      const e = await tentar(c, () => c.query(muta(MIGRATION)));
      assert.match(
        e?.message ?? "(aplicou)",
        /B2_POSVOO_DIVERGENTE/,
        `pós-voo deveria recusar: ${nome}`,
      );
    });
    mortos++;
    console.log(
      `    mutante morto: ${nome}: ${motivo.message.split("\n")[0].slice(0, 150)}`,
    );
  }
  return mortos;
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: url });
  await c.connect();
  let provas = 0;
  const provar = async (nome, fn) => {
    const r = await fn();
    provas++;
    console.log(`  ok ${provas}: ${nome}`);
    return r;
  };
  try {
    assert.equal(
      await funcoesPresentes(c),
      1,
      "o clone deve estar com a migration aplicada",
    );
    assert.equal(
      (await retrato(c)).n,
      0,
      "a tabela nasce vazia no apply (o pós-voo não deixa linha)",
    );
    await provar(
      "comportamento: porta só do service_role, tabela fechada, nova/repetida, o que o upsert guarda e o que nunca muda, limites do valor, 13 recusas 22023 e 7 CHECKs sem gravar",
      () => desfeita(c, () => comportamento(c)),
    );
    await provar(
      "linhas que já existiam + reaplicar 3x (LF e CRLF): nada muda, o pós-voo não deixa linha",
      () => reaplicar(c),
    );
    await provar(
      "rollback comum (2x) mantém a tabela; destrutivo só com APAGAR, depois do comum e sem pendência aberta; reaplicar volta",
      () => rollbacks(c),
    );
    const recusas = await provar(
      "pré-voo e pós-voo recusam estado divergente sem escrever; os rollbacks também",
      () => preVoo(c),
    );
    await provar(
      "duas conexões reais na mesma cobrança e 12 chamadas simultâneas: uma só 'nova', nenhuma se perde",
      () => concorrencia(c, url),
    );
    await provar(
      "transação: sem COMMIT escondido; DDL aberta faz a reaplicação desistir em 5 s",
      () => transacao(c, url),
    );
    const defeitos = await provar(
      "consultas 252a/252b: catálogo real, defeitos plantados, rollbacks",
      () => portao(c),
    );
    const mortos = await provar("mutantes da migration", () => mutantes(c));
    console.log(
      `\no-dinheiro-sem-registro-fica-anotado-viva: ${provas} provas ok; ${recusas} recusas do pré/pós-voo; ${defeitos} defeitos plantados nas consultas; ${mortos} mutantes mortos`,
    );
    anexarAoSummary(
      "Dinheiro sem registro fica anotado (PG17)",
      `${provas} provas, ${defeitos} defeitos plantados nas consultas 252a/252b, ${mortos} mutantes mortos.`,
    );
  } finally {
    await c.end();
  }
}
main().catch((e) =>
  falhar("O_DINHEIRO_SEM_REGISTRO_FICA_ANOTADO", e.stack || e.message),
);
