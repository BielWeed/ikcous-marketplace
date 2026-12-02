import { respostaForaDoAr } from "@/hospedagem/porteiro";
import { TIPO_LOJA_FECHADA } from "@/lib/aviso-da-loja-fechada";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `src/sw/sw.ts` — CARACTERIZAÇÃO (lote Q, Q9): o que o app instalado faz hoje
 * quando o porteiro responde 503 + `x-ikcous-porteiro: em-atualizacao`, a
 * resposta da válvula "banco abaixo do nível que o build exige" (Q8, ainda NÃO
 * implementada). Este arquivo NÃO conserta nada: descreve o comportamento
 * ATUAL, e os nomes dos testes dizem o achado. Se o SW mudar para fechar o
 * buraco, os testes marcados BURACO caem de propósito — e é para reescrevê-los
 * como a cura, não para apagá-los.
 *
 * O ACHADO, em uma frase: o `em-atualizacao` NÃO está na lista de recusas
 * duradouras do SW (`STATUS_DA_RECUSA_DURADOURA`) nem na de passageiras
 * (`MOTIVOS_PASSAGEIROS_DO_PORTEIRO`). Logo, numa rota que o aparelho já
 * guardou (a cliente que usa o app instalado volta SEMPRE a rotas guardadas: a
 * `/` é guardada no install), a navegação é cache-primeiro, o 503 chega só na
 * revalidação em segundo plano e é IGNORADO: o cache fica intacto, ninguém é
 * avisado e a próxima abertura volta a vir do cache. A tela "em atualização"
 * não aparece nunca. Já numa rota NUNCA visitada o 503 passa como veio.
 *
 * Controles com a resposta REAL do porteiro: `adormecida` (apaga tudo e avisa
 * as abas, então a página fechada aparece), 503 sem cabeçalho, 503 só com
 * `x-ikcous-estado` (o SW lê apenas `x-ikcous-porteiro`) e 200.
 *
 * Mesmo molde de `sw-loja-fechada-apaga-todas-as-paginas-e-avisa-as-abas.test.ts`:
 * self falso, importação do SW dentro de cada teste e Cache Storage que guarda
 * de verdade (Maps), porque o que se prova é o que sobra em cada gaveta.
 */

type Listener = (event: unknown) => void;

const ORIGEM = "https://loja.exemplo.com";
const CACHE_ATUAL = "app-cache-fallback";
const CORPO_EM_ATUALIZACAO = "<html>Estamos atualizando a loja</html>";
const VITRINE_GUARDADA = "<html>vitrine guardada de antes</html>";
const INICIAL_GUARDADA =
  '<html><script id="ikcous-loja" type="application/json">{}</script>app guardado</html>';

const chave = (alvo: Request | string) =>
  new URL(typeof alvo === "string" ? alvo : alvo.url, ORIGEM).href;
const comTipo = (corpo: string, tipo: string) =>
  new Response(corpo, { status: 200, headers: { "content-type": tipo } });
const pagina = (corpo: string) => comTipo(corpo, "text/html; charset=utf-8");

/** A resposta da válvula como a Q8 a vai mandar: 503 + o marcador. O motivo
 * ainda não existe em `MotivoManutencao`, então a montagem é manual. */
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

/** O aparelho de quem instalou o app: a `/` com ficha (guardada no install),
 * uma rota já visitada, a "sem internet" e um asset com hash. */
function cacheStorageInicial(): Map<string, Map<string, Response>> {
  return new Map([
    [
      CACHE_ATUAL,
      new Map([
        [`${ORIGEM}/`, pagina(INICIAL_GUARDADA)],
        [`${ORIGEM}/produtos`, pagina(VITRINE_GUARDADA)],
        [`${ORIGEM}/offline.html`, pagina("<html>sem internet</html>")],
        [
          `${ORIGEM}/assets/index-abc123.js`,
          comTipo("console.log(1)", "text/javascript"),
        ],
      ]),
    ],
  ]);
}

const retrato = (gavetas: Map<string, Map<string, Response>>) =>
  Object.fromEntries(
    [...gavetas].map(([nome, gaveta]) => [nome, [...gaveta.keys()].sort()]),
  );

function montar(rede: () => Promise<Response>) {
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
    return {
      match: async (alvo: Request | string) => gaveta.get(chave(alvo))?.clone(),
      put: async (alvo: Request | string, resposta: Response) => {
        gaveta.set(chave(alvo), resposta);
      },
      delete: async (alvo: Request | string) => gaveta.delete(chave(alvo)),
      keys: async () => [...gaveta.keys()].map((url) => new Request(url)),
      addAll: async () => undefined,
    };
  };
  const aba = { id: "aba-aberta", postMessage: vi.fn() };
  const abaDaNavegacao = { id: "aba-da-navegacao", postMessage: vi.fn() };
  vi.stubGlobal("self", {
    location: { origin: ORIGEM },
    __WB_MANIFEST: [],
    addEventListener(tipo: string, fn: Listener) {
      listeners.set(tipo, [...(listeners.get(tipo) ?? []), fn]);
    },
    clients: {
      claim: vi.fn().mockResolvedValue(undefined),
      matchAll: vi.fn(async () => [aba]),
      get: vi.fn(async (id: string) =>
        id === abaDaNavegacao.id ? abaDaNavegacao : undefined,
      ),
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
  const busca = vi.fn(rede);
  vi.stubGlobal("fetch", busca);
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage() {}
      close() {}
    },
  );
  return { listeners, gavetas, busca, abas: [aba, abaDaNavegacao] };
}

