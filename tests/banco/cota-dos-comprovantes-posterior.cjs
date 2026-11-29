"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

// Só as provas históricas usam o corpo anterior, em transação no banco efêmero.
async function desfazerCotaDosComprovantesNaTransacao(c) {
  lerDatabaseUrlEfemera();
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo para o rollback versionado.
  const sql = fs.readFileSync(
    path.join(
      __dirname,
      "../../supabase/migrations/rollback-manual-20261672000000_o_comprovante_nao_gasta_a_cota_do_codigo.sql",
    ),
    "utf8",
  );
  await c.query(sql);
}

module.exports = { desfazerCotaDosComprovantesNaTransacao };
