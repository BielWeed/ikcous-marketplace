"use strict";

/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos fixos dos SQLs versionados, nunca entrada de rede. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { falhar, lerDatabaseUrlEfemera } = require("./efemero.cjs");

const RAIZ = path.join(__dirname, "..", "..");
const lerSql = (...partes) =>
  fs.readFileSync(path.join(RAIZ, ...partes), "utf8");
const ficha = (nome) =>
  lerSql("scripts", "publicacao", "consultas", `${nome}.sql`);
const A = ficha(
  "232a-conferir-o-estorno-vinculado-fica-no-mes-da-saida-aplicado",
);
const B = ficha(
  "232b-antes-o-estorno-vinculado-fica-no-mes-da-saida-base-vigente",
);
const ANCESTRAIS = [
  "100a-conferir-o-financeiro-descreve-a-venda-do-balcao-aplicado",
  "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
].map(ficha);
const MIGRATION = lerSql(
  "supabase",
  "migrations",
  "20261679000000_o_estorno_vinculado_fica_no_mes_da_saida.sql",
);
const ROLLBACK = lerSql(
  "supabase",
  "migrations",
  "rollback-manual-20261679000000_o_estorno_vinculado_fica_no_mes_da_saida.sql",
);
const ANTERIOR = lerSql(
  "supabase",
  "migrations",
  "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql",
);

const CLIENTE = "7e7e1679-0000-4000-8000-0000000000c1";
const FIM_DE_NOVEMBRO = "2026-11-28";
const INICIO_DE_DEZEMBRO = "2026-12-01";

