/**
 * inventario-do-job.mjs — a lista das lojas que o job da frota leva a
 * atualizarFrota (01/12/2026, tarefa T6d da SPEC-T6-FROTA-NO-JOB-01-12, §1.3
 * invariantes 2 e 3, com o B5 do REDESENHO de 02/12).
 *
 * POR QUE EXISTE: o job roda os passos de cada loja com UM token só, o da org
 * central (transporte-local.mjs). O inventário do PC (inventario.mjs) é de
 * quem publica loja a loja com o segredo de cada uma; aqui ele passa por um
 * filtro a mais, e só fica quem o job pode e deve tocar.
 *
 * É um filtro PURO sobre montarInventario (o mesmo cadastro e os mesmos
 * canais) e o org-central já carregado: não lê arquivo, não faz rede, não
 * muda a entrada. Quem lê os arquivos é quem chama (T6v).
 *
 * O QUE DEVOLVE ({ lojas, canario, recusadas, problemas }), o formato do
 * montarInventario:
 *   lojas      as do inventário de base que passaram em TODOS os filtros
 *              abaixo; pode ser vazia — 0 lojas é inventário VÁLIDO;
 *   canario    o ref do canário do inventário de base (ou null). O canário
 *              fica SÓ aqui, para conferir a prova (D4): nunca em `lojas`;
 *   recusadas  as do inventário de base (LOJA_DE_TESTE, SEM_REF, SEM_CANAL,
 *              CANAL_DE_OUTRA_LOJA) e mais, nesta ordem de checagem:
 *              NUNCA_NO_JOB   o ref (ou o das functions) é IKCOUS ou Savy, da
 *                             lista fixa REFS_NUNCA_TOCADAS (T3);
 *              LOJA_DE_TESTE  o ref é de Almeida, Brand Meliz ou Space (a
 *                             decisão é por ref, o nome não conta; o
 *                             inventário de base já a recusa, e aqui ela
 *                             volta pela MESMA lista, B5): vale com nome
 *                             neutro e com o segredo da org;
 *              CANARIO        o canário, quando não está na lista fixa;
 *              FORA_DA_ORG    o segredo da loja não é o da org, a loja não
 *                             tem UMA entrada assinante no cadastro que
 *                             afirme o segredo, ou a org ainda não tem slug;
 *   problemas  os do inventário de base e, se a org não tem slug (null) e
 *              alguma loja assinante do cadastro usa o segredo da org, um
 *              problema escrito: o cadastro diz que a org existe e o
 *              org-central diz que não (INVENTARIO_INVALIDO para a T6v).
 *
 * FALHA FECHADA: o org-central passa de novo por validarOrgCentral e um
 * torto LANÇA (nunca vira "aceita qualquer segredo"); na dúvida a loja é
 * recusada, nunca incluída. A lista fixa é IMPORTADA da T3 (uma fonte só):
 * nenhum ref está escrito aqui.
 *
 * O QUE NÃO É DAQUI: a loja aparecer no `supabase projects list` da org
 * (T6e) e a checagem por filho do transporte (TOKEN_FORA_DA_ORG, T3).
 */

import { createRequire } from "node:module";
import { ehLojaDeTeste } from "../../publicar-release.mjs";
import { montarInventario } from "../inventario.mjs";
import { REFS_NUNCA_TOCADAS } from "../transporte-local.mjs";

const require = createRequire(import.meta.url);
const { validarOrgCentral } = require("../../org-central.cjs");

export const MOTIVOS_DO_JOB = Object.freeze({
  NUNCA_NO_JOB: "NUNCA_NO_JOB",
  LOJA_DE_TESTE: "LOJA_DE_TESTE",
  FORA_DA_ORG: "FORA_DA_ORG",
  CANARIO: "CANARIO",
});

/** O ref está na lista fixa? `Object.hasOwn` recusa `__proto__` e afins. */
const naListaFixa = (ref) =>
  typeof ref === "string" && Object.hasOwn(REFS_NUNCA_TOCADAS, ref);

/**
 * A recusa por ref da lista fixa: as lojas de teste (ehLojaDeTeste, por ref)
 * saem como LOJA_DE_TESTE, IKCOUS e Savy como NUNCA_NO_JOB. As duas recusam;
 * só o rótulo muda.
 */
