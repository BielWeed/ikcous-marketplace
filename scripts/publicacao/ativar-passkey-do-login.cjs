#!/usr/bin/env node
/**
 * Passkey (digital/rosto — WebAuthn) de UMA loja assinante: `--dry-run`
 * (padrão, somente leitura), `--aplicar` (grava e confere pós-voo) e
 * `--desligar` (define só `passkey_enabled=false`, preservando RP ID).
 * Nada roda ao importar.
 *
 * Molde de arquitetura e segurança:
 *  - `scripts/publicacao/ativar-google-do-login.cjs` (alvos, token por loja,
 *    snapshot completo em memória + releitura, trava `mailer_autoconfirm === false`);
 *  - `scripts/publicacao/login-da-loja.cjs` (lista fechada de chamadas, consulta
 *    `read_only` em `store_config`, idempotência e saída de "desfazer").
 * As regras puras moram em `scripts/publicacao/passkey-da-loja-regras.cjs`.
 *
 * ATENÇÃO SOBRE O CONTRATO REMOTO (NÃO CONFIRMADO AO VIVO NESTE AMBIENTE):
 * Os 4 nomes de campo em `GET`/`PATCH /v1/projects/{ref}/config/auth`
 * (`passkey_enabled`, `webauthn_rp_id`, `webauthn_rp_display_name`,
 * `webauthn_rp_origins` como lista de até 5 origens HTTPS) e o campo
 * `passkeys_enabled` em `GET https://{ref}.supabase.co/auth/v1/settings`
 * seguem a especificação desta tarefa e NÃO foram conferidos contra o OpenAPI
 * vivo nem contra um projeto Supabase real. Se o contrato remoto divergir,
 * `conferirConfig` falha fechado ANTES de qualquer PATCH.
 *
 * CHAMADAS PERMITIDAS (lista fechada `CHAMADAS_PERMITIDAS` na Management API):
 *  - GET /config/auth (auth:read)
 *  - POST /database/query com `read_only: true` e `CONSULTA_LOJA_PASSKEY`
 *    (database:write — só em ativação)
 *  - GET /api-keys (api_keys:read — só em `--aplicar`, para obter a chave
 *    pública publishable/anon usada no cabeçalho `apikey` do pós-voo; chaves
 *    secretas são mascaradas e descartadas; nunca sai do processo)
 *  - PATCH /config/auth (auth:write — SOMENTE com `--aplicar` e patch não vazio)
 * E no pós-voo (só com `--aplicar`):
 *  - GET https://{ref}.supabase.co/auth/v1/settings (sem o token da Management
 *    API; até 6 tentativas espaçadas conferindo `passkeys_enabled`).
 *
 * TRAVAS DE SEGURANÇA:
 *  - loja fora de `ALVOS` (assinantes em `scripts/frota/lojas.json`) PARA antes
 *    de ler qualquer segredo ou tocar rede;
 *  - token vem SOMENTE de `env[alvo.segredo]` (nunca por argumento CLI, nunca
 *    fallback para outra loja, nunca impresso; `::add-mask::` só em Actions);
 *  - 401/403 PARAM sem tentar outro segredo; `redirect: "error"` e 30 s;
 *  - nunca imprime corpo HTTP cru nem mensagem crua de erro;
 *  - snapshot completo em memória antes e depois do PATCH: se QUALQUER outro
 *    campo do Auth mudar, PARA com "estado do passkey DESCONHECIDO".
 *
 * Uso:
 *   node scripts/publicacao/ativar-passkey-do-login.cjs --projeto <loja>
 *   node scripts/publicacao/ativar-passkey-do-login.cjs --projeto <loja> --aplicar
 *   node scripts/publicacao/ativar-passkey-do-login.cjs --projeto <loja> --desligar --aplicar
 *
 * Testado por `tests/ci_ativar_passkey_do_login_test.ts`.
 */
const fs = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const { resolverRef } = require("./conferir-banco.cjs");
const { ALVOS, escaparDadoDeComando } = require("./medir-auth-da-loja.cjs");
const regras = require("./passkey-da-loja-regras.cjs");

