// @vitest-environment jsdom
//
// T28-01 (BLOQUEIA): ChunkLoadError em tela de compra (`TELAS_DE_COMPRA`, ex.:
// carrinho/checkout) ou com pedido PIX pendente no sessionStorage não pode ser
// vetado pelo veto passivo de tela — caso contrário a cliente fica presa numa
// tela morta (LocalErrorBoundary fazendo reload seco sobre o SW velho em laço,
// ou GlobalErrorBoundary travando 4 s e recarregando seco sem SKIP_WAITING).
//
// Ao mesmo tempo, `haOperacaoSensivel()` (envio de pedido/pagamento em voo,
// upload, baixa financeira) CONTINUA sendo 100% respeitada em todos os pontos,
// e os canais de background (`instalarCanaisDeErroChunk` no main.tsx) seguem
// respeitando `momentoSeguroAgora()` por inteiro enquanto o App continua vivo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlobalErrorBoundary } from "@/components/ui/custom/GlobalErrorBoundary";
import { LocalErrorBoundary } from "@/components/ui/custom/LocalErrorBoundary";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  haRecargaPendente,
  limparRecargaPendente,
} from "@/lib/atualizacao/recarga-pendente";
import { definirAvaliadorDeMomentoSeguro } from "@/lib/atualizacao/veto-de-recarga";
import { guardarPedidoPendenteDoCheckout } from "@/lib/pedido-pendente-do-checkout";
import {
  CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
  PRAZO_DA_PAGINA_SAIR_MS,
  tentarDeNovoAbaQueNaoBaixou,
} from "@/lib/recarga-de-aba-que-falhou";
import {
  CHAVE_RECUPERACAO_CHUNK,
  PRAZO_CICLO_DO_SW_MS,
  assumirServiceWorkerNovoERecarregar,
  instalarCanaisDeErroChunk,
} from "@/lib/recuperacao-chunk";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const VERSAO_FALLBACK_DO_APP = "0.0.0-dev";
const PRAZO_SAIDA_CHUNK_MS = 4000;
const UUID_PEDIDO_PIX = "123e4567-e89b-12d3-a456-426614174000";

function BombaChunk(): never {
  throw new Error(
    "Failed to fetch dynamically imported module: http://x/assets/Checkout-abc.js",
  );
}

