// @vitest-environment jsdom
//
// Defeito 1 (useQuestions): pergunta enviada e confirmada enquanto uma leitura
// do produto estava em voo permanecia em `enviadasConfirmadas` (visível na
// tela), mas `registrarLeitura` sobrescrevia `questionIdsDoProdutoRef` apenas
// com os ids vindos do banco — descartando respostas em tempo real da loja
// para a pergunta recém-enviada.
import { act, useEffect, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estadoBc = vi.hoisted(() => ({
  ouvintes: [] as Array<(e: MessageEvent) => void>,
  enviadas: [] as unknown[],
}));

vi.hoisted(() => {
  class BroadcastChannelFalso {
    postMessage(mensagem: unknown): void {
      estadoBc.enviadas.push(mensagem);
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

type OuvinteCanal = {
  tabela: string;
  evento: string;
  cb: (payload: unknown) => void;
};

const h = vi.hoisted(() => ({
  isLeader: true,
  ouvintesCanal: [] as OuvinteCanal[],
  resolverLeitura: null as ((dados: unknown[]) => void) | null,
  leituraEmVoo: null as Promise<{ data: unknown[]; error: null }> | null,
  ultimoIdInserido: "",
}));

function criarLocalStorageFake() {
  const mapa = new Map<string, string>();
  return {
    getItem: (k: string) => mapa.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mapa.set(k, v);
    },
    removeItem: (k: string) => {
      mapa.delete(k);
    },
    clear: () => mapa.clear(),
    key: (i: number) => [...mapa.keys()].at(i) ?? null,
    get length() {
      return mapa.size;
    },
  };
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "cliente-1", email: "cliente@teste.com" },
    profile: { full_name: "Ana Silva" },
    isAdmin: false,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.isLeader }),
}));

vi.mock("@/utils/admin_cache", () => ({
  cachedQuestionsData: null,
  setCachedQuestionsData: vi.fn(),
  lerGeracaoDosCachesDeAdmin: () => 0,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: vi.fn(() => {
      const canal: Record<string, unknown> = {};
      canal.on = (
        _tipo: string,
        filtro: { table?: string; event?: string },
        cb: (payload: unknown) => void,
      ) => {
        h.ouvintesCanal.push({
          tabela: filtro.table ?? "",
          evento: filtro.event ?? "*",
          cb,
        });
        return canal;
      };
      canal.subscribe = (cb?: (status: string) => void) => {
        cb?.("SUBSCRIBED");
        return canal;
      };
      return canal;
    }),
    removeChannel: vi.fn(() => Promise.resolve()),
    from: vi.fn((tabela: string) => {
      let inserida: Record<string, unknown> | null = null;
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.in = () => builder;
      builder.order = () => builder;
      builder.limit = () => builder;
      builder.maybeSingle = () => builder;
      builder.abortSignal = () => builder;
      builder.insert = (linha: Record<string, unknown>) => {
        inserida = {
          ...linha,
          created_at: "2026-12-10T12:00:00.000Z",
        };
        h.ultimoIdInserido = String(linha.id ?? "");
        return builder;
      };
      builder.single = () => builder;
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      builder.then = (
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown,
      ) => {
        if (tabela === "questions" && inserida) {
          return Promise.resolve({ data: inserida, error: null }).then(
            resolve,
            reject,
          );
        }
        if (tabela === "questions") {
          const prom =
            h.leituraEmVoo ?? Promise.resolve({ data: [], error: null });
          return prom.then(resolve, reject);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      };
      return builder;
    }),
  },
}));

