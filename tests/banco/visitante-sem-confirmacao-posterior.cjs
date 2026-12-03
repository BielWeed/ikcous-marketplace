"use strict";

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");
const {
  desfazerOPedidoDeContaSemAceiteVenceNaTransacao,
} = require("./o-pedido-de-conta-sem-aceite-vence-em-7-dias-posterior.cjs");

const MIGRATION_VENCIMENTO_VISITANTE =
  "20261681000000_visitante_sem_confirmacao_vence.sql";
const HASH_RASTREIO_VENCIMENTO_VISITANTE = "d1cd252b7d296d826d32d50a0b8dacfa";

// Provas históricas desfazem primeiro a sucessora dentro da sua transação.
async function desfazerVencimentoDaVisitanteNaTransacao(c) {
  lerDatabaseUrlEfemera();
  // A 20261703000000 (o pedido de conta vence em 7 dias) sucede os dois corpos da 1681: cai ANTES, senao o pre-voo do rollback da 1681 recusa.
  await desfazerOPedidoDeContaSemAceiteVenceNaTransacao(c);
  const { rows } = await c.query(
    `SELECT md5(replace(prosrc, chr(13), '')) AS hash FROM pg_proc
     WHERE oid = to_regprocedure('public.expirar_pedidos_vencidos()')`,
  );
  if (rows[0]?.hash !== "c7d572c30eff71ac9c17725a4f48275a") return;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Arquivo fixo da prova.
  const rollback = readFileSync(
    join(
      __dirname,
      "../../supabase/migrations",
      `rollback-manual-${MIGRATION_VENCIMENTO_VISITANTE}`,
    ),
    "utf8",
  );
  await c.query(rollback);
}

module.exports = {
  MIGRATION_VENCIMENTO_VISITANTE,
  HASH_RASTREIO_VENCIMENTO_VISITANTE,
  desfazerVencimentoDaVisitanteNaTransacao,
};
