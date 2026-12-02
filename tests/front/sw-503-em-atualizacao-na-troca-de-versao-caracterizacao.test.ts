import { CAMINHO_DOCUMENTO_REGEX } from "@/hospedagem/porteiro";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `src/sw/sw.ts` — CARACTERIZAÇÃO (lote Q9b): a TROCA DE VERSÃO do app
 * instalado quando o porteiro responde 503 + `x-ikcous-porteiro:
 * em-atualizacao` (a válvula da Q8, ainda NÃO implementada).
 *
 * A TESE do sócio, posta à prova aqui com o ciclo completo no harness:
 *  (1) o app instalado segue abrindo a versão ANTIGA guardada enquanto o SW
 *      novo não ativa;
 *  (2) o `install` do SW novo busca `/` (`guardarPaginaInicialComFicha`,
 *      sw.ts ~376-396); com a válvula ligada volta 503 e a `/` NÃO é guardada
 *      — e o `install` NÃO falha por isso (assets e `/index.html` não passam
 *      pelo porteiro: o matcher do middleware os deixa de fora);
 *  (3) o `activate` (`purgarCachesAntigos`, ~500-529) apaga as páginas antigas
 *      mesmo sem a `/` nova ("a versão nova vale mesmo assim"); a navegação
 *      cai no ramo "sem página guardada" (~983-1035) e o 503 passa como veio.
 *
 * Os nomes dizem o resultado ("TESE CONFIRMADA" / "TESE REFUTADA"). Este
 * arquivo NÃO conserta nada: se o SW mudar, os testes caem de propósito.
 *
 * Harness: um único módulo do SW faz de SW novo (versão "2.0.0"); o cache
 * `app-cache-1.0.0` pré-carregado é o do SW velho. O Cache Storage GUARDA de
 * verdade (Maps) e `addAll`/`add` buscam pela `fetch` falsa, como o real —
 * por isso o que se prova é o que sobra em cada gaveta.
 */

type Listener = (event: unknown) => void;

const ORIGEM = "https://loja.exemplo.com";
const CACHE_VELHO = "app-cache-1.0.0";
const CACHE_NOVO = "app-cache-2.0.0";
const GAVETA_DE_FOTOS = "supabase-images-cache";
const CACHE_DA_FICHA = "ikcous-identidade";
const CORPO_EM_ATUALIZACAO = "<html>Estamos atualizando a loja</html>";
const FICHA = '<script id="ikcous-loja" type="application/json">{}</script>';
const APP_VELHO = `<html>${FICHA}app velho</html>`;
const PRODUTOS_VELHOS = `<html>${FICHA}produtos velhos</html>`;
const APP_NOVO = `<html>${FICHA}<script src="/assets/index-novo.js"></script>app novo</html>`;

const chave = (alvo: Request | string) =>
  new URL(typeof alvo === "string" ? alvo : alvo.url, ORIGEM).href;
const comTipo = (corpo: string, tipo: string, status = 200) =>
  new Response(corpo, { status, headers: { "content-type": tipo } });
const pagina = (corpo: string) => comTipo(corpo, "text/html; charset=utf-8");

function respostaEmAtualizacao(): Response {
  return new Response(CORPO_EM_ATUALIZACAO, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "retry-after": "60",
      "x-ikcous-porteiro": "em-atualizacao",
    },
  });
}

/** O servidor: o porteiro (com a válvula ligada ou não) atende documentos e a
 * ficha; assets, `/index.html` e `/offline.html` são estáticos, FORA do
 * matcher do middleware (ver o último teste), então respondem sempre. */
function criarServidor() {
  const estado = { valvulaLigada: true };
  const atender = async (entrada: RequestInfo | URL): Promise<Response> => {
    const url = new URL(
      typeof entrada === "string"
        ? entrada
        : entrada instanceof URL
          ? entrada.href
          : entrada.url,
      ORIGEM,
    );
    switch (url.pathname) {
      case "/index.html":
        return pagina("<html>casca crua sem ficha</html>");
      case "/assets/index-novo.js":
        return comTipo("console.log('novo')", "text/javascript");
      case "/assets/index-novo.css":
        return comTipo("b{}", "text/css");
      case "/":
      case "/produtos":
        return estado.valvulaLigada
          ? respostaEmAtualizacao()
          : pagina(APP_NOVO);
      case "/identidade.json":
        return estado.valvulaLigada
          ? respostaEmAtualizacao()
          : comTipo("{}", "application/json");
      default:
        return comTipo("nao achei", "text/plain", 404);
    }
  };
  return { estado, atender };
}

