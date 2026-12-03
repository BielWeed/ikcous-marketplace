// SPEC 2B — Borda Escala 300 (`middleware.ts` + `src/hospedagem/porteiro.ts`):
//   1. `semProduto()` reutiliza `cacheIndexHtml` + `indexHtmlEmVoo` com
//      `VERCEL_DEPLOYMENT_ID` (sem `cartaz`, preservando `porteiro.ts:2552`).
//   2. `idValido(productId)` recusa não-UUID na entrada antes de ir ao banco.
//   3. Teto de bytes `CORPO_MAXIMO` (64 KiB) em `vw_produtos_public` e
//      `product_variants` via `lerCorpoComTeto` (cancela o stream ao estourar).
//   4. `mapaEmVoo` em `atenderMapaDoSite` coalesce buscas simultâneas de
//      `/sitemap.xml` por `host|supabaseUrl` (sem nunca compartilhar `Response`).
//
// Todos os testes usam `fetch` dublê e hosts exclusivos — nunca rede real.
import { afterEach, describe, expect, it, vi } from "vitest";

import { CORPO_MAXIMO } from "@/hospedagem/compartilhamento";
import { PRAZO_MAPA_MS } from "@/hospedagem/mapaDoSite";
import {
  CACHE_MAPA_FRESCO_MS,
  SELECT_CONFIGURACAO_PUBLICA,
  atenderPorteiro,
  lerCorpoComTeto,
} from "@/hospedagem/porteiro";
import type {
  DependenciasPorteiro,
  EntradaCacheMapa,
  EntradaCachePorteiro,
} from "@/hospedagem/porteiro";
import middleware from "../../middleware";

const UA_ROBO = "WhatsApp/2.23.20.0 A";
const DEPLOY_DESTE = "dpl_Escala300Borda111";
const DEPLOY_OUTRO = "dpl_Escala300Outro222";
const UUID_MINUSCULO = "c7b692e4-1e18-4d51-97ba-889a6266d58e";
const UUID_MAIUSCULO = "C7B692E4-1E18-4D51-97BA-889A6266D58E";
const MARCA_DO_BUILD = "Loja Do Build Principal";

const ENV_LIMPO = {
  IKCOUS_FROTA_URL: undefined,
  IKCOUS_FROTA_APIKEY: undefined,
  IKCOUS_FROTA_CHAVE: undefined,
  VITE_SUPABASE_URL: undefined,
  VITE_SUPABASE_PUBLISHABLE_KEY: undefined,
  VITE_SUPABASE_ANON_KEY: undefined,
  VERCEL_ENV: undefined,
  VERCEL_DEPLOYMENT_ID: undefined,
  IKCOUS_DOMINIO_PRINCIPAL: undefined,
  IKCOUS_CARTAZ_DESLIGADO: undefined,
};

const ENV_FROTA = {
  ...ENV_LIMPO,
  IKCOUS_FROTA_URL: "https://principal.supabase.co",
  IKCOUS_FROTA_APIKEY: "sb_publishable_principal",
  IKCOUS_FROTA_CHAVE: "segredo-de-teste",
};

const HASH = "a".repeat(64);

