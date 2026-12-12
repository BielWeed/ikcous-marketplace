import { apagarCachesDoApp } from "@/lib/recuperacao-chunk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * src/sw/sw.ts — o que o `activate` apaga quando a versão nova do app assume.
 *
 * Os testes de ativação existentes provam que o app ANTIGO só é apagado com o
 * novo inteiro, e este arquivo fixa QUAIS gavetas sobrevivem:
 *
 *  - `supabase-images-cache`: as fotos dos produtos. Apagá-la a cada versão
 *    nova (e saem versões toda semana) joga fora o que a cliente viu e deixa a
 *    vitrine em branco quando ela abre a loja sem sinal;
 *  - `ikcous-identidade`: a ficha da loja que o aviso (push) lê para pôr o
 *    ícone e o nome certos (e o marcador da última versão ativa do app);
 *  - `app-cache-<N-1>` (apenas a versão marcada ativa antes desta, por uma
 *    geração, podada só para `/assets/`): telas abertas com recarga adiada
 *    ainda pedem chunks lazy antigos sem levar 404, sem jamais servir HTML
 *    velho na navegação.
 *
 * O precache aqui está vazio de propósito: o cache da versão nova conta como
 * inteiro e o `activate` segue direto para a limpeza.
 *
 * `environment: "node"` e import dentro do teste: mesma razão de
 * `sw-fetch.test.ts`.
 */

type Ouvinte = (evento: {
  waitUntil: (promessa: Promise<unknown>) => void;
}) => void;
type ChaveCache = string | Request;

const ORIGEM = "https://loja.exemplo.com";
const VERSAO = "2.0.0";
const CACHE_DA_VERSAO = `app-cache-${VERSAO}`;
const GAVETA_FOTOS = "supabase-images-cache";
const GAVETA_FICHA = "ikcous-identidade";
const FOTO_PUBLICA =
  "https://abc.supabase.co/storage/v1/object/public/produtos/camisa.jpg";

