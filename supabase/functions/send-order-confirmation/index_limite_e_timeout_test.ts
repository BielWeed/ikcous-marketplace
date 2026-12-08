// @ts-nocheck
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const ID = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const DONO = "c1111111-1111-4111-8111-111111111111";

function streamContado(
  pedacos: Uint8Array[],
  estado: { lidos: number; cancelado: boolean },
): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (i >= pedacos.length) {
          controller.close();
          return;
        }
        const atual = i;
        i++;
        estado.lidos++;
        const pedaco = pedacos.at(atual);
        if (pedaco) controller.enqueue(pedaco);
      },
      cancel() {
        estado.cancelado = true;
      },
    },
    new CountQueuingStrategy({ highWaterMark: 0 }),
  );
}

function criarAtraso<T>(ms: number, valor: T) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promessa = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(valor), ms);
  });
  return {
    promessa,
    limpar: () => clearTimeout(timer),
  };
}

Deno.test("send-order-confirmation: Content-Length > 32 KB devolve 413 com CORS sem ler o stream", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado([new TextEncoder().encode(JSON.stringify({ orderId: ID }))], estado);
  const req = new Request("http://local/send-order-confirmation", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(33 * 1024),
    },
    body,
  });

  const resposta = await handler(req, {
    supabase: new Proxy({}, {
      get() {
        throw new Error("não pode tocar banco com payload grande");
      },
    }) as never,
  });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(await resposta.json(), { ok: false, motivo: "payload_grande" });
  assertEquals(estado.lidos, 0);
});

Deno.test("send-order-confirmation: stream sem Content-Length acima de 32 KB corta no 2º chunk (413) sem ler o 3º", async () => {
  const estado = { lidos: 0, cancelado: false };
  const chunk = new Uint8Array(20 * 1024).fill(97); // 20 KB -> 2º chunk = 40 KB > 32 KB
  const body = streamContado([chunk, chunk, chunk], estado);
  const req = new Request("http://local/send-order-confirmation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  const resposta = await handler(req, {
    supabase: new Proxy({}, {
      get() {
        throw new Error("não pode tocar banco com payload grande");
      },
    }) as never,
  });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(await resposta.json(), { ok: false, motivo: "payload_grande" });
  assertEquals(estado.lidos, 2);
  assertEquals(estado.cancelado, true);
});

Deno.test("send-order-confirmation: porta da visitante (:195) aplica timeout e responde 502 envio_falhou", async () => {
  const atraso = criarAtraso(150, {
    data: { user_id: null, canal: "online", payment_method: "entrega" },
    error: null,
  });
  let enviou = 0;
  const supabase = {
    from: () => {
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: () => atraso.promessa,
      };
      return b;
    },
  };
  try {
    const req = new Request("http://local/send-order-confirmation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: ID, comoVisitante: true }),
    });
    const r = await handler(req, {
      supabase: supabase as never,
      tempoLimiteConsultaMs: 25,
      enviarComprovante: () => {
        enviou++;
        return Promise.resolve({ ok: true });
      },
    });
    assertEquals(r.status, 502);
    assertEquals(await r.json(), { ok: false, motivo: "envio_falhou" });
    assertEquals(enviou, 0);
  } finally {
    atraso.limpar();
  }
});

Deno.test("send-order-confirmation: auth.getUser (:226) travado estoura timeout e fecha com 401 nao_autorizado", async () => {
  const atraso = criarAtraso(150, { data: { user: { id: DONO } }, error: null });
  let leuPedido = 0;
  let enviou = 0;
  const supabase = {
    auth: { getUser: () => atraso.promessa },
    from: () => {
      leuPedido++;
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: () => Promise.resolve({ data: { user_id: DONO }, error: null }),
      };
      return b;
    },
  };
  try {
    const req = new Request("http://local/send-order-confirmation", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer jwt-de-teste",
      },
      body: JSON.stringify({ orderId: ID }),
    });
    const r = await handler(req, {
      supabase: supabase as never,
      tempoLimiteConsultaMs: 25,
      enviarComprovante: () => {
        enviou++;
        return Promise.resolve({ ok: true });
      },
    });
    assertEquals(r.status, 401);
    assertEquals(await r.json(), { ok: false, motivo: "nao_autorizado" });
    assertEquals(leuPedido, 0);
    assertEquals(enviou, 0);
  } finally {
    atraso.limpar();
  }
});

