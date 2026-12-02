"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261702000000 (o cupom secreto tem limite de tentativas) sucede, em UMA migration, o corpo de validate_coupon_secure_v2 da 20261405800000
 * (o cupom que não dá desconto não vale): o mesmo corpo, com o teto de tentativas do cupom secreto e a frase única para código inexistente,
 * vencido e esgotado. Ela também cria duas funções (cupom_secreto_reservar_tentativa e cupom_secreto_devolver_tentativa) e a tabela
 * cupom_tentativas_contadores.
 *
 * O rollback da 1405800 (e o pré-voo de qualquer prova que desfaz a conferência do cupom) recusa (B1_BASELINE_DIVERGENT) com o corpo novo no ar, e é o
 * comportamento CERTO (nunca restaurar por baixo de uma redefinição posterior). Então toda prova que desfaz a 1405800 desfaz ESTA antes, na própria
 * transação/clone: `o-desconto-do-cupom-posterior.cjs` chama este módulo no início de `desfazerCupomSemDescontoNaTransacao`. Nunca se afrouxa o
 * pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado de cupom, pedido nem cliente, devolve o corpo da 1405800,
 * tira as duas funções novas e deixa a tabela do contador (inerte), como a migration prevê.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261702000000_o_cupom_secreto_tem_limite_de_tentativas.sql";
const ASSINATURA = "public.validate_coupon_secure_v2(text,numeric)";
// corpo vigente (o da 20261405800000) e o desta migration (md5 de replace(prosrc, E'\r', ''))
const HASH_ANTERIOR = "98ccd81ae2e6440dd0c5378910736d0b";
const HASH_NOVO = "9b04d9adc385f197b58269411a9db345";
const FUNCOES_NOVAS = Object.freeze({
  "public.cupom_secreto_reservar_tentativa(uuid)":
    "d3ef68cce49f31fbc50fa8b31c15e806",
  "public.cupom_secreto_devolver_tentativa(uuid)":
    "bc3dc8ed9eebf0ed903dbacfe2188140",
});
const O_CUPOM_SECRETO = Object.freeze({
  nome: NOME,
  assinatura: ASSINATURA,
  hashAnterior: HASH_ANTERIOR,
  hashNovo: HASH_NOVO,
  funcoesNovas: FUNCOES_NOVAS,
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;
const ler = (arquivo) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", arquivo),
    "utf8",
  );

/** Desfaz a 20261702000000 na transação aberta, se o corpo dela está no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerOCupomSecretoNaTransacao(c) {
  if ((await c.query(hashVivo, [ASSINATURA])).rows[0]?.h !== HASH_NOVO)
    return false;
  await c.query(ler(`rollback-manual-${NOME}`));
  const h = (await c.query(hashVivo, [ASSINATURA])).rows[0]?.h;
  if (h !== HASH_ANTERIOR)
    throw new Error(
      `a 20261702000000 nao devolveu ${ASSINATURA} ao corpo vigente (${HASH_ANTERIOR}); vivo ${h}`,
    );
  return true;
}

/** Reaplica a 20261702000000 por cima (o estado da árvore), depois de a 1405800 voltar. */
async function reaplicarOCupomSecretoNaTransacao(c) {
  await c.query(ler(NOME));
  const h = (await c.query(hashVivo, [ASSINATURA])).rows[0]?.h;
  if (h !== HASH_NOVO)
    throw new Error(
      `${NOME}: reaplicar nao deixou ${ASSINATURA} no corpo dela (${HASH_NOVO}); vivo ${h}`,
    );
}

module.exports = {
  O_CUPOM_SECRETO,
  desfazerOCupomSecretoNaTransacao,
  reaplicarOCupomSecretoNaTransacao,
};
