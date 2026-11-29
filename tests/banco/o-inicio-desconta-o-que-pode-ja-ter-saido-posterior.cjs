"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261688000000 (o Início desconta o que pode já ter saído do "Dinheiro a devolver") sucede UMA função: o painel_inicio da
 * 20261402000000, o mesmo corpo com o resto de cada pedido limitado ao saldo da ficha e o campo `pedidos_em_duvida`.
 *
 * O rollback da 20261402000000 (e, por baixo dele, os das anteriores de painel_inicio) recusa (B1_BASELINE_DIVERGENT) com o corpo novo
 * no ar, e é o comportamento CERTO. Então toda prova que desfaz ou mede uma delas isolada, sobre a árvore já migrada, tem de desfazer
 * ESTA primeiro, na própria transação/clone: `o-inicio-dinheiro-a-devolver-posterior.cjs` (que todo consumidor da 1402 já chama) chama
 * este módulo antes de desfazer a 1402. Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL.
 */
const fs = require("node:fs");
const path = require("node:path");
const NOME = "20261688000000_o_inicio_desconta_o_que_pode_ja_ter_saido.sql";
// md5 de replace(prosrc, E'\r', ''): o corpo vigente (o da 20261402000000) e o desta migration.
const INICIO_DESCONTA_A_DUVIDA = Object.freeze({
  nome: NOME,
  assinatura: "public.painel_inicio()",
  hashVigente: "b4c3665bd806ae8fe8960e5f6d9dde29",
  hashDesta: "e48683f152d1e166a0bc34e258131e04",
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;

/** Desfaz a 20261688000000 na transação aberta, se o painel_inicio está no corpo dela; repetir é no-op. Devolve true se desfez. */
async function desfazerInicioDescontaADuvidaNaTransacao(c) {
  const { assinatura, hashDesta, hashVigente } = INICIO_DESCONTA_A_DUVIDA;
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
      `a 20261688000000 nao devolveu ${assinatura} ao corpo vigente (${hashVigente}); vivo ${h}`,
    );
  return true;
}

module.exports = {
  INICIO_DESCONTA_A_DUVIDA,
  desfazerInicioDescontaADuvidaNaTransacao,
};
