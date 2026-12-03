#!/usr/bin/env node
/* eslint-disable security/detect-object-injection -- leituras usam mapas fechados, Reflect.get sobre chaves validadas por RE_SEGREDO e descarte imediato de payloads da Management API. */
/**
 * Checagem em lote do hook `auth-send-email` na frota via Supabase
 * Management API (somente leitura, sem efeitos colaterais no import).
 *
 * Reaproveita:
 *  - `scripts/frota/lojas.cjs` (`assinantes(carregarLojas())`, `RE_REF`, `RE_SEGREDO`)
 *  - `scripts/publicacao/login-da-loja-regras.cjs` (`CONSULTA_GMAIL`)
 *
 * Segurança e escala:
 *  - Token resolvido exclusivamente por `env[loja.segredoDoToken]` (sem fallback
 *    cruzado); 401/403 falham fechado em `SEM_ACESSO` sem retry.
 *  - Concorrência limitada (`CONCORRENCIA_EMAIL_HOOK = 6`), `redirect: "error"`,
 *    timeout via `AbortController` + `clearTimeout`, retry apenas em rede /
 *    timeout / 5xx / 429 (com `Retry-After` sanitizado).
 *  - `GET /secrets` roda apenas quando `hook_send_email_enabled === true &&
 *    gmail_cadastrado === false`, descartando `.value` imediatamente.
 *  - Nunca imprime corpo cru, `smtp_pass`, `hook_send_email_secrets`, valores
 *    de secrets nem tokens.
 */

import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const {
  RE_REF,
  RE_SEGREDO,
  assinantes,
  carregarLojas,
  textoSeguro,
} = require("./lojas.cjs");
const { CONSULTA_GMAIL } = require("../publicacao/login-da-loja-regras.cjs");

export const API_BASE = "https://api.supabase.com";
export const CONCORRENCIA_EMAIL_HOOK = 6;
export const TIMEOUT_EMAIL_HOOK_MS = 15_000;
export const ESPERAS_EMAIL_HOOK_MS = Object.freeze([1000, 3000]);
const MAX_RETRY_AFTER_MS = 30_000;
const MAX_RETRY_AFTER = 64;
const MAX_RETRY_AFTER_BRUTO = 256;
const RE_RETRY_AFTER = /^[\x20-\x7e]+$/;
const RE_DATA_HTTP =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export const ALERTAS_EMAIL_HOOK = Object.freeze({
  GMAIL_SALVO_HOOK_DESLIGADO: "GMAIL_SALVO_HOOK_DESLIGADO",
  HOOK_LIGADO_SEM_REMETENTE: "HOOK_LIGADO_SEM_REMETENTE",
  AUTH_SEND_EMAIL_INVALIDA: "AUTH_SEND_EMAIL_INVALIDA",
});

const esperarDeVerdade = (ms) => new Promise((r) => setTimeout(r, ms));
const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function nomeSeguroErro(erro) {
  const nome = erro && typeof erro.name === "string" ? erro.name : "";
  return /^[A-Za-z]{1,40}$/.test(nome) ? nome : "Error";
}

export function sanitizarRetryAfter(valor) {
  if (typeof valor !== "string" || valor.length > MAX_RETRY_AFTER_BRUTO) {
    return null;
  }
  if (!RE_RETRY_AFTER.test(valor)) return null;
  const aparado = valor.trim();
  if (aparado.length === 0 || aparado.length > MAX_RETRY_AFTER) return null;
  return aparado;
}

function calcularEsperaRetryMs(retryAfterBruto, esperaPadraoMs, agoraMs) {
  const limpo = sanitizarRetryAfter(retryAfterBruto);
  if (limpo !== null) {
    if (/^\d+$/.test(limpo)) {
      return Math.min(Number(limpo) * 1000, MAX_RETRY_AFTER_MS);
    }
    if (RE_DATA_HTTP.test(limpo)) {
      const timestamp = Date.parse(limpo);
      if (Number.isFinite(timestamp) && timestamp > agoraMs) {
        return Math.min(timestamp - agoraMs, MAX_RETRY_AFTER_MS);
      }
    }
  }
  return esperaPadraoMs;
}

