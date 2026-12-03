// @vitest-environment jsdom
//
// Blindagem de risco alto (dinheiro, estorno, status, estoque) no painel de
// Pedidos:
//   1. Travas por orderId (ReadonlySet + ref síncrono) em AdminOrdersView,
//      AlertasCancelados, AdminOrderCard e DesfazerRecebimento;
//   2. Travas por orderId em OrderDetail (troca A→B sem desmontar, sem
//      auto-bloqueio em registrarRecebimentoEAvancar, anulandoId em
//      OrderFinanceCard);
//   3. Aviso ao desfazer recebimento de visitante pendente > 72 h (sem alterar
//      balcão, conta, aceito ou < 72 h);
//   4. Voltar do aparelho (`useVoltarFechaAFolha`) em DesfazerRecebimento e
//      OrderDetail (`pendingAdvance`), restauração de foco e limpeza em `!active`;
//   5. Limpeza de timers de cópia em OrderDetail e timer de scroll em
//      AdminOrdersView.
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  desligarDialogoDeConfirmacao,
  ligarDialogoDeConfirmacao,
} from "./duble-dialogo-de-confirmacao";

const {
  rpcMock,
  fromMock,
  mockOrdersRef,
  mockPedidosCanceladosRef,
  mockPagoECanceladoRef,
  confirmarRetornoMock,
  registrarPagamentoMock,
  fetchPedidosCanceladosMock,
  updateOrderStatusMock,
  writeTextMock,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  mockOrdersRef: { current: [] as Order[] },
  mockPedidosCanceladosRef: { current: [] as Order[] },
  mockPagoECanceladoRef: { current: 0 },
  confirmarRetornoMock: vi.fn(),
  registrarPagamentoMock: vi.fn(),
  fetchPedidosCanceladosMock: vi.fn(),
  updateOrderStatusMock: vi.fn(),
  writeTextMock: vi.fn(),
}));

function criarBuilderOrderRefunds() {
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.abortSignal = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: null, error: null }),
  );
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase.
  builder.then = (resolve: unknown, reject?: unknown) =>
    Promise.resolve({ data: [], error: null }).then(
      resolve as never,
      reject as never,
    );
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
    from: (...args: unknown[]) => fromMock(...args),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    promise: vi.fn(),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeName: "Loja Teste" },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));

vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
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
    pagoECancelado: mockPagoECanceladoRef.current,
    falhou: { pagoECancelado: false },
    recarregar: vi.fn(),
    pedirRecarga: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOrders", async () => {
  const real =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ...real,
    useOrders: () => ({
      orders: mockOrdersRef.current,
      loadOrders: vi.fn(),
      buscarPedidosDoFiltroParaExportar: vi.fn().mockResolvedValue([]),
      updateOrderStatus: (...args: unknown[]) => updateOrderStatusMock(...args),
      confirmarRetornoDoProduto: (...args: unknown[]) =>
        confirmarRetornoMock(...args),
      registrarPagamentoRecebido: (...args: unknown[]) =>
        registrarPagamentoMock(...args),
      totalOrders: mockOrdersRef.current.length,
      isLoaded: true,
      loading: false,
      erroDaListagem: null,
      pedidosCancelados: mockPedidosCanceladosRef.current,
      carregandoPedidosCancelados: false,
      fetchPedidosCancelados: (...args: unknown[]) =>
        fetchPedidosCanceladosMock(...args),
      pedidosCanceladosIncompleto: false,
      canceladosForaDaJanela: 0,
      buscarTambemCanceladosAntigos: vi.fn().mockResolvedValue([]),
    }),
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function pendente<T = unknown>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

function criarPedido(sobre: Partial<Order> & { id: string }): Order {
  return {
    customer: {
      name: "Cliente Teste",
      whatsapp: "34999999999",
      address: "Rua das Flores",
      number: "123",
      neighborhood: "Centro",
      city: "Patos de Minas",
      state: "MG",
    },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "cash",
    status: "shipping",
    paymentStatus: null,
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
    cancelledAfterShipping: false,
    returnedToSellerAt: null,
    pagamentoRecebidoEm: null,
    pagamentoRecebidoPor: null,
    canal: "online",
    ...sobre,
  } as Order;
}

function botao(raiz: ParentNode, texto: string): HTMLButtonElement | undefined {
  return [...raiz.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement | undefined;
}

function botaoContendo(
  raiz: ParentNode,
  trecho: string,
): HTMLButtonElement | undefined {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(trecho),
  ) as HTMLButtonElement | undefined;
}

async function clicar(el: HTMLElement | null | undefined) {
  expect(el, "elemento ausente para clique").toBeTruthy();
  await act(async () => {
    el!.click();
  });
}

async function assentar(passos = 4) {
  await act(async () => {
    for (let i = 0; i < passos; i++) {
      await Promise.resolve();
    }
  });
}

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));

const FRASE_VISITANTE_72H =
  "Como este pedido sem conta ainda não foi aceito e já passou das 72 h, desfazer o recebimento faz o sistema cancelá-lo sozinho e devolver as peças ao estoque na próxima conferência. Se a compra ainda vale, aceite o pedido antes de desfazer.";

function instalarArmazemEObservers() {
  const armazem = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => {
      armazem.clear();
    },
  });
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: writeTextMock },
  });
}

