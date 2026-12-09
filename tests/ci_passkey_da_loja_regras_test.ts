// @ts-nocheck
/* eslint-disable security/detect-non-literal-require -- importa só o módulo local constante sob teste. */
/* eslint-disable security/detect-object-injection -- chaves e cenários fixos locais do teste. */
/**
 * Regras puras do passkey (digital/rosto — WebAuthn) por loja
 * (`scripts/publicacao/passkey-da-loja-regras.cjs`). Nenhuma rede aqui.
 */
import { createRequire } from "node:module";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const r = require(join(RAIZ, "scripts/publicacao/passkey-da-loja-regras.cjs"));

const DOMINIO_VERCEL = "minhaloja.vercel.app";
const DOMINIO_PROPRIO = "loja.exemplo.com.br";
const NOME_LOJA = "Savy Modas";
const SEGREDO_SMTP = "senha-smtp-ficticia-9988";
const SEGREDO_GOOGLE = "segredo-google-ficticio-7766";
const SEGREDO_HOOK = "segredo-hook-ficticio-5544";

const configBase = (extra = {}) => ({
  passkey_enabled: false,
  webauthn_rp_id: null,
  webauthn_rp_display_name: null,
  webauthn_rp_origins: null,
  mailer_autoconfirm: false,
  external_google_enabled: true,
  external_google_secret: SEGREDO_GOOGLE,
  smtp_pass: SEGREDO_SMTP,
  hook_send_email_secrets: SEGREDO_HOOK,
  site_url: `https://${DOMINIO_VERCEL}`,
  uri_allow_list: `https://${DOMINIO_VERCEL}/**`,
  ...extra,
});

const pararCom = (fn, trecho) => {
  const erro = assertThrows(fn);
  assert(erro instanceof r.Parada, `esperava Parada, veio ${erro}`);
  if (trecho) assertStringIncludes(erro.message, trecho);
  return erro;
};

// ---------------------------------------------------------------------------
// Contratos e constantes
// ---------------------------------------------------------------------------
Deno.test("CAMPOS_PASSKEY e CAMPOS_DESLIGAR são exatos e imutáveis", () => {
  assertEquals(
    [...r.CAMPOS_PASSKEY],
    [
      "passkey_enabled",
      "webauthn_rp_id",
      "webauthn_rp_display_name",
      "webauthn_rp_origins",
    ],
  );
  assertEquals([...r.CAMPOS_DESLIGAR], ["passkey_enabled"]);
  assert(Object.isFrozen(r.CAMPOS_PASSKEY));
  assert(Object.isFrozen(r.CAMPOS_DESLIGAR));
  assertEquals(r.MAX_ORIGENS, 5);
});

Deno.test("CONSULTA_LOJA_PASSKEY lê só dominio_publico e store_name de store_config id=1", () => {
  const sql = r.CONSULTA_LOJA_PASSKEY;
  assertStringIncludes(sql, "dominio_publico");
  assertStringIncludes(sql, "store_name");
  assertStringIncludes(sql, "public.store_config");
  assertStringIncludes(sql, "id = 1");
  assert(!/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i.test(sql));
  assert(!sql.includes("*"));
});

// ---------------------------------------------------------------------------
// Regra 1 e Regra 2 — validarRpId
// ---------------------------------------------------------------------------
Deno.test("validarRpId aceita domínios completos válidos de loja", () => {
  for (const d of [
    DOMINIO_VERCEL,
    DOMINIO_PROPRIO,
    "savy.com.br",
    "sub.minhaloja.vercel.app",
    "loja-01.exemplo.store",
    "loja.xn--p1ai",
  ]) {
    assertEquals(r.validarRpId(d), d);
  }
});

Deno.test("validarRpId recusa dominio_publico ausente ou vazio", () => {
  for (const vazio of [null, undefined, "", "   "]) {
    pararCom(() => r.validarRpId(vazio), "dominio_publico está vazio");
  }
  pararCom(() => r.validarRpId(123), "fora do formato");
});

Deno.test("validarRpId recusa esquema, porta, barra, maiúsculas, espaço e controle", () => {
  const invalidos = [
    `https://${DOMINIO_VERCEL}`,
    `http://${DOMINIO_VERCEL}`,
    `${DOMINIO_VERCEL}:443`,
    `${DOMINIO_VERCEL}/`,
    `${DOMINIO_VERCEL}/login`,
    "MinhaLoja.vercel.app",
    ` ${DOMINIO_VERCEL}`,
    `${DOMINIO_VERCEL} `,
    `${DOMINIO_VERCEL}\n`,
    `.${DOMINIO_VERCEL}`,
    `${DOMINIO_VERCEL}.`,
    "minha..loja.com.br",
    "-loja.com.br",
    "loja-.com.br",
    `${"a".repeat(64)}.com.br`,
    `${"a.".repeat(130)}com`,
    "loja.123",
  ];
  for (const invalido of invalidos) {
    const erro = pararCom(() => r.validarRpId(invalido));
    assert(
      !erro.message.includes(invalido),
      `valor inválido não pode ser ecoado: ${invalido}`,
    );
  }
});