/** O aparelho de quem já usa o app da versão 1.0.0. */
function cacheStorageInicial(): Map<string, Map<string, Response>> {
  return new Map([
    [
      CACHE_VELHO,
      new Map([
        [`${ORIGEM}/`, pagina(APP_VELHO)],
        [`${ORIGEM}/produtos`, pagina(PRODUTOS_VELHOS)],
        [`${ORIGEM}/index.html`, pagina("<html>casca velha</html>")],
        [`${ORIGEM}/offline.html`, pagina("<html>sem internet</html>")],
        [
          `${ORIGEM}/assets/index-velho.js`,
          comTipo("console.log('velho')", "text/javascript"),
        ],
      ]),
    ],
    [GAVETA_DE_FOTOS, new Map()],
    [
      CACHE_DA_FICHA,
      new Map([
        [`${ORIGEM}/identidade.json`, comTipo("{}", "application/json")],
      ]),
    ],
  ]);
}

/** O que sobra de cada cache: só as chaves, em ordem. */
const retrato = (gavetas: Map<string, Map<string, Response>>) =>
  Object.fromEntries(
    [...gavetas].map(([nome, gaveta]) => [nome, [...gaveta.keys()].sort()]),
  );

const paginasDe = (gavetas: Map<string, Map<string, Response>>, nome: string) =>
  [...(gavetas.get(nome)?.keys() ?? [])].sort();

function montar() {
  const servidor = criarServidor();
  const listeners = new Map<string, Listener[]>();
  const gavetas = cacheStorageInicial();
  const gavetaDe = (nome: string) => {
    let gaveta = gavetas.get(nome);
    if (!gaveta) {
      gaveta = new Map();
      gavetas.set(nome, gaveta);
    }
    return gaveta;
  };
  const cacheDe = (nome: string) => {
    const gaveta = gavetaDe(nome);
    const adicionar = async (alvo: string) => {
      const resposta = await servidor.atender(alvo);
      if (!resposta.ok) throw new TypeError(`bad-response ${alvo}`);
      gaveta.set(chave(alvo), resposta);
    };
    return {
      match: async (alvo: Request | string) => gaveta.get(chave(alvo))?.clone(),
      put: async (alvo: Request | string, resposta: Response) => {
        gaveta.set(chave(alvo), resposta);
      },
      delete: async (alvo: Request | string) => gaveta.delete(chave(alvo)),
      keys: async () => [...gaveta.keys()].map((url) => new Request(url)),
      add: adicionar,
      addAll: async (urls: string[]) => {
        await Promise.all(urls.map(adicionar));
      },
    };
  };
  const manifesto = [
    { url: "/index.html", revision: null },
    { url: "/assets/index-novo.js", revision: null },
    { url: "/assets/index-novo.css", revision: null },
  ];
  vi.stubGlobal("__APP_VERSION__", "2.0.0");
  vi.stubGlobal("self", {
    location: { origin: ORIGEM },
    __WB_MANIFEST: manifesto,
    addEventListener(tipo: string, fn: Listener) {
      listeners.set(tipo, [...(listeners.get(tipo) ?? []), fn]);
    },
    clients: {
      claim: vi.fn().mockResolvedValue(undefined),
      matchAll: vi.fn(async () => []),
      get: vi.fn(async () => undefined),
    },
    registration: { waiting: null, installing: null },
    skipWaiting: vi.fn(),
  });
  vi.stubGlobal("caches", {
    match: async (alvo: Request | string, opcoes?: { cacheName?: string }) => {
      const ordem = opcoes?.cacheName
        ? [gavetas.get(opcoes.cacheName)]
        : [...gavetas.values()];
      for (const gaveta of ordem) {
        const achada = gaveta?.get(chave(alvo));
        if (achada) return achada.clone();
      }
      return undefined;
    },
    open: async (nome: string) => cacheDe(nome),
    keys: async () => [...gavetas.keys()],
    has: async (nome: string) => gavetas.has(nome),
    delete: async (nome: string) => gavetas.delete(nome),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn((entrada: RequestInfo | URL) => servidor.atender(entrada)),
  );
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage() {}
      close() {}
    },
  );
  return { listeners, gavetas, servidor };
}

