// @ts-nocheck
/* eslint-disable security/detect-non-literal-require -- importa só o script local constante sob teste. */
/* eslint-disable security/detect-object-injection -- mapas e dublês locais de testes. */
/**
 * Testes do script `scripts/publicacao/ativar-passkey-do-login.cjs`
 * (molde de `tests/ci_ativar_email_do_login_test.ts`). Nenhuma rede real.
 */
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import process from "node:process";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const mod = require(
  join(RAIZ, "scripts/publicacao/ativar-passkey-do-login.cjs"),
);
const regras = require(
  join(RAIZ, "scripts/publicacao/passkey-da-loja-regras.cjs"),
);

const SHA = "a".repeat(40);
const REF_SAVY = "gnjsrucsmjkajijrakzr";
const REF_CAF = "cafkrminfnokvgjqtkle";
const TOKEN_SAVY = "token-ficticio-da-savy-passkey";
const TOKEN_CAF = "token-ficticio-da-caf-passkey";
const SEGREDO_SMTP = "senha-smtp-ficticia-passkey";
const SEGREDO_GOOGLE = "segredo-google-ficticio-passkey";
const SEGREDO_HOOK = "segredo-hook-ficticio-passkey";
const SEGREDO_JWT = "segredo-jwt-ficticio-passkey";
const CHAVE_PUB_FICTICIA = ["sb", "publishable", "ficticia123456"].join("_");
const CHAVE_SEC_FICTICIA = ["sb", "secret", "ficticia987654"].join("_");

const b64url = (obj) =>
  Buffer.from(JSON.stringify(obj), "utf8")
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const JWT_ANON_FICTICIO = [
  b64url({ alg: "HS256", typ: "JWT" }),
  b64url({ role: "anon", iss: "supabase" }),
  "assinatura_ficticia_anon",
].join(".");

const JWT_SERVICE_FICTICIO = [
  b64url({ alg: "HS256", typ: "JWT" }),
  b64url({ role: "service_role", iss: "supabase" }),
  "assinatura_ficticia_srv",
].join(".");

const clone = (v) => JSON.parse(JSON.stringify(v));

