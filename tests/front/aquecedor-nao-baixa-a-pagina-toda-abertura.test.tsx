// @vitest-environment jsdom
//
// Plano "primeira visita leve" (T12, 26/11/2026) + hardening anti-envenenamento
// (02/12/2026): o cliente NÃO grava mais `/` em uma gaveta paralela
// `"warmed-routes"` via `fetch(..., { cache: "reload" })` — esse atalho pulava
// `aquecimentoPodeGuardar` (que bloqueia HTML novo no cache da versão antiga) e
// duplicava pedidos à rede. Toda rota crítica é delegada exclusivamente ao
// `WARM_CACHE` do Service Worker.
//
// Provas:
// 1. Mesmo sem nada em Cache Storage (primeira visita ou versão nova), o hook
//    envia `WARM_CACHE` com `["/"]` ao SW, faz 0 `fetch` no cliente e não abre
//    `"warmed-routes"`.
// 2. Com `caches.open` indisponível/falhando, o `WARM_CACHE` e o log de forense
//    continuam funcionando sem depender de gravação paralela no cliente.
//
// Andaime: o mesmo de aquecimento-so-guarda-o-que-tem-consumidor.test.tsx
// (Sonda via useEffect, createRoot + act, requestIdleCallback imediato).
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCacheWarmer } from "@/hooks/useCacheWarmer";

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getAll: () => Promise.resolve([]),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos testes vizinhos deste projeto.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Node 25 pisa em `localStorage` global antes do jsdom (mesmo contorno do
// teste vizinho do aquecimento). O hook grava o log de forense no FIM do
// aquecimento — é o sinal de que ele terminou.
function storageSimples(): Storage {
  const mapa = new Map<string, string>();
  return {
    getItem: (chave: string) =>
      mapa.has(chave) ? (mapa.get(chave) as string) : null,
    setItem: (chave: string, valor: string) => {
      mapa.set(chave, String(valor));
    },
    removeItem: (chave: string) => {
      mapa.delete(chave);
    },
    clear: () => {
      mapa.clear();
    },
    key: (index: number) => Array.from(mapa.keys()).at(index) ?? null,
    get length() {
      return mapa.size;
    },
  } as Storage;
}

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 2000, passoMs = 10 } = {},
) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(
        `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
      );
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, passoMs));
    });
  }
}

describe("useCacheWarmer — delega ao WARM_CACHE do SW sem fetch duplicado no cliente", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let postMessage: ReturnType<typeof vi.fn>;
  let fetchDeRede: ReturnType<typeof vi.fn>;
  let cachesOpen: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    postMessage = vi.fn();
    Object.defineProperty(globalThis.navigator, "serviceWorker", {
      value: {
        getRegistration: vi.fn().mockResolvedValue({ active: { postMessage } }),
      },
      configurable: true,
    });
    fetchDeRede = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response("<html>nova</html>", { status: 200 })),
      );
    vi.stubGlobal("fetch", fetchDeRede);
    cachesOpen = vi.fn().mockResolvedValue({
      match: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
    });
    vi.stubGlobal("caches", {
      open: cachesOpen,
    } as unknown as CacheStorage);
    vi.stubGlobal("requestIdleCallback", (cb: IdleRequestCallback) => {
      cb({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline);
      return 1;
    });
    vi.stubGlobal("cancelIdleCallback", vi.fn());
    vi.stubGlobal("localStorage", storageSimples());

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis.navigator, "serviceWorker");
  });

  async function abrirOAppEEsperarOAquecimento() {
    function Sonda() {
      useCacheWarmer();
      return null;
    }
    await act(async () => {
      raiz.render(createElement(Sonda));
    });
    await esperarAte(() => localStorage.getItem("pwa_forensics") !== null);
  }

  it("mesmo sem cache prévio, delega '/' ao WARM_CACHE do SW com 0 fetch e sem abrir warmed-routes", async () => {
    await abrirOAppEEsperarOAquecimento();

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({
      type: "WARM_CACHE",
      urls: ["/"],
    });
    expect(fetchDeRede).not.toHaveBeenCalled();
    expect(cachesOpen).not.toHaveBeenCalled();
  });

  it("com Cache Storage indisponível no cliente, ainda envia WARM_CACHE e registra pwa_forensics", async () => {
    vi.stubGlobal("caches", undefined);

    await abrirOAppEEsperarOAquecimento();

    expect(postMessage).toHaveBeenCalledWith({
      type: "WARM_CACHE",
      urls: ["/"],
    });
    expect(fetchDeRede).not.toHaveBeenCalled();
  });
});
