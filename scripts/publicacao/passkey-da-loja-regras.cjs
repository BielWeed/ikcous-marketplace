/**
 * REGRAS PURAS do Passkey (digital/rosto — WebAuthn) por loja: o que
 * `ativar-passkey-do-login.cjs` valida, planeja gravar no Supabase Auth e
 * imprime para desfazer. Nenhuma rede, nenhum segredo, nenhum efeito colateral.
 *
 * ATENÇÃO SOBRE O CONTRATO REMOTO (NÃO CONFIRMADO AO VIVO NESTE AMBIENTE):
 * Os 4 nomes de campo da Management API (`GET`/`PATCH /v1/projects/{ref}/config/auth`)
 * e o campo do pós-voo (`GET /auth/v1/settings`) seguem exatamente a especificação
 * desta tarefa e NÃO foram conferidos contra o OpenAPI vivo da Supabase nem contra
 * um projeto real (este ambiente não tem acesso à rede):
 *  - `passkey_enabled` (boolean | null)
 *  - `webauthn_rp_id` (string | null — domínio puro, em minúsculas)
 *  - `webauthn_rp_display_name` (string | null — nome da loja)
 *  - `webauthn_rp_origins` (na API: texto separado por vírgula | null; aqui a lista de até 5 origens HTTPS;
 *    ATENÇÃO: conferir no primeiro `--dry-run` real se a Management API devolve
 *    array JSON `string[]` ou string CSV como `uri_allow_list` no script do Google;
 *    se o tipo remoto divergir, `conferirConfigPasskey` falha fechado sem gravar)
 *  - Pós-voo em `GET /auth/v1/settings`: `passkeys_enabled` (boolean).
 *
 * Molde de arquitetura: `scripts/publicacao/login-da-loja-regras.cjs` e
 * `scripts/publicacao/ativar-google-do-login.cjs`.
 * Testado por `tests/ci_passkey_da_loja_regras_test.ts`.
 */
const { isDeepStrictEqual } = require("node:util");
const { Parada, parar, dominioValido } = require("./login-da-loja-regras.cjs");

/** As ÚNICAS 4 chaves que o fluxo de passkey pode ler/gravar/imprimir. */
const CAMPOS_PASSKEY = Object.freeze([
  "passkey_enabled",
  "webauthn_rp_id",
  "webauthn_rp_display_name",
  "webauthn_rp_origins",
]);

/** No modo `--desligar`, só `passkey_enabled` pode entrar no PATCH (nunca apaga RP ID). */
const CAMPOS_DESLIGAR = Object.freeze(["passkey_enabled"]);

const MAX_ORIGENS = 5;
const MAX_DISPLAY_NAME = 120;

/**
 * Consulta fixa e somente leitura (`read_only: true`) para obter o domínio
 * público declarado pela loja e o nome dela na linha única `store_config.id = 1`
 * (mesma fonte de `login-da-loja-regras.cjs` e migration 20261140). Nenhuma
 * credencial é projetada; subconsultas escalares garantem sempre 1 linha.
 */
const CONSULTA_LOJA_PASSKEY = `SELECT
  (SELECT dominio_publico FROM public.store_config WHERE id = 1) AS dominio_publico,
  (SELECT store_name FROM public.store_config WHERE id = 1) AS store_name`;

/**
 * Sufixos públicos multi-rótulo conhecidos (Public Suffix List — plataformas de
 * hospedagem e ccTLDs de 2º nível comuns). Um RP ID igual a qualquer item desta
 * lista permitiria partilhar credenciais WebAuthn entre sites de terceiros
 * (ex.: `vercel.app` puro nunca pode ser RP ID; `minhaloja.vercel.app` pode).
 */