function cenario(op = {}) {
  const projeto = op.projeto ?? "savy";
  const ref = projeto === "ikcous-publicada" ? REF_CAF : REF_SAVY;
  const token = projeto === "ikcous-publicada" ? TOKEN_CAF : TOKEN_SAVY;
  const nomeSegredo =
    projeto === "ikcous-publicada"
      ? "SUPABASE_ACCESS_TOKEN_IKCOUS"
      : "SUPABASE_ACCESS_TOKEN_SAVY";

  let config = {
    passkey_enabled: false,
    webauthn_rp_id: null,
    webauthn_rp_display_name: null,
    webauthn_rp_origins: null,
    mailer_autoconfirm: false,
    external_google_enabled: true,
    external_google_secret: SEGREDO_GOOGLE,
    smtp_pass: SEGREDO_SMTP,
    hook_send_email_secrets: SEGREDO_HOOK,
    jwt_secret: SEGREDO_JWT,
    site_url: "https://savy-modas.vercel.app",
    uri_allow_list: "https://savy-modas.vercel.app/**",
    ...op.config,
  };

  const dominio =
    op.dominio === undefined ? "savy-modas.vercel.app" : op.dominio;
  const nomeDaLoja = op.nomeDaLoja === undefined ? "Savy Modas" : op.nomeDaLoja;
  const apiKeys = op.apiKeys ?? [
    { name: "default", type: "publishable", api_key: CHAVE_PUB_FICTICIA },
    { name: "default", type: "secret", api_key: CHAVE_SEC_FICTICIA },
    { name: "service_role", api_key: JWT_SERVICE_FICTICIO },
  ];

  const chamadas = [];
  const eventos = [];
  const logs = [];
  const erros = [];
  const resumos = [];
  const mascaras = [];
  const esperas = [];
  let leiturasConfig = 0;
  let chamadasSettings = 0;

  const saida = {
    log: (l) => {
      eventos.push("log");
      logs.push(l);
    },
    erro: (l) => {
      eventos.push("erro");
      erros.push(l);
    },
    resumo: (m) => {
      eventos.push("resumo");
      resumos.push(m);
    },
    mascarar: (v) => {
      eventos.push("mascarar");
      mascaras.push(v);
    },
  };

  const dormirImpl = async (ms) => {
    esperas.push(ms);
  };

  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    chamadas.push({
      url,
      host: parsed.host,
      path: parsed.pathname,
      init,
      body,
    });
    assertEquals(init.redirect, "error");

    if (op.erroRede) {
      throw new Error(
        `falha de transporte com segredo ${token} ${SEGREDO_SMTP}`,
      );
    }

    // Pós-voo em https://<ref>.supabase.co/auth/v1/settings
    if (parsed.host === `${ref}.supabase.co`) {
      assertEquals(parsed.pathname, "/auth/v1/settings");
      assertEquals(init.method, "GET");
      // O token da Management API NUNCA pode ir para o host *.supabase.co!
      assertEquals(init.headers.Authorization, undefined);
      chamadasSettings++;
      if (op.settingsErroRede) {
        throw new Error(`erro settings com segredo ${SEGREDO_JWT}`);
      }
      if (typeof op.settingsHandler === "function") {
        return op.settingsHandler(chamadasSettings, init);
      }
      const status = op.settingsStatus ?? 200;
      const payload =
        op.settingsBody ??
        (status === 200
          ? { passkeys_enabled: config.passkey_enabled === true }
          : { error: `erro ${SEGREDO_SMTP}` });
      return {
        status,
        text: async () => JSON.stringify(payload),
      };
    }

    // Management API
    assertEquals(parsed.host, "api.supabase.com");
    assert(
      parsed.pathname.startsWith(`/v1/projects/${ref}/`),
      "nunca outro ref",
    );
    assertEquals(init.headers.Authorization, `Bearer ${token}`);

    if (op.statusGestao) {
      return {
        status: op.statusGestao,
        text: async () => `erro bruto com ${token} e ${SEGREDO_SMTP}`,
      };
    }

    if (parsed.pathname.endsWith("/config/auth")) {
      if (init.method === "GET") {
        leiturasConfig++;
        if (op.antesInvalido && leiturasConfig === 1) {
          return { status: 200, text: async () => JSON.stringify([]) };
        }
        if (op.depoisInvalido && leiturasConfig > 1) {
          return { status: 200, text: async () => JSON.stringify([]) };
        }
        return { status: 200, text: async () => JSON.stringify(clone(config)) };
      }
      assertEquals(init.method, "PATCH");
      if (op.statusPatch) {
        return {
          status: op.statusPatch,
          text: async () => `erro patch ${SEGREDO_GOOGLE}`,
        };
      }
      if (!op.patchIgnorado) {
        config = { ...config, ...body };
      }
      if (op.mutacaoColateral) {
        config = { ...config, ...op.mutacaoColateral };
      }
      return { status: 200, text: async () => JSON.stringify(clone(config)) };
    }

    if (parsed.pathname.endsWith("/database/query")) {
      assertEquals(init.method, "POST");
      assertEquals(body.read_only, true);
      if (op.rowsLoja !== undefined) {
        return {
          status: 201,
          text: async () => JSON.stringify(op.rowsLoja),
        };
      }
      return {
        status: 201,
        text: async () =>
          JSON.stringify([
            { dominio_publico: dominio, store_name: nomeDaLoja },
          ]),
      };
    }

    if (parsed.pathname.endsWith("/api-keys")) {
      assertEquals(init.method, "GET");
      if (op.statusApiKeys) {
        return {
          status: op.statusApiKeys,
          text: async () => `sem permissao ${token}`,
        };
      }
      return {
        status: 200,
        text: async () => JSON.stringify(apiKeys),
      };
    }

    throw new Error(
      `rota inesperada no teste: ${init.method} ${parsed.pathname}`,
    );
  };

  const env = {
    [nomeSegredo]: token,
    ...(op.env ?? {}),
  };

  const tudoImpresso = () => [...logs, ...erros, ...resumos].join("\n");

  return {
    projeto,
    ref,
    token,
    env,
    fetchImpl,
    saida,
    dormirImpl,
    chamadas,
    eventos,
    logs,
    erros,
    resumos,
    mascaras,
    esperas,
    tudoImpresso,
    getConfig: () => clone(config),
    getChamadasSettings: () => chamadasSettings,
  };
}

