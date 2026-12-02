"use strict";

// A RPC da vitrine chama is_admin_atual(); a 670 sai antes do rollback da 97.
const A_RESPOSTA_NAO_APAGA_A_MAIS_NOVA = Object.freeze({
  nome: "20261670000000_a_resposta_nao_apaga_a_mais_nova.sql",
  noAr: "SELECT to_regprocedure('public.answer_question_if_current(uuid,text,jsonb)') IS NOT NULL AS sim",
});

module.exports = { A_RESPOSTA_NAO_APAGA_A_MAIS_NOVA };
