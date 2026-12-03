import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const fetchNativo = globalThis.fetch;
const ORIGEM = "https://supa-fake.local";
const ID_ADMIN = "admin-1111-2222";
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
];

for (const [rotulo, corpoCru] of CORPOS_NAO_OBJETO) {
  Deno.test(
    `credenciais-mercado-pago: corpo ${rotulo} devolve 400 limpo com CORS, sem TypeError e sem tocar Auth, banco ou MP`,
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
        assertEquals(chamadasFetch, [], `${rotulo}: não pode chamar Auth/rede`);
        assertEquals(chamadasDono, 0, `${rotulo}: não pode consultar dono`);
        assertEquals(chamadasBuscar, 0, `${rotulo}: não pode chamar MP`);
      });
    },
  );
}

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
