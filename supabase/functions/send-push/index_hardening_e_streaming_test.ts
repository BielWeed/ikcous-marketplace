// @ts-nocheck
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FakeTime } from "https://deno.land/std@0.177.0/testing/time.ts";
import * as webpush from "jsr:@negrel/webpush@0.3.0";
import { aceitarPushServiceLocalSoNosTestes } from "../_shared/endpoint-de-push.ts";
import {
  bytesParaBase64Url,
  enviarPaginasComOrcamentoDeTempo,
  handler,
  lerCorpoJsonLimitado,
  LIMITE_CORPO_BYTES,
} from "./index.ts";

const ORIGEM = "https://supa-fake.local";
const LIMITE_ESPERADO_BYTES = 256 * 1024;
const CABECALHOS_CORS = [
  "authorization",
  "x-client-info",
  "apikey",
  "content-type",
];

function exigirCorsEJson(resposta: Response, rotulo: string) {
  assertEquals(
    resposta.headers.get("Access-Control-Allow-Origin"),
    "*",
    rotulo,
  );
  const permitidos = (resposta.headers.get("Access-Control-Allow-Headers") ?? "")
    .split(",")
    .map((c) => c.trim().toLowerCase());
  for (const cabecalho of CABECALHOS_CORS) {
    assert(permitidos.includes(cabecalho), `${rotulo}: falta ${cabecalho}`);
  }
  assertEquals(
    resposta.headers.get("Content-Type"),
    "application/json",
    rotulo,
  );
}

async function chavesDeNavegador() {
  const par = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey", "deriveBits"],
  );
  return {
    p256dh: bytesParaBase64Url(
      new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey)),
    ),
    auth: bytesParaBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
}

type Leitura = {
  offset: string | null;
  limit: string | null;
  select: string | null;
  ordem: string | null;
};

type Cenario = {
  metodo?: string;
  autorizacao?: string | null;
  papelPerfil?: string;
  inscricoes?: number;
  statusDoPush?: (caminho: string) => number;
  falharPaginaEmOffset?: number;
  aoLerPagina?: (offset: number) => void;
  aoEntregarPush?: (caminho: string, totalEntregas: number) => void;
  aoDeletarInscricao?: (filtro: string, totalExclusoes: number) => void;
  falharDeleteNoIndice?: number;
  payload?: unknown;
  montarCorpo?: (
    base: string,
    chaves: { p256dh: string; auth: string },
  ) => unknown;
  body?: BodyInit | null;
  headersExtras?: Record<string, string>;
  opcoesHandler?: {
    orcamentoMs?: number;
    tamanhoDaPagina?: number;
    agora?: () => number;
  };
};

