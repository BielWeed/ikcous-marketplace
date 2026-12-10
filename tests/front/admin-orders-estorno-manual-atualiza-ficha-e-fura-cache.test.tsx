// @vitest-environment jsdom
//
// Achado 2 — Estorno manual na ficha (`EstornoCard`) e nos alertas
// (`AlertasCancelados`):
// 1. Na ficha, `registrarEstornoManual` e a saída total dos 7 dias
//    (`registrarPorForaAposEspera`) mudam `payment_status = 'estornado'` no
//    banco sem gravar linha em `order_refunds` — o saldo de
//    `pedido_reembolsos_e_saldo` segue > 0. Antes, nada atualizava
//    `order.paymentStatus`, mantendo o cabeçalho em "Pago e cancelado — precisa
//    de atenção" e os botões "Devolver" / "Já estornei" ativos.
// 2. Nos alertas (`AlertasCancelados`), confirmar o estorno dentro da janela
//    anti-redundância de 5 s batia no cache de `fetchPedidosCancelados`,
//    mantinha o pedido em "Devolver agora" e não recarregava os contadores.
import { EstornoCard } from "@/components/admin/orders/EstornoCard";
import { lerSaidaAposEspera } from "@/lib/reembolso-em-duvida";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { banco, pedirRecargaMock } = vi.hoisted(() => ({
  banco: {
    paymentStatus: "pago" as string,
    canceladosCalls: 0,
    estornoManualCalls: 0,
    saidaAposEsperaResp: {
      resultado: "registrado",
      detalhe: "apos_espera",
      risco_de_dobro: true,
      payment_status: "estornado",
      refund_id: "refund-7d",
    } as Record<string, unknown>,
    linhasRefund: [] as Array<Record<string, unknown>>,
    saldo: {} as Record<string, unknown>,
  },
  pedirRecargaMock: vi.fn(),
}));

const PEDIDO_ID = "pedido-estorno-manual-2";

function linhaDoPedido() {
  return {
    id: PEDIDO_ID,
    user_id: "cliente-1",
    status: "cancelled",
    payment_status: banco.paymentStatus,
    payment_method: "online",
    total: 100,
    subtotal: 100,
    shipping: 0,
    discount: 0,
    customer_name: "Maria Teste",
    customer_data: { whatsapp: "34999999999" },
    created_at: "2026-11-01T10:00:00.000Z",
    updated_at: "2026-11-09T10:00:00.000Z",
    cancelado_em: "2026-11-02T10:00:00.000Z",
    items: [],
    address: null,
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    canal: "online",
  };
}