async function emLotes(itens, concorrencia, fn) {
  if (itens.length === 0) return [];
  const limite =
    Number.isInteger(concorrencia) && concorrencia >= 1
      ? concorrencia
      : CONCORRENCIA_EMAIL_HOOK;
  const resultados = new Array(itens.length);
  let proximo = 0;
  const trabalhadores = Math.min(limite, itens.length);
  const trabalhador = async () => {
    while (proximo < itens.length) {
      const i = proximo++;
      resultados[i] = await fn(itens[i], i);
    }
  };
  await Promise.all(Array.from({ length: trabalhadores }, trabalhador));
  return resultados;
}

async function fetchComTimeout(fetchImpl, url, init, timeoutMs) {
  const controle = new AbortController();
  let timer;
  const estouro = new Promise((_, rejeitar) => {
    timer = setTimeout(() => {
      controle.abort();
      const err = new Error("tempo esgotado");
      err.name = "TimeoutError";
      rejeitar(err);
    }, timeoutMs);
  });
  try {
    const resp = await Promise.race([
      fetchImpl(url, { ...init, signal: controle.signal }),
      estouro,
    ]);
    const texto = await Promise.race([resp.text(), estouro]);
    return { resp, texto };
  } finally {
    clearTimeout(timer);
  }
}

