// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * Testes da checagem em lote do hook `auth-send-email` na frota
 * (`scripts/frota/conferir-email-hook.mjs` + flag opt-in `--email-hook` em
 * `scripts/frota/conferir-frota.mjs`).
 *
 * 100% offline: usa `fetchImpl` mockado e `esperar` no-op.
 */
import { createRequire } from "node:module";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ALERTAS_EMAIL_HOOK,
  CONCORRENCIA_EMAIL_HOOK,
  conferirEmailHookDaFrota,
  main as mainEmailHook,
} from "../scripts/frota/conferir-email-hook.mjs";
import {
  conferirFrota,
  lerPolitica,
  main as mainFrota,
} from "../scripts/frota/conferir-frota.mjs";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const {
  CONSULTA_GMAIL,
} = require("../scripts/publicacao/login-da-loja-regras.cjs");
const { assinantes, carregarLojas } = require("../scripts/frota/lojas.cjs");

const SHA = "a1580759629ae0568f76923a0daff6287a21f780";
const IDENT =
  "e624eb93691a856f01918d24c8cea4fecfb03b0c900c5c101c4734c3d4a4495c";

const REF_CAF = "cafkrminfnokvgjqtkle";
const REF_SAVY = "gnjsrucsmjkajijrakzr";

const POLITICA = lerPolitica(join(RAIZ, "scripts/frota/politica.json"));

function refSintetico(i) {
  const a = String.fromCharCode(97 + Math.floor(i / 26));
  const b = String.fromCharCode(97 + (i % 26));
  return `lojasinteticahookx${a}${b}`;
}

function lojaFake(i, segredo = "SUPABASE_ACCESS_TOKEN_LOJAS") {
  return {
    projeto: `loja-${i}`,
    apelido: `Loja ${i}`,
    ref: refSintetico(i),
    classe: "assinante",
    segredoDoToken: segredo,
    functionsNomeadas: true,
  };
}

function jsonResp(status, body, headers = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function criarMockApi(cenariosPorRef, { onCall = null } = {}) {
  const chamadas = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    chamadas.push({
      url: String(url),
      pathname: u.pathname,
      method: init.method ?? "GET",
      redirect: init.redirect,
      auth: new Headers(init.headers).get("authorization"),
      body: init.body ? JSON.parse(init.body) : null,
      signal: init.signal,
    });
    if (onCall) await onCall(u, init, chamadas);

    const m = /^\/v1\/projects\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (!m || u.hostname !== "api.supabase.com") {
      return jsonResp(404, { error: "rota inesperada" });
    }
    const [, ref, recurso] = m;
    const cenario = cenariosPorRef[ref];
    if (!cenario) return jsonResp(404, { error: "ref nao mockado" });
    if (typeof cenario === "function") {
      return await cenario(recurso, init, u);
    }

    if (recurso === "config/auth") {
      if (typeof cenario.configAuth === "function") {
        return await cenario.configAuth(init);
      }
      return (
        cenario.configAuth ??
        jsonResp(200, {
          hook_send_email_enabled: true,
          smtp_pass: "SENHA_SMTP_SECRETA_NAO_VAZAR",
          hook_send_email_secrets: "HASH_SECRETO_DO_HOOK_NAO_VAZAR",
        })
      );
    }
    if (recurso === "functions") {
      if (typeof cenario.functions === "function") {
        return await cenario.functions(init);
      }
      return (
        cenario.functions ??
        jsonResp(200, [
          { slug: "auth-send-email", status: "ACTIVE", verify_jwt: false },
        ])
      );
    }
    if (recurso === "database/query/read-only") {
      if (typeof cenario.query === "function") {
        return await cenario.query(init);
      }
      return cenario.query ?? jsonResp(201, [{ gmail_cadastrado: true }]);
    }
    if (recurso === "secrets") {
      if (typeof cenario.secrets === "function") {
        return await cenario.secrets(init);
      }
      return (
        cenario.secrets ??
        jsonResp(200, [
          { name: "SMTP_USER", value: "VALOR_SECRETO_SMTP_NAO_VAZAR" },
          {
            name: "SEND_EMAIL_HOOK_SECRET",
            value: "v1,whsec_SECRETO_NAO_VAZAR",
          },
        ])
      );
    }
    return jsonResp(404, { error: "recurso desconhecido" });
  };
  return { fetchImpl, chamadas };
}

