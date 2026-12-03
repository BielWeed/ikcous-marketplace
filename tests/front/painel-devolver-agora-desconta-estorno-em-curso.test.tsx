// @vitest-environment jsdom
//
// L3e' (lacunas de pagamento, 02/10/2026): cancelar um pedido PAGO que
// ainda não saiu grava uma linha `solicitado` em `order_refunds`, e o cron
// `reconciliar-pagamentos` pede o estorno ao Mercado Pago sozinho em alguns
// minutos. Enquanto isso, o balde "Devolver agora" pedia ao lojista o TOTAL
// do pedido (`valorDevolverAgora` desconta só o que já CONCLUIU) e a frase
// do balde dizia "esta tela não devolve dinheiro nenhum" — o lojista que
// devolvia por fora (PIX do banco, dinheiro) pagava o cliente duas vezes.
//
// Este arquivo prende:
//   1. o valor de "Devolver agora" desconta as linhas EM CURSO
//      (`solicitado`/`em_processamento`) e as CONCLUÍDAS que o retrato da
//      lista ainda não mostra (rodada 2, R2), lidas da tabela que já existe
//      (`order_refunds`, mesma leitura de `useEstornosDoPedido`);
//   2. um aviso por ORIGEM: pedido pelo app, aberto pelo próprio MP
//      (`sistema`, R1) e travado sem confirmação (5+ tentativas, R3) —
//      cada um nomeando o VALOR que não se devolve por fora;
//   3. linha parada (`falhou`/`recusado`) que PODE ter saído, ou devolução
//      "por fora" em parte, deixa o pedido EM DÚVIDA: sem valor, "abra o
//      pedido" (LOTE-753c; o veredito é do servidor, pela RPC da ficha);
//   4. "não sei" nunca vira "nada em curso" calado (conferindo / falhou);
//   5. a frase do balde é verdadeira nos dois casos e usa o mesmo termo dos
//      avisos (G3);
//   6. o confirm de "Já estornei" com devolução em curso pede o TOTAL (R1);
//      com o pedido EM DÚVIDA, não diz valor e a ação abre a ficha (LOTE-769);
//   7. a recusa de negócio do servidor chega ao lojista como veio (R4);
//   8. o hook: corrida de voos (T2), releitura depois de falha (T3) e o
//      intervalo que só vive enquanto há o que mudar (G1).
//
// Mesmo padrão de mocks de painel-lista-estorno-devido.test.tsx.
import type { Order, PaymentStatus } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  desligarDialogoDeConfirmacao,
  ligarDialogoDeConfirmacao,
} from "./duble-dialogo-de-confirmacao";

interface LinhaFake {
  id?: string;
  order_id: string;
  amount: number;
  status: string;
  solicitado_por?: string;
  tentativas?: number;
}

interface RespostaFake {
  data: LinhaFake[] | null;
  error: unknown;
}

interface RegistroDeConsulta {
  select: unknown;
  filtros: Array<[string, unknown]>;
}

let RESPOSTA_ORDER_REFUNDS: RespostaFake = { data: [], error: null };
// Quando definido, decide a resposta de CADA consulta (promessa pendente,
// ordem de resolução) — T1/T2.
let RESPONDER:
  | ((registro: RegistroDeConsulta) => Promise<RespostaFake>)
  | null = null;
let consultasOrderRefunds: RegistroDeConsulta[] = [];

function criarBuilderOrderRefunds() {
  const registro: RegistroDeConsulta = { select: undefined, filtros: [] };
  consultasOrderRefunds.push(registro);
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn((colunas: unknown) => {
    registro.select = colunas;
    return builder;
  });
  builder.in = vi.fn((coluna: string, valores: unknown) => {
    registro.filtros.push([coluna, valores]);
    return builder;
  });
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase.
  builder.then = (resolve: unknown, reject?: unknown) =>
    (RESPONDER
      ? RESPONDER(registro)
      : Promise.resolve(RESPOSTA_ORDER_REFUNDS)
    ).then(resolve as never, reject as never);
  return builder;
}

const rpcMock = vi.fn();

// LOTE-753c: `pedido_reembolsos_e_saldo` (lote R1) é o veredito do SERVIDOR
// por pedido — "em dúvida" (falhou/recusado que pode ter saído) e "por fora".
// Padrão: as linhas do ledger do pedido, nada em dúvida, nada por fora. O
// teste que precisa de outra resposta a põe em SALDO_POR_PEDIDO.
let SALDO_POR_PEDIDO = new Map<string, { data: unknown; error: unknown }>();

function linhaDoSaldo(
  linha: LinhaFake,
  i: number,
  extra: Record<string, unknown> = {},
) {
  return {
    id: linha.id ?? `${linha.order_id}-linha-${i}`,
    status: linha.status,
    amount: linha.amount,
    pode_ter_saido: false,
    por_fora_liberado_em: null,
    por_fora_apos_espera_liberado: false,
    substituida_por_manual: false,
    eh_pix: true,
    ...extra,
  };
}

function saldoDoServidor(
  orderId: string,
  {
    emDuvida = 0,
    linhas,
  }: { emDuvida?: number; linhas?: Array<Record<string, unknown>> } = {},
) {
  return {
    total: 100,
    valor_estornado: 0,
    em_voo: 0,
    em_duvida: emDuvida,
    manual: 0,
    disponivel: 0,
    reservado_por_fora: 0,
    linhas:
      linhas ??
      (RESPOSTA_ORDER_REFUNDS.data ?? [])
        .filter((linha) => linha.order_id === orderId)
        .map((linha, i) => linhaDoSaldo(linha, i)),
  };
}

function rpcPadrao(nome: string, argumentos?: { p_order_id?: string }) {
  if (nome !== "pedido_reembolsos_e_saldo") return undefined;
  const orderId = argumentos?.p_order_id ?? "";
  return Promise.resolve(
    SALDO_POR_PEDIDO.get(orderId) ?? {
      data: saldoDoServidor(orderId),
      error: null,
    },
  );
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
    from: vi.fn((tabela: string) => {
      if (tabela === "order_refunds") return criarBuilderOrderRefunds();
      throw new Error(`tabela inesperada neste teste: ${tabela}`);
    }),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

const toastErrorMock = vi.fn();
const toastSuccessMock = vi.fn();
const toastInfoMock = vi.fn();
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: (...args: unknown[]) => toastErrorMock(...args),
    success: (...args: unknown[]) => toastSuccessMock(...args),
    info: (...args: unknown[]) => toastInfoMock(...args),
    warning: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    promise: vi.fn(),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));

let mockPedidosCancelados: Order[] = [];
const fetchPedidosCanceladosMock = vi.fn().mockResolvedValue([]);

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    loadOrders: vi.fn(),
    updateOrderStatus: vi.fn(),
    confirmarRetornoDoProduto: vi.fn(),
    totalOrders: 0,
    isLoaded: true,
    loading: false,
    pedidosCancelados: mockPedidosCancelados,
    carregandoPedidosCancelados: false,
    fetchPedidosCancelados: fetchPedidosCanceladosMock,
    pedidosCanceladosIncompleto: false,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    fetchExecutiveSummary: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// As recusas EXATAS da migration C-S (20261189000000, outra worktree, lida
// só para copiar o texto — ainda em revisão lá; por isso a tela não casa
// TEXTO, casa o SQLSTATE 22023 que as três usam): `em_processamento` do
// app, `em_processamento` do sistema (disputa) e a de saldo (20261176).
const RECUSA_C_S =
  "O Mercado Pago já está devolvendo este dinheiro ao cliente (o app já pediu a devolução). Não registre nem faça outra devolução: se ela não aparecer no painel do Mercado Pago, faça-a pelo painel do Mercado Pago, nunca por outro caminho.";
const RECUSA_C_S_DISPUTA =
  "Há uma disputa ou devolução do Mercado Pago em andamento para este pedido. Acompanhe pelo painel do Mercado Pago; não devolva por outro meio.";
const RECUSA_SALDO =
  "Este pedido não tem mais nada a devolver: o valor já saiu por outro caminho (devolução ou estorno).";