const { Parada, parar } = regras;

const TEMPO_LIMITE_MS = 30_000;
const TENTATIVAS_POS_VOO = 6;
const INTERVALO_POS_VOO_MS = 2_000;

const CHAMADAS_PERMITIDAS = Object.freeze(
  new Set([
    "GET /config/auth",
    "POST /database/query",
    "GET /api-keys",
    "PATCH /config/auth",
  ]),
);

const FLAGS_PROIBIDAS_DE_SEGREDO = Object.freeze(
  new Set([
    "--token",
    "-t",
    "--access-token",
    "--supabase-access-token",
    "--secret",
    "--api-key",
    "--apikey",
    "--auth",
    "--bearer",
    "--password",
    "--senha",
  ]),
);

const RE_PUBLICAVEL = /^sb_publishable_[A-Za-z0-9_-]{8,}$/;
const RE_JWT = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/;

const objeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const texto = (v) => typeof v === "string" && v.trim() !== "";
const dormirPadrao = (ms) =>
  new Promise((resolver) => setTimeout(resolver, ms));

/**
 * Confere se a chave é estritamente PÚBLICA (`sb_publishable_...` ou JWT legado
 * com `role === "anon"`). Recusa `service_role`, `sb_secret_` ou desconhecidas.
 */
function chavePublicaValida(chave) {
  if (typeof chave !== "string") return false;
  if (RE_PUBLICAVEL.test(chave)) return true;
  const match = RE_JWT.exec(chave);
  if (!match) return false;
  try {
    const b64 = match[1].replaceAll("-", "+").replaceAll("_", "/");
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const carga = JSON.parse(
      Buffer.from(`${b64}${pad}`, "base64").toString("utf8"),
    );
    return objeto(carga) && carga.role === "anon";
  } catch {
    return false;
  }
}

/**
 * Escolhe SOMENTE uma chave pública da lista de `/v1/projects/{ref}/api-keys`.
 * Qualquer chave que não seja pública (ex.: `service_role` ou `secret`) é
 * mascarada defensivamente e descartada.
 */
function escolherChavePublica(lista, saida) {
  if (!Array.isArray(lista)) return null;
  for (const item of lista) {
    if (
      objeto(item) &&
      texto(item.api_key) &&
      !chavePublicaValida(item.api_key)
    ) {
      saida.mascarar(item.api_key);
    }
  }
  const publishable = lista.find(
    (item) =>
      objeto(item) &&
      item.type === "publishable" &&
      chavePublicaValida(item.api_key),
  );
  if (publishable) return publishable.api_key;
  const anon = lista.find(
    (item) =>
      objeto(item) &&
      item.name === "anon" &&
      item.type !== "secret" &&
      chavePublicaValida(item.api_key),
  );
  return anon ? anon.api_key : null;
}

function conferirConfig(config, saida) {
  if (!objeto(config)) parar("configuração de Auth inesperada");
  // Máscaras defensivas antes de qualquer validação ou saída.
  for (const v of [
    config.external_google_secret,
    config.smtp_pass,
    config.hook_send_email_secrets,
    config.jwt_secret,
  ]) {
    if (texto(v)) saida.mascarar(v);
  }
  return regras.conferirConfigPasskey(config);
}

/**
 * Faz o parse estrito dos argumentos de linha de comando.
 * NUNCA aceita token por argumento e NUNCA ecoa um argumento recusado.
 */
