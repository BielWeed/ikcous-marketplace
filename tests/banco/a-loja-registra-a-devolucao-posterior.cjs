"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261716000000 (a loja registra a devolução do pedido pago na mão) sucede a solicitar_devolucao da 20261698000000: o corpo
 * muda para devolucao__abrir e a RPC vira a chamada. O pré-voo/rollback de QUALQUER antecessora recusa (B1_BASELINE_DIVERGENT) com
 * a chamada no ar, e é o comportamento CERTO (nunca restaurar por baixo de uma redefinição posterior). Então toda prova que desfaz a
 * 1698 (ou o que veio antes dela, ou a 20261715000000) desfaz ESTA antes, na própria transação/clone:
 * `a-devolucao-inteira-devolve-o-que-foi-pago-posterior.cjs` chama este módulo no início de `desfazer…NaTransacao` e reaplica depois.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado e devolve o corpo da 20261698000000.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME =
  "20261716000000_a_loja_registra_a_devolucao_do_pedido_pago_na_mao.sql";
const ABRIR =
  "public.devolucao__abrir(text,uuid,jsonb,text,text,text,text,text[])";
const A_LOJA_REGISTRA_A_DEVOLUCAO = Object.freeze({ nome: NOME, abrir: ABRIR });
const ler = (arquivo) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", arquivo),
    "utf8",
  );
const noAr = async (c) =>
  (await c.query("SELECT to_regprocedure($1) IS NOT NULL AS sim", [ABRIR]))
    .rows[0]?.sim === true;

/** Desfaz a 20261716000000 se ela está no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerALojaRegistraADevolucaoNaTransacao(c) {
  if (!(await noAr(c))) return false;
  await c.query(ler(`rollback-manual-${NOME}`));
  if (await noAr(c))
    throw new Error("a 20261716000000 nao saiu: devolucao__abrir segue no ar");
  return true;
}

/** Reaplica a 20261716000000 (o estado da árvore). Exige a 20261715000000 no ar. */
async function reaplicarALojaRegistraADevolucaoNaTransacao(c) {
  await c.query(ler(NOME));
  if (!(await noAr(c)))
    throw new Error(`${NOME}: reaplicar nao criou ${ABRIR}`);
}

module.exports = {
  A_LOJA_REGISTRA_A_DEVOLUCAO,
  desfazerALojaRegistraADevolucaoNaTransacao,
  reaplicarALojaRegistraADevolucaoNaTransacao,
};