Deno.test("validarRpId recusa sufixo público puro (vercel.app, com.br, co.uk, etc.)", () => {
  for (const sufixo of [
    "vercel.app",
    "com.br",
    "net.br",
    "org.br",
    "gov.br",
    "co.uk",
    "supabase.co",
    "netlify.app",
    "pages.dev",
    "github.io",
    "herokuapp.com",
    "web.app",
    "firebaseapp.com",
    "amazonaws.com",
  ]) {
    assertEquals(r.ehSufixoPublico(sufixo), true);
    pararCom(() => r.validarRpId(sufixo), "sufixo público puro");
  }
  assertEquals(r.ehSufixoPublico(DOMINIO_VERCEL), false);
});

Deno.test("validarRpId recusa localhost, sufixos locais/reservados e IPs", () => {
  for (const proibido of [
    "localhost",
    "loja.localhost",
    "loja.local",
    "loja.localdomain",
    "loja.internal",
    "loja.invalid",
    "loja.home.arpa",
    "127.0.0.1",
    "192.168.1.10",
    "minhaloja",
  ]) {
    pararCom(() => r.validarRpId(proibido));
  }
});

// ---------------------------------------------------------------------------
// validarDisplayName
// ---------------------------------------------------------------------------
Deno.test("validarDisplayName apara espaços externos e recusa vazio, controle ou gigante", () => {
  assertEquals(r.validarDisplayName("  Savy Modas  "), "Savy Modas");
  assertEquals(
    r.validarDisplayName("Café & Cia - Loja 1"),
    "Café & Cia - Loja 1",
  );
  for (const ruim of [
    null,
    undefined,
    "",
    "   ",
    123,
    "Loja\nQuebrada",
    "Loja\rQuebrada",
    "Loja\u0000Nula",
    "A".repeat(r.MAX_DISPLAY_NAME + 1),
  ]) {
    pararCom(() => r.validarDisplayName(ruim));
  }
});

// ---------------------------------------------------------------------------
// Regra 3 — validarOrigensPasskey
// ---------------------------------------------------------------------------
Deno.test("validarOrigensPasskey devolve exatamente https://<rpid> por padrão", () => {
  const origens = r.validarOrigensPasskey(DOMINIO_VERCEL);
  assertEquals([...origens], [`https://${DOMINIO_VERCEL}`]);
  assert(Object.isFrozen(origens));
});

Deno.test("validarOrigensPasskey aceita até 5 origens HTTPS do mesmo domínio do RP ID e deduplica", () => {
  const lista = [
    `https://${DOMINIO_PROPRIO}`,
    `https://checkout.${DOMINIO_PROPRIO}`,
    `https://app.${DOMINIO_PROPRIO}`,
    `https://${DOMINIO_PROPRIO}`,
  ];
  assertEquals(
    [...r.validarOrigensPasskey(DOMINIO_PROPRIO, lista)],
    [
      `https://${DOMINIO_PROPRIO}`,
      `https://checkout.${DOMINIO_PROPRIO}`,
      `https://app.${DOMINIO_PROPRIO}`,
    ],
  );

  const cinco = [
    `https://${DOMINIO_PROPRIO}`,
    `https://a.${DOMINIO_PROPRIO}`,
    `https://b.${DOMINIO_PROPRIO}`,
    `https://c.${DOMINIO_PROPRIO}`,
    `https://d.${DOMINIO_PROPRIO}`,
  ];
  assertEquals(r.validarOrigensPasskey(DOMINIO_PROPRIO, cinco).length, 5);
});

