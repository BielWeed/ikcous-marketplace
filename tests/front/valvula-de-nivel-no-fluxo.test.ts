// LOTE Q, tarefa Q8b (02/12/2026) — a válvula de nível LIGADA ao fluxo do
// porteiro, e nascendo DESLIGADA. As peças puras (Q8a) têm o próprio teste
// (`valvula-de-nivel-pecas-puras.test.ts`); aqui se prova o FLUXO.
//
// O que a válvula faz: se o banco de uma loja está ATRÁS do nível que o código
// no ar exige (`nivel_do_banco()` < `src/hospedagem/nivel-exigido.json`), o
// porteiro responde 503 "em atualização" em vez de servir código novo contra
// banco velho. As regras que mandam em tudo, e que este arquivo prova:
//
//   1. DESLIGADA = ZERO MUDANÇA. Sem `IKCOUS_VALVULA_DE_NIVEL`, ou com a loja
//      fora da lista, o porteiro faz EXATAMENTE as mesmas chamadas de hoje e
//      devolve a mesma resposta, byte a byte. (Os testes desta seção passam
//      também no porteiro SEM a válvula: são a prova de "como hoje".)
//   2. ADORMECIDA nunca chama a RPC: o porteiro responde adormecida antes de
//      ler qualquer banco.
//   3. QUALQUER FALHA DE LEITURA = COMO HOJE. Timeout, rede, 4xx/5xx, RPC
//      ausente, JSON torto, valor fora do formato: a loja serve normalmente.
//      Só leitura LIMPA com banco < exigido fecha.
//   4. A leitura tem PRAZO de 1,5 s e corre em paralelo com as outras.
//
// ESTADO ASSUMIDO (dito em voz alta): a decisão "em atualização" é guardada
// por host por 60 s (mesmo molde de loja fora do ar); a ficha velha do host
// sai do cache junto; uma resolução boa apaga a decisão.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CACHE_EM_ATUALIZACAO_MS,
  CACHE_FRESCO_MS,
  atenderPorteiro,
  obterFichaValidada,
} from "@/hospedagem/porteiro";
import type {
  AmbientePorteiro,
  DependenciasPorteiro,
  EntradaCacheEmAtualizacao,
  EntradaCachePorteiro,
  ResolverLojaNaCaderneta,
} from "@/hospedagem/porteiro";
import middleware from "../../middleware";
import { NIVEL_EXIGIDO } from "../../src/hospedagem/nivel-exigido";

/** O `setTimeout` de verdade, capturado ANTES de qualquer `vi.useFakeTimers()`. */
const realSetTimeout = globalThis.setTimeout;

const EXIGIDO: number = NIVEL_EXIGIDO;
const REF = "abcdefghijklmnopqrst";
const OUTRO_REF = "tsrqponmlkjihgfedcba";
const ORIGEM = `https://${REF}.supabase.co`;
const HOST = "loja-a.exemplo";
const CHAVE = "sb_publishable_a";

