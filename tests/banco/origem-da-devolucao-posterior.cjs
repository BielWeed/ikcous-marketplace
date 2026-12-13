"use strict";

// Só no Postgres efêmero: desfaz a 1675 antes de testar seus antecessores.
const fs = require("node:fs");
const path = require("node:path");

const ORIGEM_DA_DEVOLUCAO = Object.freeze({
  nome: "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql",
  noAr: "SELECT to_regprocedure('public.registrar_estorno_manual_com_origem(uuid,text)') IS NOT NULL AS sim",
});

async function desfazerOrigemDaDevolucaoNaTransacao(cliente) {
  // A 20261715/1716 acrescentam devolucoes.origem (e o pré-voo da 1404, reaplicada por quem chama, recusa coluna que não conhece)
  // e sucedem os avisos e a solicitar_devolucao: saem antes, pelo rollback-manual de cada uma.
  await require("./a-devolucao-aguenta-nao-ter-dono-posterior.cjs").desfazerADevolucaoSemDonoNaTransacao(
    cliente,
  );
  // A 1686 sucede registrar_estorno_manual, que o rollback da 1675 confere: sai antes.
  await require("./a-devolucao-por-fora-avisa-a-cliente-posterior.cjs").desfazerAvisoDaDevolucaoPorForaNaTransacao(
    cliente,
  );
  await require("./o-estorno-vinculado-fica-no-mes-da-saida-posterior.cjs").desfazerMesDoEstornoNaTransacao(
    cliente,
  );
  await require("./o-lucro-desconta-as-saidas-distintas-posterior.cjs").desfazerLucroPorOrigemNaTransacao(
    cliente,
  );
  const r = await cliente.query(ORIGEM_DA_DEVOLUCAO.noAr);
  if (r.rows[0]?.sim !== true) return false;
  const caminho = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    `rollback-manual-${ORIGEM_DA_DEVOLUCAO.nome}`,
  );
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo do rollback versionado.
  await cliente.query(fs.readFileSync(caminho, "utf8"));
  return true;
}

module.exports = { ORIGEM_DA_DEVOLUCAO, desfazerOrigemDaDevolucaoNaTransacao };
