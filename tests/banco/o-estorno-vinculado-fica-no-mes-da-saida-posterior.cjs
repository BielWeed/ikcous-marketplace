"use strict";

// Só no clone efêmero: devolve fin__movimentos ao corpo que o rollback da 1675 exige.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function desfazerMesDoEstornoNaTransacao(cliente) {
  const hashVivo = async () =>
    (
      await cliente.query(
        "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure('public.fin__movimentos(date,date)')",
      )
    ).rows[0]?.h;
  if ((await hashVivo()) !== "60d73a1ec282c9b779480b1c93e409e6") return false;
  const caminho = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "rollback-manual-20261679000000_o_estorno_vinculado_fica_no_mes_da_saida.sql",
  );
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo do rollback versionado.
  await cliente.query(fs.readFileSync(caminho, "utf8"));
  assert.equal(await hashVivo(), "4facb25c7f90c172e5094b35e9428667");
  return true;
}

module.exports = { desfazerMesDoEstornoNaTransacao };