function criarStorage(): Storage {
  const armazem = new Map<string, string>();
  const store = {} as Record<string, unknown>;

  function metodo(nome: string, fn: (...args: never[]) => unknown) {
    Object.defineProperty(store, nome, {
      value: fn,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }

  metodo("getItem", ((chave: string) =>
    armazem.has(chave) ? armazem.get(chave)! : null) as never);
  metodo("setItem", ((chave: string, valor: string) => {
    armazem.set(chave, String(valor));
    Object.defineProperty(store, chave, {
      value: String(valor),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }) as never);
  metodo("removeItem", ((chave: string) => {
    armazem.delete(chave);
    Reflect.deleteProperty(store, chave);
  }) as never);
  metodo("clear", (() => {
    for (const chave of armazem.keys()) Reflect.deleteProperty(store, chave);
    armazem.clear();
  }) as never);
  metodo(
    "key",
    ((indice: number) =>
      Array.from(armazem.keys()).at(indice) ?? null) as never,
  );
  Object.defineProperty(store, "length", {
    get: () => armazem.size,
    enumerable: false,
    configurable: true,
  });

  return store as unknown as Storage;
}

interface SwControlado {
  postMessage: ReturnType<typeof vi.fn>;
  unregister: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  registro: {
    waiting: { postMessage: ReturnType<typeof vi.fn> } | null;
    installing: null;
    unregister: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  assumir: () => void;
  ouvintes: Set<() => void>;
}

function instalarSw(opcoes?: {
  comWaiting?: boolean;
  assumeAoPedir?: boolean;
  update?: (registro: SwControlado["registro"]) => Promise<void>;
  aoConsultarRegistro?: () => void;
}): SwControlado {
  const ouvintes = new Set<() => void>();
  const postMessage = vi.fn(() => {
    if (opcoes?.assumeAoPedir ?? true) {
      for (const ouvinte of [...ouvintes]) ouvinte();
    }
  });
  const unregister = vi.fn(async () => true);
  const registro: SwControlado["registro"] = {
    waiting: (opcoes?.comWaiting ?? true) ? { postMessage } : null,
    installing: null,
    unregister,
    update: vi.fn(),
  };
  const update = vi.fn(async () => {
    if (opcoes?.update) return opcoes.update(registro);
    return undefined;
  });
  registro.update = update;
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn(async () => {
        opcoes?.aoConsultarRegistro?.();
        return registro;
      }),
      getRegistrations: vi.fn(async () => [registro]),
      addEventListener: (_tipo: string, fn: () => void) => ouvintes.add(fn),
      removeEventListener: (_tipo: string, fn: () => void) =>
        ouvintes.delete(fn),
    },
  });
  return {
    postMessage,
    unregister,
    update,
    registro,
    assumir: () => {
      for (const ouvinte of [...ouvintes]) ouvinte();
    },
    ouvintes,
  };
}

function removerSw() {
  Reflect.deleteProperty(navigator, "serviceWorker");
}

function instalarSondaDeRede(ok = true) {
  vi.stubGlobal(
    "fetch",
    ok
      ? vi.fn(
          async () =>
            new Response(JSON.stringify({ version: "1.5.99" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
        )
      : vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        }),
  );
}

let raiz: Root;
let hospedeiro: HTMLDivElement;
let onLineOriginal: boolean;
let desmarcarOperacao: (() => void) | undefined;

const reloadEspiao = vi.fn();
const replaceEspiao = vi.fn();

function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...hospedeiro.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function descarregarMicrotarefas() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
}

beforeEach(() => {
  vi.stubGlobal("localStorage", criarStorage());
  vi.stubGlobal("sessionStorage", criarStorage());
  reloadEspiao.mockClear();
  replaceEspiao.mockClear();
  onLineOriginal = navigator.onLine;
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => true,
  });
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      ...window.location,
      pathname: "/checkout",
      search: "?source=pwa",
      reload: reloadEspiao,
      replace: replaceEspiao,
    },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  definirAvaliadorDeMomentoSeguro(null);
  limparRecargaPendente();
  instalarSondaDeRede(true);
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  desmarcarOperacao?.();
  desmarcarOperacao = undefined;
  definirAvaliadorDeMomentoSeguro(null);
  limparRecargaPendente();
  act(() => {
    raiz.unmount();
  });
  hospedeiro.remove();
  removerSw();
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => onLineOriginal,
  });
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("T28-01 — LocalErrorBoundary em tela de compra (ex.: CartView)", () => {
  it("SEM operação sensível: avaliador de tela de compra vetando não impede SKIP_WAITING + reload", async () => {
    vi.useFakeTimers();
    const sw = instalarSw({ comWaiting: true });
    // Simula PWAUpdateManager montado com view === "cart" (TELAS_DE_COMPRA).
    definirAvaliadorDeMomentoSeguro(() => false);

    await act(async () => {
      raiz.render(
        <LocalErrorBoundary variante="cliente">
          <BombaChunk />
        </LocalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    const botao = botaoPorTexto("Tentar de novo");
    expect(botao).toBeDefined();
    await act(async () => {
      botao!.click();
    });
    await vi.advanceTimersByTimeAsync(PRAZO_DA_PAGINA_SAIR_MS + 50);
    await descarregarMicrotarefas();

    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("pwa_reload_reason")).toBe(
      "recuperacao-erro-modulo",
    );
  });

  it("COM operação sensível em voo: NÃO ativa SKIP_WAITING, NÃO recarrega e NÃO consome guarda; ao liberar, funciona", async () => {
    vi.useFakeTimers();
    const sw = instalarSw({ comWaiting: true });
    definirAvaliadorDeMomentoSeguro(() => false);
    desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");

    await act(async () => {
      raiz.render(
        <LocalErrorBoundary variante="cliente">
          <BombaChunk />
        </LocalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    await act(async () => {
      botaoPorTexto("Tentar de novo")!.click();
    });
    await vi.advanceTimersByTimeAsync(PRAZO_DA_PAGINA_SAIR_MS + 50);
    await descarregarMicrotarefas();

    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHAVE_RECARGAS_DE_ABA_QUE_FALHOU)).toBeNull();

    // Operação sensível termina (mas tela de compra continua vetando): agora recupera!
    desmarcarOperacao();
    desmarcarOperacao = undefined;

    await act(async () => {
      botaoPorTexto("Tentar de novo")!.click();
    });
    await vi.advanceTimersByTimeAsync(PRAZO_DA_PAGINA_SAIR_MS + 50);
    await descarregarMicrotarefas();

    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
  });

  it("operação sensível que começa DURANTE update() do SW (com waiting chegando) impede SKIP_WAITING/reload e destrava o botão na hora (sem esperar 3,5 s)", async () => {
    vi.useFakeTimers();
    const sw = instalarSw({
      comWaiting: false,
      update: async (registro) => {
        // Popula waiting real para provar que SKIP_WAITING foi vetado (não vácuo).
        registro.waiting = { postMessage: sw.postMessage };
        desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");
      },
    });

    const tentativa = tentarDeNovoAbaQueNaoBaixou();
    // Avança só 0 ms (drena microtarefas) — NÃO pode ficar preso 3,5 s em PRAZO_DA_PAGINA_SAIR_MS!
    await vi.advanceTimersByTimeAsync(0);
    const resultado = await Promise.race([
      tentativa,
      Promise.resolve("travou-no-prazo" as const),
    ]);

    expect(resultado).toBe("pagina-ficou");
    expect(sw.update).toHaveBeenCalledTimes(1);
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("T28-01 — GlobalErrorBoundary em tela de compra e com PIX pendente", () => {
  it("corrida layout vs passive effect (avaliador ainda retornando false): ativa SKIP_WAITING e recarrega", async () => {
    const sw = instalarSw({ comWaiting: true });
    definirAvaliadorDeMomentoSeguro(() => false);

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(haRecargaPendente()).toBe(false);
  });

  it("PIX pendente no sessionStorage (avaliador desmontado): 1º degrau ativa SKIP_WAITING e recarrega sem travar", async () => {
    const sw = instalarSw({ comWaiting: true });
    guardarPedidoPendenteDoCheckout("u1", UUID_PEDIDO_PIX);

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(haRecargaPendente()).toBe(false);
  });

  it("PIX pendente no sessionStorage no 2º degrau (purge): purga seletivamente e navega via replace", async () => {
    const sw = instalarSw({ comWaiting: false });
    const apagados: string[] = [];
    vi.stubGlobal("caches", {
      keys: vi.fn(async () => ["app-cache-1", "ikcous-identidade"]),
      delete: vi.fn(async (nome: string) => {
        apagados.push(nome);
        return true;
      }),
    });
    guardarPedidoPendenteDoCheckout("u1", UUID_PEDIDO_PIX);
    localStorage.setItem(
      CHAVE_RECUPERACAO_CHUNK,
      JSON.stringify({
        versao: VERSAO_FALLBACK_DO_APP,
        count: 1,
        lastAt: Date.now() - 20_000,
      }),
    );

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    expect(sw.unregister).toHaveBeenCalledTimes(1);
    expect(apagados).toEqual(["app-cache-1"]);
    expect(replaceEspiao).toHaveBeenCalledWith("/checkout?source=pwa");
  });

  it("COM operação sensível em voo: GlobalErrorBoundary NÃO envia SKIP_WAITING nem recarrega (nem no clique manual); ao liberar, botão tenta SW antes do reload", async () => {
    vi.useFakeTimers();
    const sw = instalarSw({ comWaiting: true });
    guardarPedidoPendenteDoCheckout("u1", UUID_PEDIDO_PIX);
    desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    // Automático respeitou a operação sensível em voo.
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();

    // Passado o prazo, o botão aparece, mas ainda respeita a operação em voo.
    act(() => {
      vi.advanceTimersByTime(PRAZO_SAIDA_CHUNK_MS);
    });
    const botao = botaoPorTexto("Recarregar a página");
    expect(botao).toBeDefined();

    await act(async () => {
      botao!.click();
    });
    await descarregarMicrotarefas();
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();

    // Operação em voo terminou (PIX pendente continua no sessionStorage):
    // o botão ativa SKIP_WAITING antes de qualquer reload seco!
    desmarcarOperacao();
    desmarcarOperacao = undefined;

    await act(async () => {
      botao!.click();
    });
    await descarregarMicrotarefas();

    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("pwa_reload_reason")).toBe(
      "recuperacao-erro-modulo",
    );
  });

  it("botão manual sem SW waiting cai no reload seco após o ciclo do SW, sem duplicar com clique duplo", async () => {
    vi.useFakeTimers();
    const { promise, resolve } = Promise.withResolvers<void>();
    const sw = instalarSw({ comWaiting: false, update: () => promise });
    localStorage.setItem(
      CHAVE_RECUPERACAO_CHUNK,
      JSON.stringify({
        versao: VERSAO_FALLBACK_DO_APP,
        count: 2,
        lastAt: Date.now(),
      }),
    );

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    act(() => {
      vi.advanceTimersByTime(PRAZO_SAIDA_CHUNK_MS);
    });

    const botao = botaoPorTexto("Recarregar a página")!;
    await act(async () => {
      botao.click();
      botao.click();
    });
    await descarregarMicrotarefas();

    // Clique duplo enquanto update() está em voo não inicia dois ciclos.
    expect(sw.update).toHaveBeenCalledTimes(1);
    expect(reloadEspiao).not.toHaveBeenCalled();

    resolve();
    await descarregarMicrotarefas();

    expect(reloadEspiao).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("pwa_reload_reason")).toBe(
      "recuperacao-erro-modulo",
    );
  });

  it("COM operação sensível em voo no 2º degrau (purge): NÃO desregistra SW, NÃO apaga caches e NÃO navega", async () => {
    const sw = instalarSw({ comWaiting: false });
    const apagados: string[] = [];
    vi.stubGlobal("caches", {
      keys: vi.fn(async () => ["app-cache-1", "ikcous-identidade"]),
      delete: vi.fn(async (nome: string) => {
        apagados.push(nome);
        return true;
      }),
    });
    desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");
    localStorage.setItem(
      CHAVE_RECUPERACAO_CHUNK,
      JSON.stringify({
        versao: VERSAO_FALLBACK_DO_APP,
        count: 1,
        lastAt: Date.now() - 20_000,
      }),
    );

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    expect(sw.unregister).not.toHaveBeenCalled();
    expect(apagados).toEqual([]);
    expect(replaceEspiao).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("desmontar o GlobalErrorBoundary durante clique manual aborta o ciclo do SW e não recarrega depois", async () => {
    vi.useFakeTimers();
    const { promise, resolve } = Promise.withResolvers<void>();
    const sw = instalarSw({ comWaiting: false, update: () => promise });
    localStorage.setItem(
      CHAVE_RECUPERACAO_CHUNK,
      JSON.stringify({
        versao: VERSAO_FALLBACK_DO_APP,
        count: 2,
        lastAt: Date.now(),
      }),
    );

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    act(() => {
      vi.advanceTimersByTime(PRAZO_SAIDA_CHUNK_MS);
    });

    await act(async () => {
      botaoPorTexto("Recarregar a página")!.click();
    });
    await descarregarMicrotarefas();
    expect(sw.update).toHaveBeenCalledTimes(1);

    act(() => {
      raiz.unmount();
    });
    resolve();
    await descarregarMicrotarefas();

    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    // Re-cria raiz vazia para o afterEach não desmontar duas vezes.
    raiz = createRoot(hospedeiro);
  });

  it("operação sensível iniciada ENTRE SKIP_WAITING e controllerchange (ignorarVetoDeTela=true) veta o reload e marca recarga pendente", async () => {
    vi.useFakeTimers();
    const sw = instalarSw({ comWaiting: true, assumeAoPedir: false });
    definirAvaliadorDeMomentoSeguro(() => false);

    const promessa = assumirServiceWorkerNovoERecarregar({
      motivo: "recuperacao-erro-modulo",
      prazoMs: PRAZO_CICLO_DO_SW_MS,
      ignorarVetoDeTela: true,
    });
    await Promise.resolve();
    expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });

    desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");
    sw.assumir();

    expect(await promessa).toBe(true);
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(haRecargaPendente()).toBe(true);
    expect(localStorage.getItem("pwa_reload_reason")).toBeNull();
  });
});

describe("T28-01 — canais em background (main.tsx) preservam o veto completo", () => {
  it("erro de chunk em background durante tela de compra ou PIX pendente NÃO ativa SKIP_WAITING nem recarrega", async () => {
    const sw = instalarSw({ comWaiting: true });
    guardarPedidoPendenteDoCheckout("u1", UUID_PEDIDO_PIX);
    const desinstalar = instalarCanaisDeErroChunk();

    window.dispatchEvent(
      new ErrorEvent("error", { message: "Loading chunk 7 failed" }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(haRecargaPendente()).toBe(true);

    desinstalar();
  });

  it("GlobalErrorBoundary sem waiting sob operação sensível em voo NÃO dispara registro.update()", async () => {
    const sw = instalarSw({ comWaiting: false });
    desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    expect(sw.update).not.toHaveBeenCalled();
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("GlobalErrorBoundary sem waiting: operação sensível iniciada durante getRegistration() também impede registro.update()", async () => {
    const sw = instalarSw({
      comWaiting: false,
      aoConsultarRegistro: () => {
        desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");
      },
    });

    await act(async () => {
      raiz.render(
        <GlobalErrorBoundary>
          <BombaChunk />
        </GlobalErrorBoundary>,
      );
    });
    await descarregarMicrotarefas();

    expect(sw.update).not.toHaveBeenCalled();
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
  });

  it("canal em background (main.tsx) sem waiting durante tela de compra NÃO dispara registro.update()", async () => {
    const sw = instalarSw({ comWaiting: false });
    definirAvaliadorDeMomentoSeguro(() => false);
    const desinstalar = instalarCanaisDeErroChunk();

    window.dispatchEvent(
      new ErrorEvent("error", { message: "Loading chunk 9 failed" }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sw.update).not.toHaveBeenCalled();
    expect(sw.postMessage).not.toHaveBeenCalled();
    expect(reloadEspiao).not.toHaveBeenCalled();
    expect(haRecargaPendente()).toBe(true);

    desinstalar();
  });

  it("vite:preloadError em tela de compra/PIX pendente NÃO rouba a chave do GlobalErrorBoundary (T28-01)", async () => {
    const sw = instalarSw({ comWaiting: true });
    definirAvaliadorDeMomentoSeguro(() => false);
    guardarPedidoPendenteDoCheckout("u1", UUID_PEDIDO_PIX);
    const desinstalar = instalarCanaisDeErroChunk();
    const chaveAtiva = `${CHAVE_RECUPERACAO_CHUNK}:${VERSAO_FALLBACK_DO_APP}`;

    try {
      const evento = new Event("vite:preloadError", {
        cancelable: true,
      }) as Event & { payload?: unknown };
      evento.payload = new Error(
        "Failed to fetch dynamically imported module: http://x/assets/Checkout-abc.js",
      );
      window.dispatchEvent(evento);

      expect(evento.defaultPrevented).toBe(false);
      expect(haRecargaPendente()).toBe(true);
      expect(localStorage.getItem(chaveAtiva)).toBeNull();
      expect(sw.postMessage).not.toHaveBeenCalled();

      // 1 ms depois o erro relançado pelo Vite alcança o GlobalErrorBoundary.
      await act(async () => {
        raiz.render(
          <GlobalErrorBoundary>
            <BombaChunk />
          </GlobalErrorBoundary>,
        );
      });
      await descarregarMicrotarefas();

      expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
      expect(reloadEspiao).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem("pwa_reload_reason")).toBe(
        "recuperacao-erro-modulo",
      );
      expect(localStorage.getItem("pwa_forensics")).toBeNull();
    } finally {
      desinstalar();
    }
  });

  it("<link> de /assets/ em erro na tela de compra NÃO rouba a chave do GlobalErrorBoundary (T28-01)", async () => {
    const sw = instalarSw({ comWaiting: true });
    definirAvaliadorDeMomentoSeguro(() => false);
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        origin: "http://localhost:3000",
        href: "http://localhost:3000/checkout?source=pwa",
        pathname: "/checkout",
        search: "?source=pwa",
        reload: reloadEspiao,
        replace: replaceEspiao,
      },
    });
    const desinstalar = instalarCanaisDeErroChunk();
    const chaveAtiva = `${CHAVE_RECUPERACAO_CHUNK}:${VERSAO_FALLBACK_DO_APP}`;
    const link = document.createElement("link");
    link.setAttribute("rel", "stylesheet");
    link.setAttribute("href", "/assets/Checkout-abc.css");
    document.head.appendChild(link);

    try {
      link.dispatchEvent(new Event("error", { bubbles: false }));

      expect(haRecargaPendente()).toBe(true);
      expect(localStorage.getItem(chaveAtiva)).toBeNull();
      expect(sw.postMessage).not.toHaveBeenCalled();

      await act(async () => {
        raiz.render(
          <GlobalErrorBoundary>
            <BombaChunk />
          </GlobalErrorBoundary>,
        );
      });
      await descarregarMicrotarefas();

      expect(sw.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
      expect(reloadEspiao).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem("pwa_reload_reason")).toBe(
        "recuperacao-erro-modulo",
      );
    } finally {
      link.remove();
      desinstalar();
    }
  });

  it("vite:preloadError + GlobalErrorBoundary COM operação sensível em voo continua bloqueando SKIP_WAITING e reload", async () => {
    const sw = instalarSw({ comWaiting: true });
    definirAvaliadorDeMomentoSeguro(() => false);
    desmarcarOperacao = marcarOperacaoSensivel("envio-de-pedido");
    const desinstalar = instalarCanaisDeErroChunk();

    try {
      const evento = new Event("vite:preloadError", {
        cancelable: true,
      }) as Event & { payload?: unknown };
      evento.payload = new Error(
        "Failed to fetch dynamically imported module: http://x/assets/Checkout-abc.js",
      );
      window.dispatchEvent(evento);

      expect(evento.defaultPrevented).toBe(false);
      expect(haRecargaPendente()).toBe(true);

      await act(async () => {
        raiz.render(
          <GlobalErrorBoundary>
            <BombaChunk />
          </GlobalErrorBoundary>,
        );
      });
      await descarregarMicrotarefas();

      expect(sw.postMessage).not.toHaveBeenCalled();
      expect(reloadEspiao).not.toHaveBeenCalled();
    } finally {
      desinstalar();
    }
  });
});