/** Dispara o evento de busca e espera TUDO que o SW pendurou em `waitUntil`.
 * `respondWith` chamado ou não é parte da prova: sem ele o navegador busca
 * nativamente, sem o SW no caminho. */
async function disparar(
  listeners: Map<string, Listener[]>,
  url: string,
  navegacao: boolean,
) {
  const request = new Request(url);
  if (navegacao) Object.defineProperty(request, "mode", { value: "navigate" });
  const esperas: Promise<unknown>[] = [];
  const respondWith = vi.fn<(resposta: Promise<Response>) => void>();
  (listeners.get("fetch") ?? [])[0]({
    request,
    resultingClientId: "aba-da-navegacao",
    respondWith,
    waitUntil: (p: Promise<unknown>) => esperas.push(p),
  });
  const resposta: Response | undefined = respondWith.mock.calls[0]
    ? await respondWith.mock.calls[0][0]
    : undefined;
  let vistas = 0;
  while (vistas < esperas.length) {
    const lote = esperas.slice(vistas);
    vistas = esperas.length;
    await Promise.all(lote);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { resposta, respondWith };
}

const navegar = async (listeners: Map<string, Listener[]>, caminho: string) =>
  (await disparar(listeners, `${ORIGEM}${caminho}`, true)).resposta as Response;

const avisadas = (abas: { postMessage: ReturnType<typeof vi.fn> }[]) =>
  abas.map((a) => a.postMessage.mock.calls.length);

describe("sw.ts — 503 em-atualizacao com o app instalado (caracterização, lote Q9)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("navegação em rota JÁ GUARDADA (o caso normal de quem instalou o app)", () => {
    it("BURACO: o 503 em-atualizacao nunca chega à cliente — abre a vitrine guardada, não apaga nada e ninguém é avisado", async () => {
      const { listeners, gavetas, abas, busca } = montar(async () =>
        respostaEmAtualizacao(),
      );
      const antes = retrato(gavetas);
      await import("@/sw/sw");

      const resposta = await navegar(listeners, "/produtos");

      // A rede FOI perguntada (a revalidação rodou) e respondeu 503...
      expect(busca).toHaveBeenCalledTimes(1);
      // ...mas a cliente recebe a página guardada, com status 200.
      expect(resposta.status).toBe(200);
      expect(await resposta.text()).toBe(VITRINE_GUARDADA);
      expect(retrato(gavetas)).toEqual(antes);
      expect(avisadas(abas)).toEqual([0, 0]);
    });

    it("BURACO: a cura não vem sozinha — a abertura seguinte, com a rede ainda em 503, volta a ser a vitrine guardada", async () => {
      const { listeners } = montar(async () => respostaEmAtualizacao());
      await import("@/sw/sw");

      for (let vez = 0; vez < 3; vez++) {
        const resposta = await navegar(listeners, "/produtos");
        expect(resposta.status).toBe(200);
        expect(await resposta.text()).toBe(VITRINE_GUARDADA);
      }
    });

    it("BURACO: a `/` do app instalado (guardada no install) também abre o app guardado em vez da tela em atualização", async () => {
      const { listeners } = montar(async () => respostaEmAtualizacao());
      await import("@/sw/sw");

      const resposta = await navegar(listeners, "/");

      expect(resposta.status).toBe(200);
      expect(await resposta.text()).toBe(INICIAL_GUARDADA);
    });

    it("CONTROLE adormecida (resposta REAL do porteiro): a abertura de agora vem do cache, mas apaga TODAS as páginas e avisa as abas — o 503 aparece na recarga", async () => {
      const fechada = () =>
        respostaForaDoAr(
          {
            estado: "adormecida",
            nome: "Loja Bela",
            ref: "abcdefghijklmnopqrst",
          },
          "hit",
          undefined,
        );
      const { listeners, gavetas, abas } = montar(async () => fechada());
      await import("@/sw/sw");

      const agora = await navegar(listeners, "/produtos");
      expect(await agora.text()).toBe(VITRINE_GUARDADA);
      // Diferença para o em-atualizacao: o cache esvazia e as abas recarregam.
      expect([...(gavetas.get(CACHE_ATUAL)?.keys() ?? [])].sort()).toEqual([
        `${ORIGEM}/assets/index-abc123.js`,
        `${ORIGEM}/offline.html`,
      ]);
      for (const a of abas)
        expect(a.postMessage).toHaveBeenCalledExactlyOnceWith({
          tipo: TIPO_LOJA_FECHADA,
        });

      // A recarga que a aba faz agora encontra o cache vazio: o 503 da loja
      // fechada chega, com o cabeçalho.
      const recarga = await navegar(listeners, "/produtos");
      expect(recarga.status).toBe(503);
      expect(recarga.headers.get("x-ikcous-porteiro")).toBe("adormecida");
    });

    it("CONTROLE: 503 sem cabeçalho do porteiro — mesma coisa que o em-atualizacao hoje (vitrine guardada, cache intacto)", async () => {
      const { listeners, gavetas } = montar(
        async () => new Response("<html>pane</html>", { status: 503 }),
      );
      const antes = retrato(gavetas);
      await import("@/sw/sw");

      const resposta = await navegar(listeners, "/produtos");

      expect(await resposta.text()).toBe(VITRINE_GUARDADA);
      expect(retrato(gavetas)).toEqual(antes);
    });

    it("CONTROLE: 503 só com `x-ikcous-estado: adormecida` (sem `x-ikcous-porteiro`) NÃO conta — o SW lê apenas o cabeçalho do porteiro", async () => {
      const { listeners, gavetas, abas } = montar(
        async () =>
          new Response("<html>x</html>", {
            status: 503,
            headers: { "x-ikcous-estado": "adormecida" },
          }),
      );
      const antes = retrato(gavetas);
      await import("@/sw/sw");

      const resposta = await navegar(listeners, "/produtos");

      expect(await resposta.text()).toBe(VITRINE_GUARDADA);
      expect(retrato(gavetas)).toEqual(antes);
      expect(avisadas(abas)).toEqual([0, 0]);
    });

    it("CONTROLE 200: a vitrine guardada abre e a cópia da rota é renovada com a resposta nova da rede", async () => {
      const { listeners, gavetas } = montar(async () =>
        pagina("<html>vitrine nova</html>"),
      );
      await import("@/sw/sw");

      const resposta = await navegar(listeners, "/produtos");

      expect(await resposta.text()).toBe(VITRINE_GUARDADA);
      const renovada = gavetas.get(CACHE_ATUAL)?.get(`${ORIGEM}/produtos`);
      expect(await renovada?.text()).toBe("<html>vitrine nova</html>");
    });
  });

  describe("navegação em rota NUNCA visitada", () => {
    it("o 503 em-atualizacao chega à cliente como veio (status, cabeçalho e corpo), sem guardar nada — mesmo com o app guardado no aparelho", async () => {
      const { listeners, gavetas, abas } = montar(async () =>
        respostaEmAtualizacao(),
      );
      const antes = retrato(gavetas);
      await import("@/sw/sw");

      const resposta = await navegar(listeners, "/sobre");

      expect(resposta.status).toBe(503);
      expect(resposta.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
      expect(await resposta.text()).toBe(CORPO_EM_ATUALIZACAO);
      expect(retrato(gavetas)).toEqual(antes);
      expect(avisadas(abas)).toEqual([0, 0]);
    });

    it("CONTROLE banco-indisponivel (falha passageira): a mesma rota abre o app guardado — o em-atualizacao não está nessa lista permitida", async () => {
      const { listeners } = montar(
        async () =>
          new Response("<html>pane</html>", {
            status: 503,
            headers: { "x-ikcous-porteiro": "banco-indisponivel" },
          }),
      );
      await import("@/sw/sw");

      const resposta = await navegar(listeners, "/sobre");

      expect(resposta.status).toBe(200);
      expect(await resposta.text()).toBe(INICIAL_GUARDADA);
    });
  });

  describe("subrecursos e dados (não é navegação)", () => {
    it("API do Supabase com 503 em-atualizacao: o SW não intercepta (sem respondWith) — o 503 vai direto ao código do app", async () => {
      const { listeners, busca } = montar(async () => respostaEmAtualizacao());
      await import("@/sw/sw");

      const { respondWith } = await disparar(
        listeners,
        "https://abc.supabase.co/rest/v1/produtos?select=*",
        false,
      );

      expect(respondWith).not.toHaveBeenCalled();
      expect(busca).not.toHaveBeenCalled();
    });

    it("asset JÁ guardado com 503 em-atualizacao na rede: entrega a cópia guardada e não apaga nada", async () => {
      const { listeners, gavetas } = montar(async () =>
        respostaEmAtualizacao(),
      );
      const antes = retrato(gavetas);
      await import("@/sw/sw");

      const { resposta } = await disparar(
        listeners,
        `${ORIGEM}/assets/index-abc123.js`,
        false,
      );

      expect(resposta?.status).toBe(200);
      expect(await resposta?.text()).toBe("console.log(1)");
      expect(retrato(gavetas)).toEqual(antes);
    });

    it("arquivo do mesmo domínio NÃO guardado com 503 em-atualizacao: o 503 passa como veio e não é guardado", async () => {
      const { listeners, gavetas } = montar(async () =>
        respostaEmAtualizacao(),
      );
      const antes = retrato(gavetas);
      await import("@/sw/sw");

      const { resposta } = await disparar(
        listeners,
        `${ORIGEM}/assets/chunk-novo-999.js`,
        false,
      );

      expect(resposta?.status).toBe(503);
      expect(resposta?.headers.get("x-ikcous-porteiro")).toBe("em-atualizacao");
      expect(retrato(gavetas)).toEqual(antes);
    });
  });
});
