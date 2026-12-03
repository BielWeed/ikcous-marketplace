#!/usr/bin/env node
/**
 * Cancela da Base — confere se a base está livre para receber merge antes de
 * `gh pr merge` (Escala 300, 03/12/2026).
 *
 * Consulta o GitHub em modo SÓ LEITURA e FALHA FECHADA:
 *   1. Tags `frota-publicando-*` (`git/matching-refs/tags/frota-publicando-`);
 *   2. Runs ativos do workflow `frota.yml` em `STATUS_QUE_TRAVAM`
 *      (`requested`, `pending`, `waiting`, `queued`, `in_progress`).
 *
 * Códigos de saída do CLI:
 *   0 = BASE_LIVRE (ambas as consultas responderam 200 e voltaram vazias)
 *   1 = PUBLICACAO_EM_CURSO (há tag `frota-publicando-*` ou run ativo)
 *   2 = ERRO_CONSULTA / uso inválido (rede, HTTP != 200, JSON inválido,
 *       timeout, token ausente, paginação cortada ou --repo inválido)
 *
 * Uso:
 *   node scripts/frota/conferir-base-livre.mjs [--repo owner/repo] [--timeout-ms 15000] [--json]
 */

import { execFile } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  PAGINAS_NO_MAXIMO,
  POR_PAGINA,
  REPO_DA_FROTA,
  STATUS_QUE_TRAVAM,
  WORKFLOW_DA_FROTA,
} from "./orquestrador/trava-mutua.mjs";

export { STATUS_QUE_TRAVAM };

export const PREFIXO_TAG_PUBLICANDO = "frota-publicando-";
export const REPO_PADRAO = REPO_DA_FROTA;
export const TIMEOUT_PADRAO_MS = 15_000;

const API_BASE = "https://api.github.com";
const RE_SEGMENTO_REPO = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const RE_NEXT_LINK = /<([^>\s]+)>;\s*rel="next"/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: remove controles da rede em mensagens de erro.
const RE_CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const RE_PADROES_TOKEN =
  /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b|(?:Bearer|token)\s+[A-Za-z0-9._-]+/gi;

class UsoErrado extends Error {}

function ehObjeto(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Remove qualquer vestígio de token/segredo e controles de uma mensagem de erro. */
export function sanitizarErro(valor, segredos = []) {
  let texto = String(valor ?? "").replace(RE_CONTROLES, " ");
  for (const segredo of segredos) {
    if (typeof segredo === "string" && segredo.length >= 4) {
      texto = texto.replaceAll(segredo, "[REDACTED]");
    }
  }
  texto = texto
    .replace(RE_PADROES_TOKEN, "[REDACTED]")
    .replace(/\s+/g, " ")
    .trim();
  return texto.length > 300 ? `${texto.slice(0, 300)}...` : texto;
}

/** Validação estrita de `owner/repo` (bloqueia path traversal e caracteres inválidos). */
export function validarRepo(repo) {
  if (typeof repo !== "string") {
    throw new UsoErrado(
      `repo inválido: esperado dono/nome (como ${REPO_PADRAO})`,
    );
  }
  const partes = repo.split("/");
  if (
    partes.length !== 2 ||
    partes.some((p) => p === "." || p === ".." || !RE_SEGMENTO_REPO.test(p))
  ) {
    throw new UsoErrado(
      `repo inválido (${sanitizarErro(repo)}): esperado dono/nome (como ${REPO_PADRAO})`,
    );
  }
  return repo;
}

/** Faz o parse e validação estrita dos argumentos da CLI. */
export function parseArgs(argv = []) {
  if (!Array.isArray(argv)) {
    throw new UsoErrado("argumentos inválidos");
  }
  let repo = REPO_PADRAO;
  let json = false;
  let timeoutMs = TIMEOUT_PADRAO_MS;
  let ajuda = false;

  const lerValor = (indice, op, inline) => {
    if (inline !== undefined) return { valor: inline, proximo: indice };
    const bruto = argv.at(indice + 1);
    if (bruto === undefined) {
      throw new UsoErrado(`${op} precisa de um valor`);
    }
    const valor = String(bruto);
    if (valor.startsWith("--")) {
      throw new UsoErrado(`${op} precisa de um valor`);
    }
    return { valor, proximo: indice + 1 };
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv.at(i));
    const eq = arg.indexOf("=");
    const op = eq >= 0 ? arg.slice(0, eq) : arg;
    const inline = eq >= 0 ? arg.slice(eq + 1) : undefined;

    if (op === "--help" || op === "-h") {
      if (inline !== undefined) throw new UsoErrado(`${op} não aceita valor`);
      ajuda = true;
    } else if (op === "--json") {
      if (inline !== undefined) throw new UsoErrado("--json não aceita valor");
      json = true;
    } else if (op === "--repo") {
      const lido = lerValor(i, op, inline);
      repo = validarRepo(lido.valor);
      i = lido.proximo;
    } else if (op === "--timeout-ms") {
      const lido = lerValor(i, op, inline);
      const n = Number(lido.valor);
      if (!Number.isSafeInteger(n) || n <= 0) {
        throw new UsoErrado(
          `--timeout-ms inválido (${sanitizarErro(lido.valor)}): precisa ser inteiro positivo`,
        );
      }
      timeoutMs = n;
      i = lido.proximo;
    } else {
      throw new UsoErrado(`opção desconhecida: ${sanitizarErro(arg)}`);
    }
  }

  return { repo, json, timeoutMs, ajuda };
}

