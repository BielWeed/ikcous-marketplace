"use strict";

// As provas da 97 precisam desfazer estas duas portas que a chamam.
const DESISTENCIA_VISIVEL = Object.freeze({
  nome: "20261714000000_a_desistencia_continua_visivel_no_painel.sql",
  noAr: "SELECT to_regprocedure('public.admin_desistencias_conferidas(boolean,integer)') IS NOT NULL OR to_regprocedure('public.admin_desistencias_dos_pedidos(uuid[])') IS NOT NULL AS sim",
});
module.exports = { DESISTENCIA_VISIVEL };