const HTML_ASSADO = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<title>Loja Fixture | Lugar Nenhum</title>
<style id="dynamic-branding-style">:root {--primary-color:#000000;}</style>
</head>
<body><div>Loja Fixture</div></body>
</html>`;

function linhaDaIdentidade(nome: string, origin: string) {
  const hash = "a".repeat(64);
  const asset = (arquivo: string, largura: number, altura: number) => ({
    path: `v1/${hash}/${arquivo}.png`,
    sha256: hash,
    media_type: "image/png",
    bytes: 100,
    width: largura,
    height: altura,
  });
  const header = asset("header", 64, 64);
  return {
    store_name: nome,
    store_city: null,
    store_state: null,
    logo_url: `${origin}/storage/v1/object/public/branding/${header.path}`,
    primary_color: "#111111",
    secondary_color: "#654321",
    accent_color: "#ABCDEF",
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

/** O que a RPC `nivel_do_banco` devolve neste teste. `corpo` é o texto cru da
 * resposta (o PostgREST devolve o escalar como JSON). */
type RespostaDaRpc =
  | { readonly corpo: string; readonly status?: number }
  | { readonly lanca: Error }
  | { readonly pendura: true };

interface Banco {
  readonly dominioPublico?: string;
  rpc: RespostaDaRpc;
  /** Corpo do `select=whatsapp_number` (ou `null` = a leitura falha). */
  whatsapp: unknown;
}

const NIVEL = (n: number): RespostaDaRpc => ({ corpo: JSON.stringify(n) });

function novoBanco(sobre: Partial<Banco> = {}): Banco {
  return {
    dominioPublico: HOST,
    rpc: NIVEL(EXIGIDO),
    whatsapp: "(11) 91234-5678",
    ...sobre,
  };
}

interface Dubles {
  readonly fetchImpl: typeof fetch;
  readonly chamadas: Array<{
    readonly caminho: string;
    readonly metodo: string;
    readonly select: string | null;
    readonly cabecalhos: Headers;
    readonly corpo: string;
  }>;
  readonly rpcs: () => number;
  readonly contatos: () => number;
}

/** O `fetch` dublê da loja: grava CADA chamada (caminho, método, cabeçalhos). */
function dubles(banco: Banco): Dubles {
  const chamadas: Dubles["chamadas"] = [];
  const fetchImpl = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    chamadas.push({
      caminho: url.pathname,
      metodo: init?.method ?? "GET",
      select: url.searchParams.get("select"),
      cabecalhos: new Headers(init?.headers),
      corpo: typeof init?.body === "string" ? init.body : "",
    });
    if (url.pathname === "/index.html")
      return new Response(HTML_ASSADO, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    if (url.pathname === "/rest/v1/rpc/nivel_do_banco") {
      const r = banco.rpc;
      if ("lanca" in r) throw r.lanca;
      if ("pendura" in r)
        return new Promise<Response>(() => {
          /* nunca resolve, e ignora o sinal */
        });
      return new Response(r.corpo, {
        status: r.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === "/rest/v1/v_store_config") {
      const select = url.searchParams.get("select") ?? "";
      if (select === "whatsapp_number") {
        if (banco.whatsapp === null)
          return new Response("erro", { status: 500 });
        return new Response(
          JSON.stringify([{ whatsapp_number: banco.whatsapp }]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const configuracao = select.includes("dominio_publico");
      return new Response(
        JSON.stringify([
          configuracao
            ? {
                dominio_publico: banco.dominioPublico ?? null,
                mp_public_key: null,
                vapid_public_key: null,
                pagamento_online: false,
                manutencao: false,
              }
            : linhaDaIdentidade("Loja A", url.origin),
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`URL não mapeada no dublê: ${url.toString()}`);
  }) as typeof fetch;
  return {
    fetchImpl,
    chamadas,
    rpcs: () =>
      chamadas.filter((c) => c.caminho === "/rest/v1/rpc/nivel_do_banco")
        .length,
    contatos: () =>
      chamadas.filter((c) => c.select === "whatsapp_number").length,
  };
}

const LIGADA: AmbientePorteiro = {
  VITE_SUPABASE_URL: ORIGEM,
  VITE_SUPABASE_PUBLISHABLE_KEY: CHAVE,
  IKCOUS_VALVULA_DE_NIVEL: REF,
};
const SEM_INTERRUPTOR: AmbientePorteiro = {
  VITE_SUPABASE_URL: ORIGEM,
  VITE_SUPABASE_PUBLISHABLE_KEY: CHAVE,
};
const comInterruptor = (valor: string): AmbientePorteiro => ({
  ...SEM_INTERRUPTOR,
  IKCOUS_VALVULA_DE_NIVEL: valor,
});

interface Maos {
  readonly cache: Map<string, EntradaCachePorteiro>;
  readonly cacheEmAtualizacao: Map<string, EntradaCacheEmAtualizacao>;
  relogio: number;
}

function maos(): Maos {
  return {
    cache: new Map(),
    cacheEmAtualizacao: new Map(),
    relogio: 1_000_000,
  };
}

function deps(
  d: Dubles,
  m: Maos,
  extra: Partial<DependenciasPorteiro> = {},
): DependenciasPorteiro {
  return {
    fetchImpl: d.fetchImpl,
    cache: m.cache,
    cacheEmAtualizacao: m.cacheEmAtualizacao,
    agora: () => m.relogio,
    ...extra,
  };
}

const pedido = (caminho = "/", host = HOST, init: RequestInit = {}) =>
  new Request(`https://${host}${caminho}`, init);

/** A resposta inteira como texto: status, cabeçalhos ordenados e corpo. É o
 * "byte a byte" da comparação desligada x hoje. */
async function aResposta(r: Response): Promise<string> {
  const cabecalhos = [...r.headers.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  return JSON.stringify({
    status: r.status,
    cabecalhos,
    corpo: await r.text(),
  });
}

/** Espera em tempo REAL (o relógio falso, se ligado, fica parado): o trabalho
 * de `Response`/stream que sobra além dos temporizadores falsos não é do relógio. */
const esperaReal = (ms: number) =>
  new Promise<void>((r) => realSetTimeout(r, ms));
async function esperarAte(condicao: () => boolean, tentativas = 400) {
  for (let i = 0; i < tentativas && !condicao(); i++) await esperaReal(5);
}

/** `fetch` que atrasa SÓ a RPC do nível por `ms` (no relógio falso) e depois
 * responde pelo dublê. As outras leituras da loja não esperam. */
function comRpcLenta(base: Dubles, ms: number): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/rpc/nivel_do_banco"))
      await new Promise((r) => setTimeout(r, ms));
    return base.fetchImpl(input, init);
  }) as typeof fetch;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ─── 1. DESLIGADA: zero mudança ─────────────────────────────────────────────

describe("válvula DESLIGADA: o mesmo número de chamadas e a mesma resposta de hoje", () => {
  // A conta de hoje, escrita à mão: UMA leitura de identidade, UMA da
  // configuração pública e UM `/index.html`. Nenhuma outra.
  const CAMINHOS_DE_HOJE = [
    "/index.html",
    "/rest/v1/v_store_config",
    "/rest/v1/v_store_config",
  ];

  const desligadas: ReadonlyArray<readonly [string, AmbientePorteiro]> = [
    ["interruptor ausente", SEM_INTERRUPTOR],
    ["interruptor vazio", comInterruptor("")],
    ["só espaços e vírgulas", comInterruptor(" , , ")],
    ["lista com OUTRA loja", comInterruptor(OUTRO_REF)],
    ["ref com maiúscula (malformado)", comInterruptor(REF.toUpperCase())],
    ["valor 'todas' (não existe)", comInterruptor("todas")],
    ["valor '*'", comInterruptor("*")],
    ["valor '1'", comInterruptor("1")],
    ["prefixo do ref", comInterruptor(REF.slice(0, 19))],
    ["ref com sufixo", comInterruptor(`${REF}x`)],
  ];

  it.each(desligadas)(
    "%s: nenhuma chamada à RPC, mesmas chamadas, 200 normal",
    async (_nome, ambiente) => {
      const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1_000_000) }));
      const resp = await atenderPorteiro(pedido(), ambiente, deps(d, maos()));
      expect(resp.status).toBe(200);
      expect(resp.headers.get("x-ikcous-porteiro")).toBe("ok");
      expect(d.rpcs()).toBe(0);
      expect(d.contatos()).toBe(0);
      expect(d.chamadas.map((c) => c.caminho).sort()).toEqual(
        [...CAMINHOS_DE_HOJE].sort(),
      );
    },
  );

  it("a resposta desligada é BYTE A BYTE a mesma com o banco em dia e com o banco atrás", async () => {
    const emDia = dubles(novoBanco({ rpc: NIVEL(EXIGIDO) }));
    const atras = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1_000_000) }));
    const semRpc = dubles(
      novoBanco({ rpc: { lanca: new Error("não existe") } }),
    );
    const a = await aResposta(
      await atenderPorteiro(pedido(), SEM_INTERRUPTOR, deps(emDia, maos())),
    );
    const b = await aResposta(
      await atenderPorteiro(pedido(), SEM_INTERRUPTOR, deps(atras, maos())),
    );
    const c = await aResposta(
      await atenderPorteiro(
        pedido(),
        comInterruptor(OUTRO_REF),
        deps(semRpc, maos()),
      ),
    );
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(JSON.parse(a).status).toBe(200);
  });

  it("desligada não cria entrada no cache da decisão", async () => {
    const m = maos();
    await atenderPorteiro(
      pedido(),
      SEM_INTERRUPTOR,
      deps(dubles(novoBanco()), m),
    );
    expect(m.cacheEmAtualizacao.size).toBe(0);
  });
});

