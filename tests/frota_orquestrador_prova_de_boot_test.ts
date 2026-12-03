// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são os nomes de function da própria tabela. */
/**
 * scripts/frota/orquestrador/prova-de-boot.mjs — a prova de que UMA function
 * recém-publicada sobe (29/11/2026, tarefa 11 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - a chamada inofensiva de cada function para na validação DELA: o 4xx
 *    esperado, com o campo do JSON dela — é a prova (a function só responde
 *    depois de carregar os imports);
 *  - 5xx (BOOT_ERROR do gateway, ou erro da própria function) = BOOT; 404 do
 *    gateway = GATEWAY; o 401 do gateway (verify_jwt sem chave) não é o JSON
 *    da function = GATEWAY; HTML ou texto = RESPOSTA_ESTRANHA; 2xx (a chamada
 *    passou da validação) = RESPOSTA_ESTRANHA; a chamada que não volta =
 *    CHAMADA_FALHOU;
 *  - os logs desde o deploy, lidos DEPOIS da chamada (é ela que faz a function
 *    subir): "boot error" e parentes = BOOT; log anterior ao deploy não conta;
 *    logs que não se leem = LOGS_NAO_LIDOS (sem ler, não há prova);
 *  - a auth-send-email (Send Email Hook) responde 500 a todo pedido inválido:
 *    a prova dela é o 500 com o corpo PRÓPRIO `{ error: { http_code: 500,
 *    message } }`, nunca o 503/500 do gateway (com `code`) nem outro corpo;
 *  - a reconciliar-pagamentos sem o segredo no ambiente (503 com o JSON dela)
 *    = SEGREDO_AUSENTE, separado do BOOT;
 *  - function sem chamada inofensiva conhecida não tem prova:
 *    SEM_CHAMADA_INOFENSIVA, sem chamar;
 *  - a tabela cobre toda function publicável dos canais, e cada uma existe.
 *
 * Chamada, logs e relógio são dublês: nenhuma rede.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  CHAMADAS_INOFENSIVAS,
  ESPERA_DOS_LOGS_MS,
  FUNCTIONS_SEM_CHAMADA_INOFENSIVA,
  MOTIVOS_INCERTOS,
  PEDIDO_INOFENSIVO,
  SEGREDOS_EXIGIDOS,
  chamarPelaRede,
  chavePublicaValida,
  listarSegredosPeloSupabase,
  nomesDosSegredos,
  provarBoot,
} from "../scripts/frota/orquestrador/prova-de-boot.mjs";
import { handler as handlerCredenciaisMercadoPago } from "../supabase/functions/credenciais-mercado-pago/index.ts";
import { handler as handlerWebhookMercadoPago } from "../supabase/functions/webhook-mercadopago/index.ts";

const T0 = Date.parse("2026-11-29T18:00:00Z");
const REF = "qwertyuiopasdfghjklz";

function relogioFalso() {
  let t = T0;
  return {
    agora: () => t,
    dormir: async (ms) => {
      t += ms;
    },
  };
}

const resposta = (status, corpo, tipo = "application/json") => ({
  status,
  headers: new Map([["content-type", tipo]]),
  corpo: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
});

/** Monta a prova com uma resposta e uma lista de logs; guarda o que foi pedido. */
function cenario({
  funcao = "criar-pagamento",
  verifyJwt = true,
  r,
  logs = [],
  lerLogs,
  chamar,
  // os NOMES dos segredos da loja (supabase secrets list): por padrão, o da
  // auth-send-email está lá
  listarSegredos = async () => ["SEND_EMAIL_HOOK_SECRET", "SUPABASE_URL"],
} = {}) {
  const relogio = relogioFalso();
  const chamadas = [];
  const leituras = [];
  const ordem = [];
  return {
    chamadas,
    leituras,
    ordem,
    relogio,
    rodar: () =>
      provarBoot({
        ref: REF,
        funcao,
        verifyJwt,
        desdeMs: T0,
        relogio,
        chamar:
          chamar ??
          (async (pedido) => {
            ordem.push("chamar");
            chamadas.push(pedido);
            return r ?? resposta(400, { error: "Corpo inválido." });
          }),
        lerLogs:
          lerLogs ??
          (async (pedido) => {
            ordem.push("logs");
            leituras.push({ ...pedido, quando: relogio.agora() });
            return logs;
          }),
        listarSegredos,
      }),
  };
}

// ------------------------------------------------------------ o caminho

Deno.test("caminho feliz: 400 com o JSON da function e logs limpos = ok, com a evidência", async () => {
  const c = cenario();
  const p = await c.rodar();
  assertEquals(p.ok, true, JSON.stringify(p));
  assertEquals(p.evidencia.status, 400);
  assertEquals(p.evidencia.funcao, "criar-pagamento");
  // a chamada é a inofensiva, para a function e a loja pedidas
  assertEquals(c.chamadas.length, 1);
  assertEquals(c.chamadas[0].ref, REF);
  assertEquals(c.chamadas[0].funcao, "criar-pagamento");
  assertEquals(c.chamadas[0].metodo, PEDIDO_INOFENSIVO.metodo);
  assertEquals(c.chamadas[0].corpo, PEDIDO_INOFENSIVO.corpo);
  // o corpo é JSON quebrado: nenhuma function passa dele para o banco
  assertThrows(() => JSON.parse(PEDIDO_INOFENSIVO.corpo));
  // o literal que o teste da auth-send-email (index_recusa_antecipada_test.ts)
  // reproduz: mudar aqui pede mudar lá
  assertEquals({ ...PEDIDO_INOFENSIVO }, { metodo: "POST", corpo: "{" });
  // os logs vêm DEPOIS da chamada (é ela que sobe a function) e depois da espera
  assertEquals(c.ordem, ["chamar", "logs"]);
  assertEquals(c.leituras[0].desdeMs, T0);
  assertEquals(c.leituras[0].quando, T0 + ESPERA_DOS_LOGS_MS);
});

