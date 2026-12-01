// @vitest-environment jsdom
//
// T6 do plano-mãe de estorno pelo app — o hook `useEstornosDoPedido`, que
// lê `order_refunds` + o saldo do servidor (`pedido_reembolsos_e_saldo`,
// lote R1) e expõe
// `solicitarEstorno`. A regra que este arquivo prende: a linha nasce no
// ledger PRIMEIRO (RPC `solicitar_estorno`), e só DEPOIS o clique tenta
// executar no Mercado Pago (edge `estornar-pagamento`) — nessa ordem,
// sempre. Se o `invoke` falhar depois da RPC ter dado certo, isso NÃO é
// falha do pedido de devolução: a linha já existe como `solicitado` e o
// cron de reconciliação a pega em até 10 minutos.
//
// Mesmo padrão de `use-avisos-do-lojista.test.ts`: `@/lib/supabase`
// mockado com um builder thenable inspecionável, sonda montada com
// `createRoot`/`act` (react-dom/client + jsdom).
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let RESPOSTA_LINHAS: {
  data: Array<{
    order_id: string;
    id: string;
    amount: number;
    status: string;
    solicitado_por: string;
  }> | null;
  error: { message: string } | null;
} = { data: [], error: null };
// Lote R1: o saldo vem PRONTO do servidor (`pedido_reembolsos_e_saldo`).
const SALDO_PADRAO = {
  total: 100,
  valor_estornado: 0,
  em_voo: 0,
  em_duvida: 0,
  manual: 0,
  disponivel: 100,
  reservado_por_fora: 0,
  linhas: [],
};
let RESPOSTA_SALDO: unknown = { data: SALDO_PADRAO, error: null };
let RESPOSTA_RPC: unknown = {
  data: { refund_id: "refund-1", amount: 50 },
  error: null,
};
let RESPOSTA_INVOKE: unknown = { data: { status: "concluido" }, error: null };

type Chamada =
  | { tipo: "rpc"; nome: string; argumentos: unknown }
  | { tipo: "invoke"; nome: string; argumentos: unknown };

let CHAMADAS: Chamada[] = [];
let tabelasConsultadas: string[] = [];
const eqLinhasMock = vi.fn();

function criarBuilderLinhas() {
  const filtros: Array<{ coluna: string; valor: unknown }> = [];
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn((coluna: string, valor: unknown) => {
    eqLinhasMock(coluna, valor);
    filtros.push({ coluna, valor });
    return builder;
  });
  builder.order = vi.fn(() => builder);
  // Sem o eq, devolve também as linhas de outro pedido: o dublê não esconde a falta do filtro.
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase.
  builder.then = (resolve: unknown, reject?: unknown) =>
    Promise.resolve({
      ...RESPOSTA_LINHAS,
      data:
        RESPOSTA_LINHAS.data?.filter((linha) =>
          filtros.every(
            ({ coluna, valor }) =>
              coluna === "order_id" && linha.order_id === valor,
          ),
        ) ?? null,
    }).then(resolve as never, reject as never);
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => {
      tabelasConsultadas.push(tabela);
      return criarBuilderLinhas();
    }),
    rpc: vi.fn((nome: string, argumentos: unknown) => {
      // A leitura do saldo é contada à parte (é leitura, não ação).
      if (nome === "pedido_reembolsos_e_saldo") {
        tabelasConsultadas.push(nome);
        return Promise.resolve(RESPOSTA_SALDO);
      }
      CHAMADAS.push({ tipo: "rpc", nome, argumentos });
      return Promise.resolve(RESPOSTA_RPC);
    }),
    functions: {
      invoke: vi.fn((nome: string, argumentos: unknown) => {
        CHAMADAS.push({ tipo: "invoke", nome, argumentos });
        return Promise.resolve(RESPOSTA_INVOKE);
      }),
    },
  },
}));

