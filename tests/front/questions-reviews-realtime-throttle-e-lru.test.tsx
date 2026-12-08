// @vitest-environment jsdom
//
// Lote C — Escala 300:
// 1. Throttle leading + trailing (1.000 ms) em `subscribeToQuestions` e
//    `subscribeToReviews` (canal do líder, canal independente do painel e
//    receptor BroadcastChannel), cancelando o timer pendente no cleanup.
// 2. Teto LRU (LIMITE_RESUMO_CACHE = 50) em `resumoDoBancoPorProduto` no
//    `useReviews`, mantendo 50 entradas, descartando as 10 mais antigas ao
//    inserir 60 e preservando entradas recentemente acessadas/atualizadas.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estadoBc = vi.hoisted(() => ({
  ouvintes: [] as Array<(e: MessageEvent) => void>,
  enviadas: [] as Array<{ nome: string; mensagem: unknown }>,
}));

vi.hoisted(() => {
  class BroadcastChannelFalso {
    nome: string;
    constructor(nome: string) {
      this.nome = nome;
    }
    postMessage(mensagem: unknown): void {
      estadoBc.enviadas.push({ nome: this.nome, mensagem });
    }
    addEventListener(tipo: string, ouvinte: (e: MessageEvent) => void): void {
      if (tipo === "message") estadoBc.ouvintes.push(ouvinte);
    }
    removeEventListener(
      tipo: string,
      ouvinte: (e: MessageEvent) => void,
    ): void {
      if (tipo === "message") {
        estadoBc.ouvintes = estadoBc.ouvintes.filter((o) => o !== ouvinte);
      }
    }
    close(): void {}
  }
  (globalThis as unknown as Record<string, unknown>).BroadcastChannel =
    BroadcastChannelFalso;
});

type OuvintePostgres = {
  tabela: string;
  evento: string;
  cb: (payload: unknown) => void;
};

type CanalFalso = {
  nome: string;
  ouvintes: OuvintePostgres[];
  removido: boolean;
  on: (
    tipo: string,
    filtro: { event?: string; table?: string },
    cb: (payload: unknown) => void,
  ) => CanalFalso;
  subscribe: (cb?: (status: string) => void) => CanalFalso;
};

const h = vi.hoisted(() => ({
  user: { id: "cliente-1", email: "cliente@teste.com" } as {
    id: string;
    email?: string;
  } | null,
  isLeader: true,
  isAdmin: false,
  canais: [] as CanalFalso[],
  pendentesRede: [] as Array<{
    resolver: (res: { data: unknown[]; error: null }) => void;
  }>,
  travarListaNaRede: false,
  contagemPorNota: (_productId: string, nota: number) => nota,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: h.user,
    profile: null,
    isAdmin: h.isAdmin,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.isLeader }),
}));

vi.mock("@/utils/admin_cache", () => ({
  cachedQuestionsData: null,
  cachedReviewsData: null,
  lerGeracaoDosCachesDeAdmin: () => 0,
  setCachedQuestionsData: vi.fn(),
  setCachedReviewsData: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: vi.fn((nome: string) => {
      const canal: CanalFalso = {
        nome,
        ouvintes: [],
        removido: false,
        on(_tipo, filtro, cb) {
          canal.ouvintes.push({
            tabela: filtro.table ?? "",
            evento: filtro.event ?? "*",
            cb,
          });
          return canal;
        },
        subscribe(cb) {
          cb?.("SUBSCRIBED");
          return canal;
        },
      };
      h.canais.push(canal);
      return canal;
    }),
    removeChannel: vi.fn((canal: CanalFalso) => {
      canal.removido = true;
      return Promise.resolve();
    }),
    from: vi.fn((tabela: string) => {
      let productIdAtual = "";
      let notaAtual = 0;
      let colunasAtual = "";
      const criarAvaliacoes = (productId: string) =>
        Array.from({ length: 21 }, (_, idx) => ({
          id: `${productId}-rev-${idx}`,
          product_id: productId,
          rating: 5,
          comment: `Comentário ${idx}`,
          verified: true,
          helpful: 0,
          created_at: `2026-11-01T10:00:${String(idx).padStart(2, "0")}.000Z`,
          author_name: "Visitante",
          author_avatar_url: null,
          merchant_reply: null,
        }));
      const builder = {
        select: (colunas: string) => {
          colunasAtual = colunas;
          return builder;
        },
        eq: (coluna: string, valor: unknown) => {
          if (coluna === "product_id") productIdAtual = String(valor);
          if (coluna === "rating") notaAtual = Number(valor);
          if (
            tabela === "vw_reviews_public" &&
            colunasAtual === "id" &&
            coluna === "rating"
          ) {
            return Promise.resolve({
              count: h.contagemPorNota(productIdAtual, notaAtual),
              error: null,
            });
          }
          return builder;
        },
        order: () => builder,
        limit: () => {
          if (h.travarListaNaRede) {
            return new Promise<{ data: unknown[]; error: null }>((resolver) => {
              h.pendentesRede.push({ resolver });
            });
          }
          return Promise.resolve({
            data: criarAvaliacoes(productIdAtual),
            error: null,
          });
        },
      };
      return builder;
    }),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  },
}));

