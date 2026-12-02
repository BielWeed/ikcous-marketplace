import {
  MENSAGEM_CANCELAMENTO_RECUPERAVEL,
  lerRespostaDoCancelamento,
} from "@/hooks/useOrders";
import { MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR } from "@/lib/situacao-da-sessao";
import { supabase } from "@/lib/supabase";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Cancelar pedido pago pelo app com a sessão perdida (caça 02/12/2026,
 * achado 1). Na janela em que a renovação do token falha, a chamada à edge
 * `criar-pagamento` (`metodo: "cancelar"`) sai só com a chave pública:
 *   - o servidor responde 404 "Pedido não encontrado." (não sabe de quem é o
 *     pedido) e a tela dizia isso de um pedido que existe;
 *   - ou o gateway barra com 401 (sem a chave `error`) e a tela dizia "Tente
 *     de novo em instantes" para sempre.
 * Agora: sem sessão confirmada, a frase é a da sessão vencida. Com sessão
 * válida, o 404 continua sendo "Pedido não encontrado." (pedido alheio).
 *
 * O que NUNCA muda: o desfecho (404 segue `recusado`, 401/403 seguem
 * `recuperavel`) e nenhum caminho vira `cancelado`. É só a frase.
 *
 * Mesmo dublê de React de criar-pagamento-erro.test.ts (o `useOrders` chama
 * `useAuth`/`useLeaderElection` e o projeto não tem @testing-library); aqui só
 * a função pura `lerRespostaDoCancelamento` é exercitada, com o
 * `supabase.auth.getSession` do dublê decidindo a sessão.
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
    auth: { getSession: vi.fn() },
  },
}));

const getSession = () => vi.mocked(supabase.auth.getSession);

const SEM_SESSAO = { data: { session: null }, error: null } as never;
const COM_SESSAO = {
  data: {
    session: { access_token: "jwt-da-cliente", user: { id: "cliente-1" } },
  },
  error: null,
} as never;

/** Erro como o supabase-js v2 o entrega: o corpo fica em `error.context`. */
function erroDaEdge(status: number, corpo: unknown) {
  return {
    message: "Edge Function returned a non-2xx status code",
    context: { status, json: async () => corpo },
  };
}

const CORPO_404 = { error: "Pedido não encontrado.", terminal: true };
// O gateway (verify_jwt) responde assim: sem a chave `error` da nossa edge.
const CORPO_401_DO_GATEWAY = { code: 401, message: "Invalid JWT" };

