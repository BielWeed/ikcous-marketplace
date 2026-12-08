/**
 * deps-do-job.mjs — o conjunto de dependências que o programa do job
 * (frota-no-job, T6v) injeta no `atualizarFrota` e na evidência (01/12/2026,
 * T6r da SPEC-T6-FROTA-NO-JOB-01-12, com o REDESENHO B4).
 *
 * `dependenciasDoJob(opcoes)` monta em cima do `dependenciasReais` do portão
 * (publicar-release.mjs, importado, nunca copiado) e muda SÓ o que o job não
 * pode ter do jeito de sempre:
 *
 * 1. SEM VERCEL, SEM PROMOTE (invariante 14). `promover`, `inventariar`,
 *    `conferirFrota` e `vercelApi` LANÇAM `NAO_NO_JOB` na hora; nada de gh,
 *    CLI ou rede é tocado antes. O `dependenciasReais` original monta o
 *    executor da Vercel na montagem (`criarExecutorVercel`), e no Windows isso
 *    LANÇA sem o CLI da Vercel no PATH — no runner Linux nunca lança, no PC e
 *    nos testes sim. A nota do planejador (01/12: "montar as dependências do
 *    job sem a Vercel não lança") pede a fábrica preguiçosa SEM mexer no
 *    publicar-release.mjs: aqui, só no Windows e só se o CLI faltar, a montagem
 *    roda numa janela SÍNCRONA com um par de arquivos vazios (vercel.cmd +
 *    vc.js) numa pasta temporária no começo do PATH — o mesmo truque que os
 *    testes do portão já usam — e o PATH volta como estava antes do retorno.
 *    O executor que nasce assim é inalcançável: as quatro funções acima são
 *    trocadas, e ele só existe dentro delas.
 *
 * 2. AMBIENTE DE CHAVES EXATAS (invariante 15) E LEDGER VIA API READ-ONLY
 *    (T54-02). `listarFuncoes`, `baixarFuncao` e `listarSegredos` rodam o CLI
 *    do Supabase por UM só executor, que SEMPRE troca o `env` da chamada por
 *    {HOME, PATH, SUPABASE_ACCESS_TOKEN}: nem o `env` que o chamador pede (o
 *    `token` do baixarFuncao monta `{...process.env, …}`) vale. Para o ledger
 *    (`migrationList`), em produção (sem `rodarSupabase`) ou quando `fetchImpl`
 *    é fornecido, o job consulta diretamente o endpoint read-only da Management
 *    API (`POST /v1/projects/{ref}/database/query/read-only`) com timeout de
 *    30 s, teto estrito de 2 MiB em streaming, `redirect: "error"`, retry 1x
 *    apenas em falha transitória e redação total do token/URL/corpo; quando um
 *    teste legado injeta `rodarSupabase` sem `fetchImpl`, preserva o caminho do
 *    CLI. O token passa pela régua da T3 (`/^[\x21-\x7e]{8,}$/`) ANTES de
 *    qualquer chamada, e o valor nunca aparece em mensagem (nem em erros).
 *
 * 3. EVIDÊNCIA COMBINADA (T4). `listarRuns` e `logDoRun` são os de
 *    `criarEvidenciaCombinada` (livro + lista real do GitHub), com o
 *    `runsDoLivro` calculado AQUI a partir da PROVENIÊNCIA do artefato
 *    restaurado (`restauracao`) e do run atual — nunca de input digitado,
 *    variável de ambiente ou opção: `runsDoLivro`/`entradas` como opção
 *    recusam. A fonte é criada na montagem (ANTES do primeiro `registrar`, que
 *    é do transporte): o que já estava no livro quando ela nasceu é
 *    "restaurado" (INCERTO se em andamento), o que o job registra depois não é.
 *    Quem chama monta as dependências ANTES de abrir o transporte.
 *
 * 4. ORÇAMENTO DA API (B4) — O QUE FOI EMBRULHADO E POR QUÊ. O orçamento
 *    (ritmo-e-orcamento.mjs) só vê chamada que passa por ele, e o `apiPeloGh`
 *    do disparar.mjs e o `lerRunPeloGh` da esperar.mjs fazem `spawn`/`execFile`
 *    do `gh` por dentro, sem gancho de contagem. Em vez de mexer neles, o job
 *    tem DOIS caminhos de gh, os dois embrulhados, e entrega os dois prontos:
 *      - `deps.rodarGh` = `orcamento.envolverGh(rodarGh)`: o gh SEM cabeçalho
 *        (`gh run list`, `run view --log`, `gh api …/git/ref`, `run download`).
 *        É o que o `dependenciasReais` e a evidência combinada usam aqui
 *        dentro, e o que o restante do job (restauração, prova do canário,
 *        tag de parar, resoluções) DEVE usar — pega o 403/429 de cota;
 *      - `deps.api` = `orcamento.envolverApi(apiPeloGh(executor))`: o gh COM
 *        cabeçalho (`gh api -i`), que lê o `x-ratelimit-remaining` de toda
 *        resposta; é a `api` que a janela usa no `GET rate_limit` (que lê a
 *        cota de TODOS os consumidores do repositório, inclusive o `rodarGh`).
 *    O que NÃO dá para cobrir sem tocar o disparar.mjs/esperar.mjs: chamar
 *    `apiPeloGh()` ou `lerRunPeloGh()` SEM argumento no job (o executor padrão
 *    deles é privado) escapa do orçamento. O job não precisa deles: o disparo
 *    e o `lerRun` do job são os do transporte local (T3), que não gastam cota
 *    do GitHub. Regra para a T6v/T6u: gh só por `deps.rodarGh` e `deps.api`.
 *    O orçamento (`deps.orcamento`) é devolvido para a janela usar o MESMO.
 */

