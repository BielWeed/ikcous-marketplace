#!/usr/bin/env node
/**
 * Cancela da Base — confere se a base está livre para receber merge antes de
 * `gh pr merge` (Escala 300, 03/12/2026).
 *
 * Consulta o GitHub em modo SÓ LEITURA e FALHA FECHADA:
 *   1. Tags `frota-publicando-*` (`git/matching-refs/tags/frota-publicando-?per_page=100`);
 *   2. Runs ativos do workflow `frota.yml` (foto sem filtro dos 100 mais novos +
 *      varredura por `STATUS_QUE_TRAVAM` quando o histórico passa de 100).
 *
 * Códigos de saída do CLI:
 *   0 = BASE_LIVRE (ambas as consultas responderam 200 e voltaram vazias)
 *   1 = PUBLICACAO_EM_CURSO (há tag `frota-publicando-*` ou run ativo)
 *   2 = ERRO_CONSULTA / uso inválido (rede, redirect 3xx, HTTP != 200, JSON
 *       inválido, timeout, token ausente, paginação cortada ou --repo inválido)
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
export const TIMEOUT_MAXIMO_MS = 300_000;
export const TAMANHO_MAXIMO_RESPOSTA_BYTES = 8 * 1024 * 1024;

const API_BASE = "https://api.github.com";
const ENCODER = new TextEncoder();
const RE_SEGMENTO_REPO = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const RE_NEXT_LINK = /<([^>\s]+)>;\s*rel="next"/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: remove controles da rede em mensagens de erro.
const RE_CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const RE_PADROES_TOKEN =
  /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b|(?:Bearer|token|Basic)\s+[A-Za-z0-9._+/=-]+/gi;

class UsoErrado extends Error {}

function ehObjeto(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function coletarSegredos({ token, env } = {}) {
  const candidatos = [token, env?.GH_TOKEN, env?.GITHUB_TOKEN];
  const unicos = new Set();
  for (const c of candidatos) {
    if (typeof c === "string" && c.trim() !== "") {
      unicos.add(c.trim());
      unicos.add(c);
    }
  }
  return [...unicos];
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

function validarTimeoutMs(timeoutMs) {
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > TIMEOUT_MAXIMO_MS
  ) {
    throw new UsoErrado(
      `--timeout-ms inválido: precisa ser inteiro entre 1 e ${TIMEOUT_MAXIMO_MS}`,
    );
  }
  return timeoutMs;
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
      validarTimeoutMs(n);
      timeoutMs = n;
      i = lido.proximo;
    } else {
      throw new UsoErrado(`opção desconhecida: ${sanitizarErro(arg)}`);
    }
  }

  return { repo, json, timeoutMs, ajuda };
}

function extrairNextLink(linkHeader) {
  if (typeof linkHeader !== "string" || linkHeader === "") return null;
  const match = RE_NEXT_LINK.exec(linkHeader);
  return match ? match[1] : null;
}

/**
 * Parser estrito da saída `gh api -i`: exige cabeçalho HTTP 200,
 * respeita limite de tamanho, parseia JSON e extrai `Link rel="next"`.
 * Nunca ecoa corpo remoto nem stderr em erros.
 */
function parseRespostaGhIncluida(stdout) {
  const texto = String(stdout ?? "");
  const m = /^HTTP\/[\d.]+ (\d{3})[^\r\n]*\r?\n/.exec(texto);
  if (!m) {
    throw new Error("gh api devolveu resposta sem linha de status HTTP");
  }
  const status = Number(m[1]);
  const fim = /\r?\n\r?\n/.exec(texto);
  const cabecalho = fim ? texto.slice(0, fim.index) : texto;
  const resto = fim ? texto.slice(fim.index + fim[0].length) : "";

  if (status !== 200) {
    throw new Error(`HTTP ${status} na API do GitHub via gh`);
  }
  if (ENCODER.encode(resto).byteLength > TAMANHO_MAXIMO_RESPOSTA_BYTES) {
    throw new Error("resposta do gh api excede o limite de tamanho");
  }

  const headers = new Map();
  for (const linha of cabecalho.split(/\r?\n/).slice(1)) {
    const i = linha.indexOf(":");
    if (i > 0) {
      headers.set(
        linha.slice(0, i).trim().toLowerCase(),
        linha.slice(i + 1).trim(),
      );
    }
  }

  let dados;
  try {
    dados = JSON.parse(resto);
  } catch {
    throw new Error("gh api devolveu JSON inválido");
  }

  return {
    dados,
    nextUrl: extrairNextLink(headers.get("link") ?? ""),
  };
}

