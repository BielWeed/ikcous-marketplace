"use strict";
/* eslint-disable security/detect-non-literal-fs-filename --
 * Arquivos SQL locais do repositorio, todos com nomes literais fechados. */
/* eslint-disable security/detect-object-injection --
 * Toda chave indexada vem de constante fechada deste arquivo (CONSULTA, INDICES) ou do catalogo do Postgres efemero. */
/**
 * PROVA VIVA da migration 20261708000000_indices_banco_grande_fase2.sql (Fase 2 — Escala 300 /
 * T48-04 + apoio a 20261682000000) contra o Postgres 17 EFEMERO com as migrations aplicadas do zero
 * (rpc-ci, job do dinheiro). Nunca conecta em banco de loja. Roda num CLONE proprio
 * (rodar-isolado.cjs) que some no fim.
 *
 * O que prova:
 *  (a) 261b antes (4/4 ok, rol fechado, papel authenticated + transaction_read_only) e 261a no estado
 *      recem-migrado (3/3 ok, rol fechado);
 *  (b) apply da 20261708000000 + 2a passada em LF, CRLF e LF (idempotencia bloqueante, sem alterar
 *      catalogo nem dados);
 *  (c) 261a depois (3/3 ok + rol fechado) e defeitos plantados em cada classe critica (orders sem
 *      WHERE status = 'delivered', orders sem coluna id, orders UNIQUE, questions ASC sem DESC,
 *      questions UNIQUE, nome ocupado na 261b);
 *  (d) pre-voo recusando indice alheio (B1_BASELINE_DIVERGENT) nos dois sentidos (migration e rollback,
 *      usando SAVEPOINT para nao abortar a transacao) + mutantes da propria migration (B2_POSVOO_DIVERGENTE
 *      e CONCURRENTLY 25001);
 *  (e) rollback manual (2x idempotente, ordem inversa questions -> marketplace_orders) + 261b pos-rollback
 *      + re-apply volta 261a 3/3 ok + lock_timeout de 5 s (55P03) com 2 conexoes reais sem deixar COMMIT escondido;
 *  (f) EXPLAIN com massa sintetica (2.000 linhas por tabela + VACUUM ANALYZE) confirmando que o planner
 *      PG 17 usa ambos os indices (inclusive Index Only Scan em idx_marketplace_orders_user_delivered) e,
 *      depois do rollback, nao cita nenhum dos 2.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@localhost:<porta>/postgres \
 *        node tests/banco/rodar-isolado.cjs tests/banco/indices-banco-grande-fase2-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const RAIZ = path.join(__dirname, "../..");
const NOME = "20261708000000_indices_banco_grande_fase2.sql";
const ler = (rel) =>
  fs.readFileSync(path.join(RAIZ, rel), "utf8").replace(/\r/g, "");
const MIGRATION = ler(`supabase/migrations/${NOME}`);
const ROLLBACK = ler(`supabase/migrations/rollback-manual-${NOME}`);
// eslint-disable-next-line security/detect-non-literal-require -- caminho constante do proprio repositorio
const CONF = require(
  path.join(RAIZ, "scripts", "publicacao", "conferir-banco.cjs"),
);
const A261 = "261a-conferir-indices-banco-grande-fase2-aplicado";
const B261 = "261b-antes-indices-banco-grande-fase2-ausente";
const CONSULTA = {
  [A261]: ler(`scripts/publicacao/consultas/${A261}.sql`),
  [B261]: ler(`scripts/publicacao/consultas/${B261}.sql`),
};
const ROL_A = CONF.ROL_FECHADO_POR_CONSULTA[A261];
const ROL_B = CONF.ROL_FECHADO_POR_CONSULTA[B261];

const INDICES = [
  "idx_marketplace_orders_user_delivered",
  "idx_questions_created_at_desc",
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
  await c.query("SAVEPOINT recusa1708");
  try {
    await assert.rejects(() => c.query(sql), padrao);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa1708");
    await c.query("RELEASE SAVEPOINT recusa1708");
  }
}

async function consulta(c, nome) {
  await c.query("SAVEPOINT consulta1708");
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
    await c.query("ROLLBACK TO SAVEPOINT consulta1708");
    await c.query("RELEASE SAVEPOINT consulta1708");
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
       (SELECT md5(COALESCE(string_agg(o.id::text || ':' || COALESCE(o.user_id::text, '') || ':' || COALESCE(o.status, ''), '|' ORDER BY o.id), '')) FROM public.marketplace_orders o) AS orders,
       (SELECT md5(COALESCE(string_agg(q.id::text || ':' || q.created_at::text, '|' ORDER BY q.id), '')) FROM public.questions q) AS questions`,
  );
  return r.rows[0];
}

async function plano(c, sql, { forcar = false } = {}) {
  await c.query("SAVEPOINT plano1708");
  try {
    if (forcar) {
      await c.query("SET LOCAL enable_seqscan = off");
      await c.query("SET LOCAL enable_sort = off");
    }
    const r = await c.query(`EXPLAIN (COSTS OFF) ${sql}`);
    return r.rows.map((l) => l["QUERY PLAN"]).join("\n");
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT plano1708");
    await c.query("RELEASE SAVEPOINT plano1708");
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
  "(a) banco recem-migrado tem os 2 indices (261a 3/3 ok, 261b reprova so os 2 nomes); sem a migration, 261b fica 4/4 ok e 261a reprova so os 2",
  async (c) => {
    assert.deepEqual(await existe(c), TODOS_PRESENTES);
    assert.equal((await retrato(c)).length, 2);
    await emTransacao(c, async () => {
      assert.deepEqual(await consulta(c, A261), []);
      assert.deepEqual(await consulta(c, B261), SO(ROL_B, "idx_"));
      await c.query(ROLLBACK);
      assert.deepEqual(await existe(c), TODOS_AUSENTES);
      assert.deepEqual(await consulta(c, B261), []);
      assert.deepEqual(await consulta(c, A261), SO(ROL_A, "idx_"));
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
        assert.deepEqual(await consulta(c, A261), []);
      }
    });
  },
);

provar(
  "(c) 261a (3/3 ok + rol fechado) e 261b (4/4 ok): defeitos plantados reprovam exatamente o item certo",
  async (c) => {
    const defeitosA = [
      [
        "orders sem WHERE status = 'delivered'",
        "DROP INDEX public.idx_marketplace_orders_user_delivered; CREATE INDEX idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id, id)",
        "idx_marketplace_orders_user_delivered:",
      ],
      [
        "orders sem coluna id",
        "DROP INDEX public.idx_marketplace_orders_user_delivered; CREATE INDEX idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id) WHERE status = 'delivered'",
        "idx_marketplace_orders_user_delivered:",
      ],
      [
        "orders UNIQUE",
        "DROP INDEX public.idx_marketplace_orders_user_delivered; CREATE UNIQUE INDEX idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id, id) WHERE status = 'delivered'",
        "idx_marketplace_orders_user_delivered:",
      ],
      [
        "questions sem DESC (ASC)",
        "DROP INDEX public.idx_questions_created_at_desc; CREATE INDEX idx_questions_created_at_desc ON public.questions (created_at)",
        "idx_questions_created_at_desc:",
      ],
      [
        "questions UNIQUE",
        "DROP INDEX public.idx_questions_created_at_desc; CREATE UNIQUE INDEX idx_questions_created_at_desc ON public.questions (created_at DESC)",
        "idx_questions_created_at_desc:",
      ],
    ];
    for (const [rotulo, plantio, prefixo] of defeitosA) {
      await emTransacao(c, async () => {
        await c.query(plantio);
        assert.deepEqual(
          await consulta(c, A261),
          SO(ROL_A, prefixo),
          `261a, ${rotulo}`,
        );
      });
    }
    await emTransacao(c, async () => {
      await c.query(ROLLBACK);
      await c.query(
        "CREATE INDEX idx_questions_created_at_desc ON public.questions (id)",
      );
      assert.deepEqual(
        await consulta(c, B261),
        SO(ROL_B, "idx_questions_created_at_desc:"),
        "261b: nome ocupado em questions",
      );
    });
    await emTransacao(c, async () => {
      await c.query(ROLLBACK);
      await c.query(
        "CREATE INDEX idx_marketplace_orders_user_delivered ON public.marketplace_orders (id)",
      );
      assert.deepEqual(
        await consulta(c, B261),
        SO(ROL_B, "idx_marketplace_orders_user_delivered:"),
        "261b: nome ocupado em marketplace_orders",
      );
    });
  },
);

provar(
  "(d) pre-voo B1_BASELINE_DIVERGENT recusa indice alheio nos dois sentidos (migration e rollback, via SAVEPOINT) + mutantes da migration",
  async (c) => {
    const plantiosPreVooMig = [
      [
        "orders sem WHERE",
        "CREATE INDEX idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id, id)",
        /B1_BASELINE_DIVERGENT: public\.idx_marketplace_orders_user_delivered ja existe/,
      ],
      [
        "orders UNIQUE",
        "CREATE UNIQUE INDEX idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id, id) WHERE status = 'delivered'",
        /B1_BASELINE_DIVERGENT: public\.idx_marketplace_orders_user_delivered ja existe/,
      ],
      [
        "questions ASC sem DESC",
        "CREATE INDEX idx_questions_created_at_desc ON public.questions (created_at)",
        /B1_BASELINE_DIVERGENT: public\.idx_questions_created_at_desc ja existe/,
      ],
      [
        "nome do indice em outra tabela",
        "CREATE INDEX idx_questions_created_at_desc ON public.marketplace_orders (created_at DESC)",
        /B1_BASELINE_DIVERGENT: public\.idx_questions_created_at_desc ja existe/,
      ],
      [
        "tabela homonima",
        "CREATE TABLE public.idx_marketplace_orders_user_delivered (x int)",
        /B1_BASELINE_DIVERGENT: public\.idx_marketplace_orders_user_delivered ja existe/,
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
        "orders sem WHERE",
        "DROP INDEX public.idx_marketplace_orders_user_delivered; CREATE INDEX idx_marketplace_orders_user_delivered ON public.marketplace_orders (user_id, id)",
      ],
      [
        "questions UNIQUE",
        "DROP INDEX public.idx_questions_created_at_desc; CREATE UNIQUE INDEX idx_questions_created_at_desc ON public.questions (created_at DESC)",
      ],
      [
        "questions ASC sem DESC",
        "DROP INDEX public.idx_questions_created_at_desc; CREATE INDEX idx_questions_created_at_desc ON public.questions (created_at)",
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
        nome: "orders sem WHERE status = 'delivered'",
        de: "CREATE INDEX IF NOT EXISTS idx_marketplace_orders_user_delivered\n  ON public.marketplace_orders (user_id, id)\n  WHERE status = 'delivered';",
        para: "CREATE INDEX IF NOT EXISTS idx_marketplace_orders_user_delivered\n  ON public.marketplace_orders (user_id, id);",
        erro: /B2_POSVOO_DIVERGENTE: public\.idx_marketplace_orders_user_delivered/,
      },
      {
        nome: "questions sem DESC",
        de: "CREATE INDEX IF NOT EXISTS idx_questions_created_at_desc\n  ON public.questions (created_at DESC);",
        para: "CREATE INDEX IF NOT EXISTS idx_questions_created_at_desc\n  ON public.questions (created_at);",
        erro: /B2_POSVOO_DIVERGENTE: public\.idx_questions_created_at_desc/,
      },
      {
        nome: "CONCURRENTLY proibido em transacao",
        de: "CREATE INDEX IF NOT EXISTS idx_questions_created_at_desc\n  ON public.questions (created_at DESC);",
        para: "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_questions_created_at_desc\n  ON public.questions (created_at DESC);",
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
  "(e) rollback manual (2x idempotente) + 261b pos-rollback + re-apply volta 261a + lock_timeout 5s com 2 conexoes (sem COMMIT escondido)",
  async (c, url) => {
    await emTransacao(c, async () => {
      const antes = await retrato(c);
      const dadoAntes = await dados(c);
      await c.query(ROLLBACK);
      assert.deepEqual(await existe(c), TODOS_AUSENTES);
      assert.deepEqual(await dados(c), dadoAntes, "rollback alterou dado");
      await c.query(ROLLBACK);
      assert.deepEqual(await existe(c), TODOS_AUSENTES, "rollback 2x");
      assert.deepEqual(await consulta(c, B261), []);
      assert.deepEqual(await consulta(c, A261), SO(ROL_A, "idx_"));
      await c.query(MIGRATION);
      assert.deepEqual(await retrato(c), antes);
      assert.deepEqual(await consulta(c, A261), []);
      assert.deepEqual(await dados(c), dadoAntes, "re-apply alterou dado");
    });

    // Lock timeout de 5s com 2 conexoes reais: com public.questions ocupada (2a tabela),
    // a migration desiste em 55P03 e o indice anterior em marketplace_orders tambem e revertido.
    await c.query("BEGIN");
    await c.query(ROLLBACK);
    await c.query("COMMIT");
    const outra = new Client({ connectionString: url });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("LOCK TABLE public.questions IN ROW EXCLUSIVE MODE");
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
      assert.deepEqual(await consulta(c, A261), []);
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
       (id, user_id, customer_name, customer_data, status, total, subtotal, canal, payment_method, payment_status, created_at, updated_at)
     SELECT
       ${VOL("b7080000", "g")},
       ${VOL("b7080001", "((g - 1) % 200) + 1")},
       'Massa1708 ' || g,
       '{}'::jsonb,
       CASE WHEN g % 5 = 0 THEN 'delivered' ELSE 'cancelled' END,
       100,
       100,
       'online',
       'online',
       'pago',
       now() - make_interval(mins => g),
       now() - make_interval(mins => g)
     FROM generate_series(1, 2000) AS g`,
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items
       (order_id, product_id, product_name, quantity, price)
     SELECT
       ${VOL("b7080000", "g")},
       ${VOL("b7080002", "((g - 1) % 50) + 1")},
       'Produto1708 ' || (((g - 1) % 50) + 1),
       1,
       100
     FROM generate_series(1, 2000) AS g`,
  );
  await c.query(
    `INSERT INTO public.questions
       (id, product_id, user_id, question, created_at)
     SELECT
       ${VOL("b7080003", "g")},
       ${VOL("b7080002", "((g - 1) % 50) + 1")},
       ${VOL("b7080001", "((g - 1) % 200) + 1")},
       'Pergunta de escala 1708 numero ' || g,
       now() - make_interval(mins => g)
     FROM generate_series(1, 2000) AS g`,
  );
  await c.query("SET LOCAL session_replication_role = origin");
  await c.query("COMMIT");
  await c.query(
    "VACUUM ANALYZE public.marketplace_orders, public.marketplace_order_items, public.questions",
  );
}

const ALVOS_EXPLAIN = [
  {
    indice: "idx_marketplace_orders_user_delivered",
    sql: `SELECT EXISTS (
            SELECT 1
              FROM public.marketplace_orders o
              JOIN public.marketplace_order_items oi ON oi.order_id = o.id
             WHERE o.user_id = 'b7080001-0000-4000-8000-000000000005'::uuid
               AND o.status = 'delivered'
               AND oi.product_id = 'b7080002-0000-4000-8000-000000000005'::uuid
          )`,
    extra: /Index Only Scan/,
  },
  {
    indice: "idx_questions_created_at_desc",
    sql: `SELECT id, question, created_at
            FROM public.questions
           ORDER BY created_at DESC
           LIMIT 10`,
  },
];

provar(
  "(f) EXPLAIN com massa sintetica (2.000 linhas/tabela + VACUUM ANALYZE): planner PG 17 usa ambos os indices e, apos rollback, nao cita nenhum",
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
    "/prova_indices_banco_grande_fase2_viva",
    "Rode somente no clone criado por rodar-isolado.cjs.",
  );
  const c = new Client({ connectionString: url });
  await c.connect();
  let falhas = 0;
  try {
    for (const p of PROVAS) {
      try {
        await p.corpo(c, url);
        console.log(`[21708] OK   ${p.nome}`);
      } catch (erro) {
        falhas += 1;
        console.error(`[21708] FALHOU ${p.nome}\n${erro.stack || erro}`);
        await c.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await c.end();
  }
  console.log(`[21708] ${PROVAS.length - falhas}/${PROVAS.length} provas`);
  if (falhas > 0) process.exitCode = 1;
}

main().catch((erro) => {
  console.error("[21708]", erro);
  process.exitCode = 1;
});
