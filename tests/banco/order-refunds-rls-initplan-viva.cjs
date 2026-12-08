"use strict";
/* eslint-disable security/detect-non-literal-fs-filename --
 * Arquivos SQL locais do repositorio, todos com nomes literais fechados. */
/* eslint-disable security/detect-object-injection --
 * Toda chave indexada vem de constante fechada deste arquivo (CONSULTA, QUEM) ou do catalogo do Postgres efemero. */
/**
 * PROVA VIVA da migration 20261709000000_order_refunds_rls_initplan.sql (Escala 300 — T48-01:
 * fecha a ultima das policies RLS vivas do schema public com auth.uid() nu: order_refunds_cliente_le)
 * contra o Postgres 17 EFEMERO com as migrations aplicadas do zero (rpc-ci, job do dinheiro).
 * Nunca conecta em banco de loja. Roda num CLONE proprio (rodar-isolado.cjs) que some no fim.
 *
 * O que prova:
 *  (a) 262a no banco recem-migrado (5/5 ok, rol fechado, papel authenticated + transaction_read_only)
 *      e 262b reprovando so a expressao; apos rollback, 262b fica 5/5 ok e 262a reprova exatamente os
 *      2 itens de InitPlan + zero auth.uid() nu em public;
 *  (b) apply da 20261709000000 + 2a passada em LF, CRLF e LF (idempotencia bloqueante, sem alterar
 *      catalogo de order_refunds_admin_all, ACL ou dados);
 *  (c) comportamento REAL de isolamento de RLS antes e depois da migration (e apos rollback):
 *      cliente A ve apenas seus proprios estornos (2) e 0 dos de B ou de pedido sem user_id;
 *      cliente B ve apenas o seu (1); cliente C sem pedidos ve 0; authenticated sem uid ve 0;
 *      admin atual ve todos os estornos (order_refunds_admin_all intacta); anon recebe 42501;
 *      cliente A tentando INSERT/UPDATE/DELETE em order_refunds recebe 42501;
 *  (d) defeitos plantados em 262a e 262b reprovam exatamente o item certo (inclusive uma policy
 *      alheia em outra tabela do schema public com auth.uid() nu derruba o item global da 262a);
 *  (e) pre-voo B1_BASELINE_DIVERGENT nos dois sentidos (migration e rollback via SAVEPOINT), mutante
 *      B2_POSVOO_DIVERGENTE, rollback manual 2x idempotente + re-apply volta 262a 5/5 ok, e
 *      lock_timeout de 5 s (55P03) com 2 conexoes reais sem deixar COMMIT escondido;
 *  (f) EXPLAIN (COSTS OFF) com massa sintetica (500 pedidos/estornos + VACUUM ANALYZE) como cliente A
 *      (authenticated): DEPOIS da 20261709000000 aparece InitPlan avaliando auth.uid() uma unica vez;
 *      CONTROLE apos rollback (antes da 1709): nao aparece InitPlan para auth.uid().
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@localhost:<porta>/postgres \
 *        node tests/banco/rodar-isolado.cjs tests/banco/order-refunds-rls-initplan-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const RAIZ = path.join(__dirname, "../..");
const NOME = "20261709000000_order_refunds_rls_initplan.sql";
const ler = (rel) =>
  fs.readFileSync(path.join(RAIZ, rel), "utf8").replace(/\r/g, "");
const MIGRATION = ler(`supabase/migrations/${NOME}`);
const ROLLBACK = ler(`supabase/migrations/rollback-manual-${NOME}`);
// eslint-disable-next-line security/detect-non-literal-require -- caminho constante do proprio repositorio
const CONF = require(
  path.join(RAIZ, "scripts", "publicacao", "conferir-banco.cjs"),
);
const A262 = "262a-conferir-order-refunds-rls-initplan-aplicado";
const B262 = "262b-antes-order-refunds-rls-initplan-base-vigente";
const CONSULTA = {
  [A262]: ler(`scripts/publicacao/consultas/${A262}.sql`),
  [B262]: ler(`scripts/publicacao/consultas/${B262}.sql`),
};
const ROL_A = CONF.ROL_FECHADO_POR_CONSULTA[A262];
const ROL_B = CONF.ROL_FECHADO_POR_CONSULTA[B262];

const SO = (rol, ...trechos) =>
  rol.filter((item) => trechos.some((t) => item.startsWith(t))).sort();

const U_A = "b1709000-0000-4000-8000-0000000000a1";
const U_B = "b1709000-0000-4000-8000-0000000000b2";
const U_C = "b1709000-0000-4000-8000-0000000000c3";
const U_ADMIN = "b1709000-0000-4000-8000-0000000000d4";
const PEDIDO_A1 = "b1709000-0000-4000-8000-000000000101";
const PEDIDO_A2 = "b1709000-0000-4000-8000-000000000102";
const PEDIDO_B1 = "b1709000-0000-4000-8000-000000000103";
const PEDIDO_VISITANTE = "b1709000-0000-4000-8000-000000000104";
const ESTORNO_A1 = "b1709000-0000-4000-8000-000000000201";
const ESTORNO_A2 = "b1709000-0000-4000-8000-000000000202";
const ESTORNO_B1 = "b1709000-0000-4000-8000-000000000203";
const ESTORNO_VISITANTE = "b1709000-0000-4000-8000-000000000204";

const claims = (uid, papel) =>
  JSON.stringify({
    sub: uid,
    role: "authenticated",
    app_metadata: papel ? { role: papel } : {},
  });

const QUEM = {
  clienteA: { papel: "authenticated", uid: U_A, jwt: claims(U_A, "customer") },
  clienteB: { papel: "authenticated", uid: U_B, jwt: claims(U_B, "customer") },
  clienteC: { papel: "authenticated", uid: U_C, jwt: claims(U_C, "customer") },
  semUid: { papel: "authenticated", uid: "", jwt: "" },
  admin: {
    papel: "authenticated",
    uid: U_ADMIN,
    jwt: claims(U_ADMIN, "admin"),
  },
  anon: { papel: "anon", uid: "", jwt: "" },
};

async function emTransacao(c, acao) {
  await c.query("BEGIN");
  try {
    return await acao();
  } finally {
    await c.query("ROLLBACK");
  }
}

async function recusa(c, sql, padrao) {
  await c.query("SAVEPOINT recusa1709");
  try {
    await assert.rejects(() => c.query(sql), padrao);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa1709");
    await c.query("RELEASE SAVEPOINT recusa1709");
  }
}

async function consulta(c, nome) {
  await c.query("SAVEPOINT consulta1709");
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
    await c.query("ROLLBACK TO SAVEPOINT consulta1709");
    await c.query("RELEASE SAVEPOINT consulta1709");
  }
}

async function retratoPolicies(c) {
  await c.query("SAVEPOINT retrato1709");
  try {
    await c.query("SET LOCAL search_path = pg_catalog");
    const r = await c.query(
      `SELECT p.polname,
              p.polcmd::text AS cmd,
              p.polpermissive AS perm,
              p.polroles::regrole[]::text AS papeis,
              pg_get_expr(p.polqual, p.polrelid) AS qual,
              pg_get_expr(p.polwithcheck, p.polrelid) AS chk
         FROM pg_catalog.pg_policy p
        WHERE p.polrelid = to_regclass('public.order_refunds')
        ORDER BY p.polname`,
    );
    return r.rows;
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT retrato1709");
    await c.query("RELEASE SAVEPOINT retrato1709");
  }
}

async function retratoAcl(c) {
  const r = await c.query(
    `SELECT relacl::text AS acl, relrowsecurity, relforcerowsecurity
       FROM pg_catalog.pg_class
      WHERE oid = to_regclass('public.order_refunds')`,
  );
  return r.rows[0];
}

async function dadosRefunds(c) {
  const r = await c.query(
    `SELECT md5(COALESCE(string_agg(r::text, '|' ORDER BY r.id), '')) AS h
       FROM public.order_refunds r`,
  );
  return r.rows[0].h;
}

async function comoQuem(c, chave, sql, params = []) {
  const q = QUEM[chave];
  await c.query("SAVEPOINT quem1709");
  try {
    await c.query(`SET LOCAL ROLE ${q.papel}`);
    await c.query(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [q.uid, q.jwt],
    );
    const r = await c.query(sql, params);
    return { ok: true, rows: r.rows, rowCount: r.rowCount };
  } catch (erro) {
    return { ok: false, code: erro.code, message: erro.message };
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT quem1709");
    await c.query("RELEASE SAVEPOINT quem1709");
  }
}

async function semearFixturesIsolamento(c) {
  await c.query("GRANT USAGE ON SCHEMA auth TO anon, authenticated");
  await c.query("GRANT USAGE ON SCHEMA extensions TO anon, authenticated");
  for (const [id, papel] of [
    [U_A, "customer"],
    [U_B, "customer"],
    [U_C, "customer"],
    [U_ADMIN, "admin"],
  ]) {
    await c.query(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $2, $3::jsonb)",
      [id, `${id}@rls1709.fixture.invalid`, JSON.stringify({ role: papel })],
    );
    await c.query(
      "INSERT INTO public.profiles (id, full_name, role) VALUES ($1::uuid, 'Pessoa 1709', $2)",
      [id, papel],
    );
  }
  for (const [id, uid] of [
    [PEDIDO_A1, U_A],
    [PEDIDO_A2, U_A],
    [PEDIDO_B1, U_B],
    [PEDIDO_VISITANTE, null],
  ]) {
    await c.query(
      `INSERT INTO public.marketplace_orders
         (id, user_id, customer_name, customer_data, total, subtotal, status, canal, payment_method, payment_status, paid_at,
          pagamento_recebido_em, gateway_payment_id, valor_estornado)
       VALUES ($1, $2, 'Cliente 1709', '{}'::jsonb, 100, 100, 'delivered', 'online', 'online', 'pago', now(), now(), $3, 0)`,
      [id, uid, `GW-1709-${id}`],
    );
  }
  await c.query(
    `INSERT INTO public.order_refunds (id, order_id, amount, motivo, solicitado_por, status)
     VALUES ($1, $2, 10.00, 'estorno A1', 'lojista', 'recusado'),
            ($3, $4, 15.00, 'estorno A2', 'lojista', 'concluido'),
            ($5, $6, 20.00, 'estorno B1', 'lojista', 'recusado'),
            ($7, $8, 25.00, 'estorno visitante', 'lojista', 'recusado')`,
    [
      ESTORNO_A1,
      PEDIDO_A1,
      ESTORNO_A2,
      PEDIDO_A2,
      ESTORNO_B1,
      PEDIDO_B1,
      ESTORNO_VISITANTE,
      PEDIDO_VISITANTE,
    ],
  );
}

async function verificarMatrizIsolamento(c, fase) {
  const rA = await comoQuem(
    c,
    "clienteA",
    "SELECT id FROM public.order_refunds ORDER BY id",
  );
  assert.equal(rA.ok, true, `${fase} clienteA: ${rA.message}`);
  assert.deepEqual(
    rA.rows.map((l) => l.id),
    [ESTORNO_A1, ESTORNO_A2],
    `${fase}: clienteA deve ver exatamente seus 2 estornos e 0 alheios/visitante`,
  );

  const rB = await comoQuem(
    c,
    "clienteB",
    "SELECT id FROM public.order_refunds ORDER BY id",
  );
  assert.equal(rB.ok, true, `${fase} clienteB: ${rB.message}`);
  assert.deepEqual(
    rB.rows.map((l) => l.id),
    [ESTORNO_B1],
    `${fase}: clienteB deve ver exatamente seu estorno`,
  );

  const rC = await comoQuem(
    c,
    "clienteC",
    "SELECT id FROM public.order_refunds ORDER BY id",
  );
  assert.equal(rC.ok, true, `${fase} clienteC: ${rC.message}`);
  assert.deepEqual(rC.rows, [], `${fase}: clienteC sem pedidos deve ver 0`);

  const rSemUid = await comoQuem(
    c,
    "semUid",
    "SELECT id FROM public.order_refunds ORDER BY id",
  );
  assert.equal(rSemUid.ok, true, `${fase} semUid: ${rSemUid.message}`);
  assert.deepEqual(
    rSemUid.rows,
    [],
    `${fase}: authenticated sem uid (NULL) deve ver 0`,
  );

  const rAdm = await comoQuem(
    c,
    "admin",
    "SELECT id FROM public.order_refunds ORDER BY id",
  );
  assert.equal(rAdm.ok, true, `${fase} admin: ${rAdm.message}`);
  assert.deepEqual(
    rAdm.rows.map((l) => l.id),
    [ESTORNO_A1, ESTORNO_A2, ESTORNO_B1, ESTORNO_VISITANTE],
    `${fase}: admin atual deve ver todos os estornos (order_refunds_admin_all intacta)`,
  );

  const rAnon = await comoQuem(
    c,
    "anon",
    "SELECT id FROM public.order_refunds",
  );
  assert.equal(rAnon.ok, false, `${fase}: anon nao pode ler order_refunds`);
  assert.equal(rAnon.code, "42501", `${fase}: anon erro inesperado`);

  // Escrita por cliente segue bloqueada (REVOKE ALL + sem policy de escrita do cliente).
  const rIns = await comoQuem(
    c,
    "clienteA",
    "INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status) VALUES ($1, 1, 'lojista', 'recusado')",
    [PEDIDO_A1],
  );
  assert.equal(rIns.ok, false, `${fase}: clienteA nao pode inserir`);
  assert.equal(rIns.code, "42501");

  const rUpd = await comoQuem(
    c,
    "clienteA",
    "UPDATE public.order_refunds SET amount = 999 WHERE id = $1",
    [ESTORNO_A1],
  );
  assert.equal(rUpd.ok, false, `${fase}: clienteA nao pode atualizar`);
  assert.equal(rUpd.code, "42501");

  const rDel = await comoQuem(
    c,
    "clienteA",
    "DELETE FROM public.order_refunds WHERE id = $1",
    [ESTORNO_A1],
  );
  assert.equal(rDel.ok, false, `${fase}: clienteA nao pode apagar`);
  assert.equal(rDel.code, "42501");
}

// ---------------------------------------------------------------------------
// Provas
// ---------------------------------------------------------------------------

const PROVAS = [];
const provar = (nome, corpo) => PROVAS.push({ nome, corpo });

provar(
  "(a) banco recem-migrado passa 262a 5/5 ok (262b reprova so a expressao USING); apos rollback, 262b passa 5/5 ok e 262a reprova exatamente USING + zero auth.uid() nu",
  async (c) => {
    await emTransacao(c, async () => {
      assert.deepEqual(await consulta(c, A262), []);
      assert.deepEqual(
        await consulta(c, B262),
        SO(ROL_B, "order_refunds_cliente_le: USING"),
      );
      await c.query(ROLLBACK);
      assert.deepEqual(await consulta(c, B262), []);
      assert.deepEqual(
        await consulta(c, A262),
        SO(ROL_A, "order_refunds_cliente_le: USING", "schema public: zero"),
      );
    });
  },
);

provar(
  "(b) apply + 2a passada (LF, CRLF, LF): idempotencia bloqueante sem alterar order_refunds_admin_all, ACL ou dados",
  async (c) => {
    await emTransacao(c, async () => {
      await semearFixturesIsolamento(c);
      const policiesEsperadas = await retratoPolicies(c);
      const aclEsperada = await retratoAcl(c);
      const dadosAntes = await dadosRefunds(c);
      await c.query(ROLLBACK);
      assert.deepEqual(await consulta(c, B262), []);
      for (const texto of [
        MIGRATION,
        MIGRATION.replace(/\n/g, "\r\n"),
        MIGRATION,
      ]) {
        await c.query(texto);
        assert.deepEqual(await retratoPolicies(c), policiesEsperadas);
        assert.deepEqual(await retratoAcl(c), aclEsperada);
        assert.deepEqual(await dadosRefunds(c), dadosAntes);
        assert.deepEqual(await consulta(c, A262), []);
      }
    });
  },
);

provar(
  "(c) isolamento REAL de RLS: cliente A le so seus estornos e 0 alheios/visitante, B le so o seu, C e sem-uid leem 0, admin le tudo, anon/DML 42501 — equivalente antes, depois e apos rollback",
  async (c) => {
    await emTransacao(c, async () => {
      await semearFixturesIsolamento(c);
      const dadosAntes = await dadosRefunds(c);
      await verificarMatrizIsolamento(c, "depois-1709");

      await c.query(ROLLBACK);
      assert.equal(await dadosRefunds(c), dadosAntes, "rollback mudou dados");
      await verificarMatrizIsolamento(c, "antes-1709-rollback");

      await c.query(MIGRATION);
      assert.equal(await dadosRefunds(c), dadosAntes, "re-apply mudou dados");
      await verificarMatrizIsolamento(c, "re-apply-1709");
    });
  },
);

provar(
  "(d) 262a e 262b (rol fechado): defeitos plantados reprovam exatamente o item certo (incluindo auth.uid() nu em outra tabela do schema public)",
  async (c) => {
    // 1. Outra tabela de public ganha policy com auth.uid() nu: 262a deve reprovar SOMENTE o item global de schema public.
    await emTransacao(c, async () => {
      await c.query(
        "CREATE POLICY tmp_auth_uid_nu_1709 ON public.questions FOR SELECT TO authenticated USING (user_id = auth.uid())",
      );
      assert.deepEqual(
        await consulta(c, A262),
        SO(ROL_A, "schema public: zero"),
        "262a nao detectou auth.uid() nu em outra policy de public",
      );
    });

    // 2. order_refunds_cliente_le alterada para TO public: 262a deve reprovar metadados (papel authenticated).
    await emTransacao(c, async () => {
      await c.query(
        "ALTER POLICY order_refunds_cliente_le ON public.order_refunds TO public",
      );
      assert.deepEqual(
        await consulta(c, A262),
        SO(ROL_A, "order_refunds_cliente_le: SELECT permissiva"),
        "262a nao detectou papel TO public",
      );
    });

    // 3. RLS desligada em public.order_refunds: 262a deve reprovar item de RLS.
    await emTransacao(c, async () => {
      await c.query(
        "ALTER TABLE public.order_refunds DISABLE ROW LEVEL SECURITY",
      );
      assert.deepEqual(
        await consulta(c, A262),
        SO(ROL_A, "public.order_refunds: tabela com RLS"),
        "262a nao detectou RLS desligada",
      );
    });

    // 4. 262b: terceira policy inesperada em order_refunds reprova exatamente o item de contagem de policies.
    await emTransacao(c, async () => {
      await c.query(ROLLBACK);
      await c.query(
        "CREATE POLICY tmp_extra_1709 ON public.order_refunds FOR SELECT TO authenticated USING (false)",
      );
      assert.deepEqual(
        await consulta(c, B262),
        SO(ROL_B, "order_refunds: exatamente as duas"),
        "262b nao detectou policy extra em order_refunds",
      );
    });
  },
);

provar(
  "(e) pre-voo B1_BASELINE_DIVERGENT nos dois sentidos + mutante B2_POSVOO_DIVERGENTE + rollback 2x idempotente + lock_timeout 5s (55P03) com 2 conexoes",
  async (c, url) => {
    const plantiosPreVoo = [
      [
        "USING divergente",
        "ALTER POLICY order_refunds_cliente_le ON public.order_refunds USING (false)",
        /B1_BASELINE_DIVERGENT: policy order_refunds_cliente_le/,
      ],
      [
        "papel TO public",
        "ALTER POLICY order_refunds_cliente_le ON public.order_refunds TO public",
        /B1_BASELINE_DIVERGENT: policy order_refunds_cliente_le/,
      ],
      [
        "policy ausente",
        "DROP POLICY order_refunds_cliente_le ON public.order_refunds",
        /B1_BASELINE_DIVERGENT: policy order_refunds_cliente_le/,
      ],
      [
        "RLS desligada em order_refunds",
        "ALTER TABLE public.order_refunds DISABLE ROW LEVEL SECURITY",
        /B1_BASELINE_DIVERGENT: public\.order_refunds/,
      ],
    ];
    for (const [rotulo, plantio, erro] of plantiosPreVoo) {
      await emTransacao(c, async () => {
        await c.query(ROLLBACK);
        await c.query(plantio);
        const antes = await retratoPolicies(c);
        await recusa(c, MIGRATION, erro);
        assert.deepEqual(
          await retratoPolicies(c),
          antes,
          `migration escreveu ao recusar (${rotulo})`,
        );
      });
      await emTransacao(c, async () => {
        await c.query(plantio);
        const antes = await retratoPolicies(c);
        await recusa(c, ROLLBACK, erro);
        assert.deepEqual(
          await retratoPolicies(c),
          antes,
          `rollback escreveu ao recusar (${rotulo})`,
        );
      });
    }

    // Mutante na DDL da migration (esquece de encapsular auth.uid()): pos-voo falha fechado com B2_POSVOO_DIVERGENTE.
    const ddlOriginal =
      "ALTER POLICY order_refunds_cliente_le ON public.order_refunds\n  USING (order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = (SELECT auth.uid())));";
    assert.equal(MIGRATION.split(ddlOriginal).length - 1, 1);
    const mutante = MIGRATION.replace(
      ddlOriginal,
      "ALTER POLICY order_refunds_cliente_le ON public.order_refunds\n  USING (order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = auth.uid()));",
    );
    await emTransacao(c, async () => {
      await c.query(ROLLBACK);
      await recusa(c, mutante, /B2_POSVOO_DIVERGENTE:/);
      assert.deepEqual(await consulta(c, B262), []);
    });

    // Rollback 2x idempotente + re-apply volta 262a 5/5 ok.
    await emTransacao(c, async () => {
      const esperado = await retratoPolicies(c);
      await c.query(ROLLBACK);
      await c.query(ROLLBACK);
      assert.deepEqual(await consulta(c, B262), []);
      await c.query(MIGRATION);
      assert.deepEqual(await retratoPolicies(c), esperado);
      assert.deepEqual(await consulta(c, A262), []);
    });

    // Lock timeout de 5s com 2 conexoes reais: com public.order_refunds ocupada em ACCESS SHARE,
    // ALTER POLICY (ACCESS EXCLUSIVE) desiste em 55P03 sem deixar residuo.
    await c.query("BEGIN");
    await c.query(ROLLBACK);
    await c.query("COMMIT");
    const outra = new Client({ connectionString: url });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("LOCK TABLE public.order_refunds IN ACCESS SHARE MODE");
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
      assert.ok(erro, "migration passou com public.order_refunds travada");
      assert.equal(erro.code, "55P03", `${erro.code} ${erro.message}`);
      assert.ok(ms >= 4500 && ms < 20000, `desistiu em ${ms} ms`);
      await emTransacao(c, async () => {
        assert.deepEqual(
          await consulta(c, B262),
          [],
          "estado mudou apos lock_timeout (COMMIT escondido?)",
        );
      });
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
      assert.deepEqual(await consulta(c, A262), []);
    });
  },
);

const VOL = (prefixo, g) =>
  `('${prefixo}-0000-4000-8000-' || lpad((${g})::text, 12, '0'))::uuid`;

async function semearMassaExplain(c) {
  await c.query("BEGIN");
  await c.query("GRANT USAGE ON SCHEMA auth TO anon, authenticated");
  await c.query("GRANT USAGE ON SCHEMA extensions TO anon, authenticated");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data)
     VALUES ($1::uuid, 'explain1709@rls1709.fixture.invalid', '{"role":"customer"}'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [U_A],
  );
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role)
     VALUES ($1::uuid, 'Explain 1709', 'customer')
     ON CONFLICT (id) DO NOTHING`,
    [U_A],
  );
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, status, total, subtotal, canal, payment_method, payment_status, created_at, updated_at)
     SELECT
       ${VOL("b7090000", "g")},
       CASE WHEN g <= 10 THEN '${U_A}'::uuid ELSE ${VOL("b7090001", "g")} END,
       'Massa1709 ' || g,
       '{}'::jsonb,
       'delivered',
       100,
       100,
       'online',
       'online',
       'pago',
       now() - make_interval(mins => g),
       now() - make_interval(mins => g)
     FROM generate_series(1, 500) AS g`,
  );
  await c.query(
    `INSERT INTO public.order_refunds
       (id, order_id, amount, motivo, solicitado_por, status)
     SELECT
       ${VOL("b7090002", "g")},
       ${VOL("b7090000", "g")},
       10.00,
       'massa 1709 ' || g,
       'lojista',
       'recusado'
     FROM generate_series(1, 500) AS g`,
  );
  await c.query("SET LOCAL session_replication_role = origin");
  await c.query("COMMIT");
  await c.query(
    "VACUUM ANALYZE public.marketplace_orders, public.order_refunds",
  );
}

async function explainComoClienteA(c) {
  const r = await comoQuem(
    c,
    "clienteA",
    "EXPLAIN (COSTS OFF) SELECT id, amount FROM public.order_refunds",
  );
  assert.equal(r.ok, true, `EXPLAIN falhou: ${r.code} ${r.message}`);
  return r.rows.map((l) => l["QUERY PLAN"]).join("\n");
}

provar(
  "(f) EXPLAIN (COSTS OFF) como clienteA com massa sintetica (500 linhas): Index Cond usa InitPlan DEPOIS da 1709 e NAO usa InitPlan no CONTROLE pos-rollback",
  async (c) => {
    await semearMassaExplain(c);
    await emTransacao(c, async () => {
      const planoDepois = await explainComoClienteA(c);
      assert.match(
        planoDepois,
        /Index Cond:\s*\(user_id = \(InitPlan \d+\)\.col1\)/,
        `EXPLAIN pos-1709 nao gerou InitPlan no Index Cond de marketplace_orders.user_id:\n${planoDepois}`,
      );
      console.log(
        `   EXPLAIN pos-1709 (InitPlan OK):\n${planoDepois
          .split("\n")
          .map((l) => `     ${l}`)
          .join("\n")}`,
      );

      // CONTROLE: apos rollback (user_id = auth.uid() nu), o Index Cond NAO encapsula auth.uid() em InitPlan.
      await c.query(ROLLBACK);
      const planoAntes = await explainComoClienteA(c);
      assert.doesNotMatch(
        planoAntes,
        /Index Cond:\s*\(user_id = \(InitPlan \d+\)\.col1\)/,
        `CONTROLE pre-1709 inesperadamente gerou InitPlan no Index Cond de user_id:\n${planoAntes}`,
      );
      assert.match(
        planoAntes,
        /Index Cond:\s*\(user_id = /,
        `CONTROLE pre-1709 nao exibiu Index Cond de user_id:\n${planoAntes}`,
      );
      console.log(
        `   EXPLAIN controle pre-1709 (sem InitPlan em Index Cond):\n${planoAntes
          .split("\n")
          .map((l) => `     ${l}`)
          .join("\n")}`,
      );
    });
  },
);

async function main() {
  const url = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(url).pathname,
    "/prova_order_refunds_rls_initplan_viva",
    "Rode somente no clone criado por rodar-isolado.cjs.",
  );
  const c = new Client({ connectionString: url });
  await c.connect();
  let falhas = 0;
  try {
    for (const p of PROVAS) {
      try {
        await p.corpo(c, url);
        console.log(`[21709] OK   ${p.nome}`);
      } catch (erro) {
        falhas += 1;
        console.error(`[21709] FALHOU ${p.nome}\n${erro.stack || erro}`);
        await c.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await c.end();
  }
  console.log(`[21709] ${PROVAS.length - falhas}/${PROVAS.length} provas`);
  if (falhas > 0) process.exitCode = 1;
}

main().catch((erro) => {
  console.error("[21709]", erro);
  process.exitCode = 1;
});
