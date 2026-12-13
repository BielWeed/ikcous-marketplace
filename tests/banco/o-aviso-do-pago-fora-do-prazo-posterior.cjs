"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261717000000 sucede o corpo de notifica_cliente_de_mudanca_de_pagamento (20261692000000). O pré-voo e as fichas
 * de quem veio antes medem o corpo da 1692, então a prova que os mede desfaz ESTA antes, no clone efêmero.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME =
  "20261717000000_o_aviso_do_pago_fora_do_prazo_diz_que_a_loja_devolve.sql";

async function desfazerOAvisoDoPagoForaDoPrazo(c) {
  await c.query(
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
}

module.exports = { desfazerOAvisoDoPagoForaDoPrazo };
