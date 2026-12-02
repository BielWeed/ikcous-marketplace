import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FICHA_DA_LOJA_ID } from "@/config/fichaDaLojaContract";
import {
  CAMINHO_DOCUMENTO_REGEX,
  atenderPorteiro,
  respostaManutencao,
} from "@/hospedagem/porteiro";
import type {
  AmbientePorteiro,
  EntradaCacheEmAtualizacao,
} from "@/hospedagem/porteiro";
import { respostaEmAtualizacao } from "@/hospedagem/valvula-de-nivel";

/**
 * LOTE Q, Q9 (02/12/2026) — CARACTERIZAÇÃO, não conserto: o que o service
 * worker (`src/sw/sw.ts`) faz hoje quando o porteiro responde o 503
 * `em-atualizacao` da válvula de nível (`src/hospedagem/valvula-de-nivel.ts`).
 *
 * Nasceu da ressalva R1 da revisão Opus do PR #2362: a válvula vive no
 * porteiro (servidor), então o app INSTALADO, que já visitou páginas, pode
 * seguir servindo HTML/JS do cache. Cada teste abaixo prende UMA afirmação do
 * runbook `docs/runbooks/valvula-de-nivel-e-o-app-instalado.md`; se a
 * afirmação for falsa, o teste reprova. NÃO muda o SW nem o porteiro: se um
 * dia o SW passar a tratar `em-atualizacao` de outro jeito (decisão de
 * produto), estes testes reprovam DE PROPÓSITO e o runbook tem de ser
 * reescrito junto.
 *
 * COMO O 503 CHEGA AO SW: pelo PORTEIRO REAL (`atenderPorteiro`), com a
 * decisão da válvula já guardada no mapa do host (`cacheEmAtualizacao`, a
 * mesma entrada que `guardarEmAtualizacao` grava depois de uma leitura limpa
 * com banco < exigido). Assim a resposta que o SW recebe é a que o porteiro
 * monta de verdade, sem dublê de resposta. O caminho "banco abaixo do exigido
 * -> 503" em si é provado por `valvula-de-nivel-no-fluxo.test.ts`.
 *
 * Mesma montagem de `sw-so-o-par-503-mais-marcador-apaga-a-pagina-guardada
 * .test.ts`: `environment: "node"`, `self` falso, import do SW dentro de cada
 * teste e Cache Storage falso que GUARDA de verdade (um Map).
 */

type Listener = (event: unknown) => void;

const ORIGEM = "https://loja.exemplo.com";
const HOST = "loja.exemplo.com";
const REF = "abcdefghijklmnopqrst";
const CONTATO = "(11) 91234-5678";
const CACHE_DA_VERSAO = "app-cache-fallback"; // `__APP_VERSION__` ausente
const VITRINE_GUARDADA = "<html><body>vitrine guardada de antes</body></html>";
const VITRINE_COM_FICHA = `<html><head><script id="${FICHA_DA_LOJA_ID}" type="application/json">{}</script></head><body>app guardado com ficha</body></html>`;
const JS_GUARDADO = "console.log('asset guardado')";

const AMBIENTE: AmbientePorteiro = {
  VITE_SUPABASE_URL: `https://${REF}.supabase.co`,
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste",
  IKCOUS_VALVULA_DE_NIVEL: REF,
};

const chave = (alvo: Request | string) =>
  new URL(typeof alvo === "string" ? alvo : alvo.url, ORIGEM).href;

interface Montagem {
  readonly listeners: Map<string, Listener[]>;
  /** nome da gaveta -> (url -> resposta) */
  readonly gavetas: Map<string, Map<string, Response>>;
  /** Tudo que alguma gaveta recebeu por `put` (url + status). */
  readonly gravacoes: Array<{ url: string; status: number }>;
  readonly fetchMock: ReturnType<typeof vi.fn>;
  readonly aba: { postMessage: ReturnType<typeof vi.fn> };
  readonly porteiroFetch: ReturnType<typeof vi.fn<() => void>>;
  readonly skipWaiting: ReturnType<typeof vi.fn>;
}

