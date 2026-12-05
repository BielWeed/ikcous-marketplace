"use strict";

const { readFileSync } = require("node:fs");
const path = require("node:path");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");
const {
  desfazerVencimentoDaVisitanteNaTransacao,
} = require("./visitante-sem-confirmacao-posterior.cjs");

const MIGRATION =
  "20261410000000_a_lista_do_painel_e_o_rastreio_levam_o_nome_antigo_da_opcao.sql";
const PAINEL = Object.freeze({
  assinatura:
    "public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)",
  hash: "bfef98c2eeeaf9014d92d3e4cd97764d",
});
const RASTREIO = Object.freeze({
  assinatura: "public.get_orders_by_otp_v2(text,text,text,text)",
  hash: "96f080db2a488d8887a2dfd959bd9862",
});

const MIGRATION_REENVIO =
  "20261665000000_o_codigo_do_pedido_vale_nos_dois_celulares.sql";
const MIGRATION_PRIMEIRO_CODIGO =
  "20261673000000_cada_pedido_tem_um_codigo_por_dia_garantido.sql";
const MIGRATION_TETO_VISITANTE =
  "20261680000000_o_pedido_de_visitante_tem_dois_codigos_por_dia.sql";
const HASH_RASTREIO_REENVIO = "95d6957283869602683047a97d608074";

// A 1680 toca só a emissão e precisa ser desfeita antes da 1673.
async function desfazerTetoVisitanteNaTransacao(c) {
  lerDatabaseUrlEfemera();
  const { rows } = await c.query(
    "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure('public.generate_order_otp_v2(text,text,text)')",
  );
  if (rows[0]?.h !== "e6fb069c5504ed13ae444a785984165c") return;
  await c.query(
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Rollback versionado com caminho fixo.
    readFileSync(
      path.join(
        __dirname,
        "../../supabase/migrations",
        `rollback-manual-${MIGRATION_TETO_VISITANTE}`,
      ),
      "utf8",
    ),
  );
}

// As provas históricas precisam do corpo da 1410, não do reenvio que veio depois.
async function desfazerReenvioNaTransacao(c) {
  lerDatabaseUrlEfemera();
  await desfazerVencimentoDaVisitanteNaTransacao(c);
  const { rows } = await c.query(
    "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
    [RASTREIO.assinatura],
  );
  if (rows[0]?.h !== HASH_RASTREIO_REENVIO) return;
  await desfazerTetoVisitanteNaTransacao(c);
  // A 1673 troca só a emissão. Desfazê-la primeiro preserva a guarda da 1665.
  const emissao = await c.query(
    "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure('public.generate_order_otp_v2(text,text,text)')",
  );
  if (emissao.rows[0]?.h === "ffffa7d9794e09fda54444abc48a6584") {
    await c.query(
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo da migration.
      readFileSync(
        path.join(
          __dirname,
          "../../supabase/migrations",
          `rollback-manual-${MIGRATION_PRIMEIRO_CODIGO}`,
        ),
        "utf8",
      ),
    );
  }
  await c.query(
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo da migration, não vem de entrada.
    readFileSync(
      path.join(
        __dirname,
        "../../supabase/migrations",
        `rollback-manual-${MIGRATION_REENVIO}`,
      ),
      "utf8",
    ),
  );
}

// O chamador controla a transação. Os dois corpos voltam juntos, nunca apenas um.
async function desfazerRotulosHistoricosNaTransacao(c) {
  await require("./rpcs-paginadas-painel-escala-posterior.cjs").desfazerRpcsPaginadasPainelNaTransacao(
    c,
  );
  await desfazerReenvioNaTransacao(c);
  for (const alvo of [PAINEL, RASTREIO]) {
    const { rows } = await c.query(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
      [alvo.assinatura],
    );
    if (rows[0]?.h === alvo.hash) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Nome fixo da migration, não vem de entrada.
      const rollback = readFileSync(
        path.join(
          __dirname,
          "../../supabase/migrations",
          `rollback-manual-${MIGRATION}`,
        ),
        "utf8",
      );
      await c.query(rollback);
      return;
    }
  }
}

// As provas antigas de concorrência precisam que outras conexões vejam o corpo
// anterior. A restauração persiste só no clone isolado, que será descartado.
async function prepararCloneSemRotulosHistoricos(c) {
  const url = new URL(lerDatabaseUrlEfemera());
  if (!url.pathname.startsWith("/prova_")) {
    throw new Error("Esta prova exige o clone de rodar-isolado.cjs");
  }
  await c.query("BEGIN");
  try {
    await desfazerRotulosHistoricosNaTransacao(c);
    await c.query("COMMIT");
  } catch (erro) {
    await c.query("ROLLBACK");
    throw erro;
  }
}

module.exports = {
  PAINEL,
  RASTREIO,
  MIGRATION_REENVIO,
  MIGRATION_PRIMEIRO_CODIGO,
  MIGRATION_TETO_VISITANTE,
  HASH_RASTREIO_REENVIO,
  desfazerReenvioNaTransacao,
  desfazerTetoVisitanteNaTransacao,
  prepararCloneSemRotulosHistoricos,
  desfazerRotulosHistoricosNaTransacao,
};
