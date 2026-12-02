"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/* eslint-disable security/detect-object-injection -- os índices vêm de forEach/map sobre a lista congelada deste módulo, nunca de entrada externa. */
/**
 * A 20261693000000 (o aparelho da lojista não conta como cliente no "Avisar clientes") sucede DUAS funções da 20261199000000:
 * get_segmented_push_targets e get_segmented_push_count, os mesmos corpos com o aparelho da equipe da loja fora dos públicos de campanha.
 *
 * O rollback da 20261199000000 e o da 20261218000000 (e o pré-voo da 20261218000000, quando uma prova a reaplica) recusam
 * (B1_BASELINE_DIVERGENT) com o corpo novo da contagem no ar, e é o comportamento CERTO. Então toda prova que desfaz, reaplica ou mede
 * uma delas isolada, sobre a árvore já migrada, tem de desfazer ESTA primeiro, na própria transação/clone (portas-do-banco-viva.cjs,
 * portas-do-banco-portao-viva.cjs e portao-8e-aceita-sucessoras-viva.cjs chamam este módulo; sucessoras-da-99.cjs a traz na lista).
 * Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql";
// md5 de replace(prosrc, E'\r', ''): o corpo vigente (o da 20261199000000) e o desta migration, função por função.
const AVISO_SEM_A_EQUIPE = Object.freeze({
  nome: NOME,
  funcoes: Object.freeze([
    Object.freeze({
      assinatura: "public.get_segmented_push_targets(text,numeric,integer)",
      hashVigente: "404f93b98fdc97b3dde45ac30fa799eb",
      hashDesta: "fe7d2420b79c03c2ee67bcd80cb6bd09",
    }),
    Object.freeze({
      assinatura: "public.get_segmented_push_count(text,numeric,integer)",
      hashVigente: "e5f6b76afd6ec75df32f168d9942e209",
      hashDesta: "d2c2b6da8d3e760119ee59fc3b4a2b0b",
    }),
  ]),
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;
const lerMigration = (nome) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", nome),
    "utf8",
  );

/** Os md5 vivos das duas funções, na ordem de AVISO_SEM_A_EQUIPE.funcoes. */
async function hashesVivos(c) {
  const hs = [];
  for (const f of AVISO_SEM_A_EQUIPE.funcoes)
    hs.push((await c.query(hashVivo, [f.assinatura])).rows[0]?.h ?? null);
  return hs;
}

/**
 * Desfaz a 20261693000000 na transação aberta, se as duas funções estão no corpo dela; repetir é no-op. Devolve true se desfez.
 * Estado misto (só uma das duas no corpo desta) não é estado que a migration deixa: o rollback recusa, e o erro sobe.
 */
async function desfazerAvisoSemAEquipeNaTransacao(c) {
  const vivos = await hashesVivos(c);
  const noAr = AVISO_SEM_A_EQUIPE.funcoes.map(
    (f, i) => vivos[i] === f.hashDesta,
  );
  if (!noAr.some(Boolean)) return false;
  await c.query(lerMigration(`rollback-manual-${NOME}`));
  const depois = await hashesVivos(c);
  AVISO_SEM_A_EQUIPE.funcoes.forEach((f, i) => {
    if (depois[i] !== f.hashVigente)
      throw new Error(
        `a 20261693000000 nao devolveu ${f.assinatura} ao corpo vigente (${f.hashVigente}); vivo ${depois[i]}`,
      );
  });
  return true;
}

/** Reaplica a 20261693000000 (o estado da árvore) e confere os dois corpos dela. */
async function reaplicarAvisoSemAEquipeNaTransacao(c) {
  await c.query(lerMigration(NOME));
  const depois = await hashesVivos(c);
  AVISO_SEM_A_EQUIPE.funcoes.forEach((f, i) => {
    if (depois[i] !== f.hashDesta)
      throw new Error(
        `reaplicar a 20261693000000 nao deixou ${f.assinatura} no corpo dela (${f.hashDesta}); vivo ${depois[i]}`,
      );
  });
}

module.exports = {
  AVISO_SEM_A_EQUIPE,
  hashesVivos,
  desfazerAvisoSemAEquipeNaTransacao,
  reaplicarAvisoSemAEquipeNaTransacao,
};
