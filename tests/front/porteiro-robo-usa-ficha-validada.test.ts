// T3c (ADENDO — RODADA C, 11/09/2026): o ramo de robô do `middleware.ts`
// (`/product-detail` + user-agent de crawler) tinha um bug medido pelo
// revisor Opus na rodada B — ele chamava `resolverConexao` POR FORA de
// `atenderPorteiro`, pulando `decidirConcordancia`: com a caderneta
// apontando o host A para o banco de B, o robô servia o catálogo de B
// (200) enquanto o navegador no MESMO host recebia 503. Este arquivo prova
// que o ramo de robô agora usa `obterFichaValidada` — a MESMA trava que o
// documento usa — e nunca vaza dado de outra loja.
//
// "Uma trava, um lugar" (brief T3c, item 1): `obterFichaValidada` é a
// função extraída de `atenderPorteiro` (resolver + concordar + cachear) e
// exportada para o ramo de robô chamar. Este arquivo testa através do
// `middleware()` REAL (import default de `middleware.ts`), com
// `globalThis.fetch` e `process.env` substituídos — nunca rede de verdade.
import { afterEach, describe, expect, it, vi } from "vitest";

import { PRAZO_MS } from "@/hospedagem/compartilhamento";
import { SELECT_CONFIGURACAO_PUBLICA } from "@/hospedagem/porteiro";
import middleware from "../../middleware";

const UA_ROBO = "WhatsApp/2.23.20.0 A";
const UA_NAVEGADOR =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const UA_WHATSAPP_EMBUTIDO = `${UA_NAVEGADOR} WhatsApp/2.23.20.0`;
const ID_PRODUTO = "11111111-1111-4111-8111-111111111111";
const ID_PRODUTO_ALIAS = "99999999-9999-4999-8999-999999999999";