async function chamarManagementApi({
  ref,
  caminho,
  method = "GET",
  corpo = undefined,
  token,
  segredo,
  fetchImpl,
  timeoutMs,
  esperas,
  esperar,
  agora,
}) {
  if (!RE_REF.test(ref)) {
    return {
      ok: false,
      tipo: "LEITURA_FALHOU",
      motivo: "ref Supabase inválido (não impresso)",
    };
  }
  const url = `${API_BASE}/v1/projects/${ref}${caminho}`;
  const initBase = {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(corpo === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
    redirect: "error",
  };

  for (let tentativa = 0; ; tentativa++) {
    let resultado;
    try {
      resultado = await fetchComTimeout(fetchImpl, url, initBase, timeoutMs);
    } catch (erro) {
      if (tentativa < esperas.length) {
        await esperar(esperas[tentativa]);
        continue;
      }
      return {
        ok: false,
        tipo: "LEITURA_FALHOU",
        motivo: `${method} ${caminho} falhou (${nomeSeguroErro(erro)})`,
      };
    }

    const { resp, texto } = resultado;
    const status = Number.isInteger(resp?.status) ? resp.status : 0;
    if (status === 401 || status === 403) {
      return {
        ok: false,
        tipo: "SEM_ACESSO",
        motivo: `${method} ${caminho} recusado (HTTP ${status}) com ${segredo}`,
      };
    }

    if (status === 429 || (status >= 500 && status <= 599)) {
      if (tentativa < esperas.length) {
        const headerRetry =
          typeof resp?.headers?.get === "function"
            ? resp.headers.get("retry-after")
            : null;
        const esperaMs = calcularEsperaRetryMs(
          headerRetry,
          esperas[tentativa],
          agora(),
        );
        await esperar(esperaMs);
        continue;
      }
      return {
        ok: false,
        tipo: "LEITURA_FALHOU",
        motivo: `${method} ${caminho} respondeu HTTP ${status} (corpo não impresso)`,
      };
    }

    const statusEsperado =
      method === "POST" ? status === 200 || status === 201 : status === 200;
    if (!statusEsperado) {
      return {
        ok: false,
        tipo: "LEITURA_FALHOU",
        motivo: `${method} ${caminho} respondeu HTTP ${status} inesperado (corpo não impresso)`,
      };
    }

    let dados;
    try {
      dados = JSON.parse(texto);
    } catch {
      return {
        ok: false,
        tipo: "LEITURA_FALHOU",
        motivo: `${method} ${caminho} retornou JSON inválido (corpo não impresso)`,
      };
    }

    return { ok: true, dados };
  }
}

function falhaDaLoja(base, estado, erro) {
  return {
    ...base,
    estado,
    ok: false,
    hookEnabled: null,
    gmailCadastrado: null,
    temSmtpUser: null,
    temSmtpPassword: null,
    funcao: null,
    alertas: [],
    erro,
  };
}

export async function conferirEmailHookDaLoja(loja, opcoes = {}) {
  const {
    env = {},
    refsIgnorados = new Set(),
    fetchImpl = globalThis.fetch,
    esperar = esperarDeVerdade,
    timeoutMs = TIMEOUT_EMAIL_HOOK_MS,
    esperasDeNovaTentativaMs = ESPERAS_EMAIL_HOOK_MS,
    agora = () => Date.now(),
  } = opcoes;

  const projeto = textoSeguro(loja?.projeto ?? "desconhecida", 40);
  const apelido =
    typeof loja?.apelido === "string" && loja.apelido.trim() !== ""
      ? loja.apelido.trim()
      : projeto;
  const refBruto = typeof loja?.ref === "string" ? loja.ref : "";
  const segredoBruto =
    typeof loja?.segredoDoToken === "string" ? loja.segredoDoToken : "";
  const segredoNome = RE_SEGREDO.test(segredoBruto)
    ? segredoBruto
    : "(inválido)";

  if (!RE_REF.test(refBruto)) {
    return falhaDaLoja(
      { projeto, apelido, ref: "(ref inválido)", segredoDoToken: segredoNome },
      "LEITURA_FALHOU",
      "ref Supabase inválido (não impresso)",
    );
  }

  const base = {
    projeto,
    apelido,
    ref: refBruto,
    segredoDoToken: segredoNome,
  };

  if (refsIgnorados.has(refBruto)) {
    return {
      ...base,
      estado: "IGNORADA_FORA_DO_AR",
      ok: true,
      hookEnabled: null,
      gmailCadastrado: null,
      temSmtpUser: null,
      temSmtpPassword: null,
      funcao: null,
      alertas: [],
      erro: null,
    };
  }

  if (!RE_SEGREDO.test(segredoBruto)) {
    return falhaDaLoja(
      base,
      "SEM_TOKEN",
      "nome do segredo da loja ausente ou inválido",
    );
  }

  const token =
    env && typeof env === "object" ? Reflect.get(env, segredoBruto) : undefined;
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 4096 ||
    !/^[\x21-\x7e]+$/.test(token)
  ) {
    return falhaDaLoja(
      base,
      "SEM_TOKEN",
      `segredo ${segredoBruto} ausente ou fora do formato esperado no ambiente`,
    );
  }

  const chamar = (caminho, method = "GET", corpo = undefined) =>
    chamarManagementApi({
      ref: refBruto,
      caminho,
      method,
      corpo,
      token,
      segredo: segredoBruto,
      fetchImpl,
      timeoutMs,
      esperas: esperasDeNovaTentativaMs,
      esperar,
      agora,
    });

  // 1) GET /v1/projects/{ref}/config/auth -> hook_send_email_enabled, uri e secrets (só presença)
  const respConfig = await chamar("/config/auth");
  if (!respConfig.ok) {
    return falhaDaLoja(base, respConfig.tipo, respConfig.motivo);
  }
  const config = respConfig.dados;
  if (
    !ehObjeto(config) ||
    (typeof config.hook_send_email_enabled !== "boolean" &&
      config.hook_send_email_enabled !== null) ||
    (config.hook_send_email_uri !== undefined &&
      config.hook_send_email_uri !== null &&
      typeof config.hook_send_email_uri !== "string") ||
    (config.hook_send_email_secrets !== undefined &&
      config.hook_send_email_secrets !== null &&
      typeof config.hook_send_email_secrets !== "string")
  ) {
    return falhaDaLoja(
      base,
      "LEITURA_FALHOU",
      "GET /config/auth retornou formato inesperado para campos do hook",
    );
  }
  const hookEnabled = config.hook_send_email_enabled;
  const uriEsperada = `https://${refBruto}.supabase.co/functions/v1/auth-send-email`;
  const hookUriValida = config.hook_send_email_uri === uriEsperada;
  const hookSecretPresente =
    typeof config.hook_send_email_secrets === "string" &&
    config.hook_send_email_secrets.trim() !== "";

  // 2) GET /v1/projects/{ref}/functions -> `auth-send-email`
  const respFuncs = await chamar("/functions");
  if (!respFuncs.ok) {
    return falhaDaLoja(base, respFuncs.tipo, respFuncs.motivo);
  }
  if (!Array.isArray(respFuncs.dados) || !respFuncs.dados.every(ehObjeto)) {
    return falhaDaLoja(
      base,
      "LEITURA_FALHOU",
      "GET /functions retornou formato inesperado (corpo não impresso)",
    );
  }
  const fnEncontrada = respFuncs.dados.find(
    (f) => f.slug === "auth-send-email",
  );
  const funcao = fnEncontrada
    ? {
        encontrada: true,
        status:
          typeof fnEncontrada.status === "string"
            ? textoSeguro(fnEncontrada.status, 40)
            : null,
        verifyJwt:
          fnEncontrada.verify_jwt === true || fnEncontrada.verify_jwt === false
            ? fnEncontrada.verify_jwt
            : null,
      }
    : { encontrada: false, status: null, verifyJwt: null };

  // 3) POST /v1/projects/{ref}/database/query/read-only (CONSULTA_GMAIL)
  const respQuery = await chamar("/database/query/read-only", "POST", {
    query: CONSULTA_GMAIL,
  });
  if (!respQuery.ok) {
    return falhaDaLoja(base, respQuery.tipo, respQuery.motivo);
  }
  const rows = respQuery.dados;
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !ehObjeto(rows[0]) ||
    typeof rows[0].gmail_cadastrado !== "boolean"
  ) {
    return falhaDaLoja(
      base,
      "LEITURA_FALHOU",
      "POST /database/query/read-only retornou formato inesperado para gmail_cadastrado",
    );
  }
  const gmailCadastrado = rows[0].gmail_cadastrado;

  // 4) GET /v1/projects/{ref}/secrets -> só quando hook ligado e sem Gmail
  let temSmtpUser = null;
  let temSmtpPassword = null;
  if (hookEnabled === true && gmailCadastrado === false) {
    const respSecrets = await chamar("/secrets");
    if (!respSecrets.ok) {
      return falhaDaLoja(base, respSecrets.tipo, respSecrets.motivo);
    }
    if (
      !Array.isArray(respSecrets.dados) ||
      !respSecrets.dados.every((s) => ehObjeto(s) && typeof s.name === "string")
    ) {
      return falhaDaLoja(
        base,
        "LEITURA_FALHOU",
        "GET /secrets retornou formato inesperado (corpo não impresso)",
      );
    }
    temSmtpUser = respSecrets.dados.some((s) => s.name === "SMTP_USER");
    temSmtpPassword = respSecrets.dados.some((s) => s.name === "SMTP_PASSWORD");
  }

  const alertas = [];
  if (gmailCadastrado === true && hookEnabled !== true) {
    alertas.push({
      codigo: ALERTAS_EMAIL_HOOK.GMAIL_SALVO_HOOK_DESLIGADO,
      motivo:
        "Gmail salvo em app_settings.email_da_loja, mas hook_send_email_enabled não está ligado no Auth",
    });
  }
  const temSmtpAmbiente = temSmtpUser === true && temSmtpPassword === true;
  if (hookEnabled === true && gmailCadastrado === false && !temSmtpAmbiente) {
    const faltando = [
      ...(temSmtpUser ? [] : ["SMTP_USER"]),
      ...(temSmtpPassword ? [] : ["SMTP_PASSWORD"]),
    ];
    alertas.push({
      codigo: ALERTAS_EMAIL_HOOK.HOOK_LIGADO_SEM_REMETENTE,
      motivo: `Send Email Hook ligado sem Gmail salvo no painel e sem ${faltando.join(" e ")} nos secrets`,
    });
  }
  const motivosFnInvalida = [];
  if (!funcao.encontrada) {
    motivosFnInvalida.push("função auth-send-email ausente no projeto");
  } else {
    if (funcao.status !== "ACTIVE") {
      motivosFnInvalida.push(
        `função auth-send-email com status ${funcao.status ?? "ausente"} (esperado ACTIVE)`,
      );
    }
    if (funcao.verifyJwt !== false) {
      motivosFnInvalida.push(
        `função auth-send-email com verify_jwt=${String(funcao.verifyJwt)} (esperado false)`,
      );
    }
  }
  if (hookEnabled === true) {
    if (!hookUriValida) {
      motivosFnInvalida.push(
        "hook_send_email_uri ausente ou diferente da função auth-send-email desta loja",
      );
    }
    if (!hookSecretPresente) {
      motivosFnInvalida.push(
        "hook_send_email_secrets ausente no Auth com o hook ligado",
      );
    }
  }
  if (motivosFnInvalida.length > 0) {
    alertas.push({
      codigo: ALERTAS_EMAIL_HOOK.AUTH_SEND_EMAIL_INVALIDA,
      motivo: motivosFnInvalida.join("; "),
    });
  }

  const ok = alertas.length === 0;
  return {
    ...base,
    estado: ok ? "OK" : "ALERTA",
    ok,
    hookEnabled,
    gmailCadastrado,
    temSmtpUser,
    temSmtpPassword,
    funcao,
    alertas,
    erro: null,
  };
}

