"use strict";

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

// Provas históricas desfazem primeiro a sucessora dentro da sua transação.
async function desfazerVencimentoDaVisitanteNaTransacao(c) {
  lerDatabaseUrlEfemera();
  const { rows } = await c.query(
    `SELECT md5(replace(prosrc, chr(13), '')) AS hash FROM pg_proc
     WHERE oid = to_regprocedure('public.expirar_pedidos_vencidos()')`,
  );
  if (rows[0]?.hash !== "43ee6b903422bd889ab370fdd4a1be91") return;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Arquivo fixo da prova.
  const rollback = readFileSync(
    join(
      __dirname,
      "../../supabase/migrations/rollback-manual-20261681000000_visitante_sem_confirmacao_vence.sql",
    ),
    "utf8",
  );
  await c.query(rollback);
}

module.exports = { desfazerVencimentoDaVisitanteNaTransacao };