import { Buffer } from "node:buffer";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolverCliVercel } from "../../conferir-frota.mjs";
import {
  comRetentativaNasLeiturasCli,
  comUmaRetentativa,
  dependenciasReais,
  lerRetryAfterMsDeErro,
  rodar,
} from "../../publicar-release.mjs";
import { apiPeloGh } from "../disparar.mjs";
import {
  VIDA_MAXIMA_DA_LISTA_REAL_MS,
  criarEvidenciaCombinada,
} from "../evidencia-combinada.mjs";
import { ehIdDoLivro } from "../livro.mjs";
import { listarSegredosPeloSupabase } from "../prova-de-boot.mjs";
import { criarOrcamentoDaApi } from "./ritmo-e-orcamento.mjs";

/** `code` do erro das funções da Vercel/promote que o job não tem. */
export const NAO_NO_JOB = "NAO_NO_JOB";

/** As chaves do ambiente das leituras do CLI (invariante 15) — e só estas. */
export const CHAVES_DO_AMBIENTE_DO_CLI = Object.freeze([
  "HOME",
  "PATH",
  "SUPABASE_ACCESS_TOKEN",
]);

/** A régua do token da org (a mesma da T3): ASCII visível, 8 ou mais. */
const RE_TOKEN = /^[\x21-\x7e]{8,}$/;
/** Ref de projeto Supabase (o mesmo padrão fail-closed de lojas.cjs e publicar-release.mjs). */
const RE_REF = /^[a-z]{20}$/;
/** Base fixa da Management API: nem env nem opção a troca (o token iria junto). */
const BASE_MANAGEMENT_API = "https://api.supabase.com";
/** Consulta fixa para leitura do ledger de migrations pela API read-only. */
export const SQL_LEITURA_LEDGER =
  "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version";
/** Prazo próprio (30 s) por tentativa da leitura do ledger via API read-only. */
export const PRAZO_LEITURA_LEDGER_MS = 30_000;
/** Teto estrito de leitura do corpo da resposta (2 MiB, em streaming). */
export const LIMITE_CORPO_LEDGER_BYTES = 2 * 1024 * 1024;

/** As opções que a montagem aceita; qualquer outra recusa (typo não passa calado). */
const OPCOES = Object.freeze([
  "sha",
  "livro",
  "relogio",
  "runIdAtual",
  "restauracao",
  "tokenDaOrg",
  "ambiente",
  "rodarGh",
  "rodarSupabase",
  "executarGhDaApi",
  "fetchImpl",
  "orcamento",
  "sobrescritas",
  "esperaMs",
]);

/**
 * O que as `sobrescritas` podem trocar: só o que não fala com a Vercel, com o
 * GitHub nem com o CLI do Supabase (esses se testam pelos dublês de
 * `rodarGh`/`rodarSupabase`). Religar um deles por aqui furaria uma invariante.
 */
const SOBRESCRITAS_PERMITIDAS = Object.freeze([
  "fetchImpl",
  "sondarBanco",
  "politica",
  "canais",
  "listarMigrationsNoSha",
  "listarFuncoesNoSha",
  "lerArquivoNoSha",
  "arvoreIgual",
]);