// ---------------------------------------------------------------------------
// 1. CLI / lerArgumentos (Regra 6, 7 e 8)
// ---------------------------------------------------------------------------
Deno.test("lerArgumentos: --dry-run é padrão; aceita --projeto, --aplicar e --desligar", () => {
  assertEquals(mod.lerArgumentos(["--projeto", "savy"]), {
    projeto: "savy",
    acao: "ativar",
    aplicar: false,
  });
  assertEquals(mod.lerArgumentos(["--projeto=savy", "--dry-run"]), {
    projeto: "savy",
    acao: "ativar",
    aplicar: false,
  });
  assertEquals(mod.lerArgumentos(["--projeto", "savy", "--aplicar"]), {
    projeto: "savy",
    acao: "ativar",
    aplicar: true,
  });
  assertEquals(mod.lerArgumentos(["--projeto", "savy", "--desligar"]), {
    projeto: "savy",
    acao: "desligar",
    aplicar: false,
  });
  assertEquals(
    mod.lerArgumentos(["--projeto", "savy", "--desligar", "--aplicar"]),
    {
      projeto: "savy",
      acao: "desligar",
      aplicar: true,
    },
  );
  assertEquals(mod.lerArgumentos([], { PROJETO: "savy", ACAO: "medir" }), {
    projeto: "savy",
    acao: "medir",
    aplicar: false,
  });
});

Deno.test("Regra 8: lerArgumentos NUNCA aceita token por argumento e NUNCA ecoa o valor", () => {
  const segredoCli = "valor-super-secreto-passado-por-engano";
  const proibidos = [
    ["--projeto", "savy", "--token", segredoCli],
    ["--projeto", "savy", `--token=${segredoCli}`],
    ["--projeto", "savy", "-t", segredoCli],
    ["--projeto", "savy", `--access-token=${segredoCli}`],
    ["--projeto", "savy", `--supabase-access-token=${segredoCli}`],
    ["--projeto", "savy", `--secret=${segredoCli}`],
    ["--projeto", "savy", `--apikey=${segredoCli}`],
    ["--projeto", "savy", segredoCli],
    ["--projeto", "savy", `--desconhecido=${segredoCli}`],
  ];
  for (const argv of proibidos) {
    const erro = assertThrows(() => mod.lerArgumentos(argv));
    assert(erro instanceof regras.Parada);
    assert(
      !erro.message.includes(segredoCli),
      `valor de argumento recusado não pode aparecer na mensagem: ${erro.message}`,
    );
  }
});

Deno.test("lerArgumentos recusa combinações contraditórias ou incompletas", () => {
  for (const argv of [
    ["--projeto", "savy", "--dry-run", "--aplicar"],
    ["--projeto", "savy", "--ativar", "--desligar"],
    ["--projeto", "savy", "--projeto", "ikcous-publicada"],
    ["--projeto"],
    ["--projeto", "--aplicar"],
    ["--projeto="],
  ]) {
    const erro = assertThrows(() => mod.lerArgumentos(argv));
    assert(erro instanceof regras.Parada);
  }
});