describe("BUG 1 — travas por orderId em AdminOrdersView, AlertasCancelados, AdminOrderCard e DesfazerRecebimento", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    instalarArmazemEObservers();
    mockOrdersRef.current = [];
    mockPedidosCanceladosRef.current = [];
    fromMock.mockImplementation(() => criarBuilderOrderRefunds());
    rpcMock.mockImplementation((nome: string) => {
      if (nome === "devolucoes_do_pedido") {
        return Promise.resolve({ data: [], error: null });
      }
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({
          data: {
            total: 100,
            valor_estornado: 0,
            em_voo: 0,
            em_duvida: 0,
            manual: 0,
            disponivel: 100,
            reservado_por_fora: 0,
            linhas: [],
          },
          error: null,
        });
      }
      return Promise.resolve({ data: { ok: true }, error: null });
    });
    confirmarRetornoMock.mockReset().mockResolvedValue({ ok: true });
    registrarPagamentoMock.mockReset().mockResolvedValue({
      payment_status: "recebido_na_entrega",
      pagamento_recebido_em: "2026-11-20T11:00:00.000Z",
      pagamento_recebido_por: "admin-1",
    });
    fetchPedidosCanceladosMock.mockReset().mockResolvedValue([]);
    updateOrderStatusMock.mockReset().mockResolvedValue(undefined);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    desligarDialogoDeConfirmacao();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    await act(async () => {
      await esperar(60);
    });
  });

  it("AdminOrdersView: confirmar retorno de A e B em paralelo mantém ambos travados e encerrar B não destrava A", async () => {
    const pedA = criarPedido({
      id: "aaaaaaaa-0000-0000-0000-0000000000a1",
      status: "cancelled",
      cancelledAfterShipping: true,
      returnedToSellerAt: null,
      customer: { name: "Ana" } as Order["customer"],
    });
    const pedB = criarPedido({
      id: "bbbbbbbb-0000-0000-0000-0000000000b2",
      status: "cancelled",
      cancelledAfterShipping: true,
      returnedToSellerAt: null,
      customer: { name: "Bia" } as Order["customer"],
    });
    mockPedidosCanceladosRef.current = [pedA, pedB];

    const vooA = pendente();
    const vooB = pendente();
    confirmarRetornoMock.mockImplementation((id: string) =>
      id === pedA.id ? vooA.promessa : vooB.promessa,
    );

    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-testid="alertas-cancelados-alavanca"]',
      ),
    );

    const linhaDe = (nome: string) =>
      [...hospedeiro.querySelectorAll("li")].find((li) =>
        li.textContent?.includes(nome),
      )!;

    // Dispara A
    await clicar(linhaDe("Ana").querySelector("button"));
    await clicar(botao(document.body, "Sim, o produto voltou"));
    expect(linhaDe("Ana").querySelector("button")?.disabled).toBe(true);
    expect(linhaDe("Ana").querySelector("button")?.textContent?.trim()).toBe(
      "Confirmando...",
    );

    // Dispara B enquanto A ainda está em voo
    await clicar(linhaDe("Bia").querySelector("button"));
    await clicar(botao(document.body, "Sim, o produto voltou"));

    // Ambos devem continuar travados simultaneamente
    expect(linhaDe("Ana").querySelector("button")?.disabled).toBe(true);
    expect(linhaDe("Ana").querySelector("button")?.textContent?.trim()).toBe(
      "Confirmando...",
    );
    expect(linhaDe("Bia").querySelector("button")?.disabled).toBe(true);
    expect(linhaDe("Bia").querySelector("button")?.textContent?.trim()).toBe(
      "Confirmando...",
    );

    // B termina antes de A -> só B libera, A continua travado
    await act(async () => {
      vooB.resolver({ ok: true });
      await Promise.resolve();
    });
    expect(linhaDe("Bia").querySelector("button")?.disabled).toBe(false);
    expect(linhaDe("Ana").querySelector("button")?.disabled).toBe(true);
    expect(linhaDe("Ana").querySelector("button")?.textContent?.trim()).toBe(
      "Confirmando...",
    );

    // A termina -> A libera
    await act(async () => {
      vooA.resolver({ ok: true });
      await Promise.resolve();
    });
    expect(linhaDe("Ana").querySelector("button")?.disabled).toBe(false);
    expect(confirmarRetornoMock).toHaveBeenCalledTimes(2);
  });

  it("AdminOrdersView: marcar pagamento de A e B em paralelo mantém ambos travados em registrandoPagamentoIds mesmo após remontar os cartões e encerrar B não destrava A", async () => {
    const pedA = criarPedido({
      id: "ped-pag-a",
      status: "processing",
      paymentMethod: "cash",
      pagamentoRecebidoEm: null,
      customer: {
        name: "Ana Pagamento",
        whatsapp: "34999999999",
      } as Order["customer"],
    });
    const pedB = criarPedido({
      id: "ped-pag-b",
      status: "processing",
      paymentMethod: "cash",
      pagamentoRecebidoEm: null,
      customer: {
        name: "Bia Pagamento",
        whatsapp: "34999999999",
      } as Order["customer"],
    });
    mockOrdersRef.current = [pedA, pedB];

    const vooA = pendente();
    const vooB = pendente();
    registrarPagamentoMock.mockImplementation((id: string) =>
      id === pedA.id ? vooA.promessa : vooB.promessa,
    );

    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });

    const cartaoDe = (nome: string) =>
      [...hospedeiro.querySelectorAll('[data-testid="pedido-card"]')].find(
        (c) => c.textContent?.includes(nome),
      )!;

    // Marca A
    await clicar(botao(cartaoDe("Ana Pagamento"), "Marcar como recebido"));
    await clicar(botao(document.body, "Recebi"));
    expect(botao(cartaoDe("Ana Pagamento"), "Registrando...")?.disabled).toBe(
      true,
    );

    // Marca B enquanto A está em voo
    await clicar(botao(cartaoDe("Bia Pagamento"), "Marcar como recebido"));
    await clicar(botao(document.body, "Recebi"));

    // Troca a lista para vazia e volta (simula troca de página/filtro que
    // desmonta os cartões): só `registrandoPagamentoIds` da AdminOrdersView
    // sobrevive ao remount e mantém A e B travados simultaneamente!
    mockOrdersRef.current = [];
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });
    mockOrdersRef.current = [pedA, pedB];
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });

    // Ambos devem continuar travados simultaneamente via registrandoPagamentoIds
    expect(botao(cartaoDe("Ana Pagamento"), "Registrando...")?.disabled).toBe(
      true,
    );
    expect(botao(cartaoDe("Bia Pagamento"), "Registrando...")?.disabled).toBe(
      true,
    );

    // B resolve antes de A -> A continua travado
    await act(async () => {
      vooB.resolver({ payment_status: "recebido_na_entrega" });
      await Promise.resolve();
    });
    expect(
      botao(cartaoDe("Bia Pagamento"), "Marcar como recebido")?.disabled,
    ).toBe(false);
    expect(botao(cartaoDe("Ana Pagamento"), "Registrando...")?.disabled).toBe(
      true,
    );

    await act(async () => {
      vooA.resolver({ payment_status: "recebido_na_entrega" });
      await Promise.resolve();
    });
    expect(
      botao(cartaoDe("Ana Pagamento"), "Marcar como recebido")?.disabled,
    ).toBe(false);
  });

  it("AdminOrdersView: estorno manual de A e B em paralelo mantém ambos travados e libera no finally mesmo se fetchPedidosCancelados pendurar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
    ligarDialogoDeConfirmacao();

    const pedA = criarPedido({
      id: "ped-est-a",
      status: "cancelled",
      paymentMethod: "online",
      paymentStatus: "pago",
      customer: { name: "Ana Estorno" } as Order["customer"],
    });
    const pedB = criarPedido({
      id: "ped-est-b",
      status: "cancelled",
      paymentMethod: "online",
      paymentStatus: "pago",
      customer: { name: "Bia Estorno" } as Order["customer"],
    });
    mockPedidosCanceladosRef.current = [pedA, pedB];

    const vooA = pendente<{ data: unknown; error: unknown }>();
    const vooB = pendente<{ data: unknown; error: unknown }>();
    rpcMock.mockImplementation(
      (nome: string, params?: { p_order_id?: string }) => {
        if (nome === "registrar_estorno_manual_com_origem") {
          return params?.p_order_id === pedA.id ? vooA.promessa : vooB.promessa;
        }
        if (nome === "fin_caixa_historico") {
          return Promise.resolve({ data: [{ id: "sessao-1" }], error: null });
        }
        if (nome === "pedido_reembolsos_e_saldo") {
          return Promise.resolve({
            data: {
              total: 100,
              valor_estornado: 0,
              em_voo: 0,
              em_duvida: 0,
              manual: 0,
              disponivel: 100,
              reservado_por_fora: 0,
              linhas: [],
            },
            error: null,
          });
        }
        return Promise.resolve({ data: [], error: null });
      },
    );
    // Releitura pendura para sempre: o botão NÃO pode ficar preso esperando-a!
    fetchPedidosCanceladosMock.mockImplementation(() => new Promise(() => {}));

    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-testid="alertas-cancelados-alavanca"]',
      ),
    );

    const botaoEstornoDe = (id: string) =>
      hospedeiro.querySelector<HTMLButtonElement>(
        `[data-testid="devolver-agora-item-${id}"] button`,
      )!;
    const escolherPixNaFolha = async () => {
      const pix = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
      ).find(
        (b) =>
          b.textContent?.trim() === "PIX ou transferência da conta da loja",
      );
      expect(pix, "opção PIX na folha de origem").toBeTruthy();
      await clicar(pix);
      await assentar(4);
    };

    // Inicia A (confirma e escolhe origem na folha)
    await clicar(botaoEstornoDe(pedA.id));
    await assentar(8);
    await escolherPixNaFolha();
    expect(botaoEstornoDe(pedA.id).disabled).toBe(true);
    expect(botaoEstornoDe(pedA.id).textContent?.trim()).toBe("Registrando...");

    // Inicia B enquanto A está em voo (confirma e escolhe origem na folha)
    await clicar(botaoEstornoDe(pedB.id));
    await assentar(8);
    await escolherPixNaFolha();
    expect(botaoEstornoDe(pedA.id).disabled).toBe(true);
    expect(botaoEstornoDe(pedB.id).disabled).toBe(true);
    expect(rpcMock).toHaveBeenCalledWith(
      "registrar_estorno_manual_com_origem",
      { p_order_id: pedA.id, p_origem_saida: "banco_pix" },
    );
    expect(rpcMock).toHaveBeenCalledWith(
      "registrar_estorno_manual_com_origem",
      { p_order_id: pedB.id, p_origem_saida: "banco_pix" },
    );

    // B conclui (mesmo com fetchPedidosCancelados pendurado!) -> B solta, A continua travado
    await act(async () => {
      vooB.resolver({ data: { ok: true }, error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(botaoEstornoDe(pedB.id).disabled).toBe(false);
    expect(botaoEstornoDe(pedA.id).disabled).toBe(true);
    expect(fetchPedidosCanceladosMock).toHaveBeenCalled();

    // A recebe recusa 22023 (também com fetchPedidosCancelados pendurado!) -> A solta no finally
    await act(async () => {
      vooA.resolver({
        data: null,
        error: { code: "22023", message: "Nada a devolver." },
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(botaoEstornoDe(pedA.id).disabled).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Nada a devolver.");
  });

  it("AlertasCancelados: aceita ReadonlySet e string, e trava o botão 'Sim, o produto voltou' com a pergunta já aberta", async () => {
    const { AlertasCancelados } = await import(
      "@/views/admin/AlertasCancelados"
    );
    const pedA = criarPedido({
      id: "aaaaaaaa-0000-0000-0000-0000000000a1",
      status: "cancelled",
      cancelledAfterShipping: true,
      customer: { name: "Ana" } as Order["customer"],
    });
    const pedB = criarPedido({
      id: "bbbbbbbb-0000-0000-0000-0000000000b2",
      status: "cancelled",
      cancelledAfterShipping: true,
      customer: { name: "Bia" } as Order["customer"],
    });
    const onConfirmar = vi.fn();

    const desenhar = async (
      confirmandoRetornoId: string | ReadonlySet<string> | null,
    ) => {
      await act(async () => {
        raiz.render(
          <AlertasCancelados
            pagoCanceladoCount={0}
            avisoPagoAposCancelado=""
            pedidosEsperandoRetorno={[pedA, pedB]}
            pedidosParaDevolverAgora={[]}
            estornosEmCurso={new Map()}
            incompleto={false}
            confirmandoRetornoId={confirmandoRetornoId}
            onConfirmarRetorno={onConfirmar}
            estornandoId={null}
            onRegistrarEstorno={vi.fn()}
            onVerPedidos={vi.fn()}
          />,
        );
      });
    };

    await desenhar(null);
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-testid="alertas-cancelados-alavanca"]',
      ),
    );
    // Abre a pergunta para pedA
    const primeiroBotao =
      hospedeiro.querySelector<HTMLButtonElement>("li button");
    await clicar(primeiroBotao);
    expect(botao(document.body, "Sim, o produto voltou")?.disabled).toBe(false);

    // pedA entra em curso (ReadonlySet com A e B) enquanto a pergunta está aberta
    await desenhar(new Set([pedA.id, pedB.id]));
    const confirmar = botao(document.body, "Sim, o produto voltou");
    expect(confirmar?.disabled).toBe(true);
    await clicar(confirmar);
    expect(onConfirmar).not.toHaveBeenCalled();

    // Compatibilidade com string única
    await desenhar(pedA.id);
    expect(botao(document.body, "Sim, o produto voltou")?.disabled).toBe(true);
  });

  it("AdminOrderCard: desfazerRecebimento trava mutuamente Desfazer × Avançar no mesmo tick", async () => {
    const { AdminOrderCard } = await import(
      "@/components/admin/orders/AdminOrderCard"
    );
    const ped = criarPedido({
      id: "ped-card-trava",
      status: "processing",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      pagamentoRecebidoEm: "2026-11-20T10:30:00.000Z",
    });
    const vooDesfazer = pendente();
    const onRegistrarPagamento = vi.fn(() => vooDesfazer.promessa);
    const onStatusChange = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      raiz.render(
        <AdminOrderCard
          order={ped}
          viewMode="compact"
          onSelect={vi.fn()}
          onWhatsApp={vi.fn()}
          onRegistrarPagamento={onRegistrarPagamento}
          registrandoPagamento={false}
          onStatusChange={onStatusChange}
        />,
      );
    });

    await clicar(botao(hospedeiro, "Desfazer"));
    await assentar();

    const confirmarDesfazer = botao(document.body, "Desfazer recebimento");
    const avancar = botaoContendo(hospedeiro, "Avançar");
    expect(confirmarDesfazer).toBeTruthy();
    expect(avancar).toBeTruthy();

    // Confirma Desfazer e tenta clicar Avançar no MESMO tick (antes do re-render)
    await act(async () => {
      confirmarDesfazer!.click();
      avancar!.click();
    });

    expect(onRegistrarPagamento).toHaveBeenCalledExactlyOnceWith(ped.id, false);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(avancar?.getAttribute("aria-disabled")).toBe("true");

    // Solta após rejeição e permite avançar depois
    await act(async () => {
      vooDesfazer.rejeitar(new Error("falha"));
      await Promise.resolve();
    });
    await clicar(botaoContendo(hospedeiro, "Avançar"));
    expect(onStatusChange).toHaveBeenCalledTimes(1);
  });
});