async function chamar(cenario: Cenario = {}) {
  const parVapid = await webpush.generateVapidKeys({ extractable: true });
  const vapid = await webpush.exportVapidKeys(parVapid);
  const chaves = await chavesDeNavegador();
  const consultas: string[] = [];
  const leituras: Leitura[] = [];
  const exclusoes: string[] = [];
  const entregas: string[] = [];
  const eventos: string[] = [];
  const errosLogados: string[] = [];

  const desfazerBrecha = aceitarPushServiceLocalSoNosTestes();
  const servidor = Deno.serve({ port: 0, onListen: () => {} }, async (req) => {
    await req.arrayBuffer();
    const caminho = new URL(req.url).pathname;
    entregas.push(caminho);
    eventos.push(`push:${caminho}`);
    cenario.aoEntregarPush?.(caminho, entregas.length);
    return new Response(null, {
      status: cenario.statusDoPush?.(caminho) ?? 201,
    });
  });
  const base = `http://localhost:${servidor.addr.port}`;
  const fetchAnterior = globalThis.fetch;
  const consoleErrorAnterior = console.error;
  const consoleLogAnterior = console.log;
  const variaveis = [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEYS",
    "SUPABASE_SECRET_KEYS",
    "VAPID_PUBLIC_KEY",
    "VAPID_PRIVATE_KEY",
  ];
  const anteriores = variaveis.map((k) => [k, Deno.env.get(k)] as const);

  try {
    Deno.env.set("SUPABASE_URL", ORIGEM);
    Deno.env.set(
      "SUPABASE_PUBLISHABLE_KEYS",
      JSON.stringify({ default: "anon-de-teste" }),
    );
    Deno.env.set(
      "SUPABASE_SECRET_KEYS",
      JSON.stringify({ default: "service-role-de-teste" }),
    );
    Deno.env.set("VAPID_PUBLIC_KEY", JSON.stringify(vapid.publicKey));
    Deno.env.set("VAPID_PRIVATE_KEY", JSON.stringify(vapid.privateKey));

    console.error = (...args: unknown[]) => {
      errosLogados.push(
        args
          .map((a) =>
            a instanceof Error
              ? `${a.name}: ${a.message}`
              : typeof a === "object" && a !== null
                ? JSON.stringify(a)
                : String(a),
          )
          .join(" "),
      );
    };
    console.log = () => {};

    const total = cenario.inscricoes ?? 2;
    let banco = Array.from({ length: total }, (_, i) => ({
      id: String(i).padStart(5, "0"),
      user_id: `cliente-${i}`,
      endpoint: `${base}/p/${i}`,
      p256dh: chaves.p256dh,
      auth: chaves.auth,
    }));

    globalThis.fetch = async (entrada, opcoes) => {
      const url = new URL(
        entrada instanceof Request ? entrada.url : String(entrada),
      );
      if (url.origin === base) return await fetchAnterior(entrada, opcoes);
      if (url.origin !== ORIGEM) {
        throw new Error(`Requisição fora do roteiro: ${url.origin}`);
      }
      consultas.push(url.pathname);
      const json = (dados: unknown, status = 200) =>
        new Response(JSON.stringify(dados), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (url.pathname === "/auth/v1/user") {
        return json({
          id: "admin-de-teste",
          aud: "authenticated",
          role: "authenticated",
          app_metadata: {
            provider: "email",
            role: cenario.papelPerfil ?? "admin",
          },
        });
      }
      if (url.pathname === "/rest/v1/profiles") {
        return json({ id: "admin-de-teste", role: cenario.papelPerfil ?? "admin" });
      }
      if (url.pathname === "/rest/v1/push_subscriptions") {
        const metodo = opcoes?.method ??
          (entrada instanceof Request ? entrada.method : "GET");
        if (metodo === "GET") {
          const offset = url.searchParams.get("offset");
          const limit = url.searchParams.get("limit");
          const select = url.searchParams.get("select");
          const ordem = url.searchParams.get("order");
          const inicio = Number(offset ?? 0);
          leituras.push({ offset, limit, select, ordem });
          eventos.push(`db:offset=${inicio}`);
          cenario.aoLerPagina?.(inicio);
          if (
            cenario.falharPaginaEmOffset !== undefined &&
            inicio === cenario.falharPaginaEmOffset
          ) {
            return json(
              { message: "relation push_subscriptions failed", code: "XX000" },
              500,
            );
          }
          const quantos = Number(limit ?? 1000);
          return json(banco.slice(inicio, inicio + quantos));
        }
        if (metodo === "DELETE") {
          const filtro = url.searchParams.get("endpoint") ?? "";
          exclusoes.push(filtro);
          eventos.push(`db:delete:${filtro}`);
          cenario.aoDeletarInscricao?.(filtro, exclusoes.length);
          if (
            cenario.falharDeleteNoIndice !== undefined &&
            exclusoes.length === cenario.falharDeleteNoIndice
          ) {
            return json(
              { message: "falha simulada no delete", code: "XX000" },
              500,
            );
          }
          banco = banco.filter(
            (linha) => filtro !== `eq.${linha.endpoint}`,
          );
          return new Response(null, { status: 204 });
        }
      }
      throw new Error(`Operação fora do roteiro: ${url.pathname}`);
    };

    const metodo = cenario.metodo ?? "POST";
    const headers = new Headers({
      "Content-Type": "application/json",
      ...(cenario.headersExtras ?? {}),
    });
    const autorizacao = cenario.autorizacao === undefined
      ? "Bearer jwt-de-teste"
      : cenario.autorizacao;
    if (autorizacao !== null) {
      headers.set("Authorization", autorizacao);
    }

    let body: BodyInit | undefined;
    if (cenario.body !== undefined) {
      body = cenario.body ?? undefined;
    } else if (metodo !== "GET" && metodo !== "HEAD") {
      const dados = cenario.montarCorpo
        ? cenario.montarCorpo(base, chaves)
        : (cenario.payload ?? { title: "Promoção", body: "Texto fictício" });
      body = JSON.stringify(dados);
    }

    const req = new Request("http://local/send-push", {
      method: metodo,
      headers,
      body,
    });
    const resposta = cenario.opcoesHandler
      ? await handler(req, cenario.opcoesHandler)
      : await handler(req);
    const corpo = await resposta.json();

    return {
      resposta,
      corpo,
      consultas,
      leituras,
      exclusoes,
      entregas,
      eventos,
      errosLogados,
      base,
      restantesNoBanco: banco.map((linha) => linha.id),
    };
  } finally {
    globalThis.fetch = fetchAnterior;
    console.error = consoleErrorAnterior;
    console.log = consoleLogAnterior;
    for (const [k, v] of anteriores) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
    desfazerBrecha();
    await servidor.shutdown();
  }
}

// ───────────────────────── T22-09: método 405 ─────────────────────────

for (const metodo of ["GET", "PUT", "PATCH", "DELETE"]) {
  Deno.test(
    `T22-09: método ${metodo} devolve 405 com CORS e Allow antes da autenticação e sem tocar banco`,
    async () => {
      const r = await chamar({ metodo, autorizacao: null });
      assertEquals(r.resposta.status, 405, metodo);
      exigirCorsEJson(r.resposta, metodo);
      assertEquals(r.resposta.headers.get("Allow"), "POST, OPTIONS", metodo);
      assertEquals(r.corpo.ok, false, metodo);
      assertEquals(r.consultas, [], `${metodo}: não pode chamar auth nem banco`);
      assertEquals(r.entregas, [], `${metodo}: não pode enviar push`);
      assertEquals(r.errosLogados, [], `${metodo}: não pode logar erro interno`);
    },
  );
}

// ───────────────────────── T22-09: tokens não-array ─────────────────────────

const TOKENS_NAO_ARRAY: ReadonlyArray<readonly [string, unknown]> = [
  ["string preenchida", "token-unico"],
  ["string vazia", ""],
  ["número positivo", 123],
  ["zero", 0],
  ["booleano true", true],
  ["booleano false", false],
  ["objeto com endpoint", { endpoint: "https://push.example/p/1" }],
  ["objeto vazio", {}],
];

for (const [rotulo, tokensInvalido] of TOKENS_NAO_ARRAY) {
  Deno.test(
    `T22-09: tokens não-array (${rotulo}) devolve 400 com CORS e ZERO broadcasts`,
    async () => {
      const r = await chamar({
        inscricoes: 3,
        payload: {
          title: "Promoção",
          body: "Texto fictício",
          tokens: tokensInvalido,
        },
      });
      assertEquals(r.resposta.status, 400, rotulo);
      exigirCorsEJson(r.resposta, rotulo);
      assertEquals(
        r.corpo,
        { ok: false, error: "Não foi possível enviar a notificação." },
        rotulo,
      );
      assertEquals(
        r.leituras,
        [],
        `${rotulo}: nunca pode cair no broadcast lendo push_subscriptions`,
      );
      assertEquals(r.entregas, [], `${rotulo}: não pode enviar nenhum push`);
      assertEquals(r.errosLogados, [], `${rotulo}: recusa limpa sem TypeError`);
    },
  );
}

Deno.test(
  "T22-09 controle: tokens null continua lendo o banco para campanha normalmente",
  async () => {
    const r = await chamar({
      inscricoes: 2,
      payload: { title: "Promoção", body: "Texto fictício", tokens: null },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.enviados, 2);
    assertEquals(r.leituras.length, 1);
  },
);

// ───────────────────────── T22-09: item inválido em tokens ─────────────────────────

Deno.test(
  "T22-09: item null/primitivo/não-objeto dentro de tokens não lança TypeError e preserva o envio dos válidos",
  async () => {
    const r = await chamar({
      inscricoes: 2,
      montarCorpo: (base, chaves) => ({
        title: "Teste",
        body: "Texto fictício",
        tokens: [
          null,
          {
            endpoint: `${base}/p/valido`,
            keys: { p256dh: chaves.p256dh, auth: chaves.auth },
          },
          42,
          "texto-solto",
          true,
          ["array"],
          { endpoint: 12345 },
          { endpoint: `${base}/p/keys-invalidas`, keys: "nao-objeto" },
        ],
      }),
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.total, 8);
    assertEquals(r.corpo.enviados, 1);
    assertEquals(r.corpo.falharam, 7);
    assertEquals(r.corpo.removidas, 0);
    assertEquals(r.corpo.naoTentados, 0);
    assertEquals(r.entregas, ["/p/valido"]);
    assertEquals(r.leituras, [], "com tokens manuais não consulta o banco");
    assertEquals(r.exclusoes, []);
  },
);

Deno.test(
  "T22-09: tokens só com itens inválidos responde 200 com ok false e sem TypeError",
  async () => {
    const r = await chamar({
      payload: {
        title: "Teste",
        body: "Texto fictício",
        tokens: [null, 123, {}],
      },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, false);
    assertEquals(r.corpo.total, 3);
    assertEquals(r.corpo.enviados, 0);
    assertEquals(r.corpo.falharam, 3);
    assertEquals(r.leituras, []);
    assertEquals(r.entregas, []);
  },
);

// ───────────────────────── T22-09: tokens manuais NÃO apagam banco ─────────────────────────

for (const statusMorta of [404, 410]) {
  Deno.test(
    `T22-09: tokens manuais com resposta ${statusMorta} NÃO chamam DELETE em push_subscriptions`,
    async () => {
      const r = await chamar({
        inscricoes: 1,
        statusDoPush: (caminho) => (caminho === "/p/morta" ? statusMorta : 201),
        montarCorpo: (base, chaves) => ({
          title: "Teste",
          body: "Texto fictício",
          tokens: [
            {
              endpoint: `${base}/p/morta`,
              keys: { p256dh: chaves.p256dh, auth: chaves.auth },
            },
            {
              endpoint: `${base}/p/viva`,
              keys: { p256dh: chaves.p256dh, auth: chaves.auth },
            },
          ],
        }),
      });
      assertEquals(r.resposta.status, 200);
      assertEquals(r.corpo.ok, true);
      assertEquals(r.corpo.enviados, 1);
      assertEquals(r.corpo.falharam, 1);
      assertEquals(r.corpo.removidas, 0);
      assertEquals(r.corpo.falhas[0].status, statusMorta);
      assertEquals(
        r.exclusoes,
        [],
        "tokens manuais nunca podem disparar DELETE na tabela push_subscriptions",
      );
      assertEquals(r.leituras, []);
    },
  );
}

// ───────────────────────── T22-03: limite streaming 256 KB ─────────────────────────

Deno.test(
  "T22-03: Content-Length acima de 256 KB devolve 413 com CORS sem drenar o stream",
  async () => {
    let chunksLidos = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksLidos += 1;
          controller.enqueue(new Uint8Array(16 * 1024));
          if (chunksLidos >= 20) controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const r = await chamar({
      body: stream,
      headersExtras: {
        "Content-Length": String(LIMITE_ESPERADO_BYTES + 1),
      },
    });
    assertEquals(r.resposta.status, 413);
    exigirCorsEJson(r.resposta, "413 por Content-Length");
    assertEquals(r.corpo.ok, false);
    assertEquals(typeof r.corpo.error, "string");
    assertEquals(chunksLidos, 0, "Content-Length > 256 KB não pode drenar o stream");
    assertEquals(r.leituras, []);
    assertEquals(r.entregas, []);
    assertEquals(r.errosLogados, []);
  },
);

Deno.test(
  "T22-03: stream chunked sem Content-Length acima de 256 KB interrompe leitura e devolve 413 com CORS",
  async () => {
    let chunksEmitidos = 0;
    const bloco = new TextEncoder().encode("a".repeat(16 * 1024));
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksEmitidos += 1;
          if (chunksEmitidos === 1) {
            controller.enqueue(new TextEncoder().encode('{"title":"'));
            return;
          }
          if (chunksEmitidos <= 100) {
            controller.enqueue(bloco);
            return;
          }
          controller.enqueue(new TextEncoder().encode('","body":"x"}'));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const r = await chamar({ body: stream });
    assertEquals(r.resposta.status, 413);
    exigirCorsEJson(r.resposta, "413 por streaming");
    assertEquals(r.corpo.ok, false);
    assert(
      chunksEmitidos <= 19,
      `leitura streaming deveria parar logo após 256 KB, mas leu ${chunksEmitidos} chunks`,
    );
    assertEquals(r.leituras, []);
    assertEquals(r.entregas, []);
    assertEquals(r.errosLogados, []);
  },
);

Deno.test(
  "T22-03: Content-Length mentiroso (menor que o real) ainda corta no streaming e devolve 413",
  async () => {
    let chunksEmitidos = 0;
    const bloco = new TextEncoder().encode("x".repeat(32 * 1024));
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksEmitidos += 1;
          if (chunksEmitidos <= 20) controller.enqueue(bloco);
          else controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const r = await chamar({
      body: stream,
      headersExtras: { "Content-Length": "10" },
    });
    assertEquals(r.resposta.status, 413);
    exigirCorsEJson(r.resposta, "413 com Content-Length mentiroso");
    assertEquals(r.corpo.ok, false);
    assert(chunksEmitidos <= 10, `leu ${chunksEmitidos} chunks`);
    assertEquals(r.leituras, []);
    assertEquals(r.errosLogados, []);
  },
);

Deno.test(
  "T22-03: borda exata — 256 KB exatos passam (200) e 256 KB + 1 byte devolve 413",
  async () => {
    const prefixo = '{"title":"Promoção","body":"';
    const sufixo = '","tokens":[]}';
    const encoder = new TextEncoder();
    const fixoBytes = encoder.encode(prefixo + sufixo).byteLength;
    const exatamenteNoLimite =
      prefixo + "a".repeat(LIMITE_ESPERADO_BYTES - fixoBytes) + sufixo;
    assertEquals(
      encoder.encode(exatamenteNoLimite).byteLength,
      LIMITE_ESPERADO_BYTES,
    );

    // Divide em 2 chunks no meio de um caractere UTF-8 multibyte ("ç" em "Promoção")
    const bytesExatos = encoder.encode(exatamenteNoLimite);
    const pontoDeCorte = 16; // cai dentro dos bytes UTF-8 de "Promoção"
    const streamExato = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytesExatos.slice(0, pontoDeCorte));
        controller.enqueue(bytesExatos.slice(pontoDeCorte));
        controller.close();
      },
    });

    const ok = await chamar({ body: streamExato });
    assertEquals(ok.resposta.status, 200);
    assertEquals(ok.corpo.ok, true);
    assertEquals(ok.corpo.total, 0);

    const umByteAcima =
      prefixo + "a".repeat(LIMITE_ESPERADO_BYTES - fixoBytes + 1) + sufixo;
    assertEquals(
      encoder.encode(umByteAcima).byteLength,
      LIMITE_ESPERADO_BYTES + 1,
    );
    const estourou = await chamar({ body: umByteAcima });
    assertEquals(estourou.resposta.status, 413);
    exigirCorsEJson(estourou.resposta, "256 KB + 1");
    assertEquals(estourou.corpo.ok, false);
    assertEquals(estourou.errosLogados, []);
  },
);