function criarBuilder(tabela: string) {
  const dadosLista = tabela === "order_refunds" ? banco.linhasRefund : [];
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn(() => builder);
  builder.range = vi.fn(() => builder);
  builder.abortSignal = vi.fn(() => builder);
  builder.single = vi.fn(() =>
    Promise.resolve({
      data: tabela === "marketplace_orders" ? linhaDoPedido() : null,
      error: null,
    }),
  );
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: null, error: null }),
  );
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase.
  builder.then = (resolve: unknown, reject?: unknown) =>
    Promise.resolve({ data: dadosLista, error: null }).then(
      resolve as never,
      reject as never,
    );
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string) => {
      let resposta: { data: unknown; error: unknown } = {
        data: null,
        error: null,
      };
      if (nome === "get_admin_orders_paged") {
        resposta = {
          data: { data: [linhaDoPedido()], total_count: 1 },
          error: null,
        };
      } else if (nome === "get_admin_orders_cancelados_recentes") {
        banco.canceladosCalls += 1;
        resposta = {
          data: {
            data: [linhaDoPedido()],
            total_count: 1,
            fora_da_janela: 0,
          },
          error: null,
        };
      } else if (nome === "pedido_reembolsos_e_saldo") {
        resposta = { data: banco.saldo, error: null };
      } else if (nome === "registrar_estorno_manual_com_origem") {
        banco.estornoManualCalls += 1;
        // O banco muda payment_status para 'estornado', sem zerar o saldo de
        // pedido__saldo_a_estornar (mesmo comportamento das migrations reais).
        banco.paymentStatus = "estornado";
        resposta = {
          data: { ok: true, payment_status: "estornado" },
          error: null,
        };
      } else if (nome === "registrar_estorno_manual_apos_espera") {
        if (banco.saidaAposEsperaResp.payment_status === "estornado") {
          banco.paymentStatus = "estornado";
        }
        resposta = { data: banco.saidaAposEsperaResp, error: null };
      } else if (nome === "fin_caixa_historico") {
        resposta = { data: [{ id: "sessao-1" }], error: null };
      } else if (nome === "admin_devolucoes_do_pedido") {
        resposta = { data: [], error: null };
      }
      const promessa = Promise.resolve(resposta);
      return Object.assign(promessa, { abortSignal: () => promessa });
    },
    from: (tabela: string) => criarBuilder(tabela),
    auth: {
      getSession: () =>
        Promise.resolve({
          data: {
            session: { user: { id: "lojista-1" }, access_token: "[REDACTED]" },
          },
        }),
    },
    functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
    channel: () => {
      const canal: Record<string, unknown> = {};
      canal.on = () => canal;
      canal.subscribe = () => canal;
      canal.unsubscribe = () => {};
      return canal;
    },
    removeChannel: () => Promise.resolve(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  clearAnalyticsCache: vi.fn(),
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/useNumerosDosPedidos", () => ({
  useNumerosDosPedidos: () => ({
    paraPreparar: 0,
    aguardandoPagamento: 0,
    aCaminho: 0,
    abertosComPagamentoAConferir: 0,
    finalizados: 0,
    pagoECancelado: 1,
    falhou: { pagoECancelado: false },
    recarregar: vi.fn(),
    pedirRecarga: pedirRecargaMock,
  }),
}));
vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
}));
vi.mock("@/hooks/useEstornosEmCursoDosPedidos", () => ({
  useEstornosEmCursoDosPedidos: () => ({
    porPedido: new Map(),
    recarregar: vi.fn(),
    conferirAgora: vi.fn().mockResolvedValue({
      tipo: "conferido",
      emCurso: 0,
      pedidoPeloApp: 0,
      sistema: 0,
      semConfirmacao: 0,
      concluido: 0,
      emDuvida: false,
    }),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const normal = (t: string | null | undefined) =>
  (t ?? "").replace(/\s+/g, " ").trim();

const botaoContendo = (onde: ParentNode, texto: string) =>
  Array.from(onde.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    normal(b.textContent).includes(texto),
  );

describe("Achado 2 — estorno manual atualiza ficha imediatamente e fura cache de 5 s nos alertas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    banco.paymentStatus = "pago";
    banco.canceladosCalls = 0;
    banco.estornoManualCalls = 0;
    banco.linhasRefund = [
      {
        id: "refund-parcial",
        amount: 40,
        status: "falhou",
        solicitado_por: "lojista",
        mp_status: null,
        mp_status_detail: null,
        tentativas: 1,
        ultimo_erro: null,
        motivo: null,
        created_at: "2026-11-01T10:00:00.000Z",
        concluido_em: null,
      },
    ];
    banco.saldo = {
      total: 100,
      valor_estornado: 0,
      em_voo: 0,
      em_duvida: 0,
      manual: 40,
      disponivel: 60,
      reservado_por_fora: 0,
      linhas: [
        {
          id: "refund-parcial",
          status: "falhou",
          amount: 40,
          pode_ter_saido: true,
          por_fora_liberado_em: "2026-11-09T10:00:00.000Z",
          por_fora_apos_espera_liberado: false,
          substituida_por_manual: false,
          eh_pix: true,
        },
      ],
    };
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        armazem.set(k, v);
      },
      removeItem: (k: string) => {
        armazem.delete(k);
      },
      clear: () => armazem.clear(),
    });
    vi.stubGlobal("ResizeObserver", ObservadorStub);
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  async function assentar(passos = 10) {
    for (let i = 0; i < passos; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  it("lerSaidaAposEspera sinaliza estornado só na saída total ou pedido_ja_estornado (nunca na parcial)", () => {
    expect(
      lerSaidaAposEspera({
        resultado: "registrado",
        detalhe: "apos_espera",
        payment_status: "estornado",
      }),
    ).toEqual({ gravou: true, estornado: true });

    expect(
      lerSaidaAposEspera({
        resultado: "ja_concluido",
        detalhe: "pedido_ja_estornado",
      }),
    ).toMatchObject({ gravou: false, estornado: true });

    expect(
      lerSaidaAposEspera({
        resultado: "registrado",
        detalhe: "parcial",
        payment_status: "pago",
        ainda_a_devolver: 40,
      }),
    ).toEqual({ gravou: true, aindaADevolver: 40 });
  });

  it("na ficha: 'Já estornei os R$ 60,00 que faltam' atualiza a ficha e o EstornoCard para estornado imediatamente (sem realtime)", async () => {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(
        <AdminOrdersView
          onNavigate={vi.fn()}
          active={true}
          selectedOrderId={PEDIDO_ID}
        />,
      );
    });
    await assentar();

    expect(normal(hospedeiro.textContent)).toContain(
      "Pago e cancelado — precisa de atenção",
    );
    expect(
      botaoContendo(hospedeiro, "Já estornei os R$ 60,00 que faltam"),
    ).toBeDefined();
    expect(botaoContendo(hospedeiro, "Devolver R$ 60,00")).toBeDefined();
    const canceladosAntes = banco.canceladosCalls;
    pedirRecargaMock.mockClear();

    await act(async () => {
      botaoContendo(hospedeiro, "Já estornei os R$ 60,00 que faltam")?.click();
    });
    await assentar(4);
    await act(async () => {
      botaoContendo(document.body, "Registrar estorno")?.click();
    });
    await assentar(6);
    await act(async () => {
      botaoContendo(
        document.body,
        "PIX ou transferência da conta da loja",
      )?.click();
    });
    await assentar(12);

    expect(banco.estornoManualCalls).toBe(1);
    const texto = normal(hospedeiro.textContent);
    expect(texto).not.toContain("Pago e cancelado — precisa de atenção");
    expect(texto).toContain("Todo o valor pago já foi devolvido.");
    expect(texto).toContain("Disponível: R$ 0,00");
    expect(botaoContendo(hospedeiro, "Devolver R$ 60,00")).toBeUndefined();
    expect(
      botaoContendo(hospedeiro, "Já estornei os R$ 60,00 que faltam"),
    ).toBeUndefined();
    expect(pedirRecargaMock).toHaveBeenCalled();
    expect(banco.canceladosCalls).toBeGreaterThan(canceladosAntes);
  });

  it("na ficha: saída dos 7 dias TOTAL dispara onEstornado e trava o cartão; saída PARCIAL não marca estornado", async () => {
    vi.stubGlobal(
      "prompt",
      vi.fn(() => "DEVOLVI POR FORA"),
    );
    banco.linhasRefund = [
      {
        id: "refund-7d",
        amount: 100,
        status: "em_processamento",
        solicitado_por: "lojista",
        mp_status: null,
        mp_status_detail: null,
        tentativas: 5,
        ultimo_erro: null,
        motivo: null,
        created_at: "2026-11-01T10:00:00.000Z",
        concluido_em: null,
      },
    ];
    banco.saldo = {
      total: 100,
      valor_estornado: 0,
      em_voo: 100,
      em_duvida: 0,
      manual: 0,
      disponivel: 0,
      reservado_por_fora: 0,
      linhas: [
        {
          id: "refund-7d",
          status: "em_processamento",
          amount: 100,
          pode_ter_saido: true,
          por_fora_liberado_em: null,
          por_fora_apos_espera_liberado: true,
          substituida_por_manual: false,
          eh_pix: true,
        },
      ],
    };

    const pedido: Order = {
      id: PEDIDO_ID,
      customer: { name: "Maria Teste", whatsapp: "34999999999" },
      items: [],
      subtotal: 100,
      shipping: 0,
      discount: 0,
      total: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      status: "cancelled",
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-09T10:00:00.000Z",
      cancelledAfterShipping: false,
    };

    // 1. Ramo PARCIAL não chama onEstornado.
    const onEstornadoParcial = vi.fn();
    banco.saidaAposEsperaResp = {
      resultado: "registrado",
      detalhe: "parcial",
      risco_de_dobro: true,
      payment_status: "pago",
      ainda_a_devolver: 40,
      refund_id: "refund-7d",
    };
    await act(async () => {
      raiz.render(
        <EstornoCard order={pedido} onEstornado={onEstornadoParcial} />,
      );
    });
    await assentar();
    await act(async () => {
      botaoContendo(hospedeiro, "Já devolvi por fora")?.click();
    });
    await assentar();
    expect(onEstornadoParcial).not.toHaveBeenCalled();

    // 2. Ramo TOTAL chama onEstornado e passa o cartão para "Todo o valor pago já foi devolvido."
    const onEstornadoTotal = vi.fn();
    banco.saidaAposEsperaResp = {
      resultado: "registrado",
      detalhe: "apos_espera",
      risco_de_dobro: true,
      payment_status: "estornado",
      refund_id: "refund-7d",
    };
    await act(async () => {
      raiz.render(
        <EstornoCard
          key="total"
          order={pedido}
          onEstornado={onEstornadoTotal}
        />,
      );
    });
    await assentar();
    await act(async () => {
      botaoContendo(hospedeiro, "Já devolvi por fora")?.click();
    });
    await assentar();

    expect(onEstornadoTotal).toHaveBeenCalledWith(PEDIDO_ID);
    expect(normal(hospedeiro.textContent)).toContain(
      "Todo o valor pago já foi devolvido.",
    );
  });

  it("nos alertas (AlertasCancelados): estornar < 5 s depois de abrir fura o cache, remove o item da lista e recarrega contadores", async () => {
    banco.linhasRefund = [];
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await assentar();

    // A abertura já buscou cancelados uma vez (janela de 5 s acabou de abrir).
    expect(banco.canceladosCalls).toBe(1);
    pedirRecargaMock.mockClear();

    const alavanca = hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="alertas-cancelados-alavanca"]',
    );
    expect(alavanca).toBeTruthy();
    await act(async () => {
      alavanca?.click();
    });
    await assentar(4);

    const item = hospedeiro.querySelector(
      `[data-testid="devolver-agora-item-${PEDIDO_ID}"]`,
    );
    expect(item).not.toBeNull();
    await act(async () => {
      item?.querySelector<HTMLButtonElement>("button")?.click();
    });
    await assentar(6);
    await act(async () => {
      botaoContendo(document.body, "Registrar estorno")?.click();
    });
    await assentar(6);
    await act(async () => {
      botaoContendo(document.body, "Dinheiro do caixa (gaveta)")?.click();
    });
    await assentar(10);

    expect(banco.estornoManualCalls).toBe(1);
    // Mesmo dentro dos 5 s, furou o cache anti-redundância com nova consulta.
    expect(banco.canceladosCalls).toBe(2);
    expect(pedirRecargaMock).toHaveBeenCalled();
    expect(
      hospedeiro.querySelector(
        `[data-testid="devolver-agora-item-${PEDIDO_ID}"]`,
      ),
    ).toBeNull();
  });
});