const celula = (s) =>
  String(s ?? "")
    .replaceAll("|", "\\|")
    .replaceAll("\r", " ")
    .replaceAll("\n", " ")
    .replaceAll("::", ": :");

export function montarRelatorioEmailHook(resultado) {
  const linhas = ["## Hook auth-send-email da frota", ""];
  linhas.push(
    `**Resultado email-hook: ${resultado.ok ? "OK" : "FALHOU"}** ` +
      `(${resultado.okCount} OK, ${resultado.ignoradasCount} fora do ar ignorada(s), ` +
      `${resultado.comAlertaCount} com alerta, ${resultado.comFalhaDeLeituraCount} falha(s) de leitura).`,
    "",
  );
  if (resultado.totalLojas === 0) {
    linhas.push("- Nenhuma loja assinante informada (falha fechada).", "");
    return linhas.join("\n");
  }
  linhas.push(
    "| Loja | Ref | Estado | Hook | Gmail | SMTP env | auth-send-email | Detalhe |",
  );
  linhas.push("|---|---|---|---|---|---|---|---|");
  for (const r of resultado.resultados) {
    const hookTxt = r.hookEnabled === null ? "-" : String(r.hookEnabled);
    const gmailTxt =
      r.gmailCadastrado === null ? "-" : String(r.gmailCadastrado);
    const smtpTxt =
      r.temSmtpUser === null && r.temSmtpPassword === null
        ? "-"
        : `user=${String(r.temSmtpUser)}/pass=${String(r.temSmtpPassword)}`;
    const fnTxt = !r.funcao
      ? "-"
      : !r.funcao.encontrada
        ? "ausente"
        : `${r.funcao.status ?? "?"} / jwt=${String(r.funcao.verifyJwt)}`;
    const detalhe = r.erro
      ? r.erro
      : r.alertas.length > 0
        ? r.alertas.map((a) => `${a.codigo}: ${a.motivo}`).join("; ")
        : r.estado === "IGNORADA_FORA_DO_AR"
          ? "ignorada (loja fora do ar)"
          : "ok";
    linhas.push(
      `| ${celula(r.projeto)} | ${celula(r.ref)} | ${r.estado} | ${celula(hookTxt)} | ${celula(gmailTxt)} | ${celula(smtpTxt)} | ${celula(fnTxt)} | ${celula(detalhe)} |`,
    );
  }
  linhas.push("");
  return linhas.join("\n");
}