function lerArgumentos(argv = [], env = {}) {
  if (!Array.isArray(argv)) parar("argumentos inválidos");
  let projetoCli;
  let flagDryRun = false;
  let flagAplicar = false;
  let flagAtivar = false;
  let flagDesligar = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv.at(i);
    if (typeof arg !== "string") {
      parar("argumento de linha de comando inválido");
    }
    const idxIgual = arg.indexOf("=");
    const chaveLower = (
      idxIgual >= 0 ? arg.slice(0, idxIgual) : arg
    ).toLowerCase();
    if (FLAGS_PROIBIDAS_DE_SEGREDO.has(chaveLower)) {
      parar(
        "token não é aceito por argumento de linha de comando; defina a variável de ambiente da loja",
      );
    }
    if (arg === "--dry-run") {
      flagDryRun = true;
      continue;
    }
    if (arg === "--aplicar") {
      flagAplicar = true;
      continue;
    }
    if (arg === "--ativar") {
      flagAtivar = true;
      continue;
    }
    if (arg === "--desligar") {
      flagDesligar = true;
      continue;
    }
    if (arg === "--projeto") {
      if (projetoCli !== undefined) {
        parar("--projeto informado mais de uma vez");
      }
      const proximo = argv.at(i + 1);
      if (
        typeof proximo !== "string" ||
        proximo.trim() === "" ||
        proximo.startsWith("-")
      ) {
        parar("--projeto exige o nome da loja");
      }
      projetoCli = proximo;
      i++;
      continue;
    }
    if (arg.startsWith("--projeto=")) {
      if (projetoCli !== undefined) {
        parar("--projeto informado mais de uma vez");
      }
      const valor = arg.slice("--projeto=".length);
      if (valor.trim() === "" || valor.startsWith("-")) {
        parar("--projeto exige o nome da loja");
      }
      projetoCli = valor;
      continue;
    }
    parar(
      "argumento de linha de comando desconhecido (valor não impresso); use --projeto <loja> [--dry-run|--aplicar] [--desligar]",
    );
  }

  if (flagDryRun && flagAplicar) {
    parar("não combine --dry-run com --aplicar");
  }
  if (flagAtivar && flagDesligar) {
    parar("não combine --ativar com --desligar");
  }

  let acao = flagDesligar ? "desligar" : "ativar";
  const acaoEnv = env.ACAO;
  if (!flagAtivar && !flagDesligar && texto(acaoEnv)) {
    if (acaoEnv === "medir") {
      if (flagAplicar) {
        parar("ação medir não pode ser combinada com --aplicar");
      }
      acao = "medir";
    } else if (acaoEnv === "ativar") {
      acao = "ativar";
    } else if (acaoEnv === "desligar" || acaoEnv === "desativar") {
      acao = "desligar";
    } else {
      parar("ação desconhecida");
    }
  }

  return Object.freeze({
    projeto: projetoCli !== undefined ? projetoCli : env.PROJETO,
    acao,
    aplicar: flagAplicar,
  });
}

function normalizarModo(acao, aplicar) {
  if (typeof aplicar !== "boolean") {
    parar("parâmetro aplicar deve ser booleano");
  }
  if (acao === "medir") {
    if (aplicar) parar("ação medir não pode ser combinada com --aplicar");
    return { modo: "ativar", aplicarEfetivo: false };
  }
  if (acao === "ativar") {
    return { modo: "ativar", aplicarEfetivo: aplicar };
  }
  if (acao === "desligar" || acao === "desativar") {
    return { modo: "desligar", aplicarEfetivo: aplicar };
  }
  parar("ação desconhecida");
}

function linhasDeMudancas(mudancas) {
  if (mudancas.length === 0) {
    return ["mudanças planejadas: nenhuma (configuração já está igual)"];
  }
  return [
    "mudanças planejadas:",
    ...mudancas.map(
      (m) =>
        `  ${m.campo}: ${regras.formatarValorPasskey(m.antes)} -> ${regras.formatarValorPasskey(m.depois)}`,
    ),
  ];
}

function linhasDeEstadoAtual(estado) {
  return [
    `passkey_enabled: ${regras.formatarValorPasskey(estado.passkey_enabled)}`,
    `webauthn_rp_id: ${regras.formatarValorPasskey(estado.webauthn_rp_id)}`,
    `webauthn_rp_display_name: ${regras.formatarValorPasskey(estado.webauthn_rp_display_name)}`,
    `webauthn_rp_origins: ${regras.formatarValorPasskey(estado.webauthn_rp_origins)}`,
  ];
}

