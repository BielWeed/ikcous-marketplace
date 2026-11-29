"use strict";

// Só no Postgres efêmero: a 20261686000000 redefine registrar_estorno_manual (corpo da 1197) e
// registrar_estorno_manual_apos_espera (corpo da 1241), e os rollbacks da 1197, da 1241 e da 1675
// recusam com esses corpos no ar. Quem desfaz uma delas desfaz esta ANTES (só se no ar).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const AVISO_DA_DEVOLUCAO_POR_FORA = Object.freeze({
  nome: "20261686000000_a_devolucao_por_fora_avisa_a_cliente.sql",
  noAr: `SELECT (to_regprocedure('public.estorno_manual_avisa_cliente()') IS NOT NULL
             OR EXISTS (SELECT 1 FROM pg_proc
                         WHERE oid IN (to_regprocedure('public.registrar_estorno_manual(uuid)'),
                                       to_regprocedure('public.registrar_estorno_manual_apos_espera(uuid,uuid,text)'))
                           AND md5(replace(prosrc, chr(13), '')) IN ('1f31f65a725c789fe55185c8081b6a0b',
                                                                     '39eecea38e84fbc3d75a580bdc5217d0'))) AS sim`,
});

const HASH_VIVO = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;

async function desfazerAvisoDaDevolucaoPorForaNaTransacao(cliente) {
  const r = await cliente.query(AVISO_DA_DEVOLUCAO_POR_FORA.noAr);
  if (r.rows[0]?.sim !== true) return false;
  const caminho = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    `rollback-manual-${AVISO_DA_DEVOLUCAO_POR_FORA.nome}`,
  );
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo do rollback versionado.
  await cliente.query(fs.readFileSync(caminho, "utf8"));
  for (const [assinatura, vigente] of [
    [
      "public.registrar_estorno_manual(uuid)",
      "6901cdc521dfae408836a150a5752ad0",
    ],
    [
      "public.registrar_estorno_manual_apos_espera(uuid,uuid,text)",
      "7b1403e418b2d80d02db287444f8a0ef",
    ],
  ]) {
    assert.equal(
      (await cliente.query(HASH_VIVO, [assinatura])).rows[0]?.h,
      vigente,
      `${assinatura}: o rollback da 1686 não devolveu o corpo vigente`,
    );
  }
  return true;
}

module.exports = {
  AVISO_DA_DEVOLUCAO_POR_FORA,
  desfazerAvisoDaDevolucaoPorForaNaTransacao,
};