Deno.test("validarOrigensPasskey recusa >5, vazia, http, porta, barra, curinga ou outro domínio", () => {
  const seis = [
    `https://${DOMINIO_PROPRIO}`,
    `https://a.${DOMINIO_PROPRIO}`,
    `https://b.${DOMINIO_PROPRIO}`,
    `https://c.${DOMINIO_PROPRIO}`,
    `https://d.${DOMINIO_PROPRIO}`,
    `https://e.${DOMINIO_PROPRIO}`,
  ];
  pararCom(() => r.validarOrigensPasskey(DOMINIO_PROPRIO, seis), "no máximo 5");
  pararCom(() => r.validarOrigensPasskey(DOMINIO_PROPRIO, []));
  pararCom(() =>
    r.validarOrigensPasskey(DOMINIO_PROPRIO, "https://loja.exemplo.com.br"),
  );

  for (const ruim of [
    `http://${DOMINIO_VERCEL}`,
    `https://${DOMINIO_VERCEL}:443`,
    `https://${DOMINIO_VERCEL}/`,
    `https://${DOMINIO_VERCEL}/login`,
    `https://${DOMINIO_VERCEL}?a=1`,
    `https://${DOMINIO_VERCEL}#x`,
    `https://*.${DOMINIO_VERCEL}`,
    "https://MinhaLoja.vercel.app",
    "https://outraloja.vercel.app",
    "https://evilminhaloja.vercel.app",
    "https://vercel.app",
    "https://localhost",
    ["https://usuario", "senha@minhaloja.vercel.app"].join(":"),
  ]) {
    pararCom(() => r.validarOrigensPasskey(DOMINIO_VERCEL, [ruim]));
  }
});

// ---------------------------------------------------------------------------
// conferirConfigPasskey (fail-closed contra divergência da Management API)
// ---------------------------------------------------------------------------
Deno.test("conferirConfigPasskey falha fechado se faltar qualquer um dos 4 campos ou se o tipo divergir", () => {
  assertEquals(r.conferirConfigPasskey(configBase()).passkey_enabled, false);
  pararCom(() => r.conferirConfigPasskey(null));
  pararCom(() => r.conferirConfigPasskey([]));

  for (const campo of r.CAMPOS_PASSKEY) {
    const semCampo = Object.fromEntries(
      Object.entries(configBase()).filter(([k]) => k !== campo),
    );
    pararCom(() => r.conferirConfigPasskey(semCampo), "ausentes");
  }

  pararCom(
    () => r.conferirConfigPasskey(configBase({ passkey_enabled: "true" })),
    "passkey_enabled",
  );
  pararCom(
    () => r.conferirConfigPasskey(configBase({ webauthn_rp_id: 123 })),
    "webauthn_rp_id",
  );
  pararCom(
    () =>
      r.conferirConfigPasskey(
        configBase({ webauthn_rp_display_name: ["Savy"] }),
      ),
    "webauthn_rp_display_name",
  );
  // A Management API usa TEXTO separado por vírgula (doc oficial): é o formato aceito na leitura.
  r.conferirConfigPasskey(
    configBase({ webauthn_rp_origins: `https://${DOMINIO_VERCEL}` }),
  );
  // tipos que não são texto nem lista de textos falham fechado
  pararCom(
    () => r.conferirConfigPasskey(configBase({ webauthn_rp_origins: [42] })),
    "webauthn_rp_origins",
  );
  pararCom(
    () => r.conferirConfigPasskey(configBase({ webauthn_rp_origins: 42 })),
    "webauthn_rp_origins",
  );
});

Deno.test("origens: a API fala em texto separado por vírgula e o plano guarda lista, nos dois sentidos", () => {
  assertEquals(r.origensComoLista(null), null);
  assertEquals(r.origensComoLista(""), null);
  assertEquals(r.origensComoLista("  "), null);
  assertEquals(r.origensComoLista("https://a.com"), ["https://a.com"]);
  assertEquals(r.origensComoLista("https://a.com, https://b.com ,,"), [
    "https://a.com",
    "https://b.com",
  ]);
  assertEquals(r.origensComoLista(["https://a.com"]), ["https://a.com"]);
  assertEquals(r.origensParaApi(null), null);
  assertEquals(
    r.origensParaApi(["https://a.com", "https://b.com"]),
    "https://a.com,https://b.com",
  );
  // o estado lido sempre vira lista, venha como texto ou como lista
  assertEquals(
    r.extrairEstadoPasskey(
      configBase({ webauthn_rp_origins: "https://a.com,https://b.com" }),
    ).webauthn_rp_origins,
    ["https://a.com", "https://b.com"],
  );
  // o corpo do PATCH leva TEXTO; o plano em si não é alterado
  const patch = {
    passkey_enabled: true,
    webauthn_rp_origins: ["https://a.com"],
  };
  assertEquals(r.corpoDoPatchPasskey(patch), {
    passkey_enabled: true,
    webauthn_rp_origins: "https://a.com",
  });
  assertEquals(patch.webauthn_rp_origins, ["https://a.com"]);
  assertEquals(r.corpoDoPatchPasskey({ passkey_enabled: false }), {
    passkey_enabled: false,
  });
});

