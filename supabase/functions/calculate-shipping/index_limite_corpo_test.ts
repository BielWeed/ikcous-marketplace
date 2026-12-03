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

Deno.test("calculate-shipping: Content-Length > 256 KB devolve 413 com CORS sem ler o stream", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado([new TextEncoder().encode('{"cep":"01001000"}')], estado);
  const req = new Request("http://localhost/calculate-shipping", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(257 * 1024),
    },
    body,
  });

  const resposta = await handler(req, { supabase: supabaseIntocavel });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(estado.lidos, 0);
});

Deno.test("calculate-shipping: stream sem Content-Length acima de 256 KB corta no 2º chunk (413) sem ler o 3º", async () => {
  const estado = { lidos: 0, cancelado: false };
  const chunk = new Uint8Array(150 * 1024).fill(97); // 150 KB -> 2º chunk = 300 KB > 256 KB
  const body = streamContado([chunk, chunk, chunk], estado);
  const req = new Request("http://localhost/calculate-shipping", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  const resposta = await handler(req, { supabase: supabaseIntocavel });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(estado.lidos, 2);
  assertEquals(estado.cancelado, true);
});

Deno.test("calculate-shipping: CONTROLE — carrinho com 100 itens (~40 KB < 256 KB) passa pelo limite de corpo", async () => {
  const cart = Array.from({ length: 100 }, (_, i) => ({
    productId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    quantity: 1,
    product: {
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      name: `Produto de teste número ${i} com descrição realista para simular um carrinho cheio`,
      description: "x".repeat(200),
    },
  }));
  const corpoTexto = JSON.stringify({ cart });
  const bytes = new TextEncoder().encode(corpoTexto).byteLength;
  assertEquals(bytes > 25 * 1024 && bytes < 256 * 1024, true, `tamanho inesperado: ${bytes}`);

  const req = new Request("http://localhost/calculate-shipping", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: corpoTexto,
  });

  // Sem CEP: deve passar da leitura do corpo (não 413!) e cair na validação de CEP (400)
  const resposta = await handler(req, { supabase: supabaseIntocavel });

  assertEquals(resposta.status, 400);
  assertEquals((await resposta.json()).error, "CEP de destino é obrigatório");
});