// ─── 2. LIGADA, banco em dia ────────────────────────────────────────────────

describe("válvula LIGADA, banco em dia: a loja serve como sempre", () => {
  it.each([
    ["IGUAL ao exigido (fronteira)", EXIGIDO],
    ["1 acima do exigido", EXIGIDO + 1],
    ["bem adiantado", 20271231235959],
  ])(
    "%s: 200, UMA chamada à RPC, resposta igual à desligada",
    async (_n, nivel) => {
      const base = dubles(novoBanco());
      const esperada = await aResposta(
        await atenderPorteiro(pedido(), SEM_INTERRUPTOR, deps(base, maos())),
      );
      const d = dubles(novoBanco({ rpc: NIVEL(nivel) }));
      const resp = await atenderPorteiro(pedido(), LIGADA, deps(d, maos()));
      expect(resp.status).toBe(200);
      expect(d.rpcs()).toBe(1);
      expect(d.contatos()).toBe(0);
      expect(await aResposta(resp)).toBe(esperada);
    },
  );

  it("a RPC é um POST sem argumentos, com a chave PÚBLICA da loja, sem cookie e sem redirecionar", async () => {
    const d = dubles(novoBanco());
    const chamadas: RequestInit[] = [];
    const espiao = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/rpc/nivel_do_banco"))
        chamadas.push(init ?? {});
      return d.fetchImpl(input, init);
    }) as typeof fetch;
    await atenderPorteiro(pedido(), LIGADA, {
      fetchImpl: espiao,
      cache: new Map(),
    });
    expect(chamadas).toHaveLength(1);
    const init = chamadas[0] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
    expect(init.redirect).toBe("error");
    expect(init.credentials).toBe("omit");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const h = new Headers(init.headers);
    expect(h.get("apikey")).toBe(CHAVE);
    expect(h.get("authorization")).toBeNull();
    expect(h.get("content-type")).toBe("application/json");
    const chamada = d.chamadas.find((c) =>
      c.caminho.endsWith("nivel_do_banco"),
    );
    expect(chamada?.caminho).toBe("/rest/v1/rpc/nivel_do_banco");
  });

  it("a lista aceita vários refs, separados por vírgula e/ou espaço", async () => {
    for (const valor of [
      `${OUTRO_REF},${REF}`,
      `${OUTRO_REF} ${REF}`,
      ` ${OUTRO_REF} , ${REF} `,
      `${REF}\n${OUTRO_REF}`,
    ]) {
      const d = dubles(novoBanco());
      await atenderPorteiro(pedido(), comInterruptor(valor), deps(d, maos()));
      expect(d.rpcs(), valor).toBe(1);
    }
  });

  it("só vale para o ref da CONEXÃO: endereço que não é de projeto Supabase fica desligado", async () => {
    for (const url of [
      "http://127.0.0.1:54321",
      `https://${REF}.exemplo.com`,
      `https://${REF}.supabase.co.exemplo.com`,
    ]) {
      const d = dubles(novoBanco());
      // O dublê responde por `pathname`, então qualquer origem serve.
      await atenderPorteiro(
        pedido(),
        { ...LIGADA, VITE_SUPABASE_URL: url },
        deps(d, maos()),
      );
      expect(d.rpcs(), url).toBe(0);
    }
  });
});

// ─── 3. LIGADA, banco atrás: a página "em atualização" ──────────────────────

