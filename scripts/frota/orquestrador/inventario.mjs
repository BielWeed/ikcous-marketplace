/* eslint-disable security/detect-object-injection -- as chaves de `canais` são refs lidos do cadastro validado e conferidos com Object.hasOwn antes do uso. */
/**
 * inventario.mjs — a lista das lojas que o orquestrador da frota vai
 * atualizar (29/11/2026, tarefa 12 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * Fonte: scripts/frota/lojas.json (o cadastro) cruzado com
 * scripts/frota/canais-de-backend.json (o portão da release). Entra só loja
 * ASSINANTE (os alvos legados `loja` e `sandbox` são de teste antigo e nunca
 * entram), cada uma com o seu canal.
 *
 * O QUE DEVOLVE ({ lojas, canario, recusadas, problemas }):
 *   lojas      [{ ref, projeto, apelido, titulo (o nome do canal), canario,
 *              canal }], na ordem do lojas.json;
 *   canario    o ref da loja canário (a IKCOUS: a marca é a do canal), ou
 *              null;
 *   recusadas  [{ projeto, ref, motivo, detalhe }] — assinante que NÃO entra:
 *              LOJA_DE_TESTE        Almeida, Brand Meliz ou Space (nunca
 *                                   entram em nada automático desde
 *                                   16/10/2026; a regra de nome do Lote 1,
 *                                   ehLojaDeTeste, sobre o projeto, o apelido
 *                                   e o nome do canal);
 *              SEM_REF              sem ref de 20 letras;
 *              SEM_CANAL            sem entrada em canais-de-backend.json;
 *              CANAL_DE_OUTRA_LOJA  o canal publica em outro alvo;
 *   problemas  o que o conjunto tem de errado (canário fora, nenhum canário,
 *              canal sem loja, nenhuma loja), escrito para o humano. Quem
 *              decide se para é o orquestrador; aqui nada some calado.
 *
 * Só lê os dois JSON do repositório (lerCanais também lê o SQL dos lotes
 * `aplicarSozinho`, para a trava de texto). Nenhuma rede, nenhuma loja real.
 */

import { createRequire } from "node:module";
import { ehLojaDeTeste, lerCanais } from "../publicar-release.mjs";

const require = createRequire(import.meta.url);
const { carregarLojas } = require("../lojas.cjs");

const RE_REF = /^[a-z]{20}$/;

/**
 * O inventário a partir do `cadastro` (carregarLojas) e dos `canais`
 * (lerCanais). Função pura: os testes passam fixtures.
 */
export function montarInventario({ cadastro, canais }) {
  const porRef = canais?.canais ?? {};
  const lojas = [];
  const recusadas = [];
  const problemas = [];
  const refsVistos = new Set();
  const recusar = (l, motivo, detalhe) =>
    recusadas.push({ projeto: l.projeto, ref: l.ref ?? null, motivo, detalhe });

  for (const l of Object.values(cadastro?.lojas ?? {})) {
    if (l?.classe !== "assinante") continue;
    const temRef = typeof l.ref === "string" && RE_REF.test(l.ref);
    const canal = temRef && Object.hasOwn(porRef, l.ref) ? porRef[l.ref] : null;
    if (temRef) refsVistos.add(l.ref);
    // o projeto é slug ("brand-meliz"): hífen, sublinhado e ponto viram
    // espaço antes da regra de nome, que separa palavras por espaço
    const nomes = [l.projeto, l.apelido, canal?.nome].map((n) =>
      String(n ?? "").replace(/[-_.]+/g, " "),
    );
    if (nomes.some((n) => ehLojaDeTeste(n))) {
      recusar(
        l,
        "LOJA_DE_TESTE",
        `${l.projeto} é loja de teste (Almeida, Brand Meliz, Space): saiu do caminho de atualização em 16/10/2026 e não entra em nada automático`,
      );
      continue;
    }
    if (!temRef) {
      recusar(
        l,
        "SEM_REF",
        `${l.projeto} não tem ref de 20 letras no lojas.json: não há banco para atualizar`,
      );
      continue;
    }
    if (!canal) {
      recusar(
        l,
        "SEM_CANAL",
        `${l.projeto} (${l.ref}) não tem entrada em canais-de-backend.json: a release não passa por ela até alguém cadastrar o canal`,
      );
      continue;
    }
    if (canal.migrations !== l.projeto || canal.functions !== l.projeto) {
      recusar(
        l,
        "CANAL_DE_OUTRA_LOJA",
        `o canal de ${l.ref} publica em migrations=${canal.migrations} e functions=${canal.functions}, não em ${l.projeto}`,
      );
      continue;
    }
    lojas.push({
      ref: l.ref,
      projeto: l.projeto,
      apelido: l.apelido,
      titulo: canal.nome,
      canario: canal.canario === true,
      canal,
    });
  }

  for (const [ref, c] of Object.entries(porRef)) {
    if (!refsVistos.has(ref))
      problemas.push(
        `o canal ${ref} (${c?.nome ?? "?"}) não é de nenhuma loja assinante do lojas.json`,
      );
  }
  const declarados = Object.entries(porRef)
    .filter(([, c]) => c?.canario === true)
    .map(([ref]) => ref);
  const canarios = lojas.filter((l) => l.canario).map((l) => l.ref);
  for (const ref of declarados) {
    if (!canarios.includes(ref))
      problemas.push(
        `o canário ${ref} (${porRef[ref]?.nome ?? "?"}) ficou fora do inventário: a release não tem por onde começar`,
      );
  }
  if (declarados.length === 0)
    problemas.push(
      "nenhum canal é canário: a release vai primeiro para uma loja sozinha, e nenhuma está marcada",
    );
  if (canarios.length > 1)
    problemas.push(`mais de um canário: ${canarios.join(", ")}`);
  if (lojas.length === 0)
    problemas.push("nenhuma loja assinante entrou no inventário");

  return {
    lojas,
    canario: canarios.length === 1 ? canarios[0] : null,
    recusadas,
    problemas,
  };
}

/** O inventário dos arquivos do repositório (os caminhos só mudam em teste). */
export function inventarioDaFrota({ caminhoLojas, caminhoCanais } = {}) {
  return montarInventario({
    cadastro: carregarLojas(caminhoLojas),
    canais:
      caminhoCanais === undefined ? lerCanais() : lerCanais(caminhoCanais),
  });
}