function executarGhPadrao(caminho, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      ["api", caminho],
      { maxBuffer: 8 * 1024 * 1024, timeout: timeoutMs, windowsHide: true },
      (erro, stdout, stderr) => {
        if (erro) {
          reject(
            new Error(
              `gh api falhou: ${String(stderr || erro.message).trim()}`,
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error("gh api devolveu resposta que não é JSON"));
        }
      },
    );
  });
}

function criarClienteHttp({ fetchFn, token, timeoutMs, segredos }) {
  return async (caminhoRelativo) => {
    const url = caminhoRelativo.startsWith("https://")
      ? caminhoRelativo
      : `${API_BASE}/${caminhoRelativo}`;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`timeout após ${timeoutMs} ms`));
    }, timeoutMs);

    let resposta;
    try {
      resposta = await fetchFn(url, {
        method: "GET",
        signal: controller.signal,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "ikcous-cancela-base",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
    } catch (e) {
      throw new Error(
        `falha de rede na API do GitHub: ${sanitizarErro(e?.message ?? e, segredos)}`,
      );
    } finally {
      clearTimeout(timer);
    }

    if (resposta.status !== 200) {
      let corpoTexto = "";
      try {
        corpoTexto = await resposta.text();
      } catch {
        corpoTexto = "";
      }
      const detalhe = corpoTexto
        ? `: ${sanitizarErro(corpoTexto, segredos)}`
        : "";
      throw new Error(`HTTP ${resposta.status} na API do GitHub${detalhe}`);
    }

    let dados;
    try {
      dados = await resposta.json();
    } catch {
      throw new Error("API do GitHub devolveu JSON inválido");
    }

    const link = resposta.headers?.get?.("link") ?? "";
    const proxMatch = RE_NEXT_LINK.exec(link);
    const nextUrl = proxMatch ? proxMatch[1] : null;
    return { dados, nextUrl };
  };
}

function validarProximaUrlMesmoAlvo(nextUrl, prefixoEsperado) {
  if (!nextUrl) return null;
  let parsed;
  try {
    parsed = new URL(nextUrl);
  } catch {
    throw new Error("cabeçalho Link com URL inválida");
  }
  if (
    parsed.origin !== API_BASE ||
    !parsed.pathname.startsWith(prefixoEsperado)
  ) {
    throw new Error("cabeçalho Link fora do endpoint esperado");
  }
  return parsed.href;
}

async function consultarTagsPublicando({ lerPaginaApi, repo }) {
  const prefixoRef = `refs/tags/${PREFIXO_TAG_PUBLICANDO}`;
  const pathPrefix = `/repos/${repo}/git/matching-refs/tags/${PREFIXO_TAG_PUBLICANDO}`;
  const encontradas = new Set();

  let destino = `repos/${repo}/git/matching-refs/tags/${PREFIXO_TAG_PUBLICANDO}`;
  for (let pagina = 1; pagina <= PAGINAS_NO_MAXIMO; pagina++) {
    const { dados, nextUrl } = await lerPaginaApi(destino);
    if (!Array.isArray(dados)) {
      throw new Error("lista de tags da API do GitHub não é um array");
    }
    for (const item of dados) {
      if (!ehObjeto(item) || typeof item.ref !== "string") {
        throw new Error("item inválido na lista de tags do GitHub");
      }
      if (item.ref.startsWith(prefixoRef)) {
        encontradas.add(item.ref.slice("refs/tags/".length));
      }
    }
    const proxima = validarProximaUrlMesmoAlvo(nextUrl, pathPrefix);
    if (!proxima) return [...encontradas];
    destino = proxima;
  }

  throw new Error(
    `lista de tags excedeu ${PAGINAS_NO_MAXIMO} páginas sem terminar`,
  );
}