describe("válvula LIGADA, banco ATRÁS: 503 em atualização", () => {
  it.each([
    ["1 abaixo do exigido", EXIGIDO - 1],
    ["uma migration atrás", EXIGIDO - 1_000_000],
    ["muito atrás", 20260101000000],
  ])(
    "%s: 503, motivo e cabeçalhos exatos, sem tocar o resto da loja",
    async (_n, nivel) => {
      const m = maos();
      const d = dubles(novoBanco({ rpc: NIVEL(nivel) }));
      const contarEntrada = vi.fn();
      const resp = await atenderPorteiro(
        pedido("/", HOST, {
          headers: {
            "sec-fetch-dest": "document",
            "sec-fetch-mode": "navigate",
          },
        }),
        LIGADA,
        deps(d, m, { contarEntrada }),
      );
      expect(resp.status).toBe(503);
      expect(resp.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
      expect(resp.headers.get("retry-after")).toBe("30");
      expect(resp.headers.get("cache-control")).toBe("no-store");
      expect(resp.headers.get("content-type")).toBe("text/html; charset=utf-8");
      // Decisão 4: a convenção que todo 503 do porteiro já segue.
      expect(resp.headers.get("x-ikcous-caderneta")).toBe("ausente");
      expect(resp.headers.get("x-ikcous-caderneta-versao")).toBeNull();
      const html = await resp.text();
      expect(html).toContain("Loja em atualização, volta em instantes.");
      expect(html).not.toContain("<script");
      expect(html).not.toContain("supabase.co");
      expect(html).not.toContain(REF);
      expect(html).not.toContain("Loja A");
      // Nada da loja sai: o documento não é montado e a visita não conta.
      expect(d.chamadas.some((c) => c.caminho === "/index.html")).toBe(false);
      expect(contarEntrada).not.toHaveBeenCalled();
      expect(d.rpcs()).toBe(1);
    },
  );

  it("o contato é o whatsapp_number da loja: vira link e aparece escapado", async () => {
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    const html = await (
      await atenderPorteiro(pedido(), LIGADA, deps(d, maos()))
    ).text();
    expect(html).toContain("(11) 91234-5678");
    expect(html).toContain('href="https://wa.me/5511912345678"');
    // UMA leitura do contato, só porque a loja fechou, e só a coluna que importa.
    expect(d.contatos()).toBe(1);
    expect(
      d.chamadas.filter((c) => c.select === "whatsapp_number"),
    ).toHaveLength(1);
  });

  it("o contato é texto da lojista: <script> e aspas saem ESCAPADOS, nunca como marcação", async () => {
    const d = dubles(
      novoBanco({
        rpc: NIVEL(EXIGIDO - 1),
        whatsapp: `<script>alert("x")</script>&"'`,
      }),
    );
    const html = await (
      await atenderPorteiro(pedido(), LIGADA, deps(d, maos()))
    ).text();
    expect(html).not.toContain("<script");
    expect(html).not.toContain("</script");
    expect(html).not.toContain('alert("x")');
    expect(html).toContain("&lt;script&gt;");
  });

  it.each([
    ["a leitura do contato falha (500)", null],
    ["contato vazio", ""],
    ["contato só espaços", "   "],
    ["contato nulo", null],
    ["contato de outro tipo", 5511912345678],
    ["contato objeto", { a: 1 }],
  ])("%s: a página sai igual, sem contato e SEM erro", async (_n, whatsapp) => {
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1), whatsapp }));
    const resp = await atenderPorteiro(pedido(), LIGADA, deps(d, maos()));
    expect(resp.status).toBe(503);
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    const html = await resp.text();
    expect(html).toContain("Tente de novo em alguns minutos.");
    expect(html).not.toContain("wa.me");
  });

  it("vale para o documento, /identidade.json, manifest, robots, sitemap, rota interna e HEAD", async () => {
    for (const [caminho, metodo] of [
      ["/", "GET"],
      ["/identidade.json", "GET"],
      ["/manifest.webmanifest", "GET"],
      ["/robots.txt", "GET"],
      ["/sitemap.xml", "GET"],
      ["/produto/123", "GET"],
      ["/", "HEAD"],
    ] as const) {
      const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
      const resp = await atenderPorteiro(
        pedido(caminho, HOST, { method: metodo }),
        LIGADA,
        deps(d, maos()),
      );
      expect(resp.status, caminho).toBe(503);
      expect(resp.headers.get("x-ikcous-porteiro"), caminho).toBe(
        "em-atualizacao",
      );
    }
  });

  it("outro método (POST) segue passando direto, sem ler banco nenhum", async () => {
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    const resp = await atenderPorteiro(
      pedido("/", HOST, { method: "POST" }),
      LIGADA,
      deps(d, maos()),
    );
    expect(resp.headers.get("x-middleware-next")).toBe("1");
    expect(d.chamadas).toHaveLength(0);
  });

  it("a marca de versão da caderneta antiga acompanha o 503 (mesma regra de toda recusa)", async () => {
    const resolverNaCaderneta: ResolverLojaNaCaderneta = async () => ({
      tipo: "hit",
      conexao: {
        supabaseUrl: ORIGEM,
        publishableKey: CHAVE,
        origem: "caderneta",
      },
      versao: 1,
    });
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    const resp = await atenderPorteiro(
      pedido(),
      {
        IKCOUS_FROTA_URL: "https://principal.supabase.co",
        IKCOUS_FROTA_APIKEY: "sb_publishable_principal",
        IKCOUS_FROTA_CHAVE: "segredo-de-teste",
        IKCOUS_VALVULA_DE_NIVEL: REF,
      },
      deps(d, maos(), { resolverNaCaderneta }),
    );
    expect(resp.status).toBe(503);
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(resp.headers.get("x-ikcous-caderneta")).toBe("hit");
    expect(resp.headers.get("x-ikcous-caderneta-versao")).toBe("1");
  });

  it("o robô de prévia (obterFichaValidada) recebe a MESMA recusa, não o catálogo", async () => {
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    const r = await obterFichaValidada(
      pedido("/product-detail?id=1"),
      LIGADA,
      deps(d, maos()),
    );
    expect(r.tipo).toBe("manutencao");
    if (r.tipo !== "manutencao") return;
    expect(r.resposta.status).toBe(503);
    expect(r.resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
  });
});

// ─── 4. ADORMECIDA/ENCERRADA nunca chamam a RPC ─────────────────────────────

describe("loja ADORMECIDA ou ENCERRADA: a RPC nunca é chamada (nem nenhum fetch)", () => {
  it.each(["adormecida", "encerrada"] as const)("%s", async (estado) => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("o porteiro pediu à rede numa loja fora do ar");
    });
    const resolverNaCaderneta: ResolverLojaNaCaderneta = async () => ({
      tipo: "fora-do-ar",
      estado,
      ref: REF,
      nome: "Loja Bela",
    });
    const resp = await atenderPorteiro(
      pedido(),
      {
        IKCOUS_FROTA_URL: "https://principal.supabase.co",
        IKCOUS_FROTA_APIKEY: "sb_publishable_principal",
        IKCOUS_FROTA_CHAVE: "segredo-de-teste",
        IKCOUS_VALVULA_DE_NIVEL: REF,
      },
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        cache: new Map(),
        resolverNaCaderneta,
      },
    );
    expect(resp.headers.get("x-ikcous-porteiro")).toBe(estado);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// ─── 5. QUALQUER FALHA DE LEITURA = COMO HOJE ───────────────────────────────