const SUFIXOS_PUBLICOS_BLOQUEADOS = Object.freeze(
  new Set([
    // Plataformas / PaaS (PSL Private Domains)
    "vercel.app",
    "now.sh",
    "netlify.app",
    "netlify.com",
    "pages.dev",
    "workers.dev",
    "r2.dev",
    "supabase.co",
    "supabase.in",
    "supabase.net",
    "github.io",
    "gitlab.io",
    "bitbucket.io",
    "web.app",
    "firebaseapp.com",
    "appspot.com",
    "run.app",
    "herokuapp.com",
    "herokudns.com",
    "onrender.com",
    "railway.app",
    "fly.dev",
    "surge.sh",
    "glitch.me",
    "cloudfront.net",
    "amazonaws.com",
    "azurewebsites.net",
    "azurestaticapps.net",
    "ngrok.io",
    "ngrok-free.app",
    "trycloudflare.com",
    // ccTLDs de 2º nível (Brasil e principais internacionais)
    "com.br",
    "net.br",
    "org.br",
    "gov.br",
    "edu.br",
    "mil.br",
    "art.br",
    "app.br",
    "blog.br",
    "dev.br",
    "eco.br",
    "emp.br",
    "ind.br",
    "inf.br",
    "loja.br",
    "tec.br",
    "tv.br",
    "co.uk",
    "org.uk",
    "gov.uk",
    "ac.uk",
    "com.au",
    "net.au",
    "org.au",
    "co.jp",
    "ne.jp",
    "or.jp",
    "com.ar",
    "com.mx",
    "com.co",
    "com.pe",
    "com.pt",
    "co.nz",
    "com.es",
    "com.cn",
    "com.hk",
    "com.sg",
    "co.in",
    "com.tr",
  ]),
);

const SUFIXOS_LOCAIS_OU_RESERVADOS = Object.freeze([
  "localhost",
  "localdomain",
  "local",
  "internal",
  "invalid",
  "home.arpa",
]);

const objeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const textoPreenchido = (v) => typeof v === "string" && v.trim() !== "";

function temCaractereDeControle(valor) {
  for (let i = 0; i < valor.length; i++) {
    const codigo = valor.charCodeAt(i);
    if (codigo <= 0x1f || codigo === 0x7f) return true;
  }
  return false;
}

function tldValido(tld) {
  return /^[a-z]{2,63}$/.test(tld) || /^xn--[a-z0-9]{1,59}$/.test(tld);
}

function ehSufixoPublico(host) {
  return (
    typeof host === "string" &&
    SUFIXOS_PUBLICOS_BLOQUEADOS.has(host.toLowerCase())
  );
}

/**
 * Valida `store_config.dominio_publico` como WebAuthn RP ID (fail-closed):
 *  - obrigatório (sem domínio declarado, recusa);
 *  - host puro em minúsculas, sem esquema, sem porta, sem barra, sem espaço;
 *  - obedece à mesma regra do CHECK da migration 20261140 (`dominioValido`),
 *    com rótulos de 1..63 caracteres e TLD válido;
 *  - nunca IP, localhost/domínio local ou sufixo público puro (`vercel.app`,
 *    `com.br`, etc.).
 */
function validarRpId(dominio) {
  if (
    dominio === null ||
    dominio === undefined ||
    (typeof dominio === "string" && dominio.trim() === "")
  ) {
    parar(
      "store_config.dominio_publico está vazio no banco; não liga passkey sem domínio público declarado",
    );
  }
  if (typeof dominio !== "string") {
    parar(
      "store_config.dominio_publico fora do formato esperado (não impresso)",
    );
  }
  if (
    dominio !== dominio.trim() ||
    temCaractereDeControle(dominio) ||
    /[A-Z]/.test(dominio) ||
    dominio.includes("://") ||
    dominio.includes("/") ||
    dominio.includes(":") ||
    !dominioValido(dominio)
  ) {
    parar(
      "dominio_publico inválido para webauthn_rp_id (exigido host puro em minúsculas, sem esquema, sem porta e sem barra); valor não impresso",
    );
  }
  const partes = dominio.split(".");
  if (
    partes.length < 2 ||
    !partes.every((p) => p.length >= 1 && p.length <= 63) ||
    !tldValido(partes.at(-1)) ||
    /^[0-9.]+$/.test(dominio)
  ) {
    parar(
      "dominio_publico inválido para webauthn_rp_id (host completo com TLD válido é obrigatório); valor não impresso",
    );
  }
  if (
    SUFIXOS_LOCAIS_OU_RESERVADOS.some(
      (s) => dominio === s || dominio.endsWith(`.${s}`),
    )
  ) {
    parar(
      "RP ID local ou reservado (ex.: localhost) não é permitido para passkey",
    );
  }
  if (ehSufixoPublico(dominio)) {
    parar(
      "RP ID não pode ser um sufixo público puro (ex.: vercel.app ou com.br); use o endereço completo da loja",
    );
  }
  return dominio;
}

