import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const ORIGEM = "https://supa-fake.local";
const CABECALHOS_CORS = [
  "authorization",
  "x-client-info",
  "apikey",
  "content-type",
];

function exigirCorsEJson(resposta: Response, rotulo: string) {
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*", rotulo);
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

async function chamarComCorpoCru(
  corpoCru: string,
  opcoes: { autorizacao?: string | null } = {},
) {
  const ambiente: Record<string, string> = {
    SUPABASE_URL: ORIGEM,
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "anon-de-teste" }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: "service-role-de-teste" }),
  };
  const anteriores = Object.keys(ambiente).map(
    (chave) => [chave, Deno.env.get(chave)] as const,
  );
  const fetchAnterior = globalThis.fetch;
  const consoleErrorAnterior = console.error;
  const consoleLogAnterior = console.log;
  const consultas: string[] = [];
  const errosLogados: string[] = [];

  try {
    for (const [chave, valor] of Object.entries(ambiente)) {
      Deno.env.set(chave, valor);
    }
    console.error = (...args: unknown[]) => {
      errosLogados.push(
        args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a)))
          .join(" "),
      );
    };
    console.log = () => {};
    globalThis.fetch = (entrada: Request | URL | string) => {
      const url = new URL(
        entrada instanceof Request ? entrada.url : String(entrada),
      );
      assertEquals(url.origin, ORIGEM);
      consultas.push(url.pathname);
      const json = (dados: unknown, status = 200) =>
        new Response(JSON.stringify(dados), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      switch (url.pathname) {
        case "/auth/v1/user":
          return Promise.resolve(
            json({
              id: "admin-de-teste",
              aud: "authenticated",
              role: "authenticated",
              app_metadata: { provider: "email", role: "admin" },
            }),
          );
        case "/rest/v1/profiles":
          return Promise.resolve(json({ role: "admin" }));
        case "/rest/v1/push_subscriptions":
          return Promise.resolve(
            json([
              {
                id: "sub-1",
                endpoint: "https://push-fake.local/sub-1",
                p256dh: "chave-pub-fake",
                auth: "auth-fake",
              },
            ]),
          );
        default:
          return Promise.reject(
            new Error(`Requisição fora do roteiro: ${url.pathname}`),
          );
      }
    };

    const headers = new Headers({ "Content-Type": "application/json" });
    const autorizacao =
      opcoes.autorizacao === undefined ? "Bearer jwt-de-teste" : opcoes.autorizacao;
    if (autorizacao !== null) {
      headers.set("Authorization", autorizacao);
    }

    const resposta = await handler(
      new Request("http://local/send-push", {
        method: "POST",
        headers,
        body: corpoCru,
      }),
    );

    return {
      resposta,
      corpo: await resposta.json(),
      consultas,
      errosLogados,
    };
  } finally {
    globalThis.fetch = fetchAnterior;
    console.error = consoleErrorAnterior;
    console.log = consoleLogAnterior;
    for (const [chave, valor] of anteriores) {
      if (valor === undefined) Deno.env.delete(chave);
      else Deno.env.set(chave, valor);
    }
  }
}

const CORPOS_NAO_OBJETO: ReadonlyArray<readonly [string, string]> = [
  ["null", "null"],
  ["array vazio", "[]"],
  ["array com itens", "[1]"],
  ["string", '"texto"'],
  ["string vazia", '""'],
  ["número positivo", "123"],
  ["zero", "0"],
  ["booleano true", "true"],
  ["booleano false", "false"],
  ["JSON quebrado", "{quebrado"],
];

for (const [rotulo, corpoCru] of CORPOS_NAO_OBJETO) {
  Deno.test(
    `send-push: corpo ${rotulo} devolve 400 limpo com CORS, sem TypeError e sem consultar push_subscriptions`,
    async () => {
      const r = await chamarComCorpoCru(corpoCru);
      assertEquals(r.resposta.status, 400, rotulo);
      exigirCorsEJson(r.resposta, rotulo);
      assertEquals(
        r.corpo,
        { ok: false, error: "Não foi possível enviar a notificação." },
        rotulo,
      );
      assertEquals(
        r.consultas,
        ["/auth/v1/user", "/rest/v1/profiles"],
        `${rotulo}: não pode consultar push_subscriptions nem disparar broadcast`,
      );
      assertEquals(
        r.errosLogados,
        [],
        `${rotulo}: não pode lançar TypeError/SyntaxError para o catch genérico`,
      );
    },
  );
}

Deno.test(
  "send-push: controle — sem Authorization continua recusando antes de ler o corpo",
  async () => {
    const r = await chamarComCorpoCru("null", { autorizacao: null });
    assertEquals(r.resposta.status, 400);
    exigirCorsEJson(r.resposta, "sem Authorization");
    assertEquals(r.corpo, { ok: false, error: "Missing Authorization header" });
    assertEquals(r.consultas, []);
  },
);