Deno.test("send-order-confirmation: leitura do pedido (:228) travada estoura timeout e devolve 502 envio_falhou", async () => {
  const atraso = criarAtraso(150, { data: { user_id: DONO }, error: null });
  let enviou = 0;
  const supabase = {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: DONO } }, error: null }) },
    from: () => {
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: () => atraso.promessa,
      };
      return b;
    },
  };
  try {
    const req = new Request("http://local/send-order-confirmation", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer jwt-de-teste",
      },
      body: JSON.stringify({ orderId: ID }),
    });
    const r = await handler(req, {
      supabase: supabase as never,
      tempoLimiteConsultaMs: 25,
      enviarComprovante: () => {
        enviou++;
        return Promise.resolve({ ok: true });
      },
    });
    assertEquals(r.status, 502);
    assertEquals(await r.json(), { ok: false, motivo: "envio_falhou" });
    assertEquals(enviou, 0);
  } finally {
    atraso.limpar();
  }
});

Deno.test("send-order-confirmation: adminAtual (:290) travado em pedido alheio estoura timeout e fecha com 401 nao_autorizado", async () => {
  const OUTRO = "c2222222-2222-4222-8222-222222222222";
  const atraso = criarAtraso(150, DONO);
  let enviou = 0;
  const supabase = {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: DONO } }, error: null }) },
    from: () => {
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: () => Promise.resolve({ data: { user_id: OUTRO }, error: null }),
      };
      return b;
    },
  };
  try {
    const req = new Request("http://local/send-order-confirmation", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer jwt-de-teste",
      },
      body: JSON.stringify({ orderId: ID }),
    });
    const r = await handler(req, {
      supabase: supabase as never,
      tempoLimiteConsultaMs: 25,
      adminAtual: () => atraso.promessa,
      enviarComprovante: () => {
        enviou++;
        return Promise.resolve({ ok: true });
      },
    });
    assertEquals(r.status, 401);
    assertEquals(await r.json(), { ok: false, motivo: "nao_autorizado" });
    assertEquals(enviou, 0);
  } finally {
    atraso.limpar();
  }
});

Deno.test("send-order-confirmation: falha no createClient sanitiza erro preservando prefixo e sem vazar mensagem/stack brutos", async () => {
  const nomes = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS"];
  const anteriores = nomes.map((n) => [n, Deno.env.get(n)] as const);
  Deno.env.set("SUPABASE_URL", "https://xyz.supabase.co");
  Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
  Deno.env.delete("SUPABASE_SECRET_KEYS");
  const chamadas: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    chamadas.push(args);
  };
  try {
    const req = new Request("http://local/send-order-confirmation", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-de-teste" },
      body: JSON.stringify({ orderId: ID }),
    });
    const r = await handler(req, {});
    assertEquals(r.status, 502);
    assertEquals(await r.json(), { ok: false, motivo: "envio_falhou" });
    assert(chamadas.length > 0, "deve registrar o erro no log");
    const primeira = chamadas[0];
    assert(
      String(primeira[0]).startsWith("send-order-confirmation: falha ao criar o client do Supabase"),
      `prefixo obrigatório perdido: ${String(primeira[0])}`,
    );
    for (const arg of primeira) {
      assertEquals(arg instanceof Error, false, "não pode logar instância Error bruta");
    }
    const texto = primeira.map((a) => String(a)).join(" ");
    assertEquals(texto.includes("supabaseKey is required"), false, `vazou err.message bruto: ${texto}`);
  } finally {
    console.error = original;
    for (const [nome, valor] of anteriores) {
      if (valor === undefined) Deno.env.delete(nome);
      else Deno.env.set(nome, valor);
    }
  }
});