/**
 * Valida `store_config.store_name` como `webauthn_rp_display_name`.
 * Recusa vazio, caracteres de controle ou tamanho acima do limite.
 */
function validarDisplayName(nome) {
  if (!textoPreenchido(nome)) {
    parar(
      "store_config.store_name está vazio no banco; não liga passkey sem nome da loja",
    );
  }
  const limpo = nome.trim();
  if (limpo.length > MAX_DISPLAY_NAME || temCaractereDeControle(limpo)) {
    parar(
      "store_config.store_name fora do formato permitido para webauthn_rp_display_name (não impresso)",
    );
  }
  return limpo;
}

function validarUmaOrigemHttps(origem, rpId) {
  if (typeof origem !== "string" || !/^https:\/\/[a-z0-9.-]+$/.test(origem)) {
    parar(
      "origem WebAuthn inválida; use somente https://<host> em minúsculas, sem porta, caminho ou curinga",
    );
  }
  let url;
  try {
    url = new URL(origem);
  } catch {
    parar("origem WebAuthn inválida");
  }
  if (
    url.origin !== origem ||
    url.protocol !== "https:" ||
    url.port !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    parar(
      "origem WebAuthn inválida; use somente https://<host> sem porta, barra final ou caminho",
    );
  }
  const host = validarRpId(url.hostname);
  if (rpId !== undefined && host !== rpId && !host.endsWith(`.${rpId}`)) {
    parar("origem WebAuthn fora do domínio do RP ID da loja");
  }
  return origem;
}

/**
 * Monta e valida `webauthn_rp_origins` (até 5 origens HTTPS do domínio do RP ID).
 * Por padrão (sem `origens` explícitas): exatamente `["https://<rpid>"]`.
 */
function validarOrigensPasskey(rpId, origens = undefined) {
  const rpIdValido = validarRpId(rpId);
  if (origens === undefined) {
    return Object.freeze([`https://${rpIdValido}`]);
  }
  if (!Array.isArray(origens) || origens.length === 0) {
    parar("webauthn_rp_origins deve ser uma lista não vazia de origens HTTPS");
  }
  if (origens.length > MAX_ORIGENS) {
    parar(`no máximo ${MAX_ORIGENS} origens em webauthn_rp_origins`);
  }
  const validadas = [];
  for (const origem of origens) {
    validadas.push(validarUmaOrigemHttps(origem, rpIdValido));
  }
  return Object.freeze([...new Set(validadas)]);
}

/**
 * Confere que a configuração lida de `GET /v1/projects/{ref}/config/auth` expõe
 * exatamente os 4 campos esperados com os tipos esperados (fail-closed se o
 * contrato real da Management API divergir).
 */
function conferirConfigPasskey(config) {
  if (!objeto(config)) parar("configuração de Auth inesperada");
  if (!CAMPOS_PASSKEY.every((k) => Object.hasOwn(config, k))) {
    parar(
      "campos de passkey ausentes na configuração de Auth (confira os nomes na Management API antes de gravar)",
    );
  }
  if (
    config.passkey_enabled !== null &&
    typeof config.passkey_enabled !== "boolean"
  ) {
    parar("passkey_enabled em formato inesperado na configuração de Auth");
  }
  if (
    config.webauthn_rp_id !== null &&
    typeof config.webauthn_rp_id !== "string"
  ) {
    parar("webauthn_rp_id em formato inesperado na configuração de Auth");
  }
  if (
    config.webauthn_rp_display_name !== null &&
    typeof config.webauthn_rp_display_name !== "string"
  ) {
    parar(
      "webauthn_rp_display_name em formato inesperado na configuração de Auth",
    );
  }
  // A Management API grava e devolve as origens como UM TEXTO separado por vírgula
  // (https://supabase.com/docs/guides/auth/passkeys); lista de textos também é aceita na leitura.
  if (
    config.webauthn_rp_origins !== null &&
    typeof config.webauthn_rp_origins !== "string" &&
    (!Array.isArray(config.webauthn_rp_origins) ||
      !config.webauthn_rp_origins.every((v) => typeof v === "string"))
  ) {
    parar(
      "webauthn_rp_origins em formato inesperado na configuração de Auth (esperado texto separado por vírgula ou null)",
    );
  }
  return config;
}