import { useQuestions } from "@/hooks/useQuestions";
import { esquecerPerguntasGuardadas } from "@/lib/cache-de-perguntas";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("useQuestions — pergunta enviada durante leitura em voo recebe resposta realtime", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let api: ReturnType<typeof useQuestions>;
  let aoMudar: ReturnType<typeof vi.fn<() => void>>;
  let desinscrever: (() => void) | null = null;

  function prepararLeituraPendente() {
    h.leituraEmVoo = new Promise((resolve) => {
      h.resolverLeitura = (dados) => {
        h.leituraEmVoo = null;
        resolve({ data: dados, error: null });
      };
    });
  }

  async function montar(productId: string) {
    function Sonda() {
      const q = useQuestions(productId);
      const qRef = useRef(q);
      qRef.current = q;
      useEffect(() => {
        api = q;
      });
      useEffect(() => {
        desinscrever = qRef.current.subscribeToQuestions(aoMudar, productId);
        return () => {
          desinscrever?.();
          desinscrever = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  beforeEach(() => {
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    esquecerPerguntasGuardadas();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.isLeader = true;
    h.ouvintesCanal = [];
    h.resolverLeitura = null;
    h.leituraEmVoo = null;
    h.ultimoIdInserido = "";
    estadoBc.ouvintes = [];
    estadoBc.enviadas = [];
    aoMudar = vi.fn<() => void>();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    esquecerPerguntasGuardadas();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("líder: pergunta confirmada durante leitura em voo entra no filtro e acorda a página quando a loja responde", async () => {
    await montar("prod-voo-1");
    prepararLeituraPendente();

    let leituraPromise!: Promise<void>;
    await act(async () => {
      leituraPromise = api.getQuestionsByProduct("prod-voo-1");
    });

    // Pergunta enviada enquanto a leitura ainda está em voo.
    await act(async () => {
      await api.addQuestion({
        productId: "prod-voo-1",
        question: "Tem tamanho M?",
      });
    });
    const idEnviado = h.ultimoIdInserido;
    expect(idEnviado).toBeTruthy();

    // A leitura em voo termina com retrato anterior (sem a pergunta recém-enviada).
    await act(async () => {
      h.resolverLeitura?.([
        {
          id: "q-antiga",
          user_id: "cliente-2",
          product_id: "prod-voo-1",
          question: "Qual o tecido?",
          created_at: "2026-12-09T10:00:00.000Z",
          user: { nome_publico: "Maria", avatar_url: null },
          answers: [],
        },
      ]);
      await leituraPromise;
    });

    // A pergunta confirmada continua visível junto da lida.
    expect(api.questions.map((q) => q.id)).toEqual([idEnviado, "q-antiga"]);

    const ouvinteAnswers = h.ouvintesCanal.find((o) => o.tabela === "answers");
    expect(ouvinteAnswers).toBeDefined();

    // Resposta de outro produto continua descartada.
    act(() => {
      ouvinteAnswers?.cb({
        eventType: "INSERT",
        new: { id: "a-alheia", question_id: "q-outro-produto" },
      });
    });
    expect(aoMudar).not.toHaveBeenCalled();

    // Resposta para a pergunta recém-enviada DEVE acordar a página.
    act(() => {
      ouvinteAnswers?.cb({
        eventType: "INSERT",
        new: { id: "a-nova", question_id: idEnviado },
      });
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
  });

  it("aba seguidora: pergunta confirmada durante leitura em voo acorda ao receber broadcast da resposta", async () => {
    h.isLeader = false;
    await montar("prod-voo-2");
    prepararLeituraPendente();

    let leituraPromise!: Promise<void>;
    await act(async () => {
      leituraPromise = api.getQuestionsByProduct("prod-voo-2");
    });

    await act(async () => {
      await api.addQuestion({
        productId: "prod-voo-2",
        question: "Serve no verão?",
      });
    });
    const idEnviado = h.ultimoIdInserido;

    await act(async () => {
      h.resolverLeitura?.([
        {
          id: "q-antiga-2",
          user_id: "cliente-2",
          product_id: "prod-voo-2",
          question: "Tem garantia?",
          created_at: "2026-12-09T10:00:00.000Z",
          user: { nome_publico: "João", avatar_url: null },
          answers: [],
        },
      ]);
      await leituraPromise;
    });

    const [ouvinteBc] = estadoBc.ouvintes;
    expect(ouvinteBc).toBeDefined();

    // Resposta de outro produto não acorda a aba seguidora.
    act(() => {
      ouvinteBc(
        new MessageEvent("message", {
          data: { type: "questions_change", questionId: "q-outro-produto" },
        }),
      );
    });
    expect(aoMudar).not.toHaveBeenCalled();

    // Resposta para a pergunta recém-enviada acorda a aba seguidora.
    act(() => {
      ouvinteBc(
        new MessageEvent("message", {
          data: { type: "questions_change", questionId: idEnviado },
        }),
      );
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);
  });

  it("pergunta enviada excluída via realtime DELETE sai do conjunto de filtro", async () => {
    await montar("prod-voo-3");
    prepararLeituraPendente();

    let leituraPromise!: Promise<void>;
    await act(async () => {
      leituraPromise = api.getQuestionsByProduct("prod-voo-3");
    });
    await act(async () => {
      await api.addQuestion({
        productId: "prod-voo-3",
        question: "Vou ser removida?",
      });
    });
    const idEnviado = h.ultimoIdInserido;

    await act(async () => {
      h.resolverLeitura?.([]);
      await leituraPromise;
    });

    const ouvinteDelete = h.ouvintesCanal.find(
      (o) => o.tabela === "questions" && o.evento === "DELETE",
    );
    const ouvinteAnswers = h.ouvintesCanal.find((o) => o.tabela === "answers");

    act(() => {
      ouvinteDelete?.cb({ eventType: "DELETE", old: { id: idEnviado } });
    });

    act(() => {
      ouvinteAnswers?.cb({
        eventType: "INSERT",
        new: { id: "a-tardia", question_id: idEnviado },
      });
    });
    expect(aoMudar).not.toHaveBeenCalled();
  });
});
