import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * src/sw/sw.ts — quando o Cache Storage do navegador falha (`UnknownError`),
 * o service worker trata a leitura como cache miss e cai na rede (ou na página
 * offline/manutenção quando também não há internet), sem derrubar a loja.
 *
 * Mesmo molde de `tests/front/sw-fetch.test.ts`: `environment: "node"`, globais
 * falsos montados antes do `await import("@/sw/sw")` e `vi.resetModules()` a
 * cada teste.
 */

type Listener = (event: unknown) => void;

const ORIGEM = "https://loja.exemplo.com";
const VERSAO = "1.5.317";
const FOTO_STORAGE =
  "https://xyzcompany.supabase.co/storage/v1/object/public/products/foto.jpg";

function erroDeCache(): DOMException {
  return new DOMException("Cache Storage indisponível", "UnknownError");
}

function respostaComTipo(
  tipo: "basic" | "cors",
  corpo: string,
  init?: ResponseInit,
): Response {
  const resposta = new Response(corpo, init);
  Object.defineProperty(resposta, "type", { value: tipo });
  const clonar = resposta.clone.bind(resposta);
  Object.defineProperty(resposta, "clone", {
    value: () => {
      const copia = clonar();
      Object.defineProperty(copia, "type", { value: tipo });
      return copia;
    },
  });
  return resposta;
}

function criarSelfFalso() {
  const listeners = new Map<string, Listener[]>();
  const selfFalso = {
    location: { origin: ORIGEM, hostname: new URL(ORIGEM).hostname },
    __WB_MANIFEST: [],
    registration: { waiting: null, installing: null },
    addEventListener(tipo: string, fn: Listener) {
      const atuais = listeners.get(tipo) ?? [];
      atuais.push(fn);
      listeners.set(tipo, atuais);
    },
    clients: {
      claim: vi.fn().mockResolvedValue(undefined),
      matchAll: vi.fn().mockResolvedValue([]),
    },
    skipWaiting: vi.fn(),
  };
  return { selfFalso, listeners };
}

function criarCachesQuebrado() {
  return {
    open: vi.fn(() => Promise.reject(erroDeCache())),
    match: vi.fn(() => Promise.reject(erroDeCache())),
    keys: vi.fn(() => Promise.reject(erroDeCache())),
    has: vi.fn(() => Promise.reject(erroDeCache())),
    delete: vi.fn(() => Promise.reject(erroDeCache())),
  };
}

function criarFetchSemRede() {
  return vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
}

function criarFetchEvent(request: Request) {
  return {
    request,
    respondWith: vi.fn<(p: Promise<Response>) => void>(),
    waitUntil: vi.fn<(p: Promise<unknown>) => void>(),
  };
}

function pedidoDeNavegacao(caminho: string): Request {
  const request = new Request(`${ORIGEM}${caminho}`, { method: "GET" });
  Object.defineProperty(request, "mode", { value: "navigate" });
  return request;
}

async function aguardarWaitUntils(
  waitUntil: ReturnType<typeof vi.fn<(p: Promise<unknown>) => void>>,
) {
  let vistas = 0;
  while (vistas < waitUntil.mock.calls.length) {
    const lote = waitUntil.mock.calls.slice(vistas).map(([p]) => p);
    vistas = waitUntil.mock.calls.length;
    await Promise.all(lote);
  }
}