// ---------------------------------------------------------------------------
// 2. Chave pública do pós-voo
// ---------------------------------------------------------------------------
Deno.test("escolherChavePublica prefere publishable, aceita anon JWT e descarta/mascara secret e service_role", () => {
  const mascaradas = [];
  const saida = { mascarar: (v) => mascaradas.push(v) };

  const k1 = mod.escolherChavePublica(
    [
      { name: "service_role", api_key: JWT_SERVICE_FICTICIO },
      { name: "anon", api_key: JWT_ANON_FICTICIO },
      { name: "default", type: "publishable", api_key: CHAVE_PUB_FICTICIA },
      { name: "default", type: "secret", api_key: CHAVE_SEC_FICTICIA },
    ],
    saida,
  );
  assertEquals(k1, CHAVE_PUB_FICTICIA);
  assert(mascaradas.includes(JWT_SERVICE_FICTICIO));
  assert(mascaradas.includes(CHAVE_SEC_FICTICIA));

  const k2 = mod.escolherChavePublica(
    [
      { name: "anon", api_key: JWT_ANON_FICTICIO },
      { name: "service_role", api_key: JWT_SERVICE_FICTICIO },
    ],
    { mascarar: () => {} },
  );
  assertEquals(k2, JWT_ANON_FICTICIO);

  const k3 = mod.escolherChavePublica(
    [
      { name: "service_role", api_key: JWT_SERVICE_FICTICIO },
      { name: "default", type: "secret", api_key: CHAVE_SEC_FICTICIA },
    ],
    { mascarar: () => {} },
  );
  assertEquals(k3, null);
});

// ---------------------------------------------------------------------------
// 3. Modo --dry-run (padrão)
// ---------------------------------------------------------------------------
Deno.test("modo --dry-run (padrão): lê config e store_config, imprime plano e desfazer, envia ZERO PATCH", async () => {
  const c = cenario();
  const codigo = await mod.executar({
    projeto: c.projeto,
    env: c.env,
    fetchImpl: c.fetchImpl,
    saida: c.saida,
    dormirImpl: c.dormirImpl,
  });
  assertEquals(codigo, 0, c.tudoImpresso());
  assertEquals(
    c.chamadas.map((x) => `${x.init.method} ${x.path}`),
    [
      `GET /v1/projects/${REF_SAVY}/config/auth`,
      `POST /v1/projects/${REF_SAVY}/database/query`,
    ],
  );
  assertEquals(c.getChamadasSettings(), 0);
  const texto = c.tudoImpresso();
  assertStringIncludes(texto, "modo --dry-run");
  assertStringIncludes(texto, "passkey_enabled: false -> true");
  assertStringIncludes(
    texto,
    "webauthn_rp_id: (vazio) -> savy-modas.vercel.app",
  );
  assertStringIncludes(
    texto,
    "desfazer (valores anteriores dos 4 campos de passkey",
  );
  assertStringIncludes(texto, "nenhum PATCH enviado");
  assert(!texto.includes(c.token));
  assert(!texto.includes(SEGREDO_SMTP));
  assert(!texto.includes(SEGREDO_GOOGLE));
  assert(!texto.includes(SEGREDO_HOOK));
  assert(!texto.includes(SEGREDO_JWT));
});