Deno.test(
  "T22-03: Authorization e adminAtualDaSessao continuam rodando ANTES de ler corpo > 256 KB",
  async () => {
    let chunksLidos = 0;
    const streamSemAuth = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksLidos += 1;
          controller.enqueue(new Uint8Array(300 * 1024));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const semAuth = await chamar({ autorizacao: null, body: streamSemAuth });
    assertEquals(semAuth.resposta.status, 400);
    assertEquals(semAuth.corpo, {
      ok: false,
      error: "Missing Authorization header",
    });
    assertEquals(chunksLidos, 0);
    await streamSemAuth.cancel().catch(() => {});

    let chunksNaoAdmin = 0;
    const streamNaoAdmin = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksNaoAdmin += 1;
          controller.enqueue(new Uint8Array(300 * 1024));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const naoAdmin = await chamar({
      papelPerfil: "customer",
      body: streamNaoAdmin,
    });
    assertEquals(naoAdmin.resposta.status, 400);
    assertEquals(naoAdmin.corpo, {
      ok: false,
      error: "Unauthorized: Admin access required",
    });
    assertEquals(chunksNaoAdmin, 0);
    await streamNaoAdmin.cancel().catch(() => {});
  },
);

// ───────────────────────── T22-01: projeção + streaming página-a-página ─────────────────────────

