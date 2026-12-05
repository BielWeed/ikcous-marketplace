"use strict";

/**
 * A 20261689000000 (a devolução em duas partes fecha o pedido) redefine concluir_estorno em cima do corpo que a
 * 20261270000000 deixou.
 *
 * Toda prova viva que mede a 20261270000000 ISOLADA (o rollback dela, a consulta 57b) tem de desfazer ANTES esta: ela é
 * a mais nova, e o pré-voo do rollback da 270 recusa (B1_BASELINE_DIVERGENT) com o corpo dela no ar. É o comportamento
 * CERTO (nunca restaurar por baixo de uma redefinição posterior). Este módulo é a entrada única, no formato { nome, noAr }
 * das outras listas de "posteriores"; pagamento-adiantado-posterior.cjs o chama primeiro, então as provas históricas da
 * 226/241 não precisam saber dele.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL.
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * O caminho é montado de literais deste arquivo (a migration do repositório). */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261689000000_a_devolucao_em_duas_partes_fecha_o_pedido.sql";
const HASH_DESTA = "ff42082a1fafa3fbaa7cb618530f5c55";
const HASH_DA_270 = "1738457c2b95c5c3709beed42e656394";

const HASH_CONCLUIR = `SELECT md5(replace(prosrc, chr(13), '')) AS hash
  FROM pg_proc WHERE oid = to_regprocedure('public.concluir_estorno(uuid,text,text,text)')`;

const DEVOLUCAO_EM_DUAS_PARTES = Object.freeze({
  nome: NOME,
  noAr: `SELECT COALESCE((SELECT md5(replace(prosrc, chr(13), ''))
    FROM pg_proc WHERE oid = to_regprocedure('public.concluir_estorno(uuid,text,text,text)'))
    = '${HASH_DESTA}', false) AS sim`,
});

/** Desfaz a 20261689000000 na transação aberta, se no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerDevolucaoEmDuasPartesNaTransacao(cliente) {
  const r = await cliente.query(DEVOLUCAO_EM_DUAS_PARTES.noAr);
  if (r.rows[0]?.sim !== true) return false;
  await cliente.query(
    fs.readFileSync(
      path.join(
        __dirname,
        "../../supabase/migrations",
        `rollback-manual-${NOME}`,
      ),
      "utf8",
    ),
  );
  const restaurado = await cliente.query(HASH_CONCLUIR);
  assert.equal(
    restaurado.rows[0]?.hash,
    HASH_DA_270,
    "a 20261689000000 não restaurou concluir_estorno ao corpo da 20261270000000; revise as sucessoras",
  );
  return true;
}

module.exports = {
  DEVOLUCAO_EM_DUAS_PARTES,
  desfazerDevolucaoEmDuasPartesNaTransacao,
};
