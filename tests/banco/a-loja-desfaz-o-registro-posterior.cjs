"use strict";
// Definicao unica da 20261718000000 (a loja desfaz o registro de devolucao) para as provas que desfazem as migrations POSTERIORES
// antes de medir uma anterior: DESFAZER_O_REGISTRO ({ nome, noAr }) e' a entrada no FIM de POSTERIORES_A_97 (admin-atual-viva.cjs e
// pagamentos-rpc-viva.cjs). As duas funcoes novas chamam is_admin_atual(): sem a entrada, o rollback da 97 recusa
// (B1_BASELINE_DIVERGENT). O rollback-manual (comum) dela so tira as duas funcoes (nenhum dado).
const DESFAZER_O_REGISTRO = Object.freeze({
  nome: "20261718000000_a_loja_desfaz_o_registro_de_devolucao.sql",
  noAr: `SELECT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    AND proname IN ('admin_devolucao_desfazer_registro', 'devolucoes_desfeitas_pela_loja')) AS sim`,
});

module.exports = { DESFAZER_O_REGISTRO };
