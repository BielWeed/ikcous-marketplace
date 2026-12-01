"use strict";

// A RPC nova usa is_admin_atual(); seu rollback só retira a própria RPC.
const DEVOLUCAO_COM_ESTADO_VISTO = Object.freeze({
  nome: "20261674000000_a_devolucao_confere_o_que_a_pessoa_viu.sql",
  noAr: "SELECT to_regprocedure('public.solicitar_estorno_com_estado_visto(uuid,numeric,text,uuid,integer)') IS NOT NULL AS sim",
});

module.exports = { DEVOLUCAO_COM_ESTADO_VISTO };
