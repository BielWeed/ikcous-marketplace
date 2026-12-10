// @vitest-environment jsdom
//
// Salvar o código de rastreio na ficha (`OrderDetail`) e em seguida avançar o
// pedido para "Em Trânsito": antes, a ficha não avisava o pai
// (`AdminOrdersView`), e o botão "WhatsApp" do aviso de confirmação do avanço
// montava a mensagem usando o pedido sem `trackingCode`. Agora o código salvo
// chega ao pai (na lista, na ficha e no WhatsApp do aviso).
import { rotuloDoStatusParaACliente } from "@/lib/mensagem-do-status-no-whatsapp";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updateOrderStatus = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const atualizarRastreioLocal = vi.fn();
const invoke = vi.fn();
const abrirWhatsapp = vi.fn();

const pedidoBase: Order = {
  id: "pedido-fic-rastreio-wa",
  userId: "cliente-fic-1",
  customer: { name: "Cliente Fictícia", whatsapp: "11988887777" },
  items: [],
  subtotal: 100,
  shipping: 20,
  discount: 0,
  total: 120,
  paymentMethod: "pix",
  paymentStatus: "pago",
  status: "processing",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

let mockOrders: Order[] = [pedidoBase];
let exporAtualizarRastreioLocal = false;
let bancoCodigo: string | null = null;

vi.mock("@/hooks/useOrders", async () => {
  const real =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ErroPedidoMudou: real.ErroPedidoMudou,
    mensagemAmigavelErroAtualizacaoStatus:
      real.mensagemAmigavelErroAtualizacaoStatus,
    useOrders: () => ({
      orders: mockOrders,
      loadOrders: vi.fn(),
      updateOrderStatus,
      ...(exporAtualizarRastreioLocal ? { atualizarRastreioLocal } : {}),
      totalOrders: mockOrders.length,
      isLoaded: true,
      loading: false,
    }),
  };
});

vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));

vi.mock("@/lib/abrir-whatsapp", () => ({
  abrirWhatsapp: (url: string) => abrirWhatsapp(url),
}));

vi.mock("@/components/admin/orders/EtiquetaDoPedidoCard", () => ({
  EtiquetaDoPedidoCard: () => null,
}));

vi.mock("@/components/admin/orders/EstornoCard", () => ({
  EstornoCard: () => null,
}));

vi.mock("@/components/admin/orders/DevolucaoDoPedidoAdminCard", () => ({
  DevolucaoDoPedidoAdminCard: () => null,
}));

function linhaCruaDoDeepLink() {
  return {
    id: pedidoBase.id,
    user_id: pedidoBase.userId,
    status: "processing",
    payment_status: "pago",
    payment_method: "pix",
    tracking_code: bancoCodigo,
    total: 120,
    subtotal: 100,
    shipping: 20,
    discount: 0,
    customer_name: "Cliente Fictícia",
    customer_data: { whatsapp: "11988887777" },
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
    items: [],
    address: null,
  };
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => ({
      update: (valores: { tracking_code: string | null }) => {
        const cadeia = {
          eq: () => cadeia,
          is: () => cadeia,
          or: () => cadeia,
          select: async () => {
            bancoCodigo = valores.tracking_code;
            return { data: [{ id: pedidoBase.id }], error: null };
          },
        };
        return cadeia;
      },
      select: (_colunas?: string, opcoes?: { head?: boolean }) => {
        const cadeia: Record<string, unknown> = {
          abortSignal: () => cadeia,
          eq: () => cadeia,
          neq: () => cadeia,
          in: () => cadeia,
          is: () => cadeia,
          or: () => cadeia,
          order: () => cadeia,
          limit: () => Promise.resolve({ data: [], error: null }),
          single: () =>
            Promise.resolve({ data: linhaCruaDoDeepLink(), error: null }),
          maybeSingle: () =>
            Promise.resolve({
              data:
                tabela === "marketplace_orders"
                  ? { tracking_code: bancoCodigo }
                  : null,
              error: null,
            }),
        };
        if (opcoes?.head) {
          // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
          cadeia.then = (resolve: unknown, reject?: unknown) =>
            Promise.resolve({ count: 1, error: null }).then(
              resolve as never,
              reject as never,
            );
        }
        return cadeia;
      },
    })),
    rpc: vi.fn((nome: string) =>
      nome === "devolucoes_do_pedido"
        ? { data: [], error: null }
        : { data: null, error: null },
    ),
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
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