function pedidoCanceladoPago(overrides: {
  id: string;
  paymentStatus?: PaymentStatus;
  valorEstornado?: number;
  total?: number;
}): Order {
  const total = overrides.total ?? 100;
  return {
    id: overrides.id,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: total,
    shipping: 0,
    discount: 0,
    total,
    paymentMethod: "online",
    status: "cancelled",
    paymentStatus: overrides.paymentStatus ?? "pago",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    cancelledAfterShipping: false,
    returnedToSellerAt: null,
    valorEstornado: overrides.valorEstornado,
  };
}

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 2000, passoMs = 10 } = {},
) {
  await act(async () => {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > timeoutMs) {
        throw new Error(
          `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, passoMs));
    }
  });
}

function reiniciarDubles() {
  RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
  RESPONDER = null;
  consultasOrderRefunds = [];
  SALDO_POR_PEDIDO = new Map();
  rpcMock.mockReset();
  rpcMock.mockImplementation(rpcPadrao);
  toastErrorMock.mockReset();
  toastSuccessMock.mockReset();
  toastInfoMock.mockReset();
}

describe("'Devolver agora' desconta o que o Mercado Pago já está devolvendo (L3e')", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    reiniciarDubles();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    mockPedidosCancelados = [];
    fetchPedidosCanceladosMock.mockClear();
  });

  async function montarEAbrir(
    onNavigate: (...args: unknown[]) => void = vi.fn(),
  ) {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={onNavigate} active={false} />);
    });
    const alavanca = hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="alertas-cancelados-alavanca"]',
    );
    expect(alavanca).toBeTruthy();
    await act(async () => {
      alavanca!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function valorPedidoNaLista(idPedido: string): string {
    const item = hospedeiro.querySelector(
      `[data-testid="devolver-agora-item-${idPedido}"]`,
    );
    expect(item, `item ${idPedido} na lista`).toBeTruthy();
    return (
      item!.querySelector('[data-testid="devolver-agora-valor"]')
        ?.textContent ?? ""
    );
  }

  function avisoDoPedido(idPedido: string, testid: string) {
    return hospedeiro.querySelector(
      `[data-testid="devolver-agora-item-${idPedido}"] [data-testid="${testid}"]`,
    );
  }

  const AVISOS = [
    "estorno-em-curso",
    "estorno-em-curso-sistema",
    "estorno-sem-confirmacao",
    "estorno-concluido-recente",
  ];

  async function esperarConferido(idPedido: string) {
    await esperarAte(() => consultasOrderRefunds.length > 0);
    await esperarAte(
      () =>
        avisoDoPedido(idPedido, "estorno-conferindo") === null &&
        avisoDoPedido(idPedido, "estorno-nao-conferido") === null,
    );
  }

  it("estorno automático do valor inteiro em curso: pede R$ 0,00 e o aviso nomeia o valor que não se devolve por fora", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-auto-total" })];
    RESPOSTA_ORDER_REFUNDS = {
      data: [
        {
          order_id: "ped-auto-total",
          amount: 100,
          status: "solicitado",
          solicitado_por: "lojista",
          tentativas: 0,
        },
      ],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-auto-total");

    expect(valorPedidoNaLista("ped-auto-total")).toContain("0,00");
    expect(valorPedidoNaLista("ped-auto-total")).not.toContain("100,00");
    const aviso = avisoDoPedido("ped-auto-total", "estorno-em-curso")!;
    expect(aviso).toBeTruthy();
    expect(aviso!.closest('[role="status"]')?.getAttribute("data-testid")).toBe(
      "avisos-do-estorno",
    );
    expect(aviso.textContent).toContain("Devolução em andamento");
    expect(aviso.textContent).toContain("o app já pediu ao Mercado Pago");
    expect(aviso.textContent).toContain("Não devolva por fora estes R$ 100,00");
    // O pedido continua na lista: é dali que sai o "Já estornei" de quem já
    // devolveu por fora antes de ler o aviso.
    expect(hospedeiro.textContent).toContain("Já estornei no Mercado Pago");
  });

  it("estorno parcial em curso (duas linhas, centavos): pede só o que falta, somado em centavos", async () => {
    mockPedidosCancelados = [
      pedidoCanceladoPago({ id: "ped-parcial", valorEstornado: 10 }),
    ];
    RESPOSTA_ORDER_REFUNDS = {
      data: [
        { order_id: "ped-parcial", amount: 0.1, status: "solicitado" },
        { order_id: "ped-parcial", amount: 0.2, status: "em_processamento" },
        // Linha de OUTRO pedido não pode vazar para este.
        { order_id: "outro-pedido", amount: 50, status: "solicitado" },
      ],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-parcial");

    // 100 - 10 (já estornado) - 0,30 (em curso) = 89,70
    expect(valorPedidoNaLista("ped-parcial")).toContain("89,70");
    expect(
      avisoDoPedido("ped-parcial", "estorno-em-curso")!.textContent,
    ).toContain("estes R$ 0,30");
  });

  // LOTE-753c (revisão Opus, 29/11/2026). Este bloco INVERTE o teste antigo
  // ("linha que falhou ou foi recusada NÃO conta: pede o valor cheio"): a
  // ficha mostra o `disponivel` do servidor (`pedido__saldo_a_estornar`,
  // 20261241000000), que desconta a linha parada que PODE ter saído e o
  // "por fora" parcial. A lista pedia o valor cheio — R$ 100 com a ficha
  // dizendo R$ 60 — e quem seguia a lista pagava R$ 40 a mais. Pedido em
  // dúvida não mostra valor: manda abrir o pedido.
  describe("LOTE-753c — devolução que pode já ter saído: abre o pedido, nunca 'R$ X'", () => {
    function esperaEmDuvida(idPedido: string) {
      const valor = valorPedidoNaLista(idPedido);
      expect(valor).not.toMatch(/R\$/);
      expect(valor).toMatch(/abra o pedido para conferir/i);
      const aviso = avisoDoPedido(idPedido, "estorno-em-duvida");
      expect(aviso, "aviso de dúvida").toBeTruthy();
      expect(aviso!.textContent).toMatch(/abra o pedido/i);
      expect(aviso!.textContent).not.toMatch(/R\$/);
      expect(
        aviso!.closest('[role="status"]')?.getAttribute("data-testid"),
      ).toBe("avisos-do-estorno");
      // A nota "já descontado do valor acima" não tem valor acima a citar.
      expect(avisoDoPedido(idPedido, "estorno-concluido-recente")).toBeNull();
    }

    it("(a) linha FALHOU que pode ter saído: nada de 'R$ 100,00', manda abrir o pedido", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-a" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [{ id: "r-a", order_id: "ped-a", amount: 40, status: "falhou" }],
        error: null,
      };
      SALDO_POR_PEDIDO.set("ped-a", {
        data: saldoDoServidor("ped-a", {
          emDuvida: 40,
          linhas: [
            linhaDoSaldo(RESPOSTA_ORDER_REFUNDS.data![0]!, 0, {
              pode_ter_saido: true,
            }),
          ],
        }),
        error: null,
      });

      await montarEAbrir();
      await esperarConferido("ped-a");

      esperaEmDuvida("ped-a");
      expect(rpcMock).toHaveBeenCalledWith("pedido_reembolsos_e_saldo", {
        p_order_id: "ped-a",
      });
    });

    it("(b) linha RECUSADA depois de envio autorizado (pode ter saído): abre o pedido", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-b" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          { id: "r-b", order_id: "ped-b", amount: 40, status: "recusado" },
        ],
        error: null,
      };
      SALDO_POR_PEDIDO.set("ped-b", {
        data: saldoDoServidor("ped-b", {
          emDuvida: 40,
          linhas: [
            linhaDoSaldo(RESPOSTA_ORDER_REFUNDS.data![0]!, 0, {
              pode_ter_saido: true,
            }),
          ],
        }),
        error: null,
      });

      await montarEAbrir();
      await esperarConferido("ped-b");

      esperaEmDuvida("ped-b");
    });

    it.each([
      ["ainda em processamento no MP", "em_processamento", 0],
      ["que o MP depois concluiu", "concluido", 40],
    ])(
      "(c) devolvido POR FORA em parte — linha %s: abre o pedido",
      async (_caso, status, valorEstornado) => {
        mockPedidosCancelados = [
          pedidoCanceladoPago({ id: "ped-c", valorEstornado }),
        ];
        RESPOSTA_ORDER_REFUNDS = {
          data: [
            {
              id: "r-c",
              order_id: "ped-c",
              amount: 40,
              status,
              solicitado_por: "admin",
              tentativas: 2,
            },
          ],
          error: null,
        };
        SALDO_POR_PEDIDO.set("ped-c", {
          data: saldoDoServidor("ped-c", {
            linhas: [
              linhaDoSaldo(RESPOSTA_ORDER_REFUNDS.data![0]!, 0, {
                pode_ter_saido: true,
                por_fora_liberado_em: "2026-11-20T12:00:00.000Z",
              }),
            ],
          }),
          error: null,
        });

        await montarEAbrir();
        await esperarConferido("ped-c");

        esperaEmDuvida("ped-c");
      },
    );

    it("(d) linha FALHOU e depois devolvida por fora em parte (em_duvida do servidor = 0): abre o pedido", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-d" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [{ id: "r-d", order_id: "ped-d", amount: 40, status: "falhou" }],
        error: null,
      };
      // A linha liberada por fora sai do "em dúvida" do servidor e entra no
      // "por fora": só a marca denuncia.
      SALDO_POR_PEDIDO.set("ped-d", {
        data: saldoDoServidor("ped-d", {
          emDuvida: 0,
          linhas: [
            linhaDoSaldo(RESPOSTA_ORDER_REFUNDS.data![0]!, 0, {
              pode_ter_saido: true,
              por_fora_liberado_em: "2026-11-20T12:00:00.000Z",
            }),
          ],
        }),
        error: null,
      });

      await montarEAbrir();
      await esperarConferido("ped-d");

      esperaEmDuvida("ped-d");
    });

    it("a conferência no servidor falhou: lado seguro, abre o pedido", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-e" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [{ id: "r-e", order_id: "ped-e", amount: 40, status: "falhou" }],
        error: null,
      };
      SALDO_POR_PEDIDO.set("ped-e", {
        data: null,
        error: { message: "rede caiu" },
      });

      await montarEAbrir();
      await esperarConferido("ped-e");

      esperaEmDuvida("ped-e");
    });

    it("linha parada que o servidor não julgou (leituras em instantes diferentes): abre o pedido", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-f" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [{ id: "r-f", order_id: "ped-f", amount: 40, status: "falhou" }],
        error: null,
      };
      SALDO_POR_PEDIDO.set("ped-f", {
        data: saldoDoServidor("ped-f", { emDuvida: 0, linhas: [] }),
        error: null,
      });

      await montarEAbrir();
      await esperarConferido("ped-f");

      esperaEmDuvida("ped-f");
    });

    it("controle: parcial pelo Mercado Pago (concluída, sem dúvida) continua pedindo R$ 60,00", async () => {
      mockPedidosCancelados = [
        pedidoCanceladoPago({ id: "ped-ok", valorEstornado: 40 }),
      ];
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          {
            id: "r-ok",
            order_id: "ped-ok",
            amount: 40,
            status: "concluido",
            solicitado_por: "admin",
          },
        ],
        error: null,
      };

      await montarEAbrir();
      await esperarConferido("ped-ok");

      expect(valorPedidoNaLista("ped-ok")).toContain("R$ 60,00");
      expect(avisoDoPedido("ped-ok", "estorno-em-duvida")).toBeNull();
    });

    it("controle: linha recusada que o servidor diz que NADA saiu continua pedindo o valor cheio", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-nada" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          {
            id: "r-nada",
            order_id: "ped-nada",
            amount: 40,
            status: "recusado",
          },
        ],
        error: null,
      };

      await montarEAbrir();
      await esperarConferido("ped-nada");

      expect(valorPedidoNaLista("ped-nada")).toContain("R$ 100,00");
      expect(avisoDoPedido("ped-nada", "estorno-em-duvida")).toBeNull();
      for (const aviso of AVISOS) {
        expect(avisoDoPedido("ped-nada", aviso), aviso).toBeNull();
      }
    });
  });

  // R2 (revisão financeira, rodada 2). Este teste INVERTE o da rodada 1
  // ("…ou concluída NÃO conta…", que pedia R$ 100 com uma linha concluída):
  // a linha que concluiu sai do "em curso", mas `valorEstornado` do pedido
  // na lista só muda quando a lista recarrega (realtime). Com o realtime
  // perdido, a rodada 1 voltava a pedir o total SEM aviso — o PIX em dobro.
  it("R2: devolução que CONCLUIU depois do retrato da lista continua descontada, com aviso de já devolvido", async () => {
    mockPedidosCancelados = [
      pedidoCanceladoPago({ id: "ped-concluiu", valorEstornado: 0 }),
    ];
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-concluiu", amount: 100, status: "concluido" }],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-concluiu");

    expect(valorPedidoNaLista("ped-concluiu")).toContain("0,00");
    expect(
      avisoDoPedido("ped-concluiu", "estorno-concluido-recente")!.textContent,
    ).toContain("Já devolvido pelo Mercado Pago: R$ 100,00");
  });

  it("R2: concluída que o pedido JÁ mostra (valorEstornado) não é descontada duas vezes", async () => {
    mockPedidosCancelados = [
      pedidoCanceladoPago({ id: "ped-refletido", valorEstornado: 10 }),
    ];
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-refletido", amount: 10, status: "concluido" }],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-refletido");

    expect(valorPedidoNaLista("ped-refletido")).toContain("90,00");
    expect(
      avisoDoPedido("ped-refletido", "estorno-concluido-recente"),
    ).toBeNull();
  });

  it("R1: linha do próprio Mercado Pago (sistema, contestação) — o aviso NÃO diz que o app pediu", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-disputa" })];
    RESPOSTA_ORDER_REFUNDS = {
      data: [
        {
          order_id: "ped-disputa",
          amount: 40,
          status: "em_processamento",
          solicitado_por: "sistema",
          tentativas: 0,
        },
      ],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-disputa");

    expect(valorPedidoNaLista("ped-disputa")).toContain("60,00");
    const aviso = avisoDoPedido("ped-disputa", "estorno-em-curso-sistema")!;
    expect(aviso).toBeTruthy();
    expect(aviso.textContent).toContain("Devolução em andamento");
    expect(aviso.textContent).toContain("devolução ou disputa em andamento");
    expect(aviso.textContent).toContain("Não devolva por fora estes R$ 40,00");
    expect(hospedeiro.textContent).not.toContain("o app já pediu");
  });

  it("R3: linha travada (em_processamento, 5+ tentativas) — mantém o desconto, mas manda conferir no painel do MP", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-travado" })];
    RESPOSTA_ORDER_REFUNDS = {
      data: [
        {
          order_id: "ped-travado",
          amount: 100,
          status: "em_processamento",
          solicitado_por: "lojista",
          tentativas: 5,
        },
      ],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-travado");

    expect(valorPedidoNaLista("ped-travado")).toContain("0,00");
    const aviso = avisoDoPedido("ped-travado", "estorno-sem-confirmacao")!;
    expect(aviso).toBeTruthy();
    expect(aviso.textContent).toContain(
      "não consegui confirmar esta devolução de R$ 100,00 — confira no painel do Mercado Pago antes de devolver por outro meio",
    );
    expect(avisoDoPedido("ped-travado", "estorno-em-curso")).toBeNull();
  });

  it("R3: 4 tentativas ainda é devolução andando (o teto do cron é 5)", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-quase" })];
    RESPOSTA_ORDER_REFUNDS = {
      data: [
        {
          order_id: "ped-quase",
          amount: 100,
          status: "em_processamento",
          solicitado_por: "lojista",
          tentativas: 4,
        },
      ],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-quase");

    expect(avisoDoPedido("ped-quase", "estorno-em-curso")).toBeTruthy();
    expect(avisoDoPedido("ped-quase", "estorno-sem-confirmacao")).toBeNull();
  });

  it("a leitura pergunta à tabela que já existe, só pelos pedidos da lista, pelas linhas em curso e concluídas", async () => {
    mockPedidosCancelados = [
      pedidoCanceladoPago({ id: "ped-a" }),
      pedidoCanceladoPago({ id: "ped-b" }),
      // Estornado não está na lista: não entra na consulta.
      pedidoCanceladoPago({ id: "ped-fora", paymentStatus: "estornado" }),
    ];

    await montarEAbrir();
    await esperarAte(() => consultasOrderRefunds.length > 0);

    const consulta = consultasOrderRefunds[0]!;
    for (const coluna of [
      "id",
      "order_id",
      "amount",
      "status",
      "solicitado_por",
      "tentativas",
    ]) {
      expect(String(consulta.select)).toContain(coluna);
    }
    const porColuna = new Map(consulta.filtros);
    expect([...(porColuna.get("order_id") as string[])].sort()).toEqual([
      "ped-a",
      "ped-b",
    ]);
    // LOTE-753c: as linhas paradas também — o pedido que tem uma vai ao
    // servidor saber se está em dúvida.
    expect([...(porColuna.get("status") as string[])].sort()).toEqual([
      "concluido",
      "em_processamento",
      "falhou",
      "recusado",
      "solicitado",
    ]);
  });

  it("T1: leitura ainda pendente — mostra 'Conferindo…' e o valor CHEIO, sem aviso de andamento", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-pendente" })];
    RESPONDER = () => new Promise<RespostaFake>(() => {});

    await montarEAbrir();
    await esperarAte(() => consultasOrderRefunds.length > 0);

    const conferindo = avisoDoPedido("ped-pendente", "estorno-conferindo");
    expect(conferindo).toBeTruthy();
    expect(
      conferindo!.closest('[role="status"]')?.getAttribute("data-testid"),
    ).toBe("avisos-do-estorno");
    expect(conferindo!.textContent).toContain("Conferindo");
    expect(valorPedidoNaLista("ped-pendente")).toContain("100,00");
    for (const aviso of AVISOS) {
      expect(avisoDoPedido("ped-pendente", aviso), aviso).toBeNull();
    }
  });

  it("leitura que FALHOU: a tela diz que não conferiu, em vez de fingir que nada está em curso", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-erro" })];
    RESPOSTA_ORDER_REFUNDS = { data: null, error: { message: "rede caiu" } };

    await montarEAbrir();
    await esperarAte(
      () => avisoDoPedido("ped-erro", "estorno-nao-conferido") !== null,
    );

    const aviso = avisoDoPedido("ped-erro", "estorno-nao-conferido")!;
    expect(aviso.textContent).toMatch(/não deu para conferir/i);
    // B2b rodada 2: a devolução automática pode estar andando sem aviso —
    // o aviso manda abrir o pedido antes de ENVIAR, não só antes de devolver.
    expect(aviso.textContent).toContain(
      "Abra o pedido antes de enviar o produto ou de devolver por fora.",
    );
    expect(aviso!.closest('[role="status"]')?.getAttribute("data-testid")).toBe(
      "avisos-do-estorno",
    );
    expect(valorPedidoNaLista("ped-erro")).toContain("100,00");
    expect(avisoDoPedido("ped-erro", "estorno-em-curso")).toBeNull();
  });

  it("a frase do balde é verdadeira nos dois casos e usa o MESMO termo dos avisos (G3)", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-frase" })];
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-frase", amount: 100, status: "solicitado" }],
      error: null,
    };

    await montarEAbrir();
    await esperarConferido("ped-frase");

    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("Devolver ao cliente");
    expect(texto).not.toContain("não devolve dinheiro nenhum");
    expect(texto).not.toContain("Estornar é uma ação sua");
    expect(texto).toContain("Os pedidos marcados com “Devolução em andamento”");
    expect(texto).toContain("sozinho");
    expect(texto).toContain("NÃO devolva por outro meio");
    expect(texto).toContain("duas vezes");
    expect(texto).toContain("Os outros dependem de você");
    expect(avisoDoPedido("ped-frase", "estorno-em-curso")!.textContent).toMatch(
      /^Devolução em andamento/,
    );
  });

  it("F2a: devolução que COMEÇA depois da leitura, com os mesmos pedidos — abrir o painel relê e o aviso aparece", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-novo-ini" })];
    RESPOSTA_ORDER_REFUNDS = { data: [], error: null };

    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });
    await esperarAte(() => consultasOrderRefunds.length > 0);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const leiturasAntes = consultasOrderRefunds.length;

    // Sem mudança nenhuma em marketplace_orders (sem realtime, mesmos ids).
    RESPOSTA_ORDER_REFUNDS = {
      data: [
        {
          order_id: "ped-novo-ini",
          amount: 100,
          status: "em_processamento",
          solicitado_por: "lojista",
          tentativas: 1,
        },
      ],
      error: null,
    };
    const alavanca = hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="alertas-cancelados-alavanca"]',
    )!;
    await act(async () => {
      alavanca.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await esperarAte(
      () => avisoDoPedido("ped-novo-ini", "estorno-em-curso") !== null,
    );
    expect(consultasOrderRefunds.length).toBeGreaterThan(leiturasAntes);
    expect(valorPedidoNaLista("ped-novo-ini")).toContain("0,00");
  });

  it("F2b: a lista recarrega valorEstornado (30) enquanto o hook guardava 30 em curso — NÃO desconta duas vezes", async () => {
    mockPedidosCancelados = [
      pedidoCanceladoPago({ id: "ped-dobra", valorEstornado: 0 }),
    ];
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-dobra", amount: 30, status: "solicitado" }],
      error: null,
    };
    await montarEAbrir();
    await esperarConferido("ped-dobra");
    expect(valorPedidoNaLista("ped-dobra")).toContain("70,00");

    // O MP concluiu os 30; a lista (realtime) já traz valorEstornado = 30.
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-dobra", amount: 30, status: "concluido" }],
      error: null,
    };
    mockPedidosCancelados = [
      pedidoCanceladoPago({ id: "ped-dobra", valorEstornado: 30 }),
    ];
    const leiturasAntes = consultasOrderRefunds.length;
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      // onNavigate novo: a view é memo, e é assim que o pai a re-renderiza.
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });
    // Nunca o retrato misturado (30 estornado + 30 "em curso" velho = 40).
    expect(valorPedidoNaLista("ped-dobra")).not.toContain("40,00");
    await esperarAte(() => consultasOrderRefunds.length > leiturasAntes);
    await esperarConferido("ped-dobra");
    expect(valorPedidoNaLista("ped-dobra")).toContain("70,00");
    expect(avisoDoPedido("ped-dobra", "estorno-em-curso")).toBeNull();
  });

  it("F3: a região viva de cada pedido nasce JUNTO com o item e continua montada quando o aviso muda", async () => {
    mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-vivo" })];
    let liberar: (r: RespostaFake) => void = () => {};
    RESPONDER = () =>
      new Promise<RespostaFake>((resolve) => {
        liberar = resolve;
      });

    await montarEAbrir();
    await esperarAte(() => consultasOrderRefunds.length > 0);
    const regiao = hospedeiro.querySelector(
      '[data-testid="devolver-agora-item-ped-vivo"] [data-testid="avisos-do-estorno"]',
    );
    expect(regiao).toBeTruthy();
    expect(regiao!.getAttribute("role")).toBe("status");

    await act(async () => {
      liberar({
        data: [{ order_id: "ped-vivo", amount: 100, status: "solicitado" }],
        error: null,
      });
    });
    await esperarAte(
      () => avisoDoPedido("ped-vivo", "estorno-em-curso") !== null,
    );
    // A MESMA região (não uma nova nascida já com texto).
    expect(
      hospedeiro.querySelector(
        '[data-testid="devolver-agora-item-ped-vivo"] [data-testid="avisos-do-estorno"]',
      ),
    ).toBe(regiao);
    expect(regiao!.textContent).toContain("Devolução em andamento");
    // Só uma região viva por pedido.
    expect(
      hospedeiro.querySelectorAll(
        '[data-testid="devolver-agora-item-ped-vivo"] [role="status"]',
      ).length,
    ).toBe(1);
  });

  describe("confirm de 'Já estornei no Mercado Pago'", () => {
    let confirmSpy: ReturnType<typeof vi.fn>;

    // Lote 230: a pergunta é a janela do app; o dublê lê o texto dela e
    // decide pelo `confirmSpy` (ver duble-dialogo-de-confirmacao.ts).
    beforeEach(() => {
      confirmSpy = vi.fn(() => false);
      vi.stubGlobal("confirm", confirmSpy);
      ligarDialogoDeConfirmacao();
    });

    afterEach(() => {
      desligarDialogoDeConfirmacao();
    });

    async function clicarJaEstornei() {
      const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Já estornei no Mercado Pago",
      );
      expect(botao).toBeTruthy();
      await act(async () => {
        botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // Rodada 4 (F2c): a pergunta só sai DEPOIS da leitura fresca do pedido.
      await esperarAte(() => confirmSpy.mock.calls.length > 0);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      return String(confirmSpy.mock.calls[0]?.[0] ?? "");
    }

    function botaoJaEstornei() {
      return hospedeiro.querySelector<HTMLButtonElement>(
        '[data-testid^="devolver-agora-item-"] button',
      );
    }

    it("F1: linha TRAVADA (5+ tentativas) — o confirm NÃO diz que o dinheiro já está voltando; manda conferir no painel do MP", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-trava-c" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          {
            order_id: "ped-trava-c",
            amount: 100,
            status: "em_processamento",
            solicitado_por: "lojista",
            tentativas: 5,
          },
        ],
        error: null,
      };

      await montarEAbrir();
      await esperarConferido("ped-trava-c");
      const pergunta = await clicarJaEstornei();

      expect(pergunta).toContain(
        "Não consegui confirmar a devolução de R$ 100,00 pelo Mercado Pago",
      );
      expect(pergunta).toContain(
        "Confira no painel do Mercado Pago antes de confirmar ou de devolver por outro meio",
      );
      expect(pergunta).not.toContain("já está voltando");
      expect(pergunta).not.toContain("espere a devolução");
      expect(pergunta).toContain("o valor TOTAL de R$ 100,00");
    });

    it("F2c: 'Já estornei' lê o pedido de NOVO antes de perguntar — a pergunta usa a leitura fresca, não a da lista", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-fresco" })];
      // A lista leu: nada em curso.
      RESPOSTA_ORDER_REFUNDS = { data: [], error: null };

      await montarEAbrir();
      await esperarConferido("ped-fresco");
      expect(avisoDoPedido("ped-fresco", "estorno-em-curso")).toBeNull();

      // Outro admin tocou "Devolver R$ 30" no card: a linha nasceu depois.
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          {
            order_id: "ped-fresco",
            amount: 30,
            status: "em_processamento",
            solicitado_por: "lojista",
            tentativas: 1,
          },
        ],
        error: null,
      };
      const leiturasAntes = consultasOrderRefunds.length;
      const pergunta = await clicarJaEstornei();

      expect(consultasOrderRefunds.length).toBeGreaterThan(leiturasAntes);
      expect(
        new Map(consultasOrderRefunds.at(leiturasAntes)!.filtros).get(
          "order_id",
        ),
      ).toEqual(["ped-fresco"]);
      expect(pergunta).toContain(
        "O app já pediu ao Mercado Pago a devolução de R$ 30,00",
      );
      expect(pergunta).toContain("o valor TOTAL de R$ 100,00");
      expect(pergunta).not.toContain("Confirma que você JÁ devolveu");
    });

    it("F2c: enquanto a leitura fresca não volta, o botão mostra 'Conferindo…' e fica desligado (nenhuma pergunta ainda)", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-espera" })];
      let chamadas = 0;
      RESPONDER = () => {
        chamadas += 1;
        return chamadas === 1
          ? Promise.resolve({ data: [], error: null })
          : new Promise<RespostaFake>(() => {});
      };

      await montarEAbrir();
      await esperarConferido("ped-espera");
      await act(async () => {
        botaoJaEstornei()!.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      });

      expect(botaoJaEstornei()!.textContent?.trim()).toBe("Conferindo…");
      // B1c (revisão do front): `aria-disabled` + `aria-busy`, NÃO
      // `disabled` — o botão desligado perde o foco do teclado.
      expect(botaoJaEstornei()!.disabled).toBe(false);
      expect(botaoJaEstornei()!.getAttribute("aria-disabled")).toBe("true");
      expect(botaoJaEstornei()!.getAttribute("aria-busy")).toBe("true");
      // ...e o "Conferindo…" é dito na região viva do pedido.
      expect(
        hospedeiro.querySelector(
          '[data-testid="devolver-agora-item-ped-espera"] [data-testid="avisos-do-estorno"]',
        )?.textContent,
      ).toContain("Conferindo este pedido no Mercado Pago");
      expect(confirmSpy).not.toHaveBeenCalled();

      // Clique de novo enquanto confere: nada (nenhuma leitura nova).
      const leiturasAntes = consultasOrderRefunds.length;
      await act(async () => {
        botaoJaEstornei()!.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      });
      expect(consultasOrderRefunds.length).toBe(leiturasAntes);
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("B1c: a tela deixa de estar ativa DURANTE a leitura fresca — a pergunta não abre e nada é registrado", async () => {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }));
      confirmSpy.mockImplementation(() => true);
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-saiu" })];
      // As leituras da lista respondem na hora; a partir do clique, a
      // leitura (a fresca do "Já estornei") fica na mão do teste.
      let segurar = false;
      let liberarFresca: ((r: RespostaFake) => void) | null = null;
      RESPONDER = () =>
        segurar
          ? new Promise<RespostaFake>((resolve) => {
              liberarFresca = resolve;
            })
          : Promise.resolve({ data: [], error: null });

      const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
      await act(async () => {
        raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
      });
      const alavanca = hospedeiro.querySelector<HTMLButtonElement>(
        'button[data-testid="alertas-cancelados-alavanca"]',
      )!;
      await act(async () => {
        alavanca.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await esperarConferido("ped-saiu");
      // Deixa assentar a releitura de abrir o painel.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      segurar = true;
      await act(async () => {
        botaoJaEstornei()!.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      });
      await esperarAte(() => liberarFresca !== null);
      expect(botaoJaEstornei()!.textContent?.trim()).toBe("Conferindo…");

      // O lojista saiu da tela de pedidos enquanto a leitura voava.
      await act(async () => {
        raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
      });
      segurar = false;
      await act(async () => {
        liberarFresca!({ data: [], error: null });
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      expect(confirmSpy).not.toHaveBeenCalled();
      // Com a tela ativa a view chama outras RPCs; a que importa é esta.
      expect(rpcMock).not.toHaveBeenCalledWith(
        "registrar_estorno_manual_com_origem",
        expect.anything(),
      );
      // B2b: abandonar não é silencioso — o aviso fica para quando ele voltar.
      expect(toastInfoMock).toHaveBeenCalledWith(
        "Conferência interrompida: nada foi registrado. Para registrar o estorno, volte em “Pedidos” e toque de novo em “Já estornei no Mercado Pago”.",
        { duration: 10_000 },
      );
      // Abandonado sem registrar: o botão volta ao normal para outro toque.
      await esperarAte(
        () =>
          botaoJaEstornei()?.textContent?.trim() ===
          "Já estornei no Mercado Pago",
      );
    });

    it("R1: R$ 30 em curso num pedido de R$ 100 — pede confirmação do TOTAL (R$ 100) e manda esperar quem devolveu só R$ 70", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-confirm" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          {
            order_id: "ped-confirm",
            amount: 30,
            status: "solicitado",
            solicitado_por: "lojista",
          },
        ],
        error: null,
      };

      await montarEAbrir();
      await esperarConferido("ped-confirm");
      expect(valorPedidoNaLista("ped-confirm")).toContain("70,00");
      const pergunta = await clicarJaEstornei();

      expect(pergunta).toContain(
        "O app já pediu ao Mercado Pago a devolução de R$ 30,00",
      );
      expect(pergunta).toContain(
        "o pedido inteiro passa a contar como devolvido",
      );
      expect(pergunta).toContain("pode ser cancelada");
      expect(pergunta).toContain("o app pode recusar o registro");
      expect(pergunta).toContain("o valor TOTAL de R$ 100,00");
      expect(pergunta).toContain("Se você devolveu só R$ 70,00 (ou nada)");
      expect(pergunta).toContain("toque em Cancelar");
      // A pergunta antiga ("JÁ devolveu R$ 100 no painel?") não aparece:
      // ela não dizia que confirmar cancela os R$ 30 em curso.
      expect(pergunta).not.toContain("Confirma que você JÁ devolveu");
      // Recusou o confirm: nada foi registrado.
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("R1: valor inteiro em curso — quem não devolveu nada por fora é mandado cancelar", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-inteiro" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [{ order_id: "ped-inteiro", amount: 100, status: "solicitado" }],
        error: null,
      };

      await montarEAbrir();
      await esperarConferido("ped-inteiro");
      const pergunta = await clicarJaEstornei();

      expect(pergunta).toContain("o valor TOTAL de R$ 100,00");
      expect(pergunta).toContain(
        "Se você não devolveu nada por fora, toque em Cancelar",
      );
      expect(pergunta).not.toContain("Se você devolveu só R$ 0,00");
    });

    it("R1: linha do próprio MP (sistema) — o confirm NÃO diz que o app pediu", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-cb" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          {
            order_id: "ped-cb",
            amount: 100,
            status: "em_processamento",
            solicitado_por: "sistema",
          },
        ],
        error: null,
      };

      await montarEAbrir();
      await esperarConferido("ped-cb");
      const pergunta = await clicarJaEstornei();

      expect(pergunta).not.toContain("O app já pediu");
      expect(pergunta).toContain(
        "O Mercado Pago tem uma devolução ou disputa em andamento de R$ 100,00",
      );
    });

    it("sem nada em curso: a pergunta de sempre, sem o aviso de devolução automática", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-manual" })];

      await montarEAbrir();
      await esperarConferido("ped-manual");
      const pergunta = await clicarJaEstornei();

      expect(pergunta).toContain("Confirma que você JÁ devolveu R$ 100,00");
      expect(pergunta).not.toContain("ATENÇÃO");
      // Conferido e sem nada em curso: nenhum aviso de "não conferi" (sem ruído).
      expect(pergunta).not.toContain("Não consegui conferir");
      // B2b: a tela seguiu ativa — o aviso de "conferência interrompida" é
      // só do abandono, nunca do caminho normal.
      expect(
        toastInfoMock.mock.calls.filter((c) =>
          String(c[0]).includes("Conferência interrompida"),
        ),
      ).toEqual([]);
    });

    // Rodada 3: no estado DESCONHECIDO (leitura pendente ou falha) o lojista
    // não tem como saber se o Mercado Pago já está devolvendo — a pergunta
    // de sempre ("JÁ devolveu R$ 100 no painel?") calava exatamente isso.
    it.each([
      [
        "conferindo (lista pendente, leitura fresca falhou)",
        () => {
          // Leitura da montagem e a releitura de abrir o painel ficam
          // pendentes (a lista segue "conferindo"); a leitura FRESCA do
          // "Já estornei" (3ª) falha.
          let chamadas = 0;
          RESPONDER = () => {
            chamadas += 1;
            return chamadas <= 2
              ? new Promise<RespostaFake>(() => {})
              : Promise.resolve({ data: null, error: { message: "rede" } });
          };
        },
        "estorno-conferindo",
      ],
      [
        "não conferido (leitura falhou)",
        () => {
          RESPOSTA_ORDER_REFUNDS = {
            data: null,
            error: { message: "rede caiu" },
          };
        },
        "estorno-nao-conferido",
      ],
    ])(
      "estado desconhecido — %s: a pergunta abre avisando que não deu para conferir e pede o TOTAL",
      async (_caso, preparar, avisoEsperado) => {
        mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-incerto" })];
        preparar();

        await montarEAbrir();
        await esperarAte(
          () => avisoDoPedido("ped-incerto", avisoEsperado) !== null,
        );
        const pergunta = await clicarJaEstornei();

        expect(pergunta).toMatch(
          /^ATENÇÃO: Não consegui conferir agora se o Mercado Pago já está devolvendo/,
        );
        expect(pergunta).toContain("painel do Mercado Pago");
        expect(pergunta).toContain("toque em Cancelar");
        expect(pergunta).toContain("o valor TOTAL de R$ 100,00");
        expect(rpcMock).not.toHaveBeenCalled();
      },
    );

    describe("R4: a resposta do servidor ao 'Já estornei'", () => {
      async function escolherPix() {
        const pix = () =>
          Array.from(
            document.querySelectorAll<HTMLButtonElement>(
              '[role="dialog"] button',
            ),
          ).find((b) => b.textContent?.includes("PIX ou transferência"));
        await esperarAte(() => pix() !== undefined);
        await act(async () => pix()?.click());
      }

      beforeEach(() => {
        confirmSpy.mockImplementation(() => true);
      });

      it.each([
        ["em_processamento do app (C-S)", RECUSA_C_S],
        ["disputa do sistema (C-S)", RECUSA_C_S_DISPUTA],
        ["nada mais a devolver (20261176)", RECUSA_SALDO],
      ])(
        "recusa 22023 — %s: o lojista lê a frase do servidor, NUNCA 'Tente de novo'",
        async (_caso, mensagem) => {
          mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-recusa" })];
          rpcMock.mockResolvedValue({
            data: null,
            error: { code: "22023", message: mensagem },
          });

          await montarEAbrir();
          await esperarConferido("ped-recusa");
          await clicarJaEstornei();
          await escolherPix();
          await esperarAte(() => toastErrorMock.mock.calls.length > 0);

          expect(rpcMock).toHaveBeenCalledWith(
            "registrar_estorno_manual_com_origem",
            {
              p_order_id: "ped-recusa",
              p_origem_saida: "banco_pix",
            },
          );
          expect(toastErrorMock).toHaveBeenCalledWith(mensagem);
          expect(String(toastErrorMock.mock.calls[0]?.[0])).not.toContain(
            "Tente de novo",
          );
          expect(toastSuccessMock).not.toHaveBeenCalled();
        },
      );

      it("recusa 42501 explica que pode ser sessão ou falta de permissão", async () => {
        mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-permissao" })];
        rpcMock.mockResolvedValue({
          data: null,
          error: {
            code: "42501",
            message: "somente a loja registra o estorno",
          },
        });

        await montarEAbrir();
        await esperarConferido("ped-permissao");
        await clicarJaEstornei();
        await escolherPix();
        await esperarAte(() => toastErrorMock.mock.calls.length > 0);

        expect(toastErrorMock).toHaveBeenCalledWith(
          "Sua sessão expirou ou você não tem permissão para registrar o estorno. Saia da conta, entre de novo e tente registrar outra vez.",
        );
        expect(toastSuccessMock).not.toHaveBeenCalled();
      });
    });
  });

  // LOTE-769: pedido EM DÚVIDA (LOTE-753c) — uma devolução pode já ter saído
  // e só a ficha sabe quanto falta (`pedido__saldo_a_estornar`). A pergunta
  // de "Já estornei" afirmava "JÁ devolveu R$ 100,00" (o total) e o "sim"
  // marcava o pedido INTEIRO como devolvido: quem seguia a frase devolvia por
  // fora mais do que faltava. Agora a janela não diz valor nenhum, manda
  // conferir na ficha, e o botão da ação ABRE o pedido em vez de registrar.
  // Janela de verdade (sem o dublê de `confirm`), como o "lote 230" abaixo.
  describe("LOTE-769 — 'Já estornei' em pedido em dúvida leva à ficha, sem valor", () => {
    let nativo: ReturnType<typeof vi.fn>;
    let onNavigate: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;

    beforeEach(() => {
      nativo = vi.fn(() => true);
      vi.stubGlobal("confirm", nativo);
      onNavigate = vi.fn<(...args: unknown[]) => void>();
      // O veredito do servidor (rpcPadrao) continua; o registro responde ok.
      rpcMock.mockImplementation(
        (nome: string, argumentos?: { p_order_id?: string }) =>
          rpcPadrao(nome, argumentos) ??
          Promise.resolve({ data: null, error: null }),
      );
    });

    const janela = () =>
      document.querySelector<HTMLElement>('[data-testid="confirmar-acao"]');
    const normal = (t: string | null | undefined) =>
      (t ?? "").replace(/\s+/g, " ").trim();
    const registros = () =>
      rpcMock.mock.calls.filter(
        (c) =>
          c[0] === "registrar_estorno_manual" ||
          c[0] === "registrar_estorno_manual_com_origem",
      );

    async function escolherPix() {
      const pix = () =>
        Array.from(
          document.querySelectorAll<HTMLButtonElement>(
            '[role="dialog"] button',
          ),
        ).find((b) => b.textContent?.includes("PIX ou transferência"));
      await esperarAte(() => pix() !== undefined);
      await act(async () => pix()?.click());
    }

    function emDuvidaPorLinhaQuePodeTerSaido(id: string) {
      mockPedidosCancelados = [pedidoCanceladoPago({ id })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [{ id: `r-${id}`, order_id: id, amount: 40, status: "falhou" }],
        error: null,
      };
      SALDO_POR_PEDIDO.set(id, {
        data: saldoDoServidor(id, {
          emDuvida: 40,
          linhas: [
            linhaDoSaldo(RESPOSTA_ORDER_REFUNDS.data![0]!, 0, {
              pode_ter_saido: true,
            }),
          ],
        }),
        error: null,
      });
    }

    function emDuvidaPorForaParcial(id: string) {
      mockPedidosCancelados = [pedidoCanceladoPago({ id })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [{ id: `r-${id}`, order_id: id, amount: 40, status: "falhou" }],
        error: null,
      };
      SALDO_POR_PEDIDO.set(id, {
        data: saldoDoServidor(id, {
          emDuvida: 0,
          linhas: [
            linhaDoSaldo(RESPOSTA_ORDER_REFUNDS.data![0]!, 0, {
              pode_ter_saido: true,
              por_fora_liberado_em: "2026-11-20T12:00:00.000Z",
            }),
          ],
        }),
        error: null,
      });
    }

    async function abrirAJanela(id: string, rotulo: string) {
      await montarEAbrir(onNavigate);
      await esperarConferido(id);
      const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === rotulo,
      );
      expect(botao, rotulo).toBeTruthy();
      await act(async () => {
        botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await esperarAte(() => janela() !== null);
      return janela()!;
    }

    async function tocar(j: HTMLElement, texto: string) {
      const botao = Array.from(j.querySelectorAll("button")).find(
        (b) => normal(b.textContent) === texto,
      );
      expect(botao, texto).toBeTruthy();
      await act(async () => {
        botao!.click();
      });
    }

    it.each([
      ["linha FALHOU que pode ter saído", emDuvidaPorLinhaQuePodeTerSaido],
      ["devolvido por fora em parte", emDuvidaPorForaParcial],
    ])(
      "%s: a janela não afirma valor nenhum e manda conferir na ficha",
      async (_caso, preparar) => {
        preparar("ped-duvida");
        const j = await abrirAJanela(
          "ped-duvida",
          "Já estornei no Mercado Pago",
        );

        const texto = normal(j.textContent);
        expect(texto).not.toMatch(/R\$/);
        expect(texto).not.toContain("JÁ devolveu");
        expect(texto).not.toContain("TOTAL");
        expect(j.querySelector("p.text-3xl")).toBeNull();
        expect(texto).toMatch(/pode já ter saído/i);
        expect(texto).toMatch(/abra o pedido/i);
        expect(texto).toMatch(/ficha/i);
        // O número que a lista mostra (#+6 últimos do id, maiúsculos).
        expect(texto).toContain("pedido #DUVIDA");
        expect(
          Array.from(j.querySelectorAll("button")).map((b) =>
            normal(b.textContent),
          ),
        ).toEqual(["Cancelar", "Abrir o pedido"]);
        expect(nativo).not.toHaveBeenCalled();
        expect(registros()).toEqual([]);
      },
    );

    it("o botão da ação ABRE a ficha do pedido e não registra nada (nem com duplo toque)", async () => {
      emDuvidaPorLinhaQuePodeTerSaido("ped-duvida-abrir");
      const j = await abrirAJanela(
        "ped-duvida-abrir",
        "Já estornei no Mercado Pago",
      );
      const botoes = Array.from(j.querySelectorAll("button"));
      const acao = botoes[botoes.length - 1];
      await act(async () => {
        acao.click();
        acao.click();
      });
      await esperarAte(() => onNavigate.mock.calls.length > 0);
      // Dá tempo a qualquer registro atrasado aparecer.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      expect(onNavigate.mock.calls).toEqual([
        ["admin-orders", "ped-duvida-abrir"],
      ]);
      expect(
        Array.from(document.querySelectorAll('[role="dialog"]')).some((el) =>
          el.textContent?.includes("Como você devolveu o dinheiro?"),
        ),
      ).toBe(false);
      expect(registros()).toEqual([]);
      expect(toastSuccessMock).not.toHaveBeenCalled();
      expect(fetchPedidosCanceladosMock).not.toHaveBeenCalled();
    });

    it("'Cancelar' não abre a ficha nem registra", async () => {
      emDuvidaPorLinhaQuePodeTerSaido("ped-duvida-cancela");
      const j = await abrirAJanela(
        "ped-duvida-cancela",
        "Já estornei no Mercado Pago",
      );
      await tocar(j, "Cancelar");

      expect(janela()).toBeNull();
      expect(onNavigate).not.toHaveBeenCalledWith(
        "admin-orders",
        expect.anything(),
      );
      expect(registros()).toEqual([]);
    });

    it("pedido pago na entrega ('Já devolvi ao cliente') em dúvida: a mesma janela sem valor", async () => {
      emDuvidaPorLinhaQuePodeTerSaido("ped-duvida-entrega");
      mockPedidosCancelados = [
        {
          ...pedidoCanceladoPago({ id: "ped-duvida-entrega" }),
          paymentMethod: "cash",
        },
      ];
      const j = await abrirAJanela(
        "ped-duvida-entrega",
        "Já devolvi ao cliente",
      );

      expect(normal(j.textContent)).not.toMatch(/R\$/);
      await tocar(j, "Abrir o pedido");
      expect(onNavigate).toHaveBeenCalledWith(
        "admin-orders",
        "ped-duvida-entrega",
      );
      expect(registros()).toEqual([]);
    });

    // Revisão Opus do #2298: a leitura FRESCA que falha (ou estoura os 8 s —
    // o mesmo `nao_conferido`) caía na pergunta do "não conferi", que pede o
    // TOTAL e registra, mesmo com a LISTA já sabendo que o pedido estava em
    // dúvida. Rede ruim no celular = os R$ 40 em dúvida saindo duas vezes. O
    // retrato da lista vira a reserva: em dúvida lá, a mesma janela sem valor.
    it.each([
      [
        "a leitura fresca volta com erro",
        () => {
          RESPOSTA_ORDER_REFUNDS = {
            data: null,
            error: { message: "falha de rede" },
          };
        },
      ],
      [
        "a leitura fresca lança exceção",
        () => {
          RESPONDER = () => Promise.reject(new Error("rede caiu"));
        },
      ],
    ])(
      "a lista sabia que estava em dúvida e %s: abre a ficha, sem valor e sem registrar",
      async (_caso, quebrarALeitura) => {
        emDuvidaPorLinhaQuePodeTerSaido("ped-reserva");
        await montarEAbrir(onNavigate);
        await esperarConferido("ped-reserva");
        expect(
          avisoDoPedido("ped-reserva", "estorno-em-duvida"),
          "a lista já mostra a dúvida",
        ).toBeTruthy();

        quebrarALeitura();
        const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Já estornei no Mercado Pago",
        );
        await act(async () => {
          botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        await esperarAte(() => janela() !== null);

        const texto = normal(janela()!.textContent);
        expect(texto).not.toMatch(/R\$/);
        expect(texto).not.toContain("TOTAL");
        expect(texto).toMatch(/pode já ter saído/i);
        await tocar(janela()!, "Abrir o pedido");
        expect(onNavigate).toHaveBeenCalledWith("admin-orders", "ped-reserva");
        expect(registros()).toEqual([]);
      },
    );

    it("controle: lista SEM dúvida e leitura fresca que falha — a pergunta do 'não conferi' de hoje, e registra", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-sem-reserva" })];
      RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
      await montarEAbrir(onNavigate);
      await esperarConferido("ped-sem-reserva");

      RESPOSTA_ORDER_REFUNDS = { data: null, error: { message: "falha" } };
      const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Já estornei no Mercado Pago",
      );
      await act(async () => {
        botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await esperarAte(() => janela() !== null);

      const j = janela()!;
      expect(normal(j.querySelector("p")?.textContent)).toBe("R$ 100,00");
      expect(normal(j.textContent)).toContain(
        "Não consegui conferir agora se o Mercado Pago já está devolvendo parte deste pedido.",
      );
      expect(normal(j.textContent)).toContain("o valor TOTAL de R$ 100,00");
      await tocar(j, "Registrar estorno");
      await escolherPix();
      await esperarAte(() => toastSuccessMock.mock.calls.length > 0);
      expect(registros()).toEqual([
        [
          "registrar_estorno_manual_com_origem",
          { p_order_id: "ped-sem-reserva", p_origem_saida: "banco_pix" },
        ],
      ]);
      expect(onNavigate).not.toHaveBeenCalledWith(
        "admin-orders",
        expect.anything(),
      );
    });

    it("a leitura FRESCA decide: a lista sem dúvida, mas o servidor diz em dúvida no clique → sem valor", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-fresca" })];
      RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
      await montarEAbrir(onNavigate);
      await esperarConferido("ped-fresca");
      expect(valorPedidoNaLista("ped-fresca")).toContain("R$ 100,00");

      // A linha parou como "falhou" (pode ter saído) depois da leitura da lista.
      emDuvidaPorLinhaQuePodeTerSaido("ped-fresca");
      const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Já estornei no Mercado Pago",
      );
      await act(async () => {
        botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await esperarAte(() => janela() !== null);

      expect(normal(janela()!.textContent)).not.toMatch(/R\$/);
      await tocar(janela()!, "Abrir o pedido");
      expect(registros()).toEqual([]);
    });

    it("controle: pedido SEM dúvida pergunta o valor de hoje, registra igual e não abre a ficha", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-normal" })];
      RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
      const j = await abrirAJanela("ped-normal", "Já estornei no Mercado Pago");

      expect(normal(j.querySelector("p")?.textContent)).toBe("R$ 100,00");
      expect(normal(j.textContent)).toContain(
        "Confirma que você JÁ devolveu R$ 100,00 para Cliente Teste por fora do app?",
      );
      await tocar(j, "Registrar estorno");
      await escolherPix();
      await esperarAte(() => toastSuccessMock.mock.calls.length > 0);

      expect(registros()).toEqual([
        [
          "registrar_estorno_manual_com_origem",
          { p_order_id: "ped-normal", p_origem_saida: "banco_pix" },
        ],
      ]);
      expect(onNavigate).not.toHaveBeenCalledWith(
        "admin-orders",
        expect.anything(),
      );
    });

    it("controle: linha recusada que o servidor diz que NADA saiu — valor cheio e registro como hoje", async () => {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-nada-saiu" })];
      RESPOSTA_ORDER_REFUNDS = {
        data: [
          {
            id: "r-nada-saiu",
            order_id: "ped-nada-saiu",
            amount: 40,
            status: "recusado",
          },
        ],
        error: null,
      };
      const j = await abrirAJanela(
        "ped-nada-saiu",
        "Já estornei no Mercado Pago",
      );

      expect(normal(j.querySelector("p")?.textContent)).toBe("R$ 100,00");
      await tocar(j, "Registrar estorno");
      await escolherPix();
      await esperarAte(() => toastSuccessMock.mock.calls.length > 0);
      expect(registros()).toEqual([
        [
          "registrar_estorno_manual_com_origem",
          { p_order_id: "ped-nada-saiu", p_origem_saida: "banco_pix" },
        ],
      ]);
    });
  });

  // Lote 230: "Já estornei" pergunta pela JANELA DO APP, sem o dublê acima.
  describe("lote 230 — a pergunta de 'Já estornei' é a janela do app", () => {
    let nativo: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      nativo = vi.fn(() => true);
      vi.stubGlobal("confirm", nativo);
      rpcMock.mockResolvedValue({ data: null, error: null });
    });

    const janela = () =>
      document.querySelector<HTMLElement>('[data-testid="confirmar-acao"]');
    const normal = (t: string | null | undefined) =>
      (t ?? "").replace(/\s+/g, " ").trim();

    async function abrirAJanela() {
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-janela" })];
      RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
      await montarEAbrir();
      await esperarConferido("ped-janela");
      const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Já estornei no Mercado Pago",
      );
      expect(botao).toBeTruthy();
      await act(async () => {
        botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await esperarAte(() => janela() !== null);
    }

    it("abre a janela com o valor em destaque, o texto de antes e o verbo da ação; nada é registrado ainda", async () => {
      await abrirAJanela();

      expect(nativo).not.toHaveBeenCalled();
      const j = janela()!;
      expect(normal(j.querySelector("p")?.textContent)).toBe("R$ 100,00");
      expect(normal(j.textContent)).toContain(
        "Confirma que você JÁ devolveu R$ 100,00 para Cliente Teste por fora do app?",
      );
      // A pergunta antiga não existe mais como caixa nativa; o botão de
      // desistir chama-se "Cancelar" porque o texto de outras perguntas
      // manda "tocar em Cancelar".
      expect(
        Array.from(j.querySelectorAll("button")).map((b) =>
          normal(b.textContent),
        ),
      ).toEqual(["Cancelar", "Registrar estorno"]);
      expect(rpcMock).not.toHaveBeenCalledWith(
        "registrar_estorno_manual_com_origem",
        expect.anything(),
      );
    });

    it("confirmar registra o estorno UMA vez, mesmo com duplo toque", async () => {
      await abrirAJanela();
      const botoes = Array.from(janela()!.querySelectorAll("button"));
      const acao = botoes[botoes.length - 1];
      await act(async () => {
        acao.click();
        acao.click();
      });
      const pix = () =>
        Array.from(
          document.querySelectorAll<HTMLButtonElement>(
            '[role="dialog"] button',
          ),
        ).find((b) => b.textContent?.includes("PIX ou transferência"));
      await esperarAte(() => pix() !== undefined);
      await act(async () => {
        pix()?.click();
        pix()?.click();
      });
      await esperarAte(() => toastSuccessMock.mock.calls.length > 0);

      expect(nativo).not.toHaveBeenCalled();
      expect(
        rpcMock.mock.calls.filter(
          (c) => c[0] === "registrar_estorno_manual_com_origem",
        ),
      ).toEqual([
        [
          "registrar_estorno_manual_com_origem",
          { p_order_id: "ped-janela", p_origem_saida: "banco_pix" },
        ],
      ]);
    });

    it("'Cancelar' não registra nada", async () => {
      await abrirAJanela();
      const desistir = janela()!.querySelector("button")!;
      await act(async () => {
        desistir.click();
      });

      expect(nativo).not.toHaveBeenCalled();
      expect(janela()).toBeNull();
      expect(rpcMock).not.toHaveBeenCalledWith(
        "registrar_estorno_manual_com_origem",
        expect.anything(),
      );
    });

    it("sair da tela com a folha de origem aberta fecha a folha e não registra nada", async () => {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }));
      mockPedidosCancelados = [pedidoCanceladoPago({ id: "ped-saiu-folha" })];
      RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
      const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
      await act(async () => {
        raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
      });
      const alavanca = hospedeiro.querySelector<HTMLButtonElement>(
        'button[data-testid="alertas-cancelados-alavanca"]',
      )!;
      await act(async () => {
        alavanca.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await esperarConferido("ped-saiu-folha");
      const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Já estornei no Mercado Pago",
      )!;
      await act(async () => {
        botao.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await esperarAte(() => janela() !== null);
      const botoes = Array.from(janela()!.querySelectorAll("button"));
      await act(async () => {
        botoes[botoes.length - 1].click();
      });
      const folhaDeOrigem = () =>
        Array.from(document.querySelectorAll('[role="dialog"]')).find((el) =>
          el.textContent?.includes("Como você devolveu o dinheiro?"),
        );
      await esperarAte(() => folhaDeOrigem() !== undefined);

      await act(async () => {
        raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
      });

      expect(folhaDeOrigem()).toBeUndefined();
      expect(rpcMock).not.toHaveBeenCalledWith(
        "registrar_estorno_manual_com_origem",
        expect.anything(),
      );
    });
  });
});

describe("useEstornosEmCursoDosPedidos — o hook", () => {
  beforeEach(() => {
    reiniciarDubles();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  type Situacao = { tipo: string; [k: string]: unknown } | undefined;

  async function montarSonda(
    idsIniciais: string[],
    opcoes: { ativo?: boolean } = {},
  ) {
    const { useEstornosEmCursoDosPedidos } = await import(
      "@/hooks/useEstornosEmCursoDosPedidos"
    );
    const vistos: Map<string, unknown>[] = [];
    let api: {
      conferirAgora: (id: string) => Promise<unknown>;
      recarregar: () => void;
    } | null = null;
    function Sonda({
      ids,
      aoVer,
    }: {
      ids: string[];
      aoVer: (r: {
        porPedido: ReadonlyMap<string, unknown>;
        conferirAgora: (id: string) => Promise<unknown>;
        recarregar: () => void;
      }) => void;
    }) {
      const resultado = useEstornosEmCursoDosPedidos(
        ids.map((id) => ({ id })),
        opcoes,
      );
      useEffect(() => {
        aoVer(resultado);
      }, [resultado, aoVer]);
      return null;
    }
    const aoVer = (r: {
      porPedido: ReadonlyMap<string, unknown>;
      conferirAgora: (id: string) => Promise<unknown>;
      recarregar: () => void;
    }) => {
      vistos.push(new Map(r.porPedido));
      api = r;
    };
    const hospedeiro = document.createElement("div");
    const raiz = createRoot(hospedeiro);
    const render = async (ids: string[]) => {
      await act(async () => {
        raiz.render(<Sonda ids={ids} aoVer={aoVer} />);
      });
    };
    await render(idsIniciais);
    return {
      render,
      api: () => api!,
      ultimo: (id: string) => vistos[vistos.length - 1]?.get(id) as Situacao,
      desmontar: () =>
        act(() => {
          raiz.unmount();
        }),
    };
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("F2c: conferirAgora lê SÓ o pedido pedido e devolve a situação fresca", async () => {
    RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
    const sonda = await montarSonda(["ped-f1", "ped-f2"]);
    await esperarAte(() => sonda.ultimo("ped-f1")?.tipo === "conferido");
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-f1", amount: 25, status: "solicitado" }],
      error: null,
    };
    const antes = consultasOrderRefunds.length;
    let fresco: unknown;
    await act(async () => {
      fresco = await sonda.api().conferirAgora("ped-f1");
    });
    expect(
      new Map(consultasOrderRefunds.at(antes)!.filtros).get("order_id"),
    ).toEqual(["ped-f1"]);
    expect(fresco).toMatchObject({ tipo: "conferido", emCurso: 25 });
    sonda.desmontar();
  });

  it("F2c: conferirAgora que não volta em 8 s vira 'não conferido' (nunca prende o botão)", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
    const sonda = await montarSonda(["ped-lento"]);
    await avancar(0);
    RESPONDER = () => new Promise<RespostaFake>(() => {});
    let fresco: unknown = "pendente";
    void sonda
      .api()
      .conferirAgora("ped-lento")
      .then((r) => {
        fresco = r;
      });
    await avancar(7_000);
    expect(fresco).toBe("pendente");
    await avancar(1_500);
    expect(fresco).toEqual({ tipo: "nao_conferido" });
    sonda.desmontar();
  });

  it("R2: a linha em curso CONCLUI — a próxima releitura mostra o concluído, e o intervalo para", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-poll", amount: 100, status: "solicitado" }],
      error: null,
    };
    const sonda = await montarSonda(["ped-poll"]);
    await avancar(0);
    expect(sonda.ultimo("ped-poll")).toMatchObject({
      tipo: "conferido",
      emCurso: 100,
      concluido: 0,
    });

    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-poll", amount: 100, status: "concluido" }],
      error: null,
    };
    await avancar(15_000);
    expect(sonda.ultimo("ped-poll")).toMatchObject({
      tipo: "conferido",
      emCurso: 0,
      concluido: 100,
    });

    // Nada mais em curso: o intervalo some e não relê de novo.
    const leiturasAteAqui = consultasOrderRefunds.length;
    await avancar(60_000);
    expect(consultasOrderRefunds.length).toBe(leiturasAteAqui);
    sonda.desmontar();
  });

  it("rede lenta: não sobrepõe ciclos e aceita a resposta que demora mais de 15s", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-lento", amount: 100, status: "solicitado" }],
      error: null,
    };
    const sonda = await montarSonda(["ped-lento"]);
    try {
      let resolver!: (r: RespostaFake) => void;
      RESPONDER = () =>
        new Promise<RespostaFake>((resolve) => {
          resolver = resolve;
        });
      await avancar(15_000);
      expect(consultasOrderRefunds).toHaveLength(2);
      await avancar(15_001);
      expect(consultasOrderRefunds).toHaveLength(2);
      await act(async () => {
        resolver({
          data: [{ order_id: "ped-lento", amount: 100, status: "concluido" }],
          error: null,
        });
      });
      expect(sonda.ultimo("ped-lento")).toMatchObject({
        tipo: "conferido",
        emCurso: 0,
        concluido: 100,
      });
    } finally {
      sonda.desmontar();
    }
  });

  it.each([
    ["a leitura antiga volta ANTES da nova", true],
    ["a leitura antiga volta DEPOIS da nova", false],
  ])(
    "recarregar com leitura pendente da mesma lista: lança outra e vale a resposta dela (%s)",
    async (_caso, antigaPrimeiro) => {
      vi.useFakeTimers();
      // Rede lenta: a 1ª leitura sai ANTES de o lojista tocar "Devolver" e
      // volta com o retrato velho (nenhum estorno em curso). Abrir o painel
      // (`recarregar`) tem de lançar outra — descartar o pedido deixava a
      // tela com "devolva R$ 100" para sempre quando nenhum outro pedido
      // tinha estorno em curso (sem intervalo para consertar).
      const resolvers: Array<(r: RespostaFake) => void> = [];
      RESPONDER = () =>
        new Promise<RespostaFake>((resolve) => {
          resolvers.push(resolve);
        });
      const sonda = await montarSonda(["ped-dobro"]);
      try {
        expect(resolvers).toHaveLength(1);
        expect(sonda.ultimo("ped-dobro")).toEqual({ tipo: "conferindo" });
        await act(async () => {
          sonda.api().recarregar();
        });
        expect(resolvers).toHaveLength(2);
        const antiga: RespostaFake = { data: [], error: null };
        const nova: RespostaFake = {
          data: [{ order_id: "ped-dobro", amount: 30, status: "solicitado" }],
          error: null,
        };
        if (antigaPrimeiro) {
          await act(async () => {
            resolvers[0](antiga);
          });
          // O retrato velho não pode virar "nada em curso".
          expect(sonda.ultimo("ped-dobro")).toEqual({ tipo: "conferindo" });
          await act(async () => {
            resolvers[1](nova);
          });
        } else {
          await act(async () => {
            resolvers[1](nova);
          });
          await act(async () => {
            resolvers[0](antiga);
          });
        }
        expect(sonda.ultimo("ped-dobro")).toMatchObject({
          tipo: "conferido",
          emCurso: 30,
        });
      } finally {
        sonda.desmontar();
      }
    },
  );

  it("lista A→B→A com a 1ª leitura pendente: a resposta velha não destrava a guarda da leitura nova", async () => {
    vi.useFakeTimers();
    let chamadas = 0;
    const pendentes: Array<(r: RespostaFake) => void> = [];
    RESPONDER = () => {
      chamadas += 1;
      // A 1ª leitura volta já com estorno em curso (o intervalo passa a
      // existir); as seguintes ficam pendentes.
      if (chamadas === 1) {
        return Promise.resolve({
          data: [{ order_id: "ped-a", amount: 100, status: "solicitado" }],
          error: null,
        });
      }
      return new Promise<RespostaFake>((resolve) => {
        pendentes.push(resolve);
      });
    };
    const sonda = await montarSonda(["ped-a"]);
    try {
      await avancar(0);
      expect(sonda.ultimo("ped-a")).toMatchObject({ emCurso: 100 });
      await sonda.render(["ped-b"]); // leitura 2 (lista B), pendente
      await sonda.render(["ped-a"]); // leitura 3 (lista A de novo), pendente
      expect(consultasOrderRefunds).toHaveLength(3);
      // A leitura 2 é de uma lista que já não está na tela: sua resposta é
      // descartada e NÃO pode liberar a guarda da leitura 3, que segue em voo.
      await act(async () => {
        pendentes[0]({ data: [], error: null });
      });
      await avancar(15_001);
      expect(consultasOrderRefunds).toHaveLength(3);
    } finally {
      sonda.desmontar();
    }
  });

  it("aba escondida: pula ciclos e relê assim que volta", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-aba", amount: 100, status: "solicitado" }],
      error: null,
    };
    const sonda = await montarSonda(["ped-aba"]);
    const visibilidade = vi.spyOn(document, "visibilityState", "get");
    try {
      visibilidade.mockReturnValue("hidden");
      await avancar(45_000);
      expect(consultasOrderRefunds).toHaveLength(1);
      RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
      visibilidade.mockReturnValue("visible");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(consultasOrderRefunds).toHaveLength(2);
      expect(sonda.ultimo("ped-aba")).toMatchObject({ emCurso: 0 });
    } finally {
      visibilidade.mockRestore();
      sonda.desmontar();
    }
  });

  it("leitura sem resposta: prazo de 20s vira erro e o próximo ciclo tenta novamente", async () => {
    vi.useFakeTimers();
    let resolver!: (r: RespostaFake) => void;
    RESPONDER = () =>
      new Promise<RespostaFake>((resolve) => {
        resolver = resolve;
      });
    const sonda = await montarSonda(["ped-prazo"]);
    try {
      await avancar(19_999);
      expect(sonda.ultimo("ped-prazo")).toEqual({ tipo: "conferindo" });
      await avancar(1);
      expect(sonda.ultimo("ped-prazo")).toEqual({ tipo: "nao_conferido" });
      RESPONDER = null;
      await avancar(15_000);
      expect(consultasOrderRefunds).toHaveLength(2);
      expect(sonda.ultimo("ped-prazo")).toMatchObject({
        tipo: "conferido",
        emCurso: 0,
      });
      // Nem uma resposta tardia pode apagar o resultado do retry.
      await act(async () => {
        resolver({
          data: [{ order_id: "ped-prazo", amount: 99, status: "solicitado" }],
          error: null,
        });
      });
      expect(sonda.ultimo("ped-prazo")).toMatchObject({ emCurso: 0 });
    } finally {
      sonda.desmontar();
    }
  });

  it("T3: depois de uma leitura que FALHOU, relê sozinho em 15s", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = { data: null, error: { message: "rede caiu" } };
    const sonda = await montarSonda(["ped-falha"]);
    await avancar(0);
    expect(sonda.ultimo("ped-falha")).toEqual({ tipo: "nao_conferido" });
    const leiturasAteAqui = consultasOrderRefunds.length;

    RESPOSTA_ORDER_REFUNDS = { data: [], error: null };
    await avancar(15_000);
    expect(consultasOrderRefunds.length).toBeGreaterThan(leiturasAteAqui);
    expect(sonda.ultimo("ped-falha")).toMatchObject({
      tipo: "conferido",
      emCurso: 0,
    });
    sonda.desmontar();
  });

  it("T2: a resposta VELHA (lista anterior) que chega por último não sobrescreve a nova", async () => {
    const pendentes: Array<{
      ids: string[];
      resolver: (r: RespostaFake) => void;
    }> = [];
    RESPONDER = (registro) =>
      new Promise<RespostaFake>((resolve) => {
        const ids = (new Map(registro.filtros).get("order_id") ??
          []) as string[];
        pendentes.push({ ids, resolver: resolve });
      });

    const sonda = await montarSonda(["ped-velho"]);
    await esperarAte(() => pendentes.length === 1);
    await sonda.render(["ped-novo"]);
    await esperarAte(() => pendentes.length === 2);
    expect(pendentes[1]!.ids).toEqual(["ped-novo"]);

    // A nova chega primeiro…
    await act(async () => {
      pendentes[1]!.resolver({
        data: [{ order_id: "ped-novo", amount: 20, status: "solicitado" }],
        error: null,
      });
    });
    await esperarAte(() => sonda.ultimo("ped-novo")?.tipo === "conferido");
    // …a velha por último.
    await act(async () => {
      pendentes[0]!.resolver({
        data: [{ order_id: "ped-velho", amount: 99, status: "solicitado" }],
        error: null,
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(sonda.ultimo("ped-novo")).toMatchObject({
      tipo: "conferido",
      emCurso: 20,
    });
    sonda.desmontar();
  });

  it("G1: linha TRAVADA (5+ tentativas) sozinha não mantém o intervalo vivo", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = {
      data: [
        {
          order_id: "ped-trava",
          amount: 100,
          status: "em_processamento",
          tentativas: 7,
        },
      ],
      error: null,
    };
    const sonda = await montarSonda(["ped-trava"]);
    await avancar(0);
    expect(sonda.ultimo("ped-trava")).toMatchObject({
      tipo: "conferido",
      semConfirmacao: 100,
      emCurso: 100,
    });
    const leiturasAteAqui = consultasOrderRefunds.length;
    await avancar(60_000);
    expect(consultasOrderRefunds.length).toBe(leiturasAteAqui);
    sonda.desmontar();
  });

  it("G1: tela inativa não relê, mesmo com devolução andando", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-inativo", amount: 100, status: "solicitado" }],
      error: null,
    };
    const sonda = await montarSonda(["ped-inativo"], { ativo: false });
    await avancar(0);
    expect(sonda.ultimo("ped-inativo")).toMatchObject({ emCurso: 100 });
    const leiturasAteAqui = consultasOrderRefunds.length;
    await avancar(60_000);
    expect(consultasOrderRefunds.length).toBe(leiturasAteAqui);
    sonda.desmontar();
  });

  it("G1: lista que esvazia derruba o intervalo", async () => {
    vi.useFakeTimers();
    RESPOSTA_ORDER_REFUNDS = {
      data: [{ order_id: "ped-sai", amount: 100, status: "solicitado" }],
      error: null,
    };
    const sonda = await montarSonda(["ped-sai"]);
    await avancar(0);
    await sonda.render([]);
    const leiturasAteAqui = consultasOrderRefunds.length;
    await avancar(60_000);
    expect(consultasOrderRefunds.length).toBe(leiturasAteAqui);
    sonda.desmontar();
  });
});