export async function conferirEmailHookDaFrota(opcoes = {}) {
  const {
    env = process.env,
    lojas = null,
    refsIgnorados = new Set(),
    fetchImpl = globalThis.fetch,
    esperar = esperarDeVerdade,
    timeoutMs = TIMEOUT_EMAIL_HOOK_MS,
    concorrencia = CONCORRENCIA_EMAIL_HOOK,
    esperasDeNovaTentativaMs = ESPERAS_EMAIL_HOOK_MS,
    agora = () => Date.now(),
  } = opcoes;

  const listaLojas = Array.isArray(lojas) ? lojas : assinantes(carregarLojas());
  const ignoradosSet =
    refsIgnorados instanceof Set ? refsIgnorados : new Set(refsIgnorados);

  const resultados = await emLotes(listaLojas, concorrencia, (loja) =>
    conferirEmailHookDaLoja(loja, {
      env,
      refsIgnorados: ignoradosSet,
      fetchImpl,
      esperar,
      timeoutMs,
      esperasDeNovaTentativaMs,
      agora,
    }),
  );

  const ok = resultados.length > 0 && resultados.every((r) => r.ok === true);
  const okCount = resultados.filter((r) => r.estado === "OK").length;
  const ignoradasCount = resultados.filter(
    (r) => r.estado === "IGNORADA_FORA_DO_AR",
  ).length;
  const comAlertaCount = resultados.filter((r) => r.estado === "ALERTA").length;
  const comFalhaDeLeituraCount = resultados.filter(
    (r) =>
      r.estado === "SEM_TOKEN" ||
      r.estado === "SEM_ACESSO" ||
      r.estado === "LEITURA_FALHOU",
  ).length;

  const resumo = {
    ok,
    totalLojas: resultados.length,
    okCount,
    ignoradasCount,
    comAlertaCount,
    comFalhaDeLeituraCount,
    resultados,
  };
  return {
    ...resumo,
    relatorio: montarRelatorioEmailHook(resumo),
  };
}