afterEach(() => {
  vi.useRealTimers();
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

function requestUrl(input: RequestInfo | URL): URL {
  return new URL(input instanceof Request ? input.url : String(input));
}

function origemDe(chave: string): string {
  return `https://${`escala${chave}`.toLowerCase().padEnd(20, "a").slice(0, 20)}.supabase.co`;
}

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

function htmlDoBuild(deploy: string | null = DEPLOY_DESTE): string {
  const marca =
    deploy === null ? "" : `<meta name="ikcous-deploy" content="${deploy}">\n`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
${marca}<meta charset="UTF-8" />
<title>${MARCA_DO_BUILD}</title>
<meta name="description" content="Produtos e novidades de ${MARCA_DO_BUILD}" />
<meta property="og:title" content="${MARCA_DO_BUILD}" />
<meta property="og:url" content="https://build-principal.exemplo/" />
<style id="dynamic-branding-style">:root {--primary-color:#000000;}</style>
</head>
<body>
<div id="splash"><div class="cinematic-text">${MARCA_DO_BUILD}</div></div>
<script type="module" src="/assets/app.js"></script>
</body>
</html>`;
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

function streamPorPedacos(pedacos: readonly Uint8Array[]): {
  readonly response: Response;
  readonly estado: { puxados: number; cancelado: boolean };
} {
  const estado = { puxados: 0, cancelado: false };
  const fila = [...pedacos];
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const proximo = fila.shift();
      if (proximo === undefined) {
        controller.close();
        return;
      }
      estado.puxados += 1;
      controller.enqueue(proximo);
    },
    cancel() {
      estado.cancelado = true;
    },
  });
  return {
    response: new Response(stream, {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
    estado,
  };
}

async function esperarAte(
  condicao: () => boolean,
  limiteMs = 4_000,
): Promise<void> {
  const fim = Date.now() + limiteMs;
  while (!condicao()) {
    if (Date.now() > fim)
      throw new Error(`condição não alcançada em ${limiteMs} ms`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

interface LojaBase {
  readonly host: string;
  readonly nome: string;
  readonly origem: string;
  responderIndex?: (url: URL) => Response | Promise<Response>;
  responderProdutos?: (url: URL) => Response | Promise<Response>;
  responderVariacoes?: (url: URL) => Response | Promise<Response>;
}

function criarFetchBase(
  lojas: readonly LojaBase[],
  chamadas: string[] = [],
): typeof fetch {
  return (async (input, init) => {
    const url = requestUrl(input);
    chamadas.push(`${url.hostname}${url.pathname}`);
    if (url.pathname === "/index.html") {
      const loja = lojas.find((l) => l.host === url.hostname);
      if (loja?.responderIndex) return loja.responderIndex(url);
      return new Response(htmlDoBuild(DEPLOY_DESTE), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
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
      if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
        return json([
          {
            dominio_publico: loja.host,
            mp_public_key: null,
            vapid_public_key: null,
            pagamento_online: false,
            manutencao: false,
          },
        ]);
      }
      return json([identidadeFixture(loja.nome, loja.origem)]);
    }
    if (url.pathname === "/rest/v1/vw_produtos_public") {
      if (loja.responderProdutos) return loja.responderProdutos(url);
      return json([]);
    }
    if (url.pathname === "/rest/v1/product_variants") {
      if (loja.responderVariacoes) return loja.responderVariacoes(url);
      return json([]);
    }
    if (url.pathname === "/rest/v1/banners") {
      return json([
        {
          id: "banner-1",
          position: "home_top",
          active: true,
          order: 0,
          image_url: `${loja.origem}/storage/v1/object/public/banners/topo.webp`,
        },
      ]);
    }
    throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
  }) as typeof fetch;
}

describe("SPEC 2B.1 — semProduto reutiliza cacheIndexHtml + indexHtmlEmVoo com VERCEL_DEPLOYMENT_ID (sem cartaz)", () => {
  it("2 pedidos sequenciais (< 5 min) fazem 1 único fetch de /index.html, injetam a ficha da loja, devolvem x-ikcous-og: sem-produto e nunca cartaz", async () => {
    const host = "semprod-seq.exemplo";
    const origem = origemDe("semprodseq");
    const chamadas: string[] = [];
    const fetchDuble = criarFetchBase(
      [{ host, nome: "Loja Sem Produto Seq", origem }],
      chamadas,
    );

    const env = { ...ENV_FROTA, VERCEL_DEPLOYMENT_ID: DEPLOY_DESTE };
    const pedir = () =>
      comProcessEnv(env, () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(`https://${host}/product-detail?id=${UUID_MINUSCULO}`, {
              headers: { "user-agent": UA_ROBO },
            }),
          ),
        ),
      );

    const r1 = await pedir();
    const r2 = await pedir();

    expect(chamadas.filter((c) => c === `${host}/index.html`)).toHaveLength(1);
    expect(chamadas.some((c) => c.endsWith("/rest/v1/banners"))).toBe(false);

    for (const r of [r1, r2]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("x-ikcous-og")).toBe("sem-produto");
      expect(r.headers.get("x-ikcous-porteiro")).toBe("ok");
      expect(r.headers.get("x-ikcous-cartaz")).toBeNull();
      expect(r.headers.get("vary")).toBe("host");
      const html = await r.text();
      expect(html).toContain("<title>Loja Sem Produto Seq</title>");
      expect(html).toContain(`content="https://${host}/"`);
      expect(html).not.toContain(MARCA_DO_BUILD);
    }
  });

  it("3 pedidos concorrentes sem produto compartilham 1 único fetch de /index.html em voo e nunca recebem cartaz", async () => {
    const host = "semprod-conc.exemplo";
    const origem = origemDe("semprodconc");
    const chamadas: string[] = [];
    let soltarIndex: (() => void) | undefined;
    const fetchDuble = criarFetchBase(
      [
        {
          host,
          nome: "Loja Sem Produto Conc",
          origem,
          responderIndex: () =>
            new Promise<Response>((resolve) => {
              soltarIndex = () =>
                resolve(
                  new Response(htmlDoBuild(DEPLOY_DESTE), {
                    status: 200,
                    headers: { "content-type": "text/html; charset=utf-8" },
                  }),
                );
            }),
        },
      ],
      chamadas,
    );

    const env = { ...ENV_FROTA, VERCEL_DEPLOYMENT_ID: DEPLOY_DESTE };
    const respostas = await comProcessEnv(env, () =>
      comFetch(fetchDuble, async () => {
        const promessas = Array.from({ length: 3 }, () =>
          middleware(
            new Request(`https://${host}/product-detail?id=${UUID_MINUSCULO}`, {
              headers: { "user-agent": UA_ROBO },
            }),
          ),
        );
        await esperarAte(() => soltarIndex !== undefined);
        soltarIndex!();
        return Promise.all(promessas);
      }),
    );

    expect(chamadas.filter((c) => c === `${host}/index.html`)).toHaveLength(1);
    expect(chamadas.some((c) => c.endsWith("/rest/v1/banners"))).toBe(false);
    for (const r of respostas) {
      expect(r.status).toBe(200);
      expect(r.headers.get("x-ikcous-og")).toBe("sem-produto");
      expect(r.headers.get("x-ikcous-cartaz")).toBeNull();
      expect(r.headers.get("vary")).toBe("host");
      const html = await r.text();
      expect(html).toContain("<title>Loja Sem Produto Conc</title>");
      expect(html).not.toContain(MARCA_DO_BUILD);
    }
  });

  it("HTML de outro deploy não entra no cache em semProduto (2º pedido busca de novo)", async () => {
    const host = "semprod-outro-deploy.exemplo";
    const origem = origemDe("semprodoutro");
    const chamadas: string[] = [];
    const fetchDuble = criarFetchBase(
      [
        {
          host,
          nome: "Loja Outro Deploy",
          origem,
          responderIndex: () =>
            new Response(htmlDoBuild(DEPLOY_OUTRO), {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
        },
      ],
      chamadas,
    );

    const env = { ...ENV_FROTA, VERCEL_DEPLOYMENT_ID: DEPLOY_DESTE };
    for (let i = 0; i < 2; i += 1) {
      const r = await comProcessEnv(env, () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(`https://${host}/product-detail?id=${UUID_MINUSCULO}`, {
              headers: { "user-agent": UA_ROBO },
            }),
          ),
        ),
      );
      expect(r.status).toBe(200);
      expect(r.headers.get("x-ikcous-og")).toBe("sem-produto");
    }
    expect(chamadas.filter((c) => c === `${host}/index.html`)).toHaveLength(2);
  });
});

