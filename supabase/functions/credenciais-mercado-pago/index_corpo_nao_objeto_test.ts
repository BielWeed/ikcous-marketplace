import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const fetchNativo = globalThis.fetch;
const ORIGEM = "https://supa-fake.local";
const ID_ADMIN = "admin-1111-2222";
const ID_CLIENTE = "cliente-3333-4444";
const CABECALHOS_CORS = [
  "authorization",
  "x-client-info",
  "apikey",
  "content-type",
];

let fetchAtivo: typeof fetch = fetchNativo;
globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) =>
  fetchAtivo(input, init)) as typeof fetch;

const { handler } = await import("./index.ts");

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

async function comAmbiente<T>(fn: () => Promise<T>): Promise<T> {
  const ambiente: Record<string, string> = {
    SUPABASE_URL: ORIGEM,
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "anon-de-teste" }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: "service-role-de-teste" }),
  };
  const anteriores = Object.keys(ambiente).map(
    (chave) => [chave, Deno.env.get(chave)] as const,
  );
  for (const [chave, valor] of Object.entries(ambiente)) {
    Deno.env.set(chave, valor);
  }
  try {
    return await fn();
  } finally {
    fetchAtivo = fetchNativo;
    for (const [chave, valor] of anteriores) {
      if (valor === undefined) Deno.env.delete(chave);
      else Deno.env.set(chave, valor);
    }
  }
}

function criarFetchAdminMonitorado(chamadas: string[]): typeof fetch {
  return ((input: Request | URL | string) => {
    const url = String(input instanceof Request ? input.url : input);
    chamadas.push(url);
    if (url.includes("/auth/v1/user")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: ID_ADMIN,
            email: "admin@teste.local",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: "admin" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.includes("/rest/v1/profiles")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ id: ID_ADMIN, role: "admin" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ message: "fora do roteiro" }), {
        status: 404,
      }),
    );
  }) as typeof fetch;
}

function criarFetchClienteMonitorado(chamadas: string[]): typeof fetch {
  return ((input: Request | URL | string) => {
    const url = String(input instanceof Request ? input.url : input);
    chamadas.push(url);
    if (url.includes("/auth/v1/user")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: ID_CLIENTE,
            email: "cliente@teste.local",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: "customer" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.includes("/rest/v1/profiles")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ id: ID_CLIENTE, role: "customer" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ message: "fora do roteiro" }), {
        status: 404,
      }),
    );
  }) as typeof fetch;
}

const CORPOS_NAO_OBJETO: ReadonlyArray<readonly [string, string]> = [
  ["null", "null"],
  ["array vazio", "[]"],
  ["array com itens", "[1, 2]"],
  ["string", '"texto"'],
  ["string vazia", '""'],
  ["número positivo", "123"],
  ["zero", "0"],
  ["booleano true", "true"],
  ["booleano false", "false"],
  ["JSON quebrado", "{quebrado"],
  ["corpo vazio", ""],
];

Deno.test(
  "credenciais-mercado-pago: sem admin (sem Authorization ou cliente comum), corpo inválido ou > 32 KiB devolve 401 ANTES de ler o corpo HTTP",
  async () => {
    await comAmbiente(async () => {
      const supabaseIntocavel = new Proxy(
        {},
        {
          get() {
            throw new Error("não pode acessar o banco sem admin");
          },
        },
      );

      // 1) Sem Authorization: nem toca rede nem consome o stream do corpo
      {
        const chamadasFetch: string[] = [];
        fetchAtivo = criarFetchAdminMonitorado(chamadasFetch);
        let leuStream = false;
        const stream = new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              leuStream = true;
              controller.enqueue(new Uint8Array(64 * 1024).fill(97));
              controller.close();
            },
          },
          { highWaterMark: 0 },
        );
        const req = new Request("http://local/credenciais-mercado-pago", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: stream,
        });
        const resposta = await handler(req, {
          supabase: supabaseIntocavel,
          donoAtual: () => Promise.reject(new Error("não pode consultar dono")),
        });
        assertEquals(resposta.status, 401);
        exigirCorsEJson(resposta, "sem Authorization");
        assertEquals(await resposta.json(), {
          erro:
            "Não autorizado: só o dono da loja mexe nas chaves de pagamento.",
        });
        assertEquals(chamadasFetch, []);
        assertEquals(req.bodyUsed, false, "não pode consumir req.body antes do check de admin");
        assertEquals(leuStream, false, "não pode ler o corpo antes do check de admin");
        await req.body?.cancel().catch(() => {});
      }

      // 2) JWT de cliente comum + JSON quebrado -> 401 antes de ler o corpo
      {
        const chamadasFetch: string[] = [];
        fetchAtivo = criarFetchClienteMonitorado(chamadasFetch);
        const req = new Request("http://local/credenciais-mercado-pago", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer jwt-cliente-fake",
          },
          body: "{quebrado",
        });
        const resposta = await handler(req, {
          supabase: supabaseIntocavel,
          donoAtual: () => Promise.reject(new Error("não pode consultar dono")),
        });
        assertEquals(resposta.status, 401);
        exigirCorsEJson(resposta, "cliente comum");
        assertEquals(req.bodyUsed, false, "não pode consumir o corpo de cliente comum");
        assertEquals(chamadasFetch.length, 2);
      }
    });
  },
);

