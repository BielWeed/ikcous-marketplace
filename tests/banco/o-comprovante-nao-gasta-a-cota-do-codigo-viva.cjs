"use strict";

// Regressão de cotas com pedidos fictícios e RPCs internas, só no clone do CI.
// Nenhuma edge function, endpoint público ou serviço de e-mail é chamado.
/* eslint-disable security/detect-non-literal-fs-filename -- Caminhos de arquivos versionados; nao vem da rede. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera, falhar } = require("./efemero.cjs");
const {
  ROL_FECHADO_POR_CONSULTA,
} = require("../../scripts/publicacao/conferir-banco.cjs");

const {
  desfazerOComprovanteAguentaODiaForteNaTransacao,
} = require("./o-comprovante-aguenta-o-dia-forte-posterior.cjs");

const RAIZ = path.resolve(__dirname, "../..");
const F = "20261672000000_o_comprovante_nao_gasta_a_cota_do_codigo.sql";
const A = "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado";
const B = "225b-antes-o-comprovante-nao-gasta-a-cota-do-codigo-base-vigente";
const ler = (arquivo) => fs.readFileSync(path.join(RAIZ, arquivo), "utf8");
const sqlDe = (consulta) => ler(`scripts/publicacao/consultas/${consulta}.sql`);
const SQL_VISITANTE =
  "SELECT public.reivindicar_comprovante_da_visitante($1::uuid) AS aceito";
const SQL_COMUM =
  "SELECT public.reivindicar_email_de_confirmacao($1::uuid) AS aceito";

async function emTransacao(c, fn) {
  await c.query("BEGIN");
  try {
    await fn();
  } finally {
    await c.query("ROLLBACK");
  }
}

async function verificarFichas(c, a, b) {
  const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA));
  for (const [consulta, esperado] of [
    [A, a],
    [B, b],
  ]) {
    const { rows } = await c.query(sqlDe(consulta));
    assert.deepEqual(
      rows.map((x) => x.item).sort(),
      [...rol.get(consulta)].sort(),
      consulta,
    );
    assert.equal(rows.filter((x) => x.ok === true).length, esperado, consulta);
  }
}

async function md5DaEmissao(c) {
  const { rows } = await c.query(`
    SELECT md5(replace(prosrc, chr(13), '')) AS hash
      FROM pg_catalog.pg_proc
     WHERE oid = to_regprocedure('public.generate_order_otp_v2(text,text,text)')
  `);
  assert.equal(rows.length, 1, "a função de emissão existe");
  assert.match(rows[0].hash, /^[0-9a-f]{32}$/);
  return rows[0].hash;
}

async function provarCotas(c, misturar) {
  const email = "comprovante-1672@example.invalid";
  const fone = "34900001672";
  const ids = Array.from(
    { length: 13 },
    (_, i) => `1672beef-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  );
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_phone, customer_data,
        total, subtotal, payment_status, payment_method, canal)
     SELECT id, NULL, 'Cliente Sintetico', $2::text, jsonb_build_object('email', $3::text),
            50, 50, 'aguardando', 'cash', 'online'
       FROM unnest($1::uuid[]) AS ids(id)`,
    [ids, fone, email],
  );

  await c.query("SET LOCAL ROLE service_role");
  for (const [i, id] of ids.slice(0, 10).entries()) {
    const sql = misturar && i % 2 === 1 ? SQL_COMUM : SQL_VISITANTE;
    assert.equal(
      (await c.query(sql, [id])).rows[0].aceito,
      true,
      `vaga ${i + 1}`,
    );
  }
  assert.equal(
    (await c.query(SQL_VISITANTE, [ids[10]])).rows[0].aceito,
    false,
    "11º comprovante",
  );
  assert.equal(
    (await c.query(SQL_COMUM, [ids[11]])).rows[0].aceito,
    false,
    "o caminho comum usa a mesma cota",
  );
  const codigo = await c.query(
    "SELECT (public.generate_order_otp_v2($1, $2, $3) ->> 'ok')::boolean AS gerado",
    [email, fone, ids[12].slice(-12)],
  );
  assert.equal(
    codigo.rows[0].gerado,
    true,
    "a cota dos comprovantes não impede o código",
  );
  await c.query("RESET ROLE");

  const { rows } = await c.query(
    `SELECT id::text AS id FROM public.marketplace_orders
      WHERE id = ANY($1::uuid[]) AND confirmation_email_sent_at IS NOT NULL
      ORDER BY id`,
    [ids],
  );
  assert.deepEqual(
    rows.map((x) => x.id),
    ids.slice(0, 10),
    "só as dez reservas marcam o pedido",
  );
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(url).pathname,
    "/prova_o_comprovante_nao_gasta_a_cota_do_codigo_viva",
    "execute somente via rodar-isolado.cjs",
  );
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await emTransacao(c, () => provarCotas(c, false));
    await emTransacao(c, () => provarCotas(c, true));
    await emTransacao(c, async () => {
      await verificarFichas(c, 3, 1);
      for (const consulta of [
        "21a-conferir-teto-de-email-aplicado",
        "212a-conferir-a-visitante-deixa-o-email-aplicado",
      ]) {
        const { rows } = await c.query(sqlDe(consulta));
        assert.ok(rows.length > 0, consulta);
        assert.deepEqual(
          rows.filter((x) => x.ok !== true),
          [],
          consulta,
        );
      }
      // A 20261700000000 (o comprovante aguenta o dia forte) sucede os dois corpos desta migration: sai ANTES, senao o rollback
      // da 1672 recusa (o corpo vivo nao e o dela). So se no ar; repetir e' no-op.
      await desfazerOComprovanteAguentaODiaForteNaTransacao(c);
      await c.query(ler(`supabase/migrations/rollback-manual-${F}`));
      await verificarFichas(c, 1, 3);
      const antes = await md5DaEmissao(c);
      const sql = ler(`supabase/migrations/${F}`);
      for (const etapa of ["aplicar", "reaplicar"]) {
        await c.query(sql);
        assert.equal(
          await md5DaEmissao(c),
          antes,
          `${etapa} a 1672 não pode mudar o corpo da emissão de código`,
        );
      }
      await verificarFichas(c, 3, 1);
    });
    console.log("[cotas-de-comprovante] 3/3 provas passaram.");
  } finally {
    await c.end();
  }
}

main().catch((e) => falhar("FALHOU", e.message));