import { useQuestions } from "@/hooks/useQuestions";
import { useReviews } from "@/hooks/useReviews";
import {
  esquecerAvaliacoesGuardadas,
  updateReviewsCache,
} from "@/lib/cache-de-avaliacoes";
import { criarThrottleLeadingTrailing } from "@/lib/throttle-realtime";
import type { Review } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarArmazemLocal() {
  const mapa = new Map<string, string>();
  return {
    getItem: (chave: string) => mapa.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      mapa.set(chave, valor);
    },
    removeItem: (chave: string) => {
      mapa.delete(chave);
    },
    clear: () => mapa.clear(),
    key: (indice: number) => [...mapa.keys()].at(indice) ?? null,
    get length() {
      return mapa.size;
    },
  };
}

describe("Lote C — throttle leading+trailing 1000 ms no Realtime", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", criarArmazemLocal());
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.user = { id: "cliente-1", email: "cliente@teste.com" };
    h.isLeader = true;
    h.isAdmin = false;
    h.canais = [];
    h.travarListaNaRede = false;
    h.pendentesRede = [];
    estadoBc.ouvintes = [];
    estadoBc.enviadas = [];
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montarQuestions(
    aoMudar: () => void,
    productId?: string,
    opcoes?: { independenteDaLideranca?: boolean },
  ) {
    function Sonda() {
      const { subscribeToQuestions } = useQuestions(productId);
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => subscribeToQuestions(aoMudar, productId, opcoes), []);
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  async function montarReviews(
    aoMudar: () => void,
    productId?: string,
    opcoes?: { independenteDaLideranca?: boolean },
  ) {
    function Sonda() {
      const { subscribeToReviews } = useReviews();
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => subscribeToReviews(aoMudar, productId, opcoes), []);
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  it("subscribeToQuestions (líder): 1º evento dispara imediato (leading) e rajada de 6 vira 2 disparos (1 leading + 1 trailing aos 1000 ms)", async () => {
    const aoMudar = vi.fn();
    await montarQuestions(aoMudar, "prod-1");
    const ouvinteQuestions = h.canais[0].ouvintes.find(
      (o) => o.tabela === "questions" && o.evento === "*",
    );
    expect(ouvinteQuestions).toBeDefined();

    // Evento 1: leading imediato, sem avançar timers.
    act(() => {
      ouvinteQuestions?.cb({ eventType: "INSERT", new: { id: "q1" } });
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(estadoBc.enviadas).toHaveLength(1);

    // Eventos 2..6 dentro da janela de 1000 ms: ficam retidos como pendentes.
    for (let i = 2; i <= 6; i++) {
      act(() => {
        vi.advanceTimersByTime(100);
        ouvinteQuestions?.cb({ eventType: "INSERT", new: { id: `q${i}` } });
      });
    }
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(estadoBc.enviadas).toHaveLength(1);

    // Ao completar os 1000 ms desde o leading (500 ms já avançados + 500 ms):
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(aoMudar).toHaveBeenCalledTimes(2);
    expect(estadoBc.enviadas).toHaveLength(2);
    // Mesmo productId coalescido via combinarPendente preserva productId e último payload.
    expect(estadoBc.enviadas[1].mensagem).toEqual({
      type: "questions_change",
      productId: "prod-1",
      payload: { eventType: "INSERT", new: { id: "q6" } },
    });

    // Sem novos eventos após o trailing, não dispara novamente.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(aoMudar).toHaveBeenCalledTimes(2);
    expect(estadoBc.enviadas).toHaveLength(2);

    // Após o cooldown de 1000 ms do trailing, novo evento volta a ser leading imediato.
    act(() => {
      ouvinteQuestions?.cb({ eventType: "UPDATE", new: { id: "q7" } });
    });
    expect(aoMudar).toHaveBeenCalledTimes(3);
  });

  it("subscribeToQuestions (líder): rajada em answers também sofre throttle leading+trailing (1+1) tanto no callback quanto no BroadcastChannel", async () => {
    const aoMudar = vi.fn();
    await montarQuestions(aoMudar, "prod-1");
    const ouvinteAnswers = h.canais[0].ouvintes.find(
      (o) => o.tabela === "answers",
    );
    expect(ouvinteAnswers).toBeDefined();

    act(() => {
      for (let i = 1; i <= 6; i++) {
        ouvinteAnswers?.cb({
          eventType: "INSERT",
          new: { id: `a${i}`, question_id: `q${i}` },
        });
      }
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(estadoBc.enviadas).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(aoMudar).toHaveBeenCalledTimes(2);
    expect(estadoBc.enviadas).toHaveLength(2);
    // Perguntas diferentes (q2..q6) coalescidas em answers viram sinal genérico
    // via combinarPendente (sem prender em um único questionId).
    expect(estadoBc.enviadas[1].mensagem).toEqual({
      type: "questions_change",
      productId: undefined,
    });
  });

  it("subscribeToQuestions (líder): cleanup antes dos 1000 ms cancela timer trailing pendente", async () => {
    const aoMudar = vi.fn();
    await montarQuestions(aoMudar, "prod-1");
    const ouvinteQuestions = h.canais[0].ouvintes.find(
      (o) => o.tabela === "questions" && o.evento === "*",
    );

    act(() => {
      ouvinteQuestions?.cb({ eventType: "INSERT", new: { id: "q1" } });
    });
    act(() => {
      vi.advanceTimersByTime(200);
      ouvinteQuestions?.cb({ eventType: "INSERT", new: { id: "q2" } });
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    // Desmonta antes de completar 1000 ms: deve zerar timers pendentes.
    await act(async () => {
      raiz.unmount();
    });
    expect(vi.getTimerCount()).toBe(0);
    raiz = createRoot(hospedeiro);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(estadoBc.enviadas).toHaveLength(1);
  });

  it("subscribeToQuestions (aba seguidora via BroadcastChannel e painel independente): throttle leading+trailing 1000 ms e cancela no cleanup", async () => {
    h.isLeader = false;
    const aoMudarSeguidora = vi.fn();
    await montarQuestions(aoMudarSeguidora, "prod-1");
    const [ouvinteBc] = estadoBc.ouvintes;
    expect(ouvinteBc).toBeDefined();

    act(() => {
      for (let i = 0; i < 6; i++) {
        ouvinteBc(
          new MessageEvent("message", {
            data: { type: "questions_change", productId: "prod-1" },
          }),
        );
      }
    });
    expect(aoMudarSeguidora).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(aoMudarSeguidora).toHaveBeenCalledTimes(2);

    // Agora testa o painel independente (`questions_all_painel`).
    await act(async () => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    h.isAdmin = true;
    h.canais = [];
    const aoMudarPainel = vi.fn();
    await montarQuestions(aoMudarPainel, undefined, {
      independenteDaLideranca: true,
    });
    const ouvintePainel = h.canais[0].ouvintes.find(
      (o) => o.tabela === "answers",
    );

    act(() => {
      for (let i = 0; i < 6; i++) {
        ouvintePainel?.cb({ eventType: "INSERT", new: { id: `a${i}` } });
      }
    });
    expect(aoMudarPainel).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(aoMudarPainel).toHaveBeenCalledTimes(2);
  });

  it("subscribeToReviews (líder): 1º evento dispara imediato (leading) e rajada de 6 vira 2 disparos (1 leading + 1 trailing aos 1000 ms)", async () => {
    const aoMudar = vi.fn();
    await montarReviews(aoMudar, "prod-1");
    const ouvinteReviews = h.canais[0].ouvintes[0];
    expect(ouvinteReviews).toBeDefined();

    // Evento 1: leading imediato.
    act(() => {
      ouvinteReviews.cb({ eventType: "INSERT", new: { id: "r1" } });
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(estadoBc.enviadas).toHaveLength(1);

    // Eventos 2..6 dentro de 1000 ms.
    for (let i = 2; i <= 6; i++) {
      act(() => {
        vi.advanceTimersByTime(150);
        ouvinteReviews.cb({ eventType: "UPDATE", new: { id: `r${i}` } });
      });
    }
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(estadoBc.enviadas).toHaveLength(1);

    // Completa os 1000 ms (750 ms avançados + 250 ms).
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(aoMudar).toHaveBeenCalledTimes(2);
    expect(estadoBc.enviadas).toHaveLength(2);

    // Cooldown sem novos eventos não dispara extra.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(aoMudar).toHaveBeenCalledTimes(2);
  });

  it("subscribeToReviews (líder): cleanup antes dos 1000 ms cancela timer trailing pendente", async () => {
    const aoMudar = vi.fn();
    await montarReviews(aoMudar, "prod-1");
    const ouvinteReviews = h.canais[0].ouvintes[0];

    act(() => {
      ouvinteReviews.cb({ eventType: "INSERT" });
    });
    act(() => {
      vi.advanceTimersByTime(100);
      ouvinteReviews.cb({ eventType: "UPDATE" });
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await act(async () => {
      raiz.unmount();
    });
    expect(vi.getTimerCount()).toBe(0);
    raiz = createRoot(hospedeiro);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(estadoBc.enviadas).toHaveLength(1);
  });

  it("subscribeToReviews (aba seguidora via BroadcastChannel e painel independente): throttle leading+trailing 1000 ms", async () => {
    h.isLeader = false;
    const aoMudarSeguidora = vi.fn();
    await montarReviews(aoMudarSeguidora, "prod-1");
    const [ouvinteBc] = estadoBc.ouvintes;

    act(() => {
      for (let i = 0; i < 6; i++) {
        ouvinteBc(
          new MessageEvent("message", {
            data: { type: "reviews_change", productId: "prod-1" },
          }),
        );
      }
    });
    expect(aoMudarSeguidora).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(aoMudarSeguidora).toHaveBeenCalledTimes(2);

    await act(async () => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    h.isAdmin = true;
    h.canais = [];
    const aoMudarPainel = vi.fn();
    await montarReviews(aoMudarPainel, undefined, {
      independenteDaLideranca: true,
    });
    const ouvintePainel = h.canais[0].ouvintes[0];

    act(() => {
      for (let i = 0; i < 6; i++) {
        ouvintePainel.cb({ eventType: "INSERT" });
      }
    });
    expect(aoMudarPainel).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(aoMudarPainel).toHaveBeenCalledTimes(2);
  });

  it("criarThrottleLeadingTrailing: reentrância síncrona em executar vai para trailing e cancelar dentro de executar zera timers", () => {
    const chamadas: string[] = [];
    let throttleReentrante: ReturnType<
      typeof criarThrottleLeadingTrailing<[string]>
    > | null = null;
    throttleReentrante = criarThrottleLeadingTrailing<[string]>((evento) => {
      chamadas.push(evento);
      if (evento === "e1") {
        throttleReentrante?.disparar("e1-reentrante");
      } else if (evento === "e1-reentrante") {
        throttleReentrante?.disparar("e2-reentrante");
      }
    }, 1000);

    // Leading: e1 executa imediatamente; chamada reentrante fica retida no trailing.
    throttleReentrante.disparar("e1");
    expect(chamadas).toEqual(["e1"]);
    expect(vi.getTimerCount()).toBe(1);

    // Trailing 1 (t=1000): executa e1-reentrante; nova reentrância fica retida para t=2000.
    vi.advanceTimersByTime(1000);
    expect(chamadas).toEqual(["e1", "e1-reentrante"]);
    expect(vi.getTimerCount()).toBe(1);

    // Trailing 2 (t=2000): executa e2-reentrante e abre cooldown sem pendência.
    vi.advanceTimersByTime(1000);
    expect(chamadas).toEqual(["e1", "e1-reentrante", "e2-reentrante"]);
    throttleReentrante.cancelar();
    expect(vi.getTimerCount()).toBe(0);

    // cancelar() chamado DENTRO do callback (leading e trailing) limpa o timer recém-agendado.
    let chamadasCancel = 0;
    let throttleCancelLeading: ReturnType<
      typeof criarThrottleLeadingTrailing<[]>
    > | null = null;
    throttleCancelLeading = criarThrottleLeadingTrailing(() => {
      chamadasCancel += 1;
      throttleCancelLeading?.cancelar();
    }, 1000);
    throttleCancelLeading.disparar();
    expect(chamadasCancel).toBe(1);
    expect(vi.getTimerCount()).toBe(0);

    let chamadasCancelTrailing = 0;
    let throttleCancelTrailing: ReturnType<
      typeof criarThrottleLeadingTrailing<[string]>
    > | null = null;
    throttleCancelTrailing = criarThrottleLeadingTrailing<[string]>((ev) => {
      chamadasCancelTrailing += 1;
      if (ev === "segundo") {
        throttleCancelTrailing?.cancelar();
      }
    }, 1000);
    throttleCancelTrailing.disparar("primeiro");
    throttleCancelTrailing.disparar("segundo");
    vi.advanceTimersByTime(1000);
    expect(chamadasCancelTrailing).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Lote C — teto LRU (50) em resumoDoBancoPorProduto (useReviews)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("localStorage", criarArmazemLocal());
    esquecerAvaliacoesGuardadas();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.user = null;
    h.isLeader = false;
    h.isAdmin = false;
    h.travarListaNaRede = false;
    h.pendentesRede = [];
    h.contagemPorNota = (productId: string, nota: number) => {
      const num = Number(productId.replace("prod-lru-", "")) || 0;
      return num * 10 + nota;
    };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    esquecerAvaliacoesGuardadas();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("inserir 60 produtos mantém 50 entradas, descarta as 10 mais antigas e preserva a recentemente acessada/atualizada", async () => {
    const caixa = { atual: null as ReturnType<typeof useReviews> | null };
    function Sonda() {
      const api = useReviews();
      useEffect(() => {
        caixa.atual = api;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });

    // 1. Insere 50 produtos (prod-lru-1 .. prod-lru-50).
    for (let i = 1; i <= 50; i++) {
      await act(async () => {
        await caixa.atual!.getReviewsByProduct(`prod-lru-${i}`);
      });
    }

    // 2. Renova prod-lru-1 (acesso/atualização) para movê-lo para o fim da fila LRU.
    await act(async () => {
      await caixa.atual!.getReviewsByProduct("prod-lru-1");
    });

    // 3. Insere mais 10 produtos (prod-lru-51 .. prod-lru-60): total 60.
    // Devem ser descartados os 10 mais antigos (prod-lru-2 .. prod-lru-11).
    for (let i = 51; i <= 60; i++) {
      await act(async () => {
        await caixa.atual!.getReviewsByProduct(`prod-lru-${i}`);
      });
    }

    // 4. Trava a rede para observar EXCLUSIVAMENTE o que sobreviveu no cache
    // em memória (`resumoDoBancoPorProduto`) no momento síncrono do SWR.
    h.travarListaNaRede = true;

    const preservadosSemResumo: string[] = [];
    const vivos = [1, ...Array.from({ length: 49 }, (_, idx) => idx + 12)];
    for (const i of vivos) {
      const pid = `prod-lru-${i}`;
      await act(async () => {
        void caixa.atual!.getReviewsByProduct(pid);
      });
      const esperado = [1, 2, 3, 4, 5].map((n) => i * 10 + n);
      const atual = caixa.atual!.resumoDasAvaliacoes?.porNota;
      if (JSON.stringify(atual) !== JSON.stringify(esperado)) {
        preservadosSemResumo.push(pid);
      }
    }
    expect(preservadosSemResumo).toEqual([]);

    // Com `memoryReviewsCache` também limitado em 50 entradas (T53-06),
    // re-semear a lista em cache garante que `useReviews` entre no ramo SWR
    // (`lerResumoDoBanco`) e prove o descarte real em `resumoDoBancoPorProduto`.
    const listaCheia = (pid: string): Review[] =>
      Array.from({ length: 20 }, (_, idx) => ({
        id: `${pid}-swr-${idx}`,
        productId: pid,
        customerName: "Visitante",
        rating: 5,
        comment: "ok",
        verified: true,
        helpful: 0,
        createdAt: "2026-11-01T10:00:00.000Z",
      }));

    const descartadosComResumo: string[] = [];
    for (let i = 2; i <= 11; i++) {
      const pid = `prod-lru-${i}`;
      updateReviewsCache(pid, listaCheia(pid));
      await act(async () => {
        void caixa.atual!.getReviewsByProduct(pid);
      });
      if (caixa.atual!.resumoDasAvaliacoes?.porNota !== null) {
        descartadosComResumo.push(pid);
      }
    }
    expect(descartadosComResumo).toEqual([]);

    // Libera promises pendentes antes do unmount.
    await act(async () => {
      for (const p of h.pendentesRede) {
        p.resolver({ data: [], error: null });
      }
    });
  });

  it("apenas acessar um produto antigo via cache SWR (sem completar nova leitura da rede) já renova sua posição no LRU", async () => {
    const caixa = { atual: null as ReturnType<typeof useReviews> | null };
    function Sonda() {
      const api = useReviews();
      useEffect(() => {
        caixa.atual = api;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });

    for (let i = 1; i <= 50; i++) {
      await act(async () => {
        await caixa.atual!.getReviewsByProduct(`prod-lru-${i}`);
      });
    }

    // Acesso SWR puro a prod-lru-1 (rede fica pendente e será superada pela
    // próxima consulta, sem nunca chamar gravarResumoDoBanco).
    h.travarListaNaRede = true;
    await act(async () => {
      void caixa.atual!.getReviewsByProduct("prod-lru-1");
    });
    h.travarListaNaRede = false;

    for (let i = 51; i <= 60; i++) {
      await act(async () => {
        await caixa.atual!.getReviewsByProduct(`prod-lru-${i}`);
      });
    }

    h.travarListaNaRede = true;
    await act(async () => {
      void caixa.atual!.getReviewsByProduct("prod-lru-1");
    });
    expect(caixa.atual!.resumoDasAvaliacoes?.porNota).toEqual([
      11, 12, 13, 14, 15,
    ]);

    updateReviewsCache(
      "prod-lru-2",
      Array.from({ length: 20 }, (_, idx) => ({
        id: `prod-lru-2-swr-${idx}`,
        productId: "prod-lru-2",
        customerName: "Visitante",
        rating: 5,
        comment: "ok",
        verified: true,
        helpful: 0,
        createdAt: "2026-11-01T10:00:00.000Z",
      })),
    );
    await act(async () => {
      void caixa.atual!.getReviewsByProduct("prod-lru-2");
    });
    expect(caixa.atual!.resumoDasAvaliacoes?.porNota).toBeNull();

    await act(async () => {
      for (const p of h.pendentesRede) {
        p.resolver({ data: [], error: null });
      }
    });
  });
});