describe("SPEC 2B.2 — idValido barra não-UUID antes de consultar o banco e aceita UUID minúsculo/maiúsculo", () => {
  const produtoOk = {
    nome: "Bolsa Estruturada",
    descricao: "Couro macio",
    preco_venda: 189.9,
    imagem_url: "https://cdn.exemplo.com/bolsa.jpg",
    imagem_urls: [],
  };

  it.each([
    ["inteiro curto", "1"],
    ["slug não-UUID", "item-nao-uuid"],
    ["injeção com &", "1&limit=0"],
    ["injeção com vírgula", "1,2"],
    ["vazio", ""],
    ["lixo no fim", `${UUID_MINUSCULO}x`],
    ["lixo no início", `x${UUID_MINUSCULO}`],
  ])(
    "não-UUID (%s: %s) devolve 200 + x-ikcous-og: sem-produto com 0 idas ao banco",
    async (_rotulo, idInvalido) => {
      const host = `naouuid-${idInvalido.length}-${_rotulo.length}.exemplo`;
      const origem = origemDe(`nu${idInvalido.length}${_rotulo.length}`);
      const chamadas: string[] = [];
      const fetchDuble = criarFetchBase(
        [
          {
            host,
            nome: "Loja Trava UUID",
            origem,
            responderProdutos: () => json([produtoOk]),
          },
        ],
        chamadas,
      );

      const resp = await comProcessEnv(ENV_FROTA, () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(
              `https://${host}/product-detail?id=${encodeURIComponent(idInvalido)}`,
              { headers: { "user-agent": UA_ROBO } },
            ),
          ),
        ),
      );

      expect(resp.status).toBe(200);
      expect(resp.headers.get("x-ikcous-og")).toBe("sem-produto");
      expect(
        chamadas.filter(
          (c) =>
            c.endsWith("/vw_produtos_public") ||
            c.endsWith("/product_variants"),
        ),
      ).toEqual([]);
      const html = await resp.text();
      expect(html).toContain("<title>Loja Trava UUID</title>");
      expect(html).not.toContain("Bolsa Estruturada");
    },
  );

  it.each([
    ["minúsculo", UUID_MINUSCULO],
    ["maiúsculo", UUID_MAIUSCULO],
  ])(
    "UUID válido (%s) consulta o banco normalmente e devolve x-ikcous-og: produto",
    async (rotulo, uuid) => {
      const host = `uuid-ok-${rotulo === "minúsculo" ? "min" : "mai"}.exemplo`;
      const origem = origemDe(rotulo === "minúsculo" ? "uuidmin" : "uuidmai");
      const urlsConsultadas: URL[] = [];
      const baseFetch = criarFetchBase([
        {
          host,
          nome: "Loja UUID Ok",
          origem,
          responderProdutos: () => json([produtoOk]),
        },
      ]);
      const fetchDuble: typeof fetch = (async (input, init) => {
        const u = requestUrl(input);
        if (
          u.pathname === "/rest/v1/vw_produtos_public" ||
          u.pathname === "/rest/v1/product_variants"
        ) {
          urlsConsultadas.push(u);
        }
        return baseFetch(input, init);
      }) as typeof fetch;

      const resp = await comProcessEnv(ENV_FROTA, () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(`https://${host}/product-detail?id=${uuid}`, {
              headers: { "user-agent": UA_ROBO },
            }),
          ),
        ),
      );

      expect(resp.status).toBe(200);
      expect(resp.headers.get("x-ikcous-og")).toBe("produto");
      expect(urlsConsultadas).toHaveLength(2);
      expect(
        urlsConsultadas
          .find((u) => u.pathname === "/rest/v1/vw_produtos_public")
          ?.searchParams.get("id"),
      ).toBe(`eq.${uuid}`);
      const html = await resp.text();
      expect(html).toContain("Bolsa Estruturada");
    },
  );
});