describe("AdminOrdersView — código de rastreio salvo na ficha chega ao WhatsApp do avanço", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    bancoCodigo = null;
    exporAtualizarRastreioLocal = false;
    mockOrders = [pedidoBase];
    updateOrderStatus.mockReset();
    updateOrderStatus.mockResolvedValue({ gravadoNoBancoEm: null });
    atualizarRastreioLocal.mockReset();
    invoke.mockReset();
    invoke.mockResolvedValue({ data: { enviados: 1, total: 1 }, error: null });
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
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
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
    vi.unstubAllGlobals();
  });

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
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  }

  async function clicarBotao(texto: string) {
    const botao = [...hospedeiro.querySelectorAll("button")].find(
      (b) =>
        b.textContent?.trim() === texto || b.getAttribute("title") === texto,
    );
    if (!botao) throw new Error(`Botão ausente: ${texto}`);
    await act(async () => {
      botao.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  }

  function digitarRastreio(codigo: string) {
    const input = hospedeiro.querySelector<HTMLInputElement>("#tracking-input");
    if (!input) throw new Error("Campo de rastreio não aberto");
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(input, codigo);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function avancarParaEmTransito() {
    const botao = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Avançar"),
    );
    if (!botao) throw new Error("Botão Avançar ausente");
    await act(async () => {
      botao.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  function acaoWhatsappDoAvanco(): Acao {
    const chamadas = vi.mocked(toast.success).mock.calls as unknown as [
      string,
      OpcoesDoAviso?,
    ][];
    const aviso = [...chamadas]
      .reverse()
      .find(([, opcoes]) => opcoes?.action?.label === "WhatsApp");
    if (!aviso?.[1]?.action) {
      throw new Error("Aviso de confirmação com botão WhatsApp ausente");
    }
    return aviso[1].action;
  }

  function textoDaUltimaMensagemWhatsapp(): string {
    const url = abrirWhatsapp.mock.calls.at(-1)?.[0] as string | undefined;
    if (!url) throw new Error("abrirWhatsapp não foi chamado");
    return decodeURIComponent(new URL(url).searchParams.get("text") ?? "");
  }

  it("pedido da lista: salva o rastreio na ficha, avança para Em Trânsito e o WhatsApp do aviso já leva o código", async () => {
    await renderizar(pedidoBase.id);

    await clicarBotao("Adicionar rastreio");
    digitarRastreio("BR123456789BR");
    await clicarBotao("Salvar");
    expect(bancoCodigo).toBe("BR123456789BR");

    await avancarParaEmTransito();
    expect(updateOrderStatus).toHaveBeenCalledTimes(1);
    expect(updateOrderStatus.mock.calls[0]?.[1]).toBe("shipping");

    act(() => {
      acaoWhatsappDoAvanco().onClick();
    });

    const texto = textoDaUltimaMensagemWhatsapp();
    expect(texto).toContain("BR123456789BR");
    expect(texto).toContain(rotuloDoStatusParaACliente("shipping"));
  });

  it("pedido da lista com hook real (`atualizarRastreioLocal`): propaga o código salvo para o hook da lista", async () => {
    exporAtualizarRastreioLocal = true;
    await renderizar(pedidoBase.id);

    await clicarBotao("Adicionar rastreio");
    digitarRastreio("BR123456789BR");
    await clicarBotao("Salvar");

    expect(atualizarRastreioLocal).toHaveBeenCalledWith(
      pedidoBase.id,
      "BR123456789BR",
    );
  });

  it("pedido aberto por link (fora da lista): código salvo na ficha segue na mensagem mesmo após voltar para a lista", async () => {
    mockOrders = [];
    await renderizar(pedidoBase.id);

    await clicarBotao("Adicionar rastreio");
    digitarRastreio("BR987654321BR");
    await clicarBotao("Salvar");

    await avancarParaEmTransito();
    const acao = acaoWhatsappDoAvanco();

    // Volta para a lista (a ficha desmonta e `selectedOrder` vira null).
    await renderizar(undefined);

    act(() => {
      acao.onClick();
    });

    const texto = textoDaUltimaMensagemWhatsapp();
    expect(texto).toContain("BR987654321BR");
    expect(texto).toContain(rotuloDoStatusParaACliente("shipping"));
  });

  it("controle: apagar o código de rastreio salvo na ficha remove o código antigo da mensagem", async () => {
    bancoCodigo = "BR000000000BR";
    mockOrders = [{ ...pedidoBase, trackingCode: "BR000000000BR" }];
    await renderizar(pedidoBase.id);

    await clicarBotao("Editar Código");
    digitarRastreio("");
    await clicarBotao("Salvar");
    expect(bancoCodigo).toBeNull();

    await avancarParaEmTransito();
    act(() => {
      acaoWhatsappDoAvanco().onClick();
    });

    const texto = textoDaUltimaMensagemWhatsapp();
    expect(texto).not.toContain("BR000000000BR");
    expect(texto).toContain(rotuloDoStatusParaACliente("shipping"));
  });
});
