// @vitest-environment jsdom
//
// Defeito 2 (useQuestions.getQuestionsByProduct):
// - remove a consulta inútil a `vw_produtos_public` (ProductQA não usa
//   productName/productImage), cuja falha derrubava a lista já carregada;
// - publica as perguntas e encerra `loading` antes de buscar o selo Comprador
//   em `marketplace_orders`;
// - consulta lotes de `marketplace_orders` em paralelo com proteção por lote,
//   garantindo que falha ou demora nunca percam perguntas nem travem a tela.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  if (typeof globalThis.BroadcastChannel === "undefined") {
    class BroadcastChannelFalso {
      postMessage(): void {}
      addEventListener(): void {}
      removeEventListener(): void {}
      close(): void {}
    }
    (globalThis as unknown as Record<string, unknown>).BroadcastChannel =
      BroadcastChannelFalso;
  }
});

type LoteOrders = {
  ids: string[];
  resolver: (res: { data: unknown; error: unknown }) => void;
};

const h = vi.hoisted(() => ({
  usuario: { id: "cliente-1" } as { id: string } | null,
  tabelasChamadas: [] as string[],
  perguntasLogadas: [] as Record<string, unknown>[],
  perguntasAnonimas: [] as Record<string, unknown>[],
  respostasAnonimas: [] as Record<string, unknown>[],
  ordersPendentes: [] as LoteOrders[],
  segurarOrders: false,
  falharOrders: false,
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
  useAuth: () => ({ user: h.usuario, isAdmin: false, profile: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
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
    from: vi.fn((tabela: string) => {
      h.tabelasChamadas.push(tabela);
      let idsIn: string[] = [];
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.order = () => builder;
      builder.limit = () => builder;
      builder.maybeSingle = () => builder;
      builder.abortSignal = () => builder;
      builder.in = (_col: string, valores: string[]) => {
        idsIn = valores;
        return builder;
      };
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      builder.then = (
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown,
      ) => {
        if (tabela === "vw_produtos_public") {
          return Promise.reject(
            new Error("vw_produtos_public não deve ser consultada aqui"),
          ).then(resolve, reject);
        }
        if (tabela === "vw_questions_public") {
          return Promise.resolve({
            data: h.perguntasAnonimas,
            error: null,
          }).then(resolve, reject);
        }
        if (tabela === "answers") {
          return Promise.resolve({
            data: h.respostasAnonimas,
            error: null,
          }).then(resolve, reject);
        }
        if (tabela === "questions") {
          return Promise.resolve({
            data: h.perguntasLogadas,
            error: null,
          }).then(resolve, reject);
        }
        if (tabela === "marketplace_orders") {
          if (h.falharOrders) {
            return Promise.resolve({
              data: null,
              error: { message: "Erro em marketplace_orders" },
            }).then(resolve, reject);
          }
          if (h.segurarOrders) {
            return new Promise<{ data: unknown; error: unknown }>((res) => {
              h.ordersPendentes.push({ ids: idsIn, resolver: res });
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(
            resolve,
            reject,
          );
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

describe("useQuestions.getQuestionsByProduct — sem vw_produtos_public e selos sem travar exibição", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let api: ReturnType<typeof useQuestions>;

  function Sonda({ productId }: { productId: string }) {
    const q = useQuestions(productId);
    useEffect(() => {
      api = q;
    });
    return null;
  }

  async function montar(productId: string) {
    await act(async () => {
      raiz.render(<Sonda productId={productId} />);
    });
  }

  beforeEach(() => {
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    esquecerPerguntasGuardadas();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.clearAllMocks();
    h.usuario = { id: "cliente-1" };
    h.tabelasChamadas = [];
    h.perguntasLogadas = [];
    h.perguntasAnonimas = [];
    h.respostasAnonimas = [];
    h.ordersPendentes = [];
    h.segurarOrders = false;
    h.falharOrders = false;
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("visitante e cliente logada não consultam vw_produtos_public ao carregar perguntas do produto", async () => {
    h.usuario = null;
    h.perguntasAnonimas = [
      {
        id: "q-anon-1",
        product_id: "prod-sem-vw-anon",
        question: "Entrega hoje?",
        created_at: "2026-12-10T10:00:00.000Z",
        author_name: "Visitante",
        author_avatar_url: null,
      },
    ];
    await montar("prod-sem-vw-anon");
    await act(async () => {
      await api.getQuestionsByProduct("prod-sem-vw-anon");
    });
    expect(h.tabelasChamadas).not.toContain("vw_produtos_public");
    expect(api.error).toBeNull();
    expect(api.questions.map((q) => q.id)).toEqual(["q-anon-1"]);

    h.tabelasChamadas = [];
    h.usuario = { id: "cliente-1" };
    h.perguntasLogadas = [
      {
        id: "q-auth-1",
        user_id: "autor-1",
        product_id: "prod-sem-vw-auth",
        question: "Tem garantia?",
        created_at: "2026-12-10T10:00:00.000Z",
        user: { nome_publico: "Carla", avatar_url: null },
        answers: [],
      },
    ];
    await montar("prod-sem-vw-auth");
    await act(async () => {
      await api.getQuestionsByProduct("prod-sem-vw-auth");
    });
    expect(h.tabelasChamadas).not.toContain("vw_produtos_public");
    expect(api.error).toBeNull();
    expect(api.questions.map((q) => q.id)).toEqual(["q-auth-1"]);
  });

  it("exibe as perguntas e encerra loading imediatamente, sem aguardar marketplace_orders, e aplica o selo quando ele chega", async () => {
    h.segurarOrders = true;
    h.perguntasLogadas = [
      {
        id: "q-selo-1",
        user_id: "autor-comprador",
        product_id: "prod-selo-lento",
        question: "A forma é grande?",
        created_at: "2026-12-10T10:00:00.000Z",
        user: { nome_publico: "Beatriz", avatar_url: null },
        answers: [],
      },
    ];
    await montar("prod-selo-lento");

    let leitura!: Promise<void>;
    await act(async () => {
      leitura = api.getQuestionsByProduct("prod-selo-lento");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    // Mesmo com marketplace_orders pendurado, as perguntas já estão na tela.
    expect(h.ordersPendentes).toHaveLength(1);
    expect(api.loading).toBe(false);
    expect(api.error).toBeNull();
    expect(api.questions).toHaveLength(1);
    expect(api.questions[0]?.question).toBe("A forma é grande?");
    expect(api.questions[0]?.isVerified).toBe(false);

    // Quando marketplace_orders responde, o selo Comprador entra na tela e no cache.
    await act(async () => {
      h.ordersPendentes[0]?.resolver({
        data: [{ user_id: "autor-comprador" }],
        error: null,
      });
      await leitura;
    });
    expect(api.questions[0]?.isVerified).toBe(true);
    const cacheBruto = localStorage.getItem(
      "ikcous_questions_cache_prod-selo-lento:auth:cliente-1",
    );
    expect(JSON.parse(cacheBruto ?? "[]")[0]?.isVerified).toBe(true);
  });

  it("falha ou timeout em marketplace_orders não perde as perguntas já carregadas nem exibe erro", async () => {
    vi.useFakeTimers();
    h.segurarOrders = true;
    h.perguntasLogadas = [
      {
        id: "q-timeout-1",
        user_id: "autor-1",
        product_id: "prod-selo-timeout",
        question: "Vem com nota fiscal?",
        created_at: "2026-12-10T10:00:00.000Z",
        user: { nome_publico: "Lucas", avatar_url: null },
        answers: [],
      },
    ];
    await montar("prod-selo-timeout");

    let leitura!: Promise<void>;
    await act(async () => {
      leitura = api.getQuestionsByProduct("prod-selo-timeout");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(api.loading).toBe(false);
    expect(api.questions.map((q) => q.id)).toEqual(["q-timeout-1"]);

    // Estoura o prazo de 15 s em marketplace_orders.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15001);
      await leitura;
    });
    expect(api.error).toBeNull();
    expect(api.questions.map((q) => q.id)).toEqual(["q-timeout-1"]);
    expect(toast.error).not.toHaveBeenCalled();

    // Erro explícito do banco em marketplace_orders também preserva as perguntas.
    h.segurarOrders = false;
    h.falharOrders = true;
    await act(async () => {
      await api.getQuestionsByProduct("prod-selo-timeout");
    });
    expect(api.error).toBeNull();
    expect(api.questions.map((q) => q.id)).toEqual(["q-timeout-1"]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("consulta lotes de marketplace_orders em paralelo em vez de em série", async () => {
    h.segurarOrders = true;
    h.perguntasLogadas = Array.from({ length: 205 }, (_, i) => ({
      id: `q-lote-${i}`,
      user_id: `autor-${i}`,
      product_id: "prod-muitos-autores",
      question: `Pergunta ${i}`,
      created_at: "2026-12-10T10:00:00.000Z",
      user: { nome_publico: `Cliente ${i}`, avatar_url: null },
      answers: [],
    }));
    await montar("prod-muitos-autores");

    // Sobe o teto para caber mais de 100 autores numa leitura.
    await act(async () => {
      const primeira = api.getQuestionsByProduct("prod-muitos-autores");
      for (let i = 0; i < 10; i++) await Promise.resolve();
      h.ordersPendentes
        .splice(0)
        .forEach((l) => l.resolver({ data: [], error: null }));
      await primeira;
    });
    for (let passo = 0; passo < 10; passo++) {
      await act(async () => {
        const mais = api.carregarMaisPerguntas("prod-muitos-autores");
        for (let i = 0; i < 10; i++) await Promise.resolve();
        h.ordersPendentes
          .splice(0)
          .forEach((l) => l.resolver({ data: [], error: null }));
        await mais;
      });
    }

    h.ordersPendentes = [];
    let leitura!: Promise<void>;
    await act(async () => {
      leitura = api.getQuestionsByProduct("prod-muitos-autores");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    // Todos os 3 lotes (100 + 100 + 5) já devem estar em voo simultaneamente.
    expect(h.ordersPendentes.map((l) => l.ids.length)).toEqual([100, 100, 5]);
    expect(api.loading).toBe(false);
    expect(api.questions).toHaveLength(205);

    await act(async () => {
      for (const lote of h.ordersPendentes) {
        lote.resolver({
          data: lote.ids.map((id) => ({ user_id: id })),
          error: null,
        });
      }
      await leitura;
    });
    expect(api.questions.every((q) => q.isVerified)).toBe(true);
  });
});
