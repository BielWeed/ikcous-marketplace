import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * src/sw/sw.ts — `event.waitUntil?.(...)` nos ramos SWR e na gravação em
 * segundo plano da 1ª visita sem cache.
 *
 * Sem `waitUntil`, o navegador pode encerrar o service worker assim que
 * `respondWith` entrega a resposta, interrompendo:
 *   1. Imagens públicas do Supabase Storage (`fetchPromise`, `cache.put` e
 *      `cleanOldImageCache`);
 *   2. Assets estáticos same-origin (`fetchPromise` e `cache.put`);
 *   3. Navegação 1ª visita sem cache (`navegacaoPodeGuardar` + `cache.put`).
 *
 * Armadilhas travadas aqui:
 *   - No cache miss com erro de rede, `respondWith` continua rejeitando (erro
 *     chega ao navegador), mas a Promise passada a `event.waitUntil` engole a
 *     rejeição e resolve limpa — zero `unhandledRejection`.
 *   - Optional chaining `event.waitUntil?.(...)` preserva compatibilidade com
 *     `FetchEvent` mínimo sem `waitUntil`.
 *   - Na navegação 1ª visita, um `waitUntil` tardio recusado não pode derrubar
 *     a resposta 200 da rede para a tela de "sem internet".
 */

type Listener = (evento: unknown) => void;

const ORIGEM = "https://loja.exemplo.com";
const VERSAO = "9.9.9";
const CACHE_APP = `app-cache-${VERSAO}`;
const CACHE_IMAGENS = "supabase-images-cache";
const FOTO_SUPABASE =
  "https://exemplo.supabase.co/storage/v1/object/public/products/foto.jpg";
const ASSET_JS = `${ORIGEM}/assets/index-v1.js`;
const ROTA_PRIMEIRA_VISITA = `${ORIGEM}/produto/caneca`;
const HTML_VALIDO =
  '<!doctype html><html><head><script type="module" src="/assets/index-v1.js"></script></head><body>ok</body></html>';

class RespostaBasica extends Response {
  get type(): ResponseType {
    return "basic";
  }
  clone(): Response {
    const copia = super.clone();
    Object.setPrototypeOf(copia, RespostaBasica.prototype);
    return copia;
  }
}

function respostaCors(corpo: string, status = 200): Response {
  const r = new Response(corpo, { status });
  Object.defineProperty(r, "type", { value: "cors" });
  return r;
}