function criarFetchFrota({ savyForaDoAr = false, apiPorRef = {} } = {}) {
  const chamadasApi = [];
  const chamadasFrota = [];
  const versao = {
    version: `1.5.262-sha.${SHA.slice(0, 7)}-identity.${IDENT}`,
    codeVersion: "1.5.262",
    codeSha: SHA,
    identityRevision: IDENT,
    source: "database",
    promotable: true,
  };
  const fichaHtml = (titulo, ref, host) =>
    `<!doctype html><html><head><title>${titulo}</title>` +
    `<script type="application/json" id="ikcous-loja">${JSON.stringify({
      schemaVersion: 2,
      identidade: { publicUrl: `https://${host}` },
      conexao: {
        supabaseUrl: `https://${ref}.supabase.co`,
        publishableKey: `pk_${ref}`,
      },
    })}</script></head><body><script src="https://${ref}.supabase.co/x.js"></script></body></html>`;

  const mockApi = criarMockApi(apiPorRef);

  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === "api.supabase.com") {
      chamadasApi.push(String(url));
      return await mockApi.fetchImpl(url, init);
    }
    chamadasFrota.push(String(url));
    if (
      u.hostname.endsWith(".supabase.co") &&
      u.pathname === "/rest/v1/v_store_config"
    ) {
      const ref = u.hostname.split(".")[0];
      const nome = ref === REF_CAF ? "IKCOUS - imports" : "Savy";
      return jsonResp(200, [
        { store_name: nome, store_city: null, store_state: null },
      ]);
    }
    if (u.pathname === "/version.json") {
      return jsonResp(200, versao);
    }
    if (u.pathname === "/produto/frota-conferencia") {
      return new Response("", {
        status: 308,
        headers: {
          "x-ikcous-caderneta": "hit",
          location: `https://ickous-marketplace.vercel.app${u.pathname}${u.search}`,
        },
      });
    }
    if (u.hostname === "ickous-marketplace.vercel.app") {
      return new Response(fichaHtml("IKCOUS - imports", REF_CAF, u.hostname), {
        status: 200,
        headers: {
          "content-type": "text/html",
          "x-ikcous-caderneta": "hit",
          "x-ikcous-porteiro": "ok",
        },
      });
    }
    if (u.hostname === "savycollection.vercel.app") {
      if (savyForaDoAr) {
        return new Response("<html><title>Adormecida</title></html>", {
          status: 503,
          headers: {
            "content-type": "text/html",
            "x-ikcous-caderneta": "hit",
            "x-ikcous-porteiro": "adormecida",
            "x-ikcous-estado": "adormecida",
            "x-ikcous-ref": REF_SAVY,
          },
        });
      }
      return new Response(fichaHtml("Savy", REF_SAVY, u.hostname), {
        status: 200,
        headers: {
          "content-type": "text/html",
          "x-ikcous-caderneta": "hit",
          "x-ikcous-porteiro": "ok",
        },
      });
    }
    if (
      u.hostname === "ickous-marketplace-gabriels-projects-5a19f6ee.vercel.app"
    ) {
      return new Response("", {
        status: 308,
        headers: {
          "x-ikcous-caderneta": "hit",
          location: "https://ickous-marketplace.vercel.app/",
        },
      });
    }
    return jsonResp(404, { error: "nao encontrado" });
  };
  return { fetchImpl, chamadasApi, chamadasFrota, mockApi };
}