function html(texto: string): Response {
  return new Response(texto, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function js(codigo: string): Response {
  return new Response(codigo, {
    status: 200,
    headers: { "content-type": "application/javascript; charset=utf-8" },
  });
}

function json(valor: unknown): Response {
  return new Response(JSON.stringify(valor), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** Cache Storage em memória com a mesma semântica do navegador (ordem de
 * criação na busca global, filtro por `cacheName`, chaves como `Request`). */
function criarArmazem() {
  const gavetas = new Map<string, Map<string, Response>>();
  const apagadas: string[] = [];
  const chaveDe = (alvo: ChaveCache) =>
    new URL(typeof alvo === "string" ? alvo : alvo.url, ORIGEM).href;

  function obterGaveta(nome: string): Map<string, Response> {
    let g = gavetas.get(nome);
    if (!g) {
      g = new Map();
      gavetas.set(nome, g);
    }
    return g;
  }

  function preencher(nome: string, url: string, resposta: Response) {
    obterGaveta(nome).set(chaveDe(url), resposta);
  }

  const cachesFalso = {
    open: vi.fn(async (nome: string) => {
      const g = obterGaveta(nome);
      return {
        match: async (alvo: ChaveCache) => g.get(chaveDe(alvo))?.clone(),
        put: async (alvo: ChaveCache, resposta: Response) => {
          g.set(chaveDe(alvo), resposta.clone());
        },
        keys: async () => [...g.keys()].map((u) => new Request(u)),
        delete: async (alvo: ChaveCache) => g.delete(chaveDe(alvo)),
      };
    }),
    keys: vi.fn(async () => [...gavetas.keys()]),
    has: vi.fn(async (nome: string) => gavetas.has(nome)),
    delete: vi.fn(async (nome: string) => {
      apagadas.push(nome);
      return gavetas.delete(nome);
    }),
    match: vi.fn(
      async (
        alvo: ChaveCache,
        opcoes?: { cacheName?: string; ignoreVary?: boolean },
      ) => {
        const chave = chaveDe(alvo);
        if (opcoes?.cacheName) {
          return gavetas.get(opcoes.cacheName)?.get(chave)?.clone();
        }
        for (const g of gavetas.values()) {
          const achada = g.get(chave);
          if (achada) return achada.clone();
        }
        return undefined;
      },
    ),
  };

  return {
    gavetas,
    apagadas,
    cachesFalso,
    preencher,
    chavesEm: (nome: string) => [...(gavetas.get(nome)?.keys() ?? [])].sort(),
    lerTexto: async (nome: string, url: string) =>
      gavetas.get(nome)?.get(chaveDe(url))?.clone().text(),
  };
}

async function montarSw(
  versao: string,
  armazem: ReturnType<typeof criarArmazem>,
  fetchImpl?: ReturnType<typeof vi.fn>,
) {
  vi.resetModules();
  const ouvintes = new Map<string, (evento: unknown) => void>();
  const fetchLocal =
    fetchImpl ?? vi.fn().mockRejectedValue(new TypeError("sem rede"));
  vi.stubGlobal("self", {
    location: {
      origin: ORIGEM,
      hostname: "loja.exemplo.com",
    },
    __WB_MANIFEST: [],
    registration: { waiting: null, installing: null },
    clients: { claim: vi.fn().mockResolvedValue(undefined) },
    addEventListener: (tipo: string, ouvinte: (evento: unknown) => void) =>
      ouvintes.set(tipo, ouvinte),
  });
  vi.stubGlobal("__APP_VERSION__", versao);
  vi.stubGlobal("fetch", fetchLocal);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("setInterval", vi.fn());
  vi.stubGlobal("caches", armazem.cachesFalso);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});

  await import("@/sw/sw");

  async function ativar() {
    const aoAtivar = ouvintes.get("activate") as Ouvinte | undefined;
    expect(aoAtivar).toBeTypeOf("function");
    const esperas: Array<Promise<unknown>> = [];
    aoAtivar?.({ waitUntil: (promessa) => esperas.push(promessa) });
    await Promise.all(esperas);
  }

  async function buscar(caminho: string, modo?: "navigate") {
    const aoBuscar = ouvintes.get("fetch") as
      | ((evento: {
          request: Request;
          respondWith: (promessa: Promise<Response>) => void;
          waitUntil: (promessa: Promise<unknown>) => void;
        }) => void)
      | undefined;
    expect(aoBuscar).toBeTypeOf("function");
    const request = new Request(`${ORIGEM}${caminho}`);
    if (modo) {
      Object.defineProperty(request, "mode", { value: modo });
    }
    const esperas: Array<Promise<unknown>> = [];
    let respostaPromessa: Promise<Response> | undefined;
    aoBuscar?.({
      request,
      respondWith: (promessa) => {
        respostaPromessa = promessa;
      },
      waitUntil: (promessa) => esperas.push(promessa),
    });
    expect(respostaPromessa).toBeDefined();
    const resposta = await (respostaPromessa as Promise<Response>);
    await Promise.all(esperas);
    return resposta;
  }

  async function enviarMensagem(data: unknown) {
    const aoReceber = ouvintes.get("message") as
      | ((evento: {
          data: unknown;
          waitUntil?: (promessa: Promise<unknown>) => void;
        }) => void)
      | undefined;
    expect(aoReceber).toBeTypeOf("function");
    const esperas: Array<Promise<unknown>> = [];
    aoReceber?.({
      data,
      waitUntil: (promessa) => esperas.push(promessa),
    });
    await Promise.all(esperas);
  }

  return { ativar, buscar, enviarMensagem, fetchLocal };
}

describe("service worker — ativação da versão nova", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function ativarCom(
    gavetasExistentes: string[],
    paginaInicialJaGuardada = false,
  ) {
    const ouvintes = new Map<string, Ouvinte>();
    const apagadas: string[] = [];
    vi.stubGlobal("self", {
      location: {
        origin: ORIGEM,
        hostname: "loja.exemplo.com",
      },
      __WB_MANIFEST: [],
      registration: { waiting: null, installing: null },
      clients: { claim: vi.fn().mockResolvedValue(undefined) },
      addEventListener: (tipo: string, ouvinte: Ouvinte) =>
        ouvintes.set(tipo, ouvinte),
    });
    vi.stubGlobal("__APP_VERSION__", VERSAO);
    fetchMock = vi.fn().mockRejectedValue(new Error("sem rede"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.stubGlobal("setInterval", vi.fn());
    vi.stubGlobal("caches", {
      keys: vi.fn(async () => gavetasExistentes),
      delete: vi.fn(async (nome: string) => {
        apagadas.push(nome);
        return true;
      }),
      match: vi.fn(async () => undefined),
      open: vi.fn(async () => ({
        match: async () =>
          paginaInicialJaGuardada ? new Response("home-guardada") : undefined,
        put: async () => undefined,
        keys: async () => [],
        delete: async () => true,
      })),
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await import("@/sw/sw");
    const aoAtivar = ouvintes.get("activate");
    expect(aoAtivar).toBeTypeOf("function");
    const esperas: Array<Promise<unknown>> = [];
    aoAtivar?.({ waitUntil: (promessa) => esperas.push(promessa) });
    await Promise.all(esperas);
    return apagadas;
  }

  it("sem marcador de versão ativa anterior, apaga os caches antigos do app sem chutar pela ordem", async () => {
    const apagadas = await ativarCom([
      "app-cache-1.0.0",
      "app-cache-1.9.9",
      CACHE_DA_VERSAO,
    ]);

    expect(apagadas.sort()).toEqual(["app-cache-1.0.0", "app-cache-1.9.9"]);
  });

  it("com app-cache-1.9.9 marcado ativo, apaga só app-cache-1.0.0 e mantém 1.9.9 podado", async () => {
    const armazem = criarArmazem();
    armazem.preencher("app-cache-1.9.9", "/assets/a.js", js("export {};"));
    armazem.preencher("app-cache-1.9.9", "/", html("<html>1.9.9</html>"));
    const swAnterior = await montarSw("1.9.9", armazem);
    await swAnterior.ativar();

    armazem.preencher("app-cache-1.0.0", "/assets/old.js", js("export {};"));
    armazem.preencher(CACHE_DA_VERSAO, "/assets/novo.js", js("export {};"));
    armazem.preencher(CACHE_DA_VERSAO, "/", html("<html>2.0.0</html>"));
    armazem.apagadas.length = 0;

    const swNovo = await montarSw(VERSAO, armazem);
    await swNovo.ativar();

    expect(armazem.apagadas).toEqual(["app-cache-1.0.0"]);
    expect(armazem.chavesEm("app-cache-1.9.9")).toEqual([
      `${ORIGEM}/assets/a.js`,
    ]);
  });

  it("não apaga a gaveta de fotos dos produtos", async () => {
    const apagadas = await ativarCom([
      "app-cache-1.0.0",
      CACHE_DA_VERSAO,
      GAVETA_FOTOS,
    ]);

    expect(apagadas).toEqual(["app-cache-1.0.0"]);
    expect(apagadas).not.toContain(GAVETA_FOTOS);
  });

  it("não apaga a gaveta da ficha da loja que o aviso lê", async () => {
    const apagadas = await ativarCom([
      "app-cache-1.0.0",
      CACHE_DA_VERSAO,
      GAVETA_FICHA,
    ]);

    expect(apagadas).toEqual(["app-cache-1.0.0"]);
    expect(apagadas).not.toContain(GAVETA_FICHA);
  });

  it("sem nada de versão antiga, não apaga gaveta nenhuma", async () => {
    const apagadas = await ativarCom([
      CACHE_DA_VERSAO,
      GAVETA_FOTOS,
      GAVETA_FICHA,
    ]);

    expect(apagadas).toEqual([]);
  });

  it("página inicial já guardada no cache novo: a ativação não a baixa de novo", async () => {
    await ativarCom([CACHE_DA_VERSAO], true);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sem página inicial guardada, a ativação tenta baixá-la (o instalador pode ter falhado)", async () => {
    await ativarCom([CACHE_DA_VERSAO], false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/");
  });
});

describe("service worker — guarda /assets/ da versão anterior por uma geração", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("(a) ativar com OLD2, OLD1 marcado ativo, NEW, fotos e ficha: apaga OLD2, poda OLD1 só para /assets/ e preserva fotos e ficha", async () => {
    const armazem = criarArmazem();
    armazem.preencher(GAVETA_FOTOS, FOTO_PUBLICA, new Response("jpg-camisa"));
    armazem.preencher(
      GAVETA_FICHA,
      "/identidade.json",
      json({ host: "loja.exemplo.com" }),
    );
    armazem.preencher("app-cache-1.0.0", "/assets/old2.js", js("old2"));
    armazem.preencher("app-cache-1.0.0", "/", html("<html>OLD2</html>"));
    await (await montarSw("1.0.0", armazem)).ativar();

    armazem.preencher(
      "app-cache-1.9.9",
      "/assets/a.js",
      js("export const a=1"),
    );
    armazem.preencher("app-cache-1.9.9", "/", html("<html>OLD1-RAIZ</html>"));
    armazem.preencher(
      "app-cache-1.9.9",
      "/index.html",
      html("<html>OLD1-INDEX</html>"),
    );
    armazem.preencher(
      "app-cache-1.9.9",
      "/offline.html",
      html("<html>OLD1-OFFLINE</html>"),
    );
    armazem.preencher(
      "app-cache-1.9.9",
      "/assets/envenenado.js",
      html("<html>catch-all</html>"),
    );
    await (await montarSw("1.9.9", armazem)).ativar();

    armazem.preencher(
      "app-cache-2.0.0",
      "/assets/b.js",
      js("export const b=2"),
    );
    armazem.preencher("app-cache-2.0.0", "/", html("<html>NEW-RAIZ</html>"));
    armazem.preencher(
      "app-cache-2.0.0",
      "/index.html",
      html("<html>NEW-INDEX</html>"),
    );
    await (await montarSw("2.0.0", armazem)).ativar();

    expect(armazem.gavetas.has("app-cache-1.0.0")).toBe(false);
    expect(armazem.gavetas.has("app-cache-1.9.9")).toBe(true);
    expect(armazem.chavesEm("app-cache-1.9.9")).toEqual([
      `${ORIGEM}/assets/a.js`,
    ]);
    expect(armazem.gavetas.has("app-cache-2.0.0")).toBe(true);
    expect(await armazem.lerTexto(GAVETA_FOTOS, FOTO_PUBLICA)).toBe(
      "jpg-camisa",
    );
    expect(await armazem.lerTexto(GAVETA_FICHA, "/identidade.json")).toBe(
      JSON.stringify({ host: "loja.exemplo.com" }),
    );
  });

  it("(b) fetch de /assets/a.js é atendido pelo cache OLD1 sem ir à rede", async () => {
    const armazem = criarArmazem();
    armazem.preencher(
      "app-cache-1.9.9",
      "/assets/a.js",
      js("export const telaAntiga = true;"),
    );
    armazem.preencher("app-cache-1.9.9", "/", html("<html>OLD1</html>"));
    await (await montarSw("1.9.9", armazem)).ativar();

    armazem.preencher(
      "app-cache-2.0.0",
      "/assets/b.js",
      js("export const b=2"),
    );
    armazem.preencher("app-cache-2.0.0", "/", html("<html>NEW</html>"));
    const fetchRede = vi
      .fn()
      .mockResolvedValue(new Response("nao encontrado", { status: 404 }));
    const swNovo = await montarSw("2.0.0", armazem, fetchRede);
    await swNovo.ativar();
    fetchRede.mockClear();

    const resposta = await swNovo.buscar("/assets/a.js");

    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe("export const telaAntiga = true;");
    expect(fetchRede).not.toHaveBeenCalled();
  });

  it("(c) navegação para '/' nunca sai de OLD1 (nem offline nem online)", async () => {
    const armazem = criarArmazem();
    // OLD1 nasce antes de NEW na ordem de criação do Cache Storage.
    armazem.preencher("app-cache-1.9.9", "/assets/a.js", js("export {};"));
    armazem.preencher(
      "app-cache-1.9.9",
      "/",
      html(
        '<!doctype html><html><head><script id="ikcous-loja">{}</script></head><body>OLD1-RAIZ</body></html>',
      ),
    );
    armazem.preencher(
      "app-cache-1.9.9",
      "/index.html",
      html(
        '<!doctype html><html><head><script id="ikcous-loja">{}</script></head><body>OLD1-INDEX</body></html>',
      ),
    );
    await (await montarSw("1.9.9", armazem)).ativar();

    // NEW sem '/' nem '/index.html' (ex.: porteiro fora no install/activate):
    // se qualquer HTML tivesse sobrado em OLD1, a navegação cairia nele.
    armazem.preencher(
      "app-cache-2.0.0",
      "/offline.html",
      html("<html>OFFLINE-NEW</html>"),
    );
    const fetchRede = vi.fn().mockRejectedValue(new TypeError("sem rede"));
    const swNovo = await montarSw("2.0.0", armazem, fetchRede);
    await swNovo.ativar();

    const offline = await swNovo.buscar("/", "navigate");
    const corpoOffline = await offline.text();
    expect(corpoOffline).toContain("OFFLINE-NEW");
    expect(corpoOffline).not.toContain("OLD1-RAIZ");
    expect(corpoOffline).not.toContain("OLD1-INDEX");

    fetchRede.mockResolvedValueOnce(html("<html>NEW-DA-REDE</html>"));
    const online = await swNovo.buscar("/", "navigate");
    const corpoOnline = await online.text();
    expect(corpoOnline).toContain("NEW-DA-REDE");
    expect(corpoOnline).not.toContain("OLD1-RAIZ");
    expect(corpoOnline).not.toContain("OLD1-INDEX");
  });

  it("(d) cache parcial mais novo que o ativo em caches.keys() não é escolhido como guardado", async () => {
    const armazem = criarArmazem();
    armazem.preencher("app-cache-1.9.9", "/assets/ativo.js", js("ativo"));
    armazem.preencher("app-cache-1.9.9", "/", html("<html>ativo</html>"));
    await (await montarSw("1.9.9", armazem)).ativar();

    // Simula um install posterior que falhou e deixou cache parcial mais novo
    // na ordem de caches.keys() do que o cache realmente ativo.
    armazem.preencher(
      "app-cache-1.9.10-parcial",
      "/assets/parcial.js",
      js("parcial"),
    );
    armazem.preencher(
      "app-cache-1.9.10-parcial",
      "/",
      html("<html>parcial</html>"),
    );
    armazem.preencher("app-cache-2.0.0", "/assets/novo.js", js("novo"));
    armazem.preencher("app-cache-2.0.0", "/", html("<html>novo</html>"));

    const ordemAntes = [...armazem.gavetas.keys()];
    expect(ordemAntes.indexOf("app-cache-1.9.10-parcial")).toBeGreaterThan(
      ordemAntes.indexOf("app-cache-1.9.9"),
    );

    await (await montarSw("2.0.0", armazem)).ativar();

    expect(armazem.gavetas.has("app-cache-1.9.10-parcial")).toBe(false);
    expect(armazem.gavetas.has("app-cache-1.9.9")).toBe(true);
    expect(armazem.chavesEm("app-cache-1.9.9")).toEqual([
      `${ORIGEM}/assets/ativo.js`,
    ]);
  });

  it("(e) rotação na ativação seguinte: N-1 sai inteiro e N vira o guardado podado", async () => {
    const armazem = criarArmazem();
    armazem.preencher("app-cache-1.0.0", "/assets/v1.js", js("v1"));
    armazem.preencher("app-cache-1.0.0", "/", html("<html>v1</html>"));
    await (await montarSw("1.0.0", armazem)).ativar();

    armazem.preencher("app-cache-2.0.0", "/assets/v2.js", js("v2"));
    armazem.preencher("app-cache-2.0.0", "/", html("<html>v2</html>"));
    armazem.preencher(
      "app-cache-2.0.0",
      "/index.html",
      html("<html>v2-idx</html>"),
    );
    armazem.preencher(
      "app-cache-2.0.0",
      "/offline.html",
      html("<html>v2-off</html>"),
    );
    await (await montarSw("2.0.0", armazem)).ativar();

    expect(armazem.gavetas.has("app-cache-1.0.0")).toBe(true);
    expect(armazem.chavesEm("app-cache-1.0.0")).toEqual([
      `${ORIGEM}/assets/v1.js`,
    ]);

    armazem.preencher("app-cache-3.0.0", "/assets/v3.js", js("v3"));
    armazem.preencher("app-cache-3.0.0", "/", html("<html>v3</html>"));
    armazem.preencher(
      "app-cache-3.0.0",
      "/index.html",
      html("<html>v3-idx</html>"),
    );
    await (await montarSw("3.0.0", armazem)).ativar();

    expect(armazem.gavetas.has("app-cache-1.0.0")).toBe(false);
    expect(armazem.gavetas.has("app-cache-2.0.0")).toBe(true);
    expect(armazem.chavesEm("app-cache-2.0.0")).toEqual([
      `${ORIGEM}/assets/v2.js`,
    ]);
    expect(armazem.chavesEm("app-cache-3.0.0")).toEqual([
      `${ORIGEM}/`,
      `${ORIGEM}/assets/v3.js`,
      `${ORIGEM}/index.html`,
    ]);
  });

  it("(f) purge obrigatório e degrau purge apagam o cache guardado também (e MANUAL_PURGE apaga tudo)", async () => {
    const armazem = criarArmazem();
    armazem.preencher(GAVETA_FOTOS, FOTO_PUBLICA, new Response("jpg"));
    armazem.preencher(
      GAVETA_FICHA,
      "/identidade.json",
      json({ host: "loja.exemplo.com" }),
    );
    armazem.preencher("app-cache-1.9.9", "/assets/a.js", js("a"));
    armazem.preencher("app-cache-1.9.9", "/", html("<html>1.9.9</html>"));
    await (await montarSw("1.9.9", armazem)).ativar();

    armazem.preencher("app-cache-2.0.0", "/assets/b.js", js("b"));
    armazem.preencher("app-cache-2.0.0", "/", html("<html>2.0.0</html>"));
    const swNovo = await montarSw("2.0.0", armazem);
    await swNovo.ativar();

    expect(armazem.gavetas.has("app-cache-1.9.9")).toBe(true);
    expect(armazem.gavetas.has("app-cache-2.0.0")).toBe(true);

    // Mesma rotina chamada pela versão obrigatória (`useUpdateCheck`) e pelo
    // degrau "purge" da recuperação (`recuperacao-chunk`).
    const apagados = await apagarCachesDoApp();

    expect(apagados).toBe(2);
    expect(armazem.gavetas.has("app-cache-1.9.9")).toBe(false);
    expect(armazem.gavetas.has("app-cache-2.0.0")).toBe(false);
    expect(armazem.gavetas.has(GAVETA_FOTOS)).toBe(true);
    expect(armazem.gavetas.has(GAVETA_FICHA)).toBe(true);

    // Após o purge, ativar a próxima versão não recria o cache 2.0.0 apagado.
    armazem.preencher("app-cache-3.0.0", "/assets/c.js", js("c"));
    armazem.preencher("app-cache-3.0.0", "/", html("<html>3.0.0</html>"));
    const swDepois = await montarSw("3.0.0", armazem);
    await swDepois.ativar();
    expect(armazem.gavetas.has("app-cache-2.0.0")).toBe(false);
    expect(armazem.gavetas.has("app-cache-3.0.0")).toBe(true);

    // E o MANUAL_PURGE do próprio SW também apaga o guardado (junto com tudo).
    armazem.preencher("app-cache-4.0.0", "/assets/d.js", js("d"));
    armazem.preencher("app-cache-4.0.0", "/", html("<html>4.0.0</html>"));
    const swQuatro = await montarSw("4.0.0", armazem);
    await swQuatro.ativar();
    expect(armazem.gavetas.has("app-cache-3.0.0")).toBe(true);

    await swQuatro.enviarMensagem({ type: "MANUAL_PURGE" });
    expect([...armazem.gavetas.keys()]).toEqual([]);
  });

  it("falha segura: se a poda de OLD1 falhar, o cache OLD1 é apagado inteiro para não sobrar HTML velho", async () => {
    const armazem = criarArmazem();
    armazem.preencher("app-cache-1.9.9", "/assets/a.js", js("a"));
    armazem.preencher("app-cache-1.9.9", "/", html("<html>OLD1</html>"));
    await (await montarSw("1.9.9", armazem)).ativar();

    armazem.preencher("app-cache-2.0.0", "/assets/b.js", js("b"));
    armazem.preencher("app-cache-2.0.0", "/", html("<html>NEW</html>"));

    const openOriginal = armazem.cachesFalso.open.getMockImplementation() as (
      nome: string,
    ) => Promise<unknown>;
    armazem.cachesFalso.open.mockImplementation(async (nome: string) => {
      if (nome === "app-cache-1.9.9") {
        throw new Error("falha ao abrir cache anterior para podar");
      }
      return openOriginal(nome) as never;
    });

    await (await montarSw("2.0.0", armazem)).ativar();

    expect(armazem.gavetas.has("app-cache-1.9.9")).toBe(false);
    expect(armazem.gavetas.has("app-cache-2.0.0")).toBe(true);
  });
});
