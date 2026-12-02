"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261700000000 (o comprovante aguenta o dia forte) sucede, em UMA migration, as duas RPCs de reserva do comprovante da 20261672000000
 * (reivindicar_email_de_confirmacao e reivindicar_comprovante_da_visitante): o mesmo corpo, com o teto da loja vindo de
 * public.teto_diario_do_comprovante_na_loja() em vez de um 40 escrito nas duas.
 *
 * O rollback da 1672 recusa (B1_BASELINE_DIVERGENT) com o corpo novo no ar, e é o comportamento CERTO (nunca restaurar por baixo de uma redefinição
 * posterior). Então toda prova que desfaz a 1672 desfaz ESTA antes, na própria transação/clone: `cota-dos-comprovantes-posterior.cjs` chama este módulo
 * no início de `desfazerCotaDosComprovantesNaTransacao` (que as provas antigas do e-mail da loja já chamam) e a prova viva da 1672 o chama antes do
 * rollback dela. Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL, devolve os dois corpos da 1672 e
 * tira as duas funções novas.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261700000000_o_comprovante_aguenta_o_dia_forte.sql";
const ASSINATURA_CONFIRMACAO = "public.reivindicar_email_de_confirmacao(uuid)";
const ASSINATURA_VISITANTE =
  "public.reivindicar_comprovante_da_visitante(uuid)";
// [corpo vigente (o da 20261672000000), corpo desta migration] (md5 de replace(prosrc, E'\r', ''))
const CORPOS = Object.freeze({
  [ASSINATURA_CONFIRMACAO]: Object.freeze([
    "24763229a7c050b33f8728ab96a56132",
    "12bfa64191112bb162471e4f00a980aa",
  ]),
  [ASSINATURA_VISITANTE]: Object.freeze([
    "4a5dce466475568c912d11a9a1af39a8",
    "beaa9cec97f28ca863f00d6618230755",
  ]),
});
const FUNCOES_NOVAS = Object.freeze({
  "public.teto_diario_do_comprovante_na_loja()":
    "ae0e9cee38127e31dbaf4d166e7a202b",
  "public.o_teto_do_comprovante_da_loja_foi_atingido()":
    "11e463e72b5b2a314a2d301edab7a0ca",
});
const O_COMPROVANTE_AGUENTA_O_DIA_FORTE = Object.freeze({
  nome: NOME,
  corpos: CORPOS,
  funcoesNovas: FUNCOES_NOVAS,
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;
const ler = (arquivo) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", arquivo),
    "utf8",
  );

/** Desfaz a 20261700000000 na transação aberta, se o corpo dela está no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerOComprovanteAguentaODiaForteNaTransacao(c) {
  // eslint-disable-next-line security/detect-object-injection -- a chave e' a constante fechada ASSINATURA_CONFIRMACAO, nunca entrada de fora
  const [, novoConfirmacao] = CORPOS[ASSINATURA_CONFIRMACAO];
  if (
    (await c.query(hashVivo, [ASSINATURA_CONFIRMACAO])).rows[0]?.h !==
    novoConfirmacao
  )
    return false;
  await c.query(ler(`rollback-manual-${NOME}`));
  for (const [assinatura, [vigente]] of Object.entries(CORPOS)) {
    const h = (await c.query(hashVivo, [assinatura])).rows[0]?.h;
    if (h !== vigente)
      throw new Error(
        `a 20261700000000 nao devolveu ${assinatura} ao corpo vigente (${vigente}); vivo ${h}`,
      );
  }
  return true;
}

/** Reaplica a 20261700000000 por cima (o estado da árvore), depois de a 1672 voltar. */
async function reaplicarOComprovanteAguentaODiaForteNaTransacao(c) {
  await c.query(ler(NOME));
  for (const [assinatura, [, novo]] of Object.entries(CORPOS)) {
    const h = (await c.query(hashVivo, [assinatura])).rows[0]?.h;
    if (h !== novo)
      throw new Error(
        `${NOME}: reaplicar nao deixou ${assinatura} no corpo dela (${novo}); vivo ${h}`,
      );
  }
}

module.exports = {
  O_COMPROVANTE_AGUENTA_O_DIA_FORTE,
  desfazerOComprovanteAguentaODiaForteNaTransacao,
  reaplicarOComprovanteAguentaODiaForteNaTransacao,
};
