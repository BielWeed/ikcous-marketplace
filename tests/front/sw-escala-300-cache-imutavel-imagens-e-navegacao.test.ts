import { respostaManutencao } from "@/hospedagem/porteiro";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lote 51-A (Escala 300) — provas comportamentais e de fronteira para `src/sw/sw.ts`:
 *   - T51-01(a): cache-first puro em bundles imutáveis `/assets/*` (zero fetch/waitUntil),
 *     mantendo SWR para assets sem hash e recusando cache-first para entrada corrompida.
 *   - T51-03 (defesa em profundidade): cache MISS de `/assets/*.js` ou `/assets/*.css`
 *     com 404 ou `text/html` dispara `registration.update()` best-effort dentro do `waitUntil`.
 *   - T51-01(b): `matchPreferindoAtual` prefere `CACHE_NAME` atual antes de cair para cache antigo.
 *   - T51-05: imagens Supabase Storage respeitam `slow`/`offline`, coalescem `cleanOldImageCache`,
 *     interrompem `WARM_CACHE` em `slow`/`offline` e aquecem Supabase com `Accept` + `cors`/`omit`.
 *   - T51-07: chave canônica de navegação (`/?source=pwa`, `utm_*`, `fbclid`, `gclid`, `igshid`,
 *     `mc_cid`, `mc_eid`) mantendo `fetch(event.request)` original e teto FIFO de 30 HTML em `CACHE_NAME`.
 */

type Listener = (evento: unknown) => void;
type Chave = string | Request;

const ORIGEM = "https://loja.exemplo.com";
const VERSAO = "3.0.0";
const CACHE_ATUAL = `app-cache-${VERSAO}`;
const CACHE_ANTIGO = "app-cache-2.9.9";
const CACHE_IMAGENS = "supabase-images-cache";
const SUPA = "https://exemplo.supabase.co";
const FOTO_RENDER = `${SUPA}/storage/v1/render/image/public/products/bolsa.jpg?width=320&quality=75`;
const ACCEPT_IMAGEM = "image/webp,*/*;q=0.8";
const ACCEPT_CHROME_IMG =
  "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
const VARY_PORTEIRO = "host, sec-fetch-dest, sec-fetch-mode, save-data";

class RespostaBasica extends Response {
  override get type(): ResponseType {
    return "basic";
  }
  override clone(): Response {
    const copia = super.clone();
    Object.setPrototypeOf(copia, RespostaBasica.prototype);
    return copia;
  }
}

function respostaCors(
  corpo: string,
  status = 200,
  cabecalhosExtras?: Record<string, string>,
): Response {
  const r = new Response(corpo, {
    status,
    headers: { "content-type": "image/webp", ...cabecalhosExtras },
  });
  Object.defineProperty(r, "type", { value: "cors" });
  const clonar = r.clone.bind(r);
  Object.defineProperty(r, "clone", {
    value: () => {
      const c = clonar();
      Object.defineProperty(c, "type", { value: "cors" });
      return c;
    },
  });
  return r;
}

function html(
  corpo: string,
  comFicha = true,
  cabecalhosExtras?: Record<string, string>,
): Response {
  const head = comFicha
    ? '<script type="application/json" id="ikcous-loja">{}</script>'
    : "";
  return new RespostaBasica(
    `<!doctype html><html><head>${head}</head><body>${corpo}</body></html>`,
    {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        ...cabecalhosExtras,
      },
    },
  );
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

type EntradaCache = { req: Request; res: Response };

/**
 * Simula a correspondência de `Vary` da spec W3C do Cache Storage:
 * sem `ignoreVary: true`, cada cabeçalho listado em `Vary` da resposta guardada
 * tem de bater entre o Request de consulta e o Request guardado.
 */
function casaComVary(
  consulta: Request,
  guardado: EntradaCache,
  ignoreVary?: boolean,
): boolean {
  if (ignoreVary) return true;
  const vary = guardado.res.headers.get("vary");
  if (!vary) return true;
  for (const campo of vary.split(",")) {
    const nome = campo.trim().toLowerCase();
    if (!nome) continue;
    if (nome === "*") return false;
    if (
      (consulta.headers.get(nome) ?? null) !==
      (guardado.req.headers.get(nome) ?? null)
    ) {
      return false;
    }
  }
  return true;
}

