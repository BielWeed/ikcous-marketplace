"use strict";

// As provas da 97 precisam desfazer estas duas portas que a chamam.
const DESISTENCIA_POR_CONTATO = Object.freeze({
  nome: "20261666000000_a_cliente_sem_conta_pede_desistencia.sql",
  noAr: "SELECT to_regprocedure('public.admin_desistencias_listar(boolean,integer)') IS NOT NULL OR to_regprocedure('public.admin_desistencia_marcar(uuid)') IS NOT NULL AS sim",
});
module.exports = { DESISTENCIA_POR_CONTATO };