const ehObjetoSimples = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Id de run do GitHub: inteiro positivo seguro, fora do espaço do livro. */
const ehIdDoGitHub = (v) => Number.isSafeInteger(v) && v > 0 && !ehIdDoLivro(v);

/** Valida o token pela régua; a mensagem nunca leva o valor. */
function exigirToken(token) {
  if (typeof token !== "string" || !RE_TOKEN.test(token))
    throw new Error(
      "dependenciasDoJob: token da org ausente ou fora do formato (ASCII visível, 8 ou mais, sem espaço nem quebra de linha)",
    );
}

/** Apaga o valor do token em strings, erros e na cadeia `cause`. */
function criarApagadorDeToken(tokenDaOrg) {
  const semOToken = (texto) =>
    typeof texto === "string" ? texto.split(tokenDaOrg).join("***") : texto;
  const apagarOToken = (e, vistos = new Set()) => {
    if (typeof e === "string") return semOToken(e);
    if (e instanceof Error && !vistos.has(e)) {
      vistos.add(e);
      e.message = semOToken(e.message);
      e.stack = semOToken(e.stack);
      if (typeof e.stderr === "string") e.stderr = semOToken(e.stderr);
      if (typeof e.stdout === "string") e.stdout = semOToken(e.stdout);
      if (e.cause !== undefined) e.cause = apagarOToken(e.cause, vistos);
    }
    return e;
  };
  return apagarOToken;
}