// ---------------------------------------------------------------------------
// 4. Modo --aplicar + pós-voo com retries
// ---------------------------------------------------------------------------
Deno.test("modo --aplicar: aplica PATCH dos 4 campos, confere snapshot completo e repete /auth/v1/settings até confirmar", async () => {
  const c = cenario({
    settingsHandler: (tentativa, init) => {
      assertEquals(init.headers.apikey, CHAVE_PUB_FICTICIA);
      return {
        status: 200,
        text: async () => JSON.stringify({ passkeys_enabled: tentativa >= 4 }),
      };
    },
  });
  const codigo = await mod.executar({
    projeto: c.projeto,
    acao: "ativar",
    aplicar: true,
    env: c.env,
    fetchImpl: c.fetchImpl,
    saida: c.saida,
    dormirImpl: c.dormirImpl,
    tentativasPosVoo: 6,
    intervaloPosVooMs: 100,
  });
  assertEquals(codigo, 0, c.tudoImpresso());
  assertEquals(c.getChamadasSettings(), 4);
  assertEquals(c.esperas, [100, 100, 100]);

  const patches = c.chamadas.filter((x) => x.init.method === "PATCH");
  assertEquals(patches.length, 1);
  assertEquals(patches[0].body, {
    passkey_enabled: true,
    webauthn_rp_id: "savy-modas.vercel.app",
    webauthn_rp_display_name: "Savy Modas",
    // a Management API recebe as origens como UM TEXTO separado por vírgula (doc oficial)
    webauthn_rp_origins: "https://savy-modas.vercel.app",
  });

  const texto = c.tudoImpresso();
  assertStringIncludes(texto, "PATCH aplicado e confirmado por releitura");
  assertStringIncludes(texto, "snapshot completo comparado em memória");
  assertStringIncludes(
    texto,
    "passkeys_enabled=true confirmado na tentativa 4/6",
  );
  assertStringIncludes(
    texto,
    "desfazer (valores anteriores dos 4 campos de passkey",
  );
  // Todos os segredos mascarados ANTES de qualquer log/resumo
  assertEquals(c.eventos[0], "mascarar");
  for (const seg of [
    c.token,
    SEGREDO_SMTP,
    SEGREDO_GOOGLE,
    SEGREDO_HOOK,
    SEGREDO_JWT,
    CHAVE_SEC_FICTICIA,
    JWT_SERVICE_FICTICIO,
  ]) {
    assert(c.mascaras.includes(seg), "segredo deveria estar mascarado");
    assert(!texto.includes(seg), "segredo vazou na saída");
  }
});

Deno.test("pós-voo: falha fechado se /auth/v1/settings não confirmar passkeys_enabled após 6 tentativas", async () => {
  const c = cenario({
    settingsBody: { passkeys_enabled: false },
  });
  const codigo = await mod.executar({
    projeto: c.projeto,
    acao: "ativar",
    aplicar: true,
    env: c.env,
    fetchImpl: c.fetchImpl,
    saida: c.saida,
    dormirImpl: c.dormirImpl,
    tentativasPosVoo: 6,
    intervaloPosVooMs: 0,
  });
  assertEquals(codigo, 1);
  assertEquals(c.getChamadasSettings(), 6);
  assertEquals(c.esperas.length, 5);
  assertStringIncludes(
    c.erros.join("\n"),
    "não confirmou passkeys_enabled=true após 6 tentativas",
  );
  // Bloco desfazer já foi impresso antes do PATCH
  assertStringIncludes(
    c.logs.join("\n"),
    "desfazer (valores anteriores dos 4 campos de passkey",
  );
});

Deno.test("pós-voo sem api_keys:read: tenta /auth/v1/settings sem apikey; se gateway exigir 401 falha fechado com dica", async () => {
  // Caso 1: /api-keys 403, mas /auth/v1/settings aceita sem apikey -> sucesso
  const cOk = cenario({
    statusApiKeys: 403,
    settingsHandler: (_t, init) => {
      assertEquals(init.headers.apikey, undefined);
      return {
        status: 200,
        text: async () => JSON.stringify({ passkeys_enabled: true }),
      };
    },
  });
  assertEquals(
    await mod.executar({
      projeto: cOk.projeto,
      acao: "ativar",
      aplicar: true,
      env: cOk.env,
      fetchImpl: cOk.fetchImpl,
      saida: cOk.saida,
      dormirImpl: cOk.dormirImpl,
      tentativasPosVoo: 2,
      intervaloPosVooMs: 0,
    }),
    0,
  );

  // Caso 2: /api-keys 403 e /auth/v1/settings 401 -> falha fechado explicando api_keys:read
  const cFalha = cenario({
    statusApiKeys: 403,
    settingsStatus: 401,
  });
  assertEquals(
    await mod.executar({
      projeto: cFalha.projeto,
      acao: "ativar",
      aplicar: true,
      env: cFalha.env,
      fetchImpl: cFalha.fetchImpl,
      saida: cFalha.saida,
      dormirImpl: cFalha.dormirImpl,
      tentativasPosVoo: 2,
      intervaloPosVooMs: 0,
    }),
    1,
  );
  assertStringIncludes(cFalha.erros.join("\n"), "api_keys:read");
});

