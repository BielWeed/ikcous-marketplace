"use strict";

// Só no clone efêmero: sai antes da 1662 (mesma função) e da 1675 (coluna).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function desfazerLucroPorOrigemNaTransacao(cliente) {
  // A 20261683000000 (a troca baixa a peca entregue) sucede o analytics desta (e o fin_dre e a conclusao da 1675/1659): cai antes.
  await require("./a-troca-baixa-a-peca-entregue-posterior.cjs").desfazerTrocaBaixaNaTransacao(
    cliente,
  );
  const hashVivo = async () =>
    (
      await cliente.query(
        "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure('public.get_admin_analytics_v2(integer)')",
      )
    ).rows[0]?.h;
  if ((await hashVivo()) !== "f15c05d4a4009eb7115e66880bfb97aa") return false;
  const caminho = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "rollback-manual-20261678000000_o_lucro_desconta_as_saidas_distintas.sql",
  );
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo do rollback versionado.
  await cliente.query(fs.readFileSync(caminho, "utf8"));
  assert.equal(await hashVivo(), "b6cb9b487fdc4b603ce9313b46184897");
  return true;
}

module.exports = { desfazerLucroPorOrigemNaTransacao };
