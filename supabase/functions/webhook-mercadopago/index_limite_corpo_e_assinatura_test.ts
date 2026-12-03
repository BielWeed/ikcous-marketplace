// @ts-nocheck
import {
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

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

const supabaseIntocavel = new Proxy({}, {
  get() {
    throw new Error("não pode tocar o banco antes da porta de entrada");
  },
});

const fetchIntocavel = () => {
  throw new Error("não pode chamar o MP antes da porta de entrada");
};

const ASSINATURA_FORMATO_VALIDO = `ts=1700000000,v1=${"a".repeat(64)}`;

Deno.test("webhook-mercadopago: requisição SEM x-signature recusa 401 ANTES de ler um único byte do corpo", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado(
    [new TextEncoder().encode(JSON.stringify({ data: { id: "999" } }))],
    estado,
  );
  const req = new Request("http://localhost/webhook-mercadopago", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  const resposta = await handler(req, {
    supabase: supabaseIntocavel as never,
    fetchImpl: fetchIntocavel as never,
  });

  assertEquals(resposta.status, 401);
  assertEquals(await resposta.json(), { error: "Assinatura inválida." });
  assertEquals(estado.lidos, 0, "não pode ler o corpo quando falta x-signature");
});

Deno.test("webhook-mercadopago: x-signature malformada recusa 401 ANTES de ler o corpo", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado(
    [new TextEncoder().encode(JSON.stringify({ data: { id: "999" } }))],
    estado,
  );
  const req = new Request("http://localhost/webhook-mercadopago", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-signature": "ts=1700000000" },
    body,
  });

  const resposta = await handler(req, {
    supabase: supabaseIntocavel as never,
    fetchImpl: fetchIntocavel as never,
  });

  assertEquals(resposta.status, 401);
  assertEquals(await resposta.json(), { error: "Assinatura inválida." });
  assertEquals(estado.lidos, 0, "não pode ler o corpo quando x-signature está malformada");
});

Deno.test("webhook-mercadopago: Content-Length > 64 KB devolve 413 com CORS sem ler nenhum chunk", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado(
    [new TextEncoder().encode('{"data":{"id":"1"}}')],
    estado,
  );
  const req = new Request("http://localhost/webhook-mercadopago", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-signature": ASSINATURA_FORMATO_VALIDO,
      "Content-Length": String(65 * 1024),
    },
    body,
  });

  const resposta = await handler(req, {
    supabase: supabaseIntocavel as never,
    fetchImpl: fetchIntocavel as never,
  });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(estado.lidos, 0, "Content-Length acima do limite corta antes de ler o stream");
});

Deno.test("webhook-mercadopago: stream sem Content-Length acima de 64 KB corta no 2º chunk (413) sem ler o 3º", async () => {
  const estado = { lidos: 0, cancelado: false };
  const chunkGrande = new Uint8Array(40 * 1024).fill(97); // 40 KB cada -> 2º chunk = 80 KB > 64 KB
  const body = streamContado([chunkGrande, chunkGrande, chunkGrande], estado);
  const req = new Request("http://localhost/webhook-mercadopago", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-signature": ASSINATURA_FORMATO_VALIDO,
    },
    body,
  });

  const resposta = await handler(req, {
    supabase: supabaseIntocavel as never,
    fetchImpl: fetchIntocavel as never,
  });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(estado.lidos, 2, "deve interromper no 2º chunk sem ler o 3º");
  assertEquals(estado.cancelado, true);
});
