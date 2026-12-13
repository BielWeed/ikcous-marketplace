"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261715000000 (a devolução aguenta não ter dono) sucede os corpos de devolucao_avisa_o_cliente (20261645000000) e de
 * devolucao__avisar_reembolso (20261225000000) e acrescenta devolucoes.origem. O pré-voo de quem veio antes recusa os corpos novos
 * (certo), então as provas que desfazem a 1645/1241/1225 desfazem ESTA antes: `o-aviso-do-vale-troca-posterior.cjs` chama este
 * módulo (que desfaz a 20261716000000 antes, porque o rollback desta a exige fora).
 *
 * A coluna origem fica no rollback (a migration não apaga coluna). Aqui, só no clone efêmero, ela SAI: o pré-voo da 20261404000000
 * recusa coluna que ele não conhece, e as provas antigas reaplicam aquela migration.
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  desfazerALojaRegistraADevolucaoNaTransacao,
  reaplicarALojaRegistraADevolucaoNaTransacao,
} = require("./a-loja-registra-a-devolucao-posterior.cjs");

const NOME = "20261715000000_a_devolucao_aguenta_nao_ter_dono.sql";
const A_DEVOLUCAO_AGUENTA_NAO_TER_DONO = Object.freeze({ nome: NOME });
const ler = (arquivo) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", arquivo),
    "utf8",
  );
const temColuna = async (c) =>
  (
    await c.query(
      "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.devolucoes') AND attname = 'origem' AND NOT attisdropped) AS sim",
    )
  ).rows[0]?.sim === true;

/** Desfaz a 1716 e a 1715 se estão no ar (e tira a coluna, só no efêmero). Devolve o que desfez, para a reaplicação. */
async function desfazerADevolucaoSemDonoNaTransacao(c) {
  const loja = await desfazerALojaRegistraADevolucaoNaTransacao(c);
  const semDono = await temColuna(c);
  if (semDono) {
    await c.query(ler(`rollback-manual-${NOME}`));
    await c.query(
      "ALTER TABLE public.devolucoes DROP CONSTRAINT IF EXISTS devolucoes_sem_dono_so_pela_loja",
    );
    await c.query("ALTER TABLE public.devolucoes DROP COLUMN origem");
  }
  return { semDono, loja };
}

/** Reaplica o que `desfazerADevolucaoSemDonoNaTransacao` desfez. */
async function reaplicarADevolucaoSemDonoNaTransacao(c, desfeito) {
  if (desfeito.semDono) await c.query(ler(NOME));
  if (desfeito.loja) await reaplicarALojaRegistraADevolucaoNaTransacao(c);
}

module.exports = {
  A_DEVOLUCAO_AGUENTA_NAO_TER_DONO,
  desfazerADevolucaoSemDonoNaTransacao,
  reaplicarADevolucaoSemDonoNaTransacao,
};
