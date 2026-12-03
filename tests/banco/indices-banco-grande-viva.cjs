"use strict";
/* eslint-disable security/detect-non-literal-fs-filename --
 * Arquivos SQL locais do repositorio, todos com nomes literais fechados. */
/* eslint-disable security/detect-object-injection --
 * Toda chave indexada vem de constante fechada deste arquivo (CONSULTA, INDICES) ou do catalogo do Postgres efemero. */
/**
 * PROVA VIVA da migration 20261707000000_indices_banco_grande.sql (Grupo 1 — Escala 300 / banco grande
 * 15k-50k pedidos) contra o Postgres 17 EFEMERO com as migrations aplicadas do zero (rpc-ci, job do
 * dinheiro). Nunca conecta em banco de loja. Roda num CLONE proprio (rodar-isolado.cjs) que some no fim.
 *
 * O que prova:
 *  (a) 260b antes (9/9 ok, rol fechado, papel authenticated + transaction_read_only) e 260a no estado
 *      recem-migrado (8/8 ok, rol fechado);
 *  (b) apply da 20261707000000 + 2a passada em LF, CRLF e LF (idempotencia bloqueante, sem alterar
 *      catalogo nem dados);
 *  (c) 260a depois (8/8 ok + rol fechado) e defeitos plantados em cada classe critica (sem INCLUDE em
 *      devolucoes, sem NULLS LAST no historico, UNIQUE em reviews, colunas erradas, nome ocupado na 260b);
 *  (d) pre-voo recusando indice alheio (B1_BASELINE_DIVERGENT) nos dois sentidos (migration e rollback,
 *      usando SAVEPOINT para nao abortar a transacao) + mutantes da propria migration (B2_POSVOO_DIVERGENTE
 *      e CONCURRENTLY 25001);
 *  (e) rollback manual (2x idempotente, mesma ordem de locks da migration) + 260b pos-rollback + re-apply
 *      volta 260a 8/8 ok + lock_timeout de 5 s (55P03) com 2 conexoes reais sem deixar COMMIT escondido;
 *  (f) EXPLAIN com massa sintetica (2.000 linhas por tabela + VACUUM ANALYZE) confirmando que o planner
 *      PG 17 usa todos os 7 indices (incluindo Index Only Scan em devolucoes e BitmapOr em reviews) e,
 *      depois do rollback, nao cita nenhum dos 7.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@localhost:<porta>/postgres \
 *        node tests/banco/rodar-isolado.cjs tests/banco/indices-banco-grande-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const RAIZ = path.join(__dirname, "../..");
const NOME = "20261707000000_indices_banco_grande.sql";
const ler = (rel) =>
  fs.readFileSync(path.join(RAIZ, rel), "utf8").replace(/\r/g, "");
const MIGRATION = ler(`supabase/migrations/${NOME}`);
const ROLLBACK = ler(`supabase/migrations/rollback-manual-${NOME}`);
// eslint-disable-next-line security/detect-non-literal-require -- caminho constante do proprio repositorio
const CONF = require(
  path.join(RAIZ, "scripts", "publicacao", "conferir-banco.cjs"),
);
const A260 = "260a-conferir-indices-banco-grande-aplicado";
const B260 = "260b-antes-indices-banco-grande-ausente";
const CONSULTA = {
  [A260]: ler(`scripts/publicacao/consultas/${A260}.sql`),
  [B260]: ler(`scripts/publicacao/consultas/${B260}.sql`),
};
const ROL_A = CONF.ROL_FECHADO_POR_CONSULTA[A260];
const ROL_B = CONF.ROL_FECHADO_POR_CONSULTA[B260];

const INDICES = [
  "idx_marketplace_orders_entregues_sem_pagamento",
  "idx_marketplace_orders_cancelados_pagos",
  "idx_marketplace_orders_reconciliacao_pendente",
  "idx_marketplace_orders_payment_status_created_id",
  "idx_order_history_cancelado_por_pedido",
  "idx_devolucoes_reembolso_manual_concluida",
  "idx_reviews_status_pendente",
];

const SO = (rol, ...trechos) =>
  rol.filter((item) => trechos.some((t) => item.startsWith(t))).sort();

async function emTransacao(c, acao) {
  await c.query("BEGIN");
  try {
    return await acao();
  } finally {
    await c.query("ROLLBACK");
  }
}

async function recusa(c, sql, padrao) {
  await c.query("SAVEPOINT recusa1707");
  try {
    await assert.rejects(() => c.query(sql), padrao);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa1707");
    await c.query("RELEASE SAVEPOINT recusa1707");
  }
}

async function consulta(c, nome) {
  await c.query("SAVEPOINT consulta1707");
  try {
    assert.equal(CONF.contarStatements(CONSULTA[nome]), 1, `${nome}: 1 stmt`);
    await c.query("SET LOCAL ROLE authenticated");
    await c.query("SET LOCAL transaction_read_only = on");
    const { rows } = await c.query(CONSULTA[nome]);
    const rol = CONF.ROL_FECHADO_POR_CONSULTA[nome];
    assert.equal(
      CONF.estruturaDoRolFechado(rows, rol),
      null,
      `${nome}: estrutura do rol fechado`,
    );
    for (const l of rows) {
      assert.equal(typeof l.ok, "boolean", `${nome}: ok nao booleano`);
    }
    const oks = rows.map((l) => l.ok);
    assert.deepEqual(
      oks,
      [...oks].sort((x, y) => Number(x) - Number(y)),
      `${nome}: reprovadas primeiro`,
    );
    return rows
      .filter((l) => !l.ok)
      .map((l) => l.item)
      .sort();
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT consulta1707");
    await c.query("RELEASE SAVEPOINT consulta1707");
  }
}

async function existe(c) {
  const r = await c.query(
    `SELECT n AS nome, to_regclass('public.' || n) IS NOT NULL AS presente
       FROM unnest($1::text[]) AS n
      ORDER BY n`,
    [INDICES],
  );
  return Object.fromEntries(r.rows.map((l) => [l.nome, l.presente]));
}

async function retrato(c) {
  const r = await c.query(
    `SELECT c.relname AS nome,
            t.relname AS tabela,
            i.indisunique,
            i.indisvalid,
            i.indisready,
            i.indislive,
            i.indnatts,
            i.indnkeyatts,
            (i.indpred IS NOT NULL) AS parcial,
            pg_get_indexdef(i.indexrelid) AS def
       FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
       JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname = ANY($1::text[])
      ORDER BY c.relname`,
    [INDICES],
  );
  return r.rows;
}

async function dados(c) {
  const r = await c.query(
    `SELECT
       (SELECT md5(COALESCE(string_agg(o.id::text || ':' || COALESCE(o.status, '') || ':' || COALESCE(o.payment_status, ''), '|' ORDER BY o.id), '')) FROM public.marketplace_orders o) AS orders,
       (SELECT md5(COALESCE(string_agg(h.id::text || ':' || h.new_status, '|' ORDER BY h.id), '')) FROM public.marketplace_order_history h) AS history,
       (SELECT md5(COALESCE(string_agg(d.id::text || ':' || d.status || ':' || d.reembolso_manual::text, '|' ORDER BY d.id), '')) FROM public.devolucoes d) AS devolucoes,
       (SELECT md5(COALESCE(string_agg(r.id::text || ':' || r.status, '|' ORDER BY r.id), '')) FROM public.reviews r) AS reviews`,
  );
  return r.rows[0];
}

async function plano(c, sql, { forcar = false } = {}) {
  await c.query("SAVEPOINT plano1707");
  try {
    if (forcar) {
      await c.query("SET LOCAL enable_seqscan = off");
      await c.query("SET LOCAL enable_sort = off");
    }
    const r = await c.query(`EXPLAIN (COSTS OFF) ${sql}`);
    return r.rows.map((l) => l["QUERY PLAN"]).join("\n");
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT plano1707");
    await c.query("RELEASE SAVEPOINT plano1707");
  }
}

const TODOS_PRESENTES = Object.fromEntries(INDICES.map((n) => [n, true]));
const TODOS_AUSENTES = Object.fromEntries(INDICES.map((n) => [n, false]));

// ---------------------------------------------------------------------------
// Provas
// ---------------------------------------------------------------------------

const PROVAS = [];
const provar = (nome, corpo) => PROVAS.push({ nome, corpo });

provar(
  "(a) banco recem-migrado tem os 7 indices (260a 8/8 ok, 260b reprova so os 7 nomes); sem a migration, 260b fica 9/9 ok e 260a reprova so os 7",
  async (c) => {
    assert.deepEqual(await existe(c), TODOS_PRESENTES);
    assert.equal((await retrato(c)).length, 7);
    await emTransacao(c, async () => {
      assert.deepEqual(await consulta(c, A260), []);
      assert.deepEqual(await consulta(c, B260), SO(ROL_B, "idx_"));
      await c.query(ROLLBACK);
      assert.deepEqual(await existe(c), TODOS_AUSENTES);
      assert.deepEqual(await consulta(c, B260), []);
      assert.deepEqual(await consulta(c, A260), SO(ROL_A, "idx_"));
    });
  },
);

provar(
  "(b) apply + 2a passada (LF, CRLF, LF): idempotencia bloqueante sem alterar catalogo nem dados",
  async (c) => {
    await emTransacao(c, async () => {
      const esperado = await retrato(c);
      const dadoAntes = await dados(c);
      await c.query(ROLLBACK);
      assert.deepEqual(await existe(c), TODOS_AUSENTES);
      for (const texto of [
        MIGRATION,
        MIGRATION.replace(/\n/g, "\r\n"),
        MIGRATION,
      ]) {
        await c.query(texto);
        assert.deepEqual(await retrato(c), esperado);
        assert.deepEqual(await dados(c), dadoAntes);
        assert.deepEqual(await consulta(c, A260), []);
      }
    });
  },
);

provar(
  "(c) 260a (8/8 ok + rol fechado) e 260b (9/9 ok): defeitos plantados reprovam exatamente o item certo",
  async (c) => {
    const defeitosA = [
      [
        "devolucoes sem INCLUDE",
        "DROP INDEX public.idx_devolucoes_reembolso_manual_concluida; CREATE INDEX idx_devolucoes_reembolso_manual_concluida ON public.devolucoes (order_id) WHERE status = 'concluida' AND reembolso_manual",
        "idx_devolucoes_reembolso_manual_concluida:",
      ],
      [
        "historico sem NULLS LAST",
        "DROP INDEX public.idx_order_history_cancelado_por_pedido; CREATE INDEX idx_order_history_cancelado_por_pedido ON public.marketplace_order_history (order_id, created_at DESC) WHERE new_status = 'cancelled'",
        "idx_order_history_cancelado_por_pedido:",
      ],
      [
        "reviews UNIQUE",
        "DROP INDEX public.idx_reviews_status_pendente; CREATE UNIQUE INDEX idx_reviews_status_pendente ON public.reviews (created_at DESC) WHERE status = 'pendente'",
        "idx_reviews_status_pendente:",
      ],
      [
        "orders payment_status sem id",
        "DROP INDEX public.idx_marketplace_orders_payment_status_created_id; CREATE INDEX idx_marketplace_orders_payment_status_created_id ON public.marketplace_orders (payment_status, created_at DESC)",
        "idx_marketplace_orders_payment_status_created_id:",
      ],
      [
        "reconciliacao sem expirado no predicado",
        "DROP INDEX public.idx_marketplace_orders_reconciliacao_pendente; CREATE INDEX idx_marketplace_orders_reconciliacao_pendente ON public.marketplace_orders (expires_at DESC) WHERE gateway_payment_id IS NOT NULL AND paid_at IS NULL AND payment_status = 'aguardando'",
        "idx_marketplace_orders_reconciliacao_pendente:",
      ],
    ];
    for (const [rotulo, plantio, prefixo] of defeitosA) {
      await emTransacao(c, async () => {
        await c.query(plantio);
        assert.deepEqual(
          await consulta(c, A260),
          SO(ROL_A, prefixo),
          `260a, ${rotulo}`,
        );
      });
    }
    await emTransacao(c, async () => {
      await c.query(ROLLBACK);
      await c.query(
        "CREATE INDEX idx_reviews_status_pendente ON public.reviews (id)",
      );
      assert.deepEqual(
        await consulta(c, B260),
        SO(ROL_B, "idx_reviews_status_pendente:"),
        "260b: nome ocupado",
      );
    });
  },
);

provar(
  "(d) pre-voo B1_BASELINE_DIVERGENT recusa indice alheio nos dois sentidos (migration e rollback, via SAVEPOINT) + mutantes da migration",
  async (c) => {
    const plantiosPreVooMig = [
      [
        "outra coluna em reviews",
        "CREATE INDEX idx_reviews_status_pendente ON public.reviews (id)",
        /B1_BASELINE_DIVERGENT: public\.idx_reviews_status_pendente ja existe/,
      ],
      [
        "UNIQUE em reviews",
        "CREATE UNIQUE INDEX idx_reviews_status_pendente ON public.reviews (created_at DESC) WHERE status = 'pendente'",
        /B1_BASELINE_DIVERGENT: public\.idx_reviews_status_pendente ja existe/,
      ],
      [
        "devolucoes sem INCLUDE",
        "CREATE INDEX idx_devolucoes_reembolso_manual_concluida ON public.devolucoes (order_id) WHERE status = 'concluida' AND reembolso_manual",
        /B1_BASELINE_DIVERGENT: public\.idx_devolucoes_reembolso_manual_concluida ja existe/,
      ],
      [
        "historico sem NULLS LAST",
        "CREATE INDEX idx_order_history_cancelado_por_pedido ON public.marketplace_order_history (order_id, created_at DESC) WHERE new_status = 'cancelled'",
        /B1_BASELINE_DIVERGENT: public\.idx_order_history_cancelado_por_pedido ja existe/,
      ],
      [
        "nome do indice em outra tabela",
        "CREATE INDEX idx_marketplace_orders_cancelados_pagos ON public.reviews (created_at DESC)",
        /B1_BASELINE_DIVERGENT: public\.idx_marketplace_orders_cancelados_pagos ja existe/,
      ],
      [
        "tabela homonima",
        "CREATE TABLE public.idx_marketplace_orders_entregues_sem_pagamento (x int)",
        /B1_BASELINE_DIVERGENT: public\.idx_marketplace_orders_entregues_sem_pagamento ja existe/,
      ],
    ];
    for (const [rotulo, plantio, erro] of plantiosPreVooMig) {
      await emTransacao(c, async () => {
        await c.query(ROLLBACK);
        await c.query(plantio);
        const antes = await existe(c);
        await recusa(c, MIGRATION, erro);
        assert.deepEqual(await existe(c), antes, `${rotulo}: escreveu`);
      });
    }

    const plantiosPreVooRb = [
      [
        "reviews UNIQUE",
        "DROP INDEX public.idx_reviews_status_pendente; CREATE UNIQUE INDEX idx_reviews_status_pendente ON public.reviews (id)",
      ],
      [
        "devolucoes sem INCLUDE",
        "DROP INDEX public.idx_devolucoes_reembolso_manual_concluida; CREATE INDEX idx_devolucoes_reembolso_manual_concluida ON public.devolucoes (order_id) WHERE status = 'concluida' AND reembolso_manual",
      ],
      [
        "historico sem NULLS LAST",
        "DROP INDEX public.idx_order_history_cancelado_por_pedido; CREATE INDEX idx_order_history_cancelado_por_pedido ON public.marketplace_order_history (order_id, created_at DESC) WHERE new_status = 'cancelled'",
      ],
    ];
    for (const [rotulo, plantio] of plantiosPreVooRb) {
      await emTransacao(c, async () => {
        await c.query(plantio);
        await recusa(c, ROLLBACK, /B1_BASELINE_DIVERGENT:/);
        assert.deepEqual(
          await existe(c),
          TODOS_PRESENTES,
          `${rotulo}: rollback derrubou algo`,
        );
      });
    }

    const mutantesMig = [
      {
        nome: "devolucoes sem INCLUDE",
        de: "CREATE INDEX IF NOT EXISTS idx_devolucoes_reembolso_manual_concluida\n  ON public.devolucoes (order_id) INCLUDE (valor_reembolso)",
        para: "CREATE INDEX IF NOT EXISTS idx_devolucoes_reembolso_manual_concluida\n  ON public.devolucoes (order_id)",
        erro: /B2_POSVOO_DIVERGENTE: public\.idx_devolucoes_reembolso_manual_concluida/,
      },
      {
        nome: "historico sem NULLS LAST",
        de: "CREATE INDEX IF NOT EXISTS idx_order_history_cancelado_por_pedido\n  ON public.marketplace_order_history (order_id, created_at DESC NULLS LAST)",
        para: "CREATE INDEX IF NOT EXISTS idx_order_history_cancelado_por_pedido\n  ON public.marketplace_order_history (order_id, created_at DESC)",
        erro: /B2_POSVOO_DIVERGENTE: public\.idx_order_history_cancelado_por_pedido/,
      },
      {
        nome: "CONCURRENTLY proibido em transacao",
        de: "CREATE INDEX IF NOT EXISTS idx_reviews_status_pendente\n  ON public.reviews (created_at DESC)",
        para: "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_reviews_status_pendente\n  ON public.reviews (created_at DESC)",
        erro: { code: "25001" },
      },
    ];
    for (const m of mutantesMig) {
      assert.equal(
        MIGRATION.split(m.de).length - 1,
        1,
        `${m.nome}: deve atingir exatamente 1 ocorrencia na DDL`,
      );
      const pos = MIGRATION.indexOf(m.de);
      assert.equal(
        pos === 0 || MIGRATION.slice(pos - 1, pos) === "\n",
        true,
        `${m.nome}: ocorrencia deve comecar na coluna 1 da DDL (fora de comentario)`,
      );
      const mut = MIGRATION.replace(m.de, () => m.para);
      assert.notEqual(mut, MIGRATION, m.nome);
      await emTransacao(c, async () => {
        await c.query(ROLLBACK);
        await recusa(c, mut, m.erro);
        assert.deepEqual(await existe(c), TODOS_AUSENTES, m.nome);
      });
    }
  },
);

provar(
  "(e) rollback manual (2x idempotente) + 260b pos-rollback + re-apply volta 260a + lock_timeout 5s com 2 conexoes (sem COMMIT escondido)",
  async (c, url) => {
    await emTransacao(c, async () => {
      const antes = await retrato(c);
      const dadoAntes = await dados(c);
      await c.query(ROLLBACK);
      assert.deepEqual(await existe(c), TODOS_AUSENTES);
      assert.deepEqual(await dados(c), dadoAntes, "rollback alterou dado");
      await c.query(ROLLBACK);
      assert.deepEqual(await existe(c), TODOS_AUSENTES, "rollback 2x");
      assert.deepEqual(await consulta(c, B260), []);
      assert.deepEqual(await consulta(c, A260), SO(ROL_A, "idx_"));
      await c.query(MIGRATION);
      assert.deepEqual(await retrato(c), antes);
      assert.deepEqual(await consulta(c, A260), []);
      assert.deepEqual(await dados(c), dadoAntes, "re-apply alterou dado");
    });

    // Lock timeout de 5s com 2 conexoes reais: com marketplace_order_history ocupada,
    // a migration desiste em 55P03 e nenhum dos 4 indices anteriores de marketplace_orders fica.
    await c.query("BEGIN");
    await c.query(ROLLBACK);
    await c.query("COMMIT");
    const outra = new Client({ connectionString: url });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query(
        "LOCK TABLE public.marketplace_order_history IN ROW EXCLUSIVE MODE",
      );
      await c.query("BEGIN");
      const t0 = Date.now();
      let erro = null;
      try {
        await c.query(MIGRATION);
      } catch (e) {
        erro = e;
      }
      const ms = Date.now() - t0;
      await c.query("ROLLBACK");
      assert.ok(erro, "migration passou com a trava ocupada");
      assert.equal(erro.code, "55P03", `${erro.code} ${erro.message}`);
      assert.ok(ms >= 4500 && ms < 20000, `desistiu em ${ms} ms`);
      assert.deepEqual(
        await existe(c),
        TODOS_AUSENTES,
        "ficou indice gravado apos lock_timeout (COMMIT escondido?)",
      );
      console.log(
        `   lock_timeout ok: desistiu em ${ms} ms (55P03) sem residuo`,
      );
    } finally {
      await outra.query("ROLLBACK").catch(() => {});
      await outra.end();
    }
    await c.query("BEGIN");
    await c.query(MIGRATION);
    await c.query("COMMIT");
    await emTransacao(c, async () => {
      assert.deepEqual(await consulta(c, A260), []);
    });
  },
);

const VOL = (prefixo, g) =>
  `('${prefixo}-0000-4000-8000-' || lpad((${g})::text, 12, '0'))::uuid`;

async function semearMassaSintetica(c) {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, customer_name, customer_data, status, total, subtotal, canal, payment_method, payment_status, created_at, updated_at, paid_at, expires_at, gateway_payment_id, metodo_online)
     SELECT
       ${VOL("b7070000", "g")},
       'Massa1707 ' || g,
       '{}'::jsonb,
       CASE WHEN g % 100 = 0 THEN 'cancelled' ELSE 'delivered' END,
       100,
       100,
       'online',
       'online',
       CASE
         WHEN g % 100 = 0 AND g % 500 = 0 THEN 'pago'
         WHEN g % 100 = 0 THEN 'expirado'
         WHEN g % 200 = 1 THEN NULL
         WHEN g % 250 = 2 THEN 'aguardando'
         WHEN g % 250 = 3 THEN 'expirado'
         WHEN g % 20 = 5 THEN 'recebido_na_entrega'
         ELSE 'pago'
       END,
       now() - make_interval(mins => g),
       now() - make_interval(mins => g),
       CASE WHEN g % 250 IN (2, 3) OR g % 200 = 1 THEN NULL ELSE now() - make_interval(mins => g) END,
       now() - make_interval(mins => g % 300),
       'gw1707_' || g,
       'pix'
     FROM generate_series(1, 2000) AS g`,
  );
  await c.query(
    `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
     SELECT
       ${VOL("b7070000", "g")},
       'processing',
       CASE WHEN g % 20 = 0 THEN 'cancelled' ELSE 'delivered' END,
       CASE WHEN g % 100 = 0 THEN NULL ELSE now() - make_interval(mins => g) END
     FROM generate_series(1, 2000) AS g`,
  );
  await c.query(
    `INSERT INTO public.devolucoes
       (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade, metodo_retorno, status, valor_itens, valor_reembolso, reembolso_manual, prazo_ate, politica)
     SELECT
       'DEV-1707-' || g,
       ${VOL("b7070000", "g")},
       ${VOL("b7070001", "g")},
       'arrependimento',
       'desisti',
       'reembolso',
       'local',
       'entrega_na_loja',
       CASE WHEN g % 50 = 0 THEN 'concluida' ELSE 'solicitada' END,
       49.90,
       49.90,
       (g % 100 = 0),
       CURRENT_DATE,
       '{}'::jsonb
     FROM generate_series(1, 2000) AS g`,
  );
  await c.query(
    `INSERT INTO public.reviews (product_id, user_id, rating, comment, created_at, status, merchant_reply)
     SELECT
       ${VOL("b7070002", "1")},
       ${VOL("b7070001", "g")},
       5,
       'Avaliacao 1707',
       now() - make_interval(mins => g),
       CASE WHEN g % 200 = 0 THEN 'pendente' ELSE 'publicada' END,
       CASE WHEN g % 150 = 0 THEN NULL ELSE 'Obrigado!' END
     FROM generate_series(1, 2000) AS g`,
  );
  await c.query("SET LOCAL session_replication_role = origin");
  await c.query("COMMIT");
  await c.query(
    "VACUUM ANALYZE public.marketplace_orders, public.marketplace_order_history, public.devolucoes, public.reviews",
  );
}

const ALVOS_EXPLAIN = [
  {
    indice: "idx_marketplace_orders_entregues_sem_pagamento",
    sql: `SELECT id FROM public.marketplace_orders
           WHERE status = 'delivered' AND payment_status IS NULL
           ORDER BY updated_at DESC, id LIMIT 20`,
  },
  {
    indice: "idx_marketplace_orders_cancelados_pagos",
    sql: `SELECT id FROM public.marketplace_orders
           WHERE status = 'cancelled'
             AND payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
           ORDER BY payment_status, paid_at`,
  },
  {
    indice: "idx_marketplace_orders_reconciliacao_pendente",
    sql: `SELECT id FROM public.marketplace_orders
           WHERE gateway_payment_id IS NOT NULL
             AND paid_at IS NULL
             AND (payment_status = 'expirado'
                  OR (payment_status = 'aguardando'
                      AND status IN ('pending', 'processing', 'shipping', 'delivered', 'cancelled')))
             AND expires_at > now() - interval '24 hours'
           ORDER BY expires_at DESC LIMIT 50`,
  },
  {
    indice: "idx_marketplace_orders_payment_status_created_id",
    sql: `SELECT id FROM public.marketplace_orders
           WHERE payment_status = 'recebido_na_entrega'
           ORDER BY created_at DESC, id ASC LIMIT 20`,
  },
  {
    indice: "idx_order_history_cancelado_por_pedido",
    sql: `SELECT created_at FROM public.marketplace_order_history
           WHERE order_id = 'b7070000-0000-4000-8000-000000000100'::uuid
             AND new_status = 'cancelled'
           ORDER BY created_at DESC NULLS LAST LIMIT 1`,
  },
  {
    indice: "idx_devolucoes_reembolso_manual_concluida",
    sql: `SELECT COALESCE(SUM(valor_reembolso), 0) FROM public.devolucoes
           WHERE order_id = 'b7070000-0000-4000-8000-000000000100'::uuid
             AND status = 'concluida'
             AND reembolso_manual`,
    extra: /Index Only Scan/,
  },
  {
    indice: "idx_reviews_status_pendente",
    sql: `SELECT id FROM public.reviews
           WHERE status = 'pendente' OR merchant_reply IS NULL
           ORDER BY created_at DESC LIMIT 20`,
    extra:
      /BitmapOr[\s\S]*idx_reviews_resposta_pendente|idx_reviews_resposta_pendente[\s\S]*idx_reviews_status_pendente/,
  },
];

provar(
  "(f) EXPLAIN com massa sintetica (2.000 linhas/tabela + VACUUM ANALYZE): planner PG 17 usa todos os 7 indices e, apos rollback, nao cita nenhum",
  async (c) => {
    await semearMassaSintetica(c);
    await emTransacao(c, async () => {
      for (const alvo of ALVOS_EXPLAIN) {
        const natural = await plano(c, alvo.sql);
        const forcado = await plano(c, alvo.sql, { forcar: true });
        const combinado = `${natural}\n${forcado}`;
        assert.ok(
          combinado.includes(alvo.indice),
          `EXPLAIN nao usou ${alvo.indice}:\n-- natural --\n${natural}\n-- forcado --\n${forcado}`,
        );
        if (alvo.extra) {
          assert.match(
            combinado,
            alvo.extra,
            `EXPLAIN de ${alvo.indice} nao atingiu plano esperado:\n${combinado}`,
          );
        }
        console.log(
          `   EXPLAIN ${alvo.indice}: ${natural.split("\n").slice(0, 3).join(" | ")}`,
        );
      }

      await c.query(ROLLBACK);
      for (const alvo of ALVOS_EXPLAIN) {
        const semIndice = await plano(c, alvo.sql, { forcar: true });
        for (const nome of INDICES) {
          assert.equal(
            semIndice.includes(nome),
            false,
            `apos rollback ainda citou indice novo (${nome}) em ${alvo.indice}:\n${semIndice}`,
          );
        }
      }
    });
  },
);

async function main() {
  const url = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(url).pathname,
    "/prova_indices_banco_grande_viva",
    "Rode somente no clone criado por rodar-isolado.cjs.",
  );
  const c = new Client({ connectionString: url });
  await c.connect();
  let falhas = 0;
  try {
    for (const p of PROVAS) {
      try {
        await p.corpo(c, url);
        console.log(`[21707] OK   ${p.nome}`);
      } catch (erro) {
        falhas += 1;
        console.error(`[21707] FALHOU ${p.nome}\n${erro.stack || erro}`);
        await c.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await c.end();
  }
  console.log(`[21707] ${PROVAS.length - falhas}/${PROVAS.length} provas`);
  if (falhas > 0) process.exitCode = 1;
}

main().catch((erro) => {
  console.error("[21707]", erro);
  process.exitCode = 1;
});
