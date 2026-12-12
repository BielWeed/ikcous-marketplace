// @vitest-environment jsdom
//
// Achado 3 — Cancelar na ficha um pedido já enviado (`shipping`) fora de
// `orders` (deep link / sino / ficha do cliente) deixava `selectedOrder` com
// `cancelledAfterShipping: false`, destravando o `EstornoCard` com "Devolver"
// ativo antes de a mercadoria voltar. Agora `selectedOrder` deriva
// `cancelledAfterShipping` no cancelamento (e de forma conservadora em
// `ErroPedidoMudou`), travando a devolução até a confirmação do retorno.
import type { LinhaEstornoDoPedido } from "@/hooks/useEstornosDoPedido";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateOrderStatusMock, linhaBancoRef } = vi.hoisted(() => ({
  updateOrderStatusMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  linhaBancoRef: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/hooks/useOrders", async () => {
  const real =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ErroPedidoMudou: real.ErroPedidoMudou,
    ErroCancelamentoNaoConcluido: real.ErroCancelamentoNaoConcluido,
    mensagemAmigavelErroAtualizacaoStatus:
      real.mensagemAmigavelErroAtualizacaoStatus,
    useOrders: () => ({
      // Fora de `orders`: deep link / sino / pedido removido do filtro.
      orders: [] as Order[],
      loadOrders: vi.fn(),
      updateOrderStatus: (...args: unknown[]) => updateOrderStatusMock(...args),
      totalOrders: 0,
      isLoaded: true,
      loading: false,
    }),
  };
});

vi.mock("@/hooks/useEstornosDoPedido", () => ({
  useEstornosDoPedido: () => ({
    linhas: [] as LinhaEstornoDoPedido[],
    pago: 100,
    devolvido: 0,
    manual: 0,
    emCurso: 0,
    emDuvida: 0,
    disponivel: 100,
    reservadoPorFora: 0,
    carregando: false,
    pedidoCarregado: true,
    erro: false,
    recarregar: vi.fn(),
    solicitarEstorno: vi.fn().mockResolvedValue(undefined),
    registrarPorForaAposEspera: vi.fn().mockResolvedValue(false),
    registrarEstornoManual: vi.fn().mockResolvedValue(undefined),
    enviando: false,
  }),
}));

vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/useNumerosDosPedidos", () => ({
  useNumerosDosPedidos: () => ({
    paraPreparar: 0,
    aguardandoPagamento: 0,
    aCaminho: 1,
    abertosComPagamentoAConferir: 0,
    finalizados: 0,
    pagoECancelado: 0,
    falhou: { pagoECancelado: false },
    recarregar: vi.fn(),
    pedirRecarga: vi.fn(),
  }),
}));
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
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.abortSignal = () => builder;
      builder.single = () =>
        Promise.resolve({ data: linhaBancoRef.current, error: null });
      builder.maybeSingle = () => Promise.resolve({ data: null, error: null });
      return builder;
    },
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
    functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const PEDIDO_ID = "pedido-enviado-fora-da-lista";

function criarLinhaBanco(retiradaNaLoja: boolean) {
  return {
    id: PEDIDO_ID,
    user_id: "cliente-1",
    status: "shipping",
    payment_status: "pago",
    payment_method: "online",
    total: 100,
    subtotal: 100,
    shipping: retiradaNaLoja ? 0 : 15,
    discount: 0,
    customer_name: "Ana Teste",
    customer_data: {
      whatsapp: "34999999999",
      ...(retiradaNaLoja ? { pickup_address: "Rua da Loja, 10 - Centro" } : {}),
    },
    shipping_option_id: retiradaNaLoja ? "retirada-loja" : "sedex",
    created_at: "2026-11-20T10:00:00.000Z",
    updated_at: "2026-11-20T11:00:00.000Z",
    items: [],
    address: null,
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    canal: "online",
  };
}

const normal = (t: string | null | undefined) =>
  (t ?? "").replace(/\s+/g, " ").trim();

const botaoContendo = (onde: ParentNode, texto: string) =>
  Array.from(onde.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    normal(b.textContent).includes(texto),
  );

describe("Achado 3 — cancelar na ficha um pedido em shipping fora de orders trava o EstornoCard", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    updateOrderStatusMock.mockReset();
    updateOrderStatusMock.mockResolvedValue({ gravadoNoBancoEm: null });
    linhaBancoRef.current = criarLinhaBanco(false);
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        armazem.set(k, v);
      },
      removeItem: (k: string) => {
        armazem.delete(k);
      },
    });
    vi.stubGlobal("ResizeObserver", ObservadorStub);
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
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

  async function assentar(passos = 8) {
    for (let i = 0; i < passos; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  async function abrirECancelar() {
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

    const abrirCancelar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Cancelar pedido"]',
    );
    expect(abrirCancelar).toBeTruthy();
    await act(async () => {
      abrirCancelar?.click();
    });
    await assentar(4);

    const janela = document.querySelector<HTMLElement>(
      '[data-testid="confirmar-acao"]',
    );
    expect(janela).not.toBeNull();
    await act(async () => {
      botaoContendo(janela!, "Cancelar pedido")?.click();
    });
    await assentar(8);
  }

  it("entrega em trânsito cancelada na ficha marca cancelledAfterShipping e trava EstornoCard até confirmar retorno", async () => {
    await abrirECancelar();

    expect(updateOrderStatusMock).toHaveBeenCalledTimes(1);
    expect(normal(hospedeiro.textContent)).toContain(
      "Para devolver o dinheiro, primeiro confirme que o produto voltou",
    );
    const botaoDevolver = botaoContendo(hospedeiro, "Devolver R$ 100,00");
    expect(botaoDevolver).toBeDefined();
    expect(botaoDevolver?.disabled).toBe(true);
  });

  it("controle: retirada na loja em shipping cancelada pela lojista NÃO trava a devolução", async () => {
    linhaBancoRef.current = criarLinhaBanco(true);
    await abrirECancelar();

    expect(normal(hospedeiro.textContent)).not.toContain(
      "primeiro confirme que o produto voltou",
    );
    const botaoDevolver = botaoContendo(hospedeiro, "Devolver R$ 100,00");
    expect(botaoDevolver).toBeDefined();
    expect(botaoDevolver?.disabled).toBe(false);
  });

  it("ErroPedidoMudou('cancelled') em pedido de entrega que estava em shipping também mantém EstornoCard travado", async () => {
    const { ErroPedidoMudou } = await import("@/hooks/useOrders");
    updateOrderStatusMock.mockRejectedValueOnce(
      new ErroPedidoMudou("cancelled"),
    );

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

    const botaoAvancar = botaoContendo(hospedeiro, "Avançar");
    expect(botaoAvancar).toBeDefined();
    // Finalizar agora pergunta antes: só o relógio é falso para vencer a
    // trava de 500 ms da pergunta; o `setTimeout` segue real.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await act(async () => {
        botaoAvancar?.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      const confirmar = botaoContendo(document.body, "Sim, finalizar");
      expect(confirmar).toBeDefined();
      await act(async () => {
        confirmar?.click();
      });
    } finally {
      vi.useRealTimers();
    }
    await assentar(8);

    expect(normal(hospedeiro.textContent)).toContain(
      "Para devolver o dinheiro, primeiro confirme que o produto voltou",
    );
    expect(botaoContendo(hospedeiro, "Devolver R$ 100,00")?.disabled).toBe(
      true,
    );
  });
});
