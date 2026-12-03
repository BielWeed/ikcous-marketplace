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
    throw new Error("payload acima do teto não pode tocar o banco");
  },
});

Deno.test("notify-new-order: Content-Length > 64 KB devolve 413 com CORS sem ler o stream nem tocar banco", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado([new TextEncoder().encode('{"orderId":"x"}')], estado);
  const req = new Request("http://local/notify-new-order", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(65 * 1024),
    },
    body,
  });

  const resposta = await handler(req, {
    supabase: supabaseIntocavel,
    enviarPushContado: () => Promise.reject(new Error("não pode enviar push")),
  });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(estado.lidos, 0);
});

Deno.test("notify-new-order: stream sem Content-Length acima de 64 KB corta no 2º chunk (413) sem ler o 3º", async () => {
  const estado = { lidos: 0, cancelado: false };
  const chunk = new Uint8Array(40 * 1024).fill(97);
  const body = streamContado([chunk, chunk, chunk], estado);
  const req = new Request("http://local/notify-new-order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  const resposta = await handler(req, {
    supabase: supabaseIntocavel,
    enviarPushContado: () => Promise.reject(new Error("não pode enviar push")),
  });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(estado.lidos, 2);
  assertEquals(estado.cancelado, true);
});