/** Dispara o evento do ciclo de vida e devolve o que cada `waitUntil` fez. */
async function ciclo(listeners: Map<string, Listener[]>, tipo: string) {
  const esperas: Promise<unknown>[] = [];
  for (const fn of listeners.get(tipo) ?? [])
    fn({ waitUntil: (p: Promise<unknown>) => esperas.push(p) });
  return Promise.allSettled(esperas);
}

async function navegar(
  listeners: Map<string, Listener[]>,
  caminho: string,
): Promise<Response> {
  const request = new Request(`${ORIGEM}${caminho}`);
  Object.defineProperty(request, "mode", { value: "navigate" });
  const esperas: Promise<unknown>[] = [];
  const respondWith = vi.fn<(resposta: Promise<Response>) => void>();
  (listeners.get("fetch") ?? [])[0]({
    request,
    respondWith,
    waitUntil: (p: Promise<unknown>) => esperas.push(p),
  });
  const resposta = await respondWith.mock.calls[0][0];
  let vistas = 0;
  while (vistas < esperas.length) {
    const lote = esperas.slice(vistas);
    vistas = esperas.length;
    await Promise.all(lote);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return resposta;
}

async function pedirArquivo(
  listeners: Map<string, Listener[]>,
  caminho: string,
): Promise<Response> {
  const esperas: Promise<unknown>[] = [];
  const respondWith = vi.fn<(resposta: Promise<Response>) => void>();
  (listeners.get("fetch") ?? [])[0]({
    request: new Request(`${ORIGEM}${caminho}`),
    respondWith,
    waitUntil: (p: Promise<unknown>) => esperas.push(p),
  });
  const resposta = await respondWith.mock.calls[0][0];
  await Promise.all(esperas);
  return resposta;
}

describe("sw.ts — troca de versão com a válvula 503 em-atualizacao ligada (caracterização, lote Q9b)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("passo 2 — o `install` do SW novo NÃO falha com o 503 na `/`: termina bem, guarda assets e casca, e NÃO guarda a `/`", async () => {
    const { listeners, gavetas } = montar();
    await import("@/sw/sw");

    const resultados = await ciclo(listeners, "install");

    // Nenhum `waitUntil` do install rejeitou: o SW novo não é descartado.
    expect(resultados.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    // O app novo (assets + casca crua) chegou inteiro: não passa pelo porteiro.
    expect(paginasDe(gavetas, CACHE_NOVO)).toEqual([
      `${ORIGEM}/assets/index-novo.css`,
      `${ORIGEM}/assets/index-novo.js`,
      `${ORIGEM}/index.html`,
    ]);
    // O 503 da `/` não foi guardado como página (nem a ficha de identidade).
    expect(gavetas.get(CACHE_NOVO)?.has(`${ORIGEM}/`)).toBe(false);
    expect(paginasDe(gavetas, CACHE_DA_FICHA)).toEqual([
      `${ORIGEM}/identidade.json`,
    ]);
    const ficha = await gavetas
      .get(CACHE_DA_FICHA)
      ?.get(`${ORIGEM}/identidade.json`)
      ?.text();
    expect(ficha).toBe("{}");
  });

  it("passo 1 — TESE CONFIRMADA: com o novo só instalado (esperando), a cliente segue na versão ANTIGA guardada e o cache velho fica intacto", async () => {
    const { listeners, gavetas } = montar();
    await import("@/sw/sw");
    await ciclo(listeners, "install");
    const velhoAntes = paginasDe(gavetas, CACHE_VELHO);

    const inicial = await navegar(listeners, "/");
    const produtos = await navegar(listeners, "/produtos");

    expect(inicial.status).toBe(200);
    expect(await inicial.text()).toBe(APP_VELHO);
    expect(await produtos.text()).toBe(PRODUTOS_VELHOS);
    expect(paginasDe(gavetas, CACHE_VELHO)).toEqual(velhoAntes);
  });

  it("passo 3 — TESE CONFIRMADA: o `activate` apaga TODAS as páginas do cache velho mesmo sem a `/` nova guardada", async () => {
    const { listeners, gavetas } = montar();
    await import("@/sw/sw");
    await ciclo(listeners, "install");

    const ativacao = await ciclo(listeners, "activate");

    expect(ativacao.map((r) => r.status)).toEqual(["fulfilled"]);
    expect(retrato(gavetas)).toEqual({
      // Só o cache novo (assets + casca crua) e as gavetas que nunca se apagam.
      [CACHE_NOVO]: [
        `${ORIGEM}/assets/index-novo.css`,
        `${ORIGEM}/assets/index-novo.js`,
        `${ORIGEM}/index.html`,
      ],
      [GAVETA_DE_FOTOS]: [],
      [CACHE_DA_FICHA]: [`${ORIGEM}/identidade.json`],
    });
  });

  it("passo 3 — TESE CONFIRMADA: depois do `activate`, abrir a `/` mostra a tela 503 em-atualizacao (status, cabeçalho e corpo), não o app velho nem a casca crua", async () => {
    const { listeners, gavetas } = montar();
    await import("@/sw/sw");
    await ciclo(listeners, "install");
    await ciclo(listeners, "activate");

    const resposta = await navegar(listeners, "/");

    expect(resposta.status).toBe(503);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(await resposta.text()).toBe(CORPO_EM_ATUALIZACAO);
    // E o 503 não é guardado: a próxima abertura volta a perguntar ao porteiro.
    expect(gavetas.get(CACHE_NOVO)?.has(`${ORIGEM}/`)).toBe(false);
  });

  it("passo 3 — TESE CONFIRMADA: uma rota antes guardada (`/produtos`) também cai na tela 503 depois do `activate`", async () => {
    const { listeners } = montar();
    await import("@/sw/sw");
    await ciclo(listeners, "install");
    await ciclo(listeners, "activate");

    const resposta = await navegar(listeners, "/produtos");

    expect(resposta.status).toBe(503);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(await resposta.text()).toBe(CORPO_EM_ATUALIZACAO);
  });

  it("passo (c) — os assets e a casca da versão nova chegam com a válvula ligada: o SW os serve do cache novo (200) e eles ficam fora do alcance do porteiro", async () => {
    const { listeners } = montar();
    await import("@/sw/sw");
    await ciclo(listeners, "install");
    await ciclo(listeners, "activate");

    const js = await pedirArquivo(listeners, "/assets/index-novo.js");
    const css = await pedirArquivo(listeners, "/assets/index-novo.css");

    expect(js.status).toBe(200);
    expect(await js.text()).toBe("console.log('novo')");
    expect(css.status).toBe(200);

    // O porteiro (matcher do middleware) só atende DOCUMENTOS: estes não casam.
    for (const estatico of [
      "/assets/index-novo.js",
      "/assets/index-novo.css",
      "/index.html",
      "/sw.js",
      "/offline.html",
      "/version.json",
    ])
      expect(CAMINHO_DOCUMENTO_REGEX.test(estatico), estatico).toBe(false);
    // E os que ele atende (e onde a válvula valeria) casam.
    for (const documento of ["/", "/produtos"])
      expect(CAMINHO_DOCUMENTO_REGEX.test(documento), documento).toBe(true);
  });

  it("VARIANTE — a válvula desliga ENTRE o install e o activate: o `activate` guarda a `/` com ficha e a cliente abre o app NOVO (a tese só vale se o 503 persiste até a troca)", async () => {
    const { listeners, gavetas, servidor } = montar();
    await import("@/sw/sw");
    await ciclo(listeners, "install");
    expect(gavetas.get(CACHE_NOVO)?.has(`${ORIGEM}/`)).toBe(false);

    servidor.estado.valvulaLigada = false;
    await ciclo(listeners, "activate");

    expect(gavetas.has(CACHE_VELHO)).toBe(false);
    const resposta = await navegar(listeners, "/");
    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe(APP_NOVO);
  });

  it("VARIANTE — a válvula desliga DEPOIS do activate: a próxima abertura da `/` vem da rede (200) e é guardada; a tela 503 não gruda", async () => {
    const { listeners, gavetas, servidor } = montar();
    await import("@/sw/sw");
    await ciclo(listeners, "install");
    await ciclo(listeners, "activate");
    expect((await navegar(listeners, "/")).status).toBe(503);

    servidor.estado.valvulaLigada = false;
    const depois = await navegar(listeners, "/");

    expect(depois.status).toBe(200);
    expect(await depois.text()).toBe(APP_NOVO);
    expect(gavetas.get(CACHE_NOVO)?.has(`${ORIGEM}/`)).toBe(true);
  });
});
