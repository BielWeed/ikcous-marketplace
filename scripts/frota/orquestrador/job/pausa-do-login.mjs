/**
 * pausa-do-login.mjs — a pausa depois do canário que o job da frota calcula
 * SOZINHO a partir da versão (01/12/2026, SPEC-T6-FROTA-NO-JOB-01-12,
 * invariante 16, tarefa T6h; achado A7 do plano E2).
 *
 * POR QUE EXISTE: a versão que muda uma function do login (o código por
 * e-mail) tem de parar a frota depois do canário até um humano conferir que
 * o login do canário ainda funciona. No PC, o orquestrar-release.mjs decide
 * isso; no job, a decisão não pode vir de fora (um input que dissesse "não
 * pausa" desligaria a trava). Então o job RECALCULA: as functions que a
 * versão muda (functionsDaRelease, a régua do portão: fecho de importações
 * + verify_jwt do config.toml) ∩ FUNCTIONS_DE_LOGIN. As duas vêm do
 * functions.mjs — importadas, nunca copiadas.
 *
 * SEM INPUT NENHUM: recebe só o que se lê do checkout (sha, shaAnterior,
 * funcoesDoSha, lerArquivoNoSha). Qualquer outra chave (login conferido,
 * depois do canário, uma lista pronta) é erro: quem libera a pausa é o
 * `loginConferido` da frota.mjs, e ele nunca dispensa a prova.
 *
 * FALHA FECHADA: null quer dizer "não pausa o login". Por isso lista que não
 * se lê (funcoesDoSha ausente, que não é lista, VAZIA — o repositório sempre
 * tem functions, lista vazia é leitura que falhou — ou com item que não é
 * nome) e leitor que lança ou devolve outra coisa são ERRO, nunca null.
 *
 * Função pura: nada é escrito; rodar duas vezes dá o mesmo.
 */

import { FUNCTIONS_DE_LOGIN, functionsDaRelease } from "../functions.mjs";

const CHAVES = new Set([
  "sha",
  "shaAnterior",
  "funcoesDoSha",
  "lerArquivoNoSha",
]);

/**
 * As functions do login que a versão `sha` muda em relação a `shaAnterior`,
 * na ordem de `funcoesDoSha` — ou null se não muda nenhuma.
 * @param {{ sha: string, shaAnterior: string, funcoesDoSha: string[],
 *   lerArquivoNoSha: (sha: string, caminho: string) => string|null }} entrada
 * @returns {string[] | null}
 */
export function pausaDoLogin(entrada) {
  if (entrada === null || typeof entrada !== "object")
    throw new Error("pausaDoLogin: entrada ausente");
  const estranhas = Object.keys(entrada).filter((k) => !CHAVES.has(k));
  if (estranhas.length)
    throw new Error(
      `pausaDoLogin: a pausa sai só da versão, nunca de input (chave a mais: ${estranhas.join(", ")})`,
    );
  const { sha, shaAnterior, funcoesDoSha, lerArquivoNoSha } = entrada;
  if (!Array.isArray(funcoesDoSha))
    throw new Error("pausaDoLogin: a lista de functions do SHA não se leu");
  if (funcoesDoSha.length === 0)
    throw new Error(
      'pausaDoLogin: a lista de functions do SHA veio vazia — leitura que falhou, nunca "nada muda"',
    );
  if (!funcoesDoSha.every((n) => typeof n === "string" && n.length > 0))
    throw new Error(
      "pausaDoLogin: a lista de functions do SHA tem item que não é nome",
    );
  const login = functionsDaRelease({
    sha,
    shaAnterior,
    funcoesDoSha,
    lerArquivoNoSha,
  })
    .map((f) => f.nome)
    .filter((n) => FUNCTIONS_DE_LOGIN.includes(n));
  return login.length ? login : null;
}
