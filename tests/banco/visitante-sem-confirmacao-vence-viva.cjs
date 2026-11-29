"use strict";

// Prova do pg_cron no Postgres efêmero (rpc-ci), nunca num banco de loja.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { Client } = require("pg");
const {
  estruturaDoRolFechado,
  ROL_FECHADO_POR_CONSULTA,
} = require("../../scripts/publicacao/conferir-banco.cjs");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");
const {
  desfazerVencimentoDaVisitanteNaTransacao,
} = require("./visitante-sem-confirmacao-posterior.cjs");

const EMAIL = "visitante-732@teste.invalid";
const FONE = "11900000732";
const OK = { status: "cancelled", devolveu: true, estoque: 10, automacoes: 1 };
const ANTES = "234b-antes-visitante-sem-confirmacao-vence-base-vigente";
const DEPOIS = "234a-conferir-visitante-sem-confirmacao-vence-aplicado";

// eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminhos fixos do repositório.
const ler = (rel) => readFileSync(join(__dirname, "../..", rel), "utf8");

async function pedido(
  c,
  {
    horas,
    status = "pending",
    meio = "cash",
    userId = null,
    cupom = null,
    retirada = false,
  },
) {
  const id = randomUUID();
  const produto = randomUUID();
  await c.query(
    `INSERT INTO public.produtos (id, nome, custo, preco_venda, estoque, ativo, frete_gratis)
     VALUES ($1, 'Produto fictício 732', 10, 25, 7, true, false)`,
    [produto],
  );
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, status, canal,
        payment_method, created_at, coupon_id, notes)
     VALUES ($1, $2, 'Cliente fictícia 732', $6, 75, 75, $3, 'online',
             $4, now() - make_interval(hours => $5::int), $7, 'nota interna de teste')`,
    [
      id,
      userId,
      status,
      meio,
      horas,
      {
        email: EMAIL,
        whatsapp: FONE,
        ...(retirada ? { shipping_option_id: "store-pickup" } : {}),
      },
      cupom,
    ],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
     VALUES ($1, $2, 'Produto fictício 732', 3, 25)`,
    [id, produto],
  );
  return { id, produto };
}

async function observar(c, { id, produto }) {
  return (
    await c.query(
      `SELECT o.status, o.stock_returned_at IS NOT NULL AS devolveu,
              (SELECT estoque FROM public.produtos WHERE id = $2) AS estoque,
              (SELECT count(*)::int FROM public.marketplace_order_history h
                WHERE h.order_id = o.id AND h.new_status = 'cancelled'
                  AND h.created_by IS NULL
                  AND h.notes = 'visitante_sem_confirmacao_72h') AS automacoes
         FROM public.marketplace_orders o WHERE o.id = $1`,
      [id, produto],
    )
  ).rows[0];
}

async function consultarPorCodigo(c, { id }, identificado) {
  const codigo = "118273";
  // Código fictício, sem enviar e-mail; a leitura passa mesmo pela porta de anon.
  await c.query(
    `INSERT INTO public.otp_verifications (email, whatsapp, otp_code, expires_at, order_id)
     VALUES ($1, $2, $3, now() + interval '1 minute', $4)`,
    [EMAIL, FONE, codigo, id],
  );
  await c.query("SET LOCAL ROLE anon");
  const { rows } = await c.query(
    "SELECT public.get_orders_by_otp_v2($1, $2, $3, $4) AS resposta",
    [EMAIL, FONE, id.slice(-6), codigo],
  );
  await c.query("RESET ROLE");
  assert.equal(rows[0].resposta.ok, true);
  assert.equal(rows[0].resposta.orders.length, 1);
  const [visto] = rows[0].resposta.orders;
  assert.equal(visto.id, id);
  assert.equal(visto.cancelado_por_falta_de_confirmacao, identificado);
  assert.equal(Object.hasOwn(visto, "notes"), false);
  assert.equal(
    JSON.stringify(visto).includes("visitante_sem_confirmacao_72h"),
    false,
  );
}

async function conferir(c, ficha) {
  const { rows } = await c.query(
    ler(`scripts/publicacao/consultas/${ficha}.sql`),
  );
  assert.equal(
    estruturaDoRolFechado(
      rows,
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(ficha),
    ),
    null,
  );
  assert.deepEqual(
    rows.filter(({ ok }) => ok !== true),
    [],
  );
}

