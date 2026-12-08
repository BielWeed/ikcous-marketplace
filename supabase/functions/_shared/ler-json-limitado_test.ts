import {
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerJsonLimitado } from "./ler-json-limitado.ts";

function streamEmPedacos(
  pedacos: Uint8Array[],
  aoLer?: (indice: number) => void,
  aoCancelar?: () => void,
): ReadableStream<Uint8Array> {
  let indice = 0;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (indice >= pedacos.length) {
          controller.close();
          return;
        }
        const atual = indice;
        indice++;
        aoLer?.(atual);
        const pedaco = pedacos.at(atual);
        if (pedaco) controller.enqueue(pedaco);
      },
      cancel() {
        aoCancelar?.();
      },
    },
    new CountQueuingStrategy({ highWaterMark: 0 }),
  );
}

Deno.test("lerJsonLimitado: JSON válido dentro do limite e no limite exato são aceitos", async () => {
  const texto = JSON.stringify({ ok: true, n: 42 });
  const bytes = new TextEncoder().encode(texto).byteLength;

  const r1 = await lerJsonLimitado(
    new Request("http://local/t", { method: "POST", body: texto }),
    bytes + 10,
  );
  assertEquals(r1, { ok: true, dados: { ok: true, n: 42 } });

  const r2 = await lerJsonLimitado(
    new Request("http://local/t", { method: "POST", body: texto }),
    bytes,
  );
  assertEquals(r2, { ok: true, dados: { ok: true, n: 42 } });

  const r3 = await lerJsonLimitado(
    new Request("http://local/t", { method: "POST", body: texto }),
    bytes - 1,
  );
  assertEquals(r3, { ok: false, erro: "payload_grande" });
});

Deno.test("lerJsonLimitado: Content-Length acima do teto rejeita cedo SEM ler nenhum chunk do stream", async () => {
  let chunksLidos = 0;
  let cancelou = false;
  const encoder = new TextEncoder();
  const body = streamEmPedacos(
    [encoder.encode('{"a":1}')],
    () => {
      chunksLidos++;
    },
    () => {
      cancelou = true;
    },
  );
  const req = new Request("http://local/t", {
    method: "POST",
    headers: { "Content-Length": "99999" },
    body,
  });

  const resultado = await lerJsonLimitado(req, 64);

  assertEquals(resultado, { ok: false, erro: "payload_grande" });
  assertEquals(chunksLidos, 0, "não pode puxar nenhum chunk quando Content-Length já excede o teto");
  assertEquals(cancelou, true, "deve cancelar o stream para não vazar recurso");
});

Deno.test("lerJsonLimitado: stream SEM Content-Length que excede teto no 2º chunk aborta SEM ler o 3º chunk", async () => {
  let chunksLidos = 0;
  let cancelou = false;
  const encoder = new TextEncoder();
  const body = streamEmPedacos(
    [
      encoder.encode('{"a":"1234567890"'), // 17 bytes (<= 24)
      encoder.encode(',"b":"1234567890"'), // +17 = 34 bytes (> 24)
      encoder.encode(',"c":"nao_deve_ser_lido"}'),
    ],
    () => {
      chunksLidos++;
    },
    () => {
      cancelou = true;
    },
  );
  const req = new Request("http://local/t", {
    method: "POST",
    body,
  });

  const resultado = await lerJsonLimitado(req, 24);

  assertEquals(resultado, { ok: false, erro: "payload_grande" });
  assertEquals(chunksLidos, 2, "deve cortar no 2º chunk sem nunca ler o 3º");
  assertEquals(cancelou, true, "deve cancelar o stream ao cortar");
});

Deno.test("lerJsonLimitado: Content-Length mentiroso (menor que o real) ainda corta via streaming", async () => {
  let chunksLidos = 0;
  const encoder = new TextEncoder();
  const body = streamEmPedacos(
    [
      encoder.encode('{"x":"1234567890"}'), // 18 bytes
      encoder.encode("extra-que-estoura"), // +17 = 35 bytes > 20
      encoder.encode("terceiro-chunk"),
    ],
    () => {
      chunksLidos++;
    },
  );
  const req = new Request("http://local/t", {
    method: "POST",
    headers: { "Content-Length": "10" },
    body,
  });

  const resultado = await lerJsonLimitado(req, 20);

  assertEquals(resultado, { ok: false, erro: "payload_grande" });
  assertEquals(chunksLidos, 2);
});

Deno.test("lerJsonLimitado: UTF-8 multi-byte partido entre chunks decodifica intacto e mede teto em BYTES", async () => {
  const texto = JSON.stringify({ msg: "ação 🚀" });
  const bytes = new TextEncoder().encode(texto);
  // Corta propositalmente no meio de um caractere multi-byte
  const meio = bytes.indexOf(0xc3) + 1;
  const body = streamEmPedacos([bytes.slice(0, meio), bytes.slice(meio)]);
  const ok = await lerJsonLimitado(
    new Request("http://local/t", { method: "POST", body }),
    bytes.byteLength,
  );
  assertEquals(ok, { ok: true, dados: { msg: "ação 🚀" } });

  // Mesmo número de caracteres (length <= teto), mas byteLength > teto -> payload_grande
  const muitosBytes = JSON.stringify({ s: "éééééééééé" });
  const comprimentoChars = muitosBytes.length;
  const comprimentoBytes = new TextEncoder().encode(muitosBytes).byteLength;
  assertEquals(comprimentoBytes > comprimentoChars, true);
  const grande = await lerJsonLimitado(
    new Request("http://local/t", { method: "POST", body: muitosBytes }),
    comprimentoChars,
  );
  assertEquals(grande, { ok: false, erro: "payload_grande" });
});

Deno.test("lerJsonLimitado: corpo nulo, vazio, JSON inválido ou stream com erro retornam json_invalido", async () => {
  assertEquals(
    await lerJsonLimitado(new Request("http://local/t", { method: "POST" }), 64),
    { ok: false, erro: "json_invalido" },
  );
  assertEquals(
    await lerJsonLimitado(new Request("http://local/t", { method: "POST", body: "" }), 64),
    { ok: false, erro: "json_invalido" },
  );
  assertEquals(
    await lerJsonLimitado(new Request("http://local/t", { method: "POST", body: "{quebrado" }), 64),
    { ok: false, erro: "json_invalido" },
  );
  const streamComErro = new ReadableStream<Uint8Array>({
    pull() {
      throw new Error("falha de transporte");
    },
  });
  assertEquals(
    await lerJsonLimitado(new Request("http://local/t", { method: "POST", body: streamComErro }), 64),
    { ok: false, erro: "json_invalido" },
  );
});