function criarCaches() {
  const gavetas = new Map<string, EntradaCache[]>();
  const chamadasKeys = new Map<string, number>();
  const chamadasDelete: Array<{ nome: string; url: string }> = [];
  const chaveUrl = (chave: Chave) =>
    new URL(typeof chave === "string" ? chave : chave.url, ORIGEM).href;
  const paraRequest = (chave: Chave) =>
    typeof chave === "string" ? new Request(chaveUrl(chave)) : chave;

  const gaveta = (nome: string) => {
    let g = gavetas.get(nome);
    if (!g) {
      g = [];
      gavetas.set(nome, g);
    }
    return g;
  };

  let interceptarKeys:
    | ((nome: string) => Promise<Request[] | undefined> | undefined)
    | null = null;
  let interceptarDelete:
    | ((nome: string, url: string) => Promise<boolean> | undefined)
    | null = null;

  const buscarNaLista = (
    lista: EntradaCache[] | undefined,
    chave: Chave,
    ignoreVary?: boolean,
  ): EntradaCache | undefined => {
    if (!lista) return undefined;
    const req = paraRequest(chave);
    const url = chaveUrl(req);
    return lista.find(
      (e) => chaveUrl(e.req) === url && casaComVary(req, e, ignoreVary),
    );
  };

  const gravarNaLista = (
    nome: string,
    chave: Chave,
    resposta: Response,
  ): void => {
    const req = paraRequest(chave);
    const url = chaveUrl(req);
    const restantes = gaveta(nome).filter(
      (e) => !(chaveUrl(e.req) === url && casaComVary(req, e, false)),
    );
    // Spec W3C Cache.put: substitui apenas entradas que casam com `Vary`;
    // se `Vary` divergir, cria uma segunda entrada duplicada.
    restantes.push({ req, res: resposta.clone() });
    gavetas.set(nome, restantes);
  };

  const removerDaLista = (
    nome: string,
    chave: Chave,
    ignoreVary?: boolean,
  ): boolean => {
    const req = paraRequest(chave);
    const url = chaveUrl(req);
    const lista = gaveta(nome);
    const restantes = lista.filter(
      (e) => !(chaveUrl(e.req) === url && casaComVary(req, e, ignoreVary)),
    );
    gavetas.set(nome, restantes);
    return restantes.length < lista.length;
  };

  const cachesFalso = {
    open: vi.fn(async (nome: string) => ({
      match: async (chave: Chave, opcoes?: { ignoreVary?: boolean }) =>
        buscarNaLista(gaveta(nome), chave, opcoes?.ignoreVary)?.res.clone(),
      put: async (chave: Chave, resposta: Response) => {
        gravarNaLista(nome, chave, resposta);
      },
      keys: async () => {
        chamadasKeys.set(nome, (chamadasKeys.get(nome) ?? 0) + 1);
        if (interceptarKeys) {
          const custom = interceptarKeys(nome);
          if (custom) {
            const lista = await custom;
            if (lista) return lista;
          }
        }
        return gaveta(nome).map((e) => e.req);
      },
      delete: async (chave: Chave, opcoes?: { ignoreVary?: boolean }) => {
        const url = chaveUrl(chave);
        chamadasDelete.push({ nome, url });
        if (interceptarDelete) {
          const custom = interceptarDelete(nome, url);
          if (custom) {
            const apagou = await custom;
            if (apagou) removerDaLista(nome, chave, opcoes?.ignoreVary);
            return apagou;
          }
        }
        return removerDaLista(nome, chave, opcoes?.ignoreVary);
      },
    })),
    match: vi.fn(
      async (
        chave: Chave,
        opcoes?: { cacheName?: string; ignoreVary?: boolean },
      ) => {
        if (opcoes?.cacheName) {
          return buscarNaLista(
            gavetas.get(opcoes.cacheName),
            chave,
            opcoes.ignoreVary,
          )?.res.clone();
        }
        for (const lista of gavetas.values()) {
          const achada = buscarNaLista(lista, chave, opcoes?.ignoreVary);
          if (achada) return achada.res.clone();
        }
        return undefined;
      },
    ),
    keys: vi.fn(async () => [...gavetas.keys()]),
    has: vi.fn(async (nome: string) => gavetas.has(nome)),
    delete: vi.fn(async (nome: string) => gavetas.delete(nome)),
  };

  return {
    cachesFalso,
    chamadasKeys: (nome: string) => chamadasKeys.get(nome) ?? 0,
    chamadasDelete,
    preencher: (nome: string, chave: Chave, resposta: Response) => {
      gravarNaLista(nome, chave, resposta);
    },
    chaves: (nome: string) => gaveta(nome).map((e) => chaveUrl(e.req)),
    contagemUrl: (nome: string, chave: Chave) => {
      const url = chaveUrl(chave);
      return gaveta(nome).filter((e) => chaveUrl(e.req) === url).length;
    },
    entrada: (nome: string, chave: Chave) =>
      gaveta(nome).find((e) => chaveUrl(e.req) === chaveUrl(chave)),
    guardada: (nome: string, chave: Chave) =>
      gaveta(nome).some((e) => chaveUrl(e.req) === chaveUrl(chave)),
    lerTexto: async (nome: string, chave: Chave) =>
      gaveta(nome)
        .find((e) => chaveUrl(e.req) === chaveUrl(chave))
        ?.res.clone()
        .text(),
    aoListarChaves: (
      fn: ((nome: string) => Promise<Request[] | undefined> | undefined) | null,
    ) => {
      interceptarKeys = fn;
    },
    aoApagar: (
      fn: ((nome: string, url: string) => Promise<boolean> | undefined) | null,
    ) => {
      interceptarDelete = fn;
    },
  };
}

async function importarSw(opcoes?: {
  update?: (() => unknown) | undefined;
  semUpdate?: boolean;
}) {
  vi.resetModules();
  const listeners = new Map<string, Listener[]>();
  const caches = criarCaches();
  const fetchMock =
    vi.fn<(alvo: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
  const updateMock = vi.fn(async () => undefined);
  const registration: Record<string, unknown> = {
    waiting: null,
    installing: null,
  };
  if (!opcoes?.semUpdate) {
    registration.update = opcoes?.update ?? updateMock;
  }

  vi.stubGlobal("self", {
    location: { origin: ORIGEM, hostname: new URL(ORIGEM).hostname },
    __WB_MANIFEST: [],
    registration,
    clients: {
      claim: vi.fn().mockResolvedValue(undefined),
      matchAll: vi.fn().mockResolvedValue([]),
    },
    addEventListener: (tipo: string, listener: Listener) =>
      listeners.set(tipo, [...(listeners.get(tipo) ?? []), listener]),
    skipWaiting: vi.fn(),
  });
  vi.stubGlobal("__APP_VERSION__", VERSAO);
  vi.stubGlobal("caches", caches.cachesFalso);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("setInterval", vi.fn());
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});

  await import("@/sw/sw");

  const [aoBuscar] = listeners.get("fetch") ?? [];
  const [aoReceberMensagem] = listeners.get("message") ?? [];
  expect(aoBuscar).toBeTypeOf("function");
  expect(aoReceberMensagem).toBeTypeOf("function");

  function avisarQualidade(quality: string) {
    aoReceberMensagem({ data: { type: "SET_NETWORK_QUALITY", quality } });
  }

  async function pedir(url: string, init?: RequestInit) {
    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({
      request: new Request(url, init),
      respondWith,
      waitUntil,
    });
    expect(respondWith).toHaveBeenCalledTimes(1);
    const resposta = await respondWith.mock.calls[0][0];
    const esperas = waitUntil.mock.calls.map(([p]) => p);
    await Promise.all(esperas);
    return { resposta, waitUntil, esperas };
  }

  async function navegar(
    caminhoOuUrl: string,
    headers?: Record<string, string>,
  ) {
    const url = caminhoOuUrl.startsWith("http")
      ? caminhoOuUrl
      : `${ORIGEM}${caminhoOuUrl}`;
    const request = new Request(url, headers ? { headers } : undefined);
    Object.defineProperty(request, "mode", { value: "navigate" });
    const respondWith = vi.fn<(p: Promise<Response>) => void>();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoBuscar({ request, respondWith, waitUntil });
    expect(respondWith).toHaveBeenCalledTimes(1);
    const resposta = await respondWith.mock.calls[0][0];
    let vistas = 0;
    while (vistas < waitUntil.mock.calls.length) {
      const lote = waitUntil.mock.calls.slice(vistas).map(([p]) => p);
      vistas = waitUntil.mock.calls.length;
      await Promise.all(lote);
    }
    return { resposta, waitUntil };
  }

  return {
    caches,
    fetchMock,
    updateMock,
    aoBuscar,
    aoReceberMensagem,
    avisarQualidade,
    pedir,
    navegar,
  };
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