// ---------------------------------------------------------------------------
// Regra 4, 5 e 7 — planejarPatchPasskey
// ---------------------------------------------------------------------------
Deno.test("planejarPatchPasskey ativa do zero gerando os 4 campos exatos sem tocar outras configs", () => {
  const plano = r.planejarPatchPasskey({
    config: configBase(),
    acao: "ativar",
    dominio: DOMINIO_VERCEL,
    nomeDaLoja: NOME_LOJA,
  });
  assertEquals(plano.patch, {
    passkey_enabled: true,
    webauthn_rp_id: DOMINIO_VERCEL,
    webauthn_rp_display_name: NOME_LOJA,
    webauthn_rp_origins: [`https://${DOMINIO_VERCEL}`],
  });
  assertEquals(plano.mudancas.length, 4);
  assertEquals(Object.keys(plano.antes), [...r.CAMPOS_PASSKEY]);
  assert(!Object.hasOwn(plano.antes, "smtp_pass"));
  assert(!Object.hasOwn(plano.antes, "external_google_secret"));
});

Deno.test("planejarPatchPasskey é idempotente quando os 4 campos já estão iguais", () => {
  const jaIgual = configBase({
    passkey_enabled: true,
    webauthn_rp_id: DOMINIO_VERCEL,
    webauthn_rp_display_name: NOME_LOJA,
    webauthn_rp_origins: [`https://${DOMINIO_VERCEL}`],
  });
  const plano = r.planejarPatchPasskey({
    config: jaIgual,
    acao: "ativar",
    dominio: DOMINIO_VERCEL,
    nomeDaLoja: NOME_LOJA,
  });
  assertEquals(plano.patch, {});
  assertEquals(plano.mudancas, []);
});

Deno.test("planejarPatchPasskey inclui no PATCH somente os campos que realmente mudaram", () => {
  const parcial = configBase({
    passkey_enabled: true,
    webauthn_rp_id: DOMINIO_VERCEL,
    webauthn_rp_display_name: "Nome Antigo",
    webauthn_rp_origins: [`https://${DOMINIO_VERCEL}`],
  });
  const plano = r.planejarPatchPasskey({
    config: parcial,
    acao: "ativar",
    dominio: DOMINIO_VERCEL,
    nomeDaLoja: NOME_LOJA,
  });
  assertEquals(plano.patch, { webauthn_rp_display_name: NOME_LOJA });
  assertEquals(plano.mudancas.length, 1);
  assertEquals(plano.mudancas[0].campo, "webauthn_rp_display_name");
});

Deno.test("Regra 4: planejarPatchPasskey recusa ligar se mailer_autoconfirm não for exatamente false", () => {
  pararCom(
    () =>
      r.planejarPatchPasskey({
        config: configBase({ mailer_autoconfirm: true }),
        acao: "ativar",
        dominio: DOMINIO_VERCEL,
        nomeDaLoja: NOME_LOJA,
      }),
    "confirmação de e-mail desligada",
  );
  for (const valor of [null, undefined, "false", 0]) {
    pararCom(
      () =>
        r.planejarPatchPasskey({
          config: configBase({ mailer_autoconfirm: valor }),
          acao: "ativar",
          dominio: DOMINIO_VERCEL,
          nomeDaLoja: NOME_LOJA,
        }),
      "mailer_autoconfirm ausente ou inesperado",
    );
  }
});

Deno.test("Regra 7: --desligar altera SOMENTE passkey_enabled=false sem apagar RP ID nem exigir domínio/mailer_autoconfirm", () => {
  const ligada = configBase({
    passkey_enabled: true,
    webauthn_rp_id: DOMINIO_VERCEL,
    webauthn_rp_display_name: NOME_LOJA,
    webauthn_rp_origins: [`https://${DOMINIO_VERCEL}`],
    mailer_autoconfirm: true,
  });
  const plano = r.planejarPatchPasskey({
    config: ligada,
    acao: "desligar",
    dominio: null,
    nomeDaLoja: null,
  });
  assertEquals(plano.patch, { passkey_enabled: false });
  assertEquals(Object.keys(plano.patch), ["passkey_enabled"]);
  assertEquals(plano.desejado.webauthn_rp_id, DOMINIO_VERCEL);
  assertEquals(plano.desejado.webauthn_rp_display_name, NOME_LOJA);
  assertEquals(
    [...plano.desejado.webauthn_rp_origins],
    [`https://${DOMINIO_VERCEL}`],
  );

  // Já desligada: idempotente (patch vazio)
  const jaDesligada = r.planejarPatchPasskey({
    config: configBase({
      passkey_enabled: false,
      webauthn_rp_id: DOMINIO_VERCEL,
    }),
    acao: "desligar",
  });
  assertEquals(jaDesligada.patch, {});
  assertEquals(jaDesligada.mudancas, []);
});

