import {
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const ORIGEM = "https://supa-fake.local";
const ERRO_DO_BANCO = 'relation "push_subscriptions" does not exist';

async function chamar(
  payload: Record<string, unknown>,
  antesDaAutorizacao = false,
) {
  const ambiente = {
    SUPABASE_URL: antesDaAutorizacao ? "url-invalida" : ORIGEM,
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "anon-de-teste" }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: "service-role-de-teste" }),
  };
  const anteriores = Object.keys(ambiente).map(
    (chave) => [chave, Deno.env.get(chave)] as const,
  );
  const fetchAnterior = globalThis.fetch;
  const consoleAnterior = console.error;
  const logs: string[] = [];
  const consultas: string[] = [];

  try {
    for (const [chave, valor] of Object.entries(ambiente)) {
      Deno.env.set(chave, valor);
    }
    console.error = (...args: unknown[]) => {
      logs.push(
        args.map((a) => a instanceof Error ? a.message : JSON.stringify(a))
          .join(" "),
      );
    };
    globalThis.fetch = async (entrada) => {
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
          return json({
            id: "admin-de-teste",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: "admin" },
          });
        case "/rest/v1/profiles":
          return json({ role: "admin" });
        case "/rest/v1/push_subscriptions":
          return json({ code: "42P01", message: ERRO_DO_BANCO }, 404);
        default:
          throw new Error("Requisição fora do roteiro do teste");
      }
    };

    const headers = new Headers({ "Content-Type": "application/json" });
    if (!antesDaAutorizacao) {
      headers.set("Authorization", "Bearer jwt-de-teste");
    }
    const resposta = await handler(
      new Request("http://local/send-push", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      }),
    );
    return {
      status: resposta.status,
      corpo: await resposta.json(),
      consultas,
      logs: logs.join("\n"),
    };
  } finally {
    globalThis.fetch = fetchAnterior;
    console.error = consoleAnterior;
    for (const [chave, valor] of anteriores) {
      if (valor === undefined) Deno.env.delete(chave);
      else Deno.env.set(chave, valor);
    }
  }
}

Deno.test("send-push: erro do banco fica no log, não no corpo da resposta", async () => {
  const r = await chamar({ title: "Promoção", body: "Texto fictício" });
  assertEquals(r.consultas, [
    "/auth/v1/user",
    "/rest/v1/profiles",
    "/rest/v1/push_subscriptions",
  ]);
  assertEquals(r.status, 400);
  assertStringIncludes(r.logs, "push_subscriptions");
  assertEquals(r.corpo, {
    ok: false,
    error: "Não foi possível enviar a notificação.",
  });
});

Deno.test("send-push: erro de configuração antes da autorização também fica fora da resposta", async () => {
  const r = await chamar({}, true);
  assertEquals(r.consultas, []);
  assertEquals(r.status, 400);
  assertEquals(r.corpo, {
    ok: false,
    error: "Não foi possível enviar a notificação.",
  });
});

Deno.test("send-push: aviso de pedido sem destinatário mantém a mensagem específica", async () => {
  const r = await chamar({ data: { type: "order_status" } });
  assertEquals(r.consultas, ["/auth/v1/user", "/rest/v1/profiles"]);
  assertEquals(r.status, 400);
  assertEquals(r.corpo, {
    ok: false,
    error:
      "Aviso de status de pedido exige o destinatário (targetUserId): sem ele iria para todos os clientes",
  });
});
