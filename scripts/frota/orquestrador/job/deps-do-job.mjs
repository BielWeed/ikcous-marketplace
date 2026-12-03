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
 * 2. AMBIENTE DE CHAVES EXATAS (invariante 15). `migrationList`,
 *    `listarFuncoes`, `baixarFuncao` e `listarSegredos` rodam o CLI do
 *    Supabase por UM só executor, que SEMPRE troca o `env` da chamada por
 *    {HOME, PATH, SUPABASE_ACCESS_TOKEN}: nem o `env` que o chamador pede (o
 *    `token` do baixarFuncao monta `{...process.env, …}`) vale. O token passa
 *    pela régua da T3 (`/^[\x21-\x7e]{8,}$/`) ANTES de qualquer chamada, e o
 *    valor nunca aparece em mensagem (nem no erro do CLI, onde é apagado).
 *    Cópia pequena do `ambienteDoFilho("cli")` da T3 (transporte-local.mjs,
 *    que não está nesta base): quando a T3 juntar, trocar pelo import.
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

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolverCliVercel } from "../../conferir-frota.mjs";
import {
  comRetentativaNasLeiturasCli,
  dependenciasReais,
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
 *   rodarGh, rodarSupabase, executarGhDaApi   dublês (padrão: os CLIs do PATH)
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
  // retentativa SOMENTE nas 4 leituras CLI idempotentes do Supabase (com token sempre apagado)
  const opcoesDeRetentativa = {
    ...(esperaMs === undefined ? {} : { esperaMs }),
    ...(typeof relogio?.dormir === "function"
      ? { dormir: (ms) => relogio.dormir(ms) }
      : {}),
    ...(agoraDaRetentativa === undefined ? {} : { agora: agoraDaRetentativa }),
  };
  const leiturasCliComRetentativa = comRetentativaNasLeiturasCli(
    {
      migrationList: base.migrationList,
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
  const migrationList = protegerToken(leiturasCliComRetentativa.migrationList);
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