Deno.test(
  "T22-01: consulta push_subscriptions projeta apenas id, endpoint, p256dh, auth (nunca select=*)",
  async () => {
    const r = await chamar({ inscricoes: 3 });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.enviados, 3);
    assertEquals(r.leituras.length, 1);
    assertEquals(r.leituras[0].select, "id,endpoint,p256dh,auth");
    assertEquals(r.leituras[0].ordem, "id.asc");
  },
);

Deno.test(
  "T22-01: processamento página-a-página envia a página 0 ANTES de buscar a página 1 no banco",
  async () => {
    const r = await chamar({ inscricoes: 201 });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.enviados, 201);
    assertEquals(r.corpo.naoTentados, 0);
    assertEquals(r.corpo.parcial, undefined);
    assertEquals(r.corpo.tempoEsgotado, undefined);
    assertEquals(
      r.leituras.map((l) => [l.offset, l.limit, l.select, l.ordem]),
      [
        ["0", "200", "id,endpoint,p256dh,auth", "id.asc"],
        ["200", "200", "id,endpoint,p256dh,auth", "id.asc"],
      ],
    );
    const idxDbPagina1 = r.eventos.indexOf("db:offset=200");
    const idxUltimoPushPagina0 = r.eventos.indexOf("push:/p/199");
    assert(idxDbPagina1 > 0, "página 1 deve ter sido lida");
    assert(
      idxUltimoPushPagina0 >= 0 && idxUltimoPushPagina0 < idxDbPagina1,
      `esperava todos os 200 envios da página 0 antes da leitura da página 1 (push 199=${idxUltimoPushPagina0}, db pagina 1=${idxDbPagina1})`,
    );
  },
);

