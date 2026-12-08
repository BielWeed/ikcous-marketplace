// @vitest-environment jsdom
//
// Os TRÊS canais convergentes e a subordinação do sentinela (issue #92,
// aceite 1).
//
// Hoje o listener de 'error' vive num chunk LAZY (PWAUpdateGate via
// React.lazy em App.tsx): no boot inicial ele não existe, e se o chunk que
// falhar for o dele próprio, o mecanismo que deveria recuperá-lo nem acorda.
// Pior: 'unhandledrejection' — a forma canônica do Vite para import()
// dinâmico FORA do render — não é escutado por NINGUÉM.
//
// O conserto: `instalarCanaisDeErroChunk()` registra 'error' e
// 'unhandledrejection' UMA única vez no main.tsx (chunk inicial, nunca
// lazy), ambos decidindo pela MESMA chave sincrona do boundary — quem chega
// segundo vira no-op. O sentinela deixa de ser porta paralela: pede recarga
// pela mesma chave e tenta o waiting ANTES de desregistrar ninguém.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  haRecargaPendente,
  limparRecargaPendente,
} from "@/lib/atualizacao/recarga-pendente";
import { definirAvaliadorDeMomentoSeguro } from "@/lib/atualizacao/veto-de-recarga";
import {
  CHAVE_RECUPERACAO_CHUNK,
  JANELA_RECUPERACAO_CHUNK_MS,
  instalarCanaisDeErroChunk,
  reportarErroChunk,
} from "@/lib/recuperacao-chunk";
import { recuperarPulsoPerdido } from "@/pwa-sentinel";

// Mesmo literal da VERSÃO de fallback do módulo, duplicado de propósito.
const VERSAO_FALLBACK_DO_APP = "0.0.0-dev";
const CHAVE_ATIVA = `${CHAVE_RECUPERACAO_CHUNK}:0.0.0-dev`;

const reloadEspiao = vi.fn();
const replaceEspiao = vi.fn();

interface RegistroFalso {
  waiting: { postMessage: ReturnType<typeof vi.fn> } | null;
  unregister: ReturnType<typeof vi.fn>;
}

function instalarServiceWorkerFalso(registros: RegistroFalso[]) {
  const falso = {
    getRegistrations: vi.fn(async () => registros),
    getRegistration: vi.fn(async () => registros.at(0)),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    controller: null,
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: falso,
  });
  return falso;
}

function instalarSondaDeRede(ok: boolean) {
  vi.stubGlobal(
    "fetch",
    ok
      ? vi.fn(
          async () =>
            new Response(JSON.stringify({ version: "1.0.0-x" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
        )
      : vi.fn(
          async () =>
            new Response("<html>portal</html>", {
              status: 200,
              headers: { "content-type": "text/html" },
            }),
        ),
  );
}

function despacharErro(mensagem: string) {
  window.dispatchEvent(new ErrorEvent("error", { message: mensagem }));
}

function despacharRejeicao(reason: unknown) {
  // jsdom não tem construtor de PromiseRejectionEvent para dispatch manual:
  // um Event com `reason` anexado é o mesmo contrato que o listener lê.
  const evento = new Event("unhandledrejection") as Event & {
    reason?: unknown;
    promise?: Promise<unknown>;
  };
  evento.reason = reason;
  evento.promise = Promise.reject(reason).catch(() => {});
  window.dispatchEvent(evento);
}

const ORIGEM_PADRAO = "http://localhost:3000";

function despacharErroDeElemento(elemento: HTMLElement) {
  document.head.appendChild(elemento);
  elemento.dispatchEvent(new Event("error", { bubbles: false }));
}

function despacharPreloadError(payload: unknown): Event {
  const evento = new Event("vite:preloadError", {
    cancelable: true,
  }) as Event & { payload?: unknown };
  evento.payload = payload;
  window.dispatchEvent(evento);
  return evento;
}

/** A execução da decisão é async e passa por Response.json()/caches — que
 * resolvem em MACROTASK do runtime, não em microtarefa. Dois ticks de
 * setTimeout drenam tudo pendurado. */
async function drenarTarefas() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  reloadEspiao.mockClear();
  replaceEspiao.mockClear();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      origin: ORIGEM_PADRAO,
      href: `${ORIGEM_PADRAO}/loja?source=pwa`,
      pathname: "/loja",
      search: "?source=pwa",
      reload: reloadEspiao,
      replace: replaceEspiao,
    },
  });
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
  vi.stubGlobal(
    "localStorage",
    (() => {
      const armazem = new Map<string, string>();
      return {
        getItem: (chave: string) => armazem.get(chave) ?? null,
        setItem: (chave: string, valor: string) => {
          armazem.set(chave, String(valor));
        },
        removeItem: (chave: string) => {
          armazem.delete(chave);
        },
        clear: () => {
          armazem.clear();
        },
      };
    })(),
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  definirAvaliadorDeMomentoSeguro(null);
  limparRecargaPendente();
});