const toastMock = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
};
vi.mock("sonner", () => ({ toast: toastMock }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface LeituraDoHook {
  linhas: unknown[];
  pago: number;
  devolvido: number;
  emCurso: number;
  disponivel: number;
  carregando: boolean;
  pedidoCarregado: boolean;
  erro: boolean;
  recarregar: () => void;
  solicitarEstorno: (args: {
    amount: number;
    motivo: string;
    quantidadeVista: number;
  }) => Promise<void>;
  enviando: boolean;
}

const raizes: Array<{ unmount: () => void }> = [];

async function montarSonda(orderId = "pedido-1") {
  const { useEstornosDoPedido } = await import("@/hooks/useEstornosDoPedido");
  const leituras: LeituraDoHook[] = [];

  function Sonda() {
    leituras.push(useEstornosDoPedido(orderId) as unknown as LeituraDoHook);
    return null;
  }

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  raizes.push(root);

  await act(async () => {
    root.render(createElement(Sonda));
  });
  await act(async () => {});

  return { atual: () => leituras[leituras.length - 1], todas: () => leituras };
}

beforeEach(() => {
  vi.clearAllMocks();
  CHAMADAS = [];
  tabelasConsultadas = [];
  RESPOSTA_LINHAS = { data: [], error: null };
  RESPOSTA_SALDO = { data: SALDO_PADRAO, error: null };
  RESPOSTA_RPC = { data: { refund_id: "refund-1", amount: 50 }, error: null };
  RESPOSTA_INVOKE = { data: { status: "concluido" }, error: null };
});

afterEach(() => {
  for (const raiz of raizes.splice(0)) {
    act(() => {
      raiz.unmount();
    });
  }
  document.body.innerHTML = "";
  // A chave da devolução (src/lib/chave-da-devolucao.ts) mora no localStorage.
  localStorage.clear();
});

describe("useEstornosDoPedido — a linha nasce no ledger, o clique só executa", () => {
  it.each(["solicitado", "em_processamento"])(
    "pausa a leitura de %s na aba escondida e consulta uma vez ao voltar",
    async (status) => {
      vi.useFakeTimers();
      const visibilidade = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("visible");
      const consultasDaRodada = ["order_refunds", "pedido_reembolsos_e_saldo"];
      const avancar = (ms: number) =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      const voltarAba = () =>
        act(async () => document.dispatchEvent(new Event("visibilitychange")));
      try {
        RESPOSTA_LINHAS = {
          data: [
            {
              order_id: "pedido-1",
              id: "r1",
              amount: 10,
              status,
              solicitado_por: "cliente",
            },
          ],
          error: null,
        };
        await montarSonda();
        expect(tabelasConsultadas).toEqual(consultasDaRodada);
        tabelasConsultadas = [];

        visibilidade.mockReturnValue("hidden");
        await voltarAba();
        await avancar(60_000);
        expect(tabelasConsultadas).toEqual([]);

        visibilidade.mockReturnValue("visible");
        await voltarAba();
        expect(tabelasConsultadas).toEqual(consultasDaRodada);
        tabelasConsultadas = [];
        await avancar(15_000);
        expect(tabelasConsultadas).toEqual(consultasDaRodada);

        RESPOSTA_LINHAS.data![0].status = "concluido";
        await avancar(15_000);
        tabelasConsultadas = [];
        await avancar(60_000);
        await voltarAba();
        expect(tabelasConsultadas).toEqual([]);
      } finally {
        visibilidade.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it("H1: solicitarEstorno chama a RPC e SÓ DEPOIS o invoke, com o refund_id devolvido", async () => {
    const { atual } = await montarSonda();

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 50,
        motivo: "teste",
        quantidadeVista: 0,
      });
    });

    expect(CHAMADAS).toHaveLength(2);
    expect(CHAMADAS[0]).toEqual({
      tipo: "rpc",
      nome: "solicitar_estorno_com_estado_visto",
      argumentos: {
        p_order_id: "pedido-1",
        p_amount: 50,
        p_motivo: "teste",
        // a chave da intenção (20261640000000): repetir não paga duas vezes
        p_chave: expect.stringMatching(/^[0-9a-f-]{36}$/),
        p_quantidade_vista: 0,
      },
    });
    expect(CHAMADAS[1]).toEqual({
      tipo: "invoke",
      nome: "estornar-pagamento",
      argumentos: { body: { refund_id: "refund-1" } },
    });
  });

  it("H2: RPC falha — o invoke NÃO é chamado, o erro leigo vai para o toast, e recarrega", async () => {
    RESPOSTA_RPC = {
      data: null,
      error: { message: "o valor pedido é maior que o disponível" },
    };
    const { atual } = await montarSonda();
    const consultasAntes = tabelasConsultadas.length;

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 999,
        motivo: "teste",
        quantidadeVista: 0,
      });
    });

    expect(CHAMADAS).toHaveLength(1);
    expect(CHAMADAS[0].tipo).toBe("rpc");
    // O toast é global: se o lojista trocar de ficha antes da resposta, o
    // aviso do pedido anterior não pode parecer do aberto — leva o número.
    expect(toastMock.error).toHaveBeenCalledWith(
      `Devolução do pedido #${numeroDoPedido("pedido-1")}: o valor pedido é maior que o disponível`,
    );
    // AC 3 do laudo 08/09: a recusa da RPC prova que o snapshot está velho
    // — `carregar()` roda de novo mesmo no ramo de erro.
    expect(tabelasConsultadas.length).toBeGreaterThan(consultasAntes);
  });

  it("lote 244: a recusa com dinheiro do banco chega ao toast em reais brasileiros", async () => {
    RESPOSTA_RPC = {
      data: null,
      error: {
        message:
          "O valor pedido (R$ 1,234.50) é maior que o valor disponível para devolver (R$ .00).",
      },
    };
    const { atual } = await montarSonda();

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 1234.5,
        motivo: "teste",
        quantidadeVista: 0,
      });
    });

    const texto = String(toastMock.error.mock.calls.at(-1)?.[0]).replace(
      /\u00a0/g,
      " ",
    );
    expect(texto).toContain("(R$ 1.234,50)");
    expect(texto).toContain("(R$ 0,00).");
  });

  it("guarda !refundId: RPC devolve sem id — nenhum invoke, erro visível ao lojista", async () => {
    RESPOSTA_RPC = { data: { amount: 50 }, error: null };
    const { atual } = await montarSonda();

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 50,
        motivo: "teste",
        quantidadeVista: 0,
      });
    });

    expect(CHAMADAS).toHaveLength(1);
    expect(CHAMADAS[0].tipo).toBe("rpc");
    expect(toastMock.error).toHaveBeenCalledWith(
      `Não consegui registrar a devolução do pedido #${numeroDoPedido("pedido-1")}.`,
    );
  });

  it("clique duplo no mesmo tick: a segunda chamada é travada — só UMA RPC", async () => {
    const { atual } = await montarSonda();

    await act(async () => {
      await Promise.all([
        atual().solicitarEstorno({
          amount: 50,
          motivo: "a",
          quantidadeVista: 0,
        }),
        atual().solicitarEstorno({
          amount: 50,
          motivo: "b",
          quantidadeVista: 0,
        }),
      ]);
    });

    const chamadasRpc = CHAMADAS.filter((c) => c.tipo === "rpc");
    expect(chamadasRpc).toHaveLength(1);
  });

  it("H3: invoke falha depois da RPC — não lança, avisa o cron de 10 minutos e recarrega", async () => {
    RESPOSTA_INVOKE = { data: null, error: { message: "timeout" } };
    const { atual } = await montarSonda();

    const consultasAntes = tabelasConsultadas.length;

    await expect(
      act(async () => {
        await atual().solicitarEstorno({
          amount: 50,
          motivo: "teste",
          quantidadeVista: 0,
        });
      }),
    ).resolves.not.toThrow();

    expect(toastMock.info).toHaveBeenCalledWith(
      `Devolução do pedido #${numeroDoPedido("pedido-1")} registrada; o Mercado Pago é acionado em até 10 minutos.`,
    );
    // Recarregou: houve uma nova rodada de leitura de order_refunds +
    // marketplace_orders depois da montagem inicial.
    expect(tabelasConsultadas.length).toBeGreaterThan(consultasAntes);
  });

  it("a leitura filtra pelo pedido aberto e não mistura estornos de outro pedido", async () => {
    RESPOSTA_LINHAS = {
      data: [
        {
          order_id: "pedido-aberto",
          id: "estorno-aberto",
          amount: 10,
          status: "falhou",
          solicitado_por: "lojista",
        },
        {
          order_id: "pedido-outro",
          id: "estorno-outro",
          amount: 20,
          status: "falhou",
          solicitado_por: "lojista",
        },
      ],
      error: null,
    };

    const { atual } = await montarSonda("pedido-aberto");

    expect(atual().erro).toBe(false);
    expect(atual().linhas).toEqual([
      expect.objectContaining({ id: "estorno-aberto", amount: 10 }),
    ]);
    expect(eqLinhasMock).toHaveBeenCalledWith("order_id", "pedido-aberto");
  });

  // Lote R1: a conta do saldo é DO SERVIDOR. Estes testes mudam só a
  // resposta da RPC e provam que a tela segue a RPC — mesmo quando as linhas
  // de `order_refunds` diriam outra coisa se a tela ainda somasse.
  it("R1: os números vêm do servidor tal como chegam — nada é somado na tela", async () => {
    RESPOSTA_LINHAS = {
      data: [
        {
          order_id: "pedido-1",
          id: "r1",
          amount: 20,
          status: "solicitado",
          solicitado_por: "cliente",
        },
        {
          order_id: "pedido-1",
          id: "r2",
          amount: 10,
          status: "falhou",
          solicitado_por: "lojista",
        },
      ],
      error: null,
    };
    // Valores que NENHUMA conta da tela daria a partir das linhas acima
    // (100 - 0 - 20 = 80): só podem ter vindo da RPC.
    RESPOSTA_SALDO = {
      data: {
        total: 100,
        valor_estornado: 4.23,
        em_voo: 20,
        em_duvida: 10,
        manual: 7,
        disponivel: 58.77,
        reservado_por_fora: 0,
        linhas: [
          {
            id: "r1",
            status: "solicitado",
            amount: 20,
            pode_ter_saido: true,
            por_fora_liberado_em: null,
            por_fora_apos_espera_liberado: false,
            substituida_por_manual: false,
            eh_pix: false,
          },
          {
            id: "r2",
            status: "falhou",
            amount: 10,
            pode_ter_saido: true,
            por_fora_liberado_em: null,
            por_fora_apos_espera_liberado: false,
            substituida_por_manual: false,
            eh_pix: true,
          },
        ],
      },
      error: null,
    };

    const { atual } = await montarSonda();

    expect(atual().pago).toBe(100);
    expect(atual().devolvido).toBe(4.23);
    expect(atual().emCurso).toBe(20);
    expect((atual() as unknown as { emDuvida: number }).emDuvida).toBe(10);
    expect(atual().disponivel).toBe(58.77);
    expect(tabelasConsultadas).toContain("pedido_reembolsos_e_saldo");
    expect(tabelasConsultadas).not.toContain("marketplace_orders");
    expect(tabelasConsultadas).not.toContain("devolucoes");
  });

  it("R1: mudar SÓ a RPC muda o disponível — a tela segue o servidor", async () => {
    RESPOSTA_SALDO = {
      data: { ...SALDO_PADRAO, disponivel: 12.34 },
      error: null,
    };
    const primeira = await montarSonda("pedido-a");
    expect(primeira.atual().disponivel).toBe(12.34);

    RESPOSTA_SALDO = {
      data: { ...SALDO_PADRAO, disponivel: 0, em_duvida: 100 },
      error: null,
    };
    const segunda = await montarSonda("pedido-b");
    expect(segunda.atual().disponivel).toBe(0);
  });

  it("R1: disponível NEGATIVO do servidor nunca chega à tela (vira 0)", async () => {
    RESPOSTA_SALDO = {
      data: { ...SALDO_PADRAO, disponivel: -100 },
      error: null,
    };
    const { atual } = await montarSonda("pedido-negativo");
    expect(atual().erro).toBe(false);
    expect(atual().disponivel).toBe(0);
  });

  it("L232: o dinheiro devolvido por fora (`manual` do servidor) chega ao cartão; sem ele o valor é 0", async () => {
    RESPOSTA_SALDO = {
      data: { ...SALDO_PADRAO, valor_estornado: 40, manual: 30 },
      error: null,
    };
    const comManual = await montarSonda("pedido-manual");
    expect((comManual.atual() as unknown as { manual: number }).manual).toBe(
      30,
    );

    RESPOSTA_SALDO = { data: SALDO_PADRAO, error: null };
    const semManual = await montarSonda("pedido-sem-manual");
    expect((semManual.atual() as unknown as { manual: number }).manual).toBe(0);
  });

  it("R1: o veredito (pode_ter_saido, por_fora_liberado_em, por_fora_apos_espera_liberado) chega em cada linha", async () => {
    RESPOSTA_LINHAS = {
      data: [
        {
          order_id: "pedido-1",
          id: "r1",
          amount: 10,
          status: "falhou",
          solicitado_por: "lojista",
        },
        {
          order_id: "pedido-1",
          id: "r2",
          amount: 15,
          status: "falhou",
          solicitado_por: "lojista",
        },
        // Linha que a RPC ainda não julgou (leituras em instantes diferentes).
        {
          order_id: "pedido-1",
          id: "r3",
          amount: 5,
          status: "falhou",
          solicitado_por: "lojista",
        },
      ],
      error: null,
    };
    RESPOSTA_SALDO = {
      data: {
        ...SALDO_PADRAO,
        linhas: [
          {
            id: "r1",
            status: "falhou",
            amount: 10,
            pode_ter_saido: false,
            por_fora_liberado_em: null,
            por_fora_apos_espera_liberado: false,
            substituida_por_manual: true,
            eh_pix: false,
          },
          {
            id: "r2",
            status: "falhou",
            amount: 15,
            pode_ter_saido: true,
            por_fora_liberado_em: "2026-10-20T10:00:00Z",
            por_fora_apos_espera_liberado: true,
            substituida_por_manual: false,
            eh_pix: true,
          },
        ],
      },
      error: null,
    };

    const { atual } = await montarSonda();
    const linhas = atual().linhas as Array<{
      id: string;
      pode_ter_saido: boolean;
      por_fora_liberado_em: string | null;
      por_fora_apos_espera_liberado: boolean;
      substituida_por_manual: boolean;
    }>;

    expect(linhas.find((l) => l.id === "r1")?.pode_ter_saido).toBe(false);
    expect(linhas.find((l) => l.id === "r1")?.substituida_por_manual).toBe(
      true,
    );
    expect(linhas.find((l) => l.id === "r2")?.substituida_por_manual).toBe(
      false,
    );
    expect(linhas.find((l) => l.id === "r2")?.por_fora_liberado_em).toBe(
      "2026-10-20T10:00:00Z",
    );
    expect(
      linhas.find((l) => l.id === "r2")?.por_fora_apos_espera_liberado,
    ).toBe(true);
    // Sem veredito, fica do lado seguro: pode ter saído (nenhum "repetir") e
    // a saída dos 7 dias não está liberada.
    const semVeredito = linhas.find((l) => l.id === "r3");
    expect(semVeredito?.pode_ter_saido).toBe(true);
    expect(semVeredito?.por_fora_apos_espera_liberado).toBe(false);
  });

  it("R1: RPC do saldo com forma inesperada vira erro — nunca um número inventado", async () => {
    RESPOSTA_SALDO = {
      data: { ...SALDO_PADRAO, disponivel: undefined },
      error: null,
    };
    const { atual } = await montarSonda();
    expect(atual().erro).toBe(true);
    expect(atual().pedidoCarregado).toBe(false);
  });

  it("R1: RPC do saldo com erro vira erro de leitura", async () => {
    RESPOSTA_SALDO = { data: null, error: { message: "acesso negado" } };
    const { atual } = await montarSonda();
    expect(atual().erro).toBe(true);
  });

  it("R1: saída dos 7 dias chama a RPC com a frase fixa e a linha esperada", async () => {
    // Retorno REAL de registrar_estorno_manual_apos_espera (migration 20261241).
    RESPOSTA_RPC = {
      data: {
        resultado: "registrado",
        detalhe: "apos_espera",
        risco_de_dobro: true,
        payment_status: "estornado",
        refund_id: "refund-9",
      },
      error: null,
    };
    const { atual } = await montarSonda();

    let ok = false;
    await act(async () => {
      ok = await (
        atual() as unknown as {
          registrarPorForaAposEspera: (id: string) => Promise<boolean>;
        }
      ).registrarPorForaAposEspera("refund-9");
    });

    expect(ok).toBe(true);
    expect(CHAMADAS).toEqual([
      {
        tipo: "rpc",
        nome: "registrar_estorno_manual_apos_espera",
        argumentos: {
          p_order_id: "pedido-1",
          p_refund_esperado: "refund-9",
          p_confirmacao: "DEVOLVI POR FORA",
        },
      },
    ]);
    // Nada de Mercado Pago: a saída por fora não move dinheiro no MP.
    expect(CHAMADAS.some((c) => c.tipo === "invoke")).toBe(false);
    expect(toastMock.warning).toHaveBeenCalledWith(
      expect.stringContaining("o cliente recebe em dobro"),
    );
  });

  it("R1: saída PARCIAL numa linha viva — o aviso diz quanto devolveu, quanto ainda falta e que o valor fica reservado", async () => {
    RESPOSTA_LINHAS = {
      data: [
        {
          order_id: "pedido-1",
          id: "refund-9",
          amount: 60,
          status: "em_processamento",
          solicitado_por: "lojista",
        },
      ],
      error: null,
    };
    RESPOSTA_SALDO = {
      data: {
        ...SALDO_PADRAO,
        em_voo: 60,
        disponivel: 40,
        linhas: [
          {
            id: "refund-9",
            status: "em_processamento",
            amount: 60,
            pode_ter_saido: true,
            por_fora_liberado_em: null,
            por_fora_apos_espera_liberado: true,
            substituida_por_manual: false,
            eh_pix: false,
          },
        ],
      },
      error: null,
    };
    // Retorno REAL da saída parcial (migration 20261241): o pedido segue pago.
    RESPOSTA_RPC = {
      data: {
        resultado: "registrado",
        detalhe: "parcial",
        risco_de_dobro: true,
        payment_status: "pago",
        refund_id: "refund-9",
        ainda_a_devolver: "40.00",
      },
      error: null,
    };
    const { atual } = await montarSonda();
    const { formatCurrency } = await import("@/lib/utils");

    let ok = false;
    await act(async () => {
      ok = await (
        atual() as unknown as {
          registrarPorForaAposEspera: (id: string) => Promise<boolean>;
        }
      ).registrarPorForaAposEspera("refund-9");
    });

    expect(ok).toBe(true);
    expect(toastMock.warning).toHaveBeenCalledWith(
      expect.stringContaining(
        `Você devolveu ${formatCurrency(60)} por fora; ainda falta ${formatCurrency(40)} a devolver ao cliente; o app mantém ${formatCurrency(60)} reservado até o Mercado Pago responder.`,
      ),
    );
    expect(toastMock.warning).not.toHaveBeenCalledWith(
      expect.stringContaining("registrado como devolvido por fora"),
    );
  });

  it("R1: o reservado por fora vem do servidor, sem conta da tela", async () => {
    RESPOSTA_SALDO = {
      data: { ...SALDO_PADRAO, disponivel: 0, reservado_por_fora: "60.00" },
      error: null,
    };
    const { atual } = await montarSonda("pedido-reservado");
    expect(
      (atual() as unknown as { reservadoPorFora: number }).reservadoPorFora,
    ).toBe(60);
  });

  it("R1: saída dos 7 dias RECUSADA pelo servidor (sem erro, `resultado: aguarde`) não diz 'registrado'", async () => {
    // O servidor recusa devolvendo jsonb, NÃO erro (migration 20261241).
    RESPOSTA_RPC = {
      data: {
        resultado: "aguarde",
        detalhe: "antes_de_7_dias",
        refund_id: "refund-9",
        liberado_a_partir_de: "2026-10-22T10:00:00Z",
      },
      error: null,
    };
    const { atual } = await montarSonda();

    let ok = true;
    await act(async () => {
      ok = await (
        atual() as unknown as {
          registrarPorForaAposEspera: (id: string) => Promise<boolean>;
        }
      ).registrarPorForaAposEspera("refund-9");
    });

    expect(ok).toBe(false);
    expect(toastMock.warning).not.toHaveBeenCalled();
    expect(toastMock.info).toHaveBeenCalledWith(
      expect.stringContaining("Ainda não passaram 7 dias"),
    );
  });

  it("a leitura falhando marca `erro` e não derruba com exceção", async () => {
    RESPOSTA_LINHAS = { data: null, error: { message: "caiu" } };

    const { atual } = await montarSonda();

    expect(atual().erro).toBe(true);
    expect(atual().carregando).toBe(false);
  });

  it("AC 2 — pedidoCarregado: false enquanto a leitura ainda está pendente, true depois que resolve", async () => {
    const { todas } = await montarSonda();

    const sequenciaDePedidoCarregado = todas().map((l) => l.pedidoCarregado);

    // Primeira leitura (render inicial, antes de qualquer resposta do
    // banco): "ainda não sei" tem de ser `false`, nunca `true` fixo.
    expect(sequenciaDePedidoCarregado[0]).toBe(false);
    // Última leitura (depois do Promise.all resolver): `true`.
    expect(sequenciaDePedidoCarregado.at(-1)).toBe(true);
  });
});
