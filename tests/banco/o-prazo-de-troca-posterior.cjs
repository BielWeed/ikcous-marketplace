"use strict";

const fs = require("node:fs");

const PRAZO_DE_TROCA = Object.freeze({
  nome: "20261676000000_o_prazo_de_troca_vale_o_da_compra.sql",
  noAr: "SELECT to_regclass('public.politica_devolucao_versoes') IS NOT NULL AS sim",
});

// Só em banco efêmero, na transação aberta do chamador. Desfaz a sucessora
// antes de testar os corpos da 1658, da 1237 e de seus antecessores.
async function desfazerPrazoDeTrocaNaTransacao(c) {
  // A 1684 sucede a 1676 em solicitar_devolucao e renomear_categoria: sai antes.
  await require("./a-categoria-sem-troca-vale-a-da-compra-posterior.cjs").desfazerCategoriaDaCompraNaTransacao(
    c,
  );
  if (!(await c.query(PRAZO_DE_TROCA.noAr)).rows[0]?.sim) return false;
  const rb = require.resolve(
    "../../supabase/migrations/rollback-manual-20261676000000_o_prazo_de_troca_vale_o_da_compra.sql",
  );
  await c.query(fs.readFileSync(rb, "utf8"));
  return true;
}

module.exports = { PRAZO_DE_TROCA, desfazerPrazoDeTrocaNaTransacao };