const USO = "Uso: node scripts/frota/conferir-email-hook.mjs";

function lerArgumentos(argv) {
  const lista = Array.isArray(argv) ? argv : [];
  for (const a of lista) {
    if (a === "--help" || a === "-h") {
      throw new Error("ajuda solicitada");
    }
    throw new Error(`argumento desconhecido: ${textoSeguro(a, 40)}`);
  }
}

export async function main(
  argv = process.argv.slice(2),
  env = process.env,
  deps = {},
) {
  try {
    lerArgumentos(argv);
  } catch (e) {
    console.error(`${e.message}\n${USO}`);
    return 2;
  }
  const resultado = await conferirEmailHookDaFrota({
    env,
    ...(deps.lojas ? { lojas: deps.lojas } : {}),
    ...(deps.refsIgnorados ? { refsIgnorados: deps.refsIgnorados } : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    ...(deps.esperar ? { esperar: deps.esperar } : {}),
    ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}),
  });
  console.log(resultado.relatorio);
  if (env?.GITHUB_STEP_SUMMARY) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho do runner do GitHub Actions
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${resultado.relatorio}\n`);
  }
  return resultado.ok ? 0 : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then(
    (codigo) => {
      process.exitCode = codigo;
    },
    (e) => {
      console.error(`erro inesperado: ${nomeSeguroErro(e)}`);
      process.exitCode = 2;
    },
  );
}
