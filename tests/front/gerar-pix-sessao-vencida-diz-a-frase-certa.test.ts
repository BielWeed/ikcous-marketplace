import {
  AVISO_PIX_SEM_SESSAO,
  dispararPagamentoPix,
} from "@/components/checkout/PagamentoOnline";
import { supabase } from "@/lib/supabase";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Gerar (ou retomar) o PIX com a sessão perdida (caça 02/12/2026, achado 2).
 * Na janela em que a renovação do token falha, `criar-pagamento` recebe só a
 * chave pública, `subDoToken` é nulo e a edge responde 404 "Pedido não
 * encontrado." com `terminal: true` — a tela mostrava uma caixa vermelha SEM
 * "Tentar de novo" para um pedido que existe e vale por 30 minutos. Se o
 * gateway barra antes (401, sem `terminal`), a tela dizia a frase genérica.
 *
 * Agora, sem sessão confirmada, a cliente lê a MESMA frase da verificação do
 * PIX (`AVISO_PIX_SEM_SESSAO`), como erro recuperável. Com sessão válida, o
 * 404 continua terminal (pedido alheio ou inexistente).
 *
 * O que NÃO muda: nada repete a criação sozinho (uma chamada só, a nova só sai
 * no toque em "Tentar de novo"), e nada é marcado pago nem cancelado — só
 * `onErro` é chamado.
 *
 * Mesmo dublê de React de criar-pagamento-pix-indisponivel-na-loja.test.ts.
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

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Erro como o `criarPagamento` do useOrders o monta (terminal + httpStatus). */
const erroDaEdge = (
  mensagem: string,
  extra: { terminal: boolean; httpStatus?: number },
) => Object.assign(new Error(mensagem), { cartaoEmAnalise: false, ...extra });

const RESPOSTA_PIX = {
  paymentId: "pay-1",
  statusPagamento: "aguardando",
  expiraEm: "2999-01-01T00:00:00.000Z",
  qrCode: "000201...",
  qrCodeBase64: "abc123",
};

let seq = 0;
const novoPedido = () => `ped-sessao-vencida-${++seq}`;

