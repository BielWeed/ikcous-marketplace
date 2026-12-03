import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * src/sw/sw.ts — ciclo de vida dos handlers assíncronos do listener `message`.
 *
 * O navegador pode encerrar o service worker assim que o listener `message`
 * devolve o controle se o trabalho assíncrono não estiver preso em
 * `event.waitUntil(...)`. Além disso, qualquer rejeição sem `.catch(...)` vira
 * `unhandledRejection` dentro do worker.
 *
 * Este arquivo trava os três ramos assíncronos que faltavam blindar:
 *   1. `WARM_CACHE` (incluindo `await cleanOldImageCache(imgCache)` dentro de
 *      `warmSingleUrl`, para a limpeza não correr solta depois do `waitUntil`);
 *   2. `MANUAL_PURGE` (retornando `Promise.all(cacheNames.map(...))` antes de
 *      notificar `PURGE_COMPLETE` e encerrando tudo dentro do `waitUntil`);
 *   3. `SKIP_WAITING` (embrulhando `Promise.resolve(sw.skipWaiting())` em
 *      `waitUntil`, mesmo quando `skipWaiting()` devolve `undefined` ou rejeita).
 *
 * Em todos os três, o uso de `event.waitUntil?.(...)` preserva compatibilidade
 * com ambientes/testes que entregam `MessageEvent` sem `waitUntil`.
 */

type Listener = (evento: unknown) => void;

const ORIGEM = "https://loja.exemplo.com";
const VERSAO = "9.9.9";
const CACHE_APP = `app-cache-${VERSAO}`;
const CACHE_IMAGENS = "supabase-images-cache";
const URL_APP = `${ORIGEM}/foto-vitrine.jpg`;
const FOTO_SUPABASE =
  "https://exemplo.supabase.co/storage/v1/object/public/fotos/nova.jpg";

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

