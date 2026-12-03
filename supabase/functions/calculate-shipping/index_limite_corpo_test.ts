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

Deno.test("calculate-shipping: Content-Length > 2 MB devolve 413 com CORS sem ler o stream", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado([new TextEncoder().encode('{"cep":"01001000"}')], estado);
  const req = new Request("http://localhost/calculate-shipping", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(2 * 1024 * 1024 + 1024),
    },
    body,
  });

  const resposta = await handler(req, { supabase: supabaseIntocavel });

  assertEquals(resposta.status, 413);
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(estado.lidos, 0);
});

Deno.test("calculate-shipping: stream sem Content-Length acima de 2 MB corta no 2º chunk (413) sem ler o 3º", async () => {
  const estado = { lidos: 0, cancelado: false };
  // 1,2 MB cada -> 2º chunk = 2,4 MB > 2 MB
  const chunk = new Uint8Array(1200 * 1024).fill(97);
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

Deno.test("calculate-shipping: CONTROLE — carrinho realista do app com variants(60) + description + images (~400 KB) NÃO dá 413", async () => {
  const variantes = Array.from({ length: 60 }, (_, v) => ({
    id: `10000000-0000-4000-8000-${String(v).padStart(12, "0")}`,
    name: "Tamanho / Cor",
    value: `Variacao-${v}-Azul-Marinho`,
    stock: 15,
    price_override: 149.9,
  }));
  const cart = Array.from({ length: 30 }, (_, i) => ({
    productId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    quantity: 1,
    product: {
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      name: `Vestido Midi Linho Coleção Realista #${i}`,
      description: "Descrição detalhada do produto no app em produção. ".repeat(80),
      images: [
        `https://cdn.exemplo.com/produtos/${i}/foto-principal-alta-resolucao.webp`,
        `https://cdn.exemplo.com/produtos/${i}/foto-detalhe-tecido-alta-resolucao.webp`,
        `https://cdn.exemplo.com/produtos/${i}/foto-costas-alta-resolucao.webp`,
      ],
      variants: variantes,
    },
  }));
  const corpoTexto = JSON.stringify({ cart });
  const bytes = new TextEncoder().encode(corpoTexto).byteLength;
  assertEquals(
    bytes > 300 * 1024 && bytes < 2 * 1024 * 1024,
    true,
    `payload realista esperado entre 300 KB e 2 MB, medido: ${bytes}`,
  );

  const req = new Request("http://localhost/calculate-shipping", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: corpoTexto,
  });

  // Sem CEP: passa da leitura do corpo (nunca 413!) e chega na validação de CEP (400)
  const resposta = await handler(req, { supabase: supabaseIntocavel });

  assertEquals(resposta.status, 400);
  assertEquals((await resposta.json()).error, "CEP de destino é obrigatório");
});