for (const [rotulo, corpoCru] of CORPOS_NAO_OBJETO) {
  Deno.test(
    `credenciais-mercado-pago: com admin, corpo ${rotulo} devolve 400 limpo com CORS, sem TypeError e sem tocar banco, dono ou MP`,
    async () => {
      await comAmbiente(async () => {
        const chamadasFetch: string[] = [];
        let chamadasDono = 0;
        let chamadasBuscar = 0;
        fetchAtivo = criarFetchAdminMonitorado(chamadasFetch);

        const supabaseIntocavel = new Proxy(
          {},
          {
            get() {
              throw new Error(
                `corpo ${rotulo} não pode acessar o cliente do banco`,
              );
            },
          },
        );

        const req = new Request("http://local/credenciais-mercado-pago", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer jwt-admin-fake",
          },
          body: corpoCru,
        });

        const resposta = await handler(req, {
          supabase: supabaseIntocavel,
          donoAtual: () => {
            chamadasDono++;
            return Promise.resolve(ID_ADMIN);
          },
          buscar: () => {
            chamadasBuscar++;
            return Promise.reject(
              new Error("não pode chamar API externa do Mercado Pago"),
            );
          },
        });

        assertEquals(resposta.status, 400, rotulo);
        exigirCorsEJson(resposta, rotulo);
        assertEquals(
          await resposta.json(),
          { erro: "Corpo inválido: esperado JSON." },
          rotulo,
        );
        assertEquals(chamadasFetch.length, 2, `${rotulo}: porta de admin roda antes do corpo`);
        assertEquals(chamadasDono, 0, `${rotulo}: não pode consultar dono`);
        assertEquals(chamadasBuscar, 0, `${rotulo}: não pode chamar MP`);
      });
    },
  );
}

Deno.test(
  "credenciais-mercado-pago: com admin, corpo > 32 KiB (Content-Length ou stream chunked) devolve 413 com CORS sem tocar banco, dono ou MP (32 KiB exatos passa)",
  async () => {
    await comAmbiente(async () => {
      const supabaseIntocavel = new Proxy(
        {},
        {
          get() {
            throw new Error("corpo > 32 KiB não pode acessar o banco");
          },
        },
      );
      let chamadasDono = 0;

      // 1) Content-Length > 32 KiB
      {
        const chamadasFetch: string[] = [];
        fetchAtivo = criarFetchAdminMonitorado(chamadasFetch);
        const grande = JSON.stringify({ acao: "ler", pad: "x".repeat(33 * 1024) });
        const req = new Request("http://local/credenciais-mercado-pago", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(new TextEncoder().encode(grande).byteLength),
            Authorization: "Bearer jwt-admin-fake",
          },
          body: grande,
        });
        const resposta = await handler(req, {
          supabase: supabaseIntocavel,
          donoAtual: () => {
            chamadasDono++;
            return Promise.resolve(ID_ADMIN);
          },
        });
        assertEquals(resposta.status, 413);
        exigirCorsEJson(resposta, "413 content-length");
        assertEquals(chamadasDono, 0);
      }

      // 2) Stream chunked sem Content-Length
      {
        const chamadasFetch: string[] = [];
        fetchAtivo = criarFetchAdminMonitorado(chamadasFetch);
        let chunksLidos = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            chunksLidos++;
            if (chunksLidos > 20) {
              controller.close();
              return;
            }
            controller.enqueue(new Uint8Array(8 * 1024).fill(97));
          },
        });
        const req = new Request("http://local/credenciais-mercado-pago", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer jwt-admin-fake",
          },
          body: stream,
        });
        const resposta = await handler(req, {
          supabase: supabaseIntocavel,
          donoAtual: () => {
            chamadasDono++;
            return Promise.resolve(ID_ADMIN);
          },
        });
        assertEquals(resposta.status, 413);
        exigirCorsEJson(resposta, "413 chunked");
        assert(chunksLidos <= 6, `stream deveria cortar cedo, leu ${chunksLidos}`);
        assertEquals(chamadasDono, 0);
      }

      // 3) Borda inclusiva: exatamente 32 KiB passa da leitura de tamanho
      {
        const chamadasFetch: string[] = [];
        fetchAtivo = criarFetchAdminMonitorado(chamadasFetch);
        const prefixo = '{"acao":"inexistente","pad":"';
        const sufixo = '"}';
        const exato = `${prefixo}${"a".repeat(32 * 1024 - prefixo.length - sufixo.length)}${sufixo}`;
        assertEquals(new TextEncoder().encode(exato).byteLength, 32 * 1024);
        const req = new Request("http://local/credenciais-mercado-pago", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer jwt-admin-fake",
          },
          body: exato,
        });
        const resposta = await handler(req, {
          supabase: {},
          donoAtual: () => Promise.resolve(ID_ADMIN),
        });
        assertEquals(resposta.status, 400);
        assertEquals(await resposta.json(), {
          erro:
            "Ação desconhecida: use ler, salvar, testar, ligar_pix ou desligar_pix.",
        });
      }
    });
  },
);

Deno.test(
  "credenciais-mercado-pago: controle — objeto plano válido continua passando da validação de corpo",
  async () => {
    await comAmbiente(async () => {
      const chamadasFetch: string[] = [];
      fetchAtivo = criarFetchAdminMonitorado(chamadasFetch);

      const req = new Request("http://local/credenciais-mercado-pago", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-admin-fake",
        },
        body: JSON.stringify({ acao: "inexistente" }),
      });

      const resposta = await handler(req, {
        supabase: {},
        donoAtual: () => Promise.resolve(ID_ADMIN),
      });

      assertEquals(resposta.status, 400);
      exigirCorsEJson(resposta, "controle objeto plano");
      assertEquals(await resposta.json(), {
        erro:
          "Ação desconhecida: use ler, salvar, testar, ligar_pix ou desligar_pix.",
      });
      assertEquals(chamadasFetch.length, 2);
    });
  },
);
