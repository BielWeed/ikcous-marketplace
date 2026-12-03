"use strict";
/* eslint-disable security/detect-non-literal-fs-filename -- Caminho literal de migration do repositório. */
/**
 * A 20261703000000 (o pedido de conta sem aceite vence em 7 dias) sucede, em UMA migration, os dois corpos que a 20261681000000 (o visitante sem
 * confirmação vence) deixou: `expirar_pedidos_vencidos` e `pedido__mudar_status_com_etapa`. O mesmo corpo, com o prazo e a data de início da conta.
 *
 * O rollback da 1681 recusa (B1_BASELINE_DIVERGENT) com o corpo novo no ar, e é o comportamento CERTO (nunca restaurar por baixo de uma redefinição
 * posterior). Então toda prova que desfaz a 1681 desfaz ESTA antes, na própria transação/clone: `visitante-sem-confirmacao-posterior.cjs` chama este
 * módulo no início de `desfazerVencimentoDaVisitanteNaTransacao` (que as provas históricas já chamam). Nunca se afrouxa o pré-voo da migration anterior.
 *
 * Só nos clones efêmeros: o chamador decide BEGIN/COMMIT/ROLLBACK; o rollback não muda dado, assinatura nem ACL.
 */
const fs = require("node:fs");
const path = require("node:path");

const NOME = "20261703000000_o_pedido_de_conta_sem_aceite_vence_em_7_dias.sql";
const EXPIRAR = "public.expirar_pedidos_vencidos()";
const MUDAR =
  "public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)";
// [corpo vigente (o da 20261681000000), corpo desta migration] (md5 de replace(prosrc, E'\r', ''))
const CORPOS = Object.freeze({
  [EXPIRAR]: Object.freeze([
    "c7d572c30eff71ac9c17725a4f48275a",
    "6673e97b1a8d9ac0face0c0c92fbb037",
  ]),
  [MUDAR]: Object.freeze([
    "85c89bcdaa332d00ddcb26bceb93f6ca",
    "89d849b2ad61bc0faaa21402931bdb4e",
  ]),
});
const O_PEDIDO_DE_CONTA_SEM_ACEITE_VENCE = Object.freeze({
  nome: NOME,
  corpos: CORPOS,
});
const hashVivo = `SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`;
const ler = (arquivo) =>
  fs.readFileSync(
    path.join(__dirname, "..", "..", "supabase", "migrations", arquivo),
    "utf8",
  );

/** Desfaz a 20261703000000 na transação aberta, se o corpo dela está no ar; repetir é no-op. Devolve true se desfez. */
async function desfazerOPedidoDeContaSemAceiteVenceNaTransacao(c) {
  const vivos = await Promise.all(
    Object.keys(CORPOS).map(
      async (assinatura) => (await c.query(hashVivo, [assinatura])).rows[0]?.h,
    ),
  );
  const noAr = Object.values(CORPOS).some(([, novo]) => vivos.includes(novo));
  if (!noAr) return false;
  await c.query(ler(`rollback-manual-${NOME}`));
  for (const [assinatura, [vigente]] of Object.entries(CORPOS)) {
    const h = (await c.query(hashVivo, [assinatura])).rows[0]?.h;
    if (h !== vigente)
      throw new Error(
        `a 20261703000000 nao devolveu ${assinatura} ao corpo vigente (${vigente}); vivo ${h}`,
      );
  }
  return true;
}

/** Reaplica a 20261703000000 por cima (o estado da árvore), depois de a 1681 voltar. */
async function reaplicarOPedidoDeContaSemAceiteVenceNaTransacao(c) {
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
  O_PEDIDO_DE_CONTA_SEM_ACEITE_VENCE,
  desfazerOPedidoDeContaSemAceiteVenceNaTransacao,
  reaplicarOPedidoDeContaSemAceiteVenceNaTransacao,
};