async function main() {
  const c = new Client({ connectionString: lerDatabaseUrlEfemera() });
  await c.connect();
  const q = (sql, params) => c.query(sql, params);
  const ler = async (sql, params) => (await q(sql, params)).rows[0]?.r;

  const consulta = async (sql) => (await q(sql)).rows;
  const corpo = () =>
    ler(
      "SELECT prosrc AS r FROM pg_proc WHERE oid = 'public.fin__movimentos(date,date)'::regprocedure",
    );
  const atributos = () =>
    ler(
      "SELECT to_jsonb(p) - 'prosrc' AS r FROM pg_proc p WHERE p.oid = 'public.fin__movimentos(date,date)'::regprocedure",
    );
  const semFalhas = async (sql) => {
    const linhas = await consulta(sql);
    assert.ok(linhas.length > 0);
    assert.deepEqual(
      linhas.filter(({ ok }) => ok !== true),
      [],
    );
    return linhas;
  };

  async function estorno(protocolo, origem, diaDaSaida) {
    const pedido = await ler(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, discount, shipping,
          status, canal, payment_method, payment_status, paid_at)
       VALUES ($1, 'Cliente fictício 1679', '{}', 250, 250, 0, 0, 'delivered',
               'online', 'online', 'pago', '2026-11-10 12:00:00-03')
       RETURNING id AS r`,
      [CLIENTE],
    );
    const refund = await ler(
      `INSERT INTO public.order_refunds
         (order_id, amount, solicitado_por, status, motivo, mp_refund_id, concluido_em)
       VALUES ($1, 100, 'lojista', 'concluido', 'Estorno fictício 1679', $2,
               '2026-12-01 12:00:00-03')
       RETURNING id AS r`,
      [pedido, protocolo],
    );
    if (origem !== null) {
      await q(
        `INSERT INTO public.devolucoes
           (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, resolucao_final,
            modalidade, metodo_retorno, status, valor_itens, valor_frete_ida, valor_reembolso,
            reembolso_manual, prazo_ate, politica, concluida_em, refund_id, origem_saida,
            saida_registrada_em)
         VALUES ($1, $2, $3, 'arrependimento', 'desisti', 'reembolso', 'reembolso',
                 'local', 'entrega_na_loja', 'concluida', 100, 0, 100, false,
                 '2026-12-10', '{}', '2026-11-28 12:00:00-03', $4, $5, $6)`,
        [protocolo, pedido, CLIENTE, refund, origem, diaDaSaida],
      );
    }
    return { pedido, id: `estorno:${refund}` };
  }

  async function conferirMes({ pedido, id }, dia, outroMes, contexto) {
    const linhas = async (inicio, fim) =>
      (
        await q(
          `SELECT id, data::text, data_competencia::text, valor::text, status
             FROM public.fin__movimentos($1::date, $2::date)
            WHERE pedido_id = $3 AND tipo = 'saida'`,
          [inicio, fim, pedido],
        )
      ).rows;
    const movimento = [
      {
        id,
        data: dia,
        data_competencia: dia,
        valor: "100.00",
        status: "realizado",
      },
    ];
    assert.deepEqual(await linhas(null, null), movimento, contexto);
    const novembro = ["2026-11-01", "2026-11-30"];
    const dezembro = ["2026-12-01", "2026-12-31"];
    assert.deepEqual(
      await linhas(...(dia === FIM_DE_NOVEMBRO ? novembro : dezembro)),
      movimento,
    );
    assert.deepEqual(
      await linhas(...(outroMes === FIM_DE_NOVEMBRO ? novembro : dezembro)),
      [],
    );
  }

  try {
    assert.match(await ler("SELECT current_database() AS r"), /^prova_/);
    await q("BEGIN");
    await q("SET LOCAL DateStyle = 'ISO, YMD'");
    await q(
      "INSERT INTO auth.users (id, email) VALUES ($1::uuid, $1::text || '@r1679.invalid')",
      [CLIENTE],
    );
    await q(
      "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa fictícia 1679', 'customer')",
      [CLIENTE],
    );
    const registradoEm = "2026-11-28 12:00:00-03";
    const direto = await estorno("DV-1679-DIRETO", null, null);
    const semData = await estorno("DV-1679-SEM-DATA", "mp_painel", null);
    const outraOrigem = await estorno("DV-1679-PIX", "banco_pix", registradoEm);
    const vinculado = await estorno(
      "DV-1679-VINCULADO",
      "mp_painel",
      registradoEm,
    );

    for (const [caso, contexto] of [
      [direto, "MP direto: continua em dezembro"],
      [semData, "vínculo sem data da saída: continua em dezembro"],
      [outraOrigem, "vínculo de outra origem: continua em dezembro"],
    ]) {
      await conferirMes(caso, INICIO_DE_DEZEMBRO, FIM_DE_NOVEMBRO, contexto);
    }
    await conferirMes(
      vinculado,
      FIM_DE_NOVEMBRO,
      INICIO_DE_DEZEMBRO,
      "MP vinculado: a data e a competência são as da saída registrada em novembro",
    );
    // Confere as fichas como o papel de leitura da API, sem EXECUTE de fin__dia.
    const impacto = "estornos vinculados que mudam de mes nesta loja";
    await q("CREATE ROLE prova_1679_leitura NOLOGIN BYPASSRLS");
    await q("CREATE ROLE prova_1679_leitura_parcial NOLOGIN");
    await q(
      "GRANT pg_read_all_data TO prova_1679_leitura, prova_1679_leitura_parcial",
    );
    await q("SET LOCAL ROLE prova_1679_leitura");
    assert.equal(
      await ler(
        "SELECT has_function_privilege(current_user, 'public.fin__dia(timestamptz)', 'EXECUTE') AS r",
      ),
      false,
    );
    await semFalhas(A);
    assert.equal(
      (await semFalhas(B)).find(({ item }) => item === impacto)?.vivo,
      "1",
    );
    const fichasCom1679 = [];
    for (const sql of ANCESTRAIS) fichasCom1679.push(await semFalhas(sql));
    await q("SET LOCAL ROLE prova_1679_leitura_parcial");
    const parcial = (await consulta(B)).find(({ item }) => item === impacto);
    assert.equal(parcial?.vivo, "VISIBILIDADE_INCOMPLETA");
    assert.equal(parcial?.ok, false);
    await q("RESET ROLE");

    const antes = await atributos();
    const corpoNovo = await corpo();
    await q(ROLLBACK);
    const corpoAnterior = ANTERIOR.replaceAll("\r", "")
      .split(
        "CREATE OR REPLACE FUNCTION public.fin__movimentos(p_inicio date, p_fim date)",
      )[1]
      .split("$$")[1];
    assert.equal((await corpo()).replaceAll("\r", ""), corpoAnterior);
    assert.deepEqual(await atributos(), antes);
    await conferirMes(
      vinculado,
      INICIO_DE_DEZEMBRO,
      FIM_DE_NOVEMBRO,
      "controle com rollback: o mesmo estorno vinculado volta para dezembro",
    );
    assert.deepEqual(
      (await consulta(A)).filter(({ ok }) => !ok).map(({ item }) => item),
      ["fin__movimentos: corpo esperado (md5)"],
    );
    assert.equal(
      (await semFalhas(B)).find(({ item }) => item === impacto)?.vivo,
      "1",
    );
    const fichasCom1675 = [];
    for (const sql of ANCESTRAIS) fichasCom1675.push(await semFalhas(sql));
    assert.deepEqual(fichasCom1675, fichasCom1679);

    await q("SAVEPOINT corpo_alheio");
    const definicao = MIGRATION.slice(
      MIGRATION.indexOf("CREATE OR REPLACE FUNCTION"),
      MIGRATION.indexOf("DO $postflight_migration_1679$"),
    );
    await q(
      definicao.replace("WITH vendas", "-- corpo não aprovado\n  WITH vendas"),
    );
    const corpoAlheio = await corpo();
    assert.notEqual(corpoAlheio, corpoNovo);
    for (const sql of [MIGRATION, ROLLBACK]) {
      await q("SAVEPOINT recusa");
      await assert.rejects(
        q(sql),
        /B1_BASELINE_DIVERGENT: corpo desconhecido de fin__movimentos/,
      );
      await q("ROLLBACK TO SAVEPOINT recusa");
      await q("RELEASE SAVEPOINT recusa");
      assert.equal(await corpo(), corpoAlheio);
    }
    await q("ROLLBACK TO SAVEPOINT corpo_alheio");

    await q(MIGRATION);
    await q(MIGRATION);
    assert.equal(await corpo(), corpoNovo);
    assert.deepEqual(await atributos(), antes);
    await q("ROLLBACK");
  } finally {
    await c.end();
  }

  console.log(
    "PASS: MP vinculado cai em 28/11 no extrato e na competência; estorno direto, sem data ou de outra origem continua em 01/12. Fichas, rollback e reaplicação conferidos.",
  );
}

main().catch((erro) => falhar("ESTORNO-1679", erro.stack ?? String(erro)));