Deno.test(
  "T22-01: orçamento de 50s estourado no meio da página 0 corta envios, não lê página 1 e reporta naoTentados + parcial/tempoEsgotado",
  async () => {
    let relogioMs = 0;
    const r = await chamar({
      inscricoes: 450,
      aoEntregarPush: (_caminho, totalEntregas) => {
        if (totalEntregas >= 20) relogioMs = 50_000;
      },
      opcoesHandler: {
        orcamentoMs: 50_000,
        agora: () => relogioMs,
      },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.enviados, 20);
    assertEquals(r.corpo.falharam, 0);
    assertEquals(r.corpo.naoTentados, 180);
    assertEquals(r.corpo.parcial, true);
    assertEquals(r.corpo.tempoEsgotado, true);
    assertEquals(
      r.leituras.map((l) => l.offset),
      ["0"],
      "não pode ler a página 1 depois que o orçamento de 50s acabou",
    );
  },
);

Deno.test(
  "T22-01: orçamento de 50s estourado logo após concluir a página 0 cheia não lê página 1 e sinaliza parcial/tempoEsgotado",
  async () => {
    let relogioMs = 0;
    const r = await chamar({
      inscricoes: 250,
      aoEntregarPush: (_caminho, totalEntregas) => {
        if (totalEntregas >= 200) relogioMs = 50_000;
      },
      opcoesHandler: {
        orcamentoMs: 50_000,
        agora: () => relogioMs,
      },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.enviados, 200);
    assertEquals(r.corpo.naoTentados, 0);
    assertEquals(r.corpo.parcial, true);
    assertEquals(r.corpo.tempoEsgotado, true);
    assertEquals(
      r.leituras.map((l) => l.offset),
      ["0"],
      "com página cheia e orçamento esgotado, não pode abrir nova consulta",
    );
  },
);

Deno.test(
  "T22-01: relógio do orçamento começa ANTES da leitura das páginas (consulta lenta de 50s impede envio e segunda leitura)",
  async () => {
    let relogioMs = 0;
    const r = await chamar({
      inscricoes: 250,
      aoLerPagina: () => {
        relogioMs = 50_000;
      },
      opcoesHandler: {
        orcamentoMs: 50_000,
        agora: () => relogioMs,
      },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, false);
    assertEquals(r.corpo.enviados, 0);
    assertEquals(r.corpo.naoTentados, 200);
    assertEquals(r.corpo.parcial, true);
    assertEquals(r.corpo.tempoEsgotado, true);
    assertEquals(r.entregas, []);
    assertEquals(r.leituras.map((l) => l.offset), ["0"]);
  },
);

Deno.test(
  "T22-01: erro do banco ao ler a página 1 no meio do streaming devolve 400 limpo sem vazar erro interno",
  async () => {
    const r = await chamar({
      inscricoes: 250,
      falharPaginaEmOffset: 200,
    });
    assertEquals(r.resposta.status, 400);
    exigirCorsEJson(r.resposta, "erro na página 1");
    assertEquals(r.corpo, {
      ok: false,
      error: "Não foi possível enviar a notificação.",
    });
    assertEquals(r.leituras.map((l) => l.offset), ["0", "200"]);
    assertEquals(r.entregas.length, 200);
    assert(
      r.errosLogados.some((l) => l.includes("push_subscriptions")),
      "erro real do banco precisa ir para o log interno",
    );
  },
);

// ───────────────────────── Bordas unitárias: lerCorpoJsonLimitado e enviarPaginasComOrcamentoDeTempo ─────────────────────────

Deno.test(
  "T22-03 unitário: LIMITE_CORPO_BYTES é exatamente 256 KB e lerCorpoJsonLimitado trata corpo nulo, vazio, Content-Length malformado e erro de stream",
  async () => {
    assertEquals(LIMITE_CORPO_BYTES, 256 * 1024);

    // Sem corpo (body === null)
    const semCorpo = await lerCorpoJsonLimitado(
      new Request("http://local/send-push", { method: "POST" }),
    );
    assertEquals(semCorpo, { ok: false, motivo: "invalido" });

    // Corpo vazio ""
    const vazio = await lerCorpoJsonLimitado(
      new Request("http://local/send-push", { method: "POST", body: "" }),
    );
    assertEquals(vazio, { ok: false, motivo: "invalido" });

    // Content-Length com espaços acima do limite -> 413 imediato
    const comEspacos = await lerCorpoJsonLimitado(
      new Request("http://local/send-push", {
        method: "POST",
        headers: { "Content-Length": ` ${LIMITE_CORPO_BYTES + 1} ` },
        body: "{}",
      }),
    );
    assertEquals(comEspacos, { ok: false, motivo: "grande_demais" });

    // Content-Length não numérico ("abc", "-5") não quebra nem confia cegamente: mede pelo stream
    for (const cabecalho of ["abc", "-5", "10.5"]) {
      const ok = await lerCorpoJsonLimitado(
        new Request("http://local/send-push", {
          method: "POST",
          headers: { "Content-Length": cabecalho },
          body: '{"title":"Ok"}',
        }),
      );
      assertEquals(ok, { ok: true, valor: { title: "Ok" } }, cabecalho);
    }

    // Stream que falha no meio -> invalido limpo (sem exceção não tratada)
    const streamQuebrado = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("conexao caiu"));
      },
    });
    const falhou = await lerCorpoJsonLimitado(
      new Request("http://local/send-push", {
        method: "POST",
        body: streamQuebrado,
      }),
    );
    assertEquals(falhou, { ok: false, motivo: "invalido" });
  },
);

