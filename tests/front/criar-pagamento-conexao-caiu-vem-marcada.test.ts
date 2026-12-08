import { useOrders } from "@/hooks/useOrders";
import { supabase } from "@/lib/supabase";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `criarPagamento` (useOrders.ts) marca com `conexaoCaiu: true` o erro em que o
 * fetch da edge REJEITOU antes de existir resposta (`FunctionsFetchError`).
 * É o que deixa a tela do Pix (verificação manual, caça 02/12/2026 L7-07)
 * distinguir "a rede falhou, nada chegou ao servidor" de "o servidor
 * respondeu e ainda não confirmou" — só este segundo gasta uma das 5 consultas.
 * Aditivo: os demais campos do erro (`terminal`, `httpStatus`...) não mudam, e
 * resposta HTTP NUNCA ganha a marca.
 *
 * Mesmo dublê de React de criar-pagamento-erro-terminal-estrito-e-status-http.
 */
vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  return {
    ...real,
    useState: (inicial: unknown) => [
      typeof inicial === "function" ? (inicial as () => unknown)() : inicial,
      vi.fn(),
    ],
    useCallback: (fn: unknown) => fn,
    useEffect: () => {},
    useRef: (inicial: unknown) => ({ current: inicial }),
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, isAdmin: false }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));

const ARGS_MINIMOS = { orderId: "ped-1", metodo: "verificar" as const };

let criarPagamento: ReturnType<typeof useOrders>["criarPagamento"];
beforeAll(() => {
  criarPagamento = useOrders(false, true).criarPagamento;
});

type ErroLancado = Error & { conexaoCaiu?: unknown; httpStatus?: unknown };

async function erroLancadoCom(error: unknown): Promise<ErroLancado> {
  vi.mocked(supabase.functions.invoke).mockResolvedValue({
    data: null,
    error,
  } as never);
  try {
    await criarPagamento(ARGS_MINIMOS);
  } catch (err) {
    return err as ErroLancado;
  }
  throw new Error("criarPagamento deveria ter lançado");
}

describe("criarPagamento — a queda de conexão vem marcada", () => {
  beforeEach(() => {
    vi.mocked(supabase.functions.invoke).mockReset();
  });

  it("FunctionsFetchError (o fetch rejeitou): o erro lançado traz conexaoCaiu true e nenhum httpStatus", async () => {
    const queda = Object.assign(
      new Error("Failed to send a request to the Edge Function"),
      { name: "FunctionsFetchError", context: new TypeError("Load failed") },
    );
    const erro = await erroLancadoCom(queda);
    expect(erro.message).toBe("Não foi possível gerar a cobrança.");
    expect(erro.conexaoCaiu).toBe(true);
    expect(erro.httpStatus).toBeUndefined();
  });

  it("resposta HTTP do servidor (503, 401) NUNCA ganha a marca", async () => {
    for (const status of [503, 401, 409]) {
      const erro = await erroLancadoCom(
        Object.assign(
          new Error("Edge Function returned a non-2xx status code"),
          {
            name: "FunctionsHttpError",
            context: { json: async () => ({ error: "x" }), status },
          },
        ),
      );
      expect(erro.conexaoCaiu).toBeUndefined();
      expect(erro.httpStatus).toBe(status);
    }
  });
});
