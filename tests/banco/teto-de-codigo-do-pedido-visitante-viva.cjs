"use strict";

// Prova só no clone descartável do CI. Simula o histórico de envios no
// contador; não chama a Edge e não envia e-mail.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const {
  estruturaDoRolFechado,
  ROL_FECHADO_POR_CONSULTA,
} = require("../../scripts/publicacao/conferir-banco.cjs");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera, falhar } = require("./efemero.cjs");

const PEDIDO = "73100000-0000-4000-8000-000000000731";
const CONTA = "73100000-0000-4000-8000-000000000732";
const EMAIL = "pedido-731@teste.invalid";
const FONE = "11900000731";

async function comPedido(c, userId, envios, caso) {
  await c.query("BEGIN");
  try {
    if (userId) {
      await c.query(
        "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, '{}'::jsonb)",
        [userId, EMAIL],
      );
    }
    await c.query(
      `INSERT INTO public.marketplace_orders
         (id, user_id, customer_name, customer_phone, customer_data, total, subtotal, payment_status)
       VALUES ($1, $2, 'Cliente de teste', $3, jsonb_build_object('email', $4::text),
               100, 100, 'aguardando')`,
      [PEDIDO, userId, FONE, EMAIL],
    );
    await c.query(
      `INSERT INTO public.email_da_loja_contadores (chave, hora, n)
       VALUES ($1, date_trunc('hour', now()) - interval '2 hours', $2)`,
      [`codigo:pedido:${PEDIDO}`, envios],
    );
    await c.query("SET LOCAL ROLE service_role");
    await caso();
  } finally {
    await c.query("ROLLBACK");
  }
}

async function gerar(c) {
  const { rows } = await c.query(
    "SELECT public.generate_order_otp_v2($1, $2, $3) AS otp",
    [EMAIL, FONE, PEDIDO.slice(-6)],
  );
  return rows[0].otp;
}

const ler = (arquivo) =>
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminhos versionados, fixos desta prova.
  readFileSync(join(__dirname, "../..", arquivo), "utf8");

async function conferirFichasERollback(c) {
  const antes =
    "233b-antes-o-pedido-de-visitante-tem-dois-codigos-por-dia-base-vigente";
  const depois =
    "233a-conferir-o-pedido-de-visitante-tem-dois-codigos-por-dia-aplicado";
  const corpo = ["generate_order_otp_v2: corpo exato (md5)"];
  const falhas = async (ficha) => {
    const { rows } = await c.query(
      ler(`scripts/publicacao/consultas/${ficha}.sql`),
    );
    const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(ficha);
    assert.ok(rol);
    assert.equal(estruturaDoRolFechado(rows, rol), null);
    return rows.filter((r) => r.ok !== true).map((r) => r.item);
  };
  await c.query("BEGIN");
  try {
    assert.deepEqual(await falhas(depois), []);
    assert.deepEqual(await falhas(antes), corpo);
    await c.query(
      ler(
        "supabase/migrations/rollback-manual-20261680000000_o_pedido_de_visitante_tem_dois_codigos_por_dia.sql",
      ),
    );
    assert.deepEqual(await falhas(antes), []);
    assert.deepEqual(await falhas(depois), corpo);

    const { rows } = await c.query(
      "SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.generate_order_otp_v2(text,text,text)')",
    );
    const anterior = ler(
      "supabase/migrations/20261673000000_cada_pedido_tem_um_codigo_por_dia_garantido.sql",
    );
    const [, esperado] = anterior.match(/AS \$\$([\s\S]*?)\$\$;/);
    assert.equal(
      rows[0].prosrc.replaceAll("\r", ""),
      esperado.replaceAll("\r", ""),
    );

    await c.query(
      ler(
        "supabase/migrations/20261680000000_o_pedido_de_visitante_tem_dois_codigos_por_dia.sql",
      ),
    );
    assert.deepEqual(await falhas(depois), []);
    console.log("PASSOU: fichas 233a/233b e rollback do corpo anterior.");
  } finally {
    await c.query("ROLLBACK");
  }
}

async function main() {
  const connectionString = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(connectionString).pathname,
    "/prova_teto_de_codigo_do_pedido_visitante_viva",
  );
  const c = new Client({ connectionString });
  await c.connect();
  try {
    const limiteDoPedido = {
      code: "P0001",
      message: "teto de envio de codigo atingido (pedido)",
    };
    await comPedido(c, null, 1, async () => {
      assert.equal((await gerar(c)).ok, true, "visitante recebe o segundo");
    });
    await comPedido(c, null, 2, async () => {
      await assert.rejects(
        gerar(c),
        limiteDoPedido,
        "o terceiro código de visitante deve ser recusado pelo teto do pedido",
      );
    });
    await comPedido(c, CONTA, 2, async () => {
      assert.equal((await gerar(c)).ok, true, "conta recebe o terceiro");
    });
    await comPedido(c, CONTA, 4, async () => {
      assert.equal((await gerar(c)).ok, true, "conta recebe o quinto");
    });
    await comPedido(c, CONTA, 5, () =>
      assert.rejects(gerar(c), limiteDoPedido),
    );
    console.log("PASSOU: visitante recebe até dois códigos e conta até cinco.");
    await conferirFichasERollback(c);
  } finally {
    await c.end();
  }
}

main().catch((erro) =>
  falhar("TETO DE CÓDIGO DO PEDIDO", erro.stack ?? String(erro)),
);