async function consultarRunsAtivos({ lerPaginaApi, repo }) {
  const ativos = new Map();

  for (const status of STATUS_QUE_TRAVAM) {
    let maiorTotal = null;
    let lidos = 0;

    for (let pagina = 1; pagina <= PAGINAS_NO_MAXIMO; pagina++) {
      const caminho = `repos/${repo}/actions/workflows/${WORKFLOW_DA_FROTA}/runs?status=${status}&per_page=${POR_PAGINA}&page=${pagina}`;
      const { dados } = await lerPaginaApi(caminho);

      if (
        !ehObjeto(dados) ||
        !Number.isSafeInteger(dados.total_count) ||
        dados.total_count < 0 ||
        !Array.isArray(dados.workflow_runs)
      ) {
        throw new Error(
          `lista de runs de ${WORKFLOW_DA_FROTA} (${status}) veio em formato inválido`,
        );
      }

      const total = dados.total_count;
      const runs = dados.workflow_runs;
      if (maiorTotal !== null && total < maiorTotal) {
        throw new Error(
          `paginação cortada em ${WORKFLOW_DA_FROTA} (${status}): total caiu de ${maiorTotal} para ${total}`,
        );
      }
      maiorTotal = total;
      lidos += runs.length;

      if (lidos > total) {
        throw new Error(
          `paginação inconsistente em ${WORKFLOW_DA_FROTA} (${status}): ${lidos} runs lidos para total ${total}`,
        );
      }
      if (runs.length === 0 && lidos < total) {
        throw new Error(
          `página ${pagina} vazia em ${WORKFLOW_DA_FROTA} (${status}) com total ${total}`,
        );
      }

      for (const r of runs) {
        if (
          !ehObjeto(r) ||
          !Number.isSafeInteger(r.id) ||
          r.id <= 0 ||
          typeof r.status !== "string"
        ) {
          throw new Error(
            `item inválido na lista de runs de ${WORKFLOW_DA_FROTA}`,
          );
        }
        if (r.status === "completed") continue;
        ativos.set(r.id, {
          id: r.id,
          status: r.status,
          headSha: typeof r.head_sha === "string" ? r.head_sha : null,
          criadoEm: typeof r.created_at === "string" ? r.created_at : null,
        });
      }

      if (lidos >= total) break;
      if (pagina === PAGINAS_NO_MAXIMO) {
        throw new Error(
          `lista de runs de ${WORKFLOW_DA_FROTA} (${status}) passou de ${PAGINAS_NO_MAXIMO * POR_PAGINA} runs`,
        );
      }
    }
  }

  return [...ativos.values()];
}

/**
 * Confere se a base está livre para receber merge. Nunca lança exceção:
 * qualquer erro vira `{ livre: false, motivo: "ERRO_CONSULTA", erro }` (falha fechada).
 */
