"use strict";

/**
 * A 20261683000000 (a troca baixa do estoque a peca entregue) TROCA a assinatura de admin_devolucao_concluir (da 20261659000000, + p_entregues)
 * e de admin_devolucao_concluir_com_origem (da 20261675000000, + p_entregues), troca o corpo de fin_dre (da 20261675000000) e de
 * get_admin_analytics_v2 (da 20261678000000), e cria a tabela devolucao_itens_entregues (politica com rls_admin_atual).
 *
 * Toda prova viva que mede a 20261678000000, a 20261675000000 ou a 20261659000000 (ou as antecessoras delas) ISOLADA tem de desfazer ANTES
 * esta: os pre-voos dos rollbacks delas recusam o corpo desta, e a assinatura de 5 parametros que elas reinstalam conviveria com a de 6
 * ("function is not unique"). Quem chama este modulo primeiro: o-lucro-desconta-as-saidas-distintas-posterior.cjs (a 1678, no comeco da
 * cadeia do lucro e da origem: 1662 -> 1678 e 1675 -> 1678) e as provas que reinstalam o corpo de 5 parametros da conclusao sem passar por
 * essa cadeia. NAO entra em POSTERIORES_A_97, de proposito: a cadeia da origem (1675 -> 1678) ja desfaz a 1683 antes.
 *
 * So nos clones efemeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback devolve os quatro corpos byte a byte e so apaga a tabela vazia
 * (com peca entregue gravada ele recusa, e a prova tem de desfazer as proprias trocas antes).
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * O caminho e' montado de literais deste arquivo (o rollback do repositorio). */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql";
const CONCLUIR_DESTA =
  "public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)";
const CONCLUIR_ANTES =
  "public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)";
const HASH_CONCLUIR_DESTA = "e375104ef378c7271050b3626086215f";
const HASH_ORIGEM_DESTA = "c8be66ff367668773cfcf776bfb4593e";
const HASH_DRE_DESTA = "d450c4da8b767f39d5204f6dfe9e8345";
const HASH_ANALYTICS_DESTA = "9627425f2817d46914f5e74d1fdb0a4f";
const HASH_CONCLUIR_1659 = "9ec7a021b965b7abdc77bc4b2b900c35";
const HASH_ORIGEM_1675 = "477abc9a5051c592e8ca5121881730ef";
const HASH_DRE_1675 = "a104bfab477480c3d2fd5bf94e70d550";
const HASH_ANALYTICS_1678 = "f15c05d4a4009eb7115e66880bfb97aa";

// Formato { nome, noAr } das listas POSTERIORES_A_97: "no ar" = a assinatura nova da conclusao existe.
const TROCA_BAIXA_A_PECA_ENTREGUE = Object.freeze({
  nome: NOME,
  noAr: `SELECT to_regprocedure('${CONCLUIR_DESTA}') IS NOT NULL AS sim`,
});

const hashVivo = (assinatura) =>
  `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure('${assinatura}')`;

/** Desfaz a 20261683000000 na conexao aberta, se no ar; repetir e' no-op. Devolve true se desfez. */
async function desfazerTrocaBaixaNaTransacao(cliente) {
  // A 20261712000000 (os numeros do CRM e do painel fecham com a lista) sucede o analytics desta (get_admin_analytics_v2, corpo da 1683): sai ANTES (so se no ar).
  await require("./os-numeros-do-crm-e-do-painel-fecham-com-a-lista-posterior.cjs").desfazerNumerosDoCrmNaTransacao(
    cliente,
  );
  // A 20261690000000 (o lucro tira o dinheiro do pedido cancelado) sucede o fin_dre desta migration: sai ANTES dela (so se no ar).
  await require("./o-lucro-tira-o-dinheiro-do-pedido-cancelado-posterior.cjs").desfazerLucroTiraOCanceladoNaTransacao(
    cliente,
  );
  const r = await cliente.query(TROCA_BAIXA_A_PECA_ENTREGUE.noAr);
  if (r.rows[0]?.sim !== true) return false;
  await cliente.query(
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
  for (const [assinatura, hash, de] of [
    [CONCLUIR_ANTES, HASH_CONCLUIR_1659, "20261659000000"],
    [
      "public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)",
      HASH_ORIGEM_1675,
      "20261675000000",
    ],
    ["public.fin_dre(date,date)", HASH_DRE_1675, "20261675000000"],
    [
      "public.get_admin_analytics_v2(integer)",
      HASH_ANALYTICS_1678,
      "20261678000000",
    ],
  ])
    assert.equal(
      (await cliente.query(hashVivo(assinatura))).rows[0]?.h,
      hash,
      `a 20261683000000 nao restaurou ${assinatura} ao corpo da ${de}`,
    );
  return true;
}

module.exports = {
  TROCA_BAIXA_A_PECA_ENTREGUE,
  CONCLUIR_DESTA,
  CONCLUIR_ANTES,
  HASH_CONCLUIR_DESTA,
  HASH_ORIGEM_DESTA,
  HASH_DRE_DESTA,
  HASH_ANALYTICS_DESTA,
  HASH_CONCLUIR_1659,
  HASH_ORIGEM_1675,
  HASH_DRE_1675,
  HASH_ANALYTICS_1678,
  desfazerTrocaBaixaNaTransacao,
};
