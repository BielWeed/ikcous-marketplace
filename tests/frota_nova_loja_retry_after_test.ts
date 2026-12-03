// @ts-nocheck
/**
 * Propagação ponta a ponta de `status` HTTP e `retryAfter` sanitizado
 * (supabase-gestao.mjs → nova-loja.mjs erroParaOInstalador / clienteDoInstalador)
 * para o backoff de HTTP 429 em instalador-banco.mjs (escala 300).
 *
 * Nenhuma chamada de rede real: todo fetch aqui é falso.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ErroDoComando,
  clienteDoInstalador,
  erroParaOInstalador,
} from "../scripts/frota/nova-loja.mjs";
import {
  ESTADO_DESCONHECIDO,
  ErroDaGestao,
  SemAcesso,
  criarClienteGestao,
} from "../scripts/frota/supabase-gestao.mjs";

const TOKEN = "sbp_oauth_TOKEN_FALSO_inventado_9876543210";
const REF = "abcdefghijklmnopqrst";
const SEGREDO = "SEGREDO-NAO-VAZAR-RETRY-AFTER-42";
const DATA_HTTP = "Wed, 21 Oct 2026 07:28:00 GMT";

function resposta(status, corpo, cabecalhos = {}) {
  const texto =
    corpo === undefined
      ? null
      : typeof corpo === "string"
        ? corpo
        : JSON.stringify(corpo);
  return new Response(texto, {
    status,
    headers: { "content-type": "application/json", ...cabecalhos },
  });
}

function respostaBruta(status, texto, valorRetryAfter) {
  return {
    status,
    headers: {
      get(nome) {
        return String(nome).toLowerCase() === "retry-after"
          ? valorRetryAfter
          : null;
      },
    },
    text: async () => texto,
  };
}

async function pegarErro(fn) {
  try {
    await fn();
  } catch (e) {
    return e;
  }
  throw new Error("era para lançar e não lançou");
}

function assertSemVazamento(erro, proibidos) {
  const partes = [
    String(erro),
    String(erro?.message),
    String(erro?.stack),
    JSON.stringify(erro),
    JSON.stringify(Object.entries(erro ?? {})),
  ].join("\n");
  for (const p of proibidos) {
    assert(!partes.includes(p), `o erro vazou um trecho proibido: ${p}`);
  }
}

Deno.test("erroParaOInstalador: preserva status HTTP inteiro e retryAfter sanitizado mantendo tipo, codigo e mensagem", () => {
  const original = new ErroDaGestao(
    `Gestão Supabase: POST /v1/projects/${REF}/database/query respondeu HTTP 429.`,
    { codigo: "HTTP", status: 429, retryAfter: "15" },
  );
  const err = erroParaOInstalador(original);
  assert(err instanceof Error);
  assertEquals(err.message, original.message);
  assertEquals(err.tipo, "transporte");
  assertEquals(err.codigo, "HTTP");
  assertEquals(err.status, 429);
  assertEquals(err.retryAfter, "15");

  const comData = new ErroDaGestao(
    `Gestão Supabase: POST /v1/projects/${REF}/database/query respondeu HTTP 429.`,
    { codigo: "HTTP", status: 429, retryAfter: DATA_HTTP },
  );
  const errData = erroParaOInstalador(comData);
  assertEquals(errData.status, 429);
  assertEquals(errData.retryAfter, DATA_HTTP);

  const semRetry = new ErroDaGestao(
    `Gestão Supabase: POST /v1/projects/${REF}/database/query respondeu HTTP 429.`,
    { codigo: "HTTP", status: 429 },
  );
  const errSemRetry = erroParaOInstalador(semRetry);
  assertEquals(errSemRetry.tipo, "transporte");
  assertEquals(errSemRetry.codigo, "HTTP");
  assertEquals(errSemRetry.status, 429);
  assertEquals(errSemRetry.retryAfter, undefined);
  assert(!Object.hasOwn(errSemRetry, "retryAfter"));

  const err503 = erroParaOInstalador(
    new ErroDaGestao("Gestão Supabase: HTTP 503.", {
      codigo: "HTTP",
      status: 503,
      retryAfter: "60",
    }),
  );
  assertEquals(err503.tipo, "transporte");
  assertEquals(err503.codigo, "HTTP");
  assertEquals(err503.status, 503);
  assertEquals(err503.retryAfter, "60");

  const err401 = erroParaOInstalador(
    new SemAcesso("Gestão Supabase: sem acesso.", { status: 401 }),
  );
  assertEquals(err401.tipo, "transporte");
  assertEquals(err401.codigo, "SEM_ACESSO");
  assertEquals(err401.status, 401);
  assertEquals(err401.retryAfter, undefined);

  const comEspacos = erroParaOInstalador(
    Object.assign(new Error("externo"), {
      codigo: "HTTP",
      status: 429,
      retryAfter: "  18  ",
    }),
  );
  assertEquals(comEspacos.status, 429);
  assertEquals(comEspacos.retryAfter, "18");
});

Deno.test("erroParaOInstalador: mantém erro SQL (HTTP 400 + SQLSTATE) sem vazar retryAfter, e preserva ErroDoComando e ESTADO_DESCONHECIDO", () => {
  const sqlErro = new ErroDaGestao(
    `Gestão Supabase: POST /v1/projects/${REF}/database/query respondeu HTTP 400 (SQLSTATE 42P07).`,
    { codigo: "HTTP", status: 400, sqlstate: "42P07", retryAfter: "10" },
  );
  const errSql = erroParaOInstalador(sqlErro);
  assertEquals(errSql.message, sqlErro.message);
  assertEquals(errSql.tipo, "sql");
  assertEquals(errSql.codigo, "42P07");
  assertEquals(errSql.status, 400);
  assertEquals(errSql.retryAfter, undefined);

  const errDesc = erroParaOInstalador(
    new ErroDaGestao("timeout", { codigo: ESTADO_DESCONHECIDO }),
  );
  assertEquals(errDesc.message, "timeout");
  assertEquals(errDesc.tipo, "transporte");
  assertEquals(errDesc.codigo, ESTADO_DESCONHECIDO);
  assertEquals(errDesc.status, undefined);
  assertEquals(errDesc.retryAfter, undefined);

  const errCmd = erroParaOInstalador(
    new ErroDoComando("somente leitura", { codigo: "SOMENTE_LEITURA" }),
  );
  assertEquals(errCmd.message, "somente leitura");
  assertEquals(errCmd.tipo, "transporte");
  assertEquals(errCmd.codigo, "SOMENTE_LEITURA");
  assertEquals(errCmd.status, undefined);
  assertEquals(errCmd.retryAfter, undefined);
});

Deno.test("erroParaOInstalador: não propaga lixo em status nem em retryAfter e tolera erros genéricos ou nulos", () => {
  const statusRuins = [
    "429",
    429.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    0,
    -429,
    99,
    600,
    null,
    undefined,
    {},
  ];
  for (const statusRuim of statusRuins) {
    const e = Object.assign(new Error("boom"), {
      codigo: "HTTP",
      status: statusRuim,
    });
    const out = erroParaOInstalador(e);
    assertEquals(out.message, "falha (Error)");
    assertEquals(out.tipo, "transporte");
    assertEquals(
      out.status,
      undefined,
      `status inválido passou: ${String(statusRuim)}`,
    );
    assert(!Object.hasOwn(out, "status"));
  }

  const retryRuins = [
    "",
    "   ",
    "5\r\nX-Evil: 1",
    "5\r\n",
    "\n5",
    "5\x00",
    "5\x7f",
    "5\t",
    "9".repeat(65),
    120,
    null,
    undefined,
    { segundos: 5 },
  ];
  for (const retryRuim of retryRuins) {
    const e = Object.assign(new Error("boom"), {
      codigo: "HTTP",
      status: 429,
      retryAfter: retryRuim,
    });
    const out = erroParaOInstalador(e);
    assertEquals(out.status, 429);
    assertEquals(
      out.retryAfter,
      undefined,
      `retryAfter inválido passou: ${JSON.stringify(retryRuim)}`,
    );
    assert(!Object.hasOwn(out, "retryAfter"));
  }

  for (const estranho of [null, undefined, "texto", new TypeError("segredo")]) {
    const out = erroParaOInstalador(estranho);
    assertEquals(out.tipo, "transporte");
    assertEquals(out.codigo, undefined);
    assertEquals(out.status, undefined);
    assertEquals(out.retryAfter, undefined);
    assert(!out.message.includes("segredo"));
  }
});

Deno.test("clienteDoInstalador + criarClienteGestao: propaga status 429 e Retry-After real (segundos e HTTP-date) ponta a ponta sem vazar segredo", async () => {
  // 1) 429 com segundos
  const gestaoSeg = criarClienteGestao({
    token: TOKEN,
    fetch: () =>
      Promise.resolve(
        resposta(
          429,
          { message: `too many ${TOKEN} ${SEGREDO}` },
          { "Retry-After": "12" },
        ),
      ),
  });
  const eSeg = await pegarErro(() =>
    clienteDoInstalador(gestaoSeg, REF).consultar("SELECT 1;"),
  );
  assertEquals(eSeg.tipo, "transporte");
  assertEquals(eSeg.codigo, "HTTP");
  assertEquals(eSeg.status, 429);
  assertEquals(eSeg.retryAfter, "12");
  assertEquals(
    eSeg.message,
    `Gestão Supabase: POST /v1/projects/${REF}/database/query respondeu HTTP 429.`,
  );
  assertSemVazamento(eSeg, [TOKEN, SEGREDO]);

  // 2) 429 com HTTP-date
  const gestaoData = criarClienteGestao({
    token: TOKEN,
    fetch: () =>
      Promise.resolve(
        resposta(429, { message: "limit" }, { "Retry-After": DATA_HTTP }),
      ),
  });
  const eData = await pegarErro(() =>
    clienteDoInstalador(gestaoData, REF).consultar("SELECT 1;"),
  );
  assertEquals(eData.tipo, "transporte");
  assertEquals(eData.codigo, "HTTP");
  assertEquals(eData.status, 429);
  assertEquals(eData.retryAfter, DATA_HTTP);

  // 3) 429 com Retry-After hostil (CRLF / >64 chars) → mantém status 429 e descarta retryAfter
  for (const hostil of ["5\r\nX-Injected: 1", "9".repeat(65), ""]) {
    const gestaoHostil = criarClienteGestao({
      token: TOKEN,
      fetch: () => Promise.resolve(respostaBruta(429, "limit", hostil)),
    });
    const eHostil = await pegarErro(() =>
      clienteDoInstalador(gestaoHostil, REF).consultar("SELECT 1;"),
    );
    assertEquals(eHostil.tipo, "transporte");
    assertEquals(eHostil.codigo, "HTTP");
    assertEquals(eHostil.status, 429);
    assertEquals(eHostil.retryAfter, undefined);
  }

  // 4) 400 com SQLSTATE → tipo "sql", codigo = SQLSTATE, sem retryAfter
  const gestaoSql = criarClienteGestao({
    token: TOKEN,
    fetch: () =>
      Promise.resolve(
        resposta(
          400,
          { message: `ERROR:  23505: duplicate key ${SEGREDO}` },
          { "Retry-After": "9" },
        ),
      ),
  });
  const eSql = await pegarErro(() =>
    clienteDoInstalador(gestaoSql, REF).consultar("INSERT INTO t VALUES (1);"),
  );
  assertEquals(eSql.tipo, "sql");
  assertEquals(eSql.codigo, "23505");
  assertEquals(eSql.status, 400);
  assertEquals(eSql.retryAfter, undefined);
  assertSemVazamento(eSql, [TOKEN, SEGREDO]);

  // 5) 503 com Retry-After → tipo "transporte", status 503, retryAfter "30"
  const gestao503 = criarClienteGestao({
    token: TOKEN,
    fetch: () =>
      Promise.resolve(
        resposta(503, { message: "busy" }, { "Retry-After": "30" }),
      ),
  });
  const e503 = await pegarErro(() =>
    clienteDoInstalador(gestao503, REF).consultar("SELECT 1;"),
  );
  assertEquals(e503.tipo, "transporte");
  assertEquals(e503.codigo, "HTTP");
  assertEquals(e503.status, 503);
  assertEquals(e503.retryAfter, "30");

  // 6) Falha de rede → ESTADO_DESCONHECIDO, sem status nem retryAfter
  const gestaoRede = criarClienteGestao({
    token: TOKEN,
    fetch: () => Promise.reject(new TypeError(`caiu ${TOKEN}`)),
  });
  const eRede = await pegarErro(() =>
    clienteDoInstalador(gestaoRede, REF).consultar("SELECT 1;"),
  );
  assertEquals(eRede.tipo, "transporte");
  assertEquals(eRede.codigo, ESTADO_DESCONHECIDO);
  assertEquals(eRede.status, undefined);
  assertEquals(eRede.retryAfter, undefined);
  assertSemVazamento(eRede, [TOKEN]);
});