async function conferirPosVooSettings({
  ref,
  esperado,
  chavePublica,
  fetchImpl,
  dormirImpl,
  tentativas,
  intervaloMs,
}) {
  const url = `https://${ref}.supabase.co/auth/v1/settings`;
  const headers = {
    Accept: "application/json",
    ...(chavePublica ? { apikey: chavePublica } : {}),
  };
  let ultimoStatus = 0;
  let ultimoEstado = "nao_lido";

  for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
    try {
      const r = await fetchImpl(url, {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
      ultimoStatus = Number.isInteger(r.status) ? r.status : 0;
      if (ultimoStatus === 200) {
        const dados = JSON.parse(await r.text());
        if (regras.passkeyConfirmadoEmSettings(dados, esperado)) {
          return { confirmado: true, tentativa };
        }
        ultimoEstado =
          objeto(dados) && Object.hasOwn(dados, "passkeys_enabled")
            ? typeof dados.passkeys_enabled === "boolean"
              ? String(dados.passkeys_enabled)
              : "inesperado"
            : "ausente";
      } else {
        ultimoEstado = "http";
      }
    } catch {
      ultimoStatus = 0;
      ultimoEstado = "erro_transporte_ou_json";
    }
    if (tentativa < tentativas) {
      await dormirImpl(intervaloMs);
    }
  }

  return {
    confirmado: false,
    tentativas,
    ultimoStatus,
    ultimoEstado,
    semChavePublica: chavePublica === null,
  };
}

/** Dependências externas injetáveis; os testes nunca chamam a API real. */
async function executar({
  projeto,
  acao = "ativar",
  aplicar = false,
  env = {},
  fetchImpl,
  saida,
  dormirImpl = dormirPadrao,
  tentativasPosVoo = TENTATIVAS_POS_VOO,
  intervaloPosVooMs = INTERVALO_POS_VOO_MS,
}) {
  try {
    if (typeof projeto !== "string" || !Object.hasOwn(ALVOS, projeto)) {
      parar("projeto desconhecido");
    }
    const { modo, aplicarEfetivo } = normalizarModo(acao, aplicar);
    if (
      !Number.isInteger(tentativasPosVoo) ||
      tentativasPosVoo < 1 ||
      tentativasPosVoo > 20
    ) {
      parar("tentativasPosVoo deve ser inteiro entre 1 e 20");
    }
    if (
      !Number.isInteger(intervaloPosVooMs) ||
      intervaloPosVooMs < 0 ||
      intervaloPosVooMs > 60_000
    ) {
      parar("intervaloPosVooMs deve ser inteiro entre 0 e 60000");
    }
    if (
      env.GITHUB_ACTIONS === "true" ||
      env.EXPECTED_SHA !== undefined ||
      env.GITHUB_SHA !== undefined
    ) {
      const esperado = env.EXPECTED_SHA ?? "";
      const doRun = env.GITHUB_SHA ?? "";
      if (
        !/^[a-fA-F0-9]{40}$/.test(esperado) ||
        !/^[a-fA-F0-9]{40}$/.test(doRun) ||
        esperado.toLowerCase() !== doRun.toLowerCase()
      ) {
        parar("expected_sha completo e igual ao GITHUB_SHA é obrigatório");
      }
    }

    const alvo = Reflect.get(ALVOS, projeto);
    const token = Reflect.get(env, alvo.segredo);
    if (!texto(token)) parar(alvo.semAcesso);
    saida.mascarar(token);

    const ref = resolverRef(projeto);
    const base = `https://api.supabase.com/v1/projects/${ref}`;

    const chamarGestao = async (caminho, method = "GET", body = undefined) => {
      if (!CHAMADAS_PERMITIDAS.has(`${method} ${caminho}`)) {
        parar("chamada fora da lista fechada");
      }
      if (method === "PATCH" && !aplicarEfetivo) {
        parar("modo --dry-run nunca grava");
      }
      const r = await fetchImpl(`${base}${caminho}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
      const status = Number.isInteger(r.status) ? r.status : 0;
      if (status === 401 || status === 403) parar(alvo.semAcesso);
      const ok =
        caminho === "/database/query"
          ? status === 200 || status === 201
          : status === 200;
      if (!ok) {
        parar(
          `HTTP ${status} inesperado na Management API (corpo não impresso)`,
        );
      }
      return JSON.parse(await r.text());
    };

    const lerConfig = async () =>
      conferirConfig(await chamarGestao("/config/auth"), saida);

    const consultarLoja = async () => {
      const rows = await chamarGestao("/database/query", "POST", {
        query: regras.CONSULTA_LOJA_PASSKEY,
        read_only: true,
      });
      if (
        !Array.isArray(rows) ||
        rows.length !== 1 ||
        !objeto(rows[0]) ||
        Object.keys(rows[0]).length !== 2 ||
        !Object.hasOwn(rows[0], "dominio_publico") ||
        !Object.hasOwn(rows[0], "store_name") ||
        (rows[0].dominio_publico !== null &&
          typeof rows[0].dominio_publico !== "string") ||
        (rows[0].store_name !== null && typeof rows[0].store_name !== "string")
      ) {
        parar("resposta da consulta da loja (store_config) inesperada");
      }
      return {
        dominio: rows[0].dominio_publico,
        nomeDaLoja: rows[0].store_name,
      };
    };

    const obterChavePublica = async () => {
      try {
        const lista = await chamarGestao("/api-keys");
        return escolherChavePublica(lista, saida);
      } catch {
        // Token pode não ter `api_keys:read`: tenta /auth/v1/settings sem apikey
        // e falha fechado no pós-voo caso o gateway exija o cabeçalho.
        return null;
      }
    };

    const antes = await lerConfig();
    const dadosDaLoja = modo === "ativar" ? await consultarLoja() : null;
    const plano = regras.planejarPatchPasskey({
      config: antes,
      acao: modo,
      dominio: dadosDaLoja?.dominio ?? null,
      nomeDaLoja: dadosDaLoja?.nomeDaLoja ?? null,
    });
    const desfazer = regras.formatarDesfazer(plano.antes);

    if (!aplicarEfetivo) {
      const linhas = [
        `passkey da loja ${projeto} (modo --dry-run, ação ${modo}):`,
        ...linhasDeMudancas(plano.mudancas),
        ...desfazer.linhas,
        "outras configurações: somente leitura; nenhum PATCH enviado (use --aplicar para gravar)",
        "ok",
      ];
      for (const linha of linhas) saida.log(linha);
      saida.resumo(linhas.join("\n"));
      return 0;
    }

    // Imprime os valores anteriores ANTES de qualquer escrita: mesmo em falha
    // de rede durante o PATCH, quem opera já tem como desfazer.
    for (const linha of desfazer.linhas) saida.log(linha);
    saida.resumo(desfazer.linhas.join("\n"));

    const temPatch = Object.keys(plano.patch).length > 0;
    let atual = antes;

    if (temPatch) {
      regras.conferirPatchPasskey(
        plano.patch,
        modo,
        plano.desejado.webauthn_rp_id ?? undefined,
      );
      try {
        conferirConfig(
          await chamarGestao(
            "/config/auth",
            "PATCH",
            regras.corpoDoPatchPasskey(plano.patch),
          ),
          saida,
        );
        const depois = await lerConfig();
        for (const [chave, valor] of Object.entries(plano.patch)) {
          const lido = Reflect.get(depois, chave);
          const lidoComparavel =
            chave === "webauthn_rp_origins"
              ? regras.origensComoLista(lido)
              : lido;
          const esperado =
            chave === "webauthn_rp_origins"
              ? regras.origensComoLista(valor)
              : valor;
          if (!isDeepStrictEqual(lidoComparavel, esperado)) {
            parar("releitura não confirmou o PATCH");
          }
        }
        const restantes = (c) =>
          Object.fromEntries(
            Object.entries(c).filter(([k]) => !Object.hasOwn(plano.patch, k)),
          );
        if (!isDeepStrictEqual(restantes(antes), restantes(depois))) {
          parar("outra configuração do Auth mudou durante a operação");
        }
        atual = depois;
      } catch {
        parar(
          "conferência do PATCH não completou; estado do passkey DESCONHECIDO; rode em --dry-run antes de tentar novamente",
        );
      }
    }

    const esperadoPosVoo = modo === "ativar";
    const chavePublica = await obterChavePublica();
    const posVoo = await conferirPosVooSettings({
      ref,
      esperado: esperadoPosVoo,
      chavePublica,
      fetchImpl,
      dormirImpl,
      tentativas: tentativasPosVoo,
      intervaloMs: intervaloPosVooMs,
    });
    if (!posVoo.confirmado) {
      const dicaChave =
        posVoo.semChavePublica &&
        (posVoo.ultimoStatus === 401 || posVoo.ultimoStatus === 403)
          ? " (o gateway pediu cabeçalho apikey e o token não obteve a chave pública em /api-keys; confira o escopo api_keys:read)"
          : "";
      parar(
        `pós-voo em /auth/v1/settings não confirmou passkeys_enabled=${esperadoPosVoo} após ${posVoo.tentativas} tentativas (último status HTTP ${posVoo.ultimoStatus}, estado ${posVoo.ultimoEstado})${dicaChave}; confira o bloco desfazer impresso acima`,
      );
    }

    const estadoFinal = regras.extrairEstadoPasskey(atual);
    const linhasFinais = [
      `passkey da loja ${projeto} (ação ${modo}, aplicado):`,
      temPatch
        ? "Management API: PATCH aplicado e confirmado por releitura"
        : "Management API: nada a alterar; configuração de passkey já estava igual (nenhum PATCH enviado)",
      ...linhasDeEstadoAtual(estadoFinal),
      temPatch
        ? "outras configurações: preservadas; snapshot completo comparado em memória"
        : "outras configurações: somente leitura; nenhum PATCH enviado",
      `pós-voo /auth/v1/settings: passkeys_enabled=${esperadoPosVoo} confirmado na tentativa ${posVoo.tentativa}/${tentativasPosVoo}`,
      "ok",
    ];
    for (const linha of linhasFinais) saida.log(linha);
    saida.resumo(linhasFinais.join("\n"));
    return 0;
  } catch (erro) {
    // Só mensagens fixas nossas; transporte/JSON podem carregar segredo.
    saida.erro(
      `FALHOU: ${erro instanceof Parada ? erro.message : "operação não completou (detalhes não impressos)"}`,
    );
    return 1;
  }
}

function saidaDoProcesso(env = process.env) {
  return {
    log: (linha) => console.log(linha),
    erro: (linha) => console.error(linha),
    resumo: (markdown) => {
      const destino = env.GITHUB_STEP_SUMMARY;
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho do runner, não de entrada.
      if (destino) fs.appendFileSync(destino, `${markdown}\n`);
    },
    mascarar: (valor) => {
      // Só emite ::add-mask:: dentro do GitHub Actions (onde o runner consome
      // a linha antes do log); em terminal local nunca imprime o segredo.
      if (env.GITHUB_ACTIONS === "true") {
        process.stdout.write(`::add-mask::${escaparDadoDeComando(valor)}\n`);
      }
    },
  };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const saida = saidaDoProcesso(env);
  let args;
  try {
    args = lerArgumentos(argv, env);
  } catch (erro) {
    saida.erro(
      `FALHOU: ${erro instanceof Parada ? erro.message : "argumentos inválidos"}`,
    );
    process.exitCode = 1;
    return 1;
  }
  const codigo = await executar({
    projeto: args.projeto,
    acao: args.acao,
    aplicar: args.aplicar,
    env,
    fetchImpl: globalThis.fetch,
    saida,
  });
  process.exitCode = codigo;
  return codigo;
}

if (require.main === module) main();

module.exports = {
  executar,
  main,
  lerArgumentos,
  saidaDoProcesso,
  chavePublicaValida,
  escolherChavePublica,
  CHAMADAS_PERMITIDAS,
  TENTATIVAS_POS_VOO,
  INTERVALO_POS_VOO_MS,
};