function criarAdiada<T = void>() {
  let resolver!: (valor: T | PromiseLike<T>) => void;
  let rejeitar!: (motivo?: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

function rastrearEstado(promessa: Promise<unknown>) {
  let estado: "pendente" | "resolvida" | "rejeitada" = "pendente";
  promessa.then(
    () => {
      estado = "resolvida";
    },
    () => {
      estado = "rejeitada";
    },
  );
  return () => estado;
}

async function drenarMicrotasks(rodadas = 16) {
  for (let i = 0; i < rodadas; i++) {
    await Promise.resolve();
  }
}

async function proximoTurno() {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

function criarCaches() {
  const gavetas = new Map<string, Map<string, Response>>();
  const chaveDe = (chave: string | Request) =>
    new URL(typeof chave === "string" ? chave : chave.url, ORIGEM).href;
  const gaveta = (nome: string) => {
    let g = gavetas.get(nome);
    if (!g) {
      g = new Map();
      gavetas.set(nome, g);
    }
    return g;
  };

  let interceptarPut:
    | ((nome: string, url: string) => Promise<void> | undefined)
    | null = null;
  let interceptarDeleteImagem:
    | ((url: string) => Promise<boolean> | undefined)
    | null = null;

  const cachesFalso = {
    open: vi.fn(async (nome: string) => ({
      match: async (chave: string | Request) =>
        gaveta(nome).get(chaveDe(chave))?.clone(),
      put: async (chave: string | Request, resposta: Response) => {
        const url = chaveDe(chave);
        if (interceptarPut) {
          const custom = interceptarPut(nome, url);
          if (custom) await custom;
        }
        gaveta(nome).set(url, resposta.clone());
      },
      keys: async () => [...gaveta(nome).keys()].map((u) => new Request(u)),
      delete: async (chave: string | Request) => {
        const url = chaveDe(chave);
        if (nome === CACHE_IMAGENS && interceptarDeleteImagem) {
          const custom = interceptarDeleteImagem(url);
          if (custom) {
            const apagou = await custom;
            if (apagou) gaveta(nome).delete(url);
            return apagou;
          }
        }
        return gaveta(nome).delete(url);
      },
    })),
    match: vi.fn(
      async (chave: string | Request, opcoes?: { cacheName?: string }) => {
        if (opcoes?.cacheName) {
          return gaveta(opcoes.cacheName).get(chaveDe(chave))?.clone();
        }
        for (const g of gavetas.values()) {
          const achada = g.get(chaveDe(chave));
          if (achada) return achada.clone();
        }
        return undefined;
      },
    ),
    keys: vi.fn(async () => [...gavetas.keys()]),
    delete: vi.fn(async (nome: string) => gavetas.delete(nome)),
  };

  return {
    cachesFalso,
    guardada: (nome: string, chave: string) => gaveta(nome).has(chaveDe(chave)),
    lerTexto: async (nome: string, chave: string) =>
      gaveta(nome).get(chaveDe(chave))?.clone().text(),
    preencher: (nome: string, chave: string, resposta: Response) =>
      gaveta(nome).set(chaveDe(chave), resposta),
    aoGravar: (
      fn: ((nome: string, url: string) => Promise<void> | undefined) | null,
    ) => {
      interceptarPut = fn;
    },
    aoApagarImagem: (
      fn: ((url: string) => Promise<boolean> | undefined) | null,
    ) => {
      interceptarDeleteImagem = fn;
    },
  };
}

async function importarSw(precache: Array<{ url: string }> = []) {
  vi.resetModules();
  const listeners = new Map<string, Listener[]>();
  const caches = criarCaches();
  const fetchMock = vi.fn<(alvo: Request | string) => Promise<Response>>();
  const selfFalso = {
    location: { origin: ORIGEM, hostname: new URL(ORIGEM).hostname },
    __WB_MANIFEST: precache,
    registration: { waiting: null, installing: null },
    addEventListener: (tipo: string, listener: Listener) =>
      listeners.set(tipo, [...(listeners.get(tipo) ?? []), listener]),
    clients: { claim: vi.fn().mockResolvedValue(undefined) },
    skipWaiting: vi.fn(),
  };

  vi.stubGlobal("self", selfFalso);
  vi.stubGlobal("__APP_VERSION__", VERSAO);
  vi.stubGlobal("caches", caches.cachesFalso);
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

  const [aoBuscar] = listeners.get("fetch") ?? [];
  const [aoReceberMensagem] = listeners.get("message") ?? [];
  expect(aoBuscar).toBeTypeOf("function");
  expect(aoReceberMensagem).toBeTypeOf("function");

  return { caches, fetchMock, aoBuscar, aoReceberMensagem };
}

const naoTratadas: unknown[] = [];
const registrarRejeicao = (motivo: unknown) => {
  naoTratadas.push(motivo);
};

beforeEach(() => {
  naoTratadas.length = 0;
  process.on("unhandledRejection", registrarRejeicao);
});

afterEach(() => {
  process.off("unhandledRejection", registrarRejeicao);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("src/sw/sw.ts — waitUntil em imagens públicas do Supabase Storage", () => {
  it("cache HIT (SWR): entrega a foto guardada na hora e mantém waitUntil pendente até fetch, cache.put e cleanOldImageCache concluírem", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    // 100 antigas + a foto já guardada (total 101 após gravar ou 100 antes) para acionar cleanOldImageCache.
    const antigas = Array.from(
      { length: 100 },
      (_, i) =>
        `https://exemplo.supabase.co/storage/v1/object/public/products/antiga-${i}.jpg`,
    );
    for (const url of antigas) {
      caches.preencher(CACHE_IMAGENS, url, respostaCors("antiga"));
    }
    caches.preencher(CACHE_IMAGENS, FOTO_SUPABASE, respostaCors("foto-velha"));

    const redeAdiada = criarAdiada<Response>();
    const putAdiado = criarAdiada<void>();
    const limpezaAdiada = criarAdiada<boolean>();
    fetchMock.mockReturnValue(redeAdiada.promessa);
    caches.aoGravar((nome) =>
      nome === CACHE_IMAGENS ? putAdiado.promessa : undefined,
    );
    caches.aoApagarImagem(() => limpezaAdiada.promessa);

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(FOTO_SUPABASE, { mode: "cors" }),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(await resposta.text()).toBe("foto-velha");

    expect(waitUntil).toHaveBeenCalledTimes(1);
    const promessaWaitUntil = waitUntil.mock.calls[0][0];
    expect(promessaWaitUntil).toBeInstanceOf(Promise);
    const estado = rastrearEstado(promessaWaitUntil);

    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    // 1. Rede entrega a foto nova -> ainda espera cache.put.
    redeAdiada.resolver(respostaCors("foto-nova", 200));
    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    // 2. cache.put conclui -> ainda espera cleanOldImageCache apagar a antiga.
    putAdiado.resolver();
    await drenarMicrotasks();
    expect(await caches.lerTexto(CACHE_IMAGENS, FOTO_SUPABASE)).toBe(
      "foto-nova",
    );
    expect(estado()).toBe("pendente");

    // 3. cleanOldImageCache termina -> só agora waitUntil resolve.
    limpezaAdiada.resolver(true);
    await promessaWaitUntil;
    expect(estado()).toBe("resolvida");
    expect(caches.guardada(CACHE_IMAGENS, antigas[0])).toBe(false);
    expect(naoTratadas).toEqual([]);
  });

  it("cache MISS (1ª busca 200): entrega a foto da rede sem bloquear e mantém waitUntil pendente até cache.put e cleanOldImageCache concluírem", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    const antigas = Array.from(
      { length: 100 },
      (_, i) =>
        `https://exemplo.supabase.co/storage/v1/object/public/products/antiga-${i}.jpg`,
    );
    for (const url of antigas) {
      caches.preencher(CACHE_IMAGENS, url, respostaCors("antiga"));
    }

    const putAdiado = criarAdiada<void>();
    const limpezaAdiada = criarAdiada<boolean>();
    fetchMock.mockResolvedValue(respostaCors("foto-1a-vez", 200));
    caches.aoGravar((nome) =>
      nome === CACHE_IMAGENS ? putAdiado.promessa : undefined,
    );
    caches.aoApagarImagem(() => limpezaAdiada.promessa);

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(FOTO_SUPABASE, { mode: "cors" }),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(await resposta.text()).toBe("foto-1a-vez");

    expect(waitUntil).toHaveBeenCalledTimes(1);
    const estado = rastrearEstado(waitUntil.mock.calls[0][0]);
    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    putAdiado.resolver();
    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    limpezaAdiada.resolver(true);
    await waitUntil.mock.calls[0][0];
    expect(estado()).toBe("resolvida");
    expect(caches.guardada(CACHE_IMAGENS, FOTO_SUPABASE)).toBe(true);
    expect(caches.guardada(CACHE_IMAGENS, antigas[0])).toBe(false);
    expect(naoTratadas).toEqual([]);
  });

  it("cache MISS + erro de rede: respondWith propaga o erro ao navegador, mas waitUntil resolve sem unhandledRejection", async () => {
    const { fetchMock, aoBuscar } = await importarSw();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(FOTO_SUPABASE, { mode: "cors" }),
      respondWith,
      waitUntil,
    });

    await expect(respondWith.mock.calls[0][0]).rejects.toThrow(
      "Failed to fetch",
    );
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });

  it("cache.put falhando com QuotaExceededError: entrega a foto 200, espera cleanOldImageCache em waitUntil e resolve sem unhandledRejection", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    const antigas = Array.from(
      { length: 101 },
      (_, i) =>
        `https://exemplo.supabase.co/storage/v1/object/public/products/antiga-${i}.jpg`,
    );
    for (const url of antigas) {
      caches.preencher(CACHE_IMAGENS, url, respostaCors("antiga"));
    }

    const limpezaAdiada = criarAdiada<boolean>();
    fetchMock.mockResolvedValue(respostaCors("foto-quota", 200));
    caches.aoGravar((nome) =>
      nome === CACHE_IMAGENS
        ? Promise.reject(
            new DOMException("Quota exceeded", "QuotaExceededError"),
          )
        : undefined,
    );
    caches.aoApagarImagem(() => limpezaAdiada.promessa);

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(FOTO_SUPABASE, { mode: "cors" }),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(resposta.status).toBe(200);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const estado = rastrearEstado(waitUntil.mock.calls[0][0]);

    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    limpezaAdiada.resolver(true);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    expect(caches.guardada(CACHE_IMAGENS, antigas[0])).toBe(false);
    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });

  it("FetchEvent mínimo SEM waitUntil funciona sem erro e grava a imagem", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    fetchMock.mockResolvedValue(respostaCors("foto-sem-waituntil", 200));

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    aoBuscar({
      request: new Request(FOTO_SUPABASE, { mode: "cors" }),
      respondWith,
    });

    const resposta = await respondWith.mock.calls[0][0];
    await proximoTurno();
    expect(await resposta.text()).toBe("foto-sem-waituntil");
    expect(caches.guardada(CACHE_IMAGENS, FOTO_SUPABASE)).toBe(true);
    expect(naoTratadas).toEqual([]);
  });
});