export async function conferirBaseLivre({
  repo = REPO_PADRAO,
  fetch: fetchOpt,
  fetchImpl,
  token,
  env = process.env,
  timeoutMs = TIMEOUT_PADRAO_MS,
  executarGh,
} = {}) {
  const tokenResolvido =
    typeof token === "string" && token.trim() !== ""
      ? token.trim()
      : typeof env?.GH_TOKEN === "string" && env.GH_TOKEN.trim() !== ""
        ? env.GH_TOKEN.trim()
        : typeof env?.GITHUB_TOKEN === "string" &&
            env.GITHUB_TOKEN.trim() !== ""
          ? env.GITHUB_TOKEN.trim()
          : "";
  const segredos = tokenResolvido ? [tokenResolvido] : [];

  try {
    const repoValido = validarRepo(repo);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new Error("timeoutMs precisa ser inteiro positivo");
    }

    let lerPaginaApi;
    if (tokenResolvido) {
      const fetchReal = fetchImpl ?? fetchOpt ?? globalThis.fetch;
      if (typeof fetchReal !== "function") {
        throw new Error("fetch indisponível para consultar a API do GitHub");
      }
      lerPaginaApi = criarClienteHttp({
        fetchFn: fetchReal,
        token: tokenResolvido,
        timeoutMs,
        segredos,
      });
    } else if (typeof executarGh === "function") {
      lerPaginaApi = async (caminho) => ({
        dados: await executarGh(caminho, { timeoutMs }),
        nextUrl: null,
      });
    } else {
      throw new Error(
        "token do GitHub ausente (defina GH_TOKEN ou GITHUB_TOKEN)",
      );
    }

    const tagsPublicando = await consultarTagsPublicando({
      lerPaginaApi,
      repo: repoValido,
    });
    const runsAtivos = await consultarRunsAtivos({
      lerPaginaApi,
      repo: repoValido,
    });

    if (tagsPublicando.length > 0 || runsAtivos.length > 0) {
      return {
        livre: false,
        motivo: "PUBLICACAO_EM_CURSO",
        tagsPublicando,
        runsAtivos,
      };
    }

    return {
      livre: true,
      motivo: "BASE_LIVRE",
      tagsPublicando: [],
      runsAtivos: [],
    };
  } catch (e) {
    return {
      livre: false,
      motivo: "ERRO_CONSULTA",
      erro: sanitizarErro(e?.message ?? e, segredos),
    };
  }
}

function imprimirResultado(resultado, { json, repo, io }) {
  if (json) {
    io.out(JSON.stringify(resultado));
    return;
  }
  if (resultado.livre) {
    io.out(
      `BASE LIVRE (${repo}): nenhuma tag ${PREFIXO_TAG_PUBLICANDO}* e nenhum run ativo de ${WORKFLOW_DA_FROTA}.`,
    );
    return;
  }
  if (resultado.motivo === "PUBLICACAO_EM_CURSO") {
    const tagsTxt = resultado.tagsPublicando.length
      ? resultado.tagsPublicando.join(", ")
      : "nenhuma";
    const runsTxt = resultado.runsAtivos.length
      ? resultado.runsAtivos.map((r) => `#${r.id} (${r.status})`).join(", ")
      : "nenhum";
    io.err(
      `PUBLICACAO EM CURSO (${repo}): merge bloqueado — tags: ${tagsTxt}; runs ${WORKFLOW_DA_FROTA}: ${runsTxt}.`,
    );
    return;
  }
  io.err(`ERRO DE CONSULTA (${repo}): ${resultado.erro}`);
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const io = deps.io ?? { out: console.log, err: console.error };
  const env = deps.env ?? process.env;
  const pediuJson = Array.isArray(argv) && argv.includes("--json");

  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    const erro = sanitizarErro(e?.message ?? e);
    if (pediuJson) {
      io.out(JSON.stringify({ livre: false, motivo: "ERRO_CONSULTA", erro }));
    } else {
      io.err(`uso inválido: ${erro}`);
    }
    return 2;
  }

  if (args.ajuda) {
    io.out(
      `Uso: node scripts/frota/conferir-base-livre.mjs [--repo ${REPO_PADRAO}] [--timeout-ms ${TIMEOUT_PADRAO_MS}] [--json]`,
    );
    return 0;
  }

  const temToken =
    (typeof env?.GH_TOKEN === "string" && env.GH_TOKEN.trim() !== "") ||
    (typeof env?.GITHUB_TOKEN === "string" && env.GITHUB_TOKEN.trim() !== "");

  const executarGh =
    deps.executarGh !== undefined
      ? deps.executarGh
      : temToken
        ? null
        : (caminho, opcoes) => executarGhPadrao(caminho, opcoes.timeoutMs);

  const resultado = await conferirBaseLivre({
    repo: args.repo,
    fetch: deps.fetch,
    fetchImpl: deps.fetchImpl,
    token: deps.token,
    env,
    timeoutMs: args.timeoutMs,
    executarGh,
  });

  imprimirResultado(resultado, {
    json: args.json,
    repo: args.repo,
    io,
  });

  if (resultado.livre) return 0;
  if (resultado.motivo === "PUBLICACAO_EM_CURSO") return 1;
  return 2;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then((codigo) => {
    process.exitCode = codigo;
  });
}
