// @vitest-environment jsdom
//
// Na aba Pedidos (mantida montada pelo AdminArea com `active=false`), o diálogo
// "O produto voltou?" de AlertasCancelados não registrava entrada no histórico
// (`useVoltarFechaAFolha`) nem fechava quando a tela ficava inativa. Ao apertar
// Voltar do navegador ou trocar de aba, o diálogo continuava flutuando sobre a
// aba anterior.
import type { Order } from "@/types";
import { AlertasCancelados } from "@/views/admin/AlertasCancelados";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { confirmarRetornoMock, pedidosCanceladosMock } = vi.hoisted(() => ({
  confirmarRetornoMock: vi.fn(),
  pedidosCanceladosMock: [] as Order[],
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => Promise.resolve({ count: 0, error: null }),
    }),
    rpc: vi.fn(),
  },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    totalOrders: 0,
    isLoaded: true,
    loading: false,
    loadOrders: vi.fn(),
    pedidosCancelados: pedidosCanceladosMock,
    pedidosCanceladosIncompleto: false,
    fetchPedidosCancelados: () => Promise.resolve([]),
    confirmarRetornoDoProduto: confirmarRetornoMock,
  }),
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
    falhou: { finalizados: false, pagoECancelado: false },
    recarregar: vi.fn(),
    pedirRecarga: vi.fn(),
  }),
}));
vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
}));
vi.mock("@/hooks/useEstornosEmCursoDosPedidos", () => ({
  useEstornosEmCursoDosPedidos: () => ({
    porPedido: new Map(),
    recarregar: vi.fn(),
    conferirAgora: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PRODUTOS_URL = "/admin-products";
const PEDIDOS_URL = "/admin-orders";

const PEDIDO_ENVIADO: Order = {
  id: "aaaaaaaa-0000-0000-0000-00000000a1b2",
  customer: { name: "Maria", whatsapp: "34999999999" },
  items: [
    {
      productId: "prod-1",
      name: "Produto Teste",
      price: 80,
      quantity: 1,
      image: "",
    },
  ],
  subtotal: 80,
  shipping: 0,
  discount: 0,
  total: 80,
  paymentMethod: "pix",
  paymentStatus: "pago",
  status: "cancelled",
  createdAt: "2026-10-16T10:00:00Z",
  updatedAt: "2026-10-16T10:00:00Z",
  cancelledAfterShipping: true,
  returnedToSellerAt: null,
};

describe("AlertasCancelados — 'O produto voltou?' fecha no Voltar e ao ficar inativo", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  let navegacoesDoApp: string[];
  const ouvintes: Array<(e: PopStateEvent) => void> = [];
  const aoConfirmar = vi.fn();

  const tela = () =>
    `${globalThis.history.state?.view}|${globalThis.location.pathname}`;

  beforeEach(() => {
    vi.clearAllMocks();
    aoConfirmar.mockReset();
    confirmarRetornoMock.mockReset().mockResolvedValue({ ok: true });
    globalThis.localStorage.clear();
    pedidosCanceladosMock.splice(
      0,
      pedidosCanceladosMock.length,
      PEDIDO_ENVIADO,
    );
    globalThis.history.replaceState(
      { view: "admin-products" },
      "",
      PRODUTOS_URL,
    );
    globalThis.history.pushState({ view: "admin-orders" }, "", PEDIDOS_URL);
    navegacoesDoApp = [];
    let mostrada = tela();
    const ouvinte = () => {
      const alvo = tela();
      if (alvo === mostrada) return;
      mostrada = alvo;
      navegacoesDoApp.push(alvo);
    };
    ouvintes.push(ouvinte);
    globalThis.addEventListener("popstate", ouvinte);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    for (const o of ouvintes.splice(0)) {
      globalThis.removeEventListener("popstate", o);
    }
    globalThis.localStorage.clear();
  });

  const pergunta = () => document.querySelector('[role="alertdialog"]');

  const botaoPorTexto = (raizDaBusca: ParentNode, texto: string) =>
    Array.from(raizDaBusca.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === texto,
    );

  async function clicar(el: HTMLElement | null | undefined) {
    expect(el, "elemento ausente").toBeTruthy();
    await act(async () => {
      el!.click();
    });
  }

  async function renderizarAlertas(active: boolean) {
    await act(async () => {
      raiz.render(
        <AlertasCancelados
          active={active}
          pagoCanceladoCount={0}
          avisoPagoAposCancelado=""
          pedidosEsperandoRetorno={[PEDIDO_ENVIADO]}
          pedidosParaDevolverAgora={[]}
          estornosEmCurso={new Map()}
          incompleto={false}
          confirmandoRetornoId={null}
          onConfirmarRetorno={aoConfirmar}
          estornandoId={null}
          onRegistrarEstorno={vi.fn()}
          onVerPedidos={vi.fn()}
        />,
      );
    });
  }

  async function abrirPerguntaDoProdutoVoltou() {
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-testid="alertas-cancelados-alavanca"]',
      ),
    );
    await clicar(botaoPorTexto(hospedeiro, "O produto voltou"));
    expect(pergunta()).not.toBeNull();
  }

  async function apertarVoltar() {
    const anterior = globalThis.history.state;
    await act(async () => {
      globalThis.history.back();
      await vi.waitFor(() => {
        expect(globalThis.history.state).not.toEqual(anterior);
      });
    });
  }

  it("Voltar do navegador (popstate) fecha a pergunta, mantém em Pedidos e não credita estoque", async () => {
    await renderizarAlertas(true);
    await abrirPerguntaDoProdutoVoltou();

    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
    expect(globalThis.location.pathname).toBe(PEDIDOS_URL);

    await apertarVoltar();

    expect(pergunta()).toBeNull();
    expect(aoConfirmar).not.toHaveBeenCalled();
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe(PEDIDOS_URL);
    expect(globalThis.history.state?.view).toBe("admin-orders");

    // A entrada da pergunta foi consumida: o próximo Voltar sai normalmente.
    await apertarVoltar();
    expect(globalThis.location.pathname).toBe(PRODUTOS_URL);
  });

  it("trocar active para false fecha a pergunta, não credita estoque e não reabre ao reativar", async () => {
    await renderizarAlertas(true);
    await abrirPerguntaDoProdutoVoltou();

    // Troca de aba no roteador: pushState para a nova aba e active=false em Pedidos.
    globalThis.history.pushState({ view: "admin-products" }, "", PRODUTOS_URL);
    await renderizarAlertas(false);

    expect(pergunta()).toBeNull();
    expect(aoConfirmar).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe(PRODUTOS_URL);

    // Voltar a ativar a aba não reabre a pergunta fechada.
    await renderizarAlertas(true);
    expect(pergunta()).toBeNull();
  });

  it("trocar active para false sem nova navegação fecha a pergunta e limpa a entrada da folha", async () => {
    await renderizarAlertas(true);
    await abrirPerguntaDoProdutoVoltou();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await renderizarAlertas(false);

    await vi.waitFor(() => {
      expect(pergunta()).toBeNull();
      expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
    });
    expect(aoConfirmar).not.toHaveBeenCalled();
  });

  it("confirmar em 'Sim, o produto voltou' continua creditando uma vez e limpando a entrada", async () => {
    await renderizarAlertas(true);
    await abrirPerguntaDoProdutoVoltou();

    await clicar(botaoPorTexto(document.body, "Sim, o produto voltou"));

    await vi.waitFor(() => {
      expect(pergunta()).toBeNull();
      expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
    });
    expect(aoConfirmar).toHaveBeenCalledTimes(1);
    expect(aoConfirmar).toHaveBeenCalledWith(PEDIDO_ENVIADO.id);
  });

  it("AdminOrdersView repassa active para AlertasCancelados: Voltar e troca para active=false fecham a pergunta sem creditar", async () => {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    const onNavigate = vi.fn();

    await act(async () => {
      raiz.render(<AdminOrdersView active={true} onNavigate={onNavigate} />);
    });

    await abrirPerguntaDoProdutoVoltou();
    await apertarVoltar();

    expect(pergunta()).toBeNull();
    expect(confirmarRetornoMock).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe(PEDIDOS_URL);

    // Reabre a pergunta e desativa a aba de Pedidos.
    await clicar(botaoPorTexto(hospedeiro, "O produto voltou"));
    expect(pergunta()).not.toBeNull();

    globalThis.history.pushState({ view: "admin-products" }, "", PRODUTOS_URL);
    await act(async () => {
      raiz.render(<AdminOrdersView active={false} onNavigate={onNavigate} />);
    });

    expect(pergunta()).toBeNull();
    expect(confirmarRetornoMock).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe(PRODUTOS_URL);
  });
});
