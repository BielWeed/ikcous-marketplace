import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @vitest-environment jsdom
// Achado 3: botão WhatsApp na ficha usa mensagem do status (com rastreio) e
// cancelamento avisa a lojista quando a cliente não recebe push, com WhatsApp.
import {
  desligarDialogoDeConfirmacao,
  ligarDialogoDeConfirmacao,
} from "./duble-dialogo-de-confirmacao";

const { updateOrderStatus, avisarOClienteDoStatus, abrirWhatsapp, estado } =
  vi.hoisted(() => ({
    updateOrderStatus: vi.fn(),
    avisarOClienteDoStatus: vi.fn(),
    abrirWhatsapp: vi.fn(),
    estado: { orders: [] as Order[] },
  }));

vi.mock("@/lib/abrir-whatsapp", () => ({
  abrirWhatsapp: (...args: unknown[]) => abrirWhatsapp(...args),
}));

vi.mock("@/hooks/useOrders", async () => {
  const real =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ...real,
    useOrders: () => ({
      orders: estado.orders,
      loadOrders: vi.fn(),
      updateOrderStatus,
      totalOrders: estado.orders.length,
      isLoaded: true,
      loading: false,
    }),
  };
});

vi.mock("@/lib/aviso-de-status-ao-cliente", async () => {
  const real = await vi.importActual<
    typeof import("@/lib/aviso-de-status-ao-cliente")
  >("@/lib/aviso-de-status-ao-cliente");
  return {
    ...real,
    avisarOClienteDoStatus: (...args: unknown[]) =>
      avisarOClienteDoStatus(...args),
  };
});

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
  clearAnalyticsCache: () => {},
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeName: "Loja Exemplo" },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function criarPedido(extra: Partial<Order> = {}): Order {
  return {
    id: "pedido-000123",
    userId: "cliente-conta",
    customer: { name: "Ana Teste", whatsapp: "34999999999" },
    items: [
      {
        productId: "prod-1",
        name: "Blusa",
        price: 100,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 100,
    shipping: 15,
    discount: 0,
    total: 115,
    paymentMethod: "online",
    paymentStatus: "pago",
    status: "shipping",
    trackingCode: "BR123456789BR",
    createdAt: "2026-11-27T10:00:00Z",
    updatedAt: "2026-11-27T10:00:00Z",
    cancelledAfterShipping: false,
    ...extra,
  };
}

function textoAbertoNoWhatsapp(): string {
  const url = String(abrirWhatsapp.mock.calls.at(-1)?.[0] ?? "");
  return decodeURIComponent(url.split("?text=")[1] ?? "");
}

describe("AdminOrdersView — WhatsApp da ficha e cancelamento sem push", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    ligarDialogoDeConfirmacao();
    vi.clearAllMocks();
    updateOrderStatus.mockResolvedValue({ gravadoNoBancoEm: null });
    avisarOClienteDoStatus.mockResolvedValue(undefined);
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
    vi.stubGlobal("ResizeObserver", ObservadorStub);
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
    ligarDialogoDeConfirmacao();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    desligarDialogoDeConfirmacao();
    vi.unstubAllGlobals();
    desligarDialogoDeConfirmacao();
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function abrirFicha(pedido: Order) {
    estado.orders = [pedido];
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(
        <AdminOrdersView
          onNavigate={vi.fn()}
          active={true}
          selectedOrderId={pedido.id}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  function botao(titulo: string) {
    return Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.getAttribute("title") === titulo,
    );
  }

  it("botão WhatsApp da ficha envia a mensagem do status com código e link de rastreio", async () => {
    await abrirFicha(criarPedido());

    act(() => {
      botao("Conversar no WhatsApp")?.click();
    });

    expect(abrirWhatsapp).toHaveBeenCalledTimes(1);
    const mensagem = textoAbertoNoWhatsapp();
    expect(mensagem).toContain("Status: A caminho");
    expect(mensagem).toContain("Código de rastreio: BR123456789BR");
    expect(mensagem).toContain("Loja Exemplo");
    expect(mensagem).not.toContain("Entramos em contato sobre o seu pedido");
  });

  it("cancelar pedido de convidada avisa falta de aviso automático e abre WhatsApp de cancelamento", async () => {
    await abrirFicha(criarPedido({ userId: undefined, status: "pending" }));

    await act(async () => {
      botao("Cancelar pedido")?.click();
    });
    await act(async () => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    });

    expect(avisarOClienteDoStatus).not.toHaveBeenCalled();
    const chamada = vi
      .mocked(toast.success)
      .mock.calls.find(([titulo]) => titulo === "Pedido cancelado.");
    expect(chamada?.[1]).toEqual(
      expect.objectContaining({
        description:
          "A cliente não recebe aviso automático: mande pelo WhatsApp.",
      }),
    );
    const acao = (
      chamada?.[1] as { action?: { label: string; onClick: () => void } }
    )?.action;
    expect(acao?.label).toBe("WhatsApp");

    act(() => acao?.onClick());
    expect(abrirWhatsapp).toHaveBeenCalledTimes(1);
    expect(textoAbertoNoWhatsapp()).toContain("Status: Cancelado");
  });

  it("cancelar pedido de conta sem push dispara aviso de sem aparelho com botão WhatsApp", async () => {
    avisarOClienteDoStatus.mockImplementation(
      (
        _id: string,
        _status: string,
        _alvo: Order,
        _hora: unknown,
        aoNaoTerAparelho?: () => void,
      ) => {
        aoNaoTerAparelho?.();
        return Promise.resolve();
      },
    );
    await abrirFicha(criarPedido({ status: "pending" }));

    await act(async () => {
      botao("Cancelar pedido")?.click();
    });
    await act(async () => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    });

    const ultima = vi.mocked(toast.success).mock.calls.at(-1);
    expect(ultima?.[0]).toBe("Pedido cancelado.");
    expect(ultima?.[1]).toEqual(
      expect.objectContaining({
        description:
          "A cliente não ativou os avisos no celular: mande pelo WhatsApp.",
      }),
    );
    const acao = (
      ultima?.[1] as { action?: { label: string; onClick: () => void } }
    )?.action;
    expect(acao?.label).toBe("WhatsApp");

    act(() => acao?.onClick());
    expect(abrirWhatsapp).toHaveBeenCalledTimes(1);
    expect(textoAbertoNoWhatsapp()).toContain("Status: Cancelado");
  });
});