function recusaPorRef(ref) {
  // eslint-disable-next-line security/detect-object-injection -- `ref` passou por naListaFixa (Object.hasOwn) antes.
  const nome = REFS_NUNCA_TOCADAS[ref];
  return ehLojaDeTeste({ ref })
    ? {
        motivo: MOTIVOS_DO_JOB.LOJA_DE_TESTE,
        detalhe: `o ref ${ref} é de ${nome}, loja de teste na lista fixa: o job da frota nunca a toca, com qualquer nome ou segredo`,
      }
    : {
        motivo: MOTIVOS_DO_JOB.NUNCA_NO_JOB,
        detalhe: `o ref ${ref} é de ${nome}, na lista fixa: o job da frota nunca a toca, mesmo com o segredo da org`,
      };
}

/** As entradas assinantes do cadastro (cru ou validado), sem lançar. */
const assinantesDo = (cadastro) =>
  Object.values(cadastro?.lojas ?? {}).filter(
    (c) => c !== null && typeof c === "object" && c.classe === "assinante",
  );

/**
 * O inventário do job a partir do `cadastro` (carregarLojas), dos `canais`
 * (lerCanais) e do `orgCentral` (carregarOrgCentral). Função pura.
 */
export function montarInventarioDoJob({ cadastro, canais, orgCentral }) {
  const org = validarOrgCentral(orgCentral);
  const base = montarInventario({ cadastro, canais });
  const assinantes = assinantesDo(cadastro);
  const lojas = [];
  const recusadas = [...base.recusadas];
  const problemas = [...base.problemas];
  const recusar = (l, { motivo, detalhe }) =>
    recusadas.push({ projeto: l.projeto, ref: l.ref ?? null, motivo, detalhe });

  const semSlug = org.slug === null;
  if (
    semSlug &&
    assinantes.some((c) => c.segredoDoToken === org.segredoDoGitHub)
  )
    problemas.push(
      `a org ${org.nome} não tem slug (null no org-central.json), mas há loja assinante com o segredo dela (${org.segredoDoGitHub}): o cadastro e o org-central se contradizem, e nenhuma loja entra`,
    );

  for (const l of base.lojas) {
    if (naListaFixa(l.ref)) {
      recusar(l, recusaPorRef(l.ref));
      continue;
    }
    // a entrada do cadastro que afirma o segredo: UMA, assinante, com o mesmo
    // projeto e o mesmo ref; zero ou duas = não se afirma = fora
    const doCadastro = assinantes.filter(
      (c) => c.projeto === l.projeto && c.ref === l.ref,
    );
    const c = doCadastro.length === 1 ? doCadastro[0] : null;
    const refDasFunctions = c?.refDasFunctions ?? l.ref;
    if (naListaFixa(refDasFunctions)) {
      recusar(l, recusaPorRef(refDasFunctions));
      continue;
    }
    if (l.canario || l.ref === base.canario) {
      recusar(l, {
        motivo: MOTIVOS_DO_JOB.CANARIO,
        detalhe: `${l.projeto} é o canário: fica só em .canario, para conferir a prova, e nunca na lista do job`,
      });
      continue;
    }
    if (!c) {
      recusar(l, {
        motivo: MOTIVOS_DO_JOB.FORA_DA_ORG,
        detalhe: `${l.projeto} (${l.ref}) não tem UMA entrada assinante no cadastro com o mesmo projeto e ref (${doCadastro.length}): o segredo dela não se afirma`,
      });
      continue;
    }
    if (c.segredoDoToken !== org.segredoDoGitHub) {
      recusar(l, {
        motivo: MOTIVOS_DO_JOB.FORA_DA_ORG,
        detalhe: `${l.projeto} usa o segredo ${c.segredoDoToken}, não o da org (${org.segredoDoGitHub}): o job só tem o token da org`,
      });
      continue;
    }
    if (semSlug) {
      recusar(l, {
        motivo: MOTIVOS_DO_JOB.FORA_DA_ORG,
        detalhe: `${l.projeto} usa o segredo da org, mas a org ${org.nome} ainda não tem slug (null): não há org para conferir`,
      });
      continue;
    }
    lojas.push(l);
  }

  return { lojas, canario: base.canario, recusadas, problemas };
}