/**
 * Origens como lista, venham como texto separado por vírgula (formato da API), lista de textos ou null.
 * Texto vazio vira null (nenhuma origem gravada).
 */
function origensComoLista(valor) {
  if (valor === null || valor === undefined) return null;
  const itens = Array.isArray(valor) ? valor : String(valor).split(",");
  const lista = itens.map((v) => String(v).trim()).filter((v) => v !== "");
  return lista.length === 0 ? null : Object.freeze(lista);
}

/** Origens no formato que a Management API grava: um texto separado por vírgula (ou null). */
function origensParaApi(lista) {
  const l = origensComoLista(lista);
  return l === null ? null : l.join(",");
}

/** Corpo do PATCH /config/auth: o plano guarda a lista; a API recebe o texto separado por vírgula. */
function corpoDoPatchPasskey(patch) {
  const corpo = { ...patch };
  if (Object.hasOwn(corpo, "webauthn_rp_origins")) {
    corpo.webauthn_rp_origins = origensParaApi(corpo.webauthn_rp_origins);
  }
  return corpo;
}

/**
 * Extrai APENAS os 4 campos de passkey da configuração lida (cópia congelada,
 * sem nenhum outro campo nem segredo) para comparação e saída de "desfazer".
 */
function extrairEstadoPasskey(config) {
  conferirConfigPasskey(config);
  return Object.freeze({
    passkey_enabled: config.passkey_enabled,
    webauthn_rp_id: config.webauthn_rp_id,
    webauthn_rp_display_name: config.webauthn_rp_display_name,
    webauthn_rp_origins: origensComoLista(config.webauthn_rp_origins),
  });
}

/**
 * Trava final antes do PATCH: só aceita chaves permitidas para a ação e valores
 * válidos (em `--desligar`, aceita somente `{ passkey_enabled: false }`).
 */
function conferirPatchPasskey(patch, acao = "ativar", rpId = undefined) {
  if (acao !== "ativar" && acao !== "desligar") {
    parar("ação desconhecida na conferência do PATCH de passkey");
  }
  const chaves = objeto(patch) ? Object.keys(patch) : [];
  if (chaves.length === 0) parar("PATCH de passkey vazio");
  const permitidos = acao === "desligar" ? CAMPOS_DESLIGAR : CAMPOS_PASSKEY;
  if (!chaves.every((k) => permitidos.includes(k))) {
    parar("PATCH fora dos campos de passkey permitidos");
  }
  if (acao === "desligar") {
    if (patch.passkey_enabled !== false) {
      parar("PATCH de --desligar deve definir somente passkey_enabled=false");
    }
    return patch;
  }
  if (
    Object.hasOwn(patch, "passkey_enabled") &&
    patch.passkey_enabled !== true
  ) {
    parar("PATCH de ativação só pode definir passkey_enabled=true");
  }
  const rpIdEfetivo = Object.hasOwn(patch, "webauthn_rp_id")
    ? validarRpId(patch.webauthn_rp_id)
    : rpId !== undefined
      ? validarRpId(rpId)
      : undefined;
  if (Object.hasOwn(patch, "webauthn_rp_display_name")) {
    validarDisplayName(patch.webauthn_rp_display_name);
  }
  if (Object.hasOwn(patch, "webauthn_rp_origins")) {
    if (rpIdEfetivo !== undefined) {
      validarOrigensPasskey(rpIdEfetivo, patch.webauthn_rp_origins);
    } else {
      if (
        !Array.isArray(patch.webauthn_rp_origins) ||
        patch.webauthn_rp_origins.length === 0 ||
        patch.webauthn_rp_origins.length > MAX_ORIGENS
      ) {
        parar("webauthn_rp_origins inválido no PATCH");
      }
      for (const origem of patch.webauthn_rp_origins) {
        validarUmaOrigemHttps(origem);
      }
    }
  }
  return patch;
}