Deno.test("verify_jwt vai à chamada como veio (o transporte põe a chave pública só quando é true)", async () => {
  const a = cenario({ verifyJwt: true });
  await a.rodar();
  assertEquals(a.chamadas[0].verifyJwt, true);
  const b = cenario({
    funcao: "webhook-mercadopago",
    verifyJwt: false,
    r: resposta(401, { error: "Assinatura inválida." }),
  });
  assertEquals((await b.rodar()).ok, true);
  assertEquals(b.chamadas[0].verifyJwt, false);
  // verify_jwt que não é booleano é uso errado: nada é chamado
  const z = cenario({ verifyJwt: "true" });
  await assertRejects(() => z.rodar(), Error, "verifyJwt");
  assertEquals(z.chamadas.length, 0);
});

Deno.test("cada function aceita SÓ a resposta de validação dela (status e campo)", async () => {
  // credenciais-email confere o admin antes do corpo: 401 com { erro }
  const ok = await cenario({
    funcao: "credenciais-email",
    r: resposta(401, {
      erro: "Não autorizado: só o dono da loja mexe no e-mail da loja.",
    }),
  }).rodar();
  assertEquals(ok.ok, true, JSON.stringify(ok));
  // send-otp-email: 400 com motivo pedido_invalido
  const otp = await cenario({
    funcao: "send-otp-email",
    r: resposta(400, { ok: false, motivo: "pedido_invalido" }),
  }).rodar();
  assertEquals(otp.ok, true, JSON.stringify(otp));
  // mesmo status com outro valor do campo não é a validação esperada
  const outro = await cenario({
    funcao: "send-otp-email",
    r: resposta(400, { ok: false, motivo: "outra_coisa" }),
  }).rodar();
  assertEquals(outro.ok, false);
  assertEquals(outro.motivo, "RESPOSTA_ESTRANHA");
});

// ------------------------------------------------------------ o que para

Deno.test("5xx na chamada inofensiva (BOOT_ERROR do gateway) = BOOT, sem ler logs", async () => {
  const c = cenario({
    r: resposta(503, {
      code: "BOOT_ERROR",
      message: "Function failed to start (please check logs)",
    }),
  });
  const p = await c.rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "BOOT");
  assertEquals(p.evidencia.status, 503);
  assertEquals(p.evidencia.codigo, "BOOT_ERROR");
  assertEquals(c.leituras.length, 0);
});

Deno.test("5xx com o JSON da própria function também é BOOT (nunca aceito como validação)", async () => {
  // 503 com { error } numa function que não o tem como validação: BOOT
  const p = await cenario({
    r: resposta(503, { error: "Ambiente mal configurado." }),
  }).rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "BOOT");
  const q = await cenario({
    r: resposta(500, "Internal Server Error", "text/plain"),
  }).rodar();
  assertEquals(q.motivo, "BOOT");
});

Deno.test("reconciliar-pagamentos sem o segredo no ambiente (503 com o JSON DELA) = SEGREDO_AUSENTE, não BOOT — e continua parando", async () => {
  const c = cenario({
    funcao: "reconciliar-pagamentos",
    verifyJwt: false,
    r: resposta(503, { error: "Ambiente mal configurado." }),
  });
  const p = await c.rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "SEGREDO_AUSENTE");
  assertEquals(p.evidencia.status, 503);
  // não é prova de boot: os logs nem se leem
  assertEquals(c.leituras.length, 0);
  // o BOOT_ERROR do gateway (503 com `code`) continua BOOT
  const g = await cenario({
    funcao: "reconciliar-pagamentos",
    verifyJwt: false,
    r: resposta(503, {
      code: "BOOT_ERROR",
      message: "Function failed to start",
    }),
  }).rodar();
  assertEquals(g.motivo, "BOOT");
  // 503 com outro texto também é BOOT
  const o = await cenario({
    funcao: "reconciliar-pagamentos",
    verifyJwt: false,
    r: resposta(503, { error: "outra coisa" }),
  }).rodar();
  assertEquals(o.motivo, "BOOT");
  // o mesmo texto noutro status não é a falta de segredo
  const s = await cenario({
    funcao: "reconciliar-pagamentos",
    verifyJwt: false,
    r: resposta(500, { error: "Ambiente mal configurado." }),
  }).rodar();
  assertEquals(s.motivo, "BOOT");
});

Deno.test("auth-send-email: o 500 com o corpo PRÓPRIO do hook é a prova; o 503/500 do gateway ou outro corpo é BOOT", async () => {
  const doHook = {
    error: {
      http_code: 500,
      message:
        "Não foi possível enviar o e-mail agora. Tente de novo em instantes.",
    },
  };
  const ok = cenario({
    funcao: "auth-send-email",
    verifyJwt: false,
    r: resposta(500, doHook),
  });
  const p = await ok.rodar();
  assertEquals(p.ok, true, JSON.stringify(p));
  assertEquals(p.evidencia.status, 500);
  // a chamada é a inofensiva de sempre, sem chave (verify_jwt = false)
  assertEquals(ok.chamadas[0].verifyJwt, false);
  assertEquals(ok.chamadas[0].corpo, PEDIDO_INOFENSIVO.corpo);
  assertEquals(ok.ordem, ["chamar", "logs"]);
  for (const [r, porque] of [
    [
      resposta(503, {
        code: "BOOT_ERROR",
        message: "Function failed to start (please check logs)",
      }),
      "BOOT_ERROR do gateway",
    ],
    [
      resposta(500, { code: "WORKER_ERROR", message: "worker error" }),
      "500 do gateway com code",
    ],
    [resposta(500, { ...doHook, code: "X" }), "corpo do hook com code"],
    [resposta(500, { ...doHook, msg: "X" }), "corpo do hook com msg"],
    [resposta(500, { error: { http_code: 400, message: "x" } }), "http_code"],
    [resposta(500, { error: { http_code: 500 } }), "sem message"],
    [resposta(500, { error: { http_code: 500, message: "" } }), "vazia"],
    [resposta(500, { error: "texto" }), "error não é objeto"],
    [resposta(500, { error: null }), "error nulo"],
    [resposta(500, "Internal Server Error", "text/plain"), "texto"],
  ]) {
    const q = await cenario({
      funcao: "auth-send-email",
      verifyJwt: false,
      r,
    }).rodar();
    assertEquals(q.ok, false, porque);
    assertEquals(q.motivo, "BOOT", porque);
  }
  // o corpo dela noutro status não é a resposta dela
  const x = await cenario({
    funcao: "auth-send-email",
    verifyJwt: false,
    r: resposta(400, doHook),
  }).rodar();
  assertEquals(x.ok, false);
  assertEquals(x.motivo, "RESPOSTA_ESTRANHA");
  // boot error nos logs continua BOOT mesmo com o 500 certo
  const l = await cenario({
    funcao: "auth-send-email",
    verifyJwt: false,
    r: resposta(500, doHook),
    logs: [{ quando: T0 + 1, mensagem: "worker boot error" }],
  }).rodar();
  assertEquals(l.motivo, "BOOT");
});