/**
 * Monta `self`, `caches` e `fetch` falsos. `rede` é o que o `fetch` do SW
 * devolve. `versao` liga o `__APP_VERSION__` (para o teste de atualização).
 */
function montar(
  rede: (request: Request) => Promise<Response>,
  opcoes: {
    guardadas?: Record<string, Response>;
    gavetasExtras?: Record<string, Record<string, Response>>;
    manifesto?: unknown[];
  } = {},
): Montagem {
  const listeners = new Map<string, Listener[]>();
  const gavetas = new Map<string, Map<string, Response>>();
  gavetas.set(
    CACHE_DA_VERSAO,
    new Map(
      Object.entries(opcoes.guardadas ?? {}).map(([caminho, resposta]) => [
        chave(caminho),
        resposta,
      ]),
    ),
  );
  for (const [nome, conteudo] of Object.entries(opcoes.gavetasExtras ?? {}))
    gavetas.set(
      nome,
      new Map(
        Object.entries(conteudo).map(([caminho, resposta]) => [
          chave(caminho),
          resposta,
        ]),
      ),
    );
  const gravacoes: Montagem["gravacoes"] = [];

  const abrirGaveta = (nome: string) => {
    let gaveta = gavetas.get(nome);
    if (!gaveta) {
      gaveta = new Map();
      gavetas.set(nome, gaveta);
    }
    const g = gaveta;
    return {
      match: vi.fn(async (alvo: Request | string) =>
        g.get(chave(alvo))?.clone(),
      ),
      put: vi.fn(async (alvo: Request | string, resposta: Response) => {
        gravacoes.push({ url: chave(alvo), status: resposta.status });
        g.set(chave(alvo), resposta);
      }),
      delete: vi.fn(async (alvo: Request | string) => g.delete(chave(alvo))),
      keys: vi.fn(async () => [...g.keys()].map((url) => new Request(url))),
      addAll: vi.fn(async () => undefined),
      add: vi.fn(async () => undefined),
    };
  };

  const aba = { postMessage: vi.fn() };
  const skipWaiting = vi.fn();
  vi.stubGlobal("self", {
    location: { origin: ORIGEM, hostname: HOST },
    __WB_MANIFEST: opcoes.manifesto ?? [],
    addEventListener(tipo: string, fn: Listener) {
      listeners.set(tipo, [...(listeners.get(tipo) ?? []), fn]);
    },
    clients: {
      claim: vi.fn().mockResolvedValue(undefined),
      matchAll: vi.fn().mockResolvedValue([aba]),
      get: vi.fn().mockResolvedValue(undefined),
    },
    registration: { waiting: null, installing: null },
    skipWaiting,
  });
  vi.stubGlobal("caches", {
    match: vi.fn(
      async (alvo: Request | string, op?: { cacheName?: string }) => {
        const nomes = op?.cacheName ? [op.cacheName] : [...gavetas.keys()];
        for (const nome of nomes) {
          const achada = gavetas.get(nome)?.get(chave(alvo));
          if (achada) return achada.clone();
        }
        return undefined;
      },
    ),
    open: vi.fn(async (nome: string) => abrirGaveta(nome)),
    keys: vi.fn(async () => [...gavetas.keys()]),
    has: vi.fn(async (nome: string) => gavetas.has(nome)),
    delete: vi.fn(async (nome: string) => gavetas.delete(nome)),
  });
  const fetchMock = vi.fn(async (alvo: Request | string) =>
    rede(typeof alvo === "string" ? new Request(chave(alvo)) : alvo),
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage() {}
      close() {}
    },
  );
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  return {
    listeners,
    gavetas,
    gravacoes,
    fetchMock,
    aba,
    porteiroFetch: vi.fn<() => void>(),
    skipWaiting,
  };
}

/**
 * O porteiro REAL com a válvula fechada para este host (decisão guardada há
 * menos de 60 s). Sem rede: o `fetchImpl` do porteiro existe só para provar
 * que nada foi lido do banco (`porteiroFetch` não pode ser chamado).
 */