function temCaractereDeControle(texto) {
  for (let i = 0; i < texto.length; i++) {
    const code = texto.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function cancelarCorpoSilencioso(resposta) {
  try {
    const promessa = resposta?.body?.cancel?.();
    if (typeof promessa?.catch === "function") promessa.catch(() => {});
  } catch {
    /* descartar corpo de erro nunca pode esconder o motivo real */
  }
}

/** Detecta rejeição por `redirect: "error"` (Node/undici coloca em `cause`, Deno em `message`). */
function ehErroDeRedirect(erro) {
  const vistos = new Set();
  let atual = erro;
  for (
    let prof = 0;
    prof < 6 && atual !== null && atual !== undefined;
    prof++
  ) {
    if (typeof atual === "string") return /redirect/i.test(atual);
    if (typeof atual !== "object" || vistos.has(atual)) break;
    vistos.add(atual);
    if (
      (typeof atual.name === "string" && /redirect/i.test(atual.name)) ||
      (typeof atual.code === "string" && /redirect/i.test(atual.code)) ||
      (typeof atual.message === "string" && /redirect/i.test(atual.message))
    )
      return true;
    atual = atual.cause;
  }
  return false;
}

const falhaDefinitivaLedger = (motivo) =>
  new Error(`migrationList (API): ${motivo}`);

const falhaTransitoriaLedger = (motivo, extra = {}) =>
  Object.assign(new Error(`migrationList (API): ${motivo}`), {
    transitorio: true,
    ...extra,
  });

/**
 * Lê o corpo HTTP em streaming com teto estrito em bytes (sem materializar
 * resposta gigante). Cancela o stream assim que excede `limiteBytes`.
 */
async function lerTextoComTeto(resposta, limiteBytes, jaExpirou) {
  const clBruto =
    typeof resposta.headers?.get === "function"
      ? resposta.headers.get("content-length")
      : undefined;
  if (typeof clBruto === "string" && /^\d+$/.test(clBruto.trim())) {
    const cl = Number(clBruto.trim());
    if (Number.isFinite(cl) && cl > limiteBytes) {
      cancelarCorpoSilencioso(resposta);
      throw falhaDefinitivaLedger("resposta excede o limite de 2 MiB");
    }
  }

  if (resposta.body && typeof resposta.body.getReader === "function") {
    const reader = resposta.body.getReader();
    const pedacos = [];
    let total = 0;
    let concluido = false;
    try {
      while (!concluido) {
        let passo;
        try {
          passo = await reader.read();
        } catch {
          if (jaExpirou()) throw falhaTransitoriaLedger("tempo esgotado");
          throw falhaTransitoriaLedger("falha ao ler corpo da resposta");
        }
        if (passo.done) {
          concluido = true;
          break;
        }
        const valor = passo.value;
        let bytes;
        if (valor instanceof Uint8Array) {
          bytes = valor;
        } else if (typeof valor === "string") {
          bytes = new TextEncoder().encode(valor);
        } else {
          await reader.cancel().catch(() => {});
          throw falhaDefinitivaLedger("corpo da resposta em formato inválido");
        }
        total += bytes.byteLength;
        if (total > limiteBytes) {
          await reader.cancel().catch(() => {});
          throw falhaDefinitivaLedger("resposta excede o limite de 2 MiB");
        }
        pedacos.push(bytes);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* lock já liberado */
      }
    }
    const junto = new Uint8Array(total);
    let deslocamento = 0;
    for (const pedaco of pedacos) {
      junto.set(pedaco, deslocamento);
      deslocamento += pedaco.byteLength;
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(junto);
    } catch {
      throw falhaDefinitivaLedger("corpo da resposta não é UTF-8 válido");
    }
  }

  if (typeof resposta.text !== "function")
    throw falhaDefinitivaLedger("resposta sem corpo legível");
  let texto;
  try {
    texto = await resposta.text();
  } catch {
    if (jaExpirou()) throw falhaTransitoriaLedger("tempo esgotado");
    throw falhaTransitoriaLedger("falha ao ler corpo da resposta");
  }
  if (typeof texto !== "string")
    throw falhaDefinitivaLedger("corpo da resposta em formato inválido");
  if (Buffer.byteLength(texto, "utf8") > limiteBytes)
    throw falhaDefinitivaLedger("resposta excede o limite de 2 MiB");
  return texto;
}

/**
 * Leitor do ledger de migrations pela Management API read-only
 * (`POST /v1/projects/{ref}/database/query/read-only`), substituindo o spawn de
 * `supabase link + migration list` no job da frota (T54-02).
 *
 * - Timeout de 30 s por tentativa via AbortController (limpo no finally);
 * - Teto estrito de 2 MiB no corpo em streaming; `redirect: "error"`;
 * - Retry 1x APENAS em falha transitória (429, 5xx, rede, timeout), preservando
 *   `transitorio: true` no erro final quando a 2ª tentativa também é transitória;
 * - Zero vazamento de token, URL ou corpo bruto em qualquer erro.
 */
export function criarLeitorDeLedgerPelaApi(opcoes = {}) {
  if (!ehObjetoSimples(opcoes))
    throw new Error(
      "criarLeitorDeLedgerPelaApi: as opções precisam ser um objeto",
    );
  const {
    tokenDaOrg,
    fetchImpl,
    relogio,
    esperaMs,
    timeoutMs = PRAZO_LEITURA_LEDGER_MS,
  } = opcoes;
  exigirToken(tokenDaOrg);
  if (fetchImpl !== undefined && typeof fetchImpl !== "function")
    throw new TypeError(
      "criarLeitorDeLedgerPelaApi: fetchImpl precisa ser uma função",
    );
  if (
    esperaMs !== undefined &&
    (typeof esperaMs !== "number" || !Number.isFinite(esperaMs) || esperaMs < 0)
  )
    throw new Error(
      "criarLeitorDeLedgerPelaApi: esperaMs precisa ser um número finito maior ou igual a zero",
    );
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1)
    throw new RangeError(
      "criarLeitorDeLedgerPelaApi: timeoutMs precisa ser um inteiro positivo",
    );

  const buscar = fetchImpl ?? ((...args) => globalThis.fetch(...args));
  const apagarOToken = criarApagadorDeToken(tokenDaOrg);
  const agoraDaRetentativa =
    typeof relogio?.agora === "function" ? () => relogio.agora() : undefined;
  const opcoesDeRetentativa = {
    ...(esperaMs === undefined ? {} : { esperaMs }),
    ...(typeof relogio?.dormir === "function"
      ? { dormir: (ms) => relogio.dormir(ms) }
      : {}),
    ...(agoraDaRetentativa === undefined ? {} : { agora: agoraDaRetentativa }),
  };

  async function lerUmaVez(ref) {
    const url = `${BASE_MANAGEMENT_API}/v1/projects/${ref}/database/query/read-only`;
    const controle = new AbortController();
    let expirou = false;
    let cancelarTempo;
    let estouro;
    if (typeof relogio?.temporizador === "function") {
      const temp = relogio.temporizador(timeoutMs);
      cancelarTempo = () => temp.cancelar();
      estouro = temp.promessa.then(() => {
        expirou = true;
        controle.abort();
        throw falhaTransitoriaLedger("tempo esgotado");
      });
    } else {
      let idTimer;
      estouro = new Promise((_, rejeitar) => {
        idTimer = setTimeout(() => {
          expirou = true;
          controle.abort();
          rejeitar(falhaTransitoriaLedger("tempo esgotado"));
        }, timeoutMs);
      });
      cancelarTempo = () => clearTimeout(idTimer);
    }

    const chamada = (async () => {
      let resposta;
      try {
        resposta = await buscar(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenDaOrg}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ query: SQL_LEITURA_LEDGER }),
          signal: controle.signal,
          redirect: "error",
        });
      } catch (err) {
        if (expirou) throw falhaTransitoriaLedger("tempo esgotado");
        if (ehErroDeRedirect(err))
          throw falhaDefinitivaLedger("redirecionamento recusado");
        throw falhaTransitoriaLedger("falha de rede");
      }

      if (!resposta || typeof resposta !== "object")
        throw falhaDefinitivaLedger("resposta HTTP inválida");
      if (resposta.redirected === true || resposta.type === "opaqueredirect") {
        cancelarCorpoSilencioso(resposta);
        throw falhaDefinitivaLedger("redirecionamento recusado");
      }
      if (
        typeof resposta.url === "string" &&
        resposta.url !== "" &&
        resposta.url !== url
      ) {
        cancelarCorpoSilencioso(resposta);
        throw falhaDefinitivaLedger("resposta veio de URL inesperada");
      }

      const status = resposta.status;
      if (!Number.isInteger(status)) {
        cancelarCorpoSilencioso(resposta);
        throw falhaDefinitivaLedger("status HTTP inválido");
      }
      if (status >= 300 && status <= 399) {
        cancelarCorpoSilencioso(resposta);
        throw falhaDefinitivaLedger("redirecionamento recusado");
      }
      if (status === 429 || (status >= 500 && status <= 599)) {
        const retryAfterMs = lerRetryAfterMsDeErro(
          { headers: resposta.headers },
          agoraDaRetentativa,
        );
        cancelarCorpoSilencioso(resposta);
        throw falhaTransitoriaLedger(
          `HTTP ${status}`,
          retryAfterMs === null ? {} : { retryAfterMs },
        );
      }
      if (status < 200 || status > 299) {
        cancelarCorpoSilencioso(resposta);
        throw falhaDefinitivaLedger(`HTTP ${status}`);
      }

      const texto = await lerTextoComTeto(
        resposta,
        LIMITE_CORPO_LEDGER_BYTES,
        () => expirou,
      );
      let linhas;
      try {
        linhas = JSON.parse(texto);
      } catch {
        throw falhaDefinitivaLedger("resposta não é JSON válido");
      }
      if (!Array.isArray(linhas))
        throw falhaDefinitivaLedger("resposta não é uma lista JSON");

      const migrations = [];
      for (const linha of linhas) {
        if (
          !ehObjetoSimples(linha) ||
          !Object.hasOwn(linha, "version") ||
          typeof linha.version !== "string"
        )
          throw falhaDefinitivaLedger("linha sem campo version válido");
        const versao = linha.version.trim();
        if (versao === "" || temCaractereDeControle(versao))
          throw falhaDefinitivaLedger("linha sem campo version válido");
        migrations.push({ remote: versao });
      }
      return JSON.stringify({ migrations });
    })();

    try {
      return await Promise.race([chamada, estouro]);
    } finally {
      cancelarTempo();
      chamada.catch(() => {});
      estouro.catch(() => {});
    }
  }

  return async function migrationListPelaApi(ref) {
    if (typeof ref !== "string" || !RE_REF.test(ref))
      throw falhaDefinitivaLedger("ref inválido");
    try {
      return await comUmaRetentativa(() => lerUmaVez(ref), opcoesDeRetentativa);
    } catch (e) {
      if (e instanceof Error && e?.cause?.transitorio === true)
        e.transitorio = true;
      throw apagarOToken(e);
    }
  };
}