Deno.test(
  "T22-01 unitário: enviarPaginasComOrcamentoDeTempo inicializa servidor apenas 1 vez em 3 páginas e nunca quando página 0 vem vazia",
  async () => {
    let vezesServidor = 0;
    const servidorFalso = {
      subscribe: () => ({ pushTextMessage: () => Promise.resolve() }),
    };

    // Base vazia: obterServidor nunca é chamado
    const rVazio = await enviarPaginasComOrcamentoDeTempo({
      buscarPagina: () => Promise.resolve([]),
      obterServidor: () => {
        vezesServidor += 1;
        return Promise.resolve(servidorFalso);
      },
      mensagem: "{}",
      agora: () => 0,
    });
    assertEquals(vezesServidor, 0);
    assertEquals(rVazio, {
      itens: [],
      naoTentados: 0,
      totalLido: 0,
      tempoEsgotado: false,
    });

    // 3 páginas (2 + 2 + 1 com tamanhoDaPagina = 2): servidor nasce UMA vez
    const paginas = [
      [
        { endpoint: "https://push.example/p/0", p256dh: "x", auth: "y" },
        { endpoint: "https://push.example/p/1", p256dh: "x", auth: "y" },
      ],
      [
        { endpoint: "https://push.example/p/2", p256dh: "x", auth: "y" },
        { endpoint: "https://push.example/p/3", p256dh: "x", auth: "y" },
      ],
      [{ endpoint: "https://push.example/p/4", p256dh: "x", auth: "y" }],
    ];
    const offsets: number[] = [];
    const rTres = await enviarPaginasComOrcamentoDeTempo({
      buscarPagina: (offset: number) => {
        offsets.push(offset);
        return Promise.resolve(paginas.shift() ?? []);
      },
      obterServidor: () => {
        vezesServidor += 1;
        return Promise.resolve(servidorFalso);
      },
      mensagem: "{}",
      tamanhoDaPagina: 2,
      tamanhoDoLote: 2,
      agora: () => 0,
    });
    assertEquals(vezesServidor, 1);
    assertEquals(offsets, [0, 2, 4]);
    assertEquals(rTres.itens.length, 5);
    assertEquals(rTres.totalLido, 5);
    assertEquals(rTres.naoTentados, 0);
    assertEquals(rTres.tempoEsgotado, false);
  },
);

Deno.test(
  "T22-01 unitário: enviarPaginasComOrcamentoDeTempo com orçamento 0 não consulta nenhuma página e marca tempoEsgotado",
  async () => {
    let consultas = 0;
    const r = await enviarPaginasComOrcamentoDeTempo({
      buscarPagina: () => {
        consultas += 1;
        return Promise.resolve([
          { endpoint: "https://push.example/p/0", p256dh: "x", auth: "y" },
        ]);
      },
      obterServidor: () =>
        Promise.reject(new Error("não deveria inicializar servidor")),
      mensagem: "{}",
      orcamentoMs: 0,
      agora: () => 0,
    });
    assertEquals(consultas, 0);
    assertEquals(r, {
      itens: [],
      naoTentados: 0,
      totalLido: 0,
      tempoEsgotado: true,
    });
  },
);