describe("gerar o PIX com a sessão perdida", () => {
  beforeEach(() => {
    getSession().mockReset();
  });

  it("a frase é a MESMA da verificação do PIX (uma só fonte)", () => {
    expect(AVISO_PIX_SEM_SESSAO).toMatch(/^Sua sessão venceu\. Entre de novo/);
  });

  it("404 terminal SEM sessão: mostra a frase da sessão, recuperável (volta o 'Tentar de novo')", async () => {
    getSession().mockResolvedValue(SEM_SESSAO);
    const onErro = vi.fn();
    const criarPagamento = vi.fn().mockRejectedValue(
      erroDaEdge("Pedido não encontrado.", {
        terminal: true,
        httpStatus: 404,
      }),
    );

    dispararPagamentoPix({
      orderId: novoPedido(),
      criarPagamento,
      onErro,
      onPix: vi.fn(),
    });
    await esperarMicrotarefas();
    await esperarMicrotarefas();

    expect(onErro).toHaveBeenCalledTimes(1);
    // Exatamente dois argumentos: sem `sinal` (o checkout só trata "sem sinal"
    // como o erro comum, com o botão de tentar de novo).
    expect(onErro.mock.calls[0]).toEqual([AVISO_PIX_SEM_SESSAO, "recuperavel"]);
  });

  it("404 terminal COM sessão válida: continua 'Pedido não encontrado.' terminal (pedido alheio)", async () => {
    getSession().mockResolvedValue(COM_SESSAO);
    const onErro = vi.fn();
    const criarPagamento = vi.fn().mockRejectedValue(
      erroDaEdge("Pedido não encontrado.", {
        terminal: true,
        httpStatus: 404,
      }),
    );

    dispararPagamentoPix({
      orderId: novoPedido(),
      criarPagamento,
      onErro,
      onPix: vi.fn(),
    });
    await esperarMicrotarefas();
    await esperarMicrotarefas();

    expect(onErro).toHaveBeenCalledTimes(1);
    expect(onErro).toHaveBeenCalledWith("Pedido não encontrado.", "terminal");
  });

  it("LIMITE: o SDK lançou ao ler a sessão = 'não sei' mantém o terminal de sempre", async () => {
    getSession().mockRejectedValue(new Error("storage indisponível"));
    const onErro = vi.fn();
    const criarPagamento = vi.fn().mockRejectedValue(
      erroDaEdge("Pedido não encontrado.", {
        terminal: true,
        httpStatus: 404,
      }),
    );

    dispararPagamentoPix({
      orderId: novoPedido(),
      criarPagamento,
      onErro,
      onPix: vi.fn(),
    });
    await esperarMicrotarefas();
    await esperarMicrotarefas();

    expect(onErro).toHaveBeenCalledTimes(1);
    expect(onErro).toHaveBeenCalledWith("Pedido não encontrado.", "terminal");
  });

  it("401 do gateway (sem 'terminal', mensagem genérica): diz a frase da sessão, recuperável", async () => {
    const onErro = vi.fn();
    const criarPagamento = vi.fn().mockRejectedValue(
      erroDaEdge("Não foi possível gerar a cobrança.", {
        terminal: false,
        httpStatus: 401,
      }),
    );

    dispararPagamentoPix({
      orderId: novoPedido(),
      criarPagamento,
      onErro,
      onPix: vi.fn(),
    });
    await esperarMicrotarefas();
    await esperarMicrotarefas();

    expect(onErro).toHaveBeenCalledTimes(1);
    expect(onErro.mock.calls[0]).toEqual([AVISO_PIX_SEM_SESSAO, "recuperavel"]);
  });

  it("LIMITE: a tela saiu (desmontou) enquanto a sessão era lida: nada é dito a quem já saiu", async () => {
    let liberarSessao: (v: never) => void = () => {};
    getSession().mockReturnValue(
      new Promise((resolve) => {
        liberarSessao = resolve;
      }) as never,
    );
    const onErro = vi.fn();
    const criarPagamento = vi.fn().mockRejectedValue(
      erroDaEdge("Pedido não encontrado.", {
        terminal: true,
        httpStatus: 404,
      }),
    );

    const cancelar = dispararPagamentoPix({
      orderId: novoPedido(),
      criarPagamento,
      onErro,
      onPix: vi.fn(),
    });
    await esperarMicrotarefas();
    cancelar();
    liberarSessao(SEM_SESSAO);
    await esperarMicrotarefas();
    await esperarMicrotarefas();

    expect(onErro).not.toHaveBeenCalled();
  });

  it("o 'Tentar de novo' (nova montagem) repete a criação, e com a sessão de volta entrega o QR", async () => {
    getSession().mockResolvedValue(SEM_SESSAO);
    const onErro = vi.fn();
    const onPix = vi.fn();
    const orderId = novoPedido();
    const criarPagamento = vi
      .fn()
      .mockRejectedValueOnce(
        erroDaEdge("Pedido não encontrado.", {
          terminal: true,
          httpStatus: 404,
        }),
      )
      .mockResolvedValueOnce(RESPOSTA_PIX);

    const cancelar1 = dispararPagamentoPix({
      orderId,
      criarPagamento,
      onErro,
      onPix,
    });
    await esperarMicrotarefas();
    await esperarMicrotarefas();
    expect(onErro.mock.calls[0]).toEqual([AVISO_PIX_SEM_SESSAO, "recuperavel"]);
    // Nada repetiu sozinho: uma chamada só até a cliente tocar no botão.
    await esperarMicrotarefas();
    expect(criarPagamento).toHaveBeenCalledTimes(1);
    cancelar1();

    dispararPagamentoPix({ orderId, criarPagamento, onErro, onPix });
    await esperarMicrotarefas();

    expect(criarPagamento).toHaveBeenCalledTimes(2);
    expect(onPix).toHaveBeenCalledTimes(1);
  });

  describe("o que continua exatamente como era", () => {
    for (const [rotulo, mensagem, extra] of [
      [
        "403 'pagar pelo site exige conta' (pedido de convidado)",
        "Pagar pelo site exige conta. Entre ou crie uma conta para continuar.",
        { terminal: true, httpStatus: 403 },
      ],
      [
        "409 'o prazo acabou'",
        "O prazo para pagar este pedido acabou.",
        { terminal: true, httpStatus: 409 },
      ],
      [
        "503 passageiro",
        "Pagamento indisponível.",
        { terminal: true, httpStatus: 503 },
      ],
    ] as const) {
      it(`${rotulo}: não consulta a sessão e não troca a frase`, async () => {
        getSession().mockResolvedValue(SEM_SESSAO);
        const onErro = vi.fn();
        const criarPagamento = vi
          .fn()
          .mockRejectedValue(erroDaEdge(mensagem, extra));

        dispararPagamentoPix({
          orderId: novoPedido(),
          criarPagamento,
          onErro,
          onPix: vi.fn(),
        });
        await esperarMicrotarefas();
        await esperarMicrotarefas();

        expect(getSession()).not.toHaveBeenCalled();
        expect(onErro).toHaveBeenCalledTimes(1);
        expect(onErro.mock.calls[0][0]).toBe(mensagem);
        expect(criarPagamento).toHaveBeenCalledTimes(1);
      });
    }
  });
});
