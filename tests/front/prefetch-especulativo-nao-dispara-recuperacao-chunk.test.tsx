// @vitest-environment jsdom
//
// Regressão real do CI PWA (run 47201060570 — e2e/pwa-fluxo-atualizacao.spec.ts):
// Após deploy v1 -> v2, um prefetch especulativo em segundo plano
// (`prefetchView`, disparado por `usePredictiveNavigation`,
// `useBehavioralPrefetch` ou hover/touch) bate em 404 nos chunks da v1.
// Mesmo com `.catch()` na Promise, o `__vitePreload` do Vite:
//   1. injeta `<link rel="modulepreload">` sem aguardar load/error (cujo erro
//      pode disparar dezenas de ms DEPOIS do `.finally()` da Promise);
//   2. injeta `<link rel="stylesheet">` aguardado antes de rejeitar;
//   3. dispara `window.dispatchEvent("vite:preloadError")` sincronamente antes
//      de relançar o erro para o `.catch()`.
//
// Invariante de produção: um prefetch especulativo falhando com 404 NUNCA pode
// forçar reload da tela viva, enviar SKIP_WAITING, marcar `recargaPendente` ou
// consumir a chave única de recuperação (`pwa_chunk_recovery:<versao>`), tanto
// com SW já em `waiting` quanto antes de o SW descobrir o deploy.
// Erros REAIS (navegação via `prefetchViewPromise`, `GlobalErrorBoundary`,
// `unhandledrejection`, `<script>` ou `<link rel="stylesheet">` fora de
// prefetch) continuam engajando normalmente.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlobalErrorBoundary } from "@/components/ui/custom/GlobalErrorBoundary";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { definirEstadoDaAtualizacao } from "@/lib/atualizacao/estado-da-atualizacao";
import {
  haRecargaPendente,
  limparRecargaPendente,
} from "@/lib/atualizacao/recarga-pendente";
import { definirAvaliadorDeMomentoSeguro } from "@/lib/atualizacao/veto-de-recarga";
import {
  CHAVE_RECUPERACAO_CHUNK,
  haPrefetchEspeculativoEmVoo,
  instalarCanaisDeErroChunk,
  marcarPrefetchEspeculativo,
} from "@/lib/recuperacao-chunk";

const ORIGEM_PADRAO = "http://localhost:3000";
const CHAVE_ATIVA = `${CHAVE_RECUPERACAO_CHUNK}:0.0.0-dev`;

const rede = vi.hoisted(() => ({ lenta: false }));

vi.mock("@/hooks/useNetworkAdaptive", () => ({
  useNetworkAdaptive: () => ({ isSlow: () => rede.lenta }),
}));

const reloadEspiao = vi.fn();
const replaceEspiao = vi.fn();

function instalarSwComWaiting() {
  const ouvintes = new Set<() => void>();
  const postMessage = vi.fn(() => {
    for (const ouvinte of [...ouvintes]) ouvinte();
  });
  const registro = {
    waiting: { postMessage },
    installing: null,
    update: vi.fn(async () => undefined),
    unregister: vi.fn(async () => true),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn(async () => registro),
      getRegistrations: vi.fn(async () => [registro]),
      addEventListener: (_tipo: string, fn: () => void) => ouvintes.add(fn),
      removeEventListener: (_tipo: string, fn: () => void) =>
        ouvintes.delete(fn),
      controller: {},
    },
  });
  return { postMessage, registro };
}

function despacharPreloadError(payload: unknown): Event {
  const evento = new Event("vite:preloadError", {
    cancelable: true,
  }) as Event & { payload?: unknown };
  evento.payload = payload;
  window.dispatchEvent(evento);
  return evento;
}

function despacharErroDeElemento(elemento: HTMLElement) {
  document.head.appendChild(elemento);
  elemento.dispatchEvent(new Event("error", { bubbles: false }));
}