describe("SPEC 2B.3 — teto de bytes CORPO_MAXIMO (64 KiB) cancelando o stream em produto e variações", () => {
  const produtoBase = {
    nome: "Jaqueta Jeans",
    descricao: "Jeans encorpado",
    preco_venda: 120,
    imagem_url: "https://cdn.exemplo.com/jaqueta.jpg",
    imagem_urls: [],
  };

  it("payload > 64 KiB em vw_produtos_public cancela o stream e cai para sem-produto (200, sem 500)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const host = "teto-prod-grande.exemplo";
    const origem = origemDe("tetoprodg");
    const encoder = new TextEncoder();
    const prefixo = '[{"nome":"Jaqueta","descricao":"';
    const pedacos: Uint8Array[] = [
      encoder.encode(prefixo),
      ...Array.from({ length: 10 }, () =>
        encoder.encode("a".repeat(16 * 1024)),
      ),
      encoder.encode('","preco_venda":120}]'),
    ];
    let estadoStream!: { puxados: number; cancelado: boolean };

    const fetchDuble = criarFetchBase([
      {
        host,
        nome: "Loja Teto Produto",
        origem,
        responderProdutos: () => {
          const { response, estado } = streamPorPedacos(pedacos);
          estadoStream = estado;
          return response;
        },
      },
    ]);

    const resp = await comProcessEnv(ENV_FROTA, () =>
      comFetch(fetchDuble, () =>
        middleware(
          new Request(`https://${host}/product-detail?id=${UUID_MINUSCULO}`, {
            headers: { "user-agent": UA_ROBO },
          }),
        ),
      ),
    );

    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("sem-produto");
    expect(estadoStream.cancelado).toBe(true);
    // Passou de 65536 bytes no 5º pedaço (prefixo + 4*16KB = 65568 > 65536):
    // nunca consumiu os 12 pedaços inteiros.
    expect(estadoStream.puxados).toBeLessThan(pedacos.length);
    const html = await resp.text();
    expect(html).toContain("<title>Loja Teto Produto</title>");
    expect(html).not.toContain("Jaqueta");
  });

  it("payload > 64 KiB em product_variants cancela o stream e degrada para preço-base mantendo x-ikcous-og: produto", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const host = "teto-var-grande.exemplo";
    const origem = origemDe("tetovarg");
    const encoder = new TextEncoder();
    const pedacos: Uint8Array[] = [
      encoder.encode(
        '[{"name":"P","active":true,"stock_increment":5,"price_override":40,"extra":"',
      ),
      ...Array.from({ length: 10 }, () =>
        encoder.encode("v".repeat(16 * 1024)),
      ),
      encoder.encode('"}]'),
    ];
    let estadoStream!: { puxados: number; cancelado: boolean };

    const fetchDuble = criarFetchBase([
      {
        host,
        nome: "Loja Teto Variacoes",
        origem,
        responderProdutos: () => json([produtoBase]),
        responderVariacoes: () => {
          const { response, estado } = streamPorPedacos(pedacos);
          estadoStream = estado;
          return response;
        },
      },
    ]);

    const resp = await comProcessEnv(ENV_FROTA, () =>
      comFetch(fetchDuble, () =>
        middleware(
          new Request(`https://${host}/product-detail?id=${UUID_MINUSCULO}`, {
            headers: { "user-agent": UA_ROBO },
          }),
        ),
      ),
    );

    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("produto");
    expect(estadoStream.cancelado).toBe(true);
    expect(estadoStream.puxados).toBeLessThan(pedacos.length);
    const html = await resp.text();
    expect(html).toContain(
      'og:title" content="Jaqueta Jeans - R$ 120,00 | Loja Teto Variacoes"',
    );
    expect(html).not.toContain("R$ 40,00");
  });

  it("fronteira exata: 65536 bytes passa; 65537 bytes e multibyte UTF-8 (> 65536 bytes com <= 65536 chars) caem para sem-produto", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const montarJsonComBytesExatos = (
      alvoBytes: number,
      caractere: "a" | "é",
    ): string => {
      const modelo = JSON.stringify([{ ...produtoBase, descricao: "" }]);
      const bytesBase = new TextEncoder().encode(modelo).byteLength;
      const bytesPorChar = new TextEncoder().encode(caractere).byteLength;
      const repeticoes = Math.floor((alvoBytes - bytesBase) / bytesPorChar);
      const sobra = alvoBytes - bytesBase - repeticoes * bytesPorChar;
      const preenchimento = caractere.repeat(repeticoes) + "x".repeat(sobra);
      const resultado = JSON.stringify([
        { ...produtoBase, descricao: preenchimento },
      ]);
      expect(new TextEncoder().encode(resultado).byteLength).toBe(alvoBytes);
      return resultado;
    };

    const payloadExato = montarJsonComBytesExatos(CORPO_MAXIMO, "a");
    const payloadEstourado = montarJsonComBytesExatos(CORPO_MAXIMO + 1, "a");
    const payloadMultibyte = montarJsonComBytesExatos(CORPO_MAXIMO + 2, "é");
    // Prova de que o caso multibyte tem MENOS chars JS que CORPO_MAXIMO,
    // mas MAIS bytes UTF-8 que CORPO_MAXIMO.
    expect(payloadMultibyte.length).toBeLessThan(CORPO_MAXIMO);

    const testar = async (chave: string, payload: string) => {
      const host = `teto-borda-${chave}.exemplo`;
      const origem = origemDe(`tb${chave}`);
      const fetchDuble = criarFetchBase([
        {
          host,
          nome: `Loja Borda ${chave}`,
          origem,
          responderProdutos: () =>
            new Response(payload, {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
        },
      ]);
      return comProcessEnv(ENV_FROTA, () =>
        comFetch(fetchDuble, () =>
          middleware(
            new Request(`https://${host}/product-detail?id=${UUID_MINUSCULO}`, {
              headers: { "user-agent": UA_ROBO },
            }),
          ),
        ),
      );
    };

    const rExato = await testar("exato", payloadExato);
    expect(rExato.status).toBe(200);
    expect(rExato.headers.get("x-ikcous-og")).toBe("produto");

    const rEstourado = await testar("estourado", payloadEstourado);
    expect(rEstourado.status).toBe(200);
    expect(rEstourado.headers.get("x-ikcous-og")).toBe("sem-produto");

    const rMultibyte = await testar("multibyte", payloadMultibyte);
    expect(rMultibyte.status).toBe(200);
    expect(rMultibyte.headers.get("x-ikcous-og")).toBe("sem-produto");
  });

  it("lerCorpoComTeto exportado de porteiro.ts: lê até o teto, cancela stream acima e respeita AbortSignal abortado", async () => {
    const encoder = new TextEncoder();
    const ok = await lerCorpoComTeto(
      new Response("1234", { status: 200 }),
      new AbortController().signal,
      4,
    );
    expect(ok).toBe("1234");

    const { response, estado } = streamPorPedacos([
      encoder.encode("123"),
      encoder.encode("45"),
      encoder.encode("678"),
    ]);
    await expect(
      lerCorpoComTeto(response, new AbortController().signal, 4),
    ).rejects.toThrow(/resposta grande demais/);
    expect(estado.cancelado).toBe(true);
    expect(estado.puxados).toBe(2);

    const abortado = new AbortController();
    abortado.abort(new Error("cancelado-antes"));
    await expect(
      lerCorpoComTeto(new Response("ok"), abortado.signal, 1024),
    ).rejects.toThrow("cancelado-antes");
  });
});

