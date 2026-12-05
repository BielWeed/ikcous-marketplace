"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261710000000 (Escala 300 Banco Fase 3: hardening e otimizacao das 4 RPCs paginadas e metricas do painel)
 * sucede, em UMA migration:
 *   - get_admin_orders_paged    da 20261410000000 (bfef98c2... -> fd18e1ac...);
 *   - get_admin_questions_paged da 20261381000000 (b81c0e32... -> ff294685...);
 *   - get_admin_reviews_paged   da 20261641000000 (21ba271d... -> 16d2dc9c...);
 *   - get_reviews_metrics       da 20261641000000 (97126899... -> 51d4b6de...).
 *
 * Os rollbacks dessas tres migrations anteriores recusam (B1_BASELINE_DIVERGENT) com o corpo da 1710 no ar,
 * e e' o comportamento CERTO. Toda prova que mede ou desfaz qualquer uma delas isolada sobre a arvore ja
 * migrada tem de desfazer ESTA primeiro, na propria transacao/clone: `rotulo-historico-posterior.cjs`,
 * `uma-avaliacao-por-cliente-posterior.cjs`, `ex-admin-resto-do-painel-posterior.cjs` e
 * `uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-viva.cjs` chamam este modulo antes.
 *
 * So nos clones efemeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback devolve as 4 funcoes de uma vez
 * byte a byte, sem mudar dado, assinatura nem ACL.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261710000000_rpcs_paginadas_painel_escala.sql";
const CORPOS = Object.freeze({
  "public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)":
    ["bfef98c2eeeaf9014d92d3e4cd97764d", "fd18e1ac8141196bebf8caffb2c68a38"],
  "public.get_admin_questions_paged(text,text,integer,integer)": [
    "b81c0e320713adacfb5bf60ff1a8f100",
    "ff294685f31d3cf44f91d44263a5e979",
  ],
  "public.get_admin_reviews_paged(text,text,integer,integer,text)": [
    "21ba271d66edd776cab2443d32800db7",
    "16d2dc9ca78a2cade31931cc1bd383dc",
  ],
  "public.get_reviews_metrics(text,integer)": [
    "971268999fce410628356d65b99fbca5",
    "51d4b6decc4fd3e9d420525c0086a1ee",
  ],
});
const RPCS_PAGINADAS_PAINEL = Object.freeze({ nome: NOME, corpos: CORPOS });
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;

/** Desfaz a 20261710000000 na transacao aberta, se ALGUMA das 4 funcoes esta no corpo dela; repetir e' no-op. */
async function desfazerRpcsPaginadasPainelNaTransacao(c) {
  let noAr = false;
  for (const [assinatura, [, hashDesta]] of Object.entries(CORPOS)) {
    if ((await c.query(hashVivo, [assinatura])).rows[0]?.h === hashDesta)
      noAr = true;
  }
  if (!noAr) return false;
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
  for (const [assinatura, [hashVigente]] of Object.entries(CORPOS)) {
    const h = (await c.query(hashVivo, [assinatura])).rows[0]?.h;
    if (h !== hashVigente)
      throw new Error(
        `a 20261710000000 nao devolveu ${assinatura} ao corpo vigente (${hashVigente}); vivo ${h}`,
      );
  }
  return true;
}

module.exports = {
  RPCS_PAGINADAS_PAINEL,
  desfazerRpcsPaginadasPainelNaTransacao,
};