Deno.test("R1 auth-send-email SEM o segredo no ambiente: o 500 é igual ao da recusa, mas o log `segredo_ausente` desde a publicação = SEGREDO_AUSENTE (nunca ok)", async () => {
  const doHook = {
    error: {
      http_code: 500,
      message:
        "Não foi possível enviar o e-mail agora. Tente de novo em instantes.",
    },
  };
  // o log que a function escreve sem SEND_EMAIL_HOOK_SECRET (index.ts:
  // `auth-send-email: ${codigo} <ms>ms`, provado por index_codigo_da_falha_no_log_test.ts)
  const sem = cenario({
    funcao: "auth-send-email",
    verifyJwt: false,
    r: resposta(500, doHook),
    logs: [
      { quando: T0 + 1000, mensagem: "auth-send-email: segredo_ausente 3ms" },
    ],
  });
  const p = await sem.rodar();
  assertEquals(p.ok, false, JSON.stringify(p));
  assertEquals(p.motivo, "SEGREDO_AUSENTE");
  assertEquals(p.evidencia.status, 500);
  assertEquals(p.evidencia.logs, ["auth-send-email: segredo_ausente 3ms"]);
  // a recusa pela assinatura (o segredo está lá) continua sendo a prova
  const com = await cenario({
    funcao: "auth-send-email",
    verifyJwt: false,
    r: resposta(500, doHook),
    logs: [
      {
        quando: T0 + 1000,
        mensagem: "auth-send-email: assinatura_invalida 2ms",
      },
    ],
  }).rodar();
  assertEquals(com.ok, true, JSON.stringify(com));
  // o log de ANTES da publicação (a versão anterior sem segredo) não conta
  const antes = await cenario({
    funcao: "auth-send-email",
    verifyJwt: false,
    r: resposta(500, doHook),
    logs: [
      { quando: T0 - 1, mensagem: "auth-send-email: segredo_ausente 3ms" },
    ],
  }).rodar();
  assertEquals(antes.ok, true, JSON.stringify(antes));
  // a regra é da auth-send-email: noutra function o texto não decide nada
  const outra = await cenario({
    logs: [{ quando: T0 + 1000, mensagem: "segredo_ausente" }],
  }).rodar();
  assertEquals(outra.ok, true, JSON.stringify(outra));
});

Deno.test("404 do gateway (function não encontrada) = GATEWAY", async () => {
  const p = await cenario({
    r: resposta(404, {
      code: "NOT_FOUND",
      message: "Requested function was not found",
    }),
  }).rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "GATEWAY");
  assertEquals(p.evidencia.status, 404);
});

Deno.test("401 do gateway (verify_jwt sem chave) não é o JSON da function = GATEWAY, mesmo onde a function responde 401", async () => {
  const p = await cenario({
    funcao: "credenciais-email",
    r: resposta(401, { code: 401, message: "Missing authorization header" }),
  }).rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "GATEWAY");
  const q = await cenario({ r: resposta(401, { msg: "Invalid JWT" }) }).rodar();
  assertEquals(q.motivo, "GATEWAY");
});

Deno.test("HTML, texto ou JSON quebrado na resposta = RESPOSTA_ESTRANHA", async () => {
  const html = await cenario({
    r: resposta(400, "<html><body>erro</body></html>", "text/html"),
  }).rodar();
  assertEquals(html.ok, false);
  assertEquals(html.motivo, "RESPOSTA_ESTRANHA");
  const quebrado = await cenario({
    r: resposta(400, "{nao", "application/json"),
  }).rodar();
  assertEquals(quebrado.motivo, "RESPOSTA_ESTRANHA");
});

Deno.test("2xx: a chamada passou da validação — nunca é prova, PARA", async () => {
  const p = await cenario({ r: resposta(200, { ok: true }) }).rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "RESPOSTA_ESTRANHA");
});

Deno.test("a chamada que não volta (rede) = CHAMADA_FALHOU", async () => {
  const p = await cenario({
    chamar: async () => {
      throw new Error("ECONNRESET");
    },
  }).rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "CHAMADA_FALHOU");
});

Deno.test("boot error nos logs desde o deploy = BOOT, mesmo com a chamada certa", async () => {
  for (const mensagem of [
    "boot error: worker failed to boot",
    "event loop error: Uncaught SyntaxError: Unexpected token",
    "worker boot error: failed to bootstrap runtime",
    'Cannot find module "npm:nodemailer@6"',
    "BOOT_ERROR",
  ]) {
    const p = await cenario({
      logs: [{ quando: T0 + 1000, mensagem }],
    }).rodar();
    assertEquals(p.ok, false, mensagem);
    assertEquals(p.motivo, "BOOT", mensagem);
    assertEquals(p.evidencia.logs, [mensagem]);
  }
});

