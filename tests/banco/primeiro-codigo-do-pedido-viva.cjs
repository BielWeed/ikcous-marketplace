"use strict";

// Prova no clone do RPC CI. Pré-carrega os contadores diretamente; não faz
// pedidos pela API, não chama a Edge e não envia e-mail.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera, falhar } = require("./efemero.cjs");
const {
  desfazerTetoVisitanteNaTransacao,
} = require("./rotulo-historico-posterior.cjs");
const {
  estruturaDoRolFechado,
  ROL_FECHADO_POR_CONSULTA,
} = require("../../scripts/publicacao/conferir-banco.cjs");

const ID = "65700000-0000-4000-8000-000000000657";
const EMAIL = "pedido-657@teste.invalid";
const FONE = "11900000657";
const PEDIDO = `codigo:pedido:${ID}`;
const LOJA = "codigo:loja";
const ANTES =
  "226b-antes-cada-pedido-tem-um-codigo-por-dia-garantido-base-vigente";
const DEPOIS =
  "226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado";

// eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminhos fixos da prova, não vêm de entrada.
const arquivo = (rel) => readFileSync(join(__dirname, "../..", rel), "utf8");
const gerar = async (c) => {
  await c.query("SET LOCAL ROLE service_role");
  const { rows } = await c.query(
    "SELECT public.generate_order_otp_v2($1, $2, $3) AS otp",
    [EMAIL, FONE, ID.slice(-6)],
  );
  await c.query("RESET ROLE");
  return rows[0].otp;
};

const destinatario = async (c) =>
  (
    await c.query(
      "SELECT 'destinatario:' || public.chave_do_destinatario($1) AS chave",
      [EMAIL],
    )
  ).rows[0].chave;

async function gasto(c, chave, n, horas = 2) {
  await c.query(
    `INSERT INTO public.email_da_loja_contadores (chave, hora, n)
     VALUES ($1, date_trunc('hour', now()) - $3::integer * interval '1 hour', $2)`,
    [chave, n, horas],
  );
}

async function total(c, chave) {
  const { rows } = await c.query(
    `SELECT coalesce(sum(n), 0)::int AS n FROM public.email_da_loja_contadores
     WHERE chave = $1 AND hora > date_trunc('hour', now()) - interval '24 hours'
       AND hora <= date_trunc('hour', now())`,
    [chave],
  );
  return rows[0].n;
}

async function comPedido(c, caso) {
  await c.query("BEGIN");
  try {
    await c.query(
      `INSERT INTO public.marketplace_orders
         (id, customer_name, customer_phone, customer_data, total, subtotal, payment_status)
       VALUES ($1, 'Visitante de teste', $2, jsonb_build_object('email', $3::text),
               100, 100, 'aguardando')`,
      [ID, FONE, EMAIL],
    );
    await caso(c);
  } finally {
    await c.query("ROLLBACK");
  }
}

async function recusadoSemGravar(c, motivo) {
  const dest = await destinatario(c);
  const snapshot = async () => {
    const { rows } = await c.query(
      "SELECT count(*)::int AS n FROM public.otp_verifications WHERE order_id = $1",
      [ID],
    );
    return [
      rows[0].n,
      await total(c, PEDIDO),
      await total(c, dest),
      await total(c, LOJA),
    ];
  };
  const antes = await snapshot();
  await c.query("SAVEPOINT tentativa");
  await assert.rejects(gerar(c), {
    message: `teto de envio de codigo atingido (${motivo})`,
  });
  await c.query("ROLLBACK TO SAVEPOINT tentativa");
  await c.query("RELEASE SAVEPOINT tentativa");
  assert.deepEqual(await snapshot(), antes);
}

async function primeiroComVagaNaLoja(c) {
  const dest = await destinatario(c);
  await gasto(c, dest, 10);
  await gasto(c, LOJA, 39);
  // Uma reserva de outro dia não transforma o código de hoje em reenvio.
  await gasto(c, PEDIDO, 5, 25);
  assert.equal((await gerar(c)).ok, true);
  assert.equal(await total(c, dest), 11);
  assert.equal(await total(c, PEDIDO), 1);
  assert.equal(await total(c, LOJA), 40);
}

async function segundoComDestinatarioNoTeto(c) {
  await gasto(c, PEDIDO, 1, 0);
  await gasto(c, await destinatario(c), 10);
  // Mesmo sem registro de OTP (expirado e removido), o contador guarda o envio.
  await recusadoSemGravar(c, "destinatario");
}

async function sextoComPedidoNoTeto(c) {
  await gasto(c, PEDIDO, 5);
  await recusadoSemGravar(c, "pedido");
}

async function primeiroComLojaNoTeto(c) {
  await gasto(c, LOJA, 40);
  await gasto(c, await destinatario(c), 10);
  assert.equal(await total(c, PEDIDO), 0);
  await recusadoSemGravar(c, "loja");
}

async function falhasDaFicha(c, nome) {
  const { rows } = await c.query(
    arquivo(`scripts/publicacao/consultas/${nome}.sql`),
  );
  assert.equal(
    estruturaDoRolFechado(
      rows,
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome),
    ),
    null,
  );
  return rows.filter((r) => r.ok !== true).map((r) => r.item);
}

async function conferirAntesEDepois(c) {
  await desfazerTetoVisitanteNaTransacao(c);
  const corpo = ["generate_order_otp_v2: corpo exato (md5)"];
  assert.deepEqual(await falhasDaFicha(c, DEPOIS), []);
  assert.deepEqual(await falhasDaFicha(c, ANTES), corpo);
  await c.query(
    arquivo(
      "supabase/migrations/rollback-manual-20261673000000_cada_pedido_tem_um_codigo_por_dia_garantido.sql",
    ),
  );
  assert.deepEqual(await falhasDaFicha(c, ANTES), []);
  assert.deepEqual(await falhasDaFicha(c, DEPOIS), corpo);

  // Controle da regressão: mesmo estado sintético, sem reproduzir o abuso.
  await gasto(c, await destinatario(c), 10);
  await recusadoSemGravar(c, "destinatario");
  await c.query(
    arquivo(
      "supabase/migrations/20261673000000_cada_pedido_tem_um_codigo_por_dia_garantido.sql",
    ),
  );
  assert.deepEqual(await falhasDaFicha(c, DEPOIS), []);
}

async function main() {
  const connectionString = lerDatabaseUrlEfemera();
  assert.match(new URL(connectionString).pathname, /^\/prova_/);
  const c = new Client({ connectionString });
  await c.connect();
  try {
    for (const caso of [
      primeiroComVagaNaLoja,
      segundoComDestinatarioNoTeto,
      sextoComPedidoNoTeto,
      primeiroComLojaNoTeto,
      conferirAntesEDepois,
    ]) {
      await comPedido(c, caso);
      console.log(`PASSOU: ${caso.name}`);
    }
  } finally {
    await c.end();
  }
}

main().catch((erro) =>
  falhar("PRIMEIRO CÓDIGO DO PEDIDO", erro.stack ?? String(erro)),
);