function comoOPorteiroDeUmaLojaComBancoAtras(
  m: Pick<Montagem, "porteiroFetch">,
) {
  const cacheEmAtualizacao = new Map<string, EntradaCacheEmAtualizacao>([
    [HOST, { contato: CONTATO, caderneta: "hit", quando: 1_000_000 }],
  ]);
  return (request: Request): Promise<Response> =>
    atenderPorteiro(new Request(request.url), AMBIENTE, {
      fetchImpl: (async () => {
        m.porteiroFetch();
        throw new Error("a decisão guardada não pode ler o banco");
      }) as unknown as typeof fetch,
      cache: new Map(),
      cacheEmAtualizacao,
      agora: () => 1_000_000 + 1_000,
    });
}

async function navegar(
  m: Montagem,
  caminho: string,
  init: RequestInit = {},
): Promise<Response> {
  const request = new Request(`${ORIGEM}${caminho}`, init);
  Object.defineProperty(request, "mode", { value: "navigate" });
  const esperas: Promise<unknown>[] = [];
  const respondWith = vi.fn();
  (m.listeners.get("fetch") ?? [])[0]({
    request,
    respondWith,
    waitUntil: (p: Promise<unknown>) => esperas.push(p),
  });
  const resposta = (await respondWith.mock.calls[0][0]) as Response;
  await Promise.all(esperas);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return resposta;
}

/** Pedido que NÃO é navegação (asset, `/rest/v1`...): devolve o que o SW
 * respondeu, ou `null` se ele nem interceptou (o navegador busca sozinho). */
