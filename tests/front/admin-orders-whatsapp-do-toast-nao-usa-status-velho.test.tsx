// @vitest-environment jsdom
//
// Achado 4 — Botão "WhatsApp" no toast de 8 s após avançar forçava o `status`
// antigo mesmo se o pedido já tivesse sido cancelado ou avançado novamente.
// Agora: cancelar (local ou por realtime) dispensa o toast
// `status-do-pedido-${orderId}`; e tocar no botão "WhatsApp" do toast nunca
// envia a etapa abandonada (avisa se foi cancelado; usa o status mais novo se
// o pedido avançou para outra etapa).
import {
  esquecerAcaoPropriaDoPedido,
  marcarAcaoPropriaDoPedido,
} from "@/lib/acao-propria-do-painel";
import { rotuloDoStatusParaACliente } from "@/lib/mensagem-do-status-no-whatsapp";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateOrderStatusMock, abrirWhatsappMock, realtimeRef } = vi.hoisted(
  () => ({
    updateOrderStatusMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    abrirWhatsappMock: vi.fn(),
    realtimeRef: {
      handler: null as ((payload: unknown) => void) | null,
    },
  }),
);

let mockOrders: Order[] = [];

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
    useOrders: (
      _enabled?: boolean,
      _isAdmin?: boolean,
      options?: { onRealtimeEvent?: (payload: unknown) => void },
    ) => {
      realtimeRef.handler = options?.onRealtimeEvent ?? null;
      return {
        orders: mockOrders,
        loadOrders: vi.fn(),
        updateOrderStatus: (...args: unknown[]) =>
          updateOrderStatusMock(...args),
        totalOrders: mockOrders.length,
        isLoaded: true,
        loading: false,
      };
    },
  };
});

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
    aCaminho: 0,
    abertosComPagamentoAConferir: 0,
    finalizados: 0,
    pagoECancelado: 0,
    falhou: { pagoECancelado: false },
    recarregar: vi.fn(),
    pedirRecarga: vi.fn(),
  }),
}));
vi.mock("@/lib/abrir-whatsapp", () => ({
  abrirWhatsapp: (url: string) => abrirWhatsappMock(url),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.abortSignal = () => b;
      b.maybeSingle = () => Promise.resolve({ data: null, error: null });
      b.single = () => Promise.resolve({ data: null, error: null });
      return b;
    }),
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
    functions: {
      invoke: vi
        .fn()
        .mockResolvedValue({ data: { enviados: 1, total: 1 }, error: null }),
    },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Acao = { label: string; onClick: () => void };
type OpcoesDoAviso = { id?: string; description?: string; action?: Acao };

const pedidoBase: Order = {
  id: "pedido-toast-whatsapp-4",
  userId: "cliente-4",
  customer: { name: "Carla Teste", whatsapp: "11988887777" },
  items: [],
  subtotal: 100,
  shipping: 20,
  discount: 0,
  total: 120,
  paymentMethod: "pix",
  paymentStatus: "pago",
  status: "processing",
  trackingCode: "BR123456789BR",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

const normal = (t: string | null | undefined) =>
  (t ?? "").replace(/\s+/g, " ").trim();

const botaoContendo = (onde: ParentNode, texto: string) =>
  Array.from(onde.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
    normal(b.textContent).includes(texto),
  );

describe("Achado 4 — botão WhatsApp do toast de avanço respeita cancelamento e etapa mais nova", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    updateOrderStatusMock.mockReset();
    updateOrderStatusMock.mockResolvedValue({ gravadoNoBancoEm: null });
    abrirWhatsappMock.mockReset();
    realtimeRef.handler = null;
    mockOrders = [pedidoBase];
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

  async function assentar(passos = 6) {
    for (let i = 0; i < passos; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  async function renderizar(selectedOrderId?: string) {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(
        <AdminOrdersView
          onNavigate={vi.fn()}
          active={true}
          selectedOrderId={selectedOrderId}
        />,
      );
    });
    await assentar();
  }

  function ultimoToastComWhatsapp(): { id?: string; action: Acao } {
    const chamadas = vi.mocked(toast.success).mock.calls as unknown as [
      string,
      OpcoesDoAviso?,
    ][];
    const achado = [...chamadas]
      .reverse()
      .find(([, opcoes]) => opcoes?.action?.label === "WhatsApp");
    if (!achado?.[1]?.action) {
      throw new Error("Toast de avanço com ação WhatsApp ausente");
    }
    return { id: achado[1].id, action: achado[1].action };
  }

  function textoDoWhatsapp(): string {
    const url = abrirWhatsappMock.mock.calls.at(-1)?.[0] as string | undefined;
    if (!url) throw new Error("abrirWhatsapp não foi chamado");
    return decodeURIComponent(new URL(url).searchParams.get("text") ?? "");
  }

  it("cancelar logo depois de avançar dispensa o toast anterior e bloqueia envio da etapa abandonada", async () => {
    await renderizar(pedidoBase.id);

    await act(async () => {
      botaoContendo(hospedeiro, "Avançar")?.click();
    });
    await assentar();
    expect(updateOrderStatusMock).toHaveBeenCalledWith(
      pedidoBase.id,
      "shipping",
      undefined,
      false,
      "processing",
      expect.any(Object),
    );
    const toastDoEnvio = ultimoToastComWhatsapp();
    expect(toastDoEnvio.id).toBe(`status-do-pedido-${pedidoBase.id}`);

    // Agora a lojista cancela o pedido dentro dos 8 s do toast.
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('button[title="Cancelar pedido"]')
        ?.click();
    });
    await assentar(4);
    const janela = document.querySelector<HTMLElement>(
      '[data-testid="confirmar-acao"]',
    );
    await act(async () => {
      botaoContendo(janela!, "Cancelar pedido")?.click();
    });
    await assentar();

    expect(toast.dismiss).toHaveBeenCalledWith(
      `status-do-pedido-${pedidoBase.id}`,
    );

    // O eco em tempo real do próprio cancelamento não apaga a confirmação.
    // (o hook de verdade marca a ação; aqui ele é dublê)
    marcarAcaoPropriaDoPedido(pedidoBase.id, "cancelled");
    vi.mocked(toast.dismiss).mockClear();
    await act(async () => {
      realtimeRef.handler?.({
        eventType: "UPDATE",
        new: { id: pedidoBase.id, status: "cancelled" },
      });
    });
    expect(toast.dismiss).not.toHaveBeenCalled();
    esquecerAcaoPropriaDoPedido(pedidoBase.id);

    // Mesmo que o clique do toast antigo dispare, não abre WhatsApp com "A caminho".
    act(() => {
      toastDoEnvio.action.onClick();
    });
    expect(abrirWhatsappMock).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("cancelado"),
    );
  });

  it("pedido avançado de novo (shipping -> delivered): WhatsApp do toast anterior usa o status mais novo (Entregue), nunca A caminho", async () => {
    await renderizar(pedidoBase.id);

    await act(async () => {
      botaoContendo(hospedeiro, "Avançar")?.click();
    });
    await assentar();
    const toastDoEnvio = ultimoToastComWhatsapp();

    // Outro aparelho (ou a própria ficha) leva o pedido a Entregue.
    mockOrders = [{ ...pedidoBase, status: "delivered" }];
    await renderizar(pedidoBase.id);

    act(() => {
      toastDoEnvio.action.onClick();
    });

    expect(abrirWhatsappMock).toHaveBeenCalledTimes(1);
    const texto = textoDoWhatsapp();
    expect(texto).toContain(rotuloDoStatusParaACliente("delivered"));
    expect(texto).not.toContain(rotuloDoStatusParaACliente("shipping"));
    expect(texto).not.toContain("BR123456789BR");
  });

  it("cancelamento vindo por realtime dispensa o toast do avanço e impede envio da etapa antiga", async () => {
    await renderizar(pedidoBase.id);

    await act(async () => {
      botaoContendo(hospedeiro, "Avançar")?.click();
    });
    await assentar();
    const toastDoEnvio = ultimoToastComWhatsapp();

    expect(realtimeRef.handler).toBeTypeOf("function");
    await act(async () => {
      realtimeRef.handler?.({
        eventType: "UPDATE",
        new: { id: pedidoBase.id, status: "cancelled" },
      });
    });

    expect(toast.dismiss).toHaveBeenCalledWith(
      `status-do-pedido-${pedidoBase.id}`,
    );

    act(() => {
      toastDoEnvio.action.onClick();
    });
    expect(abrirWhatsappMock).not.toHaveBeenCalled();
  });
});
