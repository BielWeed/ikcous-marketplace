// @vitest-environment jsdom
//
// TREM 8 (Peça 4):
// `getAllQuestions` em `useQuestions.ts`:
// 1) `finally` só desliga `loading` quando a chamada que terminou ainda é a mais
//    recente (`allQuestionsAbortControllerRef.current === controlador`);
// 2) resposta atrasada de chamada já abortada não sobrescreve `questions`;
// 3) ramo não-admin tem `aguardarComPrazo` único e checa `signal.aborted`.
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

const h = vi.hoisted(() => ({
  isAdmin: true,
  rpcQueue: [] as Array<() => Promise<unknown>>,
  fromQueue: [] as Array<(tabela: string) => Promise<unknown>>,
  fromChamadas: [] as string[],
  toastErro: vi.fn(),
}));

function criarBuilder(tabela: string) {
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.ilike = () => b;
  b.limit = () => b;
  b.or = () => b;
  b.eq = () => b;
  b.order = () => b;
  b.range = () => b;
  b.in = () => b;
  b.abortSignal = () => b;
  // biome-ignore lint/suspicious/noThenProperty: mock thenable do Supabase
  b.then = (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
    h.fromChamadas.push(tabela);
    const proximo = h.fromQueue.shift();
    const promessa = proximo
      ? proximo(tabela)
      : Promise.resolve({ data: [], error: null, count: 0 });
    return promessa.then(resolve, reject);
  };
  return b;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => ({
      abortSignal: () => {
        const fn = h.rpcQueue.shift();
        return fn
          ? fn()
          : Promise.resolve({
              data: { data: [], total_count: 0 },
              error: null,
            });
      },
    }),
    from: (tabela: string) => criarBuilder(tabela),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "usr-1" },
    isAdmin: h.isAdmin,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: h.toastErro, info: vi.fn() },
}));

import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useQuestions } from "@/hooks/useQuestions";
import { PRAZO_DA_CONSULTA_DO_PAINEL_MS } from "@/lib/prazo-da-requisicao";
import { limparCachesDeAdmin } from "@/utils/admin_cache";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const linha = (id: string, texto: string) => ({
  id,
  user_id: "c-1",
  product_id: "p-1",
  question: texto,
  created_at: "2026-12-01T10:00:00.000Z",
  product: { nome: "Produto", imagem_url: null },
  user: { full_name: "Ana", avatar_url: null },
  answers: [],
});

describe("useQuestions — getAllQuestions concorrência e prazo não-admin", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let atual: ReturnType<typeof useQuestions>;

  beforeEach(() => {
    vi.useFakeTimers();
    h.isAdmin = true;
    h.rpcQueue = [];
    h.fromQueue = [];
    h.fromChamadas = [];
    h.toastErro.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    limparCachesDeAdmin();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montar() {
    function Sonda() {
      const q = useQuestions();
      useEffect(() => {
        atual = q;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  it("chamada #1 abortada por #2 não desliga loading nem sobrescreve o estado de #2 ao terminar tarde", async () => {
    let resolver1!: (v: unknown) => void;
    let resolver2!: (v: unknown) => void;
    h.rpcQueue.push(
      () =>
        new Promise((resolve) => {
          resolver1 = resolve;
        }),
      () =>
        new Promise((resolve) => {
          resolver2 = resolve;
        }),
    );

    await montar();

    await act(async () => {
      void atual.getAllQuestions(0, 10, "all", "um");
    });
    expect(atual.loading).toBe(true);

    await act(async () => {
      void atual.getAllQuestions(0, 10, "all", "dois");
    });
    expect(atual.loading).toBe(true);

    // #1 termina com dados velhos enquanto #2 ainda está em voo:
    // loading precisa seguir true, e os dados velhos não podem entrar.
    await act(async () => {
      resolver1({
        data: { data: [linha("q-velha", "Pergunta velha")], total_count: 1 },
        error: null,
      });
    });

    expect(atual.loading).toBe(true);
    expect(atual.questions).toEqual([]);

    // Agora #2 termina: loading desliga e ficam os dados de #2.
    await act(async () => {
      resolver2({
        data: { data: [linha("q-nova", "Pergunta nova")], total_count: 1 },
        error: null,
      });
    });

    expect(atual.loading).toBe(false);
    expect(atual.questions.map((q) => q.id)).toEqual(["q-nova"]);
  });

  it("ramo não-admin aplica prazo único quando a consulta pendura", async () => {
    h.isAdmin = false;
    h.fromQueue.push(() => new Promise(() => {}));

    await montar();

    let resultado:
      | Awaited<ReturnType<typeof atual.getAllQuestions>>
      | undefined;
    await act(async () => {
      void atual.getAllQuestions(0, 10, "all", "").then((r) => {
        resultado = r;
      });
    });
    expect(atual.loading).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS + 1);
    });

    expect(resultado?.falhou).toBe(true);
    expect(atual.loading).toBe(false);
    expect(atual.erroDaListagemAdmin).toEqual(expect.any(String));
  });

  it("ramo não-admin checa signal.aborted entre consultas sequenciais e não dispara a próxima após abortar", async () => {
    h.isAdmin = false;
    let resolverPerfis1!: (v: unknown) => void;
    h.fromQueue.push(
      () =>
        new Promise((resolve) => {
          resolverPerfis1 = resolve;
        }),
      () => Promise.resolve({ data: [], error: null, count: 0 }),
    );

    await montar();

    await act(async () => {
      void atual.getAllQuestions(0, 10, "all", "ana");
    });
    expect(h.fromChamadas).toEqual(["public_profiles"]);

    // Chamada #2 sem search aborta #1 antes de #1 consultar vw_produtos_public.
    await act(async () => {
      await atual.getAllQuestions(0, 10, "all", "");
    });
    const chamadasApos2 = [...h.fromChamadas];

    await act(async () => {
      resolverPerfis1({ data: [{ id: "u-1" }], error: null });
    });

    expect(h.fromChamadas).toEqual(chamadasApos2);
  });
});