/**
 * Planeja o PATCH idempotente e aditivo de passkey para uma loja.
 *
 * - `acao = "ativar"`:
 *   1. valida `dominio` (RP ID, sem sufixo público) e `nomeDaLoja`;
 *   2. monta `origens` (`["https://<rpid>"]` por padrão);
 *   3. exige `config.mailer_autoconfirm === false` (evita tomada de conta);
 *   4. inclui no `patch` SOMENTE os campos dos 4 que diferem do estado atual
 *      (se já está tudo igual, devolve `patch: {}` e `mudancas: []`).
 * - `acao = "desligar"`:
 *   - altera somente `passkey_enabled: false` sem apagar RP ID, display name nem
 *     origens (e devolve `patch: {}` se já estiver `false`).
 */
function planejarPatchPasskey({
  config,
  acao = "ativar",
  dominio = null,
  nomeDaLoja = null,
  origens = undefined,
}) {
  if (acao !== "ativar" && acao !== "desligar") {
    parar("ação de passkey desconhecida");
  }
  const antes = extrairEstadoPasskey(config);

  if (acao === "desligar") {
    const desejado = Object.freeze({
      ...antes,
      passkey_enabled: false,
    });
    if (antes.passkey_enabled === false) {
      return Object.freeze({
        patch: Object.freeze({}),
        mudancas: Object.freeze([]),
        antes,
        desejado,
      });
    }
    const patch = Object.freeze({ passkey_enabled: false });
    const mudancas = Object.freeze([
      Object.freeze({
        campo: "passkey_enabled",
        antes: antes.passkey_enabled,
        depois: false,
      }),
    ]);
    return Object.freeze({ patch, mudancas, antes, desejado });
  }

  // acao === "ativar"
  const rpId = validarRpId(dominio);
  const displayName = validarDisplayName(nomeDaLoja);
  const origensValidadas = validarOrigensPasskey(rpId, origens);

  // Mesmo motivo do Google OAuth (ativar-google-do-login.cjs): com a
  // confirmação de e-mail desligada (`mailer_autoconfirm !== false`), um
  // intruso pode cadastrar o e-mail de outra pessoa já confirmado e tomar a
  // conta ou vincular credenciais sem prova de posse do e-mail.
  if (config.mailer_autoconfirm !== false) {
    parar(
      config.mailer_autoconfirm === true
        ? "confirmação de e-mail desligada nesta loja (mailer_autoconfirm=true): ligar passkey sem confirmação de e-mail facilita tomada de conta com e-mail de outra pessoa. Nada foi alterado; ligue a confirmação de e-mail (Confirm email) no Auth da loja e rode de novo"
        : "confirmação de e-mail não lida nesta loja (mailer_autoconfirm ausente ou inesperado). Nada foi alterado; confira o Auth, ligue a confirmação de e-mail (Confirm email) e rode de novo",
    );
  }

  const desejado = Object.freeze({
    passkey_enabled: true,
    webauthn_rp_id: rpId,
    webauthn_rp_display_name: displayName,
    webauthn_rp_origins: origensValidadas,
  });

  const patch = {};
  const mudancas = [];
  for (const campo of CAMPOS_PASSKEY) {
    const valorAntes = Reflect.get(antes, campo);
    const valorDepois = Reflect.get(desejado, campo);
    if (!isDeepStrictEqual(valorAntes, valorDepois)) {
      Reflect.set(
        patch,
        campo,
        Array.isArray(valorDepois) ? [...valorDepois] : valorDepois,
      );
      mudancas.push(
        Object.freeze({
          campo,
          antes: valorAntes,
          depois: valorDepois,
        }),
      );
    }
  }

  if (Object.keys(patch).length > 0) {
    conferirPatchPasskey(patch, "ativar", rpId);
  }

  return Object.freeze({
    patch: Object.freeze(patch),
    mudancas: Object.freeze(mudancas),
    antes,
    desejado,
  });
}

/**
 * Limpa texto remoto para impressão em terminal/resumo: remove caracteres de
 * controle (CR/LF/NUL) e neutraliza `::` (comandos de workflow do GitHub Actions).
 */