describe("falha de leitura NUNCA fecha a loja: serve como hoje", () => {
  const falhas: ReadonlyArray<readonly [string, RespostaDaRpc]> = [
    [
      "RPC inexistente (404 do PostgREST)",
      { corpo: '{"code":"PGRST202"}', status: 404 },
    ],
    ["RPC sem permissão (401)", { corpo: '{"message":"no"}', status: 401 }],
    ["RPC sem permissão (403)", { corpo: "{}", status: 403 }],
    ["erro do banco (500)", { corpo: "erro", status: 500 }],
    ["indisponível (503)", { corpo: "", status: 503 }],
    ["redirecionamento (302)", { corpo: "", status: 302 }],
    ["rede cai (fetch lança)", { lanca: new TypeError("fetch failed") }],
    ["JSON torto", { corpo: "{nao é json" }],
    ["corpo vazio", { corpo: "" }],
    ["null (ledger sem linha nenhuma)", { corpo: "null" }],
    ["texto qualquer", { corpo: '"abc"' }],
    [
      "texto com o formato certo mas lixo junto",
      { corpo: '"20261692000000abc"' },
    ],
    ["texto em notação científica", { corpo: '"2.0261692e13"' }],
    ["texto com espaços", { corpo: '" 20261692000000 "' }],
    ["texto vazio", { corpo: '""' }],
    ["número em notação científica enorme", { corpo: "1e400" }],
    ["número além de 2^53", { corpo: "99999999999999999999" }],
    ["número com fração", { corpo: "20261692000000.5" }],
    ["número negativo", { corpo: "-20261692000000" }],
    ["zero", { corpo: "0" }],
    ["13 dígitos", { corpo: "2026169200000" }],
    ["15 dígitos", { corpo: "202616920000000" }],
    ["booleano", { corpo: "true" }],
    ["lista com o número", { corpo: "[20261692000000]" }],
    ["objeto com o número", { corpo: '{"nivel_do_banco":20261692000000}' }],
    [
      "corpo gigante (passa do teto de leitura)",
      { corpo: `"${"9".repeat(5000)}"` },
    ],
  ];

  it.each(falhas)("%s: 200, loja normal, nada guardado", async (_n, rpc) => {
    const m = maos();
    const d = dubles(novoBanco({ rpc }));
    const esperada = await aResposta(
      await atenderPorteiro(
        pedido(),
        SEM_INTERRUPTOR,
        deps(dubles(novoBanco()), maos()),
      ),
    );
    const resp = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(resp.status).toBe(200);
    expect(d.rpcs()).toBe(1);
    expect(d.contatos()).toBe(0);
    expect(await aResposta(resp)).toBe(esperada);
    expect(m.cacheEmAtualizacao.size).toBe(0);
    expect(m.cache.get(HOST)).toBeDefined();
  });

  it("um número de 14 dígitos escrito como texto É lido (mesmo valor, outro formato)", async () => {
    const d = dubles(novoBanco({ rpc: { corpo: `"${EXIGIDO - 1}"` } }));
    const resp = await atenderPorteiro(pedido(), LIGADA, deps(d, maos()));
    expect(resp.status).toBe(503);
  });

  it("PRAZO de 1,5 s: a RPC que pendura (e ignora o sinal) é abandonada e a loja serve", async () => {
    vi.useFakeTimers();
    const d = dubles(novoBanco({ rpc: { pendura: true } }));
    let terminou = false;
    const promessa = atenderPorteiro(pedido(), LIGADA, deps(d, maos())).then(
      (r) => {
        terminou = true;
        return r;
      },
    );
    await vi.advanceTimersByTimeAsync(1_499);
    expect(terminou).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const resp = await promessa;
    expect(resp.status).toBe(200);
    expect(d.rpcs()).toBe(1);
  });

  it.each([
    [
      "1.000 ms: dentro do prazo, vale e o banco atrás FECHA a loja",
      1_000,
      503,
    ],
    ["1.499 ms: ainda dentro do prazo, fecha", 1_499, 503],
    [
      "1.600 ms: passou do prazo, a leitura é abandonada e a loja serve como hoje",
      1_600,
      200,
    ],
  ])(
    "o prazo é de 1,5 s EM NÚMEROS: a RPC (banco atrás) que responde em %s",
    async (_n, demoraMs, esperado) => {
      vi.useFakeTimers();
      const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
      let resposta: Response | undefined;
      const promessa = atenderPorteiro(pedido(), LIGADA, {
        fetchImpl: comRpcLenta(d, demoraMs),
        cache: new Map(),
      }).then((r) => {
        resposta = r;
        return r;
      });
      await vi.advanceTimersByTimeAsync(demoraMs);
      await esperarAte(() => resposta !== undefined);
      expect(resposta, "a resposta saiu").toBeDefined();
      expect((await promessa).status).toBe(esperado);
      expect(d.rpcs()).toBe(1);
      if (esperado === 503)
        expect((await promessa).headers.get("x-ikcous-porteiro")).toBe(
          "em-atualizacao",
        );
    },
  );

  it("passado o prazo, o SINAL entregue à RPC é ABORTADO (nada fica pendurado na rede)", async () => {
    vi.useFakeTimers();
    const base = dubles(novoBanco());
    let sinal: AbortSignal | undefined;
    const espiao = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/rpc/nivel_do_banco")) {
        sinal = init?.signal ?? undefined;
        return new Promise<Response>(() => {
          /* pendura, e ignora o sinal */
        });
      }
      return base.fetchImpl(input, init);
    }) as typeof fetch;
    let resposta: Response | undefined;
    const promessa = atenderPorteiro(pedido(), LIGADA, {
      fetchImpl: espiao,
      cache: new Map(),
    }).then((r) => {
      resposta = r;
      return r;
    });
    await esperarAte(() => sinal !== undefined);
    expect(sinal, "a RPC recebeu um sinal").toBeInstanceOf(AbortSignal);
    await vi.advanceTimersByTimeAsync(1_499);
    expect(sinal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(sinal?.aborted).toBe(true);
    await esperarAte(() => resposta !== undefined);
    expect((await promessa).status).toBe(200);
  });

  it("teto de 1 KiB na resposta da RPC: um número válido seguido de espaços que passam disso é ILEGÍVEL (a loja serve); até 1.024 bytes ainda é lido", async () => {
    const NUMERO = String(EXIGIDO - 1); // 14 dígitos, banco 1 atrás: fecharia
    expect(NUMERO).toHaveLength(14);
    for (const [espacos, esperado] of [
      [500, 503], // bem abaixo do teto: o número é lido
      [1_010, 503], // 14 + 1.010 = 1.024 bytes: o teto é "passar de" 1.024
      [1_011, 200], // 1.025 bytes: passou, ilegível, serve como hoje
      [2_000, 200],
    ] as const) {
      const d = dubles(
        novoBanco({ rpc: { corpo: `${NUMERO}${" ".repeat(espacos)}` } }),
      );
      const resp = await atenderPorteiro(pedido(), LIGADA, deps(d, maos()));
      expect(resp.status, `${espacos} espaços`).toBe(esperado);
    }
  });

  it("a leitura do contato (só quando fecha) é GET da coluna certa, linha 1, com a chave PÚBLICA, sem cookie, sem redirecionar e com sinal", async () => {
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    const lidas: Array<{ url: string; init: RequestInit }> = [];
    const espiao = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("select=whatsapp_number"))
        lidas.push({ url: String(input), init: init ?? {} });
      return d.fetchImpl(input, init);
    }) as typeof fetch;
    const resp = await atenderPorteiro(pedido(), LIGADA, {
      fetchImpl: espiao,
      cache: new Map(),
    });
    expect(resp.status).toBe(503);
    expect(lidas).toHaveLength(1);
    const { url, init } = lidas[0] as { url: string; init: RequestInit };
    const u = new URL(url);
    expect(u.origin).toBe(ORIGEM);
    expect(u.pathname).toBe("/rest/v1/v_store_config");
    expect(u.searchParams.get("select")).toBe("whatsapp_number");
    expect(u.searchParams.get("id")).toBe("eq.1");
    expect(u.searchParams.get("limit")).toBe("2");
    expect(init.method ?? "GET").toBe("GET");
    expect(init.redirect).toBe("error");
    expect(init.credentials).toBe("omit");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const h = new Headers(init.headers);
    expect(h.get("apikey")).toBe(CHAVE);
    expect(h.get("authorization")).toBeNull();
  });

  it("com chave anon-jwt legada, tanto a RPC nivel_do_banco quanto a leitura do contato enviam Authorization Bearer", async () => {
    const anonJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(
      JSON.stringify({ role: "anon" }),
    ).toString("base64url")}.assinatura`;
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    const cabecalhosRpc: Headers[] = [];
    const cabecalhosContato: Headers[] = [];
    const espiao = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/rpc/nivel_do_banco"))
        cabecalhosRpc.push(new Headers(init?.headers));
      if (url.includes("select=whatsapp_number"))
        cabecalhosContato.push(new Headers(init?.headers));
      return d.fetchImpl(input, init);
    }) as typeof fetch;
    const resp = await atenderPorteiro(
      pedido(),
      {
        VITE_SUPABASE_URL: ORIGEM,
        VITE_SUPABASE_ANON_KEY: anonJwt,
        IKCOUS_VALVULA_DE_NIVEL: REF,
      },
      { fetchImpl: espiao, cache: new Map() },
    );
    expect(resp.status).toBe(503);
    expect(cabecalhosRpc).toHaveLength(1);
    expect(cabecalhosRpc[0].get("apikey")).toBe(anonJwt);
    expect(cabecalhosRpc[0].get("authorization")).toBe(`Bearer ${anonJwt}`);
    expect(cabecalhosContato).toHaveLength(1);
    expect(cabecalhosContato[0].get("apikey")).toBe(anonJwt);
    expect(cabecalhosContato[0].get("authorization")).toBe(`Bearer ${anonJwt}`);
  });

  it("a RPC corre EM PARALELO com as leituras da loja: não soma tempo a elas", async () => {
    // As duas leituras da loja levam 1 s; a RPC leva 1 s. Em paralelo a
    // resposta sai em ~1 s; em série sairia em ~2 s.
    //
    // ESTABILIDADE: o que sobra além dos temporizadores falsos é trabalho REAL
    // (corpo de `Response`, etc.) de duração que o relógio falso não controla.
    // Uma margem fixa de 10 ms falsos falhava em ~15% das execuções, e contar
    // "cessões do laço" ainda falhava em ~1 de 600. Por isso a espera por esse
    // trabalho é em TEMPO REAL (`esperaReal`), com teto folgado, e o relógio
    // falso só anda os 1.000 ms que o teste quer provar.
    const esperaReal = (ms: number) =>
      new Promise<void>((r) => realSetTimeout(r, ms));
    vi.useFakeTimers();
    const base = dubles(novoBanco({ rpc: NIVEL(EXIGIDO) }));
    let emVoo = 0;
    const lento = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/rest/v1/")) {
        emVoo++;
        await new Promise((r) => setTimeout(r, 1_000));
      }
      return base.fetchImpl(input, init);
    }) as typeof fetch;
    let terminou = false;
    const promessa = atenderPorteiro(pedido(), LIGADA, {
      fetchImpl: lento,
      cache: new Map(),
    }).then((r) => {
      terminou = true;
      return r;
    });
    // Relógio falso PARADO: as 3 leituras (identidade, configuração, RPC) têm
    // de estar no ar JUNTAS. Em série, a RPC só começaria depois de 1 s.
    for (let i = 0; i < 400 && emVoo < 3; i++) await esperaReal(5);
    expect(emVoo).toBe(3);
    await vi.advanceTimersByTimeAsync(1_000);
    // O `/index.html` não passa por `/rest/v1/`: depois de 1 s tudo já leu.
    for (let i = 0; i < 400 && !terminou; i++) await esperaReal(5);
    expect(terminou).toBe(true);
    expect((await promessa).status).toBe(200);
  });

  it("falha da leitura do banco da loja continua sendo o que era (a RPC não a esconde nem a cria)", async () => {
    const d = dubles(novoBanco({ dominioPublico: "outra.exemplo" }));
    const resp = await atenderPorteiro(pedido(), LIGADA, deps(d, maos()));
    // Concordância (`discorda`): a válvula nunca a transforma em "em atualização".
    expect(resp.status).toBe(503);
    expect(resp.headers.get("x-ikcous-porteiro")).toBe("discorda");
  });
});

// ─── 6. A DECISÃO É GUARDADA 60 s, E A FICHA VELHA SAI ──────────────────────

describe("a decisão 'em atualização' vale 60 s por host e não deixa a ficha velha servir", () => {
  it("2º pedido dentro dos 60 s: mesma página, SEM ler de novo; passados os 60 s, lê de novo", async () => {
    const m = maos();
    const banco = novoBanco({ rpc: NIVEL(EXIGIDO - 1) });
    const d = dubles(banco);
    const r1 = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(r1.status).toBe(503);
    expect(d.rpcs()).toBe(1);
    const lidas = d.chamadas.length;
    m.relogio += CACHE_EM_ATUALIZACAO_MS - 1;
    const r2 = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(r2.status).toBe(503);
    expect(r2.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(d.chamadas).toHaveLength(lidas);
    // O prazo venceu: o banco já recebeu a migration, a loja VOLTA.
    banco.rpc = NIVEL(EXIGIDO);
    m.relogio += 1;
    const r3 = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(r3.status).toBe(200);
    expect(d.rpcs()).toBe(2);
    expect(m.cacheEmAtualizacao.size).toBe(0);
    expect(m.cache.get(HOST)).toBeDefined();
  });

  it("o prazo é 60 s EM NÚMEROS: 59.999 ms ainda vale, 60.000 ms lê de novo (nenhuma constante do código no relógio)", async () => {
    // Os testes acima andam o relógio com `CACHE_EM_ATUALIZACAO_MS`: qualquer
    // valor da constante os satisfaz. Este usa literais, para que mudar o
    // prazo (60 s -> 16 h, ou -> 1 s) seja visto.
    expect(CACHE_EM_ATUALIZACAO_MS).toBe(60_000);
    const m = maos();
    const banco = novoBanco({ rpc: NIVEL(EXIGIDO - 1) });
    const d = dubles(banco);
    expect((await atenderPorteiro(pedido(), LIGADA, deps(d, m))).status).toBe(
      503,
    );
    expect(d.rpcs()).toBe(1);
    banco.rpc = NIVEL(EXIGIDO);
    m.relogio += 59_999;
    const dentro = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(dentro.status).toBe(503);
    expect(dentro.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(d.rpcs()).toBe(1);
    m.relogio += 1;
    const fora = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(fora.status).toBe(200);
    expect(d.rpcs()).toBe(2);
  });

  it("depois de voltar, a loja serve da ficha fresca sem perguntar à RPC de novo", async () => {
    const m = maos();
    const banco = novoBanco({ rpc: NIVEL(EXIGIDO - 1) });
    const d = dubles(banco);
    await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    banco.rpc = NIVEL(EXIGIDO);
    m.relogio += CACHE_EM_ATUALIZACAO_MS;
    await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    const rpcs = d.rpcs();
    m.relogio += CACHE_FRESCO_MS - 1;
    const r = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(r.status).toBe(200);
    expect(d.rpcs()).toBe(rpcs);
  });

  it("loja que SERVIA e ficou para trás (release nova subiu o exigido): a ficha velha sai e fecha", async () => {
    const m = maos();
    const banco = novoBanco({ rpc: NIVEL(EXIGIDO) });
    const d = dubles(banco);
    expect((await atenderPorteiro(pedido(), LIGADA, deps(d, m))).status).toBe(
      200,
    );
    expect(m.cache.get(HOST)).toBeDefined();
    banco.rpc = NIVEL(EXIGIDO - 1);
    m.relogio += CACHE_FRESCO_MS;
    const r = await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    expect(r.status).toBe(503);
    expect(r.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(m.cache.has(HOST)).toBe(false);
  });

  it("e se o resto da resolução FALHAR depois, a ficha velha NÃO volta a servir código novo contra banco velho", async () => {
    const m = maos();
    const banco = novoBanco({ rpc: NIVEL(EXIGIDO) });
    const d = dubles(banco);
    await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    banco.rpc = NIVEL(EXIGIDO - 1);
    m.relogio += CACHE_FRESCO_MS;
    await atenderPorteiro(pedido(), LIGADA, deps(d, m));
    // A decisão expira; agora a leitura da loja cai.
    m.relogio += CACHE_EM_ATUALIZACAO_MS;
    const quebrado = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const r = await atenderPorteiro(pedido(), LIGADA, {
      fetchImpl: quebrado,
      cache: m.cache,
      cacheEmAtualizacao: m.cacheEmAtualizacao,
      agora: () => m.relogio,
    });
    expect(r.status).toBe(503);
    expect(r.headers.get("x-ikcous-porteiro")).toBe("banco-indisponivel");
  });

  it("stale-while-revalidate: a visita que já saiu com a ficha velha não é fechada, mas a PRÓXIMA é", async () => {
    const m = maos();
    const banco = novoBanco({ rpc: NIVEL(EXIGIDO) });
    const d = dubles(banco);
    const esperas: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>) => void esperas.push(p);
    await atenderPorteiro(pedido(), LIGADA, deps(d, m, { waitUntil }));
    banco.rpc = NIVEL(EXIGIDO - 1);
    m.relogio += CACHE_FRESCO_MS + 1;
    const visita = await atenderPorteiro(
      pedido(),
      LIGADA,
      deps(d, m, { waitUntil }),
    );
    expect(visita.status).toBe(200);
    await Promise.all(esperas);
    expect(m.cache.has(HOST)).toBe(false);
    const proxima = await atenderPorteiro(
      pedido(),
      LIGADA,
      deps(d, m, { waitUntil }),
    );
    expect(proxima.status).toBe(503);
    expect(proxima.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
  });

  it("stale-while-revalidate: a leitura que FALHA não fecha a loja nem apaga a ficha", async () => {
    const m = maos();
    const banco = novoBanco({ rpc: NIVEL(EXIGIDO) });
    const d = dubles(banco);
    const esperas: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>) => void esperas.push(p);
    await atenderPorteiro(pedido(), LIGADA, deps(d, m, { waitUntil }));
    banco.rpc = { corpo: "erro", status: 500 };
    m.relogio += CACHE_FRESCO_MS + 1;
    await atenderPorteiro(pedido(), LIGADA, deps(d, m, { waitUntil }));
    await Promise.all(esperas);
    expect(m.cacheEmAtualizacao.size).toBe(0);
    expect(m.cache.has(HOST)).toBe(true);
    const r = await atenderPorteiro(
      pedido(),
      LIGADA,
      deps(d, m, { waitUntil }),
    );
    expect(r.status).toBe(200);
  });

  it("a decisão é POR HOST: a loja ao lado, em dia, segue servindo", async () => {
    const m = maos();
    const atras = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    expect(
      (await atenderPorteiro(pedido(), LIGADA, deps(atras, m))).status,
    ).toBe(503);
    const outraOrigem = `https://${OUTRO_REF}.supabase.co`;
    const emDia = dubles(
      novoBanco({ dominioPublico: "loja-b.exemplo", rpc: NIVEL(EXIGIDO) }),
    );
    const r = await atenderPorteiro(
      pedido("/", "loja-b.exemplo"),
      {
        VITE_SUPABASE_URL: outraOrigem,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_b",
        IKCOUS_VALVULA_DE_NIVEL: `${REF} ${OUTRO_REF}`,
      },
      deps(emDia, m),
    );
    expect(r.status).toBe(200);
    expect(m.cacheEmAtualizacao.has(HOST)).toBe(true);
    expect(m.cacheEmAtualizacao.has("loja-b.exemplo")).toBe(false);
  });

  it("sem o mapa da decisão (chamada avulsa) cada pedido decide sozinho, sem estado escondido", async () => {
    const d = dubles(novoBanco({ rpc: NIVEL(EXIGIDO - 1) }));
    const dependencias = { fetchImpl: d.fetchImpl, cache: new Map() };
    expect((await atenderPorteiro(pedido(), LIGADA, dependencias)).status).toBe(
      503,
    );
    expect((await atenderPorteiro(pedido(), LIGADA, dependencias)).status).toBe(
      503,
    );
    expect(d.rpcs()).toBe(2);
  });
});

