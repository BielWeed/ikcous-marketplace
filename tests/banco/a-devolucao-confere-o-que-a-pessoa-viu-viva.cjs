"use strict";

// Só o Postgres efêmero do CI, em clone próprio (rodar-isolado.cjs).
/* eslint-disable security/detect-non-literal-fs-filename --
 * Os arquivos vêm do próprio repositório, nunca de entrada de rede. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { falhar, lerDatabaseUrlEfemera } = require("./efemero.cjs");

const nome = "20261674000000_a_devolucao_confere_o_que_a_pessoa_viu.sql";
const raiz = path.resolve(__dirname, "..", "..");
const ler = (...trechos) =>
  readFileSync(path.join(raiz, ...trechos), "utf8").replace(/\r/g, "");
const migration = ler("supabase", "migrations", nome);
const rollback = ler("supabase", "migrations", `rollback-manual-${nome}`);
const fichaA = ler(
  "scripts",
  "publicacao",
  "consultas",
  "227a-conferir-a-devolucao-confere-o-que-a-pessoa-viu-aplicado.sql",
);
const fichaB = ler(
  "scripts",
  "publicacao",
  "consultas",
  "227b-antes-a-devolucao-confere-o-que-a-pessoa-viu-base-vigente.sql",
);

async function pessoa(c, papel) {
  const id = randomUUID();
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data)
     VALUES ($1::uuid, $1::text || '@r1674.invalid', $2::jsonb)`,
    [id, JSON.stringify({ role: papel })],
  );
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role)
     VALUES ($1, 'Pessoa fictícia R1674', $2)
     ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
    [id, papel],
  );
  return id;
}

async function pedido(c) {
  const cliente = await pessoa(c, "customer");
  const id = randomUUID();
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, shipping,
        status, canal, payment_method, payment_status, paid_at,
        gateway_payment_id, valor_estornado, cancelled_after_shipping)
     VALUES ($1, $2, 'Pessoa fictícia R1674', '{}'::jsonb, 200, 200, 0,
             'cancelled', 'online', 'online', 'pago', now(), $3, 0, false)`,
    [id, cliente, `ORD-R1674-${id}`],
  );
  return id;
}

async function devolver(c, admin, orderId, chave, quantidadeVista) {
  await c.query("SAVEPOINT tentativa");
  try {
    await c.query(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [
        admin,
        JSON.stringify({
          role: "authenticated",
          app_metadata: { role: "admin" },
        }),
      ],
    );
    await c.query("SET LOCAL ROLE authenticated");
    const r = await c.query(
      "SELECT public.solicitar_estorno_com_estado_visto($1::uuid, 50::numeric, ''::text, $2::uuid, $3::integer) AS r",
      [orderId, chave, quantidadeVista],
    );
    await c.query("RESET ROLE");
    await c.query("RELEASE SAVEPOINT tentativa");
    return { dados: r.rows[0].r };
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT tentativa");
    await c.query("RELEASE SAVEPOINT tentativa");
    return { codigo: e.code, erro: e.message };
  }
}

async function estado(c, id) {
  const {
    rows: [r],
  } = await c.query(
    `SELECT (SELECT count(*)::int FROM public.order_refunds WHERE order_id = $1) AS linhas,
            public.pedido__saldo_a_estornar($1)::float8 AS saldo`,
    [id],
  );
  return r;
}

async function tentarComListaVelha(c) {
  const a = await pessoa(c, "admin");
  const b = await pessoa(c, "admin");
  const ordem = await pedido(c);
  const chaveA = randomUUID();
  const chaveB = randomUUID();
  // Os dois aparelhos veem a lista vazia ANTES de qualquer pedido de devolução.
  const vistaA = (await estado(c, ordem)).linhas;
  const vistaB = (await estado(c, ordem)).linhas;
  assert.equal(vistaA, 0);
  assert.equal(vistaB, 0);
  const primeira = await devolver(c, a, ordem, chaveA, vistaA);
  assert.equal(primeira.dados?.ja_registrada, false, primeira.erro);
  assert.deepEqual(await estado(c, ordem), { linhas: 1, saldo: 150 });
  const velha = await devolver(c, b, ordem, chaveB, vistaB);
  return { a, b, ordem, chaveA, chaveB, primeira, velha };
}

function recusouListaVelha(resposta) {
  assert.equal(
    resposta.codigo,
    "PDR01",
    "a segunda chave com lista velha precisa ser recusada",
  );
}

async function prova(c) {
  const { a, b, ordem, chaveA, chaveB, primeira, velha } =
    await tentarComListaVelha(c);
  recusouListaVelha(velha);
  assert.deepEqual(await estado(c, ordem), { linhas: 1, saldo: 150 });

  const repetida = await devolver(c, a, ordem, chaveA, 0);
  assert.equal(repetida.dados?.ja_registrada, true, repetida.erro);
  assert.equal(repetida.dados.refund_id, primeira.dados.refund_id);
  assert.deepEqual(await estado(c, ordem), { linhas: 1, saldo: 150 });

  const vistaAtual = (await estado(c, ordem)).linhas;
  const adicional = await devolver(c, b, ordem, chaveB, vistaAtual);
  assert.equal(adicional.dados?.ja_registrada, false, adicional.erro);
  assert.notEqual(adicional.dados.refund_id, primeira.dados.refund_id);
  assert.deepEqual(await estado(c, ordem), { linhas: 2, saldo: 100 });
  console.log(
    "PASSOU: lista velha recusada sem mudar linhas/saldo; mesma chave reaproveitada; lista atual libera outra devolução.",
  );
}

async function provaMutante(c) {
  const guarda = "v_quantidade_atual IS DISTINCT FROM p_quantidade_vista";
  const definicao = migration
    .split("CREATE OR REPLACE FUNCTION ")[1]
    ?.split("$function$;")[0];
  assert.ok(
    definicao?.includes(guarda),
    "não encontrou a guarda exata do mutante",
  );
  assert.equal(definicao.split(guarda).length, 2);
  await c.query(
    `CREATE OR REPLACE FUNCTION ${definicao.replace(guarda, "false")}$function$;`,
  );
  const { ordem, velha } = await tentarComListaVelha(c);
  assert.throws(() => recusouListaVelha(velha), {
    code: "ERR_ASSERTION",
    message: /a segunda chave com lista velha precisa ser recusada/,
  });
  assert.equal(velha.dados?.ja_registrada, false, velha.erro);
  assert.deepEqual(await estado(c, ordem), { linhas: 2, saldo: 100 });
  console.log(
    "PASSOU: sem a guarda, a mesma prova fica vermelha e a segunda linha consome mais R$ 50.",
  );
}

async function positiva(c, ficha) {
  const { rows } = await c.query(ficha);
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.filter((r) => r.ok !== true),
    [],
  );
}

async function provaFichasERollback(c) {
  await positiva(c, fichaA);
  const ordem = await pedido(c);
  const admin = await pessoa(c, "admin");
  const r = await devolver(c, admin, ordem, randomUUID(), 0);
  assert.equal(r.dados?.ja_registrada, false, r.erro);

  await c.query(rollback);
  await positiva(c, fichaB);
  assert.equal(
    (await c.query(fichaA)).rows.filter((l) => l.ok === false).length,
    1,
  );
  assert.deepEqual(await estado(c, ordem), { linhas: 1, saldo: 150 });

  await c.query(migration);
  await positiva(c, fichaA);
  await c.query(migration);
  await positiva(c, fichaA);
  console.log(
    "PASSOU: fichas de catálogo, rollback só da RPC nova sem mexer em devoluções e reaplicação.",
  );
}

async function main() {
  const c = new Client({
    connectionString: lerDatabaseUrlEfemera(),
    statement_timeout: 15_000,
  });
  await c.connect();
  try {
    const {
      rows: [db],
    } = await c.query("SELECT current_database() AS nome");
    assert.ok(
      db.nome.startsWith("prova_"),
      "use rodar-isolado.cjs para não tocar o banco base",
    );
    for (const verificar of [prova, provaMutante, provaFichasERollback]) {
      await c.query("BEGIN");
      try {
        await verificar(c);
      } finally {
        await c.query("ROLLBACK");
      }
    }
  } finally {
    await c.end();
  }
}

main().catch((erro) => falhar("INDETERMINADO", erro.stack ?? erro.message));