function limparTextoImpressao(valor, maximo = 160) {
  let out = "";
  for (let i = 0; i < valor.length; i++) {
    const codigo = valor.charCodeAt(i);
    out += codigo <= 0x1f || codigo === 0x7f ? "?" : valor.charAt(i);
  }
  const semComando = out.replaceAll("::", ": :");
  return semComando.length > maximo
    ? `${semComando.slice(0, maximo)}…`
    : semComando;
}

function sanitizarValorPasskey(valor) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "boolean") return valor;
  if (typeof valor === "string") return limparTextoImpressao(valor);
  if (Array.isArray(valor)) {
    return Object.freeze(
      valor.map((item) =>
        typeof item === "string"
          ? limparTextoImpressao(item)
          : "(formato inesperado)",
      ),
    );
  }
  return "(formato inesperado)";
}

function formatarValorPasskey(valor) {
  if (valor === null || valor === undefined) return "(vazio)";
  if (typeof valor === "boolean") return String(valor);
  if (typeof valor === "string") return limparTextoImpressao(valor);
  if (Array.isArray(valor)) {
    return valor.length === 0
      ? "[]"
      : `[${valor.map((item) => limparTextoImpressao(String(item))).join(", ")}]`;
  }
  return "(formato inesperado)";
}

/**
 * Monta a saída de "desfazer" contendo APENAS os 4 campos de passkey lidos
 * antes da operação (sem nenhum segredo e sanitizada para impressão segura).
 */
function formatarDesfazer(antes) {
  const estado = extrairEstadoPasskey(antes);
  const payload = Object.freeze({
    passkey_enabled: sanitizarValorPasskey(estado.passkey_enabled),
    webauthn_rp_id: sanitizarValorPasskey(estado.webauthn_rp_id),
    webauthn_rp_display_name: sanitizarValorPasskey(
      estado.webauthn_rp_display_name,
    ),
    // Sanitiza item por item ANTES do join: o corte de 160 caracteres vale para cada origem, nunca para o texto
    // inteiro (varias origens somam mais que 160 e o desfazer colado de volta gravaria uma origem quebrada).
    webauthn_rp_origins: origensParaApi(
      estado.webauthn_rp_origins?.map((o) => limparTextoImpressao(o)) ?? null,
    ),
  });
  const linhas = Object.freeze([
    "desfazer (valores anteriores dos 4 campos de passkey, sem segredos):",
    `  antes passkey_enabled: ${formatarValorPasskey(estado.passkey_enabled)}`,
    `  antes webauthn_rp_id: ${formatarValorPasskey(estado.webauthn_rp_id)}`,
    `  antes webauthn_rp_display_name: ${formatarValorPasskey(estado.webauthn_rp_display_name)}`,
    `  antes webauthn_rp_origins: ${formatarValorPasskey(estado.webauthn_rp_origins)}`,
    `  payload PATCH /config/auth: ${JSON.stringify(payload)}`,
  ]);
  return Object.freeze({ payload, linhas });
}

/**
 * Confere o pós-voo em `GET https://<ref>.supabase.co/auth/v1/settings`.
 * ATENÇÃO: usa o nome `passkeys_enabled` (plural) especificado na tarefa;
 * não confirmado ao vivo neste ambiente sem rede.
 */
function passkeyConfirmadoEmSettings(settings, esperado) {
  if (typeof esperado !== "boolean") {
    parar("estado esperado do pós-voo deve ser booleano");
  }
  return objeto(settings) && settings.passkeys_enabled === esperado;
}

module.exports = {
  Parada,
  parar,
  CAMPOS_PASSKEY,
  CAMPOS_DESLIGAR,
  MAX_ORIGENS,
  MAX_DISPLAY_NAME,
  CONSULTA_LOJA_PASSKEY,
  SUFIXOS_PUBLICOS_BLOQUEADOS,
  SUFIXOS_LOCAIS_OU_RESERVADOS,
  ehSufixoPublico,
  validarRpId,
  validarDisplayName,
  validarOrigensPasskey,
  conferirConfigPasskey,
  extrairEstadoPasskey,
  origensComoLista,
  origensParaApi,
  corpoDoPatchPasskey,
  conferirPatchPasskey,
  planejarPatchPasskey,
  limparTextoImpressao,
  formatarValorPasskey,
  formatarDesfazer,
  passkeyConfirmadoEmSettings,
};
