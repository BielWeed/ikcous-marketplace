// @ts-nocheck
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const REMETENTE = {
  origem: "ambiente",
  usuario: "ambiente@exemplo.com",
  senha: "senha-do-ambiente",
  motivo: "sem_registro",
  reserva: null,
};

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

Deno.test("send-otp-email: Content-Length > 16 KB devolve 413 com CORS completo sem ler o stream", async () => {
  const estado = { lidos: 0, cancelado: false };
  const body = streamContado([new TextEncoder().encode('{"email":"a@b.c"}')], estado);
  const req = new Request("http://local/send-otp-email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(17 * 1024),
    },
    body,
  });

  const r = await handler(req, {
    supabase: new Proxy({}, {
      get() {
        throw new Error("não pode tocar banco com payload grande");
      },
    }),
  });

  assertEquals(r.status, 413);
  assertEquals(r.headers.get("Access-Control-Allow-Origin"), "*");
  assert(r.headers.get("Access-Control-Allow-Headers")?.includes("content-type"));
  assertEquals(await r.json(), { ok: false, motivo: "payload_grande" });
  assertEquals(estado.lidos, 0);
});

Deno.test("send-otp-email: stream sem Content-Length acima de 16 KB corta no 2º chunk (413) sem ler o 3º", async () => {
  const estado = { lidos: 0, cancelado: false };
  const chunk = new Uint8Array(10 * 1024).fill(97); // 10 KB -> 2º chunk = 20 KB > 16 KB
  const body = streamContado([chunk, chunk, chunk], estado);
  const req = new Request("http://local/send-otp-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  const r = await handler(req, {
    supabase: new Proxy({}, {
      get() {
        throw new Error("não pode tocar banco com payload grande");
      },
    }),
  });

  assertEquals(r.status, 413);
  assertEquals(r.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(await r.json(), { ok: false, motivo: "payload_grande" });
  assertEquals(estado.lidos, 2);
  assertEquals(estado.cancelado, true);
});

Deno.test("send-otp-email: RPC generate_order_otp_v2 travada estoura timeout -> 502 envio_falhou com log seguro", async () => {
  const atraso = criarAtraso(150, {
    data: { ok: true, email: "cliente@exemplo.com", otp_code: "654321" },
    error: null,
  });
  let enviou = 0;
  const logs: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => String(a)).join(" "));
  };
  try {
    const req = new Request("http://local/send-otp-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "cliente@exemplo.com",
        whatsapp: "11999999999",
        orderFragment: "ABC123",
      }),
    });
    const r = await handler(req, {
      supabase: { rpc: () => atraso.promessa },
      resolverRemetente: () => Promise.resolve(REMETENTE),
      enviarEmail: () => {
        enviou++;
        return Promise.resolve();
      },
      tempoLimiteRpcMs: 25,
    });
    assertEquals(r.status, 502);
    assertEquals(await r.json(), { ok: false, motivo: "envio_falhou" });
    assertEquals(enviou, 0);
    const junto = logs.join("\n");
    assert(junto.includes("tempo_esgotado"), `esperava tempo_esgotado no log: ${junto}`);
    for (const dado of ["cliente@exemplo.com", "11999999999", "ABC123", "654321"]) {
      assertEquals(junto.includes(dado), false, `vazou ${dado}`);
    }
  } finally {
    console.error = originalError;
    atraso.limpar();
  }
});

Deno.test("send-otp-email: erro da RPC sanitiza error.message e loga apenas code seguro", async () => {
  const logs: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => String(a)).join(" "));
  };
  try {
    const req = new Request("http://local/send-otp-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "cliente@exemplo.com",
        whatsapp: "11999999999",
        orderFragment: "ABC123",
      }),
    });
    const r = await handler(req, {
      supabase: {
        rpc: () =>
          Promise.resolve({
            data: null,
            error: {
              code: "57014",
              message: "statement timeout cliente@exemplo.com 11999999999 ABC123 segredo-postgres",
            },
          }),
      },
      resolverRemetente: () => Promise.resolve(REMETENTE),
      enviarEmail: () => Promise.reject(new Error("não deveria enviar")),
    });
    assertEquals(r.status, 502);
    assertEquals(await r.json(), { ok: false, motivo: "envio_falhou" });
    const junto = logs.join("\n");
    assert(junto.includes("send-otp-email: RPC falhou: 57014"), `esperava code seguro: ${junto}`);
    for (const proibido of ["segredo-postgres", "statement timeout", "cliente@exemplo.com", "11999999999", "ABC123"]) {
      assertEquals(junto.includes(proibido), false, `log vazou ${proibido}: ${junto}`);
    }
  } finally {
    console.error = originalError;
  }
});