async function pedir(
  m: Montagem,
  url: string,
  modo: RequestMode = "no-cors",
): Promise<{ resposta: Response | null; respondeu: boolean }> {
  const request = new Request(url);
  Object.defineProperty(request, "mode", { value: modo });
  const esperas: Promise<unknown>[] = [];
  const respondWith = vi.fn();
  (m.listeners.get("fetch") ?? [])[0]({
    request,
    respondWith,
    waitUntil: (p: Promise<unknown>) => esperas.push(p),
  });
  if (respondWith.mock.calls.length === 0)
    return { resposta: null, respondeu: false };
  const resposta = (await respondWith.mock.calls[0][0]) as Response;
  await Promise.all(esperas);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { resposta, respondeu: true };
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ─── 0. o que o porteiro manda ──────────────────────────────────────────────

describe("o 503 que o porteiro manda com a válvula fechada", () => {
  it("é 503, no-store, retry-after 30 e x-ikcous-porteiro: em-atualizacao, vindo do porteiro real", async () => {
    const m = montar(async () => new Response("não usado"));
    const resposta = await comoOPorteiroDeUmaLojaComBancoAtras(m)(
      new Request(`${ORIGEM}/produtos`),
    );
    expect(resposta.status).toBe(503);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(resposta.headers.get("cache-control")).toBe("no-store");
    expect(resposta.headers.get("retry-after")).toBe("30");
    expect(resposta.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    const corpo = await resposta.text();
    expect(corpo).toContain("Loja em atualização, volta em instantes.");
    expect(corpo).toContain('http-equiv="refresh" content="30"');
    // A decisão guardada não leu o banco.
    expect(m.porteiroFetch).not.toHaveBeenCalled();
  });

  it("vale para o documento, para /identidade.json e para o manifesto; asset e arquivos de raiz do build NEM CHEGAM ao porteiro (matcher)", async () => {
    const m = montar(async () => new Response("não usado"));
    const porteiro = comoOPorteiroDeUmaLojaComBancoAtras(m);
    for (const caminho of ["/", "/produtos", "/identidade.json"]) {
      const r = await porteiro(new Request(`${ORIGEM}${caminho}`));
      expect([caminho, r.status]).toEqual([caminho, 503]);
      expect(r.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    }
    const manifesto = await porteiro(
      new Request(`${ORIGEM}/manifest.webmanifest`),
    );
    expect(manifesto.status).toBe(503);

    // O porteiro só roda onde o `config.matcher` do `middleware.ts` manda.
    // Aqui, a regra do primeiro padrão (a mesma que o teste do matcher usa).
    for (const caminho of ["/", "/produtos", "/carrinho"])
      expect([caminho, CAMINHO_DOCUMENTO_REGEX.test(caminho)]).toEqual([
        caminho,
        true,
      ]);
    for (const caminho of [
      "/assets/index-abc123.js",
      "/sw.js",
      "/registerSW.js",
      "/version.json",
      "/index.html",
      "/workbox-abc123.js",
      "/icons/heart-96x96.png",
    ])
      expect([caminho, CAMINHO_DOCUMENTO_REGEX.test(caminho)]).toEqual([
        caminho,
        false,
      ]);
  });
});

// ─── 1. navegação para página JÁ visitada ───────────────────────────────────

describe("navegação para uma rota JÁ visitada, porteiro com a válvula fechada", () => {
  it("o SW abre a página GUARDADA (200), não o 503, e não a apaga nem avisa as abas", async () => {
    const m = montar(
      (request) => comoOPorteiroDeUmaLojaComBancoAtras(m)(request),
      {
        guardadas: {
          "/produtos": new Response(VITRINE_GUARDADA, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        },
      },
    );
    await import("@/sw/sw");

    const resposta = await navegar(m, "/produtos");

    // Quem a cliente vê: a vitrine de antes, não "Loja em atualização".
    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe(VITRINE_GUARDADA);
    // A rede FOI consultada (revalidação em segundo plano) e respondeu 503...
    expect(m.fetchMock).toHaveBeenCalledTimes(1);
    // ...mas a página guardada continua lá, e nada foi gravado.
    expect(m.gavetas.get(CACHE_DA_VERSAO)?.has(`${ORIGEM}/produtos`)).toBe(
      true,
    );
    expect(m.gravacoes).toEqual([]);
    // `em-atualizacao` não é "loja fora do ar": nenhuma aba é avisada.
    expect(m.aba.postMessage).not.toHaveBeenCalled();
  });

  it("recarregar (F5, e até cache: reload) repete: continua a página guardada", async () => {
    const m = montar(
      (request) => comoOPorteiroDeUmaLojaComBancoAtras(m)(request),
      { guardadas: { "/produtos": new Response(VITRINE_GUARDADA) } },
    );
    await import("@/sw/sw");

    for (const init of [{}, { cache: "reload" as RequestCache }, {}]) {
      const resposta = await navegar(m, "/produtos", init);
      expect(resposta.status).toBe(200);
      expect(await resposta.text()).toBe(VITRINE_GUARDADA);
    }
    expect(m.fetchMock).toHaveBeenCalledTimes(3);
    expect(m.gavetas.get(CACHE_DA_VERSAO)?.has(`${ORIGEM}/produtos`)).toBe(
      true,
    );
  });

  it("CONTROLE: com uma recusa DURADOURA do porteiro (sem-loja) a mesma montagem APAGA a página — o teste enxerga a diferença", async () => {
    const m = montar(async () => respostaManutencao("sem-loja", "ausente"), {
      guardadas: { "/produtos": new Response(VITRINE_GUARDADA) },
    });
    await import("@/sw/sw");

    await navegar(m, "/produtos");

    expect(m.gavetas.get(CACHE_DA_VERSAO)?.has(`${ORIGEM}/produtos`)).toBe(
      false,
    );
  });

  it("quando a válvula abre (o porteiro volta a dar 200), a revalidação troca a página guardada pela nova", async () => {
    let valvulaFechada = true;
    const m = montar(
      async (request) =>
        valvulaFechada
          ? comoOPorteiroDeUmaLojaComBancoAtras(m)(request)
          : new Response("<html>versão nova, banco em dia</html>", {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
      { guardadas: { "/produtos": new Response(VITRINE_GUARDADA) } },
    );
    await import("@/sw/sw");

    await navegar(m, "/produtos");
    expect(m.gravacoes).toEqual([]);

    valvulaFechada = false;
    await navegar(m, "/produtos"); // abre a guardada e revalida
    expect(m.gravacoes).toEqual([{ url: `${ORIGEM}/produtos`, status: 200 }]);
    const proxima = await navegar(m, "/produtos");
    expect(await proxima.text()).toBe("<html>versão nova, banco em dia</html>");
  });
});

// ─── 2. navegação NOVA (rota nunca visitada) ────────────────────────────────

describe("navegação para uma rota NUNCA visitada, porteiro com a válvula fechada", () => {
  it("primeira visita, cache vazio: a cliente recebe o 503 do porteiro como veio, e nada é guardado", async () => {
    const m = montar((request) =>
      comoOPorteiroDeUmaLojaComBancoAtras(m)(request),
    );
    await import("@/sw/sw");

    const resposta = await navegar(m, "/produtos");

    expect(resposta.status).toBe(503);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(await resposta.text()).toContain("Loja em atualização");
    // Nem a página "Sem internet" nem a "em manutenção" do SW.
    expect(resposta.headers.get("x-ikcous-porteiro")).not.toBe(
      "sem-ficha-no-cache",
    );
    expect(m.gravacoes).toEqual([]);
  });

  it("rota nova COM o app guardado (/ com ficha): o 503 também passa como veio — o app guardado NÃO abre", async () => {
    const m = montar(
      (request) => comoOPorteiroDeUmaLojaComBancoAtras(m)(request),
      {
        guardadas: {
          "/": new Response(VITRINE_COM_FICHA, {
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        },
      },
    );
    await import("@/sw/sw");

    const resposta = await navegar(m, "/rota-nova");

    expect(resposta.status).toBe(503);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
    expect(m.gravacoes).toEqual([]);
  });

  it("CONTROLE: a falha PASSAGEIRA banco-indisponivel, na mesma montagem, ABRE o app guardado (é a lista permitida do SW)", async () => {
    const m = montar(
      async () => respostaManutencao("banco-indisponivel", "ausente"),
      {
        guardadas: {
          "/": new Response(VITRINE_COM_FICHA, {
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        },
      },
    );
    await import("@/sw/sw");

    const resposta = await navegar(m, "/rota-nova");

    expect(resposta.status).toBe(200);
    expect(await resposta.text()).toBe(VITRINE_COM_FICHA);
  });

  it("recarregar a tela de atualização (meta refresh, 30 s) repete o 503 e nunca grava nada: ao voltar o 200, ele é guardado", async () => {
    let valvulaFechada = true;
    const m = montar(async (request) =>
      valvulaFechada
        ? comoOPorteiroDeUmaLojaComBancoAtras(m)(request)
        : new Response("<html>loja de volta</html>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
    );
    await import("@/sw/sw");

    expect((await navegar(m, "/produtos")).status).toBe(503);
    expect((await navegar(m, "/produtos")).status).toBe(503);
    expect(m.gravacoes).toEqual([]);

    valvulaFechada = false;
    const voltou = await navegar(m, "/produtos");
    expect(voltou.status).toBe(200);
    expect(m.gravacoes).toEqual([{ url: `${ORIGEM}/produtos`, status: 200 }]);
  });
});

// ─── 3. assets e /rest/v1 ───────────────────────────────────────────────────

describe("assets e chamadas ao banco, com a válvula fechada", () => {
  it("asset JÁ guardado: o SW devolve a cópia guardada na hora (cache primeiro), com ou sem 503 na rede", async () => {
    const m = montar(async () => new Response("não importa", { status: 503 }), {
      guardadas: {
        "/assets/index-abc123.js": new Response(JS_GUARDADO, {
          headers: { "content-type": "text/javascript" },
        }),
      },
    });
    await import("@/sw/sw");

    const { resposta, respondeu } = await pedir(
      m,
      `${ORIGEM}/assets/index-abc123.js`,
    );

    expect(respondeu).toBe(true);
    expect(resposta?.status).toBe(200);
    expect(await resposta?.text()).toBe(JS_GUARDADO);
    expect(m.gravacoes).toEqual([]); // o 503 nunca é guardado
  });

  it("asset: o SW NÃO consulta a válvula — a rede dele é o servidor estático, e uma versão nova do arquivo entra no cache sem olhar o banco", async () => {
    // Resposta de rede de verdade é `basic`; o `Response` solto do Node é
    // `default` e o SW (corretamente) não o guardaria.
    class RespostaBasica extends Response {
      override get type(): ResponseType {
        return "basic";
      }
      override clone(): Response {
        const copia = super.clone();
        Object.defineProperty(copia, "type", { value: "basic" });
        return copia;
      }
    }
    const doServidor = () =>
      new RespostaBasica("console.log('asset da versão nova')", {
        status: 200,
        headers: { "content-type": "text/javascript" },
      });
    const m = montar(async () => doServidor(), {
      guardadas: {
        "/assets/index-abc123.js": new Response(JS_GUARDADO, {
          headers: { "content-type": "text/javascript" },
        }),
      },
    });
    await import("@/sw/sw");

    const { resposta } = await pedir(m, `${ORIGEM}/assets/index-abc123.js`);

    expect(await resposta?.text()).toBe(JS_GUARDADO); // serve o guardado...
    // A regravação é promessa solta (o ramo não usa `waitUntil`): espera-se.
    await vi.waitFor(() => expect(m.gravacoes.length).toBe(1));
    expect(m.gravacoes).toEqual([
      { url: `${ORIGEM}/assets/index-abc123.js`, status: 200 },
    ]); // ...e regrava com o que o servidor tem agora
    expect(m.porteiroFetch).not.toHaveBeenCalled();
  });

  it("asset NÃO guardado e com 503 na rede: o 503 passa como veio e não é guardado", async () => {
    const m = montar((request) =>
      comoOPorteiroDeUmaLojaComBancoAtras(m)(request),
    );
    await import("@/sw/sw");

    const { resposta } = await pedir(m, `${ORIGEM}/assets/outro-def456.js`);

    expect(resposta?.status).toBe(503);
    expect(m.gravacoes).toEqual([]);
  });

  it.each([
    "https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/nivel_do_banco",
    "https://abcdefghijklmnopqrst.supabase.co/rest/v1/produtos?select=*",
    "https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/criar_pedido",
  ])(
    "%s: o SW não intercepta — nada é lido, gravado nem devolvido do cache",
    async (url) => {
      const m = montar(async () => new Response("não usado"), {
        guardadas: {},
      });
      await import("@/sw/sw");

      const { respondeu } = await pedir(m, url, "cors");

      expect(respondeu).toBe(false);
      expect(m.fetchMock).not.toHaveBeenCalled();
      expect(m.gravacoes).toEqual([]);
      expect(
        (globalThis.caches as unknown as { open: ReturnType<typeof vi.fn> })
          .open,
      ).not.toHaveBeenCalled();
    },
  );

  it("banco em domínio PRÓPRIO (outra origem que não *.supabase.co): também fica de fora — origem diferente não é interceptada", async () => {
    const m = montar(async () => new Response("não usado"));
    await import("@/sw/sw");

    const { respondeu } = await pedir(
      m,
      "https://api.da-loja.exemplo/rest/v1/produtos?select=*",
      "cors",
    );

    expect(respondeu).toBe(false);
    expect(m.fetchMock).not.toHaveBeenCalled();
  });
});

// ─── 4. a atualização do próprio SW ─────────────────────────────────────────

describe("o app instalado que ATUALIZA o service worker com a válvula fechada", () => {
  it("sw.js e version.json não passam pelo porteiro (matcher): a válvula não segura a descoberta de versão nova", () => {
    // O navegador busca `/sw.js` e o app sonda `/version.json` direto no
    // servidor estático. Ver também `porteiro-matcher.test.ts`.
    expect(CAMINHO_DOCUMENTO_REGEX.test("/sw.js")).toBe(false);
    expect(CAMINHO_DOCUMENTO_REGEX.test("/version.json")).toBe(false);
  });

  it("install + activate com o `/` em 503 `em-atualizacao`: nada novo é guardado em `/`, mas o cache da versão ANTERIOR (com as páginas) É APAGADO — e a navegação seguinte recebe o 503", async () => {
    vi.stubGlobal("__APP_VERSION__", "2.0.0");
    const m = montar(
      (request) => {
        // O `install` e o `activate` pedem `/` e `/identidade.json` ao
        // porteiro: os dois são documentos que o matcher manda para ele.
        return comoOPorteiroDeUmaLojaComBancoAtras(m)(request);
      },
      {
        gavetasExtras: {
          "app-cache-1.0.0": {
            "/produtos": new Response(VITRINE_GUARDADA, {
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
            "/": new Response(VITRINE_COM_FICHA, {
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
          },
          // As gavetas que atravessam versões (fotos, ficha) NÃO são apagadas.
          "supabase-images-cache": {},
          "ikcous-identidade": {},
        },
      },
    );
    // O manifesto de precache aqui é VAZIO (`__WB_MANIFEST: []`, o padrão de
    // `montar`): por isso o cache novo conta como completo e o `activate`
    // chega à limpeza. Com o cache novo INCOMPLETO o `activate` mantém os
    // caches antigos (`sw.ts:487-494`); este teste NÃO cobre esse caso.
    // O cache da versão 2.0.0 (nome novo) nasce vazio no `install`.
    m.gavetas.delete("app-cache-fallback");
    await import("@/sw/sw");

    const esperas: Promise<unknown>[] = [];
    const evento = { waitUntil: (p: Promise<unknown>) => esperas.push(p) };
    (m.listeners.get("install") ?? [])[0](evento);
    await Promise.all(esperas.splice(0));
    (m.listeners.get("activate") ?? [])[0](evento);
    await Promise.all(esperas.splice(0));

    // O `/` pedido ao porteiro voltou 503 e NÃO foi guardado.
    const pedidos = m.fetchMock.mock.calls.map(([alvo]) =>
      typeof alvo === "string" ? alvo : (alvo as Request).url,
    );
    expect(pedidos.some((u) => u === "/" || u === `${ORIGEM}/`)).toBe(true);
    expect(m.gavetas.get("app-cache-2.0.0")?.has(`${ORIGEM}/`) ?? false).toBe(
      false,
    );
    // A versão anterior (que tinha as páginas guardadas) foi apagada...
    expect(m.gavetas.has("app-cache-1.0.0")).toBe(false);
    // ...e as gavetas de fotos e da ficha ficaram.
    expect(m.gavetas.has("supabase-images-cache")).toBe(true);
    expect(m.gavetas.has("ikcous-identidade")).toBe(true);

    // Efeito para a cliente: a próxima navegação a uma rota que ela já visitou
    // não acha mais página guardada e recebe o 503 de atualização.
    const resposta = await navegar(m, "/produtos");
    expect(resposta.status).toBe(503);
    expect(resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
  });

  it("o arquivo do SW só CHAMA skipWaiting ao receber a mensagem SKIP_WAITING (o navegador pode ativar o worker em espera por conta própria: NÃO VERIFICADO aqui)", async () => {
    const m = montar(async () => new Response("não usado"));
    await import("@/sw/sw");

    expect(m.skipWaiting).not.toHaveBeenCalled();
    (m.listeners.get("message") ?? [])[0]({ data: { type: "SKIP_WAITING" } });
    expect(m.skipWaiting).toHaveBeenCalledTimes(1);
  });
});

// ─── 5. o que o SW sabe sobre o motivo ──────────────────────────────────────

describe("o SW trata `em-atualizacao` como motivo DESCONHECIDO", () => {
  it("a mesma resposta, montada sozinha (sem o porteiro), tem o mesmo comportamento — a decisão é do cabeçalho, não do corpo", async () => {
    const m = montar(async () => respostaEmAtualizacao(CONTATO), {
      guardadas: { "/produtos": new Response(VITRINE_GUARDADA) },
    });
    await import("@/sw/sw");

    const resposta = await navegar(m, "/produtos");

    expect(await resposta.text()).toBe(VITRINE_GUARDADA);
    expect(m.gavetas.get(CACHE_DA_VERSAO)?.has(`${ORIGEM}/produtos`)).toBe(
      true,
    );
    expect(m.aba.postMessage).not.toHaveBeenCalled();
  });
});