function despacharRejeicao(reason: unknown) {
  const evento = new Event("unhandledrejection") as Event & {
    reason?: unknown;
    promise?: Promise<unknown>;
  };
  evento.reason = reason;
  evento.promise = Promise.reject(reason).catch(() => {});
  window.dispatchEvent(evento);
}

async function drenarTarefas() {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function BombaChunk(): never {
  throw new Error(
    "Failed to fetch dynamically imported module: http://localhost:3000/assets/CartView-v1.js",
  );
}

describe("prefetch especulativo não dispara recuperação de chunk", () => {
  const filaIdle: IdleRequestCallback[] = [];
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let hookAtual: ReturnType<typeof usePrefetchOnHover> | undefined;
  let desinstalarCanais: (() => void) | undefined;

  const executarIdle = () => {
    for (const cb of filaIdle.splice(0)) {
      cb({ didTimeout: false, timeRemaining: () => 50 });
    }
  };

  beforeEach(async () => {
    rede.lenta = false;
    filaIdle.length = 0;
    reloadEspiao.mockClear();
    replaceEspiao.mockClear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
      filaIdle.push(callback);
      return filaIdle.length;
    });
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        origin: ORIGEM_PADRAO,
        href: `${ORIGEM_PADRAO}/`,
        pathname: "/",
        search: "",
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
    definirEstadoDaAtualizacao({ fase: "nenhuma", versaoNova: null });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    function Montador() {
      const hook = usePrefetchOnHover();
      useEffect(() => {
        hookAtual = hook;
      });
      return null;
    }
    await act(async () => raiz.render(<Montador />));
  });

  afterEach(async () => {
    desinstalarCanais?.();
    desinstalarCanais = undefined;
    definirAvaliadorDeMomentoSeguro(null);
    limparRecargaPendente();
    definirEstadoDaAtualizacao({ fase: "nenhuma", versaoNova: null });
    await act(async () => raiz.unmount());
    hospedeiro.remove();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    vi.doUnmock("@/views/customer/CartView");
    vi.doUnmock("@/views/customer/FavoritesView");
    vi.doUnmock("@/views/customer/SearchView");
    vi.doUnmock("@/views/customer/NotificationsView");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("prefetchView falhando (vite:preloadError + <link stylesheet> + <link modulepreload> tardio) com SW em waiting NÃO recarrega, NÃO envia SKIP_WAITING e NÃO consome a guarda", async () => {
    const sw = instalarSwComWaiting();
    desinstalarCanais = instalarCanaisDeErroChunk();

    const moduloPreloadLink = document.createElement("link");
    moduloPreloadLink.setAttribute("rel", "modulepreload");
    moduloPreloadLink.setAttribute("href", "/assets/useAddresses-v1.js");

    let factoryExecutada = false;
    let eventoPreload: Event | undefined;
    const erroChunk = new TypeError(
      "Failed to fetch dynamically imported module: http://localhost:3000/assets/CartView-v1.js",
    );

    vi.doMock("@/views/customer/CartView", () => {
      factoryExecutada = true;
      // Simula o comportamento exato do `__vitePreload` do Vite 7.3.6:
      // 1) CSS falha antes da Promise rejeitar;
      const cssLink = document.createElement("link");
      cssLink.setAttribute("rel", "stylesheet");
      cssLink.setAttribute("href", "/assets/CartView-v1.css");
      despacharErroDeElemento(cssLink);
      // 2) `vite:preloadError` dispara sincronamente antes de relançar o erro;
      eventoPreload = despacharPreloadError(erroChunk);
      throw erroChunk;
    });

    hookAtual!.prefetchView("cart");
    executarIdle();
    await drenarTarefas();

    // Controle positivo: a simulação de falha realmente executou.
    expect(factoryExecutada).toBe(true);
    // 3) No Vite 7.3.6, `<link rel="modulepreload">` NÃO é aguardado pela
    // Promise de `preload()` e dispara `error` dezenas de ms APÓS o `.finally()`.
    expect(haPrefetchEspeculativoEmVoo()).toBe(false);
    despacharErroDeElemento(moduloPreloadLink);
    await drenarTarefas();

    expect(eventoPreload?.defaultPrevented).toBe(false);
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(haRecargaPendente()).toBe(false);
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();
  });

  it("prefetchView falhando sob veto (tela de compra) NÃO polui recargaPendente e permite retry depois", async () => {
    const sw = instalarSwComWaiting();
    definirAvaliadorDeMomentoSeguro(() => false);
    desinstalarCanais = instalarCanaisDeErroChunk();

    let execucoes = 0;
    vi.doMock("@/views/customer/NotificationsView", () => {
      execucoes += 1;
      const cssLink = document.createElement("link");
      cssLink.setAttribute("rel", "stylesheet");
      cssLink.setAttribute("href", "/assets/Notifications-v1.css");
      despacharErroDeElemento(cssLink);
      despacharPreloadError(
        new Error("Unable to preload CSS for /assets/Notifications-v1.css"),
      );
      throw new Error("Unable to preload CSS for /assets/Notifications-v1.css");
    });

    hookAtual!.prefetchView("notifications");
    executarIdle();
    await drenarTarefas();

    expect(execucoes).toBe(1);
    expect(haPrefetchEspeculativoEmVoo()).toBe(false);
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(haRecargaPendente()).toBe(false);
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();

    // Falha limpou `prefetched`: uma nova tentativa consegue agendar outra vez.
    hookAtual!.prefetchView("notifications");
    expect(filaIdle).toHaveLength(1);
  });

  it("múltiplos prefetches concorrentes (ref-counted): só libera quando TODOS terminam, e erros reais depois voltam a engajar", async () => {
    const sw = instalarSwComWaiting();
    desinstalarCanais = instalarCanaisDeErroChunk();

    const liberar1 = marcarPrefetchEspeculativo();
    const liberar2 = marcarPrefetchEspeculativo();

    expect(haPrefetchEspeculativoEmVoo()).toBe(true);

    // O 1º termina (inclusive com chamada duplicada idempotente): o 2º segue em voo.
    liberar1();
    liberar1();
    expect(haPrefetchEspeculativoEmVoo()).toBe(true);

    // Erro do 2º prefetch enquanto ainda está em voo é suprimido.
    const cssLink = document.createElement("link");
    cssLink.setAttribute("rel", "stylesheet");
    cssLink.setAttribute("href", "/assets/FavoritesView-v1.css");
    despacharErroDeElemento(cssLink);
    despacharPreloadError(
      new TypeError(
        "Failed to fetch dynamically imported module: /assets/FavoritesView-v1.js",
      ),
    );
    await drenarTarefas();

    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ATIVA)).toBeNull();

    // O 2º termina (também idempotente): contador zera.
    liberar2();
    liberar2();
    expect(haPrefetchEspeculativoEmVoo()).toBe(false);

    // Erro real após os prefetches terminarem engaja normalmente.
    despacharPreloadError(
      new TypeError(
        "Failed to fetch dynamically imported module: /assets/CartView-v1.js",
      ),
    );
    await drenarTarefas();

    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(CHAVE_ATIVA)).not.toBeNull();
  });

  it("concorrência: erro REAL durante prefetch especulativo em voo continua recuperando via GlobalErrorBoundary, unhandledrejection e <script>", async () => {
    const sw = instalarSwComWaiting();
    desinstalarCanais = instalarCanaisDeErroChunk();

    const liberar = marcarPrefetchEspeculativo();
    try {
      // 1) `unhandledrejection` (import() real fora do prefetch) NÃO é suprimido.
      despacharRejeicao(
        new TypeError(
          "Failed to fetch dynamically imported module: /assets/AdminOrders-v1.js",
        ),
      );
      await drenarTarefas();
      expect(sw.postMessage).toHaveBeenCalledTimes(1);
      expect(reloadEspiao).toHaveBeenCalledTimes(1);
    } finally {
      liberar();
    }

    // Zera guarda para testar <script> sob prefetch em voo.
    localStorage.clear();
    sw.postMessage.mockClear();
    reloadEspiao.mockClear();

    const liberarScript = marcarPrefetchEspeculativo();
    try {
      const script = document.createElement("script");
      script.setAttribute("src", "/assets/index-v1.js");
      despacharErroDeElemento(script);
      await drenarTarefas();
      expect(sw.postMessage).toHaveBeenCalledTimes(1);
      expect(reloadEspiao).toHaveBeenCalledTimes(1);
    } finally {
      liberarScript();
    }

    // Zera guarda para testar GlobalErrorBoundary sob prefetch em voo.
    localStorage.clear();
    sw.postMessage.mockClear();
    reloadEspiao.mockClear();

    const liberarBoundary = marcarPrefetchEspeculativo();
    const divBoundary = document.createElement("div");
    document.body.appendChild(divBoundary);
    const raizBoundary = createRoot(divBoundary);
    try {
      await act(async () => {
        raizBoundary.render(
          <GlobalErrorBoundary>
            <BombaChunk />
          </GlobalErrorBoundary>,
        );
      });
      await drenarTarefas();
      expect(sw.postMessage).toHaveBeenCalledTimes(1);
      expect(reloadEspiao).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => raizBoundary.unmount());
      divBoundary.remove();
      liberarBoundary();
    }
  });

  it("prefetchViewPromise (navegação real em App.tsx) NÃO suprime vite:preloadError e propaga a rejeição", async () => {
    const sw = instalarSwComWaiting();
    desinstalarCanais = instalarCanaisDeErroChunk();

    let factoryExecutada = false;
    const erroReal = new TypeError(
      "Failed to fetch dynamically imported module: /assets/SearchView-v1.js",
    );
    vi.doMock("@/views/customer/SearchView", () => {
      factoryExecutada = true;
      despacharPreloadError(erroReal);
      throw erroReal;
    });

    await expect(hookAtual!.prefetchViewPromise("search")).rejects.toThrow();
    await drenarTarefas();

    expect(factoryExecutada).toBe(true);
    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
  });

  it("prefetchView não baixa chunks da versão velha quando há atualização em curso (aguardando/instalando), inclusive se a fase mudar antes do idle", async () => {
    const carregados: string[] = [];
    vi.doMock("@/views/customer/FavoritesView", () => {
      carregados.push("favorites");
      return { default: () => null };
    });

    // 1) Já em "aguardando": nem agenda o idle.
    definirEstadoDaAtualizacao({ fase: "aguardando", versaoNova: "1.5.265" });
    hookAtual!.prefetchView("favorites");
    expect(filaIdle).toHaveLength(0);

    // 2) Já em "instalando": nem agenda o idle.
    definirEstadoDaAtualizacao({ fase: "instalando", versaoNova: "1.5.265" });
    hookAtual!.prefetchView("favorites");
    expect(filaIdle).toHaveLength(0);

    // 3) Agenda em "nenhuma", mas vira "aguardando" ANTES do idle executar:
    // aborta no warm() e limpa `prefetched` para poder aquecer depois.
    definirEstadoDaAtualizacao({ fase: "nenhuma", versaoNova: null });
    hookAtual!.prefetchView("favorites");
    expect(filaIdle).toHaveLength(1);

    definirEstadoDaAtualizacao({ fase: "aguardando", versaoNova: "1.5.265" });
    executarIdle();
    await vi.dynamicImportSettled();
    expect(carregados).toEqual([]);

    // 4) Quando volta a "concluida" (ou "nenhuma"), o aquecimento funciona normalmente.
    definirEstadoDaAtualizacao({ fase: "concluida", versaoNova: null });
    hookAtual!.prefetchView("favorites");
    expect(filaIdle).toHaveLength(1);
    executarIdle();
    await vi.dynamicImportSettled();
    expect(carregados).toEqual(["favorites"]);
  });
});
