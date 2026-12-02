"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261703000000 (a saúde da loja diz há quantos dias o pedido de privacidade espera) sucede UMA função da 20261695000000: public.saude_da_loja(), o
 * mesmo corpo com a chave nova privacidade_dias.
 *
 * O rollback da 20261695000000 e o pré-voo dela (quando uma prova a reaplica) recusam (B1_BASELINE_DIVERGENT) com o corpo novo no ar, e é o
 * comportamento CERTO; e as provas vivas da 20261695000000 e da 20261500000000 medem as 8 e as 7 chaves exatas. Então toda prova que desfaz, reaplica ou
 * mede a 20261695000000 (ou a 20261500000000) isolada, sobre a árvore já migrada, tem de desfazer ESTA primeiro, no próprio clone
 * (a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs e a-loja-registra-a-saude-da-reconciliacao-viva.cjs chamam este módulo). Nunca se
 * afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME =
  "20261703000000_a_saude_da_loja_diz_ha_quantos_dias_o_pedido_de_privacidade_espera.sql";
// md5 de replace(prosrc, E'\r', ''): o corpo vigente (o da 20261695000000) e o desta migration.
const SAUDE_COM_PRIVACIDADE = Object.freeze({
  nome: NOME,
  assinatura: "public.saude_da_loja()",
  hashVigente: "8b09844077bd5ff91a9c822065adf743",
  hashDesta: "f606379a070efd4ec8e242a7490680f5",
});
const hashVivoSql = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;
const lerMigration = (nome) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", nome),
    "utf8",
  );

async function hashVivo(c) {
  return (
    (await c.query(hashVivoSql, [SAUDE_COM_PRIVACIDADE.assinatura])).rows[0]
      ?.h ?? null
  );
}

/** Desfaz a 20261703000000 na transação aberta, se a função está no corpo dela; repetir é no-op. Devolve true se desfez. */
async function desfazerSaudeComPrivacidadeNaTransacao(c) {
  if ((await hashVivo(c)) !== SAUDE_COM_PRIVACIDADE.hashDesta) return false;
  await c.query(lerMigration(`rollback-manual-${NOME}`));
  const depois = await hashVivo(c);
  if (depois !== SAUDE_COM_PRIVACIDADE.hashVigente)
    throw new Error(
      `a 20261703000000 nao devolveu saude_da_loja ao corpo vigente (${SAUDE_COM_PRIVACIDADE.hashVigente}); vivo ${depois}`,
    );
  return true;
}

/** Reaplica a 20261703000000 (o estado da árvore) e confere o corpo dela. */
async function reaplicarSaudeComPrivacidadeNaTransacao(c) {
  await c.query(lerMigration(NOME));
  const depois = await hashVivo(c);
  if (depois !== SAUDE_COM_PRIVACIDADE.hashDesta)
    throw new Error(
      `reaplicar a 20261703000000 nao deixou saude_da_loja no corpo dela (${SAUDE_COM_PRIVACIDADE.hashDesta}); vivo ${depois}`,
    );
}

module.exports = {
  SAUDE_COM_PRIVACIDADE,
  hashVivo,
  desfazerSaudeComPrivacidadeNaTransacao,
  reaplicarSaudeComPrivacidadeNaTransacao,
};