afterEach(() => {
  definirAvaliadorDeMomentoSeguro(null);
  limparRecargaPendente();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("instalarCanaisDeErroChunk — dois canais globais, uma chave", () => {
  it("evento 'error' de chunk engaja a recuperação (reload seco, sem SW) UMA vez", async () => {
    const desinstalar = instalarCanaisDeErroChunk();

    despacharErro("Loading chunk 7 failed");
    await drenarTarefas();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(localStorage.getItem(CHAVE_ATIVA) ?? "null") as unknown,
    ).toEqual({
      versao: VERSAO_FALLBACK_DO_APP,
      count: 1,
      lastAt: expect.any(Number),
    });

    desinstalar();
  });

  it("SEGUNDO canal com o mesmo erro é no-op — a corrida entre boundary e listener acabou", async () => {
    const desinstalar = instalarCanaisDeErroChunk();

    despacharErro("Failed to fetch dynamically imported module: /a.js");
    await drenarTarefas();
    expect(reloadEspiao).toHaveBeenCalledTimes(1);

    // O MESMO erro atravessando o outro canal (boundary já capturou, ou o
    // evento 'error' chegou junto com a rejeição) não engaja de novo.
    despacharRejeicao(
      new Error("Failed to fetch dynamically imported module: /a.js"),
    );
    await drenarTarefas();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    desinstalar();
  });

  it("'unhandledrejection' com reason Error de chunk engaja — o canal que não existia", async () => {
    // 2º degrau já consumido há 20s: a rejeição engaja o PURGE (degrau 3),
    // com rede verificada → navegação por replace.
    localStorage.setItem(
      CHAVE_RECUPERACAO_CHUNK,
      JSON.stringify({
        versao: VERSAO_FALLBACK_DO_APP,
        count: 1,
        lastAt: Date.now() - 20000,
      }),
    );
    instalarSondaDeRede(true);
    instalarServiceWorkerFalso([]);
    vi.stubGlobal("caches", {
      keys: vi.fn(async () => []),
      delete: vi.fn(async () => true),
    });
    const desinstalar = instalarCanaisDeErroChunk();

    despacharRejeicao(
      new TypeError("Failed to fetch dynamically imported module: /tela.js"),
    );
    await drenarTarefas();

    expect(replaceEspiao).toHaveBeenCalledTimes(1);
    desinstalar();
  });

  it("erro que NÃO é de chunk não consome a guarda e não recarrega", () => {
    const desinstalar = instalarCanaisDeErroChunk();

    despacharErro("Cannot read properties of undefined (reading 'map')");
    despacharRejeicao(new Error("Request failed with status 500"));

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_RECUPERACAO_CHUNK)).toBeNull();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
    desinstalar();
  });

  it("o desinstalador devolvido remove os listeners ('error' em capture, 'unhandledrejection' e 'vite:preloadError')", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const desinstalar = instalarCanaisDeErroChunk();
    expect(addSpy).toHaveBeenCalledWith("error", expect.any(Function), true);
    expect(addSpy).toHaveBeenCalledWith(
      "vite:preloadError",
      expect.any(Function),
    );

    desinstalar();
    expect(removeSpy).toHaveBeenCalledWith("error", expect.any(Function), true);
    expect(removeSpy).toHaveBeenCalledWith(
      "vite:preloadError",
      expect.any(Function),
    );

    despacharErro("Loading chunk 1 failed");
    const script = document.createElement("script");
    script.setAttribute("src", "/assets/foo-123.js");
    despacharErroDeElemento(script);
    despacharPreloadError(
      new Error("Unable to preload CSS for /assets/foo-123.css"),
    );

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_RECUPERACAO_CHUNK)).toBeNull();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
  });

  it("captura erro de <script src='/assets/foo-123.js'> na fase capture (bubbles: false)", async () => {
    const desinstalar = instalarCanaisDeErroChunk();

    const script = document.createElement("script");
    script.setAttribute("src", "/assets/foo-123.js");
    despacharErroDeElemento(script);
    await drenarTarefas();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(localStorage.getItem(CHAVE_ATIVA) ?? "null") as unknown,
    ).toEqual({
      versao: VERSAO_FALLBACK_DO_APP,
      count: 1,
      lastAt: expect.any(Number),
    });
    desinstalar();
  });

  it.each([
    ["stylesheet", "/assets/estilo-789.css"],
    ["alternate stylesheet", `${ORIGEM_PADRAO}/assets/tema-001.css`],
  ])(
    "captura erro de <link rel='%s' href='%s'> na fase capture (bubbles: false)",
    async (rel, href) => {
      const desinstalar = instalarCanaisDeErroChunk();

      const link = document.createElement("link");
      link.setAttribute("rel", rel);
      link.setAttribute("href", href);
      despacharErroDeElemento(link);
      await drenarTarefas();

      expect(reloadEspiao).toHaveBeenCalledTimes(1);
      desinstalar();
    },
  );

  it("ignora script de terceiro, <img>, <link rel='icon'|'modulepreload'>, caminho fora de /assets/ e path traversal", async () => {
    const desinstalar = instalarCanaisDeErroChunk();

    const criarElemento = (
      tag: "script" | "link" | "img",
      atributos: Record<string, string>,
    ) => {
      const el = document.createElement(tag);
      for (const [k, v] of Object.entries(atributos)) {
        el.setAttribute(k, v);
      }
      return el;
    };

    const ignorados = [
      criarElemento("script", { src: "https://sdk.mercadopago.com/js/v2" }),
      criarElemento("script", {
        src: "https://cdn.terceiro.invalid/assets/chunk.js",
      }),
      criarElemento("script", { src: "//cdn.terceiro.invalid/assets/x.js" }),
      criarElemento("script", { src: "/outro/x.js" }),
      criarElemento("script", { src: "/assets-outro/x.js" }),
      criarElemento("script", { src: "/assets/../outro/x.js" }),
      criarElemento("script", { src: "" }),
      criarElemento("img", { src: "/assets/logo-123.png" }),
      criarElemento("link", { rel: "icon", href: "/assets/favicon.ico" }),
      // `<link rel="modulepreload">` é dica especulativa injetada pelo
      // `__vitePreload` sem aguardar load/error; falha real do módulo já é
      // capturada por `<script>`, `vite:preloadError`, `unhandledrejection` ou
      // ErrorBoundary.
      criarElemento("link", {
        rel: "modulepreload",
        href: "/assets/bar-456.js",
      }),
      criarElemento("link", {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/assets/font.css",
      }),
      criarElemento("link", { rel: "stylesheet", href: "/loading.css" }),
    ];

    for (const el of ignorados) {
      despacharErroDeElemento(el);
    }
    await drenarTarefas();

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
    desinstalar();
  });

  it("falha fechado (ignora recurso) quando window.location.origin está ausente ou é 'null'", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        origin: "null",
        pathname: "/loja",
        search: "",
        reload: reloadEspiao,
        replace: replaceEspiao,
      },
    });
    const desinstalar = instalarCanaisDeErroChunk();

    const script = document.createElement("script");
    script.setAttribute("src", "/assets/foo-123.js");
    expect(() => despacharErroDeElemento(script)).not.toThrow();
    await drenarTarefas();

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
    desinstalar();
  });

  it.each([
    [
      "Error",
      new Error("Unable to preload CSS for /assets/HomeView-abc123.css"),
    ],
    [
      "string",
      "Failed to fetch dynamically imported module: /assets/CartView-xyz.js",
    ],
  ])(
    "captura 'vite:preloadError' com payload %s sem chamar preventDefault()",
    async (_tipo, payload) => {
      const desinstalar = instalarCanaisDeErroChunk();

      const evento = despacharPreloadError(payload);
      await drenarTarefas();

      expect(evento.defaultPrevented).toBe(false);
      expect(reloadEspiao).toHaveBeenCalledTimes(1);
      desinstalar();
    },
  );

  it("'vite:preloadError' offline ou com cota esgotada NÃO chama preventDefault() para o ErrorBoundary abrir", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    const desinstalar = instalarCanaisDeErroChunk();

    const eventoOffline = despacharPreloadError(
      new Error("Unable to preload CSS for /assets/HomeView-abc123.css"),
    );
    await drenarTarefas();

    expect(eventoOffline.defaultPrevented).toBe(false);
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();

    // Online com cota esgotada (count=2): continua sem chamar preventDefault().
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
    localStorage.setItem(
      CHAVE_RECUPERACAO_CHUNK,
      JSON.stringify({
        versao: VERSAO_FALLBACK_DO_APP,
        count: 2,
        lastAt: Date.now() - 30_000,
      }),
    );
    const eventoRecusado = despacharPreloadError(
      new Error("Unable to preload CSS for /assets/HomeView-abc123.css"),
    );
    await drenarTarefas();

    expect(eventoRecusado.defaultPrevented).toBe(false);
    expect(reloadEspiao).not.toHaveBeenCalled();
    desinstalar();
  });

  it("'vite:preloadError' com payload que não é de chunk não engaja e não chama preventDefault()", async () => {
    const desinstalar = instalarCanaisDeErroChunk();

    for (const payload of [
      new Error("Erro de validação comum"),
      "Request failed with status 500",
      null,
      undefined,
      42,
      {},
    ]) {
      const evento = despacharPreloadError(payload);
      expect(evento.defaultPrevented).toBe(false);
    }
    await drenarTarefas();

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
    desinstalar();
  });

  it("'vite:preloadError' seguido de 'unhandledrejection' do mesmo erro engaja apenas 1 vez (chave compartilhada)", async () => {
    const desinstalar = instalarCanaisDeErroChunk();
    const erro = new Error(
      "Failed to fetch dynamically imported module: /assets/Checkout-1.js",
    );

    const evento = despacharPreloadError(erro);
    // Quem consumiu a guarda síncrona foi o vite:preloadError, antes da rejeição.
    expect(localStorage.getItem(CHAVE_ATIVA)).not.toBeNull();
    despacharRejeicao(erro);
    await drenarTarefas();

    expect(evento.defaultPrevented).toBe(false);
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    desinstalar();
  });

  it("<link> e <script> de /assets/ OFFLINE não gravam CHAVE_ATIVA, não marcam recargaPendente e não recarregam", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    const desinstalar = instalarCanaisDeErroChunk();

    const script = document.createElement("script");
    script.setAttribute("src", "/assets/foo-123.js");
    despacharErroDeElemento(script);

    const link = document.createElement("link");
    link.setAttribute("rel", "stylesheet");
    link.setAttribute("href", "/assets/bar-456.css");
    despacharErroDeElemento(link);
    await drenarTarefas();

    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
    expect(haRecargaPendente()).toBe(false);
    desinstalar();
  });

  it.each(["script", "link", "vite:preloadError"] as const)(
    "canal '%s' sob veto T28-01 marca recargaPendente SEM consumir CHAVE_ATIVA",
    async (canal) => {
      definirAvaliadorDeMomentoSeguro(() => false);
      const desinstalar = instalarCanaisDeErroChunk();

      if (canal === "script") {
        const script = document.createElement("script");
        script.setAttribute("src", "/assets/foo-123.js");
        despacharErroDeElemento(script);
      } else if (canal === "link") {
        const link = document.createElement("link");
        link.setAttribute("rel", "stylesheet");
        link.setAttribute("href", "/assets/bar-456.css");
        despacharErroDeElemento(link);
      } else {
        const evento = despacharPreloadError(
          new Error("Unable to preload CSS for /assets/Checkout-abc.css"),
        );
        expect(evento.defaultPrevented).toBe(false);
      }
      await drenarTarefas();

      expect(reloadEspiao).not.toHaveBeenCalled();
      expect(haRecargaPendente()).toBe(true);
      expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
      desinstalar();
    },
  );
});

