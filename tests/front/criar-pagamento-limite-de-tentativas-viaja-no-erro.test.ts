import { useOrders } from "@/hooks/useOrders";
import { supabase } from "@/lib/supabase";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O 409 do teto de tentativas do cartão (criar-pagamento/index.ts,
 * `respostaTetoDoCartao`) carrega `limiteDeTentativas: true` — e "nenhuma tela
 * lê hoje" era o comentário da edge. Para a tela distinguir o limite da forma
 * desligada (mesmo `codigo`), `criarPagamento` precisa transportar o marcador
 * no Error, com a MESMA régua estrita de `terminal`/`cartaoEmAnalise`: só o
 * `true` literal conta, falha fechada em qualquer outra coisa.
 *
 * Mesmo dublê de React de criar-pagamento-erro-cartao-em-analise.test.ts.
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

function erroDeInvokeComCorpo(corpo: Record<string, unknown>, status = 409) {
  return {
    message: "Edge Function returned a non-2xx status code",
    context: { status, json: async () => corpo },
  };
}

const ARGS = { orderId: "ped-1", metodo: "cartao" as const };

describe("useOrders/criarPagamento propaga o limiteDeTentativas do 409", () => {
  beforeEach(() => {
    vi.mocked(supabase.functions.invoke).mockReset();
  });

  it("409 com limiteDeTentativas:true lança Error com a marca, o código e SEM terminal", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: erroDeInvokeComCorpo({
        error: "Muitas tentativas com cartão. Para concluir, pague com PIX.",
        codigo: "CARTAO_FORMA_DESLIGADA",
        limiteDeTentativas: true,
      }),
    } as any);

    const erro = await useOrders(false, true)
      .criarPagamento(ARGS as any)
      .catch((e: any) => e);

    expect(erro).toBeInstanceOf(Error);
    expect(erro.limiteDeTentativas).toBe(true);
    expect(erro.codigo).toBe("CARTAO_FORMA_DESLIGADA");
    expect(erro.terminal).toBe(false);
    expect(erro.httpStatus).toBe(409);
    expect(erro.message).toBe(
      "Muitas tentativas com cartão. Para concluir, pague com PIX.",
    );
  });

  it.each([
    ["string 'true'", "true"],
    ["número 1", 1],
    ["false", false],
    ["objeto", {}],
  ])(
    "CONTROLE: %s NÃO vira o marcador (régua estrita, falha fechada)",
    async (_nome, valor) => {
      vi.mocked(supabase.functions.invoke).mockResolvedValue({
        data: null,
        error: erroDeInvokeComCorpo({
          error: "Esta forma de pagamento não está disponível nesta loja.",
          codigo: "CARTAO_FORMA_DESLIGADA",
          limiteDeTentativas: valor,
        }),
      } as any);

      const erro = await useOrders(false, true)
        .criarPagamento(ARGS as any)
        .catch((e: any) => e);

      expect("limiteDeTentativas" in erro).toBe(false);
    },
  );

  it("CONTROLE: a forma desligada de verdade (sem o campo) não ganha o marcador", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: erroDeInvokeComCorpo({
        error: "Esta forma de pagamento não está disponível nesta loja.",
        codigo: "CARTAO_FORMA_DESLIGADA",
      }),
    } as any);

    const erro = await useOrders(false, true)
      .criarPagamento(ARGS as any)
      .catch((e: any) => e);

    expect("limiteDeTentativas" in erro).toBe(false);
    expect(erro.codigo).toBe("CARTAO_FORMA_DESLIGADA");
  });
});