Deno.test("Grupo 1 — Controle sem --email-hook: 0 chamadas à Management API e passa com env = {}", async () => {
  const { fetchImpl, chamadasApi } = criarFetchFrota();
  const res = await conferirFrota(POLITICA, {
    sha: SHA,
    fetchImpl,
    esperar: () => Promise.resolve(),
  });
  assertEquals(res.ok, true);
  assertEquals(chamadasApi.length, 0);
  assert(!("emailHook" in res), "sem flag não inclui emailHook no resultado");
  assert(
    !res.relatorio.includes("auth-send-email"),
    "sem flag não inclui seção de email-hook no relatório",
  );

  const logs = [];
  const antes = console.log;
  console.log = (...a) => logs.push(a.join(" "));
  let codigo;
  try {
    codigo = await mainFrota(
      ["--sha", SHA],
      {},
      { fetchImpl, esperar: () => Promise.resolve() },
    );
  } finally {
    console.log = antes;
  }
  assertEquals(codigo, 0);
  assertEquals(chamadasApi.length, 0);
});

Deno.test("Grupo 2 — 3 caminhos saudáveis (Gmail ligado, SMTP_USER, em preparo)", async () => {
  const l1 = lojaFake(1, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const l2 = lojaFake(2, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const l3 = lojaFake(3, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const env = { SUPABASE_ACCESS_TOKEN_LOJAS: "tk-org-teste" };

  const { fetchImpl, chamadas } = criarMockApi({
    [l1.ref]: {
      configAuth: jsonResp(200, { hook_send_email_enabled: true }),
      query: jsonResp(201, [
        { dominio_publico: "loja1.com", gmail_cadastrado: true },
      ]),
    },
    [l2.ref]: {
      configAuth: jsonResp(200, { hook_send_email_enabled: true }),
      query: jsonResp(200, [{ gmail_cadastrado: false }]),
      secrets: jsonResp(200, [{ name: "SMTP_USER", value: "nao-deve-vazar" }]),
    },
    [l3.ref]: {
      configAuth: jsonResp(200, { hook_send_email_enabled: false }),
      query: jsonResp(201, [{ gmail_cadastrado: false }]),
    },
  });

  const res = await conferirEmailHookDaFrota({
    env,
    lojas: [l1, l2, l3],
    fetchImpl,
    esperar: () => Promise.resolve(),
  });

  assertEquals(res.ok, true);
  assertEquals(
    res.resultados.map((r) => r.estado),
    ["OK", "OK", "OK"],
  );
  for (const r of res.resultados) {
    assertEquals(r.ok, true);
    assertEquals(r.alertas, []);
  }

  // l1 e l3 NÃO devem chamar /secrets (economiza request em escala 300)
  const secretsL1 = chamadas.filter(
    (c) => c.pathname === `/v1/projects/${l1.ref}/secrets`,
  );
  const secretsL2 = chamadas.filter(
    (c) => c.pathname === `/v1/projects/${l2.ref}/secrets`,
  );
  const secretsL3 = chamadas.filter(
    (c) => c.pathname === `/v1/projects/${l3.ref}/secrets`,
  );
  assertEquals(secretsL1.length, 0);
  assertEquals(secretsL2.length, 1);
  assertEquals(secretsL3.length, 0);

  // Confirma uso da CONSULTA_GMAIL de login-da-loja-regras.cjs
  const queries = chamadas.filter((c) =>
    c.pathname.endsWith("/database/query/read-only"),
  );
  assertEquals(queries.length, 3);
  for (const q of queries) {
    assertEquals(q.method, "POST");
    assertEquals(q.body?.query, CONSULTA_GMAIL);
  }
});

Deno.test("Grupo 3 — Alertas (a) GMAIL_SALVO_HOOK_DESLIGADO (false e null), (b) HOOK_LIGADO_SEM_REMETENTE e (c) AUTH_SEND_EMAIL_INVALIDA (4 subcasos)", async () => {
  const lA1 = lojaFake(1);
  const lA2 = lojaFake(2);
  const lB = lojaFake(3);
  const lC1 = lojaFake(4);
  const lC2 = lojaFake(5);
  const lC3 = lojaFake(6);
  const lC4 = lojaFake(7);
  const env = { SUPABASE_ACCESS_TOKEN_LOJAS: "tk-org" };

  const { fetchImpl } = criarMockApi({
    // (a1) hook false + gmail true
    [lA1.ref]: {
      configAuth: jsonResp(200, { hook_send_email_enabled: false }),
      query: jsonResp(201, [{ gmail_cadastrado: true }]),
    },
    // (a2) hook null + gmail true
    [lA2.ref]: {
      configAuth: jsonResp(200, { hook_send_email_enabled: null }),
      query: jsonResp(201, [{ gmail_cadastrado: true }]),
    },
    // (b) hook true + gmail false + /secrets sem SMTP_USER
    [lB.ref]: {
      configAuth: jsonResp(200, { hook_send_email_enabled: true }),
      query: jsonResp(201, [{ gmail_cadastrado: false }]),
      secrets: jsonResp(200, [
        { name: "SEND_EMAIL_HOOK_SECRET", value: "v1,whsec_x" },
      ]),
    },
    // (c1) auth-send-email ausente
    [lC1.ref]: {
      functions: jsonResp(200, [
        { slug: "outra-fn", status: "ACTIVE", verify_jwt: false },
      ]),
    },
    // (c2) status REMOVED
    [lC2.ref]: {
      functions: jsonResp(200, [
        { slug: "auth-send-email", status: "REMOVED", verify_jwt: false },
      ]),
    },
    // (c3) verify_jwt true
    [lC3.ref]: {
      functions: jsonResp(200, [
        { slug: "auth-send-email", status: "ACTIVE", verify_jwt: true },
      ]),
    },
    // (c4) verify_jwt undefined
    [lC4.ref]: {
      functions: jsonResp(200, [{ slug: "auth-send-email", status: "ACTIVE" }]),
    },
  });

  const res = await conferirEmailHookDaFrota({
    env,
    lojas: [lA1, lA2, lB, lC1, lC2, lC3, lC4],
    fetchImpl,
    esperar: () => Promise.resolve(),
  });

  assertEquals(res.ok, false);
  const porProjeto = Object.fromEntries(
    res.resultados.map((r) => [r.projeto, r]),
  );

  assertEquals(
    porProjeto[lA1.projeto].alertas.map((a) => a.codigo),
    [ALERTAS_EMAIL_HOOK.GMAIL_SALVO_HOOK_DESLIGADO],
  );
  assertEquals(
    porProjeto[lA2.projeto].alertas.map((a) => a.codigo),
    [ALERTAS_EMAIL_HOOK.GMAIL_SALVO_HOOK_DESLIGADO],
  );
  assertEquals(
    porProjeto[lB.projeto].alertas.map((a) => a.codigo),
    [ALERTAS_EMAIL_HOOK.HOOK_LIGADO_SEM_REMETENTE],
  );
  for (const lojaC of [lC1, lC2, lC3, lC4]) {
    assertEquals(
      porProjeto[lojaC.projeto].alertas.map((a) => a.codigo),
      [ALERTAS_EMAIL_HOOK.AUTH_SEND_EMAIL_INVALIDA],
      lojaC.projeto,
    );
  }
});

Deno.test("Grupo 4 — Múltiplos alertas + lote de 12 lojas (concorrência <= 6, tokens próprios, zero vazamento)", async () => {
  assertEquals(CONCORRENCIA_EMAIL_HOOK, 6);

  const lojas = Array.from({ length: 12 }, (_, i) =>
    lojaFake(
      i + 1,
      i === 0
        ? "SUPABASE_ACCESS_TOKEN_IKCOUS"
        : i === 1
          ? "SUPABASE_ACCESS_TOKEN_SAVY"
          : "SUPABASE_ACCESS_TOKEN_LOJAS",
    ),
  );
  const env = {
    SUPABASE_ACCESS_TOKEN_IKCOUS: "tk-segredo-ikcous-exclusivo",
    SUPABASE_ACCESS_TOKEN_SAVY: "tk-segredo-savy-exclusivo",
    SUPABASE_ACCESS_TOKEN_LOJAS: "tk-segredo-org-exclusivo",
  };

  let emVoo = 0;
  let maxEmVoo = 0;
  const cenarios = {};
  for (let i = 0; i < lojas.length; i++) {
    const l = lojas[i];
    if (i === 2) {
      // Loja 3: múltiplos alertas simultâneos
      cenarios[l.ref] = {
        configAuth: jsonResp(200, {
          hook_send_email_enabled: false,
          smtp_pass: "SEGREDO_SMTP_PASS_VAZADO",
          hook_send_email_secrets: "SEGREDO_HOOK_HASH_VAZADO",
        }),
        functions: jsonResp(200, [
          { slug: "auth-send-email", status: "ACTIVE", verify_jwt: true },
        ]),
        query: jsonResp(201, [{ gmail_cadastrado: true }]),
      };
    } else if (i === 3) {
      // Loja 4: hook ligado + sem gmail + com SMTP_USER
      cenarios[l.ref] = {
        configAuth: jsonResp(200, { hook_send_email_enabled: true }),
        query: jsonResp(201, [{ gmail_cadastrado: false }]),
        secrets: jsonResp(200, [
          { name: "SMTP_USER", value: "SEGREDO_VALOR_SMTP_USER" },
        ]),
      };
    } else {
      cenarios[l.ref] = {};
    }
  }

  const refsIgnorados = new Set([lojas[11].ref]);
  const { fetchImpl, chamadas } = criarMockApi(cenarios, {
    onCall: async () => {
      emVoo++;
      if (emVoo > maxEmVoo) maxEmVoo = emVoo;
      await new Promise((r) => setTimeout(r, 10));
      emVoo--;
    },
  });

  const res = await conferirEmailHookDaFrota({
    env,
    lojas,
    refsIgnorados,
    fetchImpl,
    esperar: () => Promise.resolve(),
  });

  assertEquals(res.ok, false);
  assert(
    maxEmVoo <= CONCORRENCIA_EMAIL_HOOK && maxEmVoo >= 2,
    `concorrência esperada entre 2 e ${CONCORRENCIA_EMAIL_HOOK}, foi ${maxEmVoo}`,
  );

  // Loja 12 ignorada por estar fora do ar
  const r12 = res.resultados.find((r) => r.projeto === lojas[11].projeto);
  assertEquals(r12.estado, "IGNORADA_FORA_DO_AR");
  assertEquals(r12.ok, true);
  assertEquals(
    chamadas.filter((c) => c.pathname.includes(lojas[11].ref)).length,
    0,
  );

  // Loja 3 tem 2 alertas simultâneos
  const r3 = res.resultados.find((r) => r.projeto === lojas[2].projeto);
  assertEquals(r3.alertas.map((a) => a.codigo).sort(), [
    ALERTAS_EMAIL_HOOK.AUTH_SEND_EMAIL_INVALIDA,
    ALERTAS_EMAIL_HOOK.GMAIL_SALVO_HOOK_DESLIGADO,
  ]);

  // Cada loja usou exclusivamente o seu token
  for (const c of chamadas) {
    if (c.pathname.includes(lojas[0].ref)) {
      assertEquals(c.auth, `Bearer ${env.SUPABASE_ACCESS_TOKEN_IKCOUS}`);
    } else if (c.pathname.includes(lojas[1].ref)) {
      assertEquals(c.auth, `Bearer ${env.SUPABASE_ACCESS_TOKEN_SAVY}`);
    } else {
      assertEquals(c.auth, `Bearer ${env.SUPABASE_ACCESS_TOKEN_LOJAS}`);
    }
  }

  // Zero vazamento de tokens ou segredos
  const serializado = JSON.stringify(res);
  for (const segredo of [
    env.SUPABASE_ACCESS_TOKEN_IKCOUS,
    env.SUPABASE_ACCESS_TOKEN_SAVY,
    env.SUPABASE_ACCESS_TOKEN_LOJAS,
    "SENHA_SMTP_SECRETA_NAO_VAZAR",
    "HASH_SECRETO_DO_HOOK_NAO_VAZAR",
    "VALOR_SECRETO_SMTP_NAO_VAZAR",
    "SEGREDO_SMTP_PASS_VAZADO",
    "SEGREDO_HOOK_HASH_VAZADO",
    "SEGREDO_VALOR_SMTP_NAO_VAZAR",
    "SEGREDO_VALOR_SMTP_USER",
  ]) {
    assert(!serializado.includes(segredo), `vazou segredo: ${segredo}`);
  }
});

Deno.test("Grupo 5 — Falha fechada: SEM_TOKEN, SEM_ACESSO (401/403 sem retry/fallback), LEITURA_FALHOU (corpo nunca vaza), ref inválido, redirect:error e retry 429/5xx", async () => {
  const lSemToken = lojaFake(1, "SUPABASE_ACCESS_TOKEN_EXCLUSIVO_AUSENTE");
  const lTokenVazio = lojaFake(9, "SUPABASE_ACCESS_TOKEN_VAZIO");
  const l401 = lojaFake(2, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const l403 = lojaFake(3, "SUPABASE_ACCESS_TOKEN_EXCLUSIVO_403");
  const lCorpoRuim = lojaFake(4, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const lRedirect = lojaFake(5, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const lTimeout = lojaFake(6, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const lRetryOk = lojaFake(7, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const l500Persistente = lojaFake(10, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const lRefInvalido = { ...lojaFake(8), ref: "../invalido" };

  const env = {
    SUPABASE_ACCESS_TOKEN_LOJAS: "tk-org-principal",
    SUPABASE_ACCESS_TOKEN_EXCLUSIVO_403: "tk-exclusivo-403",
    SUPABASE_ACCESS_TOKEN_VAZIO: "   ",
    SUPABASE_ACCESS_TOKEN_RESERVA: "tk-outro-nunca-tentar",
  };

  let tentativasRetryOk = 0;
  let tentativas500 = 0;
  const esperasRegistradas = [];
  const chamadasAuthPorRef = { [l401.ref]: 0, [l403.ref]: 0 };

  const { fetchImpl, chamadas } = criarMockApi({
    [l401.ref]: {
      configAuth: () => {
        chamadasAuthPorRef[l401.ref]++;
        return jsonResp(401, { secret: "CORPO_401_SECRETO" });
      },
    },
    [l403.ref]: {
      configAuth: () => {
        chamadasAuthPorRef[l403.ref]++;
        return jsonResp(403, { secret: "CORPO_403_SECRETO" });
      },
    },
    [lCorpoRuim.ref]: {
      configAuth: jsonResp(200, "NAO_E_JSON_CORPO_CRU_SECRETO"),
    },
    [lRedirect.ref]: {
      configAuth: jsonResp(302, "REDIRECIONAMENTO_CRU_SECRETO", {
        location: "https://evil.example/steal",
      }),
    },
    [lTimeout.ref]: {
      configAuth: () => new Promise(() => {}),
    },
    [lRetryOk.ref]: {
      configAuth: () => {
        tentativasRetryOk++;
        if (tentativasRetryOk === 1) {
          return jsonResp(429, "rate limit", { "retry-after": "2" });
        }
        if (tentativasRetryOk === 2) {
          return jsonResp(503, "indisponivel");
        }
        return jsonResp(200, { hook_send_email_enabled: true });
      },
    },
    [l500Persistente.ref]: {
      configAuth: () => {
        tentativas500++;
        return new Response("ERRO_500_CORPO_CRU", {
          status: 500,
          headers: { "retry-after": "nao-eh-numero" },
        });
      },
    },
  });

  const res = await conferirEmailHookDaFrota({
    env,
    lojas: [
      lSemToken,
      lTokenVazio,
      l401,
      l403,
      lCorpoRuim,
      lRedirect,
      lTimeout,
      lRetryOk,
      l500Persistente,
      lRefInvalido,
    ],
    fetchImpl,
    timeoutMs: 25,
    esperasDeNovaTentativaMs: [150, 350],
    esperar: (ms) => {
      esperasRegistradas.push(ms);
      return Promise.resolve();
    },
  });

  assertEquals(res.ok, false);
  const porProjeto = Object.fromEntries(
    res.resultados.map((r) => [r.projeto, r]),
  );

  // SEM_TOKEN: 0 chamadas (ausente e vazio)
  assertEquals(porProjeto[lSemToken.projeto].estado, "SEM_TOKEN");
  assertEquals(porProjeto[lSemToken.projeto].ok, false);
  assertEquals(porProjeto[lTokenVazio.projeto].estado, "SEM_TOKEN");
  assertEquals(porProjeto[lTokenVazio.projeto].ok, false);
  assertEquals(
    chamadas.filter((c) => c.pathname.includes(lSemToken.ref)).length,
    0,
  );
  assertEquals(
    chamadas.filter((c) => c.pathname.includes(lTokenVazio.ref)).length,
    0,
  );

  // 500 persistente: esgota retries e falha fechado sem vazar corpo
  assertEquals(porProjeto[l500Persistente.projeto].estado, "LEITURA_FALHOU");
  assertEquals(tentativas500, 3);

  // ref inválido: 0 chamadas antes de fetch
  assertEquals(porProjeto[lRefInvalido.projeto].estado, "LEITURA_FALHOU");
  assertEquals(porProjeto[lRefInvalido.projeto].ok, false);
  assertEquals(
    chamadas.filter((c) => c.pathname.includes("invalido")).length,
    0,
  );

  // 401/403: SEM_ACESSO, exatamente 1 tentativa cada, sem fallback cruzado e sem chamadas seguintes
  assertEquals(porProjeto[l401.projeto].estado, "SEM_ACESSO");
  assertEquals(porProjeto[l403.projeto].estado, "SEM_ACESSO");
  assertEquals(chamadasAuthPorRef[l401.ref], 1);
  assertEquals(chamadasAuthPorRef[l403.ref], 1);
  assertEquals(chamadas.filter((c) => c.pathname.includes(l401.ref)).length, 1);
  assertEquals(chamadas.filter((c) => c.pathname.includes(l403.ref)).length, 1);

  // Corpo inválido, redirect e timeout: LEITURA_FALHOU sem vazar corpo
  assertEquals(porProjeto[lCorpoRuim.projeto].estado, "LEITURA_FALHOU");
  assertEquals(porProjeto[lRedirect.projeto].estado, "LEITURA_FALHOU");
  assertEquals(porProjeto[lTimeout.projeto].estado, "LEITURA_FALHOU");
  const textoTotal = JSON.stringify(res);
  for (const vazamento of [
    "CORPO_401_SECRETO",
    "CORPO_403_SECRETO",
    "NAO_E_JSON_CORPO_CRU_SECRETO",
    "REDIRECIONAMENTO_CRU_SECRETO",
    "ERRO_500_CORPO_CRU",
    "tk-org-principal",
    "tk-exclusivo-403",
    "tk-outro-nunca-tentar",
  ]) {
    assert(!textoTotal.includes(vazamento), `não deve vazar: ${vazamento}`);
  }

  // Retry: lRetryOk recuperou após 429 (Retry-After: 2 -> 2000ms) e 503 (350ms)
  assertEquals(porProjeto[lRetryOk.projeto].estado, "OK");
  assertEquals(porProjeto[lRetryOk.projeto].ok, true);
  assert(
    esperasRegistradas.includes(2000),
    `esperava 2000ms do Retry-After, veio ${esperasRegistradas}`,
  );

  // Toda chamada exigiu redirect: "error"
  assert(chamadas.length > 0);
  for (const c of chamadas) {
    assertEquals(c.redirect, "error", `redirect:error faltou em ${c.url}`);
  }
});

Deno.test("Grupo 6 — Integração conferirFrota + main(['--sha', SHA, '--email-hook']) retornando 0 e 1", async () => {
  const envOk = {
    FROTA_TIMEOUT_MS: "1000",
    GITHUB_STEP_SUMMARY: "",
    SUPABASE_ACCESS_TOKEN_IKCOUS: "tk-caf-integracao",
    SUPABASE_ACCESS_TOKEN_SAVY: "tk-savy-integracao",
  };

  // Caso A: ambas saudáveis -> exit 0
  {
    const { fetchImpl } = criarFetchFrota({
      apiPorRef: {
        [REF_CAF]: {},
        [REF_SAVY]: {},
      },
    });
    const logs = [];
    const antes = console.log;
    console.log = (...a) => logs.push(a.join(" "));
    let codigo;
    try {
      codigo = await mainFrota(["--sha", SHA, "--email-hook"], envOk, {
        fetchImpl,
        esperar: () => Promise.resolve(),
      });
    } finally {
      console.log = antes;
    }
    assertEquals(codigo, 0);
    const saida = logs.join("\n");
    assertStringIncludes(saida, "auth-send-email");
    assert(!saida.includes("tk-caf-integracao"));
    assert(!saida.includes("tk-savy-integracao"));
  }

  // Caso B: loja fora do ar (adormecida) na frota -> ignorada no email-hook -> exit 0 sem ler na Management API
  {
    const { fetchImpl, chamadasApi } = criarFetchFrota({
      savyForaDoAr: true,
      apiPorRef: {
        [REF_CAF]: {},
      },
    });
    const politicaComDorminhoca = { ...POLITICA, lojasQueNuncaDormem: [] };
    const res = await conferirFrota(politicaComDorminhoca, {
      sha: SHA,
      emailHook: true,
      env: { SUPABASE_ACCESS_TOKEN_IKCOUS: "tk-caf-integracao" },
      fetchImpl,
      esperar: () => Promise.resolve(),
    });
    assertEquals(res.ok, true);
    assertEquals(res.emailHook.ok, true);
    const savyRes = res.emailHook.resultados.find((r) => r.ref === REF_SAVY);
    assertEquals(savyRes.estado, "IGNORADA_FORA_DO_AR");
    assertEquals(chamadasApi.filter((u) => u.includes(REF_SAVY)).length, 0);
  }

  // Caso C: alerta na CAF -> exit 1
  {
    const { fetchImpl } = criarFetchFrota({
      apiPorRef: {
        [REF_CAF]: {
          configAuth: jsonResp(200, { hook_send_email_enabled: false }),
          query: jsonResp(201, [{ gmail_cadastrado: true }]),
        },
        [REF_SAVY]: {},
      },
    });
    const logs = [];
    const antes = console.log;
    console.log = (...a) => logs.push(a.join(" "));
    let codigo;
    try {
      codigo = await mainFrota(["--sha", SHA, "--email-hook"], envOk, {
        fetchImpl,
        esperar: () => Promise.resolve(),
      });
    } finally {
      console.log = antes;
    }
    assertEquals(codigo, 1);
    assertStringIncludes(
      logs.join("\n"),
      ALERTAS_EMAIL_HOOK.GMAIL_SALVO_HOOK_DESLIGADO,
    );
  }
});

Deno.test("Grupo 7 — Standalone mainEmailHook e lojas reais de lojas.cjs", async () => {
  const reais = assinantes(carregarLojas());
  assert(reais.length >= 2);
  const { fetchImpl } = criarMockApi({
    [REF_CAF]: {},
    [REF_SAVY]: {},
  });
  const logs = [];
  const antes = console.log;
  console.log = (...a) => logs.push(a.join(" "));
  let codigo;
  try {
    codigo = await mainEmailHook(
      [],
      {
        SUPABASE_ACCESS_TOKEN_IKCOUS: "tk-caf-standalone",
        SUPABASE_ACCESS_TOKEN_SAVY: "tk-savy-standalone",
      },
      { fetchImpl, esperar: () => Promise.resolve() },
    );
  } finally {
    console.log = antes;
  }
  assertEquals(codigo, 0);
  const saida = logs.join("\n");
  assertStringIncludes(saida, "auth-send-email");
  assert(!saida.includes("tk-caf-standalone"));
  assert(!saida.includes("tk-savy-standalone"));
});