async function registrarRecebimento(c, { id }) {
  const admin = randomUUID();
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data)
     VALUES ($1, $2, '{"role":"admin"}'::jsonb)`,
    [admin, `${admin}@teste.invalid`],
  );
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role)
     VALUES ($1, 'Admin fictício 732', 'admin')
     ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
    [admin],
  );
  await c.query("SET LOCAL ROLE authenticated");
  await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [admin]);
  const { rows } = await c.query(
    "SELECT public.registrar_pagamento_recebido($1, true) AS recibo",
    [id],
  );
  await c.query("RESET ROLE");
  await c.query("SELECT set_config('app.rpc.user_id', '', true)");
  assert.equal(rows[0].recibo.payment_status, "recebido_na_entrega");
  assert.equal(rows[0].recibo.pagamento_recebido_por, admin);
}

async function conferirRecebidos(c) {
  const recebido = await pedido(c, { horas: 73, meio: "pix" });
  await registrarRecebimento(c, recebido);
  const legado = await pedido(c, { horas: 73 });
  await c.query(
    "UPDATE public.marketplace_orders SET payment_status = 'pago' WHERE id = $1",
    [legado.id],
  );
  const semPagamento = await pedido(c, { horas: 73 });

  for (const [registro, pagamento] of [
    [recebido, "recebido_na_entrega"],
    [legado, "pago"],
  ]) {
    const { rows } = await c.query(
      "SELECT status, payment_status FROM public.marketplace_orders WHERE id = $1",
      [registro.id],
    );
    assert.deepEqual(rows[0], { status: "pending", payment_status: pagamento });
  }

  await c.query("SELECT public.expirar_pedidos_vencidos()");
  for (const registro of [recebido, legado]) {
    const intacto = {
      status: "pending",
      devolveu: false,
      estoque: 7,
      automacoes: 0,
    };
    assert.deepEqual(await observar(c, registro), intacto, "varredura");
    // Como dono do clone, simula um candidato selecionado antes do recebimento.
    // A rotina privada precisa recusar por si só, após travar e reler o pedido.
    const { rows } = await c.query(
      `SELECT public.pedido__mudar_status_com_etapa(
         $1, 'cancelled', 'visitante_sem_confirmacao_72h',
         NULL::uuid, true, false, 'pending'
       ) AS cancelamento`,
      [registro.id],
    );
    assert.equal(rows[0].cancelamento, null, "reconferência sob trava");
    assert.deepEqual(await observar(c, registro), intacto, "reconferência");
  }
  assert.deepEqual(await observar(c, semPagamento), OK, "sem pagamento");
  console.log(
    "PASSOU recebimento manual e pagamento legado: sem cancelar nem repor estoque.",
  );
}

async function casos(c) {
  await c.query("BEGIN");
  try {
    await conferir(c, DEPOIS);
    await conferirRecebidos(c);
    const conta = randomUUID();
    await c.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [
      conta,
      `${conta}@teste.invalid`,
    ]);
    const cupom = randomUUID();
    await c.query(
      `INSERT INTO public.coupons (id, code, type, value, active, usage_count, usage_limit)
       VALUES ($1, 'TESTE732', 'percentage', 10, true, 1, 1)`,
      [cupom],
    );
    const vencido = await pedido(c, { horas: 73, cupom });
    const retirada = await pedido(c, {
      horas: 73,
      meio: "pix",
      retirada: true,
    });
    const canceladoAntes = await pedido(c, { horas: 100, status: "cancelled" });
    const controles = [
      ["71 h", await pedido(c, { horas: 71 }), "pending"],
      ["exatas 72 h", await pedido(c, { horas: 72 }), "pending"],
      [
        "aceito",
        await pedido(c, { horas: 100, status: "processing" }),
        "processing",
      ],
      ["com conta", await pedido(c, { horas: 100, userId: conta }), "pending"],
      ["online", await pedido(c, { horas: 100, meio: "online" }), "pending"],
      ["cancelado antes", canceladoAntes, "cancelled"],
    ];

    await c.query("SELECT public.expirar_pedidos_vencidos()");
    assert.deepEqual(
      await observar(c, vencido),
      OK,
      "visitante da entrega de 73 h",
    );
    assert.deepEqual(
      await observar(c, retirada),
      OK,
      "visitante da retirada de 73 h",
    );
    for (const [caso, registro, status] of controles) {
      assert.deepEqual(
        await observar(c, registro),
        { status, devolveu: false, estoque: 7, automacoes: 0 },
        caso,
      );
    }

    await consultarPorCodigo(c, vencido, true);
    await consultarPorCodigo(c, canceladoAntes, false);
    for (let ciclo = 0; ciclo < 2; ciclo += 1) {
      await c.query("SELECT public.expirar_pedidos_vencidos()");
      await c.query("SELECT public.devolver_cupons_de_pedidos_mortos()");
      assert.deepEqual(await observar(c, vencido), OK, "nova varredura");
      const { rows } = await c.query(
        "SELECT usage_count FROM public.coupons WHERE id = $1",
        [cupom],
      );
      assert.equal(rows[0].usage_count, 0, "vaga do cupom devolvida uma vez");
    }

    await desfazerVencimentoDaVisitanteNaTransacao(c);
    await conferir(c, ANTES);
    assert.deepEqual(
      await observar(c, vencido),
      OK,
      "rollback não desfaz cancelamentos",
    );
    await c.query(
      ler(
        "supabase/migrations/20261681000000_visitante_sem_confirmacao_vence.sql",
      ),
    );
    await conferir(c, DEPOIS);
    console.log(
      "PASSOU 73h, 71h, 72h, aceito, conta, online, entrega/retirada, estoque, cupom, OTP e rollback.",
    );
  } finally {
    await c.query("ROLLBACK");
  }
}

async function aceiteComTrava(c, connectionString) {
  const emAceite = await pedido(c, { horas: 100 });
  const painel = new Client({ connectionString });
  await painel.connect();
  try {
    await painel.query("BEGIN");
    await painel.query(
      "UPDATE public.marketplace_orders SET status = 'processing' WHERE id = $1",
      [emAceite.id],
    );
    await c.query("SET statement_timeout = '3s'");
    await c.query("SELECT public.expirar_pedidos_vencidos()");
    await painel.query("COMMIT");
    await c.query("SELECT public.expirar_pedidos_vencidos()");
    assert.deepEqual(await observar(c, emAceite), {
      status: "processing",
      devolveu: false,
      estoque: 7,
      automacoes: 0,
    });
    console.log(
      "PASSOU aceite em outra conexão: varredura pulou a trava e respeitou o aceite.",
    );
  } finally {
    await painel.end();
  }
}

async function main() {
  const connectionString = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(connectionString).pathname,
    "/prova_visitante_sem_confirmacao_vence_viva",
  );
  const c = new Client({ connectionString });
  await c.connect();
  try {
    await casos(c);
    await aceiteComTrava(c, connectionString);
  } finally {
    await c.end();
  }
}

main().catch((erro) => {
  console.error(erro);
  process.exitCode = 1;
});