// ---------------------------------------------------------------------------
// 5. Idempotência e PATCH aditivo (Regra 5)
// ---------------------------------------------------------------------------
Deno.test("idempotência: se os 4 campos já estão iguais, --aplicar não envia PATCH e confirma pós-voo", async () => {
  const c = cenario({
    config: {
      passkey_enabled: true,
      webauthn_rp_id: "savy-modas.vercel.app",
      webauthn_rp_display_name: "Savy Modas",
      webauthn_rp_origins: "https://savy-modas.vercel.app",
    },
  });
  const codigo = await mod.executar({
    projeto: c.projeto,
    acao: "ativar",
    aplicar: true,
    env: c.env,
    fetchImpl: c.fetchImpl,
    saida: c.saida,
    dormirImpl: c.dormirImpl,
    intervaloPosVooMs: 0,
  });
  assertEquals(codigo, 0, c.tudoImpresso());
  assertEquals(c.chamadas.filter((x) => x.init.method === "PATCH").length, 0);
  assertEquals(c.getChamadasSettings(), 1);
  assertStringIncludes(c.tudoImpresso(), "nenhum PATCH enviado");
});

// ---------------------------------------------------------------------------
// 6. Modo --desligar (Regra 7)
// ---------------------------------------------------------------------------
Deno.test("modo --desligar --aplicar grava SOMENTE passkey_enabled=false, preserva RP ID e confere passkeys_enabled=false", async () => {
  const c = cenario({
    config: {
      passkey_enabled: true,
      webauthn_rp_id: "savy-modas.vercel.app",
      webauthn_rp_display_name: "Savy Modas",
      webauthn_rp_origins: "https://savy-modas.vercel.app",
      mailer_autoconfirm: true,
    },
    settingsHandler: (tentativa) => ({
      status: 200,
      text: async () => JSON.stringify({ passkeys_enabled: tentativa < 2 }),
    }),
  });
  const codigo = await mod.executar({
    projeto: c.projeto,
    acao: "desligar",
    aplicar: true,
    env: c.env,
    fetchImpl: c.fetchImpl,
    saida: c.saida,
    dormirImpl: c.dormirImpl,
    intervaloPosVooMs: 0,
  });
  assertEquals(codigo, 0, c.tudoImpresso());
  // --desligar não precisa consultar store_config
  assertEquals(
    c.chamadas.filter((x) => x.path.endsWith("/database/query")).length,
    0,
  );
  const patches = c.chamadas.filter((x) => x.init.method === "PATCH");
  assertEquals(patches.length, 1);
  assertEquals(patches[0].body, { passkey_enabled: false });
  assertEquals(c.getConfig().webauthn_rp_id, "savy-modas.vercel.app");
  assertEquals(c.getConfig().webauthn_rp_display_name, "Savy Modas");
  assertEquals(
    c.getConfig().webauthn_rp_origins,
    "https://savy-modas.vercel.app",
  );
  assertStringIncludes(
    c.tudoImpresso(),
    "passkeys_enabled=false confirmado na tentativa 2/6",
  );
});

Deno.test("modo --desligar sem --aplicar faz dry-run sem enviar PATCH", async () => {
  const c = cenario({
    config: {
      passkey_enabled: true,
      webauthn_rp_id: "savy-modas.vercel.app",
      webauthn_rp_display_name: "Savy Modas",
      webauthn_rp_origins: "https://savy-modas.vercel.app",
    },
  });
  const codigo = await mod.executar({
    projeto: c.projeto,
    acao: "desligar",
    aplicar: false,
    env: c.env,
    fetchImpl: c.fetchImpl,
    saida: c.saida,
    dormirImpl: c.dormirImpl,
  });
  assertEquals(codigo, 0);
  assertEquals(c.chamadas.filter((x) => x.init.method === "PATCH").length, 0);
  assertEquals(c.getConfig().passkey_enabled, true);
});