// ─── 7. PELO middleware.ts DE VERDADE ───────────────────────────────────────

describe("pelo middleware.ts: o mapa da decisão está ligado nos dois caminhos", () => {
  it("documento e robô de prévia compartilham a decisão e UMA leitura serve aos dois", async () => {
    const host = "loja-do-middleware.exemplo";
    const banco = novoBanco({ dominioPublico: host, rpc: NIVEL(EXIGIDO - 1) });
    const d = dubles(banco);
    vi.stubGlobal("fetch", d.fetchImpl);
    vi.stubEnv("VITE_SUPABASE_URL", ORIGEM);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", CHAVE);
    vi.stubEnv("IKCOUS_VALVULA_DE_NIVEL", REF);
    vi.stubEnv("IKCOUS_FROTA_URL", "");
    vi.stubEnv("IKCOUS_FROTA_APIKEY", "");
    vi.stubEnv("IKCOUS_FROTA_CHAVE", "");
    const doc = await middleware(new Request(`https://${host}/`));
    expect(doc.status).toBe(503);
    expect(doc.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    const robo = await middleware(
      new Request(`https://${host}/product-detail?id=1`, {
        headers: { "user-agent": "WhatsApp/2.23.20.0" },
      }),
    );
    expect(robo.status).toBe(503);
    expect(robo.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(d.rpcs()).toBe(1);
  });

  it("desligada pelo middleware: nenhuma chamada à RPC", async () => {
    const host = "loja-desligada-no-middleware.exemplo";
    const d = dubles(
      novoBanco({ dominioPublico: host, rpc: NIVEL(EXIGIDO - 1) }),
    );
    vi.stubGlobal("fetch", d.fetchImpl);
    vi.stubEnv("VITE_SUPABASE_URL", ORIGEM);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", CHAVE);
    vi.stubEnv("IKCOUS_VALVULA_DE_NIVEL", "");
    vi.stubEnv("IKCOUS_FROTA_URL", "");
    vi.stubEnv("IKCOUS_FROTA_APIKEY", "");
    vi.stubEnv("IKCOUS_FROTA_CHAVE", "");
    const doc = await middleware(new Request(`https://${host}/`));
    expect(doc.status).toBe(200);
    expect(d.rpcs()).toBe(0);
  });
});