/**
 * O ambiente EXATO das leituras do CLI: HOME e PATH de `base` (o ambiente do
 * job) e o token da org. Objeto novo; nada mais de `base` passa.
 */
export function ambienteDasLeiturasDoCli({
  tokenDaOrg,
  base = process.env,
} = {}) {
  exigirToken(tokenDaOrg);
  const textoNaoVazio = (v) => typeof v === "string" && v !== "";
  if (!textoNaoVazio(base?.HOME))
    throw new Error(
      "ambienteDasLeiturasDoCli: HOME ausente no ambiente do job",
    );
  if (!textoNaoVazio(base?.PATH))
    throw new Error(
      "ambienteDasLeiturasDoCli: PATH ausente no ambiente do job",
    );
  return {
    HOME: base.HOME,
    PATH: base.PATH,
    SUPABASE_ACCESS_TOKEN: tokenDaOrg,
  };
}

/**
 * Os ids dos frota.yml que escreveram o livro (o `runsDoLivro` da evidência
 * combinada), a partir da PROVENIÊNCIA do artefato restaurado:
 *   { runId, fonteNoLivro, escritores: [{ runId, … }] }  (ou null = sem restauração)
 * = o run atual ∪ os escritores do livro restaurado ∪ o run restaurado.
 * `fonteNoLivro: false` (o restaurado é um re-run, T6i) fecha as DUAS portas:
 * o id restaurado não entra e não volta pelos escritores; ele conta como
 * apply sem loja (regra d). Qualquer coisa fora da forma recusa (falha
 * fechada); campo desconhecido também, para que ninguém passe um
 * `runsDoLivro` digitado por aqui.
 */