// ---------------------------------------------------------------------------
// 7. Recusas fail-closed (Regras 1, 2, 4 e snapshot)
// ---------------------------------------------------------------------------
Deno.test("recusa sem gravar: mailer_autoconfirm=true, dominio_publico ausente ou vercel.app puro", async () => {
  for (const [desc, op, trecho] of [
    [
      "mailer_autoconfirm=true",
      { config: { mailer_autoconfirm: true } },
      "confirmação de e-mail desligada",
    ],
    ["dominio_publico null", { dominio: null }, "dominio_publico está vazio"],
    [
      "vercel.app sufixo público",
      { dominio: "vercel.app" },
      "sufixo público puro",
    ],
    ["store_name vazio", { nomeDaLoja: "   " }, "store_name está vazio"],
    [
      "webauthn_rp_origins com tipo inesperado (número)",
      { config: { webauthn_rp_origins: 42 } },
      "webauthn_rp_origins em formato inesperado",
    ],
  ]) {
    const c = cenario(op);
    const codigo = await mod.executar({
      projeto: c.projeto,
      acao: "ativar",
      aplicar: true,
      env: c.env,
      fetchImpl: c.fetchImpl,
      saida: c.saida,
      dormirImpl: c.dormirImpl,
    });
    assertEquals(codigo, 1, desc);
    assertEquals(
      c.chamadas.filter((x) => x.init.method === "PATCH").length,
      0,
      `${desc}: não podia gravar`,
    );
    assertStringIncludes(c.erros.join("\n"), trecho, desc);
  }
});

Deno.test("snapshot: se outro campo do Auth mudar ou o PATCH for ignorado, falha com estado DESCONHECIDO", async () => {
  for (const [desc, op] of [
    [
      "mutação colateral",
      { mutacaoColateral: { external_google_enabled: false } },
    ],
    ["PATCH ignorado", { patchIgnorado: true }],
    ["releitura inválida", { depoisInvalido: true }],
  ]) {
    const c = cenario(op);
    const codigo = await mod.executar({
      projeto: c.projeto,
      acao: "ativar",
      aplicar: true,
      env: c.env,
      fetchImpl: c.fetchImpl,
      saida: c.saida,
      dormirImpl: c.dormirImpl,
      intervaloPosVooMs: 0,
    });
    assertEquals(codigo, 1, desc);
    assertStringIncludes(c.erros.join("\n"), "DESCONHECIDO", desc);
    assertEquals(
      c.getChamadasSettings(),
      0,
      `${desc}: não devia ir ao pós-voo`,
    );
  }
});

