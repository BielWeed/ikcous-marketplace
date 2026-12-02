"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261684000000 (a categoria sem troca vale a da compra) sucede, em UMA migration, a solicitar_devolucao e a
 * renomear_categoria da 20261676000000. O rollback da 1676 recusa (B1_BASELINE_DIVERGENT) com o corpo novo no ar, e é o
 * comportamento CERTO. Então toda prova que desfaz a 1676 desfaz ESTA antes, na própria transação/clone:
 * `o-prazo-de-troca-posterior.cjs` chama este módulo no início, e `sucessoras-da-99.cjs` e
 * `estoque-do-painel-portao-viva.cjs` (que aplicam o rollback da 1676 pela lista) também. Nunca se afrouxa o pré-voo da 1676.
 *
 * Só o rollback COMUM: devolve os dois corpos da 1676 e tira gatilho e funções novas; a tabela do histórico fica selada
 * (ninguém a lê sem a migration). Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql";
// assinatura -> [corpo da 1676, corpo desta] (md5 de replace(prosrc, E'\r', ''))
const CORPOS = Object.freeze({
  "public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])": [
    "9a86881fe8aebc93e6373e278f2b528b",
    "c7909c6b766ba20c6ed681d46072e8c8",
  ],
  "public.renomear_categoria(uuid,text)": [
    "e2cc9517f780b372243ccefe4474ed79",
    "cf1279acf3354bfa8019d1bfbbc3547c",
  ],
});
const A_CATEGORIA_DA_COMPRA = Object.freeze({
  nome: NOME,
  corpos: CORPOS,
  // "No ar" = a função do gatilho, que só esta migration cria, existe.
  noAr: "SELECT to_regprocedure('public.registrar_historico_de_categoria()') IS NOT NULL AS sim",
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;
const ler = (arquivo) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", arquivo),
    "utf8",
  );

/** Desfaz a 20261684000000 na transação aberta, se ela está no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerCategoriaDaCompraNaTransacao(c) {
  // A 20261698000000 (a devolucao inteira devolve o que foi pago) sucede o corpo de solicitar_devolucao desta migration: sai ANTES, senao o
  // rollback desta recusa (B1_BASELINE_DIVERGENT, o corpo vivo nao e o da 1684). So se no ar; repetir e' no-op.
  await require("./a-devolucao-inteira-devolve-o-que-foi-pago-posterior.cjs").desfazerADevolucaoInteiraDevolveOPagoNaTransacao(
    c,
  );
  if (!(await c.query(A_CATEGORIA_DA_COMPRA.noAr)).rows[0]?.sim) return false;
  await c.query(ler(`rollback-manual-${NOME}`));
  for (const [assinatura, [hashDaAnterior]] of Object.entries(CORPOS)) {
    const h = (await c.query(hashVivo, [assinatura])).rows[0]?.h;
    if (h !== hashDaAnterior)
      throw new Error(
        `a 20261684000000 nao devolveu ${assinatura} ao corpo da 1676 (${hashDaAnterior}); vivo ${h}`,
      );
  }
  return true;
}

/** Reaplica a 20261684000000 por cima (o estado da árvore), depois de a 1676 voltar. */
async function reaplicarCategoriaDaCompraNaTransacao(c) {
  await c.query(ler(NOME));
  for (const [assinatura, [, hashDesta]] of Object.entries(CORPOS)) {
    const h = (await c.query(hashVivo, [assinatura])).rows[0]?.h;
    if (h !== hashDesta)
      throw new Error(
        `${NOME}: reaplicar nao deixou ${assinatura} no corpo dela (${hashDesta}); vivo ${h}`,
      );
  }
  // A sucessora (20261698000000) que desfazerCategoriaDaCompraNaTransacao tirou antes volta depois desta (estado da arvore).
  await require("./a-devolucao-inteira-devolve-o-que-foi-pago-posterior.cjs").reaplicarADevolucaoInteiraDevolveOPagoNaTransacao(
    c,
  );
}

module.exports = {
  A_CATEGORIA_DA_COMPRA,
  desfazerCategoriaDaCompraNaTransacao,
  reaplicarCategoriaDaCompraNaTransacao,
};