export function runsDoLivroDaProveniencia({
  runIdAtual,
  restauracao = null,
} = {}) {
  if (!ehIdDoGitHub(runIdAtual))
    throw new Error(
      "runsDoLivroDaProveniencia: o run atual (GITHUB_RUN_ID) precisa ser um inteiro positivo de run do GitHub",
    );
  const conjunto = new Set([runIdAtual]);
  if (restauracao === null || restauracao === undefined) return conjunto;
  if (!ehObjetoSimples(restauracao))
    throw new Error(
      "runsDoLivroDaProveniencia: a proveniência não é um objeto",
    );
  for (const k of Object.keys(restauracao))
    if (!["runId", "fonteNoLivro", "escritores"].includes(k))
      throw new Error(
        `runsDoLivroDaProveniencia: campo desconhecido na proveniência (${JSON.stringify(k)}): o conjunto vem só do artefato restaurado`,
      );
  if (!ehIdDoGitHub(restauracao.runId))
    throw new Error("runsDoLivroDaProveniencia: runId restaurado inválido");
  if (typeof restauracao.fonteNoLivro !== "boolean")
    throw new Error(
      "runsDoLivroDaProveniencia: fonteNoLivro precisa ser true ou false",
    );
  if (!Array.isArray(restauracao.escritores))
    throw new Error(
      "runsDoLivroDaProveniencia: escritores precisa ser uma lista",
    );
  for (const e of restauracao.escritores) {
    if (!ehObjetoSimples(e) || !ehIdDoGitHub(e.runId))
      throw new Error("runsDoLivroDaProveniencia: escritor com runId inválido");
    if (!restauracao.fonteNoLivro && e.runId === restauracao.runId) continue;
    conjunto.add(e.runId);
  }
  if (restauracao.fonteNoLivro) conjunto.add(restauracao.runId);
  return conjunto;
}

/** Função que LANÇA `NAO_NO_JOB`, sem ler argumento nem tocar nada. */
const naoNoJob = (nome) => () => {
  throw Object.assign(
    new Error(
      `${nome}: o job da frota não tem a Vercel nem promove o front (invariante 14)`,
    ),
    { code: NAO_NO_JOB },
  );
};

/**
 * Roda `montar()` (síncrona) com o CLI da Vercel "presente" no PATH quando ele
 * falta e a plataforma é o Windows (ver o item 1 do cabeçalho). Nos demais
 * casos, `montar()` direto. O PATH e a pasta temporária voltam ao que eram.
 */