Deno.test(
  "T22-01 unitário: última página parcial terminando exatamente no limite de 50s NÃO marca tempoEsgotado (nada ficou sem tentar)",
  async () => {
    let relogio = 0;
    const servidorFalso = {
      subscribe: () => ({
        pushTextMessage: () => {
          relogio = 50_000;
          return Promise.resolve();
        },
      }),
    };
    const r = await enviarPaginasComOrcamentoDeTempo({
      buscarPagina: () =>
        Promise.resolve([
          { endpoint: "https://push.example/p/0", p256dh: "x", auth: "y" },
        ]),
      obterServidor: () => Promise.resolve(servidorFalso),
      mensagem: "{}",
      tamanhoDaPagina: 200,
      orcamentoMs: 50_000,
      agora: () => relogio,
    });
    assertEquals(r.itens.length, 1);
    assertEquals(r.naoTentados, 0);
    assertEquals(r.tempoEsgotado, false);
  },
);

Deno.test(
  "T22-01 unitário: orçamento padrão de enviarPaginasComOrcamentoDeTempo é 50 s EXATOS (FakeTime)",
  async () => {
    const tempo = new FakeTime();
    try {
      let resultado: any = null;
      const servidorPendurado = {
        subscribe: () => ({ pushTextMessage: () => new Promise<void>(() => {}) }),
      };
      enviarPaginasComOrcamentoDeTempo({
        buscarPagina: (offset: number) =>
          Promise.resolve(
            offset === 0
              ? [{ endpoint: "https://push.example/p/0", p256dh: "x", auth: "y" }]
              : [],
          ),
        obterServidor: () => Promise.resolve(servidorPendurado),
        mensagem: "{}",
        tempoLimitePorEnvioMs: 1_000_000,
      }).then((r) => {
        resultado = r;
      });
      await tempo.tickAsync(49_999);
      for (let i = 0; i < 40; i++) await Promise.resolve();
      assertEquals(resultado, null, "aos 49,999 s o orçamento ainda está aberto");
      await tempo.tickAsync(1);
      for (let i = 0; i < 40; i++) await Promise.resolve();
      assert(resultado, "aos 50 s exatos o envio pendurado é cortado");
      assertEquals(resultado.itens.length, 1);
      assertEquals(resultado.itens[0].ok, false);
    } finally {
      tempo.restore();
    }
  },
);

Deno.test(
  "T22-01 unitário: relógio injetado parado (agora: () => 0) não desliga o prazo real em enviarPaginasComOrcamentoDeTempo",
  async () => {
    let paginasLidas = 0;
    const servidorLento = {
      subscribe: () => ({
        pushTextMessage: () => new Promise<void>((r) => setTimeout(r, 150)),
      }),
    };
    const r = await enviarPaginasComOrcamentoDeTempo({
      buscarPagina: () => {
        paginasLidas += 1;
        return Promise.resolve([
          {
            endpoint: `https://push.example/p/${paginasLidas}`,
            p256dh: "x",
            auth: "y",
          },
        ]);
      },
      obterServidor: () => Promise.resolve(servidorLento),
      mensagem: "{}",
      tamanhoDaPagina: 1,
      tamanhoDoLote: 1,
      orcamentoMs: 250,
      agora: () => 0,
    });
    assert(
      paginasLidas <= 3,
      `esperava parar pelo relógio real em ~250 ms, leu ${paginasLidas} páginas`,
    );
    assertEquals(r.tempoEsgotado, true);
  },
);