describe("recuperarPulsoPerdido — o sentinela subordinado à chave única", () => {
  function criarRegistro(comWaiting: boolean): RegistroFalso {
    return {
      waiting: comWaiting ? { postMessage: vi.fn() } : null,
      unregister: vi.fn(async () => true),
    };
  }

  it("com waiting pronto: SKIP_WAITING e NENHUM desregistro; reload só quando o novo assume", async () => {
    const registro = criarRegistro(true);
    const sw = instalarServiceWorkerFalso([registro]);

    const promessa = recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);
    // getRegistration é async: descarregar as microtarefas antes de
    // procurar o listener de controllerchange.
    await Promise.resolve();
    await Promise.resolve();

    const assinatura = sw.addEventListener.mock.calls.find(
      ([evento]) => evento === "controllerchange",
    );
    expect(assinatura).toBeDefined();
    expect(registro.waiting?.postMessage).toHaveBeenCalledWith({
      type: "SKIP_WAITING",
    });

    (assinatura?.at(1) as () => void)();
    await promessa;

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("pwa_reload_reason")).toBe(
      "recuperacao-sentinela",
    );
    expect(registro.unregister).not.toHaveBeenCalled();
  });

  it("sem waiting e com rede verificada: desregistra e recarrega (o último recurso de sempre)", async () => {
    instalarSondaDeRede(true);
    const registro = criarRegistro(false);
    instalarServiceWorkerFalso([registro]);

    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);

    expect(registro.unregister).toHaveBeenCalledTimes(1);
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
  });

  it("sem waiting e com PORTAL CATIVO (200 text/html): NÃO desregistra o SW offline nem recarrega", async () => {
    instalarSondaDeRede(false);
    const registro = criarRegistro(false);
    instalarServiceWorkerFalso([registro]);

    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);

    expect(registro.unregister).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("sem waiting e OFFLINE (fetch rejeita): NÃO desregistra o SW offline nem recarrega", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const registro = criarRegistro(false);
    instalarServiceWorkerFalso([registro]);

    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);

    expect(registro.unregister).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("2+ ticks offline e portal cativo NÃO queimam o orçamento compartilhado: ao voltar online, sentinela e reportarErroChunk() funcionam", async () => {
    vi.useFakeTimers();
    const T0 = 1_700_000_000_000;
    vi.setSystemTime(T0);
    const registro = criarRegistro(false);
    instalarServiceWorkerFalso([registro]);

    // Tick 1 offline (0s)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);

    // Tick 2 em portal cativo (30s depois — fora da janela de 15s)
    vi.setSystemTime(T0 + 30_000);
    instalarSondaDeRede(false);
    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);

    // Tick 3 offline (60s depois)
    vi.setSystemTime(T0 + 60_000);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);

    // Zero tentativas gastas offline/cativo: nada gravado na chave compartilhada.
    expect(registro.unregister).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();

    // A internet volta (90s): o sentinela recupera normalmente (1ª tentativa)...
    vi.setSystemTime(T0 + 90_000);
    instalarSondaDeRede(true);
    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);
    expect(registro.unregister).toHaveBeenCalledTimes(1);
    expect(reloadEspiao).toHaveBeenCalledTimes(1);

    // ...e reportarErroChunk() continua com a 2ª tentativa viva depois da janela!
    expect(
      reportarErroChunk(T0 + 90_000 + JANELA_RECUPERACAO_CHUNK_MS, true),
    ).toEqual({
      dono: true,
      acao: "purge",
    });
  });

  it("sem waiting: se ChunkLoadError engaja enquanto a sonda de rede do sentinela está em voo, sentinela NÃO desregistra por cima", async () => {
    const registro = criarRegistro(false);
    instalarServiceWorkerFalso([registro]);
    const { promise: respostaSonda, resolve: resolverSonda } =
      Promise.withResolvers<Response>();
    const { promise: iniciouSonda, resolve: marcarInicioSonda } =
      Promise.withResolvers<void>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        marcarInicioSonda();
        return respostaSonda;
      }),
    );

    const promessa = recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);
    await iniciouSonda;

    // Enquanto a sonda estava em voo, o canal de chunk assumiu a chave única.
    expect(reportarErroChunk(Date.now(), true)).toEqual({
      dono: true,
      acao: "ciclo-sw",
    });

    resolverSonda(
      new Response(JSON.stringify({ version: "1.0.0-x" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await promessa;

    expect(registro.unregister).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("recuperação de chunk engajada há 5s: o sentinela NÃO atira por cima (aceite 1)", async () => {
    localStorage.setItem(
      CHAVE_RECUPERACAO_CHUNK,
      JSON.stringify({
        versao: VERSAO_FALLBACK_DO_APP,
        count: 1,
        lastAt: Date.now() - 5000,
      }),
    );
    const registro = criarRegistro(true);
    instalarServiceWorkerFalso([registro]);

    await recuperarPulsoPerdido([
      registro as unknown as ServiceWorkerRegistration,
    ]);

    expect(registro.unregister).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(registro.waiting?.postMessage).not.toHaveBeenCalled();
  });
});