describe("src/sw/sw.ts — waitUntil em assets estáticos (SWR)", () => {
  it("cache HIT (SWR): entrega o asset guardado e mantém waitUntil pendente até fetch e cache.put terminarem", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    caches.preencher(
      CACHE_APP,
      ASSET_JS,
      new RespostaBasica("console.log('velho')", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );

    const redeAdiada = criarAdiada<Response>();
    const putAdiado = criarAdiada<void>();
    fetchMock.mockReturnValue(redeAdiada.promessa);
    caches.aoGravar((nome) =>
      nome === CACHE_APP ? putAdiado.promessa : undefined,
    );

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(ASSET_JS),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(await resposta.text()).toBe("console.log('velho')");

    expect(waitUntil).toHaveBeenCalledTimes(1);
    const estado = rastrearEstado(waitUntil.mock.calls[0][0]);
    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    redeAdiada.resolver(
      new RespostaBasica("console.log('novo')", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );
    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    putAdiado.resolver();
    await waitUntil.mock.calls[0][0];
    expect(estado()).toBe("resolvida");
    expect(await caches.lerTexto(CACHE_APP, ASSET_JS)).toBe(
      "console.log('novo')",
    );
    expect(naoTratadas).toEqual([]);
  });

  it("cache MISS (1ª busca 200): entrega o asset sem bloquear e mantém waitUntil pendente até cache.put concluir", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    const putAdiado = criarAdiada<void>();
    fetchMock.mockResolvedValue(
      new RespostaBasica("console.log('primeira-vez')", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );
    caches.aoGravar((nome) =>
      nome === CACHE_APP ? putAdiado.promessa : undefined,
    );

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(ASSET_JS),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(await resposta.text()).toBe("console.log('primeira-vez')");
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const estado = rastrearEstado(waitUntil.mock.calls[0][0]);

    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    putAdiado.resolver();
    await waitUntil.mock.calls[0][0];
    expect(estado()).toBe("resolvida");
    expect(await caches.lerTexto(CACHE_APP, ASSET_JS)).toBe(
      "console.log('primeira-vez')",
    );
    expect(naoTratadas).toEqual([]);
  });

  it("cache MISS + erro de rede: respondWith rejeita (sem 408 dummy) e waitUntil resolve sem unhandledRejection", async () => {
    const { fetchMock, aoBuscar } = await importarSw();
    fetchMock.mockRejectedValue(new TypeError("NetworkError"));

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(ASSET_JS),
      respondWith,
      waitUntil,
    });

    await expect(respondWith.mock.calls[0][0]).rejects.toThrow("NetworkError");
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });

  it("cache HIT com rede slow/offline serve do cache sem fetch e sem chamar waitUntil", async () => {
    const { caches, fetchMock, aoBuscar, aoReceberMensagem } =
      await importarSw();
    caches.preencher(
      CACHE_APP,
      ASSET_JS,
      new RespostaBasica("console.log('offline')", { status: 200 }),
    );
    aoReceberMensagem({
      data: { type: "SET_NETWORK_QUALITY", quality: "slow" },
    });

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(ASSET_JS),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(await resposta.text()).toBe("console.log('offline')");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("FetchEvent mínimo SEM waitUntil funciona sem erro e grava o asset", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    fetchMock.mockResolvedValue(
      new RespostaBasica("console.log('sem-waituntil')", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    aoBuscar({
      request: new Request(ASSET_JS),
      respondWith,
    });

    const resposta = await respondWith.mock.calls[0][0];
    await proximoTurno();
    expect(await resposta.text()).toBe("console.log('sem-waituntil')");
    expect(caches.guardada(CACHE_APP, ASSET_JS)).toBe(true);
    expect(naoTratadas).toEqual([]);
  });
});

describe("src/sw/sw.ts — waitUntil na navegação 1ª visita sem cache", () => {
  function pedidoDeNavegacao(url: string) {
    const req = new Request(url);
    Object.defineProperty(req, "mode", { value: "navigate" });
    return req;
  }

  it("entrega o HTML 200 imediatamente e registra a gravação (navegacaoPodeGuardar + cache.put) em waitUntil", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw([
      { url: "/assets/index-v1.js" },
    ]);
    const putAdiado = criarAdiada<void>();
    caches.aoGravar((nome) =>
      nome === CACHE_APP ? putAdiado.promessa : undefined,
    );
    fetchMock.mockResolvedValue(
      new Response(HTML_VALIDO, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: pedidoDeNavegacao(ROTA_PRIMEIRA_VISITA),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe(HTML_VALIDO);

    // 1º waitUntil é de `redeOuAppGuardado`; o 2º é o da gravação do HTML no cache.
    expect(waitUntil.mock.calls.length).toBeGreaterThanOrEqual(2);
    const promessaGravacao = waitUntil.mock.calls[1][0];
    expect(promessaGravacao).toBeInstanceOf(Promise);
    const estado = rastrearEstado(promessaGravacao);

    await drenarMicrotasks();
    expect(estado()).toBe("pendente");
    expect(caches.guardada(CACHE_APP, ROTA_PRIMEIRA_VISITA)).toBe(false);

    putAdiado.resolver();
    await promessaGravacao;
    expect(estado()).toBe("resolvida");
    expect(caches.guardada(CACHE_APP, ROTA_PRIMEIRA_VISITA)).toBe(true);
    expect(naoTratadas).toEqual([]);
  });

  it("se o waitUntil tardio da gravação lançar InvalidStateError, o HTML 200 continua entregue e o cache ainda grava", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw([
      { url: "/assets/index-v1.js" },
    ]);
    fetchMock.mockResolvedValue(
      new Response(HTML_VALIDO, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );

    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const esperas: Promise<unknown>[] = [];
    const waitUntil = vi.fn((p: Promise<unknown>) => {
      if (esperas.length > 0) {
        throw new DOMException("Evento já encerrado", "InvalidStateError");
      }
      esperas.push(p);
    });

    aoBuscar({
      request: pedidoDeNavegacao(ROTA_PRIMEIRA_VISITA),
      respondWith,
      waitUntil,
    });

    const resposta = await respondWith.mock.calls[0][0];
    expect(waitUntil).toHaveBeenCalledTimes(2);
    await Promise.all(esperas);
    await proximoTurno();

    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe(HTML_VALIDO);
    expect(caches.guardada(CACHE_APP, ROTA_PRIMEIRA_VISITA)).toBe(true);
    expect(naoTratadas).toEqual([]);
  });
});
