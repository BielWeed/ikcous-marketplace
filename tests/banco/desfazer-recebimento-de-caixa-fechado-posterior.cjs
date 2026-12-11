"use strict";

/**
 * A migration 20261713000000 (desfazer recebimento em dinheiro de caixa fechado recusa) REDEFINE
 * public.registrar_pagamento_recebido(uuid, boolean) em cima do corpo da 20261243000000
 * (hash 88270bb1e228c90be73acca03a3cee4e).
 *
 * Toda prova viva que mede ou desfaz a 20261243000000 (ou a 20261197000000 / 20261195000000 por baixo
 * dela) sobre a árvore já migrada precisa desfazer ANTES esta migration: o pré-voo do rollback da
 * 20261243000000 recusa (B1_BASELINE_DIVERGENT) com um corpo posterior no ar. É o comportamento CERTO
 * (nunca restaurar por baixo de uma redefinição posterior).
 *
 * O rollback dela só restaura o corpo de UMA função e não apaga dado: seguro dentro de qualquer
 * transação de prova em clones efêmeros.
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * Os caminhos são montados de literais deste arquivo (migrations do repositório). */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261713000000_desfazer_recebimento_de_caixa_fechado_recusa.sql";
const PASTA = path.join(__dirname, "..", "..", "supabase", "migrations");
const ASSINATURA = "public.registrar_pagamento_recebido(uuid,boolean)";
const HASH_ANTERIOR = "88270bb1e228c90be73acca03a3cee4e";

function extrairHashDaMigration() {
  const sql = fs
    .readFileSync(path.join(PASTA, NOME), "utf8")
    .replace(/\r/g, "");
  const ini = sql.indexOf(
    "CREATE OR REPLACE FUNCTION public.registrar_pagamento_recebido(",
  );
  assert.ok(
    ini >= 0,
    `${NOME}: definição de registrar_pagamento_recebido ausente`,
  );
  const iniCorpo = sql.indexOf("AS $$", ini) + "AS $$".length;
  const fimCorpo = sql.indexOf("$$;", iniCorpo);
  assert.ok(fimCorpo > iniCorpo, `${NOME}: corpo da função malformado`);
  return crypto
    .createHash("md5")
    .update(sql.slice(iniCorpo, fimCorpo), "utf8")
    .digest("hex");
}

const HASH_DESTA = extrairHashDaMigration();

const DESFAZER_RECEBIMENTO_CAIXA_FECHADO = Object.freeze({
  nome: NOME,
  assinatura: ASSINATURA,
  hashAnterior: HASH_ANTERIOR,
  hashDesta: HASH_DESTA,
  noAr: `SELECT md5(replace(prosrc, chr(13), '')) = '${HASH_DESTA}' AS sim
           FROM pg_proc WHERE oid = to_regprocedure('${ASSINATURA}')`,
});

const hashVivo = async (cliente) =>
  (
    await cliente.query(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
      [ASSINATURA],
    )
  ).rows[0]?.h;

/** Desfaz a 20261713000000 na transação aberta, se estiver no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerDesfazerRecebimentoDeCaixaFechadoNaTransacao(cliente) {
  if ((await hashVivo(cliente)) !== HASH_DESTA) return false;
  const sql = fs.readFileSync(
    path.join(PASTA, `rollback-manual-${NOME}`),
    "utf8",
  );
  await cliente.query(sql);
  assert.equal(
    await hashVivo(cliente),
    HASH_ANTERIOR,
    `a 20261713000000 não restaurou ${ASSINATURA} ao corpo da 20261243000000; revise as sucessoras`,
  );
  return true;
}

module.exports = {
  DESFAZER_RECEBIMENTO_CAIXA_FECHADO,
  desfazerDesfazerRecebimentoDeCaixaFechadoNaTransacao,
};