describe("SPEC 2B.4 — mapaEmVoo coalesce buscas concorrentes de /sitemap.xml por host|supabaseUrl", () => {
  function criarAmbienteProjeto(origem: string) {
    return {
      ...ENV_LIMPO,
      VITE_SUPABASE_URL: origem,
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_mapa_em_voo",
    };
  }

  it("3 pedidos simultâneos no mesmo host|supabaseUrl (protocolos/portas diferentes) fazem 1 consulta, gravam cache com relógio do início e devolvem cada origem certa", async () => {
    const host = "mapa-voo-3.exemplo";
    const origem = origemDe("mapavoo3");
    let consultasProdutos = 0;
    let soltarBanco: (() => void) | undefined;
    const relogio = { t: 1_000_000 };

    const fetchDuble = criarFetchBase([
      {
        host,
        nome: "Loja Mapa Voo 3",
        origem,
        responderProdutos: () => {
          consultasProdutos += 1;
          return new Promise<Response>((resolve) => {
            soltarBanco = () =>
              resolve(json([{ id: "prod-a" }, { id: "prod-b" }]));
          });
        },
      },
    ]);

    const cache = new Map<string, EntradaCachePorteiro>();
    const cacheMapa = new Map<string, EntradaCacheMapa>();
    const mapaEmVoo = new Map<string, Promise<readonly string[]>>();
    const deps: DependenciasPorteiro = {
      fetchImpl: fetchDuble,
      cache,
      cacheMapa,
      mapaEmVoo,
      agora: () => relogio.t,
    };
    const amb = criarAmbienteProjeto(origem);

    // Aquece a ficha primeiro para que os 3 pedidos concorram exatamente no mapa.
    await atenderPorteiro(new Request(`https://${host}/robots.txt`), amb, deps);

    const p1 = atenderPorteiro(
      new Request(`https://${host}/sitemap.xml`),
      amb,
      deps,
    );
    const p2 = atenderPorteiro(
      new Request(`http://${host}:8080/sitemap.xml`),
      amb,
      deps,
    );
    const p3 = atenderPorteiro(
      new Request(`https://${host}:8443/sitemap.xml`),
      amb,
      deps,
    );

    await esperarAte(() => soltarBanco !== undefined);
    expect(mapaEmVoo.size).toBe(1);
    expect(consultasProdutos).toBe(1);

    // Avança o relógio antes da consulta terminar: `quando` gravado no cache
    // deve refletir o INÍCIO da busca (`1_000_000`), igual a `baixarIndexHtml`.
    relogio.t = 1_005_000;
    soltarBanco!();

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(consultasProdutos).toBe(1);
    expect(mapaEmVoo.size).toBe(0);
    expect(cacheMapa.get(`${host}|${origem}`)?.quando).toBe(1_000_000);

    const [xml1, xml2, xml3] = await Promise.all([
      r1.text(),
      r2.text(),
      r3.text(),
    ]);
    expect(r1.headers.get("x-ikcous-mapa")).toBe("completo");
    expect(r2.headers.get("x-ikcous-mapa")).toBe("completo");
    expect(r3.headers.get("x-ikcous-mapa")).toBe("completo");
    expect(xml1).toContain(`https://${host}/product-detail?id=prod-a`);
    expect(xml2).toContain(`http://${host}:8080/product-detail?id=prod-a`);
    expect(xml3).toContain(`https://${host}:8443/product-detail?id=prod-b`);
  });

  it("falha concorrente (500) sem cache: 3 pedidos fazem 1 consulta, devolvem estatico sem unhandledRejection, limpam mapaEmVoo e permitem retry depois", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const rejeicoesNaoTratadas: unknown[] = [];
    const ouvir = (motivo: unknown) => rejeicoesNaoTratadas.push(motivo);
    process.on("unhandledRejection", ouvir);

    try {
      const host = "mapa-voo-erro.exemplo";
      const origem = origemDe("mapavooerr");
      let consultasProdutos = 0;
      let modo: "falha" | "ok" = "falha";
      let soltarBanco: (() => void) | undefined;

      const fetchDuble = criarFetchBase([
        {
          host,
          nome: "Loja Mapa Erro",
          origem,
          responderProdutos: () => {
            consultasProdutos += 1;
            if (modo === "ok") return json([{ id: "prod-recuperado" }]);
            return new Promise<Response>((resolve) => {
              soltarBanco = () => resolve(json({ erro: "falha" }, 500));
            });
          },
        },
      ]);

      const mapaEmVoo = new Map<string, Promise<readonly string[]>>();
      const deps: DependenciasPorteiro = {
        fetchImpl: fetchDuble,
        cache: new Map(),
        cacheMapa: new Map(),
        mapaEmVoo,
        agora: () => 2_000_000,
      };
      const amb = criarAmbienteProjeto(origem);
      await atenderPorteiro(
        new Request(`https://${host}/robots.txt`),
        amb,
        deps,
      );

      const promessas = Array.from({ length: 3 }, () =>
        atenderPorteiro(new Request(`https://${host}/sitemap.xml`), amb, deps),
      );
      await esperarAte(() => soltarBanco !== undefined);
      expect(mapaEmVoo.size).toBe(1);
      soltarBanco!();

      const respostas = await Promise.all(promessas);
      await new Promise<void>((r) => setImmediate(r));

      expect(consultasProdutos).toBe(1);
      expect(mapaEmVoo.size).toBe(0);
      expect(rejeicoesNaoTratadas).toEqual([]);
      for (const r of respostas) {
        expect(r.status).toBe(200);
        expect(r.headers.get("x-ikcous-mapa")).toBe("estatico");
        expect(r.headers.get("cache-control")).toBe("no-store");
        expect(await r.text()).not.toContain("product-detail");
      }

      // Depois da limpeza, o próximo pedido consulta o banco novamente e recupera.
      modo = "ok";
      const recuperada = await atenderPorteiro(
        new Request(`https://${host}/sitemap.xml`),
        amb,
        deps,
      );
      expect(consultasProdutos).toBe(2);
      expect(recuperada.headers.get("x-ikcous-mapa")).toBe("completo");
      expect(await recuperada.text()).toContain("id=prod-recuperado");
    } finally {
      process.off("unhandledRejection", ouvir);
    }
  });

  it("falha concorrente com cache stale (< 1h): 3 pedidos fazem 1 consulta, devolvem stale com ids antigos sem unhandledRejection e limpam mapaEmVoo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const rejeicoesNaoTratadas: unknown[] = [];
    const ouvir = (motivo: unknown) => rejeicoesNaoTratadas.push(motivo);
    process.on("unhandledRejection", ouvir);

    try {
      const host = "mapa-voo-stale.exemplo";
      const origem = origemDe("mapavoostale");
      let consultasProdutos = 0;
      let falhar = false;
      let soltarFalha: (() => void) | undefined;
      let agora = 3_000_000;

      const fetchDuble = criarFetchBase([
        {
          host,
          nome: "Loja Mapa Stale",
          origem,
          responderProdutos: () => {
            consultasProdutos += 1;
            if (!falhar) return json([{ id: "prod-antigo" }]);
            return new Promise<Response>((_resolve, reject) => {
              soltarFalha = () => reject(new Error("rede caiu no sitemap"));
            });
          },
        },
      ]);

      const mapaEmVoo = new Map<string, Promise<readonly string[]>>();
      const deps: DependenciasPorteiro = {
        fetchImpl: fetchDuble,
        cache: new Map(),
        cacheMapa: new Map(),
        mapaEmVoo,
        agora: () => agora,
      };
      const amb = criarAmbienteProjeto(origem);

      // Primeira leitura boa preenche o cache.
      const inicial = await atenderPorteiro(
        new Request(`https://${host}/sitemap.xml`),
        amb,
        deps,
      );
      expect(inicial.headers.get("x-ikcous-mapa")).toBe("completo");
      expect(consultasProdutos).toBe(1);

      // Passa o tempo fresco (dentro de 1h) e o banco cai; reaquece a ficha antes.
      agora += CACHE_MAPA_FRESCO_MS + 1;
      await atenderPorteiro(
        new Request(`https://${host}/robots.txt`),
        amb,
        deps,
      );
      falhar = true;

      const promessas = Array.from({ length: 3 }, () =>
        atenderPorteiro(new Request(`https://${host}/sitemap.xml`), amb, deps),
      );
      await esperarAte(() => soltarFalha !== undefined);
      expect(mapaEmVoo.size).toBe(1);
      soltarFalha!();

      const respostas = await Promise.all(promessas);
      await new Promise<void>((r) => setImmediate(r));

      expect(consultasProdutos).toBe(2);
      expect(mapaEmVoo.size).toBe(0);
      expect(rejeicoesNaoTratadas).toEqual([]);
      for (const r of respostas) {
        expect(r.status).toBe(200);
        expect(r.headers.get("x-ikcous-mapa")).toBe("stale");
        expect(await r.text()).toContain("id=prod-antigo");
      }
    } finally {
      process.off("unhandledRejection", ouvir);
    }
  });

  it("timeout concorrente (PRAZO_MAPA_MS): 3 pedidos simultâneos devolvem estatico no prazo sem unhandledRejection e limpam mapaEmVoo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rejeicoesNaoTratadas: unknown[] = [];
    const ouvir = (motivo: unknown) => rejeicoesNaoTratadas.push(motivo);
    process.on("unhandledRejection", ouvir);

    try {
      const host = "mapa-voo-timeout.exemplo";
      const origem = origemDe("mapavooto");
      let consultasProdutos = 0;

      const fetchDuble = criarFetchBase([
        {
          host,
          nome: "Loja Mapa Timeout",
          origem,
          responderProdutos: () => {
            consultasProdutos += 1;
            return new Promise<Response>(() => {});
          },
        },
      ]);

      const mapaEmVoo = new Map<string, Promise<readonly string[]>>();
      const deps: DependenciasPorteiro = {
        fetchImpl: fetchDuble,
        cache: new Map(),
        cacheMapa: new Map(),
        mapaEmVoo,
        agora: () => 4_000_000,
      };
      const amb = criarAmbienteProjeto(origem);
      await atenderPorteiro(
        new Request(`https://${host}/robots.txt`),
        amb,
        deps,
      );

      const promessas = Array.from({ length: 3 }, () =>
        atenderPorteiro(new Request(`https://${host}/sitemap.xml`), amb, deps),
      );
      await esperarAte(() => consultasProdutos >= 1);
      expect(consultasProdutos).toBe(1);
      expect(mapaEmVoo.size).toBe(1);

      await vi.advanceTimersByTimeAsync(PRAZO_MAPA_MS);
      const respostas = await Promise.all(promessas);
      await new Promise<void>((r) => setImmediate(r));

      expect(consultasProdutos).toBe(1);
      expect(mapaEmVoo.size).toBe(0);
      expect(rejeicoesNaoTratadas).toEqual([]);
      for (const r of respostas) {
        expect(r.status).toBe(200);
        expect(r.headers.get("x-ikcous-mapa")).toBe("estatico");
      }
    } finally {
      vi.useRealTimers();
      process.off("unhandledRejection", ouvir);
    }
  });

  it("isolamento: 2 hosts simultâneos ou troca de supabaseUrl no mesmo host nunca compartilham promessa em voo", async () => {
    const hostA = "mapa-iso-a.exemplo";
    const hostB = "mapa-iso-b.exemplo";
    const origemA1 = origemDe("mapaisoa1");
    const origemA2 = origemDe("mapaisoa2");
    const origemB = origemDe("mapaisob");

    const soltadores = new Map<string, () => void>();
    const consultas: string[] = [];

    const criarRespControlada = (origem: string, id: string) => () => {
      consultas.push(origem);
      return new Promise<Response>((resolve) => {
        soltadores.set(origem, () => resolve(json([{ id }])));
      });
    };

    const fetchDuble = criarFetchBase([
      {
        host: hostA,
        nome: "Loja Iso A1",
        origem: origemA1,
        responderProdutos: criarRespControlada(origemA1, "id-a1"),
      },
      {
        host: hostA,
        nome: "Loja Iso A2",
        origem: origemA2,
        responderProdutos: criarRespControlada(origemA2, "id-a2"),
      },
      {
        host: hostB,
        nome: "Loja Iso B",
        origem: origemB,
        responderProdutos: criarRespControlada(origemB, "id-b"),
      },
    ]);

    const mapaEmVoo = new Map<string, Promise<readonly string[]>>();
    const cacheMapa = new Map<string, EntradaCacheMapa>();
    const pedirCom = (host: string, origem: string) =>
      atenderPorteiro(
        new Request(`https://${host}/sitemap.xml`),
        criarAmbienteProjeto(origem),
        {
          fetchImpl: fetchDuble,
          // Ficha isolada por chamada para simular a troca de supabaseUrl em voo.
          cache: new Map(),
          cacheMapa,
          mapaEmVoo,
          agora: () => 5_000_000,
        },
      );

    const pA1 = pedirCom(hostA, origemA1);
    const pA2 = pedirCom(hostA, origemA2);
    const pB = pedirCom(hostB, origemB);

    await esperarAte(() => soltadores.size === 3);
    expect(mapaEmVoo.size).toBe(3);
    expect([...mapaEmVoo.keys()].sort()).toEqual(
      [
        `${hostA}|${origemA1}`,
        `${hostA}|${origemA2}`,
        `${hostB}|${origemB}`,
      ].sort(),
    );

    for (const soltar of soltadores.values()) soltar();
    const [rA1, rA2, rB] = await Promise.all([pA1, pA2, pB]);

    expect(consultas).toHaveLength(3);
    expect(mapaEmVoo.size).toBe(0);
    expect(await rA1.text()).toContain("id=id-a1");
    expect(await rA2.text()).toContain("id=id-a2");
    expect(await rB.text()).toContain("id=id-b");
  });

  it("via middleware() real: 3 pedidos simultâneos a /sitemap.xml fazem 1 única consulta ao banco", async () => {
    const host = "mapa-mw-conc.exemplo";
    const origem = origemDe("mapamwconc");
    let consultasProdutos = 0;
    let soltarBanco: (() => void) | undefined;

    const fetchDuble = criarFetchBase([
      {
        host,
        nome: "Loja MW Conc",
        origem,
        responderProdutos: () => {
          consultasProdutos += 1;
          return new Promise<Response>((resolve) => {
            soltarBanco = () => resolve(json([{ id: "mw-prod-1" }]));
          });
        },
      },
    ]);

    const respostas = await comProcessEnv(ENV_FROTA, () =>
      comFetch(fetchDuble, async () => {
        // Aquece a ficha primeiro no cache do middleware.
        await middleware(new Request(`https://${host}/robots.txt`));
        const promessas = Array.from({ length: 3 }, () =>
          middleware(new Request(`https://${host}/sitemap.xml`)),
        );
        await esperarAte(() => soltarBanco !== undefined);
        soltarBanco!();
        return Promise.all(promessas);
      }),
    );

    expect(consultasProdutos).toBe(1);
    for (const r of respostas) {
      expect(r.status).toBe(200);
      expect(r.headers.get("x-ikcous-mapa")).toBe("completo");
      expect(await r.text()).toContain("id=mw-prod-1");
    }
  });
});
