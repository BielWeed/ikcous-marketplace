"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261691000000 (a taxa de devolução não conta o pedido cancelado antes do envio) sucede UMA função: o crm_visao da 20261232000000,
 * o mesmo corpo com UMA condição a mais na turma da taxa.
 *
 * O rollback da 20261232000000 (e, por baixo dele, o da 20261227000000) recusa (B1_BASELINE_DIVERGENT) com o corpo novo no ar, e é o
 * comportamento CERTO. Então toda prova que desfaz ou mede a 32 ou a 27 isolada, sobre a árvore já migrada, tem de desfazer ESTA
 * primeiro, na própria transação/clone. Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL.
 */
const fs = require("node:fs");
const path = require("node:path");
const NOME =
  "20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql";
// md5 de replace(prosrc, E'\r', ''): o corpo vigente (o da 20261232000000) e o desta migration.
const TAXA_SEM_CANCELADO = Object.freeze({
  nome: NOME,
  assinatura: "public.crm_visao(date,date)",
  hashVigente: "0dfda3ea5129c6f8aabfcf0052fd2936",
  hashDesta: "03f22ccab2125d9618948f3a7b0dff51",
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;

/** Desfaz a 20261691000000 na transação aberta, se o crm_visao está no corpo dela; repetir é no-op. Devolve true se desfez. */
async function desfazerTaxaSemCanceladoNaTransacao(c) {
  // A 20261712000000 (os numeros do CRM e do painel fecham com a lista) sucede o crm_visao desta (corpo da 1691): sai ANTES (so se no ar).
  await require("./os-numeros-do-crm-e-do-painel-fecham-com-a-lista-posterior.cjs").desfazerNumerosDoCrmNaTransacao(
    c,
  );
  const { assinatura, hashDesta, hashVigente } = TAXA_SEM_CANCELADO;
  if ((await c.query(hashVivo, [assinatura])).rows[0]?.h !== hashDesta)
    return false;
  await c.query(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "supabase",
        "migrations",
        `rollback-manual-${NOME}`,
      ),
      "utf8",
    ),
  );
  const h = (await c.query(hashVivo, [assinatura])).rows[0]?.h;
  if (h !== hashVigente)
    throw new Error(
      `a 20261691000000 nao devolveu ${assinatura} ao corpo vigente (${hashVigente}); vivo ${h}`,
    );
  return true;
}

module.exports = {
  TAXA_SEM_CANCELADO,
  desfazerTaxaSemCanceladoNaTransacao,
};