async function drenarMicrotasks(rodadas = 12) {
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

  let interceptarDeleteImagem:
    | ((chave: string) => Promise<boolean> | undefined)
    | null = null;

  const cachesFalso = {
    open: vi.fn(async (nome: string) => ({
      match: async (chave: string | Request) =>
        gaveta(nome).get(chaveDe(chave))?.clone(),
      put: async (chave: string | Request, resposta: Response) => {
        gaveta(nome).set(chaveDe(chave), resposta.clone());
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
    match: vi.fn(async (chave: string | Request) => {
      for (const g of gavetas.values()) {
        const achada = g.get(chaveDe(chave));
        if (achada) return achada.clone();
      }
      return undefined;
    }),
    keys: vi.fn(async () => [...gavetas.keys()]),
    delete: vi.fn(async (nome: string) => gavetas.delete(nome)),
  };

  return {
    cachesFalso,
    nomes: () => [...gavetas.keys()],
    guardada: (nome: string, chave: string) => gaveta(nome).has(chaveDe(chave)),
    preencher: (nome: string, chave: string, resposta: Response) =>
      gaveta(nome).set(chaveDe(chave), resposta),
    apagarGavetaDireto: (nome: string) => gavetas.delete(nome),
    aoApagarImagem: (
      fn: ((chave: string) => Promise<boolean> | undefined) | null,
    ) => {
      interceptarDeleteImagem = fn;
    },
  };
}

function criarCanais() {
  const canais: { nome: string; enviadas: unknown[]; fechado: boolean }[] = [];
  class CanalFalso {
    private registro: { nome: string; enviadas: unknown[]; fechado: boolean };
    constructor(nome: string) {
      this.registro = { nome, enviadas: [], fechado: false };
      canais.push(this.registro);
    }
    postMessage(dado: unknown) {
      this.registro.enviadas.push(dado);
    }
    close() {
      this.registro.fechado = true;
    }
  }
  return { canais, CanalFalso };
}

async function importarSw() {
  vi.resetModules();
  const listeners = new Map<string, Listener[]>();
  const caches = criarCaches();
  const { canais, CanalFalso } = criarCanais();
  const fetchMock = vi.fn<(alvo: Request | string) => Promise<Response>>();
  const selfFalso = {
    location: { origin: ORIGEM, hostname: new URL(ORIGEM).hostname },
    __WB_MANIFEST: [],
    registration: {
      waiting: null,
      installing: null,
      showNotification: vi.fn(async () => {}),
    },
    addEventListener: (tipo: string, listener: Listener) =>
      listeners.set(tipo, [...(listeners.get(tipo) ?? []), listener]),
    skipWaiting: vi.fn(),
  };

  vi.stubGlobal("self", selfFalso);
  vi.stubGlobal("__APP_VERSION__", VERSAO);
  vi.stubGlobal("caches", caches.cachesFalso);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("BroadcastChannel", CanalFalso);
  vi.stubGlobal("setInterval", vi.fn());
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});

  await import("@/sw/sw");

  function emitirMensagem(evento: unknown) {
    const registrados = listeners.get("message") ?? [];
    expect(registrados).toHaveLength(1);
    registrados[0](evento);
  }

  return { caches, canais, fetchMock, emitirMensagem, selfFalso };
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

describe("src/sw/sw.ts — message waitUntil em WARM_CACHE", () => {
  it("só resolve a Promise de waitUntil após o loop completo de warmSingleUrl e o cleanOldImageCache terminarem", async () => {
    const { caches, fetchMock, emitirMensagem } = await importarSw();

    // Enche a gaveta até o limite (100) para forçar cleanOldImageCache a apagar a mais antiga.
    const antigas = Array.from(
      { length: 100 },
      (_, i) =>
        `https://exemplo.supabase.co/storage/v1/object/public/fotos/antiga-${i}.jpg`,
    );
    for (const url of antigas) {
      caches.preencher(CACHE_IMAGENS, url, new Response("antiga"));
    }

    const fetchApp = criarAdiada<Response>();
    const fetchFoto = criarAdiada<Response>();
    fetchMock.mockImplementation((alvo) => {
      const url = typeof alvo === "string" ? alvo : alvo.url;
      if (url === URL_APP) return fetchApp.promessa;
      if (url === FOTO_SUPABASE) return fetchFoto.promessa;
      return Promise.reject(new Error(`URL inesperada: ${url}`));
    });

    const limpezaAdiada = criarAdiada<boolean>();
    const chavesApagadasNaLimpeza: string[] = [];
    caches.aoApagarImagem((chave) => {
      chavesApagadasNaLimpeza.push(chave);
      return limpezaAdiada.promessa;
    });

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({
      data: { type: "WARM_CACHE", urls: [URL_APP, FOTO_SUPABASE] },
      waitUntil,
    });

    expect(waitUntil).toHaveBeenCalledTimes(1);
    const promessaWaitUntil = waitUntil.mock.calls[0][0];
    expect(promessaWaitUntil).toBeInstanceOf(Promise);
    const estado = rastrearEstado(promessaWaitUntil);

    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    // 1ª URL termina, mas a 2ª ainda está buscando.
    fetchApp.resolver(new Response("app-ok", { status: 200 }));
    await drenarMicrotasks();
    expect(caches.guardada(CACHE_APP, URL_APP)).toBe(true);
    expect(estado()).toBe("pendente");

    // 2ª URL grava na gaveta e dispara cleanOldImageCache, que aguarda limpezaAdiada.
    fetchFoto.resolver(new Response("foto-ok", { status: 200 }));
    await drenarMicrotasks();
    expect(caches.guardada(CACHE_IMAGENS, FOTO_SUPABASE)).toBe(true);
    expect(chavesApagadasNaLimpeza).toEqual([antigas[0]]);
    expect(estado()).toBe("pendente");

    // Só depois da limpeza concluir é que a Promise de waitUntil pode resolver.
    limpezaAdiada.resolver(true);
    await promessaWaitUntil;
    expect(estado()).toBe("resolvida");
    expect(caches.guardada(CACHE_IMAGENS, antigas[0])).toBe(false);
    expect(naoTratadas).toEqual([]);
  });

  it("não gera unhandledRejection e resolve waitUntil se caches.open falhar", async () => {
    const { caches, emitirMensagem } = await importarSw();
    caches.cachesFalso.open.mockImplementation(() =>
      Promise.reject(new Error("quota excedida ao abrir cache")),
    );

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({
      data: { type: "WARM_CACHE", urls: [URL_APP] },
      waitUntil,
    });

    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });
});

describe("src/sw/sw.ts — message waitUntil em MANUAL_PURGE", () => {
  it("só resolve a Promise de waitUntil após todos os caches.delete terminarem e enviar PURGE_COMPLETE", async () => {
    const { caches, canais, emitirMensagem } = await importarSw();
    caches.preencher(CACHE_APP, `${ORIGEM}/a.js`, new Response("a"));
    caches.preencher(CACHE_IMAGENS, FOTO_SUPABASE, new Response("f"));

    const adiadas = new Map<string, ReturnType<typeof criarAdiada<boolean>>>();
    caches.cachesFalso.delete.mockImplementation((nome: string) => {
      const adiada = criarAdiada<boolean>();
      adiadas.set(nome, adiada);
      return adiada.promessa.then((ok) => {
        if (ok) caches.apagarGavetaDireto(nome);
        return ok;
      });
    });

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({ data: { type: "MANUAL_PURGE" }, waitUntil });

    expect(waitUntil).toHaveBeenCalledTimes(1);
    const promessaWaitUntil = waitUntil.mock.calls[0][0];
    expect(promessaWaitUntil).toBeInstanceOf(Promise);
    const estado = rastrearEstado(promessaWaitUntil);

    await drenarMicrotasks();
    expect([...adiadas.keys()].sort()).toEqual(
      [CACHE_APP, CACHE_IMAGENS].sort(),
    );
    expect(estado()).toBe("pendente");
    expect(canais.filter((c) => c.nome === "sw-messages")).toHaveLength(0);

    // Primeiro delete termina; o segundo continua em voo.
    adiadas.get(CACHE_APP)?.resolver(true);
    await drenarMicrotasks();
    expect(estado()).toBe("pendente");
    expect(canais.filter((c) => c.nome === "sw-messages")).toHaveLength(0);

    // Só após todos os caches.delete concluírem é que resolve e envia PURGE_COMPLETE.
    adiadas.get(CACHE_IMAGENS)?.resolver(true);
    await promessaWaitUntil;
    expect(estado()).toBe("resolvida");
    expect(caches.nomes()).toEqual([]);

    const aviso = canais.filter((c) => c.nome === "sw-messages");
    expect(aviso).toHaveLength(1);
    expect(aviso[0].enviadas).toEqual([{ type: "PURGE_COMPLETE" }]);
    expect(aviso[0].fechado).toBe(true);
    expect(naoTratadas).toEqual([]);
  });

  it("não gera unhandledRejection e resolve waitUntil se caches.keys falhar", async () => {
    const { caches, canais, emitirMensagem } = await importarSw();
    caches.cachesFalso.keys.mockImplementation(() =>
      Promise.reject(new Error("disco bloqueado ao listar")),
    );

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({ data: { type: "MANUAL_PURGE" }, waitUntil });

    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    await proximoTurno();
    expect(canais.filter((c) => c.nome === "sw-messages")).toHaveLength(0);
    expect(naoTratadas).toEqual([]);
  });

  it("não gera unhandledRejection e resolve waitUntil se caches.delete falhar", async () => {
    const { caches, canais, emitirMensagem } = await importarSw();
    caches.preencher(CACHE_APP, `${ORIGEM}/a.js`, new Response("a"));
    caches.cachesFalso.delete.mockImplementation(() =>
      Promise.reject(new Error("falha ao apagar cache")),
    );

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({ data: { type: "MANUAL_PURGE" }, waitUntil });

    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    await proximoTurno();
    expect(canais.filter((c) => c.nome === "sw-messages")).toHaveLength(0);
    expect(naoTratadas).toEqual([]);
  });
});

describe("src/sw/sw.ts — message waitUntil em SKIP_WAITING", () => {
  it("aguarda a Promise retornada por skipWaiting() dentro de event.waitUntil", async () => {
    const { emitirMensagem, selfFalso } = await importarSw();
    const ativacaoAdiada = criarAdiada<void>();
    selfFalso.skipWaiting.mockReturnValue(ativacaoAdiada.promessa);

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({ data: { type: "SKIP_WAITING" }, waitUntil });

    expect(selfFalso.skipWaiting).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const promessaWaitUntil = waitUntil.mock.calls[0][0];
    expect(promessaWaitUntil).toBeInstanceOf(Promise);
    const estado = rastrearEstado(promessaWaitUntil);

    await drenarMicrotasks();
    expect(estado()).toBe("pendente");

    ativacaoAdiada.resolver();
    await promessaWaitUntil;
    expect(estado()).toBe("resolvida");
    expect(naoTratadas).toEqual([]);
  });

  it("passa uma Promise para event.waitUntil mesmo quando skipWaiting() retorna undefined", async () => {
    const { emitirMensagem, selfFalso } = await importarSw();
    selfFalso.skipWaiting.mockReturnValue(undefined);

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({ data: { type: "SKIP_WAITING" }, waitUntil });

    expect(selfFalso.skipWaiting).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const promessaWaitUntil = waitUntil.mock.calls[0][0];
    expect(promessaWaitUntil).toBeInstanceOf(Promise);
    await expect(promessaWaitUntil).resolves.toBeUndefined();
    expect(naoTratadas).toEqual([]);
  });

  it("passa uma Promise tratada para event.waitUntil e não gera unhandledRejection quando skipWaiting() rejeita", async () => {
    const { emitirMensagem, selfFalso } = await importarSw();
    let chamadas = 0;
    // Função simples (não `vi.fn()`): o spy do Vitest anexa `.then` para
    // `settledResults` e mascararia uma unhandledRejection real em `sw.ts`.
    selfFalso.skipWaiting = (() => {
      chamadas += 1;
      return Promise.reject(new Error("InvalidStateError ao ativar"));
    }) as typeof selfFalso.skipWaiting;

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    emitirMensagem({ data: { type: "SKIP_WAITING" }, waitUntil });

    expect(chamadas).toBe(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });
});

describe("src/sw/sw.ts — compatibilidade quando event.waitUntil está ausente", () => {
  it("WARM_CACHE funciona sem event.waitUntil e não gera unhandledRejection quando caches.open falha", async () => {
    const { caches, emitirMensagem } = await importarSw();
    caches.cachesFalso.open.mockImplementation(() =>
      Promise.reject(new Error("sem armazenamento")),
    );

    expect(() =>
      emitirMensagem({ data: { type: "WARM_CACHE", urls: [URL_APP] } }),
    ).not.toThrow();

    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });

  it("MANUAL_PURGE funciona sem event.waitUntil (sucesso e falha sem unhandledRejection)", async () => {
    const { caches, canais, emitirMensagem } = await importarSw();
    caches.preencher(CACHE_APP, `${ORIGEM}/a.js`, new Response("a"));

    expect(() =>
      emitirMensagem({ data: { type: "MANUAL_PURGE" } }),
    ).not.toThrow();
    await proximoTurno();

    expect(caches.nomes()).toEqual([]);
    expect(canais.filter((c) => c.nome === "sw-messages")).toHaveLength(1);

    caches.cachesFalso.keys.mockImplementation(() =>
      Promise.reject(new Error("falha posterior")),
    );
    expect(() =>
      emitirMensagem({ data: { type: "MANUAL_PURGE" } }),
    ).not.toThrow();
    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });

  it("SKIP_WAITING funciona sem event.waitUntil mesmo quando skipWaiting() retorna undefined ou rejeita", async () => {
    const { emitirMensagem, selfFalso } = await importarSw();
    let chamadas = 0;
    selfFalso.skipWaiting = (() => {
      chamadas += 1;
      return undefined;
    }) as typeof selfFalso.skipWaiting;

    expect(() =>
      emitirMensagem({ data: { type: "SKIP_WAITING" } }),
    ).not.toThrow();
    expect(chamadas).toBe(1);

    // Função simples (não `vi.fn()`): sem `.catch` no SW, a rejeição dispara
    // `unhandledRejection` de verdade.
    selfFalso.skipWaiting = (() => {
      chamadas += 1;
      return Promise.reject(new Error("falha silenciosa"));
    }) as typeof selfFalso.skipWaiting;
    expect(() =>
      emitirMensagem({ data: { type: "SKIP_WAITING" } }),
    ).not.toThrow();
    expect(chamadas).toBe(2);

    await proximoTurno();
    expect(naoTratadas).toEqual([]);
  });
});