function uuidDe(chave: string): string {
  const hex = Array.from(chave, (c) =>
    c.charCodeAt(0).toString(16).padStart(2, "0"),
  )
    .join("")
    .padEnd(32, "0")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// `vi.stubEnv`/`vi.unstubAllEnvs` — mesma convenção do resto do repo
// (`tests/front/env-publishable-key-com-fallback-para-legada.test.ts` etc.)
// para não vazar env entre testes, e para não indexar `process.env[chave]`
// dinamicamente (o que o eslint marca como `security/detect-object-injection`).
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function comProcessEnv<T>(
  pares: Record<string, string | undefined>,
  executar: () => Promise<T>,
): Promise<T> {
  for (const [chave, valor] of Object.entries(pares)) vi.stubEnv(chave, valor);
  return executar();
}

function comFetch<T>(fetchFalso: typeof fetch, executar: () => Promise<T>) {
  const anterior = globalThis.fetch;
  globalThis.fetch = fetchFalso;
  return executar().finally(() => {
    globalThis.fetch = anterior;
  });
}

// Env sempre limpo das três variáveis da caderneta e do projeto — cada
// teste declara só o que precisa, sem herdar nada do ambiente real do
// processo de teste (que pode ter VITE_SUPABASE_* de outro lugar).
const ENV_LIMPO = {
  IKCOUS_FROTA_URL: undefined,
  IKCOUS_FROTA_APIKEY: undefined,
  IKCOUS_FROTA_CHAVE: undefined,
  VITE_SUPABASE_URL: undefined,
  VITE_SUPABASE_PUBLISHABLE_KEY: undefined,
  VITE_SUPABASE_ANON_KEY: undefined,
  VERCEL_ENV: undefined,
  IKCOUS_DOMINIO_PRINCIPAL: undefined,
};

const HASH = "a".repeat(64);
function asset(nome: string, largura: number, altura: number) {
  return {
    path: `v1/${HASH}/${nome}.png`,
    sha256: HASH,
    media_type: "image/png",
    bytes: 100,
    width: largura,
    height: altura,
  };
}
function identidadeFixture(nome: string, origin: string) {
  const header = asset("header", 64, 64);
  return {
    store_name: nome,
    store_city: null,
    store_state: null,
    logo_url: `${origin}/storage/v1/object/public/branding/${header.path}`,
    primary_color: "#111111",
    secondary_color: "#654321",
    accent_color: "#abcdef",
    branding_assets: {
      version: 1,
      originals: [header],
      header,
      loader: asset("loader", 64, 64),
      favicon: asset("favicon", 32, 32),
      apple_touch: asset("apple", 180, 180),
      icon_192: asset("icon192", 192, 192),
      icon_512: asset("icon512", 512, 512),
      maskable_512: asset("maskable", 512, 512),
      og: asset("og", 1200, 630),
    },
  };
}

function requestUrl(input: RequestInfo | URL): URL {
  return new URL(input instanceof Request ? input.url : String(input));
}

// ETAPA 3: `SELECT_CONFIGURACAO_PUBLICA` (porteiro.ts) passou a pedir 5
// colunas numa consulta só (`dominio_publico` + os 4 valores de
// `configuracao`), no lugar do antigo `select=dominio_publico` sozinho —
// os dubles abaixo precisam casar o select novo e devolver as 5 colunas,
// senão a resposta cai fora do formato esperado e o porteiro fecha a loja
// com `banco-indisponivel`. Os testes deste arquivo não afirmam nada sobre
// `configuracao`, então os 4 valores extras são neutros (desligados).
function linhaConfiguracaoPublica(dominioPublico: string | null) {
  return {
    dominio_publico: dominioPublico,
    mp_public_key: null,
    vapid_public_key: null,
    pagamento_online: false,
    manutencao: false,
  };
}

// ─── dublê de lojas (prévia de produto sumido, 14/10/2026) ──────────────────
//
// O HTML "assado" do build compartilhado: tem a identidade da loja PRINCIPAL
// (o build roda uma vez, com o ambiente dela). Se QUALQUER parte dele chegar
// ao robô de uma loja que não é a principal, o quadrinho de prévia sai com a
// cara errada — é a prova de vazamento que os testes abaixo procuram.
const MARCA_DO_BUILD = "Loja Do Build Principal";
const HTML_DO_BUILD = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<title>${MARCA_DO_BUILD} | Lugar Nenhum</title>
<meta name="description" content="Produtos e novidades de ${MARCA_DO_BUILD}" />
<meta property="og:title" content="${MARCA_DO_BUILD}" />
<meta property="og:url" content="https://build-principal.exemplo/" />
<style id="dynamic-branding-style">:root {--primary-color:#000000;}</style>
</head>
<body>
<div class="cinematic-text">${MARCA_DO_BUILD}</div>
<script type="module" src="/assets/app.js"></script>
</body>
</html>`;

type RespostaProdutos =
  | { readonly tipo: "lista"; readonly linhas: readonly unknown[] }
  | { readonly tipo: "status"; readonly status: number }
  | { readonly tipo: "lanca" }
  // Banco lento: a leitura nunca responde, nem quando o sinal aborta (o pior
  // transporte possível). `sinais` guarda o sinal recebido, para o teste ver
  // se o middleware cancelou a leitura ao estourar o prazo.
  | { readonly tipo: "pendura"; readonly sinais: (AbortSignal | undefined)[] };

type RespostaDocumento =
  | { readonly tipo: "ok" }
  | { readonly tipo: "status"; readonly status: number }
  | { readonly tipo: "lanca" };

interface LojaDuble {
  /** Também é o `dominio_publico` — a concordância exige host === domínio. */
  readonly host: string;
  readonly nome: string;
  readonly origem: string;
  readonly produtos: RespostaProdutos;
  /** Linhas de `product_variants` (default: lista vazia, produto sem variação). */
  readonly variacoes?: RespostaProdutos;
  readonly documento?: RespostaDocumento;
  /** `true` -> a leitura da ficha (identidade/configuração) dá 500. */
  readonly fichaFalha?: boolean;
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

// `chamadas` registra `host/caminho` de cada consulta: é o que prova "o robô
// de um produto ATIVO nunca baixa o documento" e "sem produto = UMA ficha".
function criarFetchDeLojas(
  lojas: readonly LojaDuble[],
  chamadas: string[],
): typeof fetch {
  return (async (input, init) => {
    const url = requestUrl(input);
    chamadas.push(`${url.hostname}${url.pathname}`);
    if (url.pathname === "/index.html") {
      const loja = lojas.find((l) => l.host === url.hostname);
      const resposta = loja?.documento ?? { tipo: "ok" };
      if (resposta.tipo === "lanca") throw new Error("rede caiu no documento");
      if (resposta.tipo === "status")
        return new Response("erro", { status: resposta.status });
      return new Response(HTML_DO_BUILD, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.pathname === "/rest/v1/rpc/resolver_loja_com_estado") {
      const corpo = JSON.parse(String(init?.body ?? "{}")) as {
        p_host?: string;
      };
      const loja = lojas.find((l) => l.host === corpo.p_host);
      return json(
        loja
          ? [
              {
                supabase_url: loja.origem,
                publishable_key: `sb_publishable_${new URL(loja.origem).hostname.split(".")[0]}`,
                estado: "ativa",
              },
            ]
          : [],
      );
    }
    const loja = lojas.find((l) => l.origem === url.origin);
    if (!loja) throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    if (url.pathname === "/rest/v1/v_store_config") {
      if (loja.fichaFalha) return json({ erro: "banco fora" }, 500);
      if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA)
        return json([linhaConfiguracaoPublica(loja.host)]);
      return json([identidadeFixture(loja.nome, loja.origem)]);
    }
    if (url.pathname === "/rest/v1/vw_produtos_public") {
      if (loja.produtos.tipo === "lanca") throw new Error("rede caiu");
      if (loja.produtos.tipo === "pendura") {
        loja.produtos.sinais.push(init?.signal ?? undefined);
        return new Promise<Response>(() => {});
      }
      if (loja.produtos.tipo === "status")
        return json({ erro: "x" }, loja.produtos.status);
      return json(loja.produtos.linhas);
    }
    if (url.pathname === "/rest/v1/product_variants") {
      const variacoes = loja.variacoes ?? { tipo: "lista", linhas: [] };
      if (variacoes.tipo === "lanca") throw new Error("rede caiu");
      if (variacoes.tipo === "pendura") {
        variacoes.sinais.push(init?.signal ?? undefined);
        return new Promise<Response>(() => {});
      }
      if (variacoes.tipo === "status")
        return json({ erro: "x" }, variacoes.status);
      return json(variacoes.linhas);
    }
    throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
  }) as typeof fetch;
}

const ENV_FROTA = {
  ...ENV_LIMPO,
  IKCOUS_FROTA_URL: "https://principal.supabase.co",
  IKCOUS_FROTA_APIKEY: "sb_publishable_principal",
  IKCOUS_FROTA_CHAVE: "segredo-de-teste",
};

// A identidade só aceita origem `https://<20 caracteres [a-z0-9]>.supabase.co`
// (`parseStoreIdentity`); `chave` precisa ser única entre os casos.
function origemDe(chave: string): string {
  return `https://${`projeto${chave}`.padEnd(20, "a").slice(0, 20)}.supabase.co`;
}

function robo(host: string, caminho = `/product-detail?id=${ID_PRODUTO}`) {
  return new Request(`https://${host}${caminho}`, {
    headers: { "user-agent": UA_ROBO },
  });
}

describe("middleware — o ramo de robô nunca pula decidirConcordancia (achado do revisor, rodada C)", () => {
  it("caderneta mapeia loja-a-central para o banco de B (dominio_publico=loja-b-central) -> robô recebe 503 discorda, sem nome/preço/supabaseUrl/chave de B", async () => {
    const origemB = "https://projetobbbbbbbbbbbbb.supabase.co";
    const produtoSecretoB = {
      nome: "Produto Secreto Da Loja B",
      descricao: "Não deveria aparecer para o host A",
      preco_venda: 999.9,
      imagem_url: "https://cdn.exemplo.com/b.jpg",
      imagem_urls: null,
    };
    const fetchDuble: typeof fetch = (async (input, init) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/rpc/resolver_loja_com_estado") {
        return new Response(
          JSON.stringify([
            {
              supabase_url: origemB,
              publishable_key: "sb_publishable_b",
              estado: "ativa",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([
              linhaConfiguracaoPublica("loja-b-central.exemplo"),
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([identidadeFixture("Loja Secreta B", origemB)]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/vw_produtos_public") {
        return new Response(JSON.stringify([produtoSecretoB]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(
        `URL não mapeada no dublê: ${url.toString()} (${init?.method ?? "GET"})`,
      );
    }) as typeof fetch;

    const request = new Request(
      `https://loja-a-central.exemplo/product-detail?id=${ID_PRODUTO}`,
      { headers: { "user-agent": UA_ROBO } },
    );

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        IKCOUS_FROTA_URL: "https://principal.supabase.co",
        IKCOUS_FROTA_APIKEY: "sb_publishable_principal",
        IKCOUS_FROTA_CHAVE: "segredo-de-teste",
      },
      () => comFetch(fetchDuble, () => middleware(request)),
    );

    expect(resp.status).toBe(503);
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("discorda");
    // Item 2 do brief: x-ikcous-caderneta em TODAS as respostas do ramo de
    // robô, inclusive o 503 — "hit" porque a caderneta RESPONDEU (achou
    // uma loja), o que discordou foi o domínio dela com o host atendido.
    expect(resp.headers.get("x-ikcous-caderneta")).toBe("hit");
    const corpo = await resp.text();
    expect(corpo).not.toContain("Produto Secreto Da Loja B");
    expect(corpo).not.toContain("999");
    expect(corpo).not.toContain(origemB);
    expect(corpo).not.toContain("sb_publishable_b");
    expect(corpo).not.toContain("Loja Secreta B");
  });

  it("mesmo cenário, mas o navegador (não robô) no MESMO host recebe o MESMO 503 discorda — antes do conserto os dois discordavam entre si", async () => {
    const origemB = "https://projetobbbbbbbbbbbbb.supabase.co";
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/rpc/resolver_loja_com_estado") {
        return new Response(
          JSON.stringify([
            {
              supabase_url: origemB,
              publishable_key: "sb_publishable_b",
              estado: "ativa",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([
              linhaConfiguracaoPublica("loja-b-central-2.exemplo"),
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([identidadeFixture("Loja Secreta B2", origemB)]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/index.html")
        return new Response(
          "<!DOCTYPE html><html><head></head><body></body></html>",
          { status: 200, headers: { "content-type": "text/html" } },
        );
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;

    const env = {
      ...ENV_LIMPO,
      IKCOUS_FROTA_URL: "https://principal.supabase.co",
      IKCOUS_FROTA_APIKEY: "sb_publishable_principal",
      IKCOUS_FROTA_CHAVE: "segredo-de-teste",
    };
    const respNavegador = await comProcessEnv(env, () =>
      comFetch(fetchDuble, () =>
        middleware(
          new Request(
            `https://loja-a-central-2.exemplo/product-detail?id=${ID_PRODUTO}`,
            {
              headers: { "user-agent": UA_NAVEGADOR },
            },
          ),
        ),
      ),
    );
    expect(respNavegador.status).toBe(503);
    expect(respNavegador.headers.get("x-ikcous-porteiro")).toBe("discorda");

    const respRobo = await comProcessEnv(env, () =>
      comFetch(fetchDuble, () =>
        middleware(
          new Request(
            `https://loja-a-central-2.exemplo/product-detail?id=${ID_PRODUTO}`,
            {
              headers: { "user-agent": UA_ROBO },
            },
          ),
        ),
      ),
    );
    expect(respRobo.status).toBe(503);
    expect(respRobo.headers.get("x-ikcous-porteiro")).toBe("discorda");
  });

  it("robô + frota CONFIGURADA + host não cadastrado (miss) -> 503 sem-loja, x-ikcous-caderneta: miss, NUNCA serve pelo ambiente do projeto (ADENDO A.3: host sem cadastro é o vazamento que A.3 fechou)", async () => {
    // O ambiente do projeto (VITE_SUPABASE_*) está presente de propósito,
    // igual ao teste de unidade em porteiro-caderneta.test.ts: se o ramo de
    // robô regredisse para o comportamento pré-etapa-3 ("caderneta miss cai
    // no ambiente do projeto hospedeiro"), este host desconhecido serviria o
    // catálogo da loja PRINCIPAL (o projeto hospedeiro, com N lojas
    // compartilhando o build) — o vazamento que o ADENDO A.3 fechou. A RPC
    // `resolver_loja` nunca é seguida de uma consulta a `v_store_config`
    // aqui: `resolverFichaViaRede` lança `DecisaoPorteiro("sem-loja", …)`
    // assim que `resolverConexao` devolve `conexao: null`, antes de ler
    // identidade/configuração — por isso o dublê abaixo só mapeia a RPC.
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/rpc/resolver_loja_com_estado") {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        IKCOUS_FROTA_URL: "https://principal.supabase.co",
        IKCOUS_FROTA_APIKEY: "sb_publishable_principal",
        IKCOUS_FROTA_CHAVE: "segredo-de-teste",
        VITE_SUPABASE_URL: "https://projetoccccccccccccc.supabase.co",
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://loja-projeto.exemplo/product-detail?id=${ID_PRODUTO}`,
              {
                headers: { "user-agent": UA_ROBO },
              },
            ),
          ),
        ),
    );
    expect(resp.status).toBe(503);
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("sem-loja");
    expect(resp.headers.get("x-ikcous-caderneta")).toBe("miss");
    const html = await resp.text();
    expect(html).toContain("manutenção");
    expect(html).not.toContain("Produto Normal");
    expect(html).not.toContain("supabase.co");
    expect(html).not.toContain("sb_publishable");
  });

  it("robô + produto não encontrado -> o documento da PRÓPRIA loja do endereço (nome e og:url dela), nunca o HTML assado do build, com x-ikcous-caderneta presente", async () => {
    // Antes: `return passthrough("sem-produto")` devolvia `x-middleware-next`
    // e a Vercel entregava `/index.html` assado = a identidade da loja
    // PRINCIPAL no quadrinho de prévia de QUALQUER loja (defeito medido
    // 14/10/2026). Agora o robô recebe o documento da loja, com a ficha
    // injetada pelo mesmo caminho do navegador.
    const origemProjeto = "https://projetoddddddddddddd.supabase.co";
    const chamadas: string[] = [];
    const fetchDuble = criarFetchDeLojas(
      [
        {
          host: "loja-sem-produto.exemplo",
          nome: "Loja Sem Produto",
          origem: origemProjeto,
          produtos: { tipo: "lista", linhas: [] },
        },
      ],
      chamadas,
    );

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origemProjeto,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(robo("loja-sem-produto.exemplo")),
        ),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-middleware-next")).toBeNull();
    expect(resp.headers.get("x-ikcous-og")).toBe("sem-produto");
    expect(resp.headers.get("x-ikcous-caderneta")).toBe("ausente");
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("ok");
    expect(resp.headers.get("content-type")).toContain("text/html");
    expect(resp.headers.get("cache-control")).toBe("no-store");
    const html = await resp.text();
    expect(html).toContain("<title>Loja Sem Produto</title>");
    expect(html).toContain(
      '<meta property="og:title" content="Loja Sem Produto" />',
    );
    expect(html).toContain(
      '<meta property="og:url" content="https://loja-sem-produto.exemplo/" />',
    );
    expect(html).not.toContain(MARCA_DO_BUILD);
    expect(html).not.toContain("build-principal.exemplo");
    // É a home da loja: nada de produto nem de preço na prévia.
    expect(html).not.toContain('content="product"');
    expect(html).not.toMatch(/R\$/);
    // Custo: a ficha foi resolvida UMA vez (identidade + configuração, as
    // duas consultas da MESMA resolução) para decidir a concordância — o robô
    // sem produto não pede ficha a mais, só baixa o documento estático.
    expect(
      chamadas.filter(
        (c) => c === "projetoddddddddddddd.supabase.co/rest/v1/v_store_config",
      ),
    ).toHaveLength(2);
    expect(chamadas).toContain("loja-sem-produto.exemplo/index.html");
  });

  // `chave` entra no host/nome: o cache do porteiro é um `Map` de módulo,
  // chaveado por host — hosts repetidos entre casos herdariam a ficha anterior.
  it.each([
    {
      chave: "pausado",
      rotulo: "produto pausado/apagado (lista vazia)",
      produtos: { tipo: "lista", linhas: [] },
    },
    {
      chave: "erro500",
      rotulo: "consulta do produto com erro de banco (500)",
      produtos: { tipo: "status", status: 500 },
    },
    {
      chave: "rede",
      rotulo: "consulta do produto derrubada pela rede",
      produtos: { tipo: "lanca" },
    },
  ] as const)(
    "robô + $rotulo -> documento da loja, sem produto",
    async ({ chave, produtos }) => {
      const host = `loja-${chave}-sumido.exemplo`;
      const origem = origemDe(chave);
      const nome = `Loja ${chave}`;
      const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const resp = await comProcessEnv(ENV_FROTA, () =>
          comFetch(
            criarFetchDeLojas([{ host, nome, origem, produtos }], []),
            () => middleware(robo(host)),
          ),
        );
        expect(resp.status).toBe(200);
        expect(resp.headers.get("x-ikcous-og")).toBe("sem-produto");
        expect(resp.headers.get("x-ikcous-caderneta")).toBe("hit");
        const html = await resp.text();
        expect(html).toContain(`<title>${nome}</title>`);
        expect(html).toContain(`content="https://${host}/"`);
        expect(html).not.toContain(MARCA_DO_BUILD);
      } finally {
        espiao.mockRestore();
      }
    },
  );

  it("robô sem `id` na URL (/product-detail sozinho) -> documento da loja do endereço, nunca o assado do build", async () => {
    const host = "loja-sem-id.exemplo";
    const resp = await comProcessEnv(ENV_FROTA, () =>
      comFetch(
        criarFetchDeLojas(
          [
            {
              host,
              nome: "Loja Sem Id",
              origem: origemDe("semid"),
              produtos: { tipo: "lista", linhas: [] },
            },
          ],
          [],
        ),
        () => middleware(robo(host, "/product-detail")),
      ),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("sem-produto");
    const html = await resp.text();
    expect(html).toContain("<title>Loja Sem Id</title>");
    expect(html).not.toContain(MARCA_DO_BUILD);
  });

  it("dois hosts, dois bancos, ambos com produto sumido -> cada robô recebe a ficha do SEU host (e a de um não vaza para o outro, nem pelo cache por host)", async () => {
    const lojas: LojaDuble[] = [
      {
        host: "loja-x-sumido.exemplo",
        nome: "Loja Xis Doces",
        origem: origemDe("xis"),
        produtos: { tipo: "lista", linhas: [] },
      },
      {
        host: "loja-y-sumido.exemplo",
        nome: "Loja Ipsilon Moda",
        origem: origemDe("ipsilon"),
        produtos: { tipo: "lista", linhas: [] },
      },
    ];
    const fetchDuble = criarFetchDeLojas(lojas, []);
    const pedir = (host: string) =>
      comProcessEnv(ENV_FROTA, () =>
        comFetch(fetchDuble, async () => {
          const resp = await middleware(robo(host));
          return { resp, html: await resp.text() };
        }),
      );

    const x1 = await pedir("loja-x-sumido.exemplo");
    const y1 = await pedir("loja-y-sumido.exemplo");
    // De novo o X, agora com a entrada do Y já no cache.
    const x2 = await pedir("loja-x-sumido.exemplo");

    for (const x of [x1, x2]) {
      expect(x.resp.status).toBe(200);
      expect(x.html).toContain("<title>Loja Xis Doces</title>");
      expect(x.html).toContain('content="https://loja-x-sumido.exemplo/"');
      expect(x.html).not.toContain("Loja Ipsilon Moda");
      expect(x.html).not.toContain(new URL(origemDe("ipsilon")).hostname);
      expect(x.html).not.toContain(MARCA_DO_BUILD);
    }
    expect(y1.resp.status).toBe(200);
    expect(y1.html).toContain("<title>Loja Ipsilon Moda</title>");
    expect(y1.html).toContain('content="https://loja-y-sumido.exemplo/"');
    expect(y1.html).not.toContain("Loja Xis Doces");
    expect(y1.html).not.toContain(new URL(origemDe("xis")).hostname);
    expect(y1.html).not.toContain(MARCA_DO_BUILD);
  });

  it("robô + produto sumido + a FICHA falha (banco da loja fora, sem cache) -> 503 de manutenção, NUNCA o HTML do build", async () => {
    const host = "loja-ficha-fora.exemplo";
    const resp = await comProcessEnv(ENV_FROTA, () =>
      comFetch(
        criarFetchDeLojas(
          [
            {
              host,
              nome: "Loja Ficha Fora",
              origem: origemDe("fichafora"),
              produtos: { tipo: "lista", linhas: [] },
              fichaFalha: true,
            },
          ],
          [],
        ),
        () => middleware(robo(host)),
      ),
    );
    expect(resp.status).toBe(503);
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("banco-indisponivel");
    expect(resp.headers.get("x-middleware-next")).toBeNull();
    const html = await resp.text();
    expect(html).toContain("manutenção");
    expect(html).not.toContain(MARCA_DO_BUILD);
    expect(html).not.toContain("Loja Ficha Fora");
  });

  it.each([
    {
      chave: "doc500",
      rotulo: "o documento estático responde 500",
      documento: { tipo: "status", status: 500 },
    },
    {
      chave: "docrede",
      rotulo: "a rede cai ao baixar o documento",
      documento: { tipo: "lanca" },
    },
  ] as const)(
    "robô + produto sumido + $rotulo -> 503 html-indisponivel, NUNCA o HTML do build",
    async ({ chave, documento }) => {
      // O middleware registra a falha de rede no log; o teste não precisa dele.
      vi.spyOn(console, "error").mockImplementation(() => {});
      const host = `loja-${chave}.exemplo`;
      const resp = await comProcessEnv(ENV_FROTA, () =>
        comFetch(
          criarFetchDeLojas(
            [
              {
                host,
                nome: "Loja Doc Fora",
                origem: origemDe(chave),
                produtos: { tipo: "lista", linhas: [] },
                documento,
              },
            ],
            [],
          ),
          () => middleware(robo(host)),
        ),
      );
      expect(resp.status).toBe(503);
      expect(resp.headers.get("x-ikcous-porteiro")).toBe("html-indisponivel");
      expect(resp.headers.get("x-middleware-next")).toBeNull();
      const html = await resp.text();
      expect(html).toContain("manutenção");
      expect(html).not.toContain(MARCA_DO_BUILD);
    },
  );

  it("robô do WhatsApp sem Sec-Fetch recebe a prévia e Chrome comum recebe o app", async () => {
    const host = "loja-ativo.exemplo";
    const chamadas: string[] = [];
    const fetchDuble = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Nova Da Maria",
          origem: origemDe("ativo"),
          produtos: {
            tipo: "lista",
            linhas: [
              {
                nome: "Vestido Floral",
                descricao: "Vestido leve",
                preco_venda: 129.9,
                imagem_url: "https://cdn.exemplo.com/vestido.jpg",
                imagem_urls: [],
              },
            ],
          },
        },
      ],
      chamadas,
    );

    const resp = await comProcessEnv(ENV_FROTA, () =>
      comFetch(fetchDuble, () => middleware(robo(host))),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("produto");
    const html = await resp.text();
    expect(html).toContain(
      'og:title" content="Vestido Floral - R$ 129,90 | Loja Nova Da Maria"',
    );
    expect(html).not.toContain(MARCA_DO_BUILD);
    expect(html).not.toContain("<script");
    expect(resp.headers.get("vary")).toBe(
      "host, user-agent, sec-fetch-dest, sec-fetch-mode",
    );
    expect(resp.headers.get("cache-control")).toBe("no-store");
    // Prévia de produto não depende do documento do build.
    expect(chamadas).not.toContain(`${host}/index.html`);

    const navegador = await comProcessEnv(ENV_FROTA, () =>
      comFetch(fetchDuble, () =>
        middleware(
          new Request(`https://${host}/product-detail?id=${ID_PRODUTO}`, {
            headers: { "user-agent": UA_NAVEGADOR },
          }),
        ),
      ),
    );
    expect(navegador.status).toBe(200);
    expect(navegador.headers.get("x-ikcous-porteiro")).toBe("ok");
    expect(navegador.headers.get("x-ikcous-og")).toBeNull();
    const htmlNavegador = await navegador.text();
    expect(htmlNavegador).toContain('type="module" src="/assets/app.js"');
    expect(htmlNavegador).toContain("<title>Loja Nova Da Maria</title>");
    expect(htmlNavegador).not.toContain(MARCA_DO_BUILD);
  });

  it.each([
    ["robo-sem-barra", UA_ROBO, "/product-detail", "produto", {}],
    ["robo-uma-barra", UA_ROBO, "/product-detail/", "produto", {}],
    ["facebook", "facebookexternalhit/1.1", "/product-detail", "produto", {}],
    ["google", "Googlebot/2.1", "/product-detail", "produto", {}],
    ["robo-duas-barras", UA_ROBO, "/product-detail//", "app", {}],
    ["robo-subrota", UA_ROBO, "/product-detail/x", "app", {}],
    ["navegador-uma-barra", UA_NAVEGADOR, "/product-detail/", "app", {}],
    [
      "whatsapp-navegando",
      UA_WHATSAPP_EMBUTIDO,
      "/product-detail",
      "app",
      { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" },
    ],
    [
      "whatsapp-so-dest",
      UA_WHATSAPP_EMBUTIDO,
      "/product-detail",
      "app",
      { "sec-fetch-dest": "document" },
    ],
    [
      "whatsapp-so-mode",
      UA_WHATSAPP_EMBUTIDO,
      "/product-detail",
      "produto",
      { "sec-fetch-mode": "navigate" },
    ],
    [
      "whatsapp-cors",
      UA_WHATSAPP_EMBUTIDO,
      "/product-detail",
      "produto",
      { "sec-fetch-mode": "cors", "sec-fetch-dest": "document" },
    ],
  ] as const)(
    "%s com UA %s em %s recebe %s",
    async (chave, ua, caminho, tipo, secFetch) => {
      const host = `${chave}.exemplo`;
      const fetchDuble = criarFetchDeLojas(
        [
          {
            host,
            nome: "Loja de Roupas",
            origem: origemDe(chave.replaceAll("-", "")),
            produtos: {
              tipo: "lista",
              linhas: [
                {
                  nome: "Camisa de Linho",
                  descricao: "Camisa leve",
                  preco_venda: 89.9,
                  imagem_url: "https://cdn.exemplo.com/camisa.jpg",
                  imagem_urls: [],
                },
              ],
            },
          },
        ],
        [],
      );
      const resp = await comProcessEnv(ENV_FROTA, () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(`https://${host}${caminho}?id=${ID_PRODUTO}`, {
              headers: { "user-agent": ua, ...secFetch },
            }),
          ),
        ),
      );

      expect(resp.status).toBe(200);
      const html = await resp.text();
      if (tipo === "produto") {
        expect(html).toContain('<meta property="og:type" content="product" />');
        expect(html).toContain('og:title" content="Camisa de Linho -');
        expect(html).toContain(
          'og:image" content="https://cdn.exemplo.com/camisa.jpg"',
        );
      } else {
        expect(resp.headers.get("x-ikcous-porteiro")).toBe("ok");
        expect(resp.headers.get("x-ikcous-og")).toBeNull();
        expect(html).toContain('type="module" src="/assets/app.js"');
        expect(html).toContain("<title>Loja de Roupas</title>");
        expect(html).not.toContain('content="product"');
      }
    },
  );

  it("o ramo de robô usa normalizarHost: host com PONTO FINAL (FQDN) concorda com dominio_publico sem ponto", async () => {
    // `new URL(...)` NÃO remove o ponto final de FQDN (só normalizarHost o
    // faz — ver o comentário em `normalizarHost`, porteiro.ts). Se o ramo
    // de robô ainda usasse `url.hostname` cru, o host chegaria com o ponto
    // e NUNCA bateria com o `dominio_publico` salvo sem ponto -> 503
    // discorda. Este teste prova que ele normaliza.
    const origemProjeto = "https://projetoeeeeeeeeeeeee.supabase.co";
    const produto = {
      nome: "Produto Com Ponto Final",
      descricao: "desc",
      preco_venda: 5,
      imagem_url: "https://cdn.exemplo.com/e.jpg",
      imagem_urls: null,
    };
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([
              linhaConfiguracaoPublica("loja-com-ponto.exemplo"),
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([
            identidadeFixture("Loja Com Ponto Final", origemProjeto),
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/vw_produtos_public")
        return new Response(JSON.stringify([produto]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origemProjeto,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://loja-com-ponto.exemplo./product-detail?id=${ID_PRODUTO}`,
              {
                headers: { "user-agent": UA_ROBO },
              },
            ),
          ),
        ),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("produto");
    const html = await resp.text();
    expect(html).toContain("Produto Com Ponto Final");
  });

  it("robô em alias *.vercel.app em produção -> 308 para o dominio_publico, nunca HTML de produto, nunca passthrough (brief 20260911-brief-aliases-vercel-encaminham)", async () => {
    const origemProjeto = "https://projetofffffffffffff.supabase.co";
    const produtoQueNuncaDeveAparecer = {
      nome: "Produto Que Nao Deveria Aparecer",
      descricao: "desc",
      preco_venda: 42,
      imagem_url: "https://cdn.exemplo.com/f.jpg",
      imagem_urls: null,
    };
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([
              linhaConfiguracaoPublica("ickous-marketplace.vercel.app"),
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([identidadeFixture("Loja Principal", origemProjeto)]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/vw_produtos_public")
        return new Response(JSON.stringify([produtoQueNuncaDeveAparecer]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origemProjeto,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
        VERCEL_ENV: "production",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://ickous-marketplace-git-main-abc.vercel.app/product-detail?id=${ID_PRODUTO_ALIAS}`,
              { headers: { "user-agent": UA_ROBO } },
            ),
          ),
        ),
    );
    expect(resp.status).toBe(308);
    expect(resp.headers.get("location")).toBe(
      `https://ickous-marketplace.vercel.app/product-detail?id=${ID_PRODUTO_ALIAS}`,
    );
    expect(resp.headers.get("cache-control")).toBe("no-store");
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("encaminha");
    expect(resp.headers.get("x-middleware-next")).toBeNull();
    expect(resp.headers.get("x-ikcous-og")).toBeNull();
    const corpo = await resp.text();
    expect(corpo).toBe("");
    expect(corpo).not.toContain("Produto Que Nao Deveria Aparecer");
  });

  // T5 (11/09/2026): o ramo de robô lia `process.env.VITE_APP_NAME` — um
  // valor ASSADO no build, o mesmo problema que a ficha por host resolve
  // para o resto da página. Título, og:title e twitter:title passam a usar
  // `ficha.identidade.identity.storeName` (a MESMA ficha validada que o
  // documento usa — "uma trava, um lugar" continua valendo para o dado, não
  // só para a decisão de servir).
  it("robô usa o storeName da FICHA no title/og:title/twitter:title, nunca process.env.VITE_APP_NAME", async () => {
    const origemProjeto = "https://projetoggggggggggggg.supabase.co";
    const produtoComNome = {
      nome: "Camiseta Azul",
      descricao: "100% algodão",
      preco_venda: 49.9,
      imagem_url: "https://cdn.exemplo.com/g.jpg",
      imagem_urls: null,
    };
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([
              linhaConfiguracaoPublica("loja-com-storename.exemplo"),
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([identidadeFixture("Loja Da Ficha", origemProjeto)]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/vw_produtos_public")
        return new Response(JSON.stringify([produtoComNome]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origemProjeto,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
        VITE_APP_NAME: "Nome Do Build Nunca Deveria Aparecer",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://loja-com-storename.exemplo/product-detail?id=${ID_PRODUTO}`,
              { headers: { "user-agent": UA_ROBO } },
            ),
          ),
        ),
    );
    expect(resp.status).toBe(200);
    const html = await resp.text();
    expect(html).toContain("<title>Camiseta Azul | Loja Da Ficha</title>");
    expect(html).toContain(
      '<meta property="og:title" content="Camiseta Azul - R$ 49,90 | Loja Da Ficha" />',
    );
    expect(html).toContain(
      '<meta name="twitter:title" content="Camiseta Azul | Loja Da Ficha" />',
    );
    expect(html).not.toContain("Nome Do Build Nunca Deveria Aparecer");
  });

  // L11 (13/10/2026): o nome da loja é escrito pelo lojista e entrava CRU em
  // title/og:title/twitter:title (os vizinhos nome/descrição já eram
  // escapados). Um `<` ou `"` no nome fecharia a tag/atributo no HTML que o
  // robô de prévia lê.
  it("robô escapa o storeName no title/og:title/twitter:title (nome com <script> e aspas nunca aparece cru)", async () => {
    const origemProjeto = "https://projetoiiiiiiiiiiiii.supabase.co";
    const nomeHostil = '<script>alert(1)</script> "Loja" & Cia';
    const produto = {
      nome: "Camiseta Azul",
      descricao: "desc",
      preco_venda: 49.9,
      imagem_url: "https://cdn.exemplo.com/i.jpg",
      imagem_urls: null,
    };
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([linhaConfiguracaoPublica("loja-hostil.exemplo")]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([identidadeFixture(nomeHostil, origemProjeto)]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/vw_produtos_public")
        return new Response(JSON.stringify([produto]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origemProjeto,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://loja-hostil.exemplo/product-detail?id=${ID_PRODUTO}`,
              {
                headers: { "user-agent": UA_ROBO },
              },
            ),
          ),
        ),
    );
    expect(resp.status).toBe(200);
    const html = await resp.text();
    const nomeEscapado =
      "&lt;script&gt;alert(1)&lt;/script&gt; &quot;Loja&quot; &amp; Cia";
    expect(html).not.toContain("<script>");
    expect(html).not.toContain(nomeHostil);
    expect(html).toContain(`<title>Camiseta Azul | ${nomeEscapado}</title>`);
    expect(html).toContain(
      `<meta property="og:title" content="Camiseta Azul - R$ 49,90 | ${nomeEscapado}" />`,
    );
    expect(html).toContain(
      `<meta name="twitter:title" content="Camiseta Azul | ${nomeEscapado}" />`,
    );
  });

  it("robô + produto sem foto -> og:image usa localUrls.og da FICHA (Storage absoluto), nunca o og-image.png do domínio da loja", async () => {
    const origemProjeto = "https://projetohhhhhhhhhhhhh.supabase.co";
    const produtoSemFoto = {
      nome: "Produto Sem Foto",
      descricao: "desc",
      preco_venda: 30,
      imagem_url: null,
      imagem_urls: null,
    };
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([linhaConfiguracaoPublica("loja-sem-foto.exemplo")]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([identidadeFixture("Loja Sem Foto", origemProjeto)]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/vw_produtos_public")
        return new Response(JSON.stringify([produtoSemFoto]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origemProjeto,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://loja-sem-foto.exemplo/product-detail?id=${ID_PRODUTO}`,
              {
                headers: { "user-agent": UA_ROBO },
              },
            ),
          ),
        ),
    );
    expect(resp.status).toBe(200);
    const html = await resp.text();
    const ogEsperado = `${origemProjeto}/storage/v1/object/public/branding/v1/${HASH}/og.png`;
    expect(html).toContain(
      `<meta property="og:image" content="${ogEsperado}" />`,
    );
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).not.toContain("og-image.png");
  });
});

// Lote r25-s: a prévia do link na Vercel mostrava a descrição crua (com ** e
// #, sem teto) e o preço sem ponto de milhar ("R$ 1299,90"), enquanto o
// Worker da Cloudflare já mostrava "R$ 1.299,90". Mesmo texto nas duas rotas.
describe("middleware — prévia do link: descrição resumida e preço com ponto de milhar", () => {
  async function previaDe(produto: Record<string, unknown>) {
    const origemProjeto = "https://projetojjjjjjjjjjjjj.supabase.co";
    const fetchDuble: typeof fetch = (async (input) => {
      const url = requestUrl(input);
      if (url.pathname === "/rest/v1/v_store_config") {
        if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
          return new Response(
            JSON.stringify([linhaConfiguracaoPublica("loja-resumo.exemplo")]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify([identidadeFixture("Loja Resumo", origemProjeto)]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/rest/v1/vw_produtos_public")
        return new Response(JSON.stringify([produto]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
    }) as typeof fetch;
    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origemProjeto,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_projeto",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://loja-resumo.exemplo/product-detail?id=${ID_PRODUTO}`,
              {
                headers: { "user-agent": UA_ROBO },
              },
            ),
          ),
        ),
    );
    expect(resp.status).toBe(200);
    return resp.text();
  }

  const base = {
    nome: "Caderno",
    preco_venda: 49.9,
    imagem_url: "https://cdn.exemplo.com/r.jpg",
    imagem_urls: null,
  };

  it("descrição com Markdown sai limpa e curta nas três metas e no corpo", async () => {
    const longa = `**Caderno Inteligente**\n* 📖 50 Páginas reposicionáveis\n* ✏️ Acompanha caneta\n\n---\n${"texto bem comprido ".repeat(40)}`;
    const html = await previaDe({ ...base, descricao: longa });
    const descricoes = [
      ...html.matchAll(
        /<meta (?:name|property)="[^"]*description" content="([^"]*)"/g,
      ),
    ].map((m) => m[1]);
    expect(descricoes).toHaveLength(3);
    for (const d of descricoes) {
      expect(d).not.toMatch(/[*#]/);
      expect(d).not.toContain("\n");
      expect(Array.from(d).length).toBeLessThanOrEqual(200);
      expect(
        d.startsWith("Caderno Inteligente 📖 50 Páginas reposicionáveis"),
      ).toBe(true);
      expect(d.endsWith("…")).toBe(true);
    }
    expect(html).toMatch(/<p>Caderno Inteligente [^*#<]*…<\/p>/);
  });

  it("descrição só de Markdown ou ausente cai no texto padrão; escape continua valendo", async () => {
    const soMarkdown = await previaDe({ ...base, descricao: "---\n**" });
    expect(soMarkdown).toContain(
      '<meta name="description" content="Confira os detalhes do produto no Loja Resumo.">',
    );
    const hostil = await previaDe({
      ...base,
      descricao: '**Leve** & "rápido" <b>',
    });
    expect(hostil).toContain(
      'name="description" content="Leve &amp; &quot;rápido&quot; &lt;b&gt;"',
    );
    expect(hostil).not.toContain("<b>");
  });

  it.each([
    [999.9, "R$ 999,90"],
    [1299.9, "R$ 1.299,90"],
    [12345.6, "R$ 12.345,60"],
  ])(
    "preço %s sai como %s (ponto de milhar, igual ao Worker da Cloudflare)",
    async (preco, esperado) => {
      const html = await previaDe({
        ...base,
        descricao: "desc",
        preco_venda: preco,
      });
      expect(html).toContain(`content="Caderno - ${esperado} | Loja Resumo"`);
    },
  );

  it("preço que chega como texto numérico (numeric do Postgres) também sai formatado", async () => {
    const html = await previaDe({
      ...base,
      descricao: "desc",
      preco_venda: "1299.90",
    });
    expect(html).toContain("R$ 1.299,90");
  });
});

// r46-e: a prévia do link da Vercel anunciava o preço-base do produto, mas o
// card e a página mostram o menor preço entre as opções à venda. O ramo de
// robô agora lê as variações (mesma leitura pública da página) e usa a MESMA
// regra (`precoDeVitrine`); se a leitura falhar, a prévia cai no preço-base.
describe("middleware — prévia do link: preço de vitrine (menor preço das variações à venda)", () => {
  const produtoBase = {
    nome: "Camiseta Lisa",
    descricao: "desc",
    preco_venda: 50,
    imagem_url: "https://cdn.exemplo.com/c.jpg",
    imagem_urls: [],
  };
  const variacao = (extra: Record<string, unknown>) => ({
    name: "Tamanho",
    active: true,
    stock_increment: 5,
    price_override: null,
    ...extra,
  });

  async function tituloDaPrevia(
    chave: string,
    variacoes: RespostaProdutos,
    aoPerguntar?: (url: URL) => void,
  ) {
    const host = `loja-vitrine-${chave}.exemplo`;
    const fetchDuble = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Vitrine",
          origem: origemDe(`vit${chave}`),
          produtos: { tipo: "lista", linhas: [produtoBase] },
          variacoes,
        },
      ],
      [],
    );
    const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const resp = await comProcessEnv(ENV_FROTA, () =>
        comFetch(
          (async (input: RequestInfo | URL, init?: RequestInit) => {
            aoPerguntar?.(requestUrl(input));
            return fetchDuble(input, init);
          }) as typeof fetch,
          () => middleware(robo(host, `/product-detail?id=${uuidDe(chave)}`)),
        ),
      );
      expect(resp.status).toBe(200);
      expect(resp.headers.get("x-ikcous-og")).toBe("produto");
      const html = await resp.text();
      return html.match(/<meta property="og:title" content="([^"]*)" \/>/)?.[1];
    } finally {
      espiao.mockRestore();
    }
  }

  it("base 50, P a 40 e G a 90, as duas com estoque -> a partir de R$ 40,00 (o que o card e a página mostram)", async () => {
    const perguntas: URL[] = [];
    const titulo = await tituloDaPrevia(
      "p40g90",
      {
        tipo: "lista",
        linhas: [
          variacao({ price_override: 40 }),
          variacao({ price_override: 90 }),
        ],
      },
      (url) => perguntas.push(url),
    );
    expect(titulo).toBe("Camiseta Lisa - a partir de R$ 40,00 | Loja Vitrine");
    // A MESMA leitura da página do produto: variações daquele produto, só as
    // quatro colunas que a regra de preço usa.
    const dasVariacoes = perguntas.find(
      (u) => u.pathname === "/rest/v1/product_variants",
    );
    expect(dasVariacoes?.searchParams.get("product_id")).toBe(
      `eq.${uuidDe("p40g90")}`,
    );
    expect(dasVariacoes?.searchParams.get("select")).toBe(
      "name,active,stock_increment,price_override",
    );
  });

  it("opção a 40 esgotada não puxa o preço: sobra só a G a 90 com estoque -> R$ 90,00", async () => {
    const titulo = await tituloDaPrevia("esgotada", {
      tipo: "lista",
      linhas: [
        variacao({ price_override: 40, stock_increment: 0 }),
        variacao({ price_override: 90 }),
      ],
    });
    expect(titulo).toBe("Camiseta Lisa - R$ 90,00 | Loja Vitrine");
  });

  it("opção desativada não conta: só a G a 90 está ativa -> R$ 90,00", async () => {
    const titulo = await tituloDaPrevia("inativa", {
      tipo: "lista",
      linhas: [
        variacao({ price_override: 40, active: false }),
        variacao({ price_override: 90 }),
      ],
    });
    expect(titulo).toBe("Camiseta Lisa - R$ 90,00 | Loja Vitrine");
  });

  it.each([
    {
      chave: "vazia",
      rotulo: "lista vazia",
      variacoes: { tipo: "lista", linhas: [] },
    },
    {
      chave: "erro401",
      rotulo: "permissão negada (401)",
      variacoes: { tipo: "status", status: 401 },
    },
    {
      chave: "erro500",
      rotulo: "erro de banco (500)",
      variacoes: { tipo: "status", status: 500 },
    },
    { chave: "rede", rotulo: "rede derrubada", variacoes: { tipo: "lanca" } },
  ] as const)(
    "consulta das variações com $rotulo -> a prévia continua no preço-base, a página não quebra",
    async ({ chave, variacoes }) => {
      const titulo = await tituloDaPrevia(chave, variacoes);
      expect(titulo).toBe("Camiseta Lisa - R$ 50,00 | Loja Vitrine");
    },
  );
});

// Banco da loja lento (27/11/2026): as leituras do produto e das variações não
// tinham prazo, e o robô do WhatsApp desistia antes da resposta — o link ia
// sem quadrinho nenhum. Agora as duas têm o MESMO prazo do Worker da
// Cloudflare (`PRAZO_MS` de `compartilhamento.ts`) e, estourado, o robô recebe
// a prévia da própria loja, igual ao erro rápido.
describe("middleware — prévia do link com o banco da loja lento", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const produtoComPreco = {
    nome: "Bolsa Trançada",
    descricao: "desc",
    preco_venda: 50,
    imagem_url: "https://cdn.exemplo.com/b.jpg",
    imagem_urls: [],
  };

  // Gira o laço de eventos de verdade (sem andar o relógio falso) até `ate()`.
  // O teto é em TEMPO REAL, não em voltas: com a máquina carregada (CI de
  // 12 min) a E/S real do dublê demora mais do que 500 voltas, e o relógio
  // falso andaria antes de o prazo do porteiro nascer. `Date` não é falsificado
  // aqui (só `setTimeout`/`clearTimeout`), então o teto segue o relógio real.
  // 4 s, abaixo dos 5 s do Vitest no CI: a mensagem sai antes do estouro.
  async function drenar(ate: () => boolean, limiteMs = 4_000) {
    const fim = Date.now() + limiteMs;
    while (!ate()) {
      if (Date.now() > fim)
        throw new Error(`a condição não veio em ${limiteMs} ms reais`);
      await new Promise((pronto) => setImmediate(pronto));
    }
  }

  // Só gira o laço um punhado de voltas: serve para provar o NEGATIVO ("ainda
  // não respondeu 1 ms antes do prazo"), que não tem condição para esperar.
  async function girar(voltas: number) {
    for (let volta = 0; volta < voltas; volta++)
      await new Promise((pronto) => setImmediate(pronto));
  }

  // Dispara o middleware com o relógio falso (só `setTimeout`) e diz se a
  // resposta já tinha saído 1 ms antes do prazo e no prazo. O relógio só anda
  // depois que a leitura pendurada começou: é dali que o prazo conta.
  async function previaComRelogio(
    chave: string,
    loja: Omit<LojaDuble, "host" | "nome" | "origem">,
    sinais: readonly (AbortSignal | undefined)[],
  ) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const host = `loja-lenta-${chave}.exemplo`;
    const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
    let resposta: Response | undefined;
    const fetchDuble = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Lenta",
          origem: origemDe(`lenta${chave}`),
          ...loja,
        },
      ],
      [],
    );
    // Sem `await` aqui: sem prazo, a promessa nunca termina e o teste tem de
    // falhar pela asserção, não pelo tempo-limite do Vitest.
    void comProcessEnv(ENV_FROTA, () =>
      comFetch(fetchDuble, () => middleware(robo(host))),
    ).then((r) => {
      resposta = r;
    });
    const saiu = () => resposta !== undefined;
    try {
      await drenar(() => sinais.length > 0);
      await vi.advanceTimersByTimeAsync(PRAZO_MS - 1);
      await girar(500);
      const antesDoPrazo = resposta;
      await vi.advanceTimersByTimeAsync(1);
      await drenar(saiu);
      const noPrazo = resposta;
      return { antesDoPrazo, noPrazo };
    } finally {
      vi.useRealTimers();
      espiao.mockRestore();
    }
  }

  it("leitura do produto que nunca responde -> no prazo do Worker o robô recebe a prévia da loja, e a leitura é cancelada", async () => {
    const sinais: (AbortSignal | undefined)[] = [];
    const { antesDoPrazo, noPrazo } = await previaComRelogio(
      "produto",
      { produtos: { tipo: "pendura", sinais } },
      sinais,
    );
    expect(antesDoPrazo).toBeUndefined();
    expect(noPrazo).toBeDefined();
    expect(noPrazo?.status).toBe(200);
    expect(noPrazo?.headers.get("x-ikcous-og")).toBe("sem-produto");
    const html = (await noPrazo?.text()) ?? "";
    expect(html).toContain("<title>Loja Lenta</title>");
    expect(html).toContain('<meta property="og:title" content="Loja Lenta" />');
    expect(html).not.toMatch(/R\$/);
    expect(html).not.toContain(MARCA_DO_BUILD);
    expect(sinais).toHaveLength(1);
    expect(sinais[0]?.aborted).toBe(true);
  });

  it("variações que nunca respondem -> no prazo a prévia do produto sai com o preço-base (como no Worker)", async () => {
    const sinais: (AbortSignal | undefined)[] = [];
    const { antesDoPrazo, noPrazo } = await previaComRelogio(
      "variacoes",
      {
        produtos: { tipo: "lista", linhas: [produtoComPreco] },
        variacoes: { tipo: "pendura", sinais },
      },
      sinais,
    );
    expect(antesDoPrazo).toBeUndefined();
    expect(noPrazo?.headers.get("x-ikcous-og")).toBe("produto");
    expect(await noPrazo?.text()).toContain(
      'og:title" content="Bolsa Trançada - R$ 50,00 | Loja Lenta"',
    );
    expect(sinais[0]?.aborted).toBe(true);
  });
});

// O título da prévia segue o selo da página do produto (`ProductView`,
// "Esgotado" quando o estoque da peça é zero): produto esgotado não anuncia
// preço no quadrinho do WhatsApp.
describe("middleware — prévia do link: esgotado e título sem preço", () => {
  const variacao = (extra: Record<string, unknown>) => ({
    name: "Tamanho",
    active: true,
    stock_increment: 5,
    price_override: null,
    ...extra,
  });

  async function tituloDe(
    chave: string,
    produto: Record<string, unknown>,
    variacoes: RespostaProdutos = { tipo: "lista", linhas: [] },
  ) {
    const host = `loja-estoque-${chave}.exemplo`;
    const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const resp = await comProcessEnv(ENV_FROTA, () =>
        comFetch(
          criarFetchDeLojas(
            [
              {
                host,
                nome: "Loja Estoque",
                origem: origemDe(`est${chave}`),
                produtos: {
                  tipo: "lista",
                  linhas: [
                    {
                      nome: "Saia Midi",
                      descricao: "desc",
                      preco_venda: 80,
                      imagem_url: "https://cdn.exemplo.com/s.jpg",
                      imagem_urls: [],
                      ...produto,
                    },
                  ],
                },
                variacoes,
              },
            ],
            [],
          ),
          () => middleware(robo(host)),
        ),
      );
      expect(resp.headers.get("x-ikcous-og")).toBe("produto");
      const html = await resp.text();
      return html.match(/<meta property="og:title" content="([^"]*)" \/>/)?.[1];
    } finally {
      espiao.mockRestore();
    }
  }

  it('estoque 0 e sem variações -> "Esgotado" no lugar do preço', async () => {
    expect(await tituloDe("zero", { estoque: 0 })).toBe(
      "Saia Midi - Esgotado | Loja Estoque",
    );
  });

  it('estoque 0 e todas as variações ligadas zeradas -> "Esgotado"', async () => {
    const titulo = await tituloDe(
      "varzero",
      { estoque: 0 },
      {
        tipo: "lista",
        linhas: [
          variacao({ stock_increment: 0, price_override: 70 }),
          variacao({ stock_increment: 0 }),
          variacao({ stock_increment: 9, active: false }),
        ],
      },
    );
    expect(titulo).toBe("Saia Midi - Esgotado | Loja Estoque");
  });

  it("com estoque -> o preço, como antes", async () => {
    expect(await tituloDe("cinco", { estoque: 5 })).toBe(
      "Saia Midi - R$ 80,00 | Loja Estoque",
    );
  });

  it("uma variação ligada com estoque -> a página vende, então a prévia mostra o preço", async () => {
    const titulo = await tituloDe(
      "umacom",
      { estoque: 0 },
      {
        tipo: "lista",
        linhas: [
          variacao({ stock_increment: 0, price_override: 70 }),
          variacao({ stock_increment: 2 }),
        ],
      },
    );
    expect(titulo).toBe("Saia Midi - R$ 80,00 | Loja Estoque");
  });

  it("leitura das variações falhou -> não dá para saber se esgotou: o preço, como antes", async () => {
    expect(
      await tituloDe(
        "varfalha",
        { estoque: 0 },
        { tipo: "status", status: 500 },
      ),
    ).toBe("Saia Midi - R$ 80,00 | Loja Estoque");
  });

  // #2066: estoque vazio é "não sei", não zero. Lido como zero (`Number(null)`
  // é 0), a prévia anunciaria "Esgotado" num produto à venda.
  it.each([
    ["nulo", { estoque: null, preco_venda: 50 }],
    ["ausente", { preco_venda: 50 }],
  ])(
    'estoque %s e sem variações -> o preço, nunca "Esgotado"',
    async (caso, produto) => {
      const titulo = await tituloDe(`vazio${caso}`, produto);
      expect(titulo).toContain("R$ 50,00");
      expect(titulo).not.toContain("Esgotado");
    },
  );

  it("sem preço -> o título não fica com espaço duplo antes da barra", async () => {
    expect(await tituloDe("sempreco", { estoque: 5, preco_venda: 0 })).toBe(
      "Saia Midi | Loja Estoque",
    );
  });
});

describe("middleware — endurecimento da prévia de produto (Bloco A ponto 2 + Bloco C)", () => {
  const produtoOk = {
    nome: "Bolsa Couro",
    descricao: "Bolsa linda",
    preco_venda: 199.9,
    imagem_url: "https://cdn.exemplo.com/bolsa.jpg",
    imagem_urls: [],
  };

  it("fetches de vw_produtos_public e product_variants: publishable só apikey (sem Authorization), redirect=error, credentials=omit e limit=1", async () => {
    const host = "loja-hard-pub.exemplo";
    const origem = origemDe("hardpub");
    const registros: Array<{ url: URL; init: RequestInit }> = [];
    const baseFetch = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Hard Pub",
          origem,
          produtos: { tipo: "lista", linhas: [produtoOk] },
          variacoes: { tipo: "lista", linhas: [] },
        },
      ],
      [],
    );
    const espiao: typeof fetch = (async (input, init) => {
      const u = requestUrl(input);
      if (
        u.pathname === "/rest/v1/vw_produtos_public" ||
        u.pathname === "/rest/v1/product_variants"
      ) {
        registros.push({ url: u, init: init ?? {} });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origem,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_hard_pub",
      },
      () =>
        comFetch(espiao, () =>
          middleware(robo(host, `/product-detail?id=${ID_PRODUTO}`)),
        ),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("produto");
    expect(resp.headers.get("cache-control")).toBe("no-store");
    expect(resp.headers.get("vary")).toBe(
      "host, user-agent, sec-fetch-dest, sec-fetch-mode",
    );
    expect(registros).toHaveLength(2);
    const prod = registros.find(
      (r) => r.url.pathname === "/rest/v1/vw_produtos_public",
    );
    const vars = registros.find(
      (r) => r.url.pathname === "/rest/v1/product_variants",
    );
    expect(prod).toBeDefined();
    expect(vars).toBeDefined();
    expect(prod?.url.searchParams.get("limit")).toBe("1");
    for (const reg of [prod, vars]) {
      expect(reg?.init.redirect).toBe("error");
      expect(reg?.init.credentials).toBe("omit");
      const h = new Headers(reg?.init.headers);
      expect(h.get("apikey")).toBe("sb_publishable_hard_pub");
      expect(h.get("authorization")).toBeNull();
    }
  });

  it("id não-UUID (item-nao-uuid) é barrado antes do banco: 0 chamadas a produto/variações e x-ikcous-og: sem-produto", async () => {
    const host = "loja-hard-nao-uuid.exemplo";
    const origem = origemDe("hardnu");
    const chamadas: string[] = [];
    const fetchDuble = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Hard Nao Uuid",
          origem,
          produtos: { tipo: "lista", linhas: [produtoOk] },
          variacoes: { tipo: "lista", linhas: [] },
        },
      ],
      chamadas,
    );

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origem,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_hard_nu",
      },
      () =>
        comFetch(fetchDuble, () =>
          middleware(robo(host, "/product-detail?id=item-nao-uuid")),
        ),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("sem-produto");
    expect(
      chamadas.filter(
        (c) =>
          c.endsWith("/vw_produtos_public") || c.endsWith("/product_variants"),
      ),
    ).toEqual([]);
    const html = await resp.text();
    expect(html).toContain("<title>Loja Hard Nao Uuid</title>");
    expect(html).not.toContain("Bolsa Couro");
  });

  it("fetches de vw_produtos_public e product_variants com anon-jwt enviam apikey e Authorization Bearer", async () => {
    const anonJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(
      JSON.stringify({ role: "anon" }),
    ).toString("base64url")}.assinatura`;
    const host = "loja-hard-jwt.exemplo";
    const origem = origemDe("hardjwt");
    const registros: Array<{ url: URL; init: RequestInit }> = [];
    const baseFetch = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Hard Jwt",
          origem,
          produtos: { tipo: "lista", linhas: [produtoOk] },
          variacoes: { tipo: "lista", linhas: [] },
        },
      ],
      [],
    );
    const espiao: typeof fetch = (async (input, init) => {
      const u = requestUrl(input);
      if (
        u.pathname === "/rest/v1/vw_produtos_public" ||
        u.pathname === "/rest/v1/product_variants"
      ) {
        registros.push({ url: u, init: init ?? {} });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const resp = await comProcessEnv(
      {
        ...ENV_LIMPO,
        VITE_SUPABASE_URL: origem,
        VITE_SUPABASE_ANON_KEY: anonJwt,
      },
      () => comFetch(espiao, () => middleware(robo(host))),
    );
    expect(resp.status).toBe(200);
    expect(registros).toHaveLength(2);
    for (const reg of registros) {
      const h = new Headers(reg.init.headers);
      expect(h.get("apikey")).toBe(anonJwt);
      expect(h.get("authorization")).toBe(`Bearer ${anonJwt}`);
    }
  });

  it.each(["POST", "PUT", "DELETE"] as const)(
    "%s /product-detail com UA de robô faz passthrough sem consultar caderneta nem banco",
    async (method) => {
      const chamadas: string[] = [];
      const fetchProibido: typeof fetch = (async (input) => {
        chamadas.push(String(input));
        throw new Error(
          "não deveria chamar fetch para método fora de GET/HEAD",
        );
      }) as typeof fetch;

      const resp = await comProcessEnv(ENV_FROTA, () =>
        comFetch(fetchProibido, () =>
          middleware(
            new Request(
              `https://loja-metodo.exemplo/product-detail?id=${ID_PRODUTO}`,
              {
                method,
                headers: { "user-agent": UA_ROBO },
              },
            ),
          ),
        ),
      );
      expect(resp.headers.get("x-middleware-next")).toBe("1");
      expect(resp.headers.get("x-ikcous-og")).toBeNull();
      expect(chamadas).toEqual([]);
    },
  );

  it("HEAD /product-detail com UA de robô devolve 200 com cabeçalhos de prévia e corpo vazio", async () => {
    const host = "loja-head-robo.exemplo";
    const origem = origemDe("headrobo");
    const fetchDuble = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Head",
          origem,
          produtos: { tipo: "lista", linhas: [produtoOk] },
        },
      ],
      [],
    );

    const resp = await comProcessEnv(ENV_FROTA, () =>
      comFetch(fetchDuble, () =>
        middleware(
          new Request(`https://${host}/product-detail?id=${ID_PRODUTO}`, {
            method: "HEAD",
            headers: { "user-agent": UA_ROBO },
          }),
        ),
      ),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("produto");
    expect(resp.headers.get("cache-control")).toBe("no-store");
    expect(resp.headers.get("vary")).toBe(
      "host, user-agent, sec-fetch-dest, sec-fetch-mode",
    );
    expect(await resp.text()).toBe("");
  });

  it("comPrazoDaPrevia: leitura que rejeita tarde após timeout não gera unhandledRejection", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rejeicoesNaoTratadas: unknown[] = [];
    const ouvir = (motivo: unknown) => rejeicoesNaoTratadas.push(motivo);
    process.on("unhandledRejection", ouvir);
    const espiaoErro = vi.spyOn(console, "error").mockImplementation(() => {});
    const host = "loja-rejeita-tarde.exemplo";
    const origem = origemDe("rejtarde");
    let rejeitarProduto!: (e: Error) => void;
    const baseFetch = criarFetchDeLojas(
      [
        {
          host,
          nome: "Loja Rejeita Tarde",
          origem,
          produtos: { tipo: "lista", linhas: [] },
        },
      ],
      [],
    );
    const fetchTardio: typeof fetch = (async (input, init) => {
      const u = requestUrl(input);
      if (u.pathname === "/rest/v1/vw_produtos_public") {
        return new Promise<Response>((_resolve, reject) => {
          rejeitarProduto = reject;
        });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    try {
      let resposta: Response | undefined;
      void comProcessEnv(ENV_FROTA, () =>
        comFetch(fetchTardio, () => middleware(robo(host))),
      ).then((r) => {
        resposta = r;
      });
      const limite = Date.now() + 4_000;
      while (!rejeitarProduto && Date.now() < limite) {
        await new Promise((r) => setImmediate(r));
      }
      expect(rejeitarProduto).toBeDefined();
      await vi.advanceTimersByTimeAsync(PRAZO_MS);
      const limiteResp = Date.now() + 4_000;
      while (!resposta && Date.now() < limiteResp) {
        await new Promise((r) => setImmediate(r));
      }
      expect(resposta?.status).toBe(200);
      expect(resposta?.headers.get("x-ikcous-og")).toBe("sem-produto");
      rejeitarProduto(new DOMException("Aborted late", "AbortError"));
      await new Promise((r) => setImmediate(r));
      expect(rejeicoesNaoTratadas).toEqual([]);
    } finally {
      vi.useRealTimers();
      espiaoErro.mockRestore();
      process.off("unhandledRejection", ouvir);
    }
  });
});
