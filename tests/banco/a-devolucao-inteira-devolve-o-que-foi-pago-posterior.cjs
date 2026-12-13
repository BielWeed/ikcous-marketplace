"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261698000000 (a devolução inteira devolve o que foi pago) sucede, em UMA migration, a solicitar_devolucao da 20261684000000: o mesmo corpo mais o
 * ajuste que fecha o centavo quando a devolução leva todas as unidades que restam do pedido.
 *
 * O rollback da 1684 recusa (B1_BASELINE_DIVERGENT) com o corpo novo de solicitar_devolucao no ar, e é o comportamento CERTO (nunca restaurar por baixo de
 * uma redefinição posterior). Então toda prova que desfaz a 1684 (ou qualquer antecessora de solicitar_devolucao) desfaz ESTA antes, na própria
 * transação/clone: `a-categoria-sem-troca-vale-a-da-compra-posterior.cjs` chama este módulo no início de `desfazerCategoriaDaCompraNaTransacao` (que as
 * provas antigas já chamam primeiro: `o-prazo-de-troca-posterior.cjs`, `sucessoras-da-99.cjs`, `estoque-do-painel-portao-viva.cjs`) e a reaplica depois de
 * `reaplicarCategoriaDaCompraNaTransacao`. Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL e devolve o corpo da 20261684000000.
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  desfazerALojaRegistraADevolucaoNaTransacao,
  reaplicarALojaRegistraADevolucaoNaTransacao,
} = require("./a-loja-registra-a-devolucao-posterior.cjs");

// A 20261716000000 sucede esta (moveu o corpo): quem a desfez aqui é reaplicado por `reaplicar…` no mesmo cliente.
const DESFEZ_A_LOJA = new WeakSet();
const NOME = "20261698000000_a_devolucao_inteira_devolve_o_que_foi_pago.sql";
const ASSINATURA =
  "public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])";
// [corpo vigente (o da 20261684000000), corpo desta migration] (md5 de replace(prosrc, E'\r', ''))
const CORPOS = Object.freeze([
  "c7909c6b766ba20c6ed681d46072e8c8",
  "2419b89c75e56b081d99c5ed943a8aef",
]);
const A_DEVOLUCAO_INTEIRA_DEVOLVE_O_PAGO = Object.freeze({
  nome: NOME,
  assinatura: ASSINATURA,
  corpos: CORPOS,
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;
const ler = (arquivo) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", arquivo),
    "utf8",
  );

/** Desfaz a 20261698000000 na transação aberta, se o corpo dela está no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerADevolucaoInteiraDevolveOPagoNaTransacao(c) {
  const [hashVigente, hashDesta] = CORPOS;
  if (await desfazerALojaRegistraADevolucaoNaTransacao(c)) DESFEZ_A_LOJA.add(c);
  if ((await c.query(hashVivo, [ASSINATURA])).rows[0]?.h !== hashDesta)
    return false;
  await c.query(ler(`rollback-manual-${NOME}`));
  const h = (await c.query(hashVivo, [ASSINATURA])).rows[0]?.h;
  if (h !== hashVigente)
    throw new Error(
      `a 20261698000000 nao devolveu ${ASSINATURA} ao corpo vigente (${hashVigente}); vivo ${h}`,
    );
  return true;
}

/** Reaplica a 20261698000000 por cima (o estado da árvore), depois de a 1684 voltar. */
async function reaplicarADevolucaoInteiraDevolveOPagoNaTransacao(c) {
  await c.query(ler(NOME));
  const h = (await c.query(hashVivo, [ASSINATURA])).rows[0]?.h;
  if (h !== CORPOS[1])
    throw new Error(
      `${NOME}: reaplicar nao deixou ${ASSINATURA} no corpo dela (${CORPOS[1]}); vivo ${h}`,
    );
  if (DESFEZ_A_LOJA.delete(c))
    await reaplicarALojaRegistraADevolucaoNaTransacao(c);
}

module.exports = {
  A_DEVOLUCAO_INTEIRA_DEVOLVE_O_PAGO,
  desfazerADevolucaoInteiraDevolveOPagoNaTransacao,
  reaplicarADevolucaoInteiraDevolveOPagoNaTransacao,
};