// ---------------------------------------------------------------------------
// 8. Isolamento de lojas, SHA em CI e não vazamento de segredos
// ---------------------------------------------------------------------------
Deno.test("isolamento por loja: projeto desconhecido, token ausente e 401/403 param sem misturar segredos", async () => {
  const semRede = () => {
    throw new Error("não podia tocar na rede");
  };

  for (const invalido of [
    "loja",
    "sandbox",
    "desconhecida",
    "__proto__",
    "",
    undefined,
  ]) {
    const erros = [];
    const codigo = await mod.executar({
      projeto: invalido,
      env: {
        SUPABASE_ACCESS_TOKEN: "legado",
        SUPABASE_ACCESS_TOKEN_SAVY: TOKEN_SAVY,
      },
      fetchImpl: semRede,
      saida: {
        log: () => {},
        erro: (l) => erros.push(l),
        resumo: () => {},
        mascarar: () => {},
      },
    });
    assertEquals(codigo, 1, String(invalido));
    assertStringIncludes(erros.join("\n"), "projeto desconhecido");
  }

  // Savy sem o próprio token (mesmo com o da IKCOUS e legado presentes)
  const errosSemToken = [];
  const codigoSemToken = await mod.executar({
    projeto: "savy",
    env: {
      SUPABASE_ACCESS_TOKEN: "legado",
      SUPABASE_ACCESS_TOKEN_IKCOUS: TOKEN_CAF,
    },
    fetchImpl: semRede,
    saida: {
      log: () => {},
      erro: (l) => errosSemToken.push(l),
      resumo: () => {},
      mascarar: () => {},
    },
  });
  assertEquals(codigoSemToken, 1);
  assertStringIncludes(errosSemToken.join("\n"), "SUPABASE_ACCESS_TOKEN_SAVY");

  // ikcous-publicada usa o próprio token e o próprio ref
  const cCaf = cenario({ projeto: "ikcous-publicada" });
  const codigoCaf = await mod.executar({
    projeto: "ikcous-publicada",
    env: cCaf.env,
    fetchImpl: cCaf.fetchImpl,
    saida: cCaf.saida,
  });
  assertEquals(codigoCaf, 0, cCaf.tudoImpresso());
  assertStringIncludes(cCaf.chamadas[0].path, `/v1/projects/${REF_CAF}/`);

  // 401 e 403 param na primeira chamada, sem retry e sem vazar corpo
  for (const status of [401, 403]) {
    const c = cenario({ statusGestao: status });
    const codigo = await mod.executar({
      projeto: c.projeto,
      env: c.env,
      fetchImpl: c.fetchImpl,
      saida: c.saida,
    });
    assertEquals(codigo, 1);
    assertEquals(c.chamadas.length, 1);
    assertStringIncludes(c.erros.join("\n"), "SUPABASE_ACCESS_TOKEN_SAVY");
    assert(!c.tudoImpresso().includes(c.token));
    assert(!c.tudoImpresso().includes(SEGREDO_SMTP));
  }

  // Erro de rede cru nunca vaza segredo
  const cRede = cenario({ erroRede: true });
  const codigoRede = await mod.executar({
    projeto: cRede.projeto,
    env: cRede.env,
    fetchImpl: cRede.fetchImpl,
    saida: cRede.saida,
  });
  assertEquals(codigoRede, 1);
  assert(!cRede.tudoImpresso().includes(cRede.token));
  assert(!cRede.tudoImpresso().includes(SEGREDO_SMTP));
  assertStringIncludes(cRede.erros.join("\n"), "detalhes não impressos");
});

Deno.test("SHA obrigatório quando GITHUB_ACTIONS=true ou EXPECTED_SHA/GITHUB_SHA informados", async () => {
  const semRede = () => {
    throw new Error("não podia tocar na rede");
  };
  for (const envExtra of [
    { GITHUB_ACTIONS: "true" },
    { EXPECTED_SHA: SHA, GITHUB_SHA: "b".repeat(40) },
    { EXPECTED_SHA: "curto", GITHUB_SHA: "curto" },
    { GITHUB_SHA: SHA },
  ]) {
    const erros = [];
    const codigo = await mod.executar({
      projeto: "savy",
      env: { SUPABASE_ACCESS_TOKEN_SAVY: TOKEN_SAVY, ...envExtra },
      fetchImpl: semRede,
      saida: {
        log: () => {},
        erro: (l) => erros.push(l),
        resumo: () => {},
        mascarar: () => {},
      },
    });
    assertEquals(codigo, 1);
    assertStringIncludes(erros.join("\n"), "expected_sha");
  }
});

Deno.test("saidaDoProcesso só emite ::add-mask:: em GITHUB_ACTIONS=true (nunca imprime token em terminal local)", () => {
  const originalWrite = process.stdout.write;
  const escritos = [];
  process.stdout.write = (chunk) => {
    escritos.push(String(chunk));
    return true;
  };
  try {
    const local = mod.saidaDoProcesso({});
    local.mascarar("segredo-local-nao-pode-sair");
    assertEquals(escritos, []);

    const ci = mod.saidaDoProcesso({ GITHUB_ACTIONS: "true" });
    ci.mascarar("segredo-ci-mascarado");
    assertEquals(escritos, ["::add-mask::segredo-ci-mascarado\n"]);
  } finally {
    process.stdout.write = originalWrite;
  }
});