Deno.test("log de ANTES do deploy não conta; log comum depois dele não para", async () => {
  const p = await cenario({
    logs: [
      { quando: T0 - 1, mensagem: "boot error: a versão anterior" },
      {
        quando: new Date(T0 + 5).toISOString(),
        mensagem: "criar-pagamento: Corpo inválido",
      },
      "linha sem data e sem erro",
    ],
  }).rodar();
  assertEquals(p.ok, true, JSON.stringify(p));
  assertEquals(p.evidencia.logsLidos, 2);
});

Deno.test("logs que não se leem (erro ou formato errado) = LOGS_NAO_LIDOS: sem logs não há prova", async () => {
  const a = await cenario({
    lerLogs: async () => {
      throw new Error("HTTP 403");
    },
  }).rodar();
  assertEquals(a.ok, false);
  assertEquals(a.motivo, "LOGS_NAO_LIDOS");
  const b = await cenario({ lerLogs: async () => ({ linhas: [] }) }).rodar();
  assertEquals(b.motivo, "LOGS_NAO_LIDOS");
});

Deno.test("function sem chamada inofensiva conhecida = SEM_CHAMADA_INOFENSIVA, sem chamar nada", async () => {
  const c = cenario({ funcao: "inventada" });
  const p = await c.rodar();
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "SEM_CHAMADA_INOFENSIVA");
  assertEquals(c.chamadas.length, 0);
  assertEquals(c.leituras.length, 0);
  // a auth-send-email ganhou prova própria: saiu da lista das sem chamada
  assert(!Object.hasOwn(FUNCTIONS_SEM_CHAMADA_INOFENSIVA, "auth-send-email"));
  assert(Object.hasOwn(CHAMADAS_INOFENSIVAS, "auth-send-email"));
});

// ------------------------------------------------------------ a tabela

Deno.test("a tabela cobre TODA function publicável dos canais (com chamada ou declarada sem), e cada uma existe no repositório", () => {
  const canais = JSON.parse(
    Deno.readTextFileSync(
      new URL("../scripts/frota/canais-de-backend.json", import.meta.url),
    ),
  );
  const publicaveis = new Set(
    Object.values(canais.canais).flatMap((c) => c.functionsPublicaveis ?? []),
  );
  assert(publicaveis.size > 0);
  for (const nome of publicaveis) {
    const com = Object.hasOwn(CHAMADAS_INOFENSIVAS, nome);
    const sem = Object.hasOwn(FUNCTIONS_SEM_CHAMADA_INOFENSIVA, nome);
    assert(com !== sem, `${nome}: precisa estar em UMA das duas tabelas`);
  }
  for (const nome of [
    ...Object.keys(CHAMADAS_INOFENSIVAS),
    ...Object.keys(FUNCTIONS_SEM_CHAMADA_INOFENSIVA),
  ]) {
    const fonte = Deno.readTextFileSync(
      new URL(`../supabase/functions/${nome}/index.ts`, import.meta.url),
    );
    const esperado = CHAMADAS_INOFENSIVAS[nome];
    if (!esperado) continue;
    // o texto da validação esperada está no código dela (a tabela não envelhece calada)
    assert(
      fonte.includes(esperado.noCodigo),
      `${nome}: "${esperado.noCodigo}" não está no index.ts`,
    );
    // 4xx, ou o 500 de corpo próprio do Send Email Hook (formato conferido)
    for (const s of esperado.status)
      assert(
        (s >= 400 && s < 500) ||
          (s === 500 && esperado.formato === "ERRO_DO_HOOK"),
        `${nome}: ${s}`,
      );
    if (esperado.segredoAusente)
      assert(
        fonte.includes(esperado.segredoAusente.noCodigo),
        `${nome}: "${esperado.segredoAusente.noCodigo}" não está no index.ts`,
      );
    if (esperado.segredoAusenteNoLog)
      assert(
        fonte.includes(esperado.segredoAusenteNoLog.noCodigo),
        `${nome}: "${esperado.segredoAusenteNoLog.noCodigo}" não está no index.ts`,
      );
  }
  // a auth-send-email tem a marca no log (R1 da revisão do 2e)
  assertEquals(
    CHAMADAS_INOFENSIVAS["auth-send-email"].segredoAusenteNoLog?.log,
    "segredo_ausente",
  );
});

// ------------------------------------------------- o transporte (01/12)
// Decisão da hub (01/12/2026): a prova vale pela RESPOSTA da chamada
// inofensiva (o padrão das releases 1.5.252–1.5.256); os logs são opcionais.
// O transporte real chama a URL da function da loja com a chave PÚBLICA da
// vitrine (o inventário do portão) — nunca segredo.

