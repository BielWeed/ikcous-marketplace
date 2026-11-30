"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261690000000 (o lucro tira o dinheiro do pedido cancelado no dia do cancelamento) sucede UMA função: o fin_dre da
 * 20261683000000, o mesmo corpo com a dedução "Pedidos cancelados" e a saída posterior do pedido cancelado fora de "Estornos e devoluções".
 *
 * O rollback da 20261683000000 (e, por baixo dele, os das anteriores de fin_dre) recusa (B1_BASELINE_DIVERGENT) com o corpo novo no ar,
 * e é o comportamento CERTO. Então toda prova que desfaz ou mede uma delas isolada, sobre a árvore já migrada, tem de desfazer ESTA
 * primeiro, na própria transação/clone: `a-troca-baixa-a-peca-entregue-posterior.cjs` (por onde passa toda a cadeia do fin_dre) chama
 * este módulo antes de desfazer a 1683. Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL.
 */
const fs = require("node:fs");
const path = require("node:path");
const NOME = "20261690000000_o_lucro_tira_o_dinheiro_do_pedido_cancelado.sql";
// md5 de replace(prosrc, E'\r', ''): o corpo vigente (o da 20261683000000) e o desta migration.
const LUCRO_TIRA_O_CANCELADO = Object.freeze({
  nome: NOME,
  assinatura: "public.fin_dre(date,date)",
  hashVigente: "d450c4da8b767f39d5204f6dfe9e8345",
  hashDesta: "66302bf72340d1b309b70bc35400cbc3",
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;

/** Desfaz a 20261690000000 na transação aberta, se o fin_dre está no corpo dela; repetir é no-op. Devolve true se desfez. */
async function desfazerLucroTiraOCanceladoNaTransacao(c) {
  const { assinatura, hashDesta, hashVigente } = LUCRO_TIRA_O_CANCELADO;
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
      `a 20261690000000 nao devolveu ${assinatura} ao corpo vigente (${hashVigente}); vivo ${h}`,
    );
  return true;
}

module.exports = {
  LUCRO_TIRA_O_CANCELADO,
  desfazerLucroTiraOCanceladoNaTransacao,
};