describe("cancelar pedido pela edge com a sessão perdida", () => {
  beforeEach(() => {
    getSession().mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Revisão Opus (02/12): o 404 da edge vem ANTES de olhar o estado do pedido,
  // então uma resposta perdida numa tentativa anterior (ou um cancelamento da
  // loja em outro aparelho) também chega aqui. A frase não pode afirmar que o
  // pedido "ainda não foi cancelado": manda conferir antes de tentar de novo.
  it("a frase é a da sessão vencida, manda conferir o pedido e não afirma o estado dele", () => {
    expect(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR).toMatch(/Sua sessão venceu/);
    expect(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR).toMatch(/Entre de novo/);
    expect(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR).toMatch(/confira o pedido/);
    expect(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR).not.toMatch(
      /não foi cancelado/,
    );
  });

  describe("404 'Pedido não encontrado.'", () => {
    it("SEM sessão: diz que a sessão venceu (e segue 'recusado': nada foi cancelado)", async () => {
      getSession().mockResolvedValue(SEM_SESSAO);

      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(404, CORPO_404),
      );

      expect(resposta.mensagem).toBe(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR);
      expect(resposta.desfecho).toBe("recusado");
    });

    it("COM sessão válida: continua 'Pedido não encontrado.' (pedido alheio ou inexistente)", async () => {
      getSession().mockResolvedValue(COM_SESSAO);

      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(404, CORPO_404),
      );

      expect(resposta).toEqual({
        desfecho: "recusado",
        mensagem: "Pedido não encontrado.",
      });
    });

    it("LIMITE: o SDK lançou ao ler a sessão = 'não sei' mantém a frase antiga", async () => {
      getSession().mockRejectedValue(new Error("storage indisponível"));

      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(404, CORPO_404),
      );

      expect(resposta).toEqual({
        desfecho: "recusado",
        mensagem: "Pedido não encontrado.",
      });
    });

    it("LIMITE: o SDK pendurou na leitura da sessão = 'não sei' (prazo) mantém a frase antiga", async () => {
      vi.useFakeTimers();
      getSession().mockReturnValue(new Promise(() => {}) as never);

      const pendente = lerRespostaDoCancelamento(
        null,
        erroDaEdge(404, CORPO_404),
      );
      await vi.advanceTimersByTimeAsync(10_000);

      expect(await pendente).toEqual({
        desfecho: "recusado",
        mensagem: "Pedido não encontrado.",
      });
    });

    it("LIMITE: 404 sem texto do servidor não é 'não encontrado' (segue recuperável, sem olhar a sessão)", async () => {
      getSession().mockResolvedValue(SEM_SESSAO);

      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(404, {}),
      );

      expect(resposta).toEqual({
        desfecho: "recuperavel",
        mensagem: MENSAGEM_CANCELAMENTO_RECUPERAVEL,
      });
    });
  });

  describe("401 do gateway (token recusado)", () => {
    it("diz que a sessão venceu em vez de 'tente de novo em instantes' (segue recuperável)", async () => {
      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(401, CORPO_401_DO_GATEWAY),
      );

      expect(resposta.mensagem).toBe(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR);
      expect(resposta.desfecho).toBe("recuperavel");
    });
  });

  describe("403", () => {
    it("SEM sessão: diz que a sessão venceu (recuperável, como sempre foi)", async () => {
      getSession().mockResolvedValue(SEM_SESSAO);

      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(403, { message: "forbidden" }),
      );

      expect(resposta.mensagem).toBe(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR);
      expect(resposta.desfecho).toBe("recuperavel");
    });

    it("COM sessão válida: fica o genérico de sempre (o 403 não fala da sessão)", async () => {
      getSession().mockResolvedValue(COM_SESSAO);

      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(403, { message: "forbidden" }),
      );

      expect(resposta).toEqual({
        desfecho: "recuperavel",
        mensagem: MENSAGEM_CANCELAMENTO_RECUPERAVEL,
      });
    });
  });

  describe("o que NÃO pode mudar (dinheiro)", () => {
    it("nenhuma resposta de sessão perdida vira 'cancelado'", async () => {
      getSession().mockResolvedValue(SEM_SESSAO);
      const respostas = await Promise.all([
        lerRespostaDoCancelamento(null, erroDaEdge(404, CORPO_404)),
        lerRespostaDoCancelamento(null, erroDaEdge(401, CORPO_401_DO_GATEWAY)),
        lerRespostaDoCancelamento(null, erroDaEdge(403, {})),
      ]);

      for (const r of respostas) {
        expect(r.desfecho).not.toBe("cancelado");
        expect(r.jaEstava).toBeUndefined();
      }
    });

    it("um corpo de erro que diz 'cancelado' continua rebaixado a recuperável (a sessão não muda isso)", async () => {
      getSession().mockResolvedValue(SEM_SESSAO);

      const resposta = await lerRespostaDoCancelamento(
        null,
        erroDaEdge(404, { cancelamento: "cancelado" }),
      );

      expect(resposta.desfecho).toBe("recuperavel");
      expect(resposta.mensagem).toBe(MENSAGEM_CANCELAMENTO_RECUPERAVEL);
    });

    it.each([
      [
        "409 mudou",
        409,
        { cancelamento: "mudou", mensagem: "O pedido mudou." },
      ],
      ["503 da edge", 503, { error: "Não foi possível verificar o pedido." }],
      ["500 sem corpo", 500, {}],
    ])(
      "%s: não consulta a sessão e segue como estava",
      async (_rotulo, status, corpo) => {
        getSession().mockResolvedValue(SEM_SESSAO);

        const resposta = await lerRespostaDoCancelamento(
          null,
          erroDaEdge(status, corpo),
        );

        expect(getSession()).not.toHaveBeenCalled();
        expect(resposta.mensagem).not.toBe(MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR);
      },
    );

    it("200 'cancelado' não consulta a sessão e continua cancelado", async () => {
      const resposta = await lerRespostaDoCancelamento(
        { cancelamento: "cancelado", mensagem: "Pedido cancelado." },
        null,
      );

      expect(getSession()).not.toHaveBeenCalled();
      expect(resposta.desfecho).toBe("cancelado");
    });
  });
});