const PUBLICAVEL = ["sb", "publishable", "AbCdEf0123456789xyzQW"].join("_");
const SECRETA = ["sb", "secret", "AbCdEf0123456789xyzQW"].join("_");
const PAT = ["sbp", "0123456789abcdef0123456789abcdef01234567"].join("_");
const b64 = (o) =>
  btoa(JSON.stringify(o))
    .replace(/=+$/, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
const jwt = (role) =>
  [
    b64({ alg: "HS256", typ: "JWT" }),
    b64({ role, iss: "supabase" }),
    "assinatura",
  ].join(".");
const ANON = jwt("anon");
const SERVICE = jwt("service_role");

/** Um fetch de mentira que guarda o pedido e responde `r` (ou espera o aborto). */
function fetchFalso({
  status = 400,
  corpo = { error: "Corpo inválido." },
  pendura = false,
} = {}) {
  const pedidos = [];
  const fetchImpl = (url, init) => {
    pedidos.push({ url, init });
    if (pendura)
      return new Promise((_ok, falha) => {
        init.signal.addEventListener("abort", () => falha(init.signal.reason));
      });
    return Promise.resolve(
      new Response(JSON.stringify(corpo), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  };
  return { fetchImpl, pedidos };
}

const cabecalhos = (p) => Object.fromEntries(new Headers(p.init.headers));

Deno.test("sem lerLogs a prova vale pela RESPOSTA: 400 da function = ok, sem espera nem leitura de logs", async () => {
  const relogio = relogioFalso();
  const p = await provarBoot({
    ref: REF,
    funcao: "criar-pagamento",
    verifyJwt: true,
    desdeMs: T0,
    relogio,
    chamar: async () => resposta(400, { error: "Corpo inválido." }),
  });
  assertEquals(p.ok, true, JSON.stringify(p));
  assertEquals(p.evidencia.logsLidos, null);
  assertEquals(relogio.agora(), T0, "sem logs, nada a esperar");
  // lerLogs que veio tem de ser função
  await assertRejects(
    () =>
      provarBoot({
        ref: REF,
        funcao: "criar-pagamento",
        verifyJwt: true,
        desdeMs: T0,
        relogio,
        chamar: async () => resposta(400, { error: "Corpo inválido." }),
        lerLogs: "não",
      }),
    Error,
    "lerLogs",
  );
});

Deno.test("sem lerLogs, 5xx (BOOT_ERROR, 500, 502) continua BOOT — a resposta de boot nunca é 'subiu'", async () => {
  for (const [status, corpo] of [
    [503, { code: "BOOT_ERROR", message: "Function failed to start" }],
    [500, { message: "Internal Server Error" }],
    [502, "Bad Gateway"],
  ]) {
    const p = await provarBoot({
      ref: REF,
      funcao: "criar-pagamento",
      verifyJwt: true,
      desdeMs: T0,
      relogio: relogioFalso(),
      chamar: async () => resposta(status, corpo),
    });
    assertEquals(p.ok, false, String(status));
    assertEquals(p.motivo, "BOOT", String(status));
    assert(!MOTIVOS_INCERTOS.includes(p.motivo));
  }
});

Deno.test("TIMEOUT da chamada = FALHOU (a function não respondeu); rede e resposta ilegível = INCERTO", async () => {
  const p = await provarBoot({
    ref: REF,
    funcao: "criar-pagamento",
    verifyJwt: true,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar: async () => {
      throw new DOMException("signal timed out", "TimeoutError");
    },
  });
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "TIMEOUT");
  assert(!MOTIVOS_INCERTOS.includes("TIMEOUT"));
  assertEquals([...MOTIVOS_INCERTOS].sort(), [
    "CHAMADA_FALHOU",
    "RESPOSTA_ESTRANHA",
    // a lista de segredos da loja que não se leu (achado 3, 01/12)
    "SEGREDOS_NAO_LIDOS",
  ]);
});

Deno.test("chavePublicaValida: só a publicável (sb_publishable_) ou o JWT de papel anon — nunca secreta, token de acesso ou service_role", () => {
  assert(chavePublicaValida(PUBLICAVEL));
  assert(chavePublicaValida(ANON));
  for (const c of [
    SECRETA,
    PAT,
    SERVICE,
    "",
    null,
    undefined,
    "eyJ.lixo.x",
    jwt("authenticated"),
  ])
    assert(!chavePublicaValida(c), String(c).slice(0, 20));
});

Deno.test("transporte real: POST na URL da function da loja, corpo inofensivo, a chave PÚBLICA no apikey (e Bearer só se for o JWT anon) — com verify_jwt false, nenhuma chave", async () => {
  // a publicável não é JWT: vai só no apikey (como o supabase-js sem sessão)
  let f = fetchFalso();
  let chamar = chamarPelaRede({
    chavePublicaDe: () => PUBLICAVEL,
    fetchImpl: f.fetchImpl,
  });
  const r = await chamar({
    ref: REF,
    funcao: "criar-pagamento",
    verifyJwt: true,
    ...PEDIDO_INOFENSIVO,
  });
  assertEquals(r.status, 400);
  assertEquals(JSON.parse(r.corpo), { error: "Corpo inválido." });
  assertEquals(
    f.pedidos[0].url,
    `https://${REF}.supabase.co/functions/v1/criar-pagamento`,
  );
  assertEquals(f.pedidos[0].init.method, "POST");
  assertEquals(f.pedidos[0].init.body, "{");
  assert(f.pedidos[0].init.signal instanceof AbortSignal);
  assertEquals(cabecalhos(f.pedidos[0]), {
    apikey: PUBLICAVEL,
    "content-type": "application/json",
  });
  // o JWT anon (chave antiga) vai também no Authorization
  f = fetchFalso();
  chamar = chamarPelaRede({
    chavePublicaDe: () => ANON,
    fetchImpl: f.fetchImpl,
  });
  await chamar({
    ref: REF,
    funcao: "send-otp-email",
    verifyJwt: true,
    ...PEDIDO_INOFENSIVO,
  });
  assertEquals(cabecalhos(f.pedidos[0]).authorization, `Bearer ${ANON}`);
  assertEquals(cabecalhos(f.pedidos[0]).apikey, ANON);
  // verify_jwt false: nenhuma chave sai (nem é pedida)
  f = fetchFalso();
  let pedidas = 0;
  chamar = chamarPelaRede({
    chavePublicaDe: () => {
      pedidas++;
      return PUBLICAVEL;
    },
    fetchImpl: f.fetchImpl,
  });
  await chamar({
    ref: REF,
    funcao: "webhook-mercadopago",
    verifyJwt: false,
    ...PEDIDO_INOFENSIVO,
  });
  assertEquals(cabecalhos(f.pedidos[0]), {
    "content-type": "application/json",
  });
  assertEquals(pedidas, 0);
});

Deno.test("transporte real recusa chave que não é PÚBLICA (secreta, token de acesso, service_role, ausente) ANTES de qualquer rede — canário: nenhuma sai", async () => {
  for (const chave of [SECRETA, PAT, SERVICE, null, undefined]) {
    const f = fetchFalso();
    const chamar = chamarPelaRede({
      chavePublicaDe: () => chave,
      fetchImpl: f.fetchImpl,
    });
    await assertRejects(
      () =>
        chamar({
          ref: REF,
          funcao: "criar-pagamento",
          verifyJwt: true,
          ...PEDIDO_INOFENSIVO,
        }),
      Error,
      "chave pública",
    );
    assertEquals(f.pedidos, [], String(chave).slice(0, 12));
  }
  // e a prova que recebe essa recusa não é "subiu"
  const p = await provarBoot({
    ref: REF,
    funcao: "criar-pagamento",
    verifyJwt: true,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar: chamarPelaRede({
      chavePublicaDe: () => SECRETA,
      fetchImpl: fetchFalso().fetchImpl,
    }),
  });
  assertEquals(p.ok, false);
  // canário: nada com cara de segredo na evidência
  const texto = JSON.stringify(p);
  for (const marca of ["sbp_", "sb_secret", "service_role", SECRETA])
    assert(!texto.includes(marca), marca);
});

Deno.test("transporte real: a function que não responde no prazo vira TIMEOUT na prova (FALHOU, não incerto)", async () => {
  const f = fetchFalso({ pendura: true });
  const p = await provarBoot({
    ref: REF,
    funcao: "criar-pagamento",
    verifyJwt: true,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar: chamarPelaRede({
      chavePublicaDe: () => PUBLICAVEL,
      fetchImpl: f.fetchImpl,
      timeoutMs: 20,
    }),
  });
  assertEquals(p.ok, false);
  assertEquals(p.motivo, "TIMEOUT");
  assertEquals(f.pedidos.length, 1);
});

Deno.test("transporte real: ref ou function fora do formato é recusado antes da rede", async () => {
  const f = fetchFalso();
  const chamar = chamarPelaRede({
    chavePublicaDe: () => PUBLICAVEL,
    fetchImpl: f.fetchImpl,
  });
  for (const [ref, funcao] of [
    ["evil.com/x", "criar-pagamento"],
    [REF, "../admin"],
    [REF.toUpperCase(), "criar-pagamento"],
  ])
    await assertRejects(
      () => chamar({ ref, funcao, verifyJwt: false, ...PEDIDO_INOFENSIVO }),
      Error,
    );
  assertEquals(f.pedidos, []);
});

// ------------- achado 3 (01/12): o segredo da auth-send-email, pelo NOME

const DO_HOOK = {
  error: {
    http_code: 500,
    message:
      "Não foi possível enviar o e-mail agora. Tente de novo em instantes.",
  },
};
/** Um digest de mentira: nunca pode aparecer no que a prova devolve. */
const DIGEST = "f".repeat(64);

Deno.test("achado 3: auth-send-email SEM o segredo exigido (a lista de nomes não o tem) = SEGREDO_AUSENTE, mesmo com o 500 certo e SEM ler logs — nunca 'subiu'", async () => {
  const pedidos = [];
  // sem leitura de logs (o padrão da frota desde 01/12)
  const p = await provarBoot({
    ref: REF,
    funcao: "auth-send-email",
    verifyJwt: false,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar: async () => resposta(500, DO_HOOK),
    listarSegredos: async (pedido) => {
      pedidos.push(pedido);
      return ["SUPABASE_URL", "SMTP_HOST"];
    },
  });
  assertEquals(p.ok, false, JSON.stringify(p));
  assertEquals(p.motivo, "SEGREDO_AUSENTE");
  assertEquals(p.evidencia.segredosAusentes, ["SEND_EMAIL_HOOK_SECRET"]);
  assertEquals(pedidos, [{ ref: REF }]);
  assert(!MOTIVOS_INCERTOS.includes("SEGREDO_AUSENTE"), "ausente é falha");
  // com o segredo na lista: a resposta + o nome = subiu
  const ok = await provarBoot({
    ref: REF,
    funcao: "auth-send-email",
    verifyJwt: false,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar: async () => resposta(500, DO_HOOK),
    listarSegredos: async () => ["SEND_EMAIL_HOOK_SECRET"],
  });
  assertEquals(ok.ok, true, JSON.stringify(ok));
});

Deno.test("achado 3: a lista de segredos que não se lê (comando falhou, saída que não é lista de nomes, ou sem leitor) = SEGREDOS_NAO_LIDOS, INCERTO (código 3)", async () => {
  assert(MOTIVOS_INCERTOS.includes("SEGREDOS_NAO_LIDOS"));
  for (const [listarSegredos, porque] of [
    [
      async () => {
        throw new Error("supabase secrets list falhou (código 1)");
      },
      "lançou",
    ],
    [async () => "SEND_EMAIL_HOOK_SECRET", "texto"],
    [async () => [{ name: "SEND_EMAIL_HOOK_SECRET" }], "objetos"],
    [async () => null, "nulo"],
    [undefined, "sem leitor"],
  ]) {
    const p = await provarBoot({
      ref: REF,
      funcao: "auth-send-email",
      verifyJwt: false,
      desdeMs: T0,
      relogio: relogioFalso(),
      chamar: async () => resposta(500, DO_HOOK),
      ...(listarSegredos ? { listarSegredos } : {}),
    });
    assertEquals(p.ok, false, porque);
    assertEquals(p.motivo, "SEGREDOS_NAO_LIDOS", porque);
  }
});

Deno.test("achado 3: function sem segredo exigido (criar-pagamento) nem pergunta pela lista; o BOOT do gateway vem antes da lista", async () => {
  let pediu = 0;
  const listarSegredos = async () => {
    pediu++;
    return [];
  };
  const p = await provarBoot({
    ref: REF,
    funcao: "criar-pagamento",
    verifyJwt: true,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar: async () => resposta(400, { error: "Corpo inválido." }),
    listarSegredos,
  });
  assertEquals(p.ok, true, JSON.stringify(p));
  const boot = await provarBoot({
    ref: REF,
    funcao: "auth-send-email",
    verifyJwt: false,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar: async () =>
      resposta(503, { code: "BOOT_ERROR", message: "failed to start" }),
    listarSegredos,
  });
  assertEquals(boot.motivo, "BOOT");
  assertEquals(pediu, 0);
});

Deno.test("achado 3: a lista FIXA de segredos exigidos é a do código — toda env.get de supabase/functions/auth-send-email/index.ts que não é da plataforma (SUPABASE_*) está nela, e a falta dela dá segredo_ausente", () => {
  const codigo = Deno.readTextFileSync(
    new URL("../supabase/functions/auth-send-email/index.ts", import.meta.url),
  );
  const lidos = new Set(
    [
      ...codigo.matchAll(
        /\b(?:Deno\.)?env\.get\(\s*["']([A-Z0-9_]+)["']\s*\)/g,
      ),
    ].map((m) => m[1]),
  );
  assert(lidos.size > 0, "o código não lê nenhuma variável: o regex quebrou?");
  // SUPABASE_* é reservado da plataforma: a loja não cadastra, sempre existe
  const daLoja = [...lidos].filter((n) => !n.startsWith("SUPABASE_")).sort();
  assertEquals([...SEGREDOS_EXIGIDOS["auth-send-email"]].sort(), daLoja);
  // e é a falta DESTE segredo que vira segredo_ausente (o 500 igual ao da recusa)
  assert(
    /env\.get\("SEND_EMAIL_HOOK_SECRET"\);\s*if \(!segredo\) throw new FalhaDoHook\("segredo_ausente"\)/.test(
      codigo,
    ),
    "o segredo exigido não é mais o que dá segredo_ausente",
  );
  // só a auth-send-email tem a lista; as outras se provam pela resposta
  assertEquals(Object.keys(SEGREDOS_EXIGIDOS), ["auth-send-email"]);
});

Deno.test("achado 3: listarSegredosPeloSupabase (o supabase falso): `secrets list --project-ref <ref> -o json` sem shell; devolve SÓ os nomes, e o digest não sai nem no erro", async () => {
  const chamadas = [];
  const saida = `${JSON.stringify(
    [
      { name: "SEND_EMAIL_HOOK_SECRET", value: DIGEST },
      { name: "SUPABASE_URL", value: DIGEST, updated_at: "2026-12-01" },
    ],
    null,
    2,
  )}\n`;
  const listar = listarSegredosPeloSupabase({
    comando: "supabase-falso",
    executarArquivo: async (comando, args, opcoes) => {
      chamadas.push({ comando, args, opcoes });
      return { stdout: saida };
    },
  });
  const nomes = await listar({ ref: REF });
  assertEquals(nomes, ["SEND_EMAIL_HOOK_SECRET", "SUPABASE_URL"]);
  assert(!JSON.stringify(nomes).includes(DIGEST));
  assertEquals(chamadas.length, 1);
  assertEquals(chamadas[0].comando, "supabase-falso");
  assertEquals(chamadas[0].args, [
    "secrets",
    "list",
    "--project-ref",
    REF,
    "-o",
    "json",
  ]);
  assert(chamadas[0].opcoes.shell !== true, "nunca por shell");
  // ref fora do formato: recusa ANTES de chamar
  await assertRejects(() => listar({ ref: "abc; rm -rf /" }), Error, "ref");
  assertEquals(chamadas.length, 1);
  // o comando que falha: a mensagem não carrega nada da saída
  const falha = listarSegredosPeloSupabase({
    executarArquivo: async () => {
      throw Object.assign(new Error(`Command failed\n${DIGEST}`), {
        code: 1,
        stdout: DIGEST,
        stderr: DIGEST,
      });
    },
  });
  const e1 = await assertRejects(() => falha({ ref: REF }), Error);
  assert(!String(e1.message).includes(DIGEST), e1.message);
  // a saída ilegível: idem
  const ilegivel = listarSegredosPeloSupabase({
    executarArquivo: async () => ({ stdout: `tabela ${DIGEST}` }),
  });
  const e2 = await assertRejects(() => ilegivel({ ref: REF }), Error);
  assert(!String(e2.message).includes(DIGEST), e2.message);
});

Deno.test("achado 3: nomesDosSegredos aceita a lista do CLI (também embrulhada em { secrets }, ou com aviso antes) e recusa o resto sem citar a saída", () => {
  const lista = [{ name: "A_B", value: DIGEST }];
  assertEquals(nomesDosSegredos(JSON.stringify(lista)), ["A_B"]);
  assertEquals(nomesDosSegredos(JSON.stringify({ secrets: lista })), ["A_B"]);
  assertEquals(
    nomesDosSegredos(`Aviso: versão nova do CLI\n${JSON.stringify(lista)}\n`),
    ["A_B"],
  );
  assertEquals(nomesDosSegredos("[]"), []);
  for (const ruim of [
    "",
    "nada",
    "{}",
    JSON.stringify([{ value: DIGEST }]),
    JSON.stringify([{ name: 5, value: DIGEST }]),
    JSON.stringify([null]),
  ]) {
    let erro = null;
    try {
      nomesDosSegredos(ruim);
    } catch (e) {
      erro = e;
    }
    assert(erro, `aceitou ${ruim}`);
    assert(!String(erro.message).includes(DIGEST), erro.message);
  }
});

Deno.test("escala 300: listarSegredosPeloSupabase preserva transitorio=true e retryAfterMs sanitizado sem vazar digest, e não marca erro não-transitório", async () => {
  const listarTransitorio = listarSegredosPeloSupabase({
    executarArquivo: async () => {
      throw Object.assign(
        new Error(`HTTP 429; Retry-After: 5; digest=${DIGEST}`),
        { code: 1, transitorio: true },
      );
    },
  });
  const e1 = await assertRejects(() => listarTransitorio({ ref: REF }), Error);
  assertEquals(e1.transitorio, true);
  assertEquals(e1.retryAfterMs, 5000);
  assert(!String(e1.message).includes(DIGEST), "digest não pode vazar");

  const listarNaoTransitorio = listarSegredosPeloSupabase({
    executarArquivo: async () => {
      throw Object.assign(new Error(`HTTP 401; digest=${DIGEST}`), { code: 1 });
    },
  });
  const e2 = await assertRejects(
    () => listarNaoTransitorio({ ref: REF }),
    Error,
  );
  assertEquals(e2.transitorio, undefined);
  assertEquals(e2.retryAfterMs, undefined);
  assert(!String(e2.message).includes(DIGEST));
});

Deno.test("costura real: handler real de webhook-mercadopago responde 401 ao PEDIDO_INOFENSIVO sem x-signature e satisfaz provarBoot (e 400 antigo falha)", async () => {
  const supabaseIntocavel = new Proxy(
    {},
    {
      get() {
        throw new Error("não pode tocar o banco na chamada inofensiva");
      },
    },
  );
  const fetchIntocavel = () => {
    throw new Error("não pode chamar o MP na chamada inofensiva");
  };
  let statusReal = 0;
  let corpoReal = "";
  const chamar = chamarPelaRede({
    chavePublicaDe: () => {
      throw new Error("verify_jwt = false não pode pedir chave pública");
    },
    fetchImpl: async (url, init) => {
      const resp = await handlerWebhookMercadoPago(new Request(url, init), {
        supabase: supabaseIntocavel,
        fetchImpl: fetchIntocavel,
      });
      statusReal = resp.status;
      corpoReal = await resp.clone().text();
      return resp;
    },
  });

  const p = await provarBoot({
    ref: REF,
    funcao: "webhook-mercadopago",
    verifyJwt: false,
    desdeMs: T0,
    relogio: relogioFalso(),
    chamar,
  });

  assertEquals(statusReal, 401);
  assertEquals(JSON.parse(corpoReal), { error: "Assinatura inválida." });
  assertEquals(p.ok, true, JSON.stringify(p));
  assertEquals(p.evidencia.status, 401);

  // borda: o contrato antigo (400 Corpo inválido) não é mais aceito como prova
  const antigo = await cenario({
    funcao: "webhook-mercadopago",
    verifyJwt: false,
    r: resposta(400, { error: "Corpo inválido." }),
  }).rodar();
  assertEquals(antigo.ok, false);
  assertEquals(antigo.motivo, "RESPOSTA_ESTRANHA");

  // borda: 401 do gateway continua GATEWAY, não prova da function
  const gw = await cenario({
    funcao: "webhook-mercadopago",
    verifyJwt: false,
    r: resposta(401, { code: 401, message: "Missing authorization header" }),
  }).rodar();
  assertEquals(gw.ok, false);
  assertEquals(gw.motivo, "GATEWAY");
});

Deno.test("costura real: handler real de credenciais-mercado-pago responde 401 ao PEDIDO_INOFENSIVO antes de ler o corpo e satisfaz provarBoot (e 400 antigo falha)", async () => {
  const supabaseIntocavel = new Proxy(
    {},
    {
      get() {
        throw new Error("não pode tocar o banco na chamada inofensiva");
      },
    },
  );
  const envAnterior = [
    ["SUPABASE_URL", Deno.env.get("SUPABASE_URL")],
    ["SUPABASE_PUBLISHABLE_KEYS", Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")],
    ["SUPABASE_SECRET_KEYS", Deno.env.get("SUPABASE_SECRET_KEYS")],
  ];
  Deno.env.set("SUPABASE_URL", "https://supa-fake.local");
  Deno.env.set(
    "SUPABASE_PUBLISHABLE_KEYS",
    JSON.stringify({ default: PUBLICAVEL }),
  );
  Deno.env.set("SUPABASE_SECRET_KEYS", JSON.stringify({ default: SECRETA }));
  let statusReal = 0;
  let corpoReal = "";
  try {
    const chamar = chamarPelaRede({
      chavePublicaDe: () => PUBLICAVEL,
      fetchImpl: async (url, init) => {
        const resp = await handlerCredenciaisMercadoPago(
          new Request(url, init),
          {
            supabase: supabaseIntocavel,
            fetchImpl: async () =>
              new Response(JSON.stringify({ message: "invalid JWT" }), {
                status: 401,
                headers: { "Content-Type": "application/json" },
              }),
          },
        );
        statusReal = resp.status;
        corpoReal = await resp.clone().text();
        return resp;
      },
    });

    const p = await provarBoot({
      ref: REF,
      funcao: "credenciais-mercado-pago",
      verifyJwt: true,
      desdeMs: T0,
      relogio: relogioFalso(),
      chamar,
    });

    assertEquals(statusReal, 401);
    assertEquals(JSON.parse(corpoReal), {
      erro: "Não autorizado: só o dono da loja mexe nas chaves de pagamento.",
    });
    assertEquals(p.ok, true, JSON.stringify(p));
    assertEquals(p.evidencia.status, 401);
  } finally {
    for (const [k, v] of envAnterior) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }

  // borda: o contrato antigo (400 Corpo inválido) não é mais aceito como prova
  const antigo = await cenario({
    funcao: "credenciais-mercado-pago",
    verifyJwt: true,
    r: resposta(400, { erro: "Corpo inválido: esperado JSON." }),
  }).rodar();
  assertEquals(antigo.ok, false);
  assertEquals(antigo.motivo, "RESPOSTA_ESTRANHA");

  // borda: 401 do gateway continua GATEWAY, não prova da function
  const gw = await cenario({
    funcao: "credenciais-mercado-pago",
    verifyJwt: true,
    r: resposta(401, { code: 401, message: "Invalid JWT" }),
  }).rodar();
  assertEquals(gw.ok, false);
  assertEquals(gw.motivo, "GATEWAY");
});