// ---------------------------------------------------------------------------
// conferirPatchPasskey
// ---------------------------------------------------------------------------
Deno.test("conferirPatchPasskey barra chave fora dos 4 campos e patch inválido", () => {
  pararCom(() => r.conferirPatchPasskey({}, "ativar"), "vazio");
  pararCom(
    () =>
      r.conferirPatchPasskey(
        { passkey_enabled: true, external_google_enabled: false },
        "ativar",
      ),
    "fora dos campos",
  );
  pararCom(
    () => r.conferirPatchPasskey({ passkey_enabled: false }, "ativar"),
    "passkey_enabled=true",
  );
  pararCom(
    () =>
      r.conferirPatchPasskey(
        { passkey_enabled: false, webauthn_rp_id: null },
        "desligar",
      ),
    "fora dos campos",
  );
  pararCom(
    () => r.conferirPatchPasskey({ passkey_enabled: true }, "desligar"),
    "passkey_enabled=false",
  );
  pararCom(
    () => r.conferirPatchPasskey({ webauthn_rp_id: "vercel.app" }, "ativar"),
    "sufixo público",
  );
});

// ---------------------------------------------------------------------------
// Saída de desfazer e pós-voo
// ---------------------------------------------------------------------------
Deno.test("formatarDesfazer guarda somente os 4 campos, sem segredos, e neutraliza :: e quebras de linha", () => {
  const c = configBase({
    passkey_enabled: true,
    webauthn_rp_id: DOMINIO_VERCEL,
    webauthn_rp_display_name: "::error::Loja\nInjetada",
    webauthn_rp_origins: [`https://${DOMINIO_VERCEL}`],
  });
  const d = r.formatarDesfazer(c);
  assertEquals(Object.keys(d.payload), [...r.CAMPOS_PASSKEY]);
  const texto = d.linhas.join("\n");
  assert(!texto.includes(SEGREDO_SMTP));
  assert(!texto.includes(SEGREDO_GOOGLE));
  assert(!texto.includes(SEGREDO_HOOK));
  assert(!texto.includes("::error::"));
  assert(!texto.includes("Loja\nInjetada"));
  assertStringIncludes(texto, "payload PATCH /config/auth:");
  assertStringIncludes(texto, `https://${DOMINIO_VERCEL}`);
  // colar o payload de volta na API: as origens vão como TEXTO, não como lista
  assertEquals(d.payload.webauthn_rp_origins, `https://${DOMINIO_VERCEL}`);
});

Deno.test("formatarDesfazer não corta o texto de várias origens (o corte vale por origem, não pelo texto inteiro)", () => {
  const origens = [
    "https://loja-da-savy-modas-femininas.vercel.app",
    "https://www.lojadasavymodasfemininas.com.br",
    "https://m.lojadasavymodasfemininas.com.br",
    "https://app.lojadasavymodasfemininas.com.br",
  ];
  const c = configBase({
    passkey_enabled: true,
    webauthn_rp_id: DOMINIO_VERCEL,
    webauthn_rp_display_name: "Loja",
    webauthn_rp_origins: origens.join(","),
  });
  const d = r.formatarDesfazer(c);
  assert(origens.join(",").length > 160);
  assertEquals(d.payload.webauthn_rp_origins, origens.join(","));
});

Deno.test("passkeyConfirmadoEmSettings exige exatamente booleano em passkeys_enabled", () => {
  assertEquals(
    r.passkeyConfirmadoEmSettings({ passkeys_enabled: true }, true),
    true,
  );
  assertEquals(
    r.passkeyConfirmadoEmSettings({ passkeys_enabled: false }, false),
    true,
  );
  assertEquals(
    r.passkeyConfirmadoEmSettings({ passkeys_enabled: false }, true),
    false,
  );
  assertEquals(
    r.passkeyConfirmadoEmSettings({ passkeys_enabled: true }, false),
    false,
  );
  assertEquals(
    r.passkeyConfirmadoEmSettings({ passkey_enabled: true }, true),
    false,
  );
  assertEquals(
    r.passkeyConfirmadoEmSettings({ passkeys_enabled: "true" }, true),
    false,
  );
  assertEquals(r.passkeyConfirmadoEmSettings(null, true), false);
  assertEquals(r.passkeyConfirmadoEmSettings([], true), false);
  pararCom(() => r.passkeyConfirmadoEmSettings({}, "true"));
});