function comACasaDaVercelDeFachada(montar) {
  if (process.platform !== "win32") return montar();
  let faltaOCli = false;
  try {
    resolverCliVercel();
  } catch {
    faltaOCli = true;
  }
  if (!faltaOCli) return montar();
  const dir = mkdtempSync(path.join(os.tmpdir(), "frota-vercel-de-fachada-"));
  const antes = process.env.PATH ?? process.env.Path ?? "";
  try {
    // os três caminhos moram na pasta temporária criada acima (mkdtemp)
    /* eslint-disable security/detect-non-literal-fs-filename */
    mkdirSync(path.join(dir, "node_modules", "vercel", "dist"), {
      recursive: true,
    });
    writeFileSync(path.join(dir, "vercel.cmd"), "");
    writeFileSync(
      path.join(dir, "node_modules", "vercel", "dist", "vc.js"),
      "",
    );
    /* eslint-enable security/detect-non-literal-fs-filename */
    process.env.PATH = `${dir}${path.delimiter}${antes}`;
    return montar();
  } finally {
    process.env.PATH = antes;
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * As dependências do job. Opções (todas validadas antes de qualquer chamada):
 *   sha            40 hex, o `GITHUB_SHA` (igual ao topo; a T6c/T6v conferem)
 *   livro          o criarLivro do job
 *   relogio        { agora() } — o MESMO do livro (separa restaurado de novo)
 *   runIdAtual     o `GITHUB_RUN_ID` (inteiro)
 *   restauracao    a proveniência do artefato restaurado, ou null/ausente
 *   tokenDaOrg     o VALOR do segredo da org (régua da T3)
 *   ambiente       de onde saem HOME e PATH (padrão process.env)
 *   rodarGh, rodarSupabase, executarGhDaApi, fetchImpl   dublês (padrão: CLIs do PATH / fetch global)
 *   orcamento      criarOrcamentoDaApi() (padrão: um novo, com o `relogio`)
 *   sobrescritas   só as de SOBRESCRITAS_PERMITIDAS
 * Devolve o objeto (congelado) que o portão e o `atualizarFrota` leem, mais
 * `rodarGh`, `api`, `orcamento`, `fonte` e `runsDoLivro` para o resto do job.
 */
export function dependenciasDoJob(opcoes = {}) {
  if (!ehObjetoSimples(opcoes))
    throw new Error("dependenciasDoJob: as opções precisam ser um objeto");
  for (const k of Object.keys(opcoes))
    if (!OPCOES.includes(k))
      throw new Error(
        k === "runsDoLivro" || k === "entradas" || k === "escritores"
          ? `dependenciasDoJob: ${k} não é opção — o conjunto de runs do livro vem só da proveniência do artefato restaurado (restauracao)`
          : `dependenciasDoJob: opção desconhecida (${JSON.stringify(k)})`,
      );
  const {
    sha,
    livro,
    relogio,
    runIdAtual,
    restauracao = null,
    tokenDaOrg,
    ambiente = process.env,
    rodarGh,
    rodarSupabase,
    executarGhDaApi,
    fetchImpl,
    orcamento = criarOrcamentoDaApi({ relogio }),
    sobrescritas = {},
    esperaMs,
  } = opcoes;

  // tudo que pode recusar, ANTES de montar qualquer coisa
  exigirToken(tokenDaOrg);
  if (
    esperaMs !== undefined &&
    (typeof esperaMs !== "number" || !Number.isFinite(esperaMs) || esperaMs < 0)
  )
    throw new Error(
      "dependenciasDoJob: esperaMs precisa ser um número finito maior ou igual a zero",
    );
  const envDoCli = ambienteDasLeiturasDoCli({ tokenDaOrg, base: ambiente });
  const runsDoLivro = runsDoLivroDaProveniencia({ runIdAtual, restauracao });
  for (const [nome, fn] of [
    ["rodarGh", rodarGh],
    ["rodarSupabase", rodarSupabase],
    ["executarGhDaApi", executarGhDaApi],
    ["fetchImpl", fetchImpl],
  ])
    if (fn !== undefined && typeof fn !== "function")
      throw new Error(`dependenciasDoJob: ${nome} precisa ser uma função`);
  if (
    typeof orcamento?.envolverGh !== "function" ||
    typeof orcamento?.envolverApi !== "function" ||
    typeof orcamento?.motivo !== "function" ||
    typeof orcamento?.acompanhar !== "function"
  )
    throw new Error(
      "dependenciasDoJob: orçamento torto (envolverGh, envolverApi, motivo e acompanhar)",
    );
  if (!ehObjetoSimples(sobrescritas))
    throw new Error("dependenciasDoJob: sobrescritas precisa ser um objeto");
  for (const k of Object.keys(sobrescritas))
    if (!SOBRESCRITAS_PERMITIDAS.includes(k))
      throw new Error(
        `dependenciasDoJob: sobrescrita não permitida (${JSON.stringify(k)}); aceitas: ${SOBRESCRITAS_PERMITIDAS.join(", ")}`,
      );

  // o gh do job: UM só, embrulhado pelo orçamento
  const ghCru = rodarGh ?? ((args, opc) => rodar("gh", args, opc));
  const ghDoJob = orcamento.envolverGh(ghCru);

  // o CLI do Supabase do job: UM só, sempre com o ambiente exato
  const supabaseCru =
    rodarSupabase ?? ((args, opc) => rodar("supabase", args, opc));
  const apagarOToken = criarApagadorDeToken(tokenDaOrg);
  const supabaseDoJob = async (args, opc = {}) => {
    const semEnv = Object.fromEntries(
      Object.entries(opc ?? {}).filter(([k]) => k !== "env"),
    );
    try {
      return await supabaseCru(args, { ...semEnv, env: { ...envDoCli } });
    } catch (e) {
      throw apagarOToken(e);
    }
  };
  const agoraDaRetentativa =
    typeof relogio?.agora === "function" ? () => relogio.agora() : undefined;
  const listarSegredosCru = listarSegredosPeloSupabase({
    comando: "supabase",
    executarArquivo: async (_comando, args, opc) => ({
      stdout: await supabaseDoJob(args, { timeout: opc?.timeout }),
    }),
    ...(agoraDaRetentativa === undefined ? {} : { agora: agoraDaRetentativa }),
  });

  // a `api` (gh api -i) do job: a do gh, embrulhada pelo orçamento
  const api = orcamento.envolverApi(apiPeloGh(executarGhDaApi));

  // as dependências do portão (sem rede na montagem; a Vercel é trocada abaixo)
  const base = comACasaDaVercelDeFachada(() =>
    dependenciasReais({ rodarGh: ghDoJob, rodarSupabase: supabaseDoJob }),
  );
  // retentativa SOMENTE nas leituras idempotentes do Supabase (com token sempre apagado);
  // em produção (sem rodarSupabase) ou com fetchImpl explícito, o ledger sai direto da
  // Management API read-only (sem spawn de `supabase link + migration list`).
  const usarApiParaLedger =
    fetchImpl !== undefined || rodarSupabase === undefined;
  const opcoesDeRetentativa = {
    ...(esperaMs === undefined ? {} : { esperaMs }),
    ...(typeof relogio?.dormir === "function"
      ? { dormir: (ms) => relogio.dormir(ms) }
      : {}),
    ...(agoraDaRetentativa === undefined ? {} : { agora: agoraDaRetentativa }),
  };
  const leiturasCliComRetentativa = comRetentativaNasLeiturasCli(
    {
      ...(usarApiParaLedger ? {} : { migrationList: base.migrationList }),
      listarFuncoes: base.listarFuncoes,
      baixarFuncao: base.baixarFuncao,
      listarSegredos: listarSegredosCru,
    },
    opcoesDeRetentativa,
  );
  const protegerToken =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args);
      } catch (e) {
        throw apagarOToken(e);
      }
    };
  const migrationList = protegerToken(
    usarApiParaLedger
      ? criarLeitorDeLedgerPelaApi({
          tokenDaOrg,
          fetchImpl,
          relogio,
          esperaMs,
        })
      : leiturasCliComRetentativa.migrationList,
  );
  const listarFuncoes = protegerToken(leiturasCliComRetentativa.listarFuncoes);
  const baixarFuncao = protegerToken(leiturasCliComRetentativa.baixarFuncao);
  const listarSegredos = protegerToken(
    leiturasCliComRetentativa.listarSegredos,
  );

  // POR ÚLTIMO e ANTES do primeiro `registrar`: o instante em que a fonte nasce
  // separa o run "restaurado" (já no livro) do que o job registra depois
  const fonte = criarEvidenciaCombinada({
    livro,
    sha,
    rodarGh: ghDoJob,
    relogio,
    runsDoLivro,
    // só o job (cota do GITHUB_TOKEN) confere a lista por sentinela; o PC relê aos 60 s
    vidaMaximaDaLista: VIDA_MAXIMA_DA_LISTA_REAL_MS,
  });

  return Object.freeze({
    ...base,
    ...sobrescritas,
    migrationList,
    listarFuncoes,
    baixarFuncao,
    listarRuns: fonte.listarRuns,
    logDoRun: fonte.logDoRun,
    listarSegredos,
    promover: naoNoJob("promover"),
    inventariar: naoNoJob("inventariar"),
    conferirFrota: naoNoJob("conferirFrota"),
    vercelApi: naoNoJob("vercelApi"),
    rodarGh: ghDoJob,
    api,
    orcamento,
    fonte,
    runsDoLivro: Object.freeze([...runsDoLivro].sort((a, b) => a - b)),
  });
}