describe("T51-01(a) — cache-first puro em bundles imutáveis /assets/*", () => {
  it.each([
    ["/assets/index-a1b2c3.js", "application/javascript", "console.log('js')"],
    ["/assets/index-a1b2c3.css", "text/css", "body{color:#000}"],
  ])(
    "HIT em %s (ok e não-HTML) retorna direto do cache com ZERO fetch e ZERO waitUntil",
    async (caminho, contentType, corpo) => {
      const { caches, fetchMock, pedir } = await importarSw();
      caches.preencher(
        CACHE_ATUAL,
        caminho,
        new RespostaBasica(corpo, {
          status: 200,
          headers: { "content-type": contentType },
        }),
      );
      fetchMock.mockResolvedValue(
        new RespostaBasica("rede-nao-deve-ser-chamada", {
          status: 200,
          headers: { "content-type": contentType },
        }),
      );

      const { resposta, waitUntil } = await pedir(`${ORIGEM}${caminho}`);

      expect(resposta.status).toBe(200);
      expect(await resposta.text()).toBe(corpo);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(waitUntil).not.toHaveBeenCalled();
    },
  );

  it("borda: entrada em /assets/* corrompida com text/html NÃO entra no cache-first puro e revalida da rede", async () => {
    const { caches, fetchMock, pedir } = await importarSw();
    const caminho = "/assets/index-corrompido.js";
    caches.preencher(CACHE_ATUAL, caminho, html("catch-all-errado"));
    fetchMock.mockResolvedValue(
      new RespostaBasica("console.log('js-real')", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );

    const { waitUntil } = await pedir(`${ORIGEM}${caminho}`);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(await caches.lerTexto(CACHE_ATUAL, caminho)).toBe(
      "console.log('js-real')",
    );
  });

  it("borda: entrada em /assets/* não-ok (status 500) NÃO entra no cache-first puro e revalida", async () => {
    const { caches, fetchMock, pedir } = await importarSw();
    const caminho = "/assets/index-500.js";
    caches.preencher(
      CACHE_ATUAL,
      caminho,
      new RespostaBasica("erro", {
        status: 500,
        headers: { "content-type": "application/javascript" },
      }),
    );
    fetchMock.mockResolvedValue(
      new RespostaBasica("console.log('recuperado')", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );

    await pedir(`${ORIGEM}${caminho}`);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await caches.lerTexto(CACHE_ATUAL, caminho)).toBe(
      "console.log('recuperado')",
    );
  });

  it.each([
    ["/loading.css", "text/css"],
    ["/silent-guardian.js", "application/javascript"],
    ["/icons/heart-96x96.png", "image/png"],
  ])(
    "asset SEM hash (%s) continua em SWR na rede fast (faz fetch + waitUntil e atualiza cache)",
    async (caminho, contentType) => {
      const { caches, fetchMock, pedir } = await importarSw();
      caches.preencher(
        CACHE_ATUAL,
        caminho,
        new RespostaBasica("v1", {
          status: 200,
          headers: { "content-type": contentType },
        }),
      );
      fetchMock.mockResolvedValue(
        new RespostaBasica("v2", {
          status: 200,
          headers: { "content-type": contentType },
        }),
      );

      const { resposta, waitUntil } = await pedir(`${ORIGEM}${caminho}`);

      expect(await resposta.text()).toBe("v1");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(waitUntil).toHaveBeenCalledTimes(1);
      expect(await caches.lerTexto(CACHE_ATUAL, caminho)).toBe("v2");
    },
  );
});

describe("T51-03 (defesa em profundidade) — cache MISS de /assets/*.js|css com 404 ou HTML aciona registration.update()", () => {
  it.each([
    [
      "404 em /assets/*.js",
      "/assets/chunk-antigo.js",
      () =>
        new RespostaBasica("not found", {
          status: 404,
          headers: { "content-type": "text/plain" },
        }),
      404,
    ],
    [
      "200 text/html em /assets/*.css",
      "/assets/chunk-antigo.css",
      () =>
        new RespostaBasica("<!doctype html><html>index</html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      200,
    ],
  ])(
    "MISS (%s) dispara registration.update() aguardado no waitUntil e não guarda no cache",
    async (_rotulo, caminho, criarResposta, statusEsperado) => {
      const updateAdiado = criarAdiada<void>();
      const update = vi.fn(() => updateAdiado.promessa);
      const { caches, fetchMock, aoBuscar } = await importarSw({ update });
      fetchMock.mockResolvedValue(criarResposta());

      const respondWith = vi.fn<(p: Promise<Response>) => void>();
      const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
      aoBuscar({
        request: new Request(`${ORIGEM}${caminho}`),
        respondWith,
        waitUntil,
      });

      const resposta = await respondWith.mock.calls[0][0];
      expect(resposta.status).toBe(statusEsperado);
      expect(waitUntil).toHaveBeenCalledTimes(1);
      const estado = rastrearEstado(waitUntil.mock.calls[0][0]);

      await drenarMicrotasks();
      expect(update).toHaveBeenCalledTimes(1);
      expect(estado()).toBe("pendente");

      updateAdiado.resolver();
      await waitUntil.mock.calls[0][0];
      expect(estado()).toBe("resolvida");
      expect(caches.guardada(CACHE_ATUAL, caminho)).toBe(false);
      expect(naoTratadas).toEqual([]);
    },
  );

  it("borda: registration.update() rejeitando, lançando síncrono ou ausente nunca vira unhandledRejection", async () => {
    for (const cenario of [
      {
        update: () => Promise.reject(new Error("update falhou")),
        semUpdate: false,
      },
      {
        update: () => {
          throw new Error("update sync throw");
        },
        semUpdate: false,
      },
      { update: undefined, semUpdate: true },
    ]) {
      const { fetchMock, pedir } = await importarSw(cenario);
      fetchMock.mockResolvedValue(
        new RespostaBasica("nao achou", { status: 404 }),
      );

      const { resposta } = await pedir(`${ORIGEM}/assets/sumiu-123.js`);
      await proximoTurno();

      expect(resposta.status).toBe(404);
      expect(naoTratadas).toEqual([]);
    }
  });

  it.each([
    [
      "JS válido 200",
      "/assets/ok-123.js",
      new RespostaBasica("export {}", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    ],
    [
      "erro 500 text/plain em JS",
      "/assets/erro-123.js",
      new RespostaBasica("server error", {
        status: 500,
        headers: { "content-type": "text/plain" },
      }),
    ],
    [
      "404 em imagem /assets/*.png (não js/css)",
      "/assets/banner-123.png",
      new RespostaBasica("not found", { status: 404 }),
    ],
    [
      "404 em CSS fora de /assets/",
      "/loading.css",
      new RespostaBasica("not found", { status: 404 }),
    ],
  ])(
    "controle negativo (%s): NÃO dispara registration.update()",
    async (_desc, caminho, respostaRede) => {
      const { fetchMock, updateMock, pedir } = await importarSw();
      fetchMock.mockResolvedValue(respostaRede);

      await pedir(`${ORIGEM}${caminho}`);

      expect(updateMock).not.toHaveBeenCalled();
    },
  );
});

describe("T51-01(b) — matchPreferindoAtual prefere CACHE_NAME atual com fallback para cache antigo", () => {
  it("catch-all de asset prefere CACHE_NAME atual quando o mesmo caminho existe nos dois caches", async () => {
    const { caches, fetchMock, pedir } = await importarSw();
    // Insere o cache antigo PRIMEIRO para garantir que varredura global devolveria o antigo.
    caches.preencher(
      CACHE_ANTIGO,
      "/loading.css",
      new RespostaBasica("css-antigo", {
        status: 200,
        headers: { "content-type": "text/css" },
      }),
    );
    caches.preencher(
      CACHE_ATUAL,
      "/loading.css",
      new RespostaBasica("css-atual", {
        status: 200,
        headers: { "content-type": "text/css" },
      }),
    );
    fetchMock.mockResolvedValue(
      new RespostaBasica("css-rede", {
        status: 200,
        headers: { "content-type": "text/css" },
      }),
    );

    const { resposta } = await pedir(`${ORIGEM}/loading.css`);

    expect(await resposta.text()).toBe("css-atual");
  });

  it("catch-all de asset faz fallback para o cache antigo quando o caminho só existe nele", async () => {
    const { caches, fetchMock, pedir } = await importarSw();
    caches.preencher(
      CACHE_ANTIGO,
      "/assets/legado-111.js",
      new RespostaBasica("js-legado", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );

    const { resposta } = await pedir(`${ORIGEM}/assets/legado-111.js`);

    expect(await resposta.text()).toBe("js-legado");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("paginaSemInternet prefere /offline.html do CACHE_NAME atual e faz fallback para o antigo", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ANTIGO, "/offline.html", html("offline-antigo"));
    caches.preencher(CACHE_ATUAL, "/offline.html", html("offline-atual"));
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const { resposta } = await navegar("/rota-sem-cache");

    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toContain("offline-atual");

    // Agora só existe no cache antigo: ainda recupera pelo fallback.
    const sw2 = await importarSw();
    sw2.caches.preencher(
      CACHE_ANTIGO,
      "/offline.html",
      html("offline-so-no-antigo"),
    );
    sw2.fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const res2 = await sw2.navegar("/rota-sem-cache");
    expect(await res2.resposta.text()).toContain("offline-so-no-antigo");
  });

  it("paginaGuardadaParaNavegacao prefere '/' e '/index.html' do CACHE_NAME atual", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ANTIGO, "/", html("raiz-antiga", true));
    caches.preencher(CACHE_ATUAL, "/", html("raiz-atual", true));
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const { resposta } = await navegar("/rota-nova");
    expect(await resposta.text()).toContain("raiz-atual");

    const sw2 = await importarSw();
    sw2.caches.preencher(
      CACHE_ANTIGO,
      "/index.html",
      html("index-antigo", true),
    );
    sw2.caches.preencher(CACHE_ATUAL, "/index.html", html("index-atual", true));
    sw2.fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const res2 = await sw2.navegar("/rota-nova");
    expect(await res2.resposta.text()).toContain("index-atual");
  });
});

describe("T51-05 — imagens públicas do Supabase Storage (slow/offline, coalescência e WARM_CACHE)", () => {
  it.each(["slow", "offline"])(
    "HIT em IMAGE_CACHE_NAME com rede '%s' retorna direto do cache sem fetch e sem waitUntil",
    async (qualidade) => {
      const { caches, fetchMock, avisarQualidade, pedir } = await importarSw();
      caches.preencher(CACHE_IMAGENS, FOTO_RENDER, respostaCors("foto-cache"));
      avisarQualidade(qualidade);

      const { resposta, waitUntil } = await pedir(FOTO_RENDER, {
        mode: "cors",
      });

      expect(await resposta.text()).toBe("foto-cache");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(waitUntil).not.toHaveBeenCalled();
    },
  );

  it("MISS em IMAGE_CACHE_NAME com rede 'slow' continua buscando da rede e guarda", async () => {
    const { caches, fetchMock, avisarQualidade, pedir } = await importarSw();
    fetchMock.mockResolvedValue(respostaCors("foto-nova"));
    avisarQualidade("slow");

    const { resposta } = await pedir(FOTO_RENDER, { mode: "cors" });

    expect(await resposta.text()).toBe("foto-nova");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(caches.guardada(CACHE_IMAGENS, FOTO_RENDER)).toBe(true);
  });

  it("coalescência de cleanOldImageCache: 20 fotos concorrentes evitam tempestade O(N²) e todas aguardam no waitUntil", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    for (let i = 0; i < 100; i++) {
      caches.preencher(
        CACHE_IMAGENS,
        `${SUPA}/storage/v1/object/public/products/antiga-${i}.jpg`,
        respostaCors(`antiga-${i}`),
      );
    }

    const liberarPrimeiraLimpeza = criarAdiada<boolean>();
    let primeiroDeleteTravado = false;
    caches.aoApagar((nome) => {
      if (nome === CACHE_IMAGENS && !primeiroDeleteTravado) {
        primeiroDeleteTravado = true;
        return liberarPrimeiraLimpeza.promessa;
      }
      return undefined;
    });

    fetchMock.mockImplementation(async (alvo) => {
      const url = typeof alvo === "string" ? alvo : (alvo as Request).url;
      return respostaCors(`nova-${url}`);
    });

    const waitUntils: Array<
      ReturnType<typeof vi.fn<(p: Promise<unknown>) => void>>
    > = [];
    const promessasRespondWith: Promise<Response>[] = [];
    for (let i = 0; i < 20; i++) {
      const url = `${SUPA}/storage/v1/object/public/products/nova-${i}.jpg`;
      const respondWith = vi.fn<(p: Promise<Response>) => void>();
      const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
      aoBuscar({
        request: new Request(url, { mode: "cors" }),
        respondWith,
        waitUntil,
      });
      promessasRespondWith.push(respondWith.mock.calls[0][0]);
      waitUntils.push(waitUntil);
    }

    await Promise.all(promessasRespondWith);
    await drenarMicrotasks(32);

    const promessasWaitUntil = waitUntils.map((w) => {
      expect(w).toHaveBeenCalledTimes(1);
      return w.mock.calls[0][0];
    });
    // Todas as 20 promessas de waitUntil ainda aguardam a limpeza coalescida.
    const estados = promessasWaitUntil.map(rastrearEstado);
    expect(estados.every((e) => e() === "pendente")).toBe(true);

    liberarPrimeiraLimpeza.resolver(true);
    await Promise.all(promessasWaitUntil);

    expect(estados.every((e) => e() === "resolvida")).toBe(true);
    expect(caches.chaves(CACHE_IMAGENS)).toHaveLength(100);
    // Com coalescência: 1 passagem inicial + 1 repetição = 2 chamadas a keys() (jamais 20).
    expect(caches.chamadasKeys(CACHE_IMAGENS)).toBeLessThanOrEqual(2);
    // As 20 mais antigas saíram, as 20 novas ficaram.
    expect(
      caches.guardada(
        CACHE_IMAGENS,
        `${SUPA}/storage/v1/object/public/products/antiga-0.jpg`,
      ),
    ).toBe(false);
    expect(
      caches.guardada(
        CACHE_IMAGENS,
        `${SUPA}/storage/v1/object/public/products/antiga-19.jpg`,
      ),
    ).toBe(false);
    expect(
      caches.guardada(
        CACHE_IMAGENS,
        `${SUPA}/storage/v1/object/public/products/antiga-20.jpg`,
      ),
    ).toBe(true);
    expect(
      caches.guardada(
        CACHE_IMAGENS,
        `${SUPA}/storage/v1/object/public/products/nova-19.jpg`,
      ),
    ).toBe(true);
    expect(naoTratadas).toEqual([]);
  });

  it("borda: erro em cache.keys() durante cleanOldImageCache não trava chamadas futuras nem gera unhandledRejection", async () => {
    const { caches, fetchMock, pedir } = await importarSw();
    for (let i = 0; i < 100; i++) {
      caches.preencher(
        CACHE_IMAGENS,
        `${SUPA}/storage/v1/object/public/products/antiga-${i}.jpg`,
        respostaCors("a"),
      );
    }
    let falharUmaVez = true;
    caches.aoListarChaves((nome) => {
      if (nome === CACHE_IMAGENS && falharUmaVez) {
        falharUmaVez = false;
        return Promise.reject(new Error("falha de disco"));
      }
      return undefined;
    });
    fetchMock.mockImplementation(async () => respostaCors("nova"));

    await pedir(`${SUPA}/storage/v1/object/public/products/nova-1.jpg`, {
      mode: "cors",
    });
    expect(caches.chaves(CACHE_IMAGENS)).toHaveLength(101);

    await pedir(`${SUPA}/storage/v1/object/public/products/nova-2.jpg`, {
      mode: "cors",
    });
    expect(caches.chaves(CACHE_IMAGENS)).toHaveLength(100);
    expect(naoTratadas).toEqual([]);
  });

  it.each(["slow", "offline"])(
    "WARM_CACHE não inicia nenhum fetch quando a rede já está '%s'",
    async (qualidade) => {
      const { fetchMock, avisarQualidade, aoReceberMensagem } =
        await importarSw();
      avisarQualidade(qualidade);

      const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
      aoReceberMensagem({
        data: { type: "WARM_CACHE", urls: [FOTO_RENDER, `${ORIGEM}/foto.jpg`] },
        waitUntil,
      });
      await Promise.all(waitUntil.mock.calls.map(([p]) => p));
      await proximoTurno();

      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("WARM_CACHE interrompe o loop se a rede virar 'slow' durante o aquecimento", async () => {
    const { fetchMock, avisarQualidade, aoReceberMensagem } =
      await importarSw();
    const primeiraFoto = `${SUPA}/storage/v1/object/public/products/1.jpg`;
    const segundaFoto = `${SUPA}/storage/v1/object/public/products/2.jpg`;
    const terceiraFoto = `${SUPA}/storage/v1/object/public/products/3.jpg`;
    const primeiraAdiada = criarAdiada<Response>();
    fetchMock.mockImplementation((alvo) => {
      if (alvo === primeiraFoto) return primeiraAdiada.promessa;
      return Promise.resolve(respostaCors("ok"));
    });

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoReceberMensagem({
      data: {
        type: "WARM_CACHE",
        urls: [primeiraFoto, segundaFoto, terceiraFoto],
      },
      waitUntil,
    });
    await drenarMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Rede degrada enquanto a 1ª URL ainda está em voo.
    avisarQualidade("slow");
    primeiraAdiada.resolver(respostaCors("primeira"));
    await Promise.all(waitUntil.mock.calls.map(([p]) => p));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(primeiraFoto);
  });

  it("WARM_CACHE para Supabase envia Accept WebP (sem AVIF), mode cors, credentials omit, e sob Vary: Accept casa com <img> Chrome em slow/offline e fast sem duplicar", async () => {
    const { caches, fetchMock, aoReceberMensagem, avisarQualidade, pedir } =
      await importarSw();
    fetchMock.mockResolvedValue(
      respostaCors("webp-aquecida", 200, { vary: "Accept" }),
    );

    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    aoReceberMensagem({
      data: { type: "WARM_CACHE", urls: [FOTO_RENDER] },
      waitUntil,
    });
    await Promise.all(waitUntil.mock.calls.map(([p]) => p));

    // Sem `image/avif` (compatibilidade com iOS/Safari < 16).
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(FOTO_RENDER, {
      mode: "cors",
      credentials: "omit",
      headers: { Accept: ACCEPT_IMAGEM },
    });
    expect(ACCEPT_IMAGEM).not.toContain("image/avif");
    expect(caches.contagemUrl(CACHE_IMAGENS, FOTO_RENDER)).toBe(1);

    // <img> real do Chrome envia Accept diferente; em slow/offline precisa dar HIT (zero fetch).
    fetchMock.mockClear();
    avisarQualidade("slow");
    const hitLento = await pedir(FOTO_RENDER, {
      mode: "cors",
      headers: { Accept: ACCEPT_CHROME_IMG },
    });
    expect(await hitLento.resposta.text()).toBe("webp-aquecida");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hitLento.waitUntil).not.toHaveBeenCalled();

    avisarQualidade("offline");
    const hitOffline = await pedir(FOTO_RENDER, {
      mode: "cors",
      headers: { Accept: ACCEPT_CHROME_IMG },
    });
    expect(await hitOffline.resposta.text()).toBe("webp-aquecida");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hitOffline.waitUntil).not.toHaveBeenCalled();

    // Em rede fast: dá HIT imediato e revalida sobrescrevendo sem duplicar a entrada.
    avisarQualidade("fast");
    fetchMock.mockResolvedValue(
      respostaCors("webp-revalidada", 200, { vary: "Accept" }),
    );
    const hitRapido = await pedir(FOTO_RENDER, {
      mode: "cors",
      headers: { Accept: ACCEPT_CHROME_IMG },
    });
    expect(await hitRapido.resposta.text()).toBe("webp-aquecida");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(caches.contagemUrl(CACHE_IMAGENS, FOTO_RENDER)).toBe(1);
    expect(await caches.lerTexto(CACHE_IMAGENS, FOTO_RENDER)).toBe(
      "webp-revalidada",
    );

    // WARM_CACHE repetido com a foto já guardada (Vary: Accept) não refaz fetch.
    fetchMock.mockClear();
    const waitWarm2 = vi.fn<(p: Promise<unknown>) => void>();
    aoReceberMensagem({
      data: { type: "WARM_CACHE", urls: [FOTO_RENDER] },
      waitUntil: waitWarm2,
    });
    await Promise.all(waitWarm2.mock.calls.map(([p]) => p));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(caches.contagemUrl(CACHE_IMAGENS, FOTO_RENDER)).toBe(1);
  });

  it("R12 preservada sob Vary: Accept — pedido com Authorization ou URL assinada continua fora de IMAGE_CACHE_NAME", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    caches.preencher(
      CACHE_IMAGENS,
      FOTO_RENDER,
      respostaCors("publica", 200, { vary: "Accept" }),
    );
    const respondWithAuth = vi.fn();
    aoBuscar({
      request: new Request(FOTO_RENDER, {
        mode: "cors",
        headers: {
          Accept: ACCEPT_CHROME_IMG,
          Authorization: "Bearer segredo",
        },
      }),
      respondWith: respondWithAuth,
      waitUntil: vi.fn(),
    });
    expect(respondWithAuth).not.toHaveBeenCalled();

    const respondWithSign = vi.fn();
    aoBuscar({
      request: new Request(
        `${SUPA}/storage/v1/object/sign/devolucoes/a.jpg?token=xyz`,
        { mode: "cors", headers: { Accept: ACCEPT_CHROME_IMG } },
      ),
      respondWith: respondWithSign,
      waitUntil: vi.fn(),
    });
    expect(respondWithSign).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("T51-07 — chave canônica de navegação + teto FIFO de 30 entradas HTML", () => {
  it("/?source=pwa dá HIT imediato na '/' guardada e revalida enviando a URL ORIGINAL ao porteiro", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ATUAL, "/", html("home-guardada"));
    fetchMock.mockResolvedValue(html("home-revalidada"));

    const { resposta } = await navegar("/?source=pwa");

    expect(await resposta.text()).toContain("home-guardada");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0][0] as Request).url).toBe(
      `${ORIGEM}/?source=pwa`,
    );
    // Revalidação grava na chave canônica "/" e não duplica "/?source=pwa".
    expect(await caches.lerTexto(CACHE_ATUAL, "/")).toContain(
      "home-revalidada",
    );
    expect(caches.guardada(CACHE_ATUAL, "/?source=pwa")).toBe(false);
  });

  it("remove utm_*, fbclid, gclid, igshid, mc_cid e mc_eid para cache HIT em '/' preservando fetch original", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ATUAL, "/", html("home-canonica"));
    fetchMock.mockResolvedValue(html("home-v2"));
    const rotaComCampanha =
      "/?utm_source=ig&utm_medium=story&UTM_CAMPAIGN=natal&fbclid=fb1&gclid=g1&igshid=ig1&mc_cid=c1&mc_eid=e1";

    const { resposta } = await navegar(rotaComCampanha);

    expect(await resposta.text()).toContain("home-canonica");
    expect((fetchMock.mock.calls[0][0] as Request).url).toBe(
      `${ORIGEM}${rotaComCampanha}`,
    );
    expect(caches.guardada(CACHE_ATUAL, rotaComCampanha)).toBe(false);
  });

  it("preserva parâmetros funcionais (category, id, origem e source fora da raiz) sem colidir com '/'", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ATUAL, "/", html("home"));
    fetchMock.mockImplementation(async (req) => {
      const u = new URL((req as Request).url);
      return html(`rede:${u.pathname}${u.search}`);
    });

    const bol = await navegar("/?category=Bolsas");
    expect(await bol.resposta.text()).toContain("rede:/?category=Bolsas");
    expect(caches.guardada(CACHE_ATUAL, "/?category=Bolsas")).toBe(true);

    // Campanha + category preserva category e dá HIT em /?category=Bolsas!
    const bolUtm = await navegar("/?category=Bolsas&utm_source=ig&fbclid=xyz");
    expect(await bolUtm.resposta.text()).toContain("rede:/?category=Bolsas");
    expect(
      caches.guardada(
        CACHE_ATUAL,
        "/?category=Bolsas&utm_source=ig&fbclid=xyz",
      ),
    ).toBe(false);

    const catOrigem = await navegar("/catalogo?origem=pwa");
    expect(await catOrigem.resposta.text()).toContain(
      "rede:/catalogo?origem=pwa",
    );
    expect(caches.guardada(CACHE_ATUAL, "/catalogo?origem=pwa")).toBe(true);

    // source=pwa só é removido na raiz "/", nunca em /catalogo!
    const catSource = await navegar("/catalogo?source=pwa");
    expect(await catSource.resposta.text()).toContain(
      "rede:/catalogo?source=pwa",
    );
    expect(caches.guardada(CACHE_ATUAL, "/catalogo?source=pwa")).toBe(true);

    const prod = await navegar("/order-details?id=ped-42&gclid=999");
    expect(await prod.resposta.text()).toContain(
      "rede:/order-details?id=ped-42&gclid=999",
    );
    expect(caches.guardada(CACHE_ATUAL, "/order-details?id=ped-42")).toBe(true);
  });

  it("recusa duradoura do porteiro (503 sem-loja) em /?utm_source=ig apaga tanto '/' quanto a chave original legada", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ATUAL, "/", html("home-velha"));
    caches.preencher(CACHE_ANTIGO, "/?utm_source=ig", html("legado-utm"));
    fetchMock.mockResolvedValue(respostaManutencao("sem-loja", "ausente"));

    await navegar("/?utm_source=ig");

    expect(caches.guardada(CACHE_ATUAL, "/")).toBe(false);
    expect(caches.guardada(CACHE_ANTIGO, "/?utm_source=ig")).toBe(false);
  });

  it("Vary: save-data do porteiro — visita em '/' com Save-Data: on seguida de '/?source=pwa' dá HIT sem duplicar entrada no cache", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    fetchMock
      .mockResolvedValueOnce(
        html("home-primeira", true, { vary: VARY_PORTEIRO }),
      )
      .mockResolvedValueOnce(
        html("home-revalidada", true, { vary: VARY_PORTEIRO }),
      );

    // 1ª visita em "/" com Economia de Dados ligada no Chrome Android.
    const primeira = await navegar("/", {
      "save-data": "on",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    });
    expect(await primeira.resposta.text()).toContain("home-primeira");
    expect(caches.contagemUrl(CACHE_ATUAL, "/")).toBe(1);

    // 2ª visita em "/?source=pwa" (também com Save-Data: on): HIT imediato na "/", sem duplicar!
    const segunda = await navegar("/?source=pwa", {
      "save-data": "on",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    });
    expect(await segunda.resposta.text()).toContain("home-primeira");
    expect(caches.contagemUrl(CACHE_ATUAL, "/")).toBe(1);
    expect(await caches.lerTexto(CACHE_ATUAL, "/")).toContain(
      "home-revalidada",
    );
    // O fetch ao porteiro preserva o pedido original (URL e Save-Data intactos).
    const segundoPedido = fetchMock.mock.calls[1][0] as Request;
    expect(segundoPedido.url).toBe(`${ORIGEM}/?source=pwa`);
    expect(segundoPedido.headers.get("save-data")).toBe("on");
  });

  it("Vary: save-data do porteiro — '/' guardada pelo install (headers vazios) dá HIT quando cliente navega em '/' com Save-Data: on", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(
      CACHE_ATUAL,
      "/",
      html("home-do-install", true, { vary: VARY_PORTEIRO }),
    );
    fetchMock.mockResolvedValue(
      html("home-atualizada", true, { vary: VARY_PORTEIRO }),
    );

    const { resposta } = await navegar("/", {
      "save-data": "on",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    });

    expect(await resposta.text()).toContain("home-do-install");
    expect(caches.contagemUrl(CACHE_ATUAL, "/")).toBe(1);
    expect(await caches.lerTexto(CACHE_ATUAL, "/")).toContain(
      "home-atualizada",
    );
  });

  it.each(["sem-loja", "discorda"] as const)(
    "Vary: save-data — recusa duradoura (%s) apaga entrada legada gravada sob Save-Data: on em '/'",
    async (motivo) => {
      const { caches, fetchMock, navegar } = await importarSw();
      // Entrada legada gravada por versão anterior do SW usando `event.request` com Save-Data: on.
      const chaveLegada = new Request(`${ORIGEM}/`, {
        headers: {
          "save-data": "on",
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "document",
        },
      });
      caches.preencher(
        CACHE_ATUAL,
        chaveLegada,
        html("vitrine-legada-save-data", true, { vary: VARY_PORTEIRO }),
      );
      // Mesmo existindo também uma entrada "/" limpa (headers vazios), o delete
      // com `ignoreVary: true` precisa remover AMBAS — nunca deixar a legada viva.
      caches.preencher(
        CACHE_ATUAL,
        "/",
        html("vitrine-limpa", true, { vary: VARY_PORTEIRO }),
      );
      expect(caches.contagemUrl(CACHE_ATUAL, "/")).toBe(2);
      fetchMock.mockResolvedValue(respostaManutencao(motivo, "ausente"));

      // 1ª abertura: HIT em "/" e revalidação vê o 503 duradouro.
      const primeira = await navegar("/?source=pwa");
      expect(await primeira.resposta.text()).toContain("vitrine-");
      // Tanto a entrada limpa quanto a entrada legada sob Save-Data: on somem.
      expect(caches.contagemUrl(CACHE_ATUAL, "/")).toBe(0);

      // 2ª abertura: recebe o 503 de manutenção, nunca a vitrine legada.
      const segunda = await navegar("/", { "save-data": "on" });
      expect(segunda.resposta.status).toBe(503);
      expect(segunda.resposta.headers.get("x-ikcous-porteiro")).toBe(motivo);
    },
  );

  it("otimização: revalidar rota protegida '/' (ou '/?source=pwa') não dispara poda FIFO (zero cache.keys() em CACHE_ATUAL)", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ATUAL, "/", html("home-v1"));
    for (let i = 1; i <= 30; i++) {
      caches.preencher(CACHE_ATUAL, `/item/${i}`, html(`item-${i}`));
    }
    fetchMock.mockResolvedValue(html("home-v2"));

    await navegar("/?source=pwa");

    expect(await caches.lerTexto(CACHE_ATUAL, "/")).toContain("home-v2");
    expect(caches.chamadasKeys(CACHE_ATUAL)).toBe(0);

    // Controle: navegar em rota não protegida continua disparando a poda FIFO.
    fetchMock.mockResolvedValue(html("item-31"));
    await navegar("/item/31");
    expect(caches.chamadasKeys(CACHE_ATUAL)).toBe(1);
    expect(caches.guardada(CACHE_ATUAL, "/item/1")).toBe(false);
    expect(caches.guardada(CACHE_ATUAL, "/item/31")).toBe(true);
  });

  it("teto FIFO MAX_HTML_ENTRIES = 30 poda as rotas HTML mais antigas preservando '/', '/index.html', '/offline.html' e todos os não-HTML", async () => {
    const { caches, fetchMock, navegar } = await importarSw();
    caches.preencher(CACHE_ATUAL, "/", html("raiz-protegida"));
    caches.preencher(
      CACHE_ATUAL,
      "/index.html",
      html("index-protegido", false),
    );
    caches.preencher(
      CACHE_ATUAL,
      "/offline.html",
      html("offline-protegido", false),
    );
    caches.preencher(
      CACHE_ATUAL,
      "/assets/index-abc123.js",
      new RespostaBasica("console.log(1)", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      }),
    );
    caches.preencher(
      CACHE_ATUAL,
      "/loading.css",
      new RespostaBasica("body{}", {
        status: 200,
        headers: { "content-type": "text/css" },
      }),
    );
    caches.preencher(
      CACHE_ATUAL,
      "/icons/heart-96x96.png",
      new RespostaBasica("png", {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    );

    fetchMock.mockImplementation(async (req) => {
      const u = new URL((req as Request).url);
      return html(`pagina:${u.pathname}${u.search}`);
    });

    // Navega em 35 rotas distintas (5 filtros de categoria + 30 produtos).
    const rotas = [
      ...Array.from({ length: 5 }, (_, i) => `/?category=Cat${i + 1}`),
      ...Array.from({ length: 30 }, (_, i) => `/produto/${i + 1}`),
    ];
    for (const rota of rotas) {
      await navegar(rota);
    }

    // Protegidas e não-HTML permanecem 100% intactas.
    expect(caches.guardada(CACHE_ATUAL, "/")).toBe(true);
    expect(caches.guardada(CACHE_ATUAL, "/index.html")).toBe(true);
    expect(caches.guardada(CACHE_ATUAL, "/offline.html")).toBe(true);
    expect(caches.guardada(CACHE_ATUAL, "/assets/index-abc123.js")).toBe(true);
    expect(caches.guardada(CACHE_ATUAL, "/loading.css")).toBe(true);
    expect(caches.guardada(CACHE_ATUAL, "/icons/heart-96x96.png")).toBe(true);

    // As 5 mais antigas (/?category=Cat1..5) saíram em ordem FIFO; as 30 mais recentes ficaram.
    for (let i = 1; i <= 5; i++) {
      expect(caches.guardada(CACHE_ATUAL, `/?category=Cat${i}`)).toBe(false);
    }
    for (let i = 1; i <= 30; i++) {
      expect(caches.guardada(CACHE_ATUAL, `/produto/${i}`)).toBe(true);
    }
    expect(naoTratadas).toEqual([]);
  });

  it("borda de concorrência: 10 navegações simultâneas sobre 25 rotas já guardadas coalescem a poda FIFO dentro do waitUntil", async () => {
    const { caches, fetchMock, aoBuscar } = await importarSw();
    caches.preencher(CACHE_ATUAL, "/", html("raiz"));
    for (let i = 1; i <= 25; i++) {
      caches.preencher(CACHE_ATUAL, `/p/${i}`, html(`p-${i}`));
    }
    fetchMock.mockImplementation(async (req) => {
      const u = new URL((req as Request).url);
      return html(`rede:${u.pathname}`);
    });

    const promessasWaitUntil: Promise<unknown>[] = [];
    const promessasRespondWith: Promise<Response>[] = [];
    for (let i = 26; i <= 35; i++) {
      const request = new Request(`${ORIGEM}/p/${i}`);
      Object.defineProperty(request, "mode", { value: "navigate" });
      const respondWith = vi.fn<(p: Promise<Response>) => void>();
      const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
      aoBuscar({ request, respondWith, waitUntil });
      promessasRespondWith.push(respondWith.mock.calls[0][0]);
      promessasWaitUntil.push(
        Promise.resolve().then(async () => {
          await respondWith.mock.calls[0][0];
          await Promise.all(waitUntil.mock.calls.map(([p]) => p));
        }),
      );
    }

    await Promise.all(promessasRespondWith);
    await Promise.all(promessasWaitUntil);

    expect(caches.guardada(CACHE_ATUAL, "/")).toBe(true);
    const rotasRestantes = caches
      .chaves(CACHE_ATUAL)
      .filter((u) => u.startsWith(`${ORIGEM}/p/`));
    expect(rotasRestantes).toHaveLength(30);
    expect(caches.guardada(CACHE_ATUAL, "/p/1")).toBe(false);
    expect(caches.guardada(CACHE_ATUAL, "/p/5")).toBe(false);
    expect(caches.guardada(CACHE_ATUAL, "/p/6")).toBe(true);
    expect(caches.guardada(CACHE_ATUAL, "/p/35")).toBe(true);
    expect(naoTratadas).toEqual([]);
  });
});