async function proximoTurno() {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("src/sw/sw.ts — erro no cache do navegador cai na rede", () => {
  const naoTratadas: unknown[] = [];
  const registrarRejeicao = (motivo: unknown) => {
    naoTratadas.push(motivo);
  };

  beforeEach(() => {
    vi.resetModules();
    naoTratadas.length = 0;
    process.on("unhandledRejection", registrarRejeicao);
  });

  afterEach(() => {
    process.off("unhandledRejection", registrarRejeicao);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function importarSw(
    cachesFalso: Record<string, unknown>,
    fetchMock: ReturnType<typeof vi.fn>,
  ) {
    const { selfFalso, listeners } = criarSelfFalso();

    vi.stubGlobal("self", selfFalso);
    vi.stubGlobal("__APP_VERSION__", VERSAO);
    vi.stubGlobal("caches", cachesFalso);
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
      },
    );
    vi.stubGlobal("setInterval", vi.fn());
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await import("@/sw/sw");

    const fetchListeners = listeners.get("fetch") ?? [];
    expect(fetchListeners.length).toBe(1);
    return fetchListeners[0];
  }

  it("(a) /assets/*.js com caches.match e caches.open rejeitando (UnknownError) cai na rede e devolve o script", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      respostaComTipo("basic", "console.log('bundle-ok');", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );
    const fetchListener = await importarSw(criarCachesQuebrado(), fetchMock);
    const request = new Request(`${ORIGEM}/assets/index-abc123.js`, {
      method: "GET",
    });
    const event = criarFetchEvent(request);

    fetchListener(event);
    expect(event.respondWith).toHaveBeenCalledTimes(1);

    const resposta = await event.respondWith.mock.calls[0][0];
    await aguardarWaitUntils(event.waitUntil);
    await proximoTurno();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(request);
    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe("console.log('bundle-ok');");
    expect(naoTratadas).toEqual([]);
  });

  it("(b) navegação exata com caches.match e caches.open rejeitando (UnknownError) chega ao fetch e devolve o HTML", async () => {
    const htmlDaRede =
      '<!doctype html><html><head><script type="application/json" id="ikcous-loja">{}</script></head><body>vitrine-da-rede</body></html>';
    const fetchMock = vi.fn().mockResolvedValue(
      respostaComTipo("basic", htmlDaRede, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );
    const fetchListener = await importarSw(criarCachesQuebrado(), fetchMock);
    const request = pedidoDeNavegacao("/produto/bolsa-couro");
    const event = criarFetchEvent(request);

    fetchListener(event);
    expect(event.respondWith).toHaveBeenCalledTimes(1);

    const resposta = await event.respondWith.mock.calls[0][0];
    await aguardarWaitUntils(event.waitUntil);
    await proximoTurno();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(request);
    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe(htmlDaRede);
    expect(naoTratadas).toEqual([]);
  });

  it("(c) navegação sem internet e com cache inteiro quebrado cai na página de manutenção (503) sem rejeitar", async () => {
    const fetchMock = criarFetchSemRede();
    const fetchListener = await importarSw(criarCachesQuebrado(), fetchMock);
    const request = pedidoDeNavegacao("/?source=pwa");
    const event = criarFetchEvent(request);

    fetchListener(event);
    expect(event.respondWith).toHaveBeenCalledTimes(1);

    const resposta = await event.respondWith.mock.calls[0][0];
    await aguardarWaitUntils(event.waitUntil);
    await proximoTurno();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resposta.status).toBe(503);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBe(
      "sem-ficha-no-cache",
    );
    expect(await resposta.text()).toContain("Loja em manutenção");
    expect(naoTratadas).toEqual([]);
  });

  it("(c) navegação sem internet com paginaGuardadaParaNavegacao falhando, mas /offline.html legível, cai na página sem internet (200)", async () => {
    const paginaOffline = new Response(
      "<!doctype html><html><body>Sem internet de teste</body></html>",
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
    const cachesFalso = {
      ...criarCachesQuebrado(),
      match: vi.fn((chave: string | Request) => {
        if (chave === "/offline.html") {
          return Promise.resolve(paginaOffline.clone());
        }
        return Promise.reject(erroDeCache());
      }),
    };
    const fetchMock = criarFetchSemRede();
    const fetchListener = await importarSw(cachesFalso, fetchMock);
    const request = pedidoDeNavegacao("/categoria/vestidos");
    const event = criarFetchEvent(request);

    fetchListener(event);
    expect(event.respondWith).toHaveBeenCalledTimes(1);

    const resposta = await event.respondWith.mock.calls[0][0];
    await aguardarWaitUntils(event.waitUntil);
    await proximoTurno();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resposta.status).toBe(200);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBeNull();
    expect(await resposta.text()).toContain("Sem internet de teste");
    expect(naoTratadas).toEqual([]);
  });

  it("(d) foto pública do Storage com caches.open rejeitando (UnknownError) cai na rede via buscarFotoDoStorage", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      respostaComTipo("cors", "bytes-da-foto", {
        status: 200,
        headers: { "content-type": "image/webp" },
      }),
    );
    const fetchListener = await importarSw(criarCachesQuebrado(), fetchMock);
    const request = new Request(FOTO_STORAGE, { mode: "no-cors" });
    Object.defineProperty(request, "destination", { value: "image" });
    const event = criarFetchEvent(request);

    fetchListener(event);
    expect(event.respondWith).toHaveBeenCalledTimes(1);

    const resposta = await event.respondWith.mock.calls[0][0];
    await aguardarWaitUntils(event.waitUntil);
    await proximoTurno();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const pedidoEnviado = fetchMock.mock.calls[0][0] as Request;
    expect(pedidoEnviado.url).toBe(FOTO_STORAGE);
    expect(pedidoEnviado.mode).toBe("cors");
    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe("bytes-da-foto");
    expect(naoTratadas).toEqual([]);
  });

  it("(d) foto pública do Storage com cache.match rejeitando (UnknownError) cai na rede sem rejeição solta", async () => {
    const cacheQuebrado = {
      match: vi.fn(() => Promise.reject(erroDeCache())),
      put: vi.fn(() => Promise.reject(erroDeCache())),
      keys: vi.fn(() => Promise.reject(erroDeCache())),
      delete: vi.fn(() => Promise.reject(erroDeCache())),
    };
    const cachesFalso = {
      ...criarCachesQuebrado(),
      open: vi.fn().mockResolvedValue(cacheQuebrado),
    };
    const fetchMock = vi.fn().mockResolvedValue(
      respostaComTipo("cors", "foto-da-rede", {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    const fetchListener = await importarSw(cachesFalso, fetchMock);
    const request = new Request(FOTO_STORAGE, { mode: "cors" });
    const event = criarFetchEvent(request);

    fetchListener(event);
    expect(event.respondWith).toHaveBeenCalledTimes(1);

    const resposta = await event.respondWith.mock.calls[0][0];
    await aguardarWaitUntils(event.waitUntil);
    await proximoTurno();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(request);
    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe("foto-da-rede");
    expect(naoTratadas).toEqual([]);
  });

  it("(d) controle: foto pública do Storage em cache miss com falha de rede propaga o erro sem repetir fetch", async () => {
    const cacheVazio = {
      match: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
      keys: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(true),
    };
    const cachesFalso = {
      open: vi.fn().mockResolvedValue(cacheVazio),
      match: vi.fn().mockResolvedValue(undefined),
      keys: vi.fn().mockResolvedValue([]),
      has: vi.fn().mockResolvedValue(false),
      delete: vi.fn().mockResolvedValue(true),
    };
    const fetchMock = criarFetchSemRede();
    const fetchListener = await importarSw(cachesFalso, fetchMock);
    const request = new Request(FOTO_STORAGE, { mode: "cors" });
    const event = criarFetchEvent(request);

    fetchListener(event);
    expect(event.respondWith).toHaveBeenCalledTimes(1);

    await expect(event.respondWith.mock.calls[0][0]).rejects.toThrow(
      "Failed to fetch",
    );
    await aguardarWaitUntils(event.waitUntil);
    await proximoTurno();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(naoTratadas).toEqual([]);
  });
});