describe("BUG 2 — travas por orderId em OrderDetail e OrderFinanceCard", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    instalarArmazemEObservers();
    fromMock.mockImplementation(() => criarBuilderOrderRefunds());
    rpcMock.mockImplementation((nome: string) =>
      nome === "devolucoes_do_pedido"
        ? Promise.resolve({ data: [], error: null })
        : Promise.resolve({ data: null, error: null }),
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    await act(async () => {
      await esperar(60);
    });
  });

  it("troca A→B com status em voo em A NÃO bloqueia B e voltar para A mantém A bloqueado", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const pedA = criarPedido({
      id: "ped-det-a",
      status: "processing",
      paymentMethod: "online",
      paymentStatus: "pago",
    });
    const pedB = criarPedido({
      id: "ped-det-b",
      status: "processing",
      paymentMethod: "online",
      paymentStatus: "pago",
    });
    const vooA = pendente<void>();
    const vooB = pendente<void>();
    const onStatusChange = vi.fn((id: string) =>
      id === pedA.id ? vooA.promessa : vooB.promessa,
    );

    const renderizar = async (order: Order) => {
      await act(async () => {
        raiz.render(
          <OrderDetail
            order={order}
            active={true}
            onStatusChange={onStatusChange}
          />,
        );
      });
    };

    await renderizar(pedA);
    await clicar(botaoContendo(hospedeiro, "Avançar"));
    expect(hospedeiro.textContent).toContain("Processando");

    // Troca para B no MESMO OrderDetail (sem desmontar)
    await renderizar(pedB);
    expect(hospedeiro.textContent).not.toContain("Processando");
    await clicar(botaoContendo(hospedeiro, "Avançar"));
    expect(onStatusChange).toHaveBeenCalledWith(
      pedB.id,
      "shipping",
      "processing",
    );

    // B termina antes de A -> voltar para A deve manter A em "Processando"
    await act(async () => {
      vooB.resolver();
      await Promise.resolve();
    });
    await renderizar(pedA);
    expect(hospedeiro.textContent).toContain("Processando");

    // A termina -> libera
    await act(async () => {
      vooA.resolver();
      await Promise.resolve();
    });
    expect(hospedeiro.textContent).not.toContain("Processando");
  });

  it("registrarRecebimentoEAvancar NÃO sofre auto-bloqueio, mantém pedidoOcupado nas duas fases e libera no finally", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const ped = criarPedido({
      id: "ped-receber-avancar",
      status: "shipping",
      paymentMethod: "cash",
      pagamentoRecebidoEm: null,
    });
    const vooPag = pendente<unknown>();
    const vooStatus = pendente<void>();
    const ordem: string[] = [];
    const onRegistrarPagamento = vi.fn(() => {
      ordem.push("pagamento");
      return vooPag.promessa;
    });
    const onStatusChange = vi.fn(() => {
      ordem.push("status");
      return vooStatus.promessa;
    });

    await act(async () => {
      raiz.render(
        <OrderDetail
          order={ped}
          active={true}
          onStatusChange={onStatusChange}
          onRegistrarPagamento={onRegistrarPagamento}
        />,
      );
    });

    await clicar(botaoContendo(hospedeiro, "Avançar"));
    await clicar(botao(document.body, "Recebi"));

    // Fase 1: pagamento em voo -> tanto barra de ação quanto botão financeiro travados
    expect(ordem).toEqual(["pagamento"]);
    expect(hospedeiro.textContent).toContain("Processando");
    expect(botao(hospedeiro, "Registrando...")?.disabled).toBe(true);

    // Resolve pagamento -> deve avançar status (sem auto-bloqueio!) e seguir ocupado
    await act(async () => {
      vooPag.resolver({ payment_status: "recebido_na_entrega" });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(ordem).toEqual(["pagamento", "status"]);
    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith(
      ped.id,
      "delivered",
      "shipping",
    );
    expect(hospedeiro.textContent).toContain("Processando");
    expect(botao(hospedeiro, "Registrando...")?.disabled).toBe(true);

    // Resolve status -> tudo liberado
    await act(async () => {
      vooStatus.resolver();
      await Promise.resolve();
    });
    expect(hospedeiro.textContent).not.toContain("Processando");
    expect(botao(hospedeiro, "Marcar como recebido")?.disabled).toBe(false);
  });

  it("requestStatusChange e handleCancelarComConfirmacao bloqueiam no mesmo tick quando operação já está em voo", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const ped = criarPedido({
      id: "ped-mesmo-tick",
      status: "processing",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      pagamentoRecebidoEm: "2026-11-20T10:30:00.000Z",
    });
    const vooDesfazer = pendente<unknown>();
    const onRegistrarPagamento = vi.fn(() => vooDesfazer.promessa);
    const onStatusChange = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      raiz.render(
        <OrderDetail
          order={ped}
          active={true}
          onStatusChange={onStatusChange}
          onRegistrarPagamento={onRegistrarPagamento}
        />,
      );
    });
    await assentar();

    await clicar(botao(hospedeiro, "Desfazer"));
    const confirmar = botao(document.body, "Desfazer recebimento");
    const avancar = botaoContendo(hospedeiro, "Avançar");
    const cancelar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Cancelar pedido"]',
    );

    // Confirma Desfazer e tenta Avançar e Cancelar no MESMO tick
    await act(async () => {
      confirmar!.click();
      avancar!.click();
      cancelar!.click();
    });

    expect(onRegistrarPagamento).toHaveBeenCalledExactlyOnceWith(ped.id, false);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="confirmar-acao"]')).toBeNull();

    await act(async () => {
      vooDesfazer.resolver({ payment_status: null });
      await Promise.resolve();
    });
  });

  it("OrderFinanceCard: anulação de A desabilita Desfazer de A, e terminar A não zera anulandoId de B", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T15:00:00.000Z"));
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const vendaA = criarPedido({
      id: "balcao-a",
      canal: "presencial",
      status: "delivered",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      createdAt: "2026-11-20T14:00:00.000Z",
      pagamentoRecebidoEm: "2026-11-20T14:00:00.000Z",
    });
    const vendaB = criarPedido({
      id: "balcao-b",
      canal: "presencial",
      status: "delivered",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      createdAt: "2026-11-20T14:10:00.000Z",
      pagamentoRecebidoEm: "2026-11-20T14:10:00.000Z",
    });

    const vooA = pendente<{ data: unknown; error: unknown }>();
    const vooB = pendente<{ data: unknown; error: unknown }>();
    rpcMock.mockImplementation(
      (nome: string, params?: { p_order_id?: string }) => {
        if (nome === "devolucoes_do_pedido") {
          return Promise.resolve({ data: [], error: null });
        }
        if (nome === "anular_venda_presencial") {
          return params?.p_order_id === vendaA.id
            ? vooA.promessa
            : vooB.promessa;
        }
        return Promise.resolve({ data: null, error: null });
      },
    );

    const renderizar = async (order: Order) => {
      await act(async () => {
        raiz.render(
          <OrderDetail
            order={order}
            active={true}
            onStatusChange={vi.fn()}
            onRegistrarPagamento={vi.fn().mockResolvedValue({})}
          />,
        );
      });
      await assentar();
    };

    const iniciarAnulacao = async () => {
      await clicar(botao(hospedeiro, "Anular venda"));
      const textarea =
        hospedeiro.querySelector<HTMLTextAreaElement>("textarea");
      expect(textarea).toBeTruthy();
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        setter?.call(textarea, "Erro no lançamento");
        textarea!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await clicar(botao(hospedeiro, "Confirmar anulação"));
    };

    await renderizar(vendaA);
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(false);
    await iniciarAnulacao();
    // Enquanto anula A, Desfazer de A fica desabilitado
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(true);

    // Troca para B (sem desmontar OrderDetail) e inicia anulação de B
    await renderizar(vendaB);
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(false);
    await iniciarAnulacao();
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(true);

    // Anulação de A termina enquanto B continua em voo -> Desfazer de B CONTINUA desabilitado
    await act(async () => {
      vooA.resolver({
        data: { order_id: vendaA.id, ja_anulada: false },
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(true);

    // Anulação de B termina -> Desfazer de B solta
    await act(async () => {
      vooB.resolver({
        data: { order_id: vendaB.id, ja_anulada: false },
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(false);
  });

  it("OrderFinanceCard: anulação de A em voo mantém Desfazer de A travado mesmo após B iniciar e terminar anulação", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T15:00:00.000Z"));
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const vendaA = criarPedido({
      id: "balcao-set-a",
      canal: "presencial",
      status: "delivered",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      createdAt: "2026-11-20T14:00:00.000Z",
      pagamentoRecebidoEm: "2026-11-20T14:00:00.000Z",
    });
    const vendaB = criarPedido({
      id: "balcao-set-b",
      canal: "presencial",
      status: "delivered",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      createdAt: "2026-11-20T14:10:00.000Z",
      pagamentoRecebidoEm: "2026-11-20T14:10:00.000Z",
    });

    const vooA = pendente<{ data: unknown; error: unknown }>();
    const vooB = pendente<{ data: unknown; error: unknown }>();
    rpcMock.mockImplementation(
      (nome: string, params?: { p_order_id?: string }) => {
        if (nome === "devolucoes_do_pedido") {
          return Promise.resolve({ data: [], error: null });
        }
        if (nome === "anular_venda_presencial") {
          return params?.p_order_id === vendaA.id
            ? vooA.promessa
            : vooB.promessa;
        }
        return Promise.resolve({ data: null, error: null });
      },
    );

    const renderizar = async (order: Order) => {
      await act(async () => {
        raiz.render(
          <OrderDetail
            order={order}
            active={true}
            onStatusChange={vi.fn()}
            onRegistrarPagamento={vi.fn().mockResolvedValue({})}
          />,
        );
      });
      await assentar();
    };

    const iniciarAnulacao = async () => {
      await clicar(botao(hospedeiro, "Anular venda"));
      const textarea =
        hospedeiro.querySelector<HTMLTextAreaElement>("textarea");
      expect(textarea).toBeTruthy();
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        setter?.call(textarea, "Erro no lançamento");
        textarea!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await clicar(botao(hospedeiro, "Confirmar anulação"));
    };

    // 1. Inicia anulação de A (fica em voo)
    await renderizar(vendaA);
    await iniciarAnulacao();
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(true);

    // 2. Troca para B, inicia E termina anulação de B enquanto A segue em voo
    await renderizar(vendaB);
    await iniciarAnulacao();
    await act(async () => {
      vooB.resolver({
        data: { order_id: vendaB.id, ja_anulada: false },
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(false);

    // 3. Volta para A enquanto A AINDA está em voo -> Desfazer de A segue travado
    //    e o texto "Venda do balcão não se cancela..." continua oculto
    await renderizar(vendaA);
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(true);
    expect(hospedeiro.textContent).not.toContain(
      "Venda do balcão não se cancela",
    );

    // 4. Encerra A -> Desfazer de A libera
    await act(async () => {
      vooA.resolver({
        data: { order_id: vendaA.id, ja_anulada: false },
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(botao(hospedeiro, "Desfazer")?.disabled).toBe(false);
  });
});

describe("BUG 3 e BUG 4 — aviso de 72 h, Voltar do aparelho e foco em DesfazerRecebimento e OrderDetail", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    instalarArmazemEObservers();
    fromMock.mockImplementation(() => criarBuilderOrderRefunds());
    rpcMock.mockImplementation((nome: string) =>
      nome === "devolucoes_do_pedido"
        ? Promise.resolve({ data: [], error: null })
        : Promise.resolve({ data: null, error: null }),
    );
    globalThis.history.replaceState({ view: "home" }, "", "/");
    globalThis.history.pushState({ view: "admin-orders" }, "", "/admin-orders");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    await act(async () => {
      await esperar(60);
    });
  });

  it("DesfazerRecebimento: avisa sobre cancelamento automático quando visitante pendente passou das 72 h", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T12:00:00.000Z"));
    const { DesfazerRecebimento } = await import(
      "@/components/admin/orders/DesfazerRecebimento"
    );
    const pedido = criarPedido({
      id: "ped-visitante-75h",
      userId: undefined,
      canal: "online",
      status: "pending",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      createdAt: "2026-11-17T09:00:00.000Z", // 75 h atrás
      pagamentoRecebidoEm: "2026-11-17T10:00:00.000Z",
    });

    await act(async () => {
      raiz.render(
        <DesfazerRecebimento
          order={pedido}
          leituraDeDevolucoes={{
            devolucoes: [],
            carregando: false,
            erro: false,
            conferindoReembolsoManual: false,
            recarregar: vi.fn(),
          }}
          aoDesfazer={vi.fn()}
          className="h-11"
        />,
      );
    });

    await clicar(botao(hospedeiro, "Desfazer"));
    const dialogo = document.querySelector('[role="alertdialog"]');
    expect(dialogo?.textContent).toContain(FRASE_VISITANTE_72H);
  });

  it.each([
    [
      "venda de balcão",
      {
        canal: "presencial" as const,
        userId: undefined,
        status: "pending" as const,
        createdAt: "2026-11-10T12:00:00.000Z",
      },
    ],
    [
      "pedido com conta (> 72 h)",
      {
        canal: "online" as const,
        userId: "cliente-1",
        status: "pending" as const,
        createdAt: "2026-11-10T12:00:00.000Z",
      },
    ],
    [
      "visitante já aceito (> 72 h)",
      {
        canal: "online" as const,
        userId: undefined,
        status: "processing" as const,
        createdAt: "2026-11-10T12:00:00.000Z",
      },
    ],
    [
      "visitante pendente < 72 h",
      {
        canal: "online" as const,
        userId: undefined,
        status: "pending" as const,
        createdAt: "2026-11-17T13:00:00.000Z",
      },
    ],
  ])(
    "DesfazerRecebimento: NÃO exibe aviso de 72 h para %s",
    async (_rotulo, sobre) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-20T12:00:00.000Z"));
      const { DesfazerRecebimento } = await import(
        "@/components/admin/orders/DesfazerRecebimento"
      );
      const pedido = criarPedido({
        id: "ped-controle-72h",
        paymentMethod: "cash",
        paymentStatus: "recebido_na_entrega",
        pagamentoRecebidoEm: "2026-11-18T10:00:00.000Z",
        ...sobre,
      });

      await act(async () => {
        raiz.render(
          <DesfazerRecebimento
            order={pedido}
            leituraDeDevolucoes={{
              devolucoes: [],
              carregando: false,
              erro: false,
              conferindoReembolsoManual: false,
              recarregar: vi.fn(),
            }}
            aoDesfazer={vi.fn()}
            className="h-11"
          />,
        );
      });

      await clicar(botao(hospedeiro, "Desfazer"));
      const dialogo = document.querySelector('[role="alertdialog"]');
      expect(dialogo).not.toBeNull();
      expect(dialogo?.textContent).not.toContain(FRASE_VISITANTE_72H);
    },
  );

  it("DesfazerRecebimento: Voltar do aparelho fecha o diálogo sem desfazer e 'Voltar' restaura foco ao botão Desfazer", async () => {
    const { DesfazerRecebimento } = await import(
      "@/components/admin/orders/DesfazerRecebimento"
    );
    const aoDesfazer = vi.fn();
    const pedido = criarPedido({
      id: "ped-voltar-desfazer",
      status: "delivered",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      pagamentoRecebidoEm: "2026-11-20T10:00:00.000Z",
    });

    await act(async () => {
      raiz.render(
        <DesfazerRecebimento
          order={pedido}
          leituraDeDevolucoes={{
            devolucoes: [],
            carregando: false,
            erro: false,
            conferindoReembolsoManual: false,
            recarregar: vi.fn(),
          }}
          aoDesfazer={aoDesfazer}
          className="h-11"
        />,
      );
    });

    // 1. Abrir empurra entrada no histórico e Voltar do aparelho fecha o diálogo
    await clicar(botao(hospedeiro, "Desfazer"));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await act(async () => {
      globalThis.history.back();
      await esperar(60);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(aoDesfazer).not.toHaveBeenCalled();

    // 2. Reabrir e fechar pelo botão "Voltar" devolve foco ao gatilho "Desfazer"
    const gatilho = botao(hospedeiro, "Desfazer");
    await clicar(gatilho);
    await clicar(botao(document.body, "Voltar"));
    await act(async () => {
      await esperar(60);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(gatilho);
    });

    // 3. Na ficha, passar para devolucaoImpeditiva com o diálogo aberto mantém ordem de hooks intacta
    await clicar(gatilho);
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await act(async () => {
      raiz.render(
        <DesfazerRecebimento
          order={pedido}
          leituraDeDevolucoes={{
            devolucoes: [
              {
                id: "dev-1",
                protocolo: "DV-1",
                status: "solicitada",
                tipo: "arrependimento",
                resolucao_desejada: "reembolso",
                metodo_retorno: "envio_proprio",
                valor_itens: 50,
                created_at: "2026-11-20T11:00:00Z",
              },
            ],
            carregando: false,
            erro: false,
            conferindoReembolsoManual: false,
            recarregar: vi.fn(),
          }}
          aoDesfazer={aoDesfazer}
          className="h-11"
        />,
      );
    });
    expect(hospedeiro.textContent).toContain(
      "Este pedido tem devolução; o recebimento não pode ser desfeito.",
    );
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("OrderDetail: Voltar do aparelho fecha pendingAdvance e ficar !active zera pendingAdvance", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const pedido = criarPedido({
      id: "ped-voltar-advance",
      status: "shipping",
      paymentMethod: "cash",
      pagamentoRecebidoEm: null,
    });
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    const onRegistrarPagamento = vi.fn().mockResolvedValue({});

    const renderizar = async (active: boolean) => {
      await act(async () => {
        raiz.render(
          <OrderDetail
            order={pedido}
            active={active}
            onStatusChange={onStatusChange}
            onRegistrarPagamento={onRegistrarPagamento}
          />,
        );
      });
    };

    await renderizar(true);
    await clicar(botaoContendo(hospedeiro, "Avançar"));
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Recebeu os R$");
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    // Voltar do aparelho fecha o diálogo
    await act(async () => {
      globalThis.history.back();
      await esperar(60);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(onStatusChange).not.toHaveBeenCalled();

    // Reabre e desativa a aba (!active) -> zera pendingAdvance; voltar active não reabre
    await clicar(botaoContendo(hospedeiro, "Avançar"));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

    await renderizar(false);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    await renderizar(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("DesfazerRecebimento: transição ao vivo < 72 h -> >= 72 h com diálogo aberto atualiza o aviso via pulso de useAgoraDoPainel", async () => {
    vi.useFakeTimers();
    // 71 h 59 min 30 s após a criação -> ainda abaixo de 72 h ao abrir
    vi.setSystemTime(new Date("2026-11-20T11:59:30.000Z"));
    const { DesfazerRecebimento } = await import(
      "@/components/admin/orders/DesfazerRecebimento"
    );
    const pedido = criarPedido({
      id: "ped-visitante-pulso-72h",
      userId: undefined,
      canal: "online",
      status: "pending",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      createdAt: "2026-11-17T12:00:00.000Z",
      pagamentoRecebidoEm: "2026-11-17T12:30:00.000Z",
    });

    await act(async () => {
      raiz.render(
        <DesfazerRecebimento
          order={pedido}
          leituraDeDevolucoes={{
            devolucoes: [],
            carregando: false,
            erro: false,
            conferindoReembolsoManual: false,
            recarregar: vi.fn(),
          }}
          aoDesfazer={vi.fn()}
          className="h-11"
        />,
      );
    });

    await clicar(botao(hospedeiro, "Desfazer"));
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).not.toContain(FRASE_VISITANTE_72H);

    // 60 s depois -> pulso de useAgoraDoPainel cruza 72 h com o diálogo ainda aberto
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain(FRASE_VISITANTE_72H);
  });

  it("OrderDetail (pendingAdvance) e DesfazerRecebimento: antesDaGuarda=true consome popstate antes da guarda de rascunho no Voltar do aparelho e ao fechar por botão", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const { DesfazerRecebimento } = await import(
      "@/components/admin/orders/DesfazerRecebimento"
    );

    // Simula a entrada E1 da guarda de rascunho (`fichaProtegida`) já no topo
    // e o listener do App registrado ANTES das folhas (como no navegador real).
    globalThis.history.pushState(
      { view: "admin-orders", folhaDePolitica: true },
      "",
      "/admin-orders",
    );
    const backOverride = vi.fn();
    let consumidosAntesDaGuarda = 0;
    const appPopState = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) {
        consumidosAntesDaGuarda += 1;
        return;
      }
      backOverride();
    };
    globalThis.addEventListener("popstate", appPopState, true);

    try {
      // --- 1. OrderDetail (pendingAdvance) ---
      const pedidoAvanco = criarPedido({
        id: "ped-antes-guarda-advance",
        status: "shipping",
        paymentMethod: "cash",
        pagamentoRecebidoEm: null,
      });
      await act(async () => {
        raiz.render(
          <OrderDetail
            order={pedidoAvanco}
            active={true}
            onStatusChange={vi.fn().mockResolvedValue(undefined)}
            onRegistrarPagamento={vi.fn().mockResolvedValue({})}
          />,
        );
      });

      // (a) Voltar do aparelho fecha pendingAdvance ANTES da guarda
      await clicar(botaoContendo(hospedeiro, "Avançar"));
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      await act(async () => {
        globalThis.history.back();
        await esperar(60);
      });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(backOverride).not.toHaveBeenCalled();
      expect(consumidosAntesDaGuarda).toBe(1);

      // (b) Fechar pendingAdvance pela confirmação ("Recebi") devolve E2 ANTES da guarda
      await clicar(botaoContendo(hospedeiro, "Avançar"));
      await clicar(botao(document.body, "Recebi"));
      await act(async () => {
        await esperar(60);
      });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(backOverride).not.toHaveBeenCalled();
      expect(consumidosAntesDaGuarda).toBe(2);

      // --- 2. DesfazerRecebimento ---
      const aoDesfazer = vi.fn();
      const pedidoDesfazer = criarPedido({
        id: "ped-antes-guarda-desfazer",
        status: "delivered",
        paymentMethod: "cash",
        paymentStatus: "recebido_na_entrega",
        pagamentoRecebidoEm: "2026-11-20T10:00:00.000Z",
      });
      await act(async () => {
        raiz.render(
          <DesfazerRecebimento
            order={pedidoDesfazer}
            leituraDeDevolucoes={{
              devolucoes: [],
              carregando: false,
              erro: false,
              conferindoReembolsoManual: false,
              recarregar: vi.fn(),
            }}
            aoDesfazer={aoDesfazer}
            className="h-11"
          />,
        );
      });

      // (c) Voltar do aparelho fecha DesfazerRecebimento ANTES da guarda
      await clicar(botao(hospedeiro, "Desfazer"));
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      await act(async () => {
        globalThis.history.back();
        await esperar(60);
      });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(backOverride).not.toHaveBeenCalled();
      expect(consumidosAntesDaGuarda).toBe(3);

      // (d) Fechar DesfazerRecebimento pelo botão "Voltar" devolve E2 ANTES da guarda
      await clicar(botao(hospedeiro, "Desfazer"));
      await clicar(botao(document.body, "Voltar"));
      await act(async () => {
        await esperar(60);
      });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(backOverride).not.toHaveBeenCalled();
      expect(consumidosAntesDaGuarda).toBe(4);

      // (e) Fechar DesfazerRecebimento por "Desfazer recebimento" devolve E2 ANTES da guarda
      await clicar(botao(hospedeiro, "Desfazer"));
      await clicar(botao(document.body, "Desfazer recebimento"));
      await act(async () => {
        await esperar(60);
      });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(aoDesfazer).toHaveBeenCalledTimes(1);
      expect(backOverride).not.toHaveBeenCalled();
      expect(consumidosAntesDaGuarda).toBe(5);
    } finally {
      globalThis.removeEventListener("popstate", appPopState, true);
    }
  });

  it("DesfazerRecebimento: !active zera abertura sem reabrir nem capturar Voltar em outra aba, e devolucaoImpeditiva false->true->false também zera abertura", async () => {
    const { DesfazerRecebimento } = await import(
      "@/components/admin/orders/DesfazerRecebimento"
    );
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const { AdminOrderCard } = await import(
      "@/components/admin/orders/AdminOrderCard"
    );
    const pedido = criarPedido({
      id: "ped-active-desfazer",
      status: "delivered",
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      pagamentoRecebidoEm: "2026-11-20T10:00:00.000Z",
    });

    const leituraVazia: NonNullable<
      Parameters<typeof DesfazerRecebimento>[0]["leituraDeDevolucoes"]
    > = {
      devolucoes: [],
      carregando: false,
      erro: false,
      conferindoReembolsoManual: false,
      recarregar: vi.fn(),
    };

    const renderizarDesfazer = async (
      active: boolean,
      leitura = leituraVazia,
    ) => {
      await act(async () => {
        raiz.render(
          <DesfazerRecebimento
            order={pedido}
            active={active}
            leituraDeDevolucoes={leitura}
            aoDesfazer={vi.fn()}
            className="h-11"
          />,
        );
      });
    };

    // 1. Abre o diálogo com active=true, troca de aba (outra URL + active=false)
    await renderizarDesfazer(true);
    await clicar(botao(hospedeiro, "Desfazer"));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

    globalThis.history.pushState(
      { view: "admin-products" },
      "",
      "/admin-products",
    );
    await renderizarDesfazer(false);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    // Voltar na outra aba NÃO é capturado por DesfazerRecebimento
    const outraAbaOuviu = vi.fn();
    const ouvirOutraAba = (evento: PopStateEvent) => {
      if (!consumirVoltarDaFolhaAntesDaGuarda(evento)) outraAbaOuviu();
    };
    globalThis.addEventListener("popstate", ouvirOutraAba);
    try {
      await act(async () => {
        globalThis.history.back();
        await esperar(60);
      });
      expect(outraAbaOuviu).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.removeEventListener("popstate", ouvirOutraAba);
    }

    // Voltar para active=true NÃO reabre o diálogo
    await renderizarDesfazer(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    // 2. Oscilação de devolucaoImpeditiva false -> true -> false zera abertura
    await clicar(botao(hospedeiro, "Desfazer"));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

    await renderizarDesfazer(true, {
      ...leituraVazia,
      devolucoes: [
        {
          id: "dev-oscila",
          protocolo: "DV-2",
          status: "solicitada",
          tipo: "arrependimento",
          resolucao_desejada: "reembolso",
          metodo_retorno: "envio_proprio",
          valor_itens: 50,
          created_at: "2026-11-20T11:00:00Z",
        },
      ],
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    await renderizarDesfazer(true, leituraVazia);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    // 3. Propagação de active em OrderDetail -> OrderFinanceCard -> DesfazerRecebimento
    const renderizarFicha = async (active: boolean) => {
      await act(async () => {
        raiz.render(
          <OrderDetail
            order={pedido}
            active={active}
            onStatusChange={vi.fn()}
            onRegistrarPagamento={vi.fn().mockResolvedValue({})}
          />,
        );
      });
      await assentar();
    };
    await renderizarFicha(true);
    await clicar(botao(hospedeiro, "Desfazer"));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await renderizarFicha(false);
    await act(async () => {
      await esperar(60);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await renderizarFicha(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    // 4. Propagação de active em AdminOrderCard -> DesfazerRecebimento
    const renderizarCartao = async (active: boolean) => {
      await act(async () => {
        raiz.render(
          <AdminOrderCard
            order={pedido}
            active={active}
            viewMode="compact"
            onSelect={vi.fn()}
            onWhatsApp={vi.fn()}
            onRegistrarPagamento={vi.fn()}
            registrandoPagamento={false}
          />,
        );
      });
    };
    await renderizarCartao(true);
    await clicar(botao(hospedeiro, "Desfazer"));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await renderizarCartao(false);
    await act(async () => {
      await esperar(60);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await renderizarCartao(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});

describe("BUG 5 — limpeza de timers em OrderDetail e AdminOrdersView", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    instalarArmazemEObservers();
    fromMock.mockImplementation(() => criarBuilderOrderRefunds());
    rpcMock.mockImplementation(() =>
      Promise.resolve({ data: [], error: null }),
    );
    mockOrdersRef.current = [];
    mockPedidosCanceladosRef.current = [];
    writeTextMock.mockReset().mockResolvedValue(undefined);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    await act(async () => {
      await esperar(60);
    });
  });

  it("OrderDetail: troca de pedido ou unmount antes de copiarParaClipboard resolver não dispara toast nem marca 'Copiado'", async () => {
    vi.useFakeTimers();
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const pedA = criarPedido({
      id: "ped-copy-a",
      trackingCode: "BR111111111BR",
    });
    const pedB = criarPedido({
      id: "ped-copy-b",
      trackingCode: "BR222222222BR",
    });

    const copiaEndA = pendente<void>();
    const copiaRastreioA = pendente<void>();
    let chamada = 0;
    writeTextMock.mockImplementation(() => {
      chamada += 1;
      return chamada === 1 ? copiaEndA.promessa : copiaRastreioA.promessa;
    });

    await act(async () => {
      raiz.render(
        <OrderDetail order={pedA} active={true} onStatusChange={vi.fn()} />,
      );
    });

    // Dispara cópia de endereço e rastreio em A (ambas pendentes)
    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Endereço"]',
      ),
    );
    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Código"]',
      ),
    );

    // Troca para B antes de resolverem
    await act(async () => {
      raiz.render(
        <OrderDetail order={pedB} active={true} onStatusChange={vi.fn()} />,
      );
    });

    // Resolvem depois da troca -> nenhum toast nem estado "Copiado" em B
    await act(async () => {
      copiaEndA.resolver();
      copiaRastreioA.resolver();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(toast.success).not.toHaveBeenCalled();
    expect(
      hospedeiro.querySelector('button[title="Copiar Endereço"]')?.textContent,
    ).toContain("Copiar endereço");

    // Agora copia em B e desmonta antes de resolver -> sem toast
    const copiaUnmount = pendente<void>();
    writeTextMock.mockImplementationOnce(() => copiaUnmount.promessa);
    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Endereço"]',
      ),
    );
    act(() => {
      raiz.unmount();
    });
    await act(async () => {
      copiaUnmount.resolver();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(toast.success).not.toHaveBeenCalled();
    // Recria raiz para o afterEach desmontar sem erro
    raiz = createRoot(hospedeiro);
  });

  it("OrderDetail: troca de pedido e !active limpam o timer de 2s e zeram 'Copiado' (endereço e rastreio)", async () => {
    vi.useFakeTimers();
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const pedA = criarPedido({
      id: "ped-timer-a",
      trackingCode: "BR111111111BR",
    });
    const pedB = criarPedido({
      id: "ped-timer-b",
      trackingCode: "BR222222222BR",
    });

    await act(async () => {
      raiz.render(
        <OrderDetail order={pedA} active={true} onStatusChange={vi.fn()} />,
      );
    });

    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Endereço"]',
      ),
    );
    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Código"]',
      ),
    );
    await assentar();
    expect(
      hospedeiro.querySelector('button[title="Copiar Endereço"]')?.textContent,
    ).toContain("Copiado");
    expect(
      hospedeiro.querySelector(
        'button[title="Copiar Código"] svg.text-emerald-400',
      ),
    ).not.toBeNull();

    // Troca para B antes dos 2s -> B já começa limpo (endereço e rastreio)
    await act(async () => {
      raiz.render(
        <OrderDetail order={pedB} active={true} onStatusChange={vi.fn()} />,
      );
    });
    expect(
      hospedeiro.querySelector('button[title="Copiar Endereço"]')?.textContent,
    ).toContain("Copiar endereço");
    expect(
      hospedeiro.querySelector(
        'button[title="Copiar Código"] svg.text-emerald-400',
      ),
    ).toBeNull();

    // Copia em B e fica !active -> ao voltar active antes dos 2s, ambos já zeraram
    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Endereço"]',
      ),
    );
    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Código"]',
      ),
    );
    await assentar();
    expect(
      hospedeiro.querySelector('button[title="Copiar Endereço"]')?.textContent,
    ).toContain("Copiado");
    expect(
      hospedeiro.querySelector(
        'button[title="Copiar Código"] svg.text-emerald-400',
      ),
    ).not.toBeNull();

    await act(async () => {
      raiz.render(
        <OrderDetail order={pedB} active={false} onStatusChange={vi.fn()} />,
      );
    });
    await act(async () => {
      raiz.render(
        <OrderDetail order={pedB} active={true} onStatusChange={vi.fn()} />,
      );
    });
    expect(
      hospedeiro.querySelector('button[title="Copiar Endereço"]')?.textContent,
    ).toContain("Copiar endereço");
    expect(
      hospedeiro.querySelector(
        'button[title="Copiar Código"] svg.text-emerald-400',
      ),
    ).toBeNull();
  });

  it("OrderDetail: ficar !active antes de copiarParaClipboard resolver não dispara toast nem marca 'Copiado'", async () => {
    vi.useFakeTimers();
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const ped = criarPedido({
      id: "ped-copy-inativo",
      trackingCode: "BR333333333BR",
    });

    const copiaEnd = pendente<void>();
    const copiaRastreio = pendente<void>();
    let chamada = 0;
    writeTextMock.mockImplementation(() => {
      chamada += 1;
      return chamada === 1 ? copiaEnd.promessa : copiaRastreio.promessa;
    });

    await act(async () => {
      raiz.render(
        <OrderDetail order={ped} active={true} onStatusChange={vi.fn()} />,
      );
    });

    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Endereço"]',
      ),
    );
    await clicar(
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar Código"]',
      ),
    );

    // Aba fica inativa ANTES de copiarParaClipboard resolver
    await act(async () => {
      raiz.render(
        <OrderDetail order={ped} active={false} onStatusChange={vi.fn()} />,
      );
    });

    await act(async () => {
      copiaEnd.resolver();
      copiaRastreio.resolver();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();

    await act(async () => {
      raiz.render(
        <OrderDetail order={ped} active={true} onStatusChange={vi.fn()} />,
      );
    });
    expect(
      hospedeiro.querySelector('button[title="Copiar Endereço"]')?.textContent,
    ).toContain("Copiar endereço");
    expect(
      hospedeiro.querySelector(
        'button[title="Copiar Código"] svg.text-emerald-400',
      ),
    ).toBeNull();
  });

  it("AdminOrdersView: ficar !active ou desmontar cancela o timer de scroll de 'Ver pedidos' (e ativo rola normalmente)", async () => {
    vi.useFakeTimers();
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });

    mockPagoECanceladoRef.current = 1;
    mockPedidosCanceladosRef.current = [
      criarPedido({
        id: "ped-scroll-1",
        status: "cancelled",
        paymentMethod: "online",
        paymentStatus: "pago",
      }),
    ];

    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");

    // 1. Clica "Ver pedidos" e imediatamente troca para active={false} -> scroll NÃO dispara
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-testid="alertas-cancelados-alavanca"]',
      ),
    );
    await clicar(botao(hospedeiro, "Ver pedidos"));
    scrollIntoView.mockClear();
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={false} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(scrollIntoView).not.toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });

    // 2. Reativa, clica "Ver pedidos" e desmonta antes do timer -> scroll NÃO dispara
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-testid="alertas-cancelados-alavanca"]',
      ),
    );
    await clicar(botao(hospedeiro, "Ver pedidos"));
    scrollIntoView.mockClear();
    act(() => {
      raiz.unmount();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(scrollIntoView).not.toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });

    // 3. Controle: permanecendo ativo e montado -> scrollIntoView dispara
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-testid="alertas-cancelados-alavanca"]',
      ),
    );
    await clicar(botao(hospedeiro, "Ver pedidos"));
    scrollIntoView.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });
    mockPagoECanceladoRef.current = 0;
  });
});