function executarGhPadrao(caminho, { timeoutMs, env }) {
  const alvo = caminho.startsWith(`${API_BASE}/`)
    ? caminho.slice(API_BASE.length + 1)
    : caminho;
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      ["api", "-i", alvo],
      {
        maxBuffer: TAMANHO_MAXIMO_RESPOSTA_BYTES,
        timeout: timeoutMs,
        windowsHide: true,
        env,
      },
      (erro, stdout, stderr) => {
        if (erro) {
          if (erro.killed || erro.signal) {
            reject(new Error(`gh api excedeu o timeout (${timeoutMs} ms)`));
            return;
          }
          const textoErro = `${stdout ?? ""}\n${stderr ?? ""}\n${erro.message ?? ""}`;
          const m =
            /\bHTTP\/[\d.]+ (\d{3})\b/.exec(textoErro) ??
            /\bHTTP (\d{3})\b/.exec(textoErro);
          if (m) {
            reject(new Error(`HTTP ${m[1]} na API do GitHub via gh`));
            return;
          }
          reject(new Error("gh api falhou na consulta ao GitHub"));
          return;
        }
        resolve(stdout);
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
    let timer;
    const estouro = new Promise((_, rejeitar) => {
      timer = setTimeout(() => {
        rejeitar(new Error(`timeout após ${timeoutMs} ms na API do GitHub`));
        controller.abort();
      }, timeoutMs);
    });

    const chamada = (async () => {
      let resposta;
      try {
        resposta = await fetchFn(url, {
          method: "GET",
          redirect: "error",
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
      }

      if (resposta.status !== 200) {
        await resposta.body?.cancel?.().catch(() => {});
        throw new Error(`HTTP ${resposta.status} na API do GitHub`);
      }

      const contentLength = resposta.headers?.get?.("content-length");
      if (contentLength !== null && contentLength !== "") {
        const bytesDeclarados = Number(contentLength);
        if (
          !Number.isFinite(bytesDeclarados) ||
          bytesDeclarados < 0 ||
          bytesDeclarados > TAMANHO_MAXIMO_RESPOSTA_BYTES
        ) {
          await resposta.body?.cancel?.().catch(() => {});
          throw new Error(
            "resposta da API do GitHub excede o limite de tamanho",
          );
        }
      }

      let dados;
      if (typeof resposta.text === "function") {
        let texto;
        try {
          texto = await resposta.text();
        } catch (e) {
          throw new Error(
            `falha ao ler corpo da API do GitHub: ${sanitizarErro(e?.message ?? e, segredos)}`,
          );
        }
        if (ENCODER.encode(texto).byteLength > TAMANHO_MAXIMO_RESPOSTA_BYTES) {
          throw new Error(
            "resposta da API do GitHub excede o limite de tamanho",
          );
        }
        try {
          dados = JSON.parse(texto);
        } catch {
          throw new Error("API do GitHub devolveu JSON inválido");
        }
      } else if (typeof resposta.json === "function") {
        try {
          dados = await resposta.json();
        } catch {
          throw new Error("API do GitHub devolveu JSON inválido");
        }
      } else {
        throw new Error("resposta da API do GitHub sem corpo legível");
      }

      const nextUrl = extrairNextLink(resposta.headers?.get?.("link") ?? "");
      return { dados, nextUrl };
    })();

    try {
      return await Promise.race([chamada, estouro]);
    } finally {
      clearTimeout(timer);
      chamada.catch(() => {});
      estouro.catch(() => {});
    }
  };
}

function validarProximaUrlMesmoAlvo(nextUrl, pathExatoEsperado) {
  if (!nextUrl) return null;
  let parsed;
  try {
    parsed = new URL(nextUrl);
  } catch {
    throw new Error("cabeçalho Link com URL inválida");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("cabeçalho Link com credenciais embutidas");
  }
  if (parsed.origin !== API_BASE || parsed.pathname !== pathExatoEsperado) {
    throw new Error("cabeçalho Link fora do endpoint esperado");
  }
  return parsed.href;
}

async function consultarTagsPublicando({ lerPaginaApi, repo }) {
  const prefixoRef = `refs/tags/${PREFIXO_TAG_PUBLICANDO}`;
  const pathExato = `/repos/${repo}/git/matching-refs/tags/${PREFIXO_TAG_PUBLICANDO}`;
  const encontradas = new Set();

  let destino = `repos/${repo}/git/matching-refs/tags/${PREFIXO_TAG_PUBLICANDO}?per_page=${POR_PAGINA}`;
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
    const proxima = validarProximaUrlMesmoAlvo(nextUrl, pathExato);
    if (!proxima) return [...encontradas];
    destino = proxima;
  }

  throw new Error(
    `lista de tags excedeu ${PAGINAS_NO_MAXIMO} páginas sem terminar`,
  );
}

function validarPaginaDeRuns(dados, rotulo) {
  if (
    !ehObjeto(dados) ||
    !Number.isSafeInteger(dados.total_count) ||
    dados.total_count < 0 ||
    !Array.isArray(dados.workflow_runs)
  ) {
    throw new Error(
      `lista de runs de ${WORKFLOW_DA_FROTA} (${rotulo}) veio em formato inválido`,
    );
  }
  return { total: dados.total_count, runs: dados.workflow_runs };
}

function registrarRunsAtivos(runs, ativos) {
  for (const r of runs) {
    if (
      !ehObjeto(r) ||
      !Number.isSafeInteger(r.id) ||
      r.id <= 0 ||
      typeof r.status !== "string"
    ) {
      throw new Error(`item inválido na lista de runs de ${WORKFLOW_DA_FROTA}`);
    }
    if (r.status === "completed") continue;
    ativos.set(r.id, {
      id: r.id,
      status: r.status,
      headSha: typeof r.head_sha === "string" ? r.head_sha : null,
      criadoEm: typeof r.created_at === "string" ? r.created_at : null,
    });
  }
}

async function consultarRunsAtivos({ lerPaginaApi, repo }) {
  const ativos = new Map();

  // 1) Foto sem filtro (100 mais novos): fecha em 1 chamada quando o histórico
  // cabe em uma página e captura qualquer status novo não-completed.
  const fotoResp = await lerPaginaApi(
    `repos/${repo}/actions/workflows/${WORKFLOW_DA_FROTA}/runs?per_page=${POR_PAGINA}&page=1`,
  );
  const foto = validarPaginaDeRuns(fotoResp.dados, "sem filtro");
  if (foto.runs.length > foto.total) {
    throw new Error(
      `paginação inconsistente em ${WORKFLOW_DA_FROTA} (sem filtro): ${foto.runs.length} runs lidos para total ${foto.total}`,
    );
  }
  if (foto.runs.length === 0 && foto.total > 0) {
    throw new Error(
      `página 1 vazia em ${WORKFLOW_DA_FROTA} (sem filtro) com total ${foto.total}`,
    );
  }
  registrarRunsAtivos(foto.runs, ativos);
  if (foto.total <= POR_PAGINA && foto.runs.length >= foto.total) {
    return [...ativos.values()];
  }

  // 2) Histórico maior que 1 página: varre todos os estados de STATUS_QUE_TRAVAM.
  for (const status of STATUS_QUE_TRAVAM) {
    let maiorTotal = null;
    let lidos = 0;

    for (let pagina = 1; pagina <= PAGINAS_NO_MAXIMO; pagina++) {
      const caminho = `repos/${repo}/actions/workflows/${WORKFLOW_DA_FROTA}/runs?status=${status}&per_page=${POR_PAGINA}&page=${pagina}`;
      const { dados } = await lerPaginaApi(caminho);
      const { total, runs } = validarPaginaDeRuns(dados, status);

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

      registrarRunsAtivos(runs, ativos);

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
  const segredos = coletarSegredos({ token, env });
  const tokenResolvido =
    typeof token === "string" && token.trim() !== ""
      ? token.trim()
      : typeof env?.GH_TOKEN === "string" && env.GH_TOKEN.trim() !== ""
        ? env.GH_TOKEN.trim()
        : typeof env?.GITHUB_TOKEN === "string" &&
            env.GITHUB_TOKEN.trim() !== ""
          ? env.GITHUB_TOKEN.trim()
          : "";

  try {
    const repoValido = validarRepo(repo);
    validarTimeoutMs(timeoutMs);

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
      lerPaginaApi = async (caminho) => {
        const retorno = await executarGh(caminho, { timeoutMs, env });
        if (typeof retorno === "string") {
          return parseRespostaGhIncluida(retorno);
        }
        if (
          ehObjeto(retorno) &&
          Object.hasOwn(retorno, "dados") &&
          (retorno.nextUrl === null ||
            retorno.nextUrl === undefined ||
            typeof retorno.nextUrl === "string")
        ) {
          return { dados: retorno.dados, nextUrl: retorno.nextUrl ?? null };
        }
        throw new Error("gh api devolveu formato inesperado");
      };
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
  const segredos = coletarSegredos({ token: deps.token, env });
  const pediuJson = Array.isArray(argv) && argv.includes("--json");

  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    const erro = sanitizarErro(e?.message ?? e, segredos);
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
        : (caminho, opcoes) => executarGhPadrao(caminho, opcoes);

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
