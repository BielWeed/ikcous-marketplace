"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261712000000 (os números do CRM e do painel fecham com a lista) sucede QUATRO funções de leitura: crm__pedidos_nao_pagos (corpo da
 * 20261183000000), get_admin_analytics_v2 (corpo da 20261683000000), get_category_analytics (corpo da 20261706000000) e crm_visao (corpo da
 * 20261691000000). Cada uma é o corpo anterior com a troca declarada no cabeçalho dela e mais nada.
 *
 * Os rollbacks da 1683, da 1706 e da 1691 (e, por baixo deles, os das anteriores) recusam (B1_BASELINE_DIVERGENT) com o corpo novo no
 * ar, e é o comportamento CERTO. Então toda prova que desfaz ou mede uma delas isolada, sobre a árvore já migrada, tem de desfazer ESTA
 * primeiro, na própria transação/clone: os módulos `a-troca-baixa-a-peca-entregue-posterior.cjs` (cadeia do analytics),
 * `a-taxa-de-devolucao-nao-conta-o-cancelado-posterior.cjs` (cadeia do crm_visao) e `relatorio-de-categorias-posterior.cjs` (cadeia da
 * análise por categoria) chamam este antes de desfazer a deles. Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback só recria corpos (nenhuma linha, assinatura nem ACL muda) e
 * o pré-voo dele aceita os dois corpos de cada função, então repetir é no-op.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME =
  "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql";
// md5 de replace(prosrc, E'\r', ''): o corpo vigente (o da migration anterior de cada função) e o desta migration.
const NUMEROS_DO_CRM = Object.freeze({
  nome: NOME,
  funcoes: Object.freeze([
    {
      assinatura: "public.crm__pedidos_nao_pagos(timestamp with time zone)",
      hashVigente: "cb48ff1b4cae231cf79a965f06578f82",
      hashDesta: "858e73fe39aaf382c13b0816641c40ed",
    },
    {
      assinatura: "public.get_admin_analytics_v2(integer)",
      hashVigente: "9627425f2817d46914f5e74d1fdb0a4f",
      hashDesta: "81e6e0845cef1b706a005a2296babc25",
    },
    {
      assinatura:
        "public.get_category_analytics(timestamp with time zone,timestamp with time zone)",
      hashVigente: "5dc6dc21398fa35958d1e663e7acbcf7",
      hashDesta: "4c0e86661d91df7a36d1c91c58eb96bd",
    },
    {
      assinatura: "public.crm_visao(date,date)",
      hashVigente: "03f22ccab2125d9618948f3a7b0dff51",
      hashDesta: "7aaafe7aa1ebbba4ae80e7af2c0cfb76",
    },
  ]),
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;

/** Desfaz a 20261712000000 na transação aberta, se algum corpo dela estiver no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerNumerosDoCrmNaTransacao(c) {
  let noAr = false;
  for (const f of NUMEROS_DO_CRM.funcoes)
    if ((await c.query(hashVivo, [f.assinatura])).rows[0]?.h === f.hashDesta)
      noAr = true;
  if (!noAr) return false;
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
  for (const f of NUMEROS_DO_CRM.funcoes) {
    const h = (await c.query(hashVivo, [f.assinatura])).rows[0]?.h;
    if (h !== f.hashVigente)
      throw new Error(
        `a 20261712000000 nao devolveu ${f.assinatura} ao corpo vigente (${f.hashVigente}); vivo ${h}`,
      );
  }
  return true;
}

module.exports = {
  NUMEROS_DO_CRM,
  desfazerNumerosDoCrmNaTransacao,
};