Deno.test(
  "T22-01: tokens manuais com orçamento esgotado reportam naoTentados, parcial e tempoEsgotado sem tocar banco",
  async () => {
    let relogio = 0;
    const r = await chamar({
      inscricoes: 5,
      aoEntregarPush: (_caminho, totalEntregas) => {
        if (totalEntregas >= 20) relogio = 50_000;
      },
      montarCorpo: (base, chaves) => ({
        title: "Campanha",
        body: "Texto",
        tokens: Array.from({ length: 25 }, (_, i) => ({
          endpoint: `${base}/p/m-${i}`,
          keys: { p256dh: chaves.p256dh, auth: chaves.auth },
        })),
      }),
      opcoesHandler: {
        orcamentoMs: 50_000,
        agora: () => relogio,
      },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.enviados, 20);
    assertEquals(r.corpo.naoTentados, 5);
    assertEquals(r.corpo.parcial, true);
    assertEquals(r.corpo.tempoEsgotado, true);
    assertEquals(r.leituras, []);
    assertEquals(r.exclusoes, []);
  },
);

// ───────────────────────── T22-01 (BLOQUEIA #1): DELETE adiado após paginação ─────────────────────────

Deno.test(
  "T22-01 (BLOQUEIA #1): 205 inscritos com 5 mortas (404/410) na página 0 não pula nenhum cliente ativo e executa DELETE só DEPOIS da última leitura .range()",
  async () => {
    const mortas404 = new Set(["/p/0", "/p/50"]);
    const mortas410 = new Set(["/p/100", "/p/150", "/p/199"]);
    const r = await chamar({
      inscricoes: 205,
      statusDoPush: (caminho) => {
        if (mortas404.has(caminho)) return 404;
        if (mortas410.has(caminho)) return 410;
        return 201;
      },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.total, 205);
    assertEquals(r.corpo.enviados, 200);
    assertEquals(r.corpo.falharam, 5);
    assertEquals(r.corpo.removidas, 5);
    assertEquals(r.corpo.naoTentados, 0);
    assertEquals(r.corpo.parcial, undefined);
    assertEquals(r.corpo.tempoEsgotado, undefined);

    // Todos os 205 aparelhos foram alcançados, inclusive os 5 da fronteira da página 1
    assertEquals(new Set(r.entregas).size, 205);
    for (const fronteira of ["/p/200", "/p/201", "/p/202", "/p/203", "/p/204"]) {
      assert(
        r.entregas.includes(fronteira),
        `cliente ativo ${fronteira} na fronteira da página 1 não pode ser pulado`,
      );
    }

    // Todos os DELETEs ocorreram estritamente DEPOIS da última leitura .range()
    assertEquals(r.exclusoes.length, 5);
    assertEquals(r.restantesNoBanco.length, 200);
    const idxUltimoGet = r.eventos.lastIndexOf("db:offset=200");
    const idxPrimeiroDelete = r.eventos.findIndex((e) =>
      e.startsWith("db:delete:"),
    );
    assert(idxUltimoGet >= 0, "página 1 (offset=200) precisa ter sido lida");
    assert(idxPrimeiroDelete >= 0, "limpeza de inscrições mortas precisa rodar");
    assert(
      idxPrimeiroDelete > idxUltimoGet,
      `DELETEs devem rodar apenas APÓS a última leitura .range() (ultimoGet=${idxUltimoGet}, primeiroDelete=${idxPrimeiroDelete})`,
    );
  },
);

Deno.test(
  "T22-01 (BLOQUEIA #1): orçamento de 50s acabando durante a limpeza final interrompe os DELETEs restantes e conta removidas exato",
  async () => {
    const mortas = new Set(["/p/0", "/p/1", "/p/2", "/p/3", "/p/4"]);
    let relogio = 0;
    const r = await chamar({
      inscricoes: 205,
      statusDoPush: (caminho) => (mortas.has(caminho) ? 410 : 201),
      aoDeletarInscricao: (_filtro, totalExclusoes) => {
        if (totalExclusoes >= 2) relogio = 50_000;
      },
      opcoesHandler: {
        orcamentoMs: 50_000,
        agora: () => relogio,
      },
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.total, 205);
    assertEquals(r.corpo.enviados, 200);
    assertEquals(r.corpo.falharam, 5);
    assertEquals(r.corpo.removidas, 2);
    assertEquals(r.corpo.naoTentados, 0);
    assertEquals(r.exclusoes.length, 2);
    assertEquals(r.restantesNoBanco.length, 203);
  },
);

Deno.test(
  "T22-01 (BLOQUEIA #1): falha em um DELETE adiado loga 'send-push: falhou ao remover inscrição morta', mantém removida=false e continua os demais",
  async () => {
    const mortas = new Set(["/p/0", "/p/1", "/p/2"]);
    const r = await chamar({
      inscricoes: 5,
      statusDoPush: (caminho) => (mortas.has(caminho) ? 410 : 201),
      falharDeleteNoIndice: 2,
    });
    assertEquals(r.resposta.status, 200);
    assertEquals(r.corpo.ok, true);
    assertEquals(r.corpo.total, 5);
    assertEquals(r.corpo.enviados, 2);
    assertEquals(r.corpo.falharam, 3);
    assertEquals(r.corpo.removidas, 2);
    assertEquals(r.exclusoes.length, 3);
    assertEquals(r.restantesNoBanco.length, 3);
    assert(
      r.errosLogados.some((l) =>
        l.includes("send-push: falhou ao remover inscrição morta"),
      ),
      "erro no DELETE adiado precisa logar com o rótulo send-push",
    );
  },
);

Deno.test(
  "T22-01 (BLOQUEIA #1) unitário: DELETE adiado pendurado respeita o orçamento restante e não marca removida",
  async () => {
    const consoleErrorAnterior = console.error;
    const logs: string[] = [];
    console.error = (...args: unknown[]) => {
      logs.push(args.map((a) => String(a)).join(" "));
    };
    try {
      const servidorFalso = {
        subscribe: ({ endpoint }: { endpoint: string }) => ({
          pushTextMessage: () =>
            endpoint.endsWith("/morta")
              ? Promise.reject({ response: new Response(null, { status: 410 }) })
              : Promise.resolve(),
        }),
      };
      const inicio = Date.now();
      const r = await enviarPaginasComOrcamentoDeTempo({
        buscarPagina: (offset: number) =>
          Promise.resolve(
            offset === 0
              ? [
                { endpoint: "https://push.example/morta", p256dh: "x", auth: "y" },
                { endpoint: "https://push.example/viva", p256dh: "x", auth: "y" },
              ]
              : [],
          ),
        obterServidor: () => Promise.resolve(servidorFalso),
        aoDetectarMorta: () => new Promise<void>(() => {}),
        rotulo: "send-push",
        mensagem: "{}",
        tamanhoDaPagina: 200,
        orcamentoMs: 60,
        tempoLimitePorEnvioMs: 10_000,
      });
      const duracao = Date.now() - inicio;
      assert(
        duracao < 1_000,
        `DELETE pendurado deveria ter sido cortado em ~60 ms, durou ${duracao} ms`,
      );
      assertEquals(r.itens.length, 2);
      assertEquals(r.itens[0].ok, false);
      assertEquals(r.itens[0].status, 410);
      assertEquals(r.itens[0].removida, false);
      assertEquals(r.itens[1].ok, true);
      assert(
        logs.some((l) =>
          l.includes("send-push: falhou ao remover inscrição morta"),
        ),
        "timeout na remoção adiada precisa logar com o rótulo",
      );
    } finally {
      console.error = consoleErrorAnterior;
    }
  },
);
