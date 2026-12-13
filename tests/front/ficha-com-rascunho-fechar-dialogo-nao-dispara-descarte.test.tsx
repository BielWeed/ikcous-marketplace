// @vitest-environment jsdom
//
// Achado 6 — Na ficha com anotação/rastreio não salvo (`fichaProtegida`),
// fechar qualquer diálogo interno ("Cancelar pedido", "Marcar como recebido"
// ou "Devolver R$ X") pelo Voltar do celular ou pelos botões do diálogo
// disparava por engano "Descartar o que você digitou?".
//
// O ouvinte `appPopState` é registrado em captura ANTES da montagem da tela
// (mesma ordem do navegador real em App.tsx: primeiro
// `consumirVoltarDaFolhaAntesDaGuarda`, depois `backOverride`).
import type { LinhaEstornoDoPedido } from "@/hooks/useEstornosDoPedido";
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import type { Order } from "@/types";
import { avancarGeracaoDosCachesDeAdmin } from "@/utils/admin-cache-generation";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { linhaBancoRef, registrarPagamentoMock } = vi.hoisted(() => ({
  linhaBancoRef: { current: null as Record<string, unknown> | null },
  registrarPagamentoMock: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/hooks/useDevolucoesAdmin", () => ({
  useDevolucoesAbertas: () => ({ abertas: 0 }),
}));

vi.mock("@/hooks/useOrders", async () => {
  const real =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ErroPedidoMudou: real.ErroPedidoMudou,
    useOrders: () => ({
      orders: [] as Order[],
      loadOrders: vi.fn(),
      updateOrderStatus: vi.fn().mockResolvedValue(undefined),
      registrarPagamentoRecebido: (...args: unknown[]) =>
        registrarPagamentoMock(...args),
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

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.abortSignal = () => b;
      b.eq = () => b;
      b.single = () =>
        Promise.resolve({ data: linhaBancoRef.current, error: null });
      b.maybeSingle = () => Promise.resolve({ data: null, error: null });
      return b;
    },
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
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

const PEDIDO_ID = "pedido-rascunho-dialogos-6";
const URL_DA_FICHA = `/admin-orders?id=${PEDIDO_ID}`;
const PERGUNTA_DESCARTE = "Descartar o que você digitou?";

function criarLinha(extra: Record<string, unknown> = {}) {
  return {
    id: PEDIDO_ID,
    status: "processing",
    payment_status: null,
    payment_method: "cash",
    total: 100,
    subtotal: 100,
    shipping: 0,
    discount: 0,
    customer_name: "Cliente Teste",
    customer_data: { whatsapp: "34999999999" },
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
    items: [],
    address: null,
    cancelled_after_shipping: false,
    ...extra,
  };
}

const normal = (t: string | null | undefined) =>
  (t ?? "").replace(/\s+/g, " ").trim();

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));

describe("Achado 6 — fechar diálogo interno com rascunho na ficha não abre 'Descartar o que você digitou?'", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let desvio: (() => void) | null = null;
  let appPopState: ((evento: PopStateEvent) => void) | null = null;

  const onSetBackOverride = (
    valor: (() => void) | null | ((atual: (() => void) | null) => () => void),
  ) => {
    desvio =
      typeof valor === "function"
        ? (valor as (atual: (() => void) | null) => () => void)(desvio)
        : valor;
  };

  beforeEach(() => {
    // Cada teste é uma sessão nova: o rascunho guardado não passa adiante.
    avancarGeracaoDosCachesDeAdmin();
    vi.clearAllMocks();
    registrarPagamentoMock.mockClear();
    linhaBancoRef.current = criarLinha();
    desvio = null;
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

    globalThis.history.replaceState(
      { view: "admin-orders" },
      "",
      "/admin-orders",
    );
    globalThis.history.pushState(
      { view: "admin-orders", id: PEDIDO_ID, from: "admin-orders" },
      "",
      URL_DA_FICHA,
    );

    // Simula App.tsx no navegador real (listener registrado ANTES das folhas).
    appPopState = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      desvio?.();
    };
    globalThis.addEventListener("popstate", appPopState, true);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    if (appPopState) {
      globalThis.removeEventListener("popstate", appPopState, true);
      appPopState = null;
    }
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  async function assentar(voltas = 6) {
    for (let i = 0; i < voltas; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  async function abrirFichaComRascunho() {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(
        <AdminOrdersView
          onNavigate={vi.fn()}
          active={true}
          selectedOrderId={PEDIDO_ID}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await assentar();

    const botaoAnotacao = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => /Adicionar anotação|Editar notas/.test(b.textContent ?? ""));
    expect(botaoAnotacao).toBeDefined();
    await act(async () => {
      botaoAnotacao?.click();
    });
    await assentar();

    const campo =
      hospedeiro.querySelector<HTMLTextAreaElement>("#notes-textarea");
    expect(campo).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, "entregar no portão lateral");
      campo?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await assentar();
    expect(desvio).toBeTypeOf("function");
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
  }

  const descarteAberto = () =>
    document.querySelector('[data-testid="descartar-rascunho-da-ficha"]') !==
    null;

  const textoAnotacao = () =>
    hospedeiro.querySelector<HTMLTextAreaElement>("#notes-textarea")?.value;

  const botao = (texto: string, onde: ParentNode = document.body) =>
    Array.from(onde.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) =>
        normal(b.textContent) === texto ||
        b.getAttribute("aria-label") === texto ||
        b.getAttribute("title") === texto,
    );

  async function voltarDoAparelho() {
    await act(async () => {
      globalThis.history.back();
      await esperar(80);
    });
    await assentar();
  }

  it("Cancelar pedido: fechar pelo Voltar do celular ou pelo botão 'Voltar' mantém rascunho sem abrir descarte", async () => {
    await abrirFichaComRascunho();

    // 1. Fechar pelo Voltar do celular
    await act(async () => {
      botao("Cancelar pedido", hospedeiro)?.click();
    });
    await assentar();
    expect(
      document.querySelector('[data-testid="confirmar-acao"]'),
    ).not.toBeNull();

    await voltarDoAparelho();
    expect(document.querySelector('[data-testid="confirmar-acao"]')).toBeNull();
    expect(descarteAberto()).toBe(false);
    expect(textoAnotacao()).toBe("entregar no portão lateral");

    // 2. Fechar pelo botão "Voltar" do diálogo (dispara history.back() no cleanup)
    await act(async () => {
      botao("Cancelar pedido", hospedeiro)?.click();
    });
    await assentar();
    const janela = document.querySelector<HTMLElement>(
      '[data-testid="confirmar-acao"]',
    );
    await act(async () => {
      botao("Voltar", janela!)?.click();
      await esperar(80);
    });
    await assentar();
    expect(document.querySelector('[data-testid="confirmar-acao"]')).toBeNull();
    expect(descarteAberto()).toBe(false);
    expect(textoAnotacao()).toBe("entregar no portão lateral");

    // Controle: o Voltar seguinte na ficha ainda pergunta sobre o rascunho.
    await voltarDoAparelho();
    expect(descarteAberto()).toBe(true);
    expect(
      normal(
        document.querySelector('[data-testid="descartar-rascunho-da-ficha"]')
          ?.textContent,
      ),
    ).toContain(PERGUNTA_DESCARTE);
  });

  it("ConfirmarRecebimento: fechar pelo Voltar do celular, 'Ainda não' ou 'Recebi' não abre descarte", async () => {
    await abrirFichaComRascunho();

    // 1. Voltar do celular
    await act(async () => {
      botao("Marcar como recebido", hospedeiro)?.click();
    });
    await assentar();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    await voltarDoAparelho();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(descarteAberto()).toBe(false);
    expect(textoAnotacao()).toBe("entregar no portão lateral");

    // 2. Botão "Ainda não"
    await act(async () => {
      botao("Marcar como recebido", hospedeiro)?.click();
    });
    await assentar();
    await act(async () => {
      botao("Ainda não")?.click();
      await esperar(80);
    });
    await assentar();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(descarteAberto()).toBe(false);
    expect(textoAnotacao()).toBe("entregar no portão lateral");

    // 3. Botão "Recebi"
    await act(async () => {
      botao("Marcar como recebido", hospedeiro)?.click();
    });
    await assentar();
    await act(async () => {
      botao("Recebi")?.click();
      await esperar(80);
    });
    await assentar();
    expect(registrarPagamentoMock).toHaveBeenCalledWith(PEDIDO_ID, true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(descarteAberto()).toBe(false);
    expect(textoAnotacao()).toBe("entregar no portão lateral");
  });

  it("EstornoCard: fechar confirmação de 'Devolver R$ 100,00' pelo Voltar ou pelo botão não abre descarte", async () => {
    linhaBancoRef.current = criarLinha({
      status: "cancelled",
      payment_method: "online",
      payment_status: "pago",
    });
    await abrirFichaComRascunho();

    const botaoDevolver = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => normal(b.textContent).includes("Devolver R$ 100,00"));
    expect(botaoDevolver).toBeDefined();

    // 1. Voltar do celular
    await act(async () => {
      botaoDevolver?.click();
    });
    await assentar();
    expect(
      document.querySelector('[data-testid="confirmar-acao"]'),
    ).not.toBeNull();

    await voltarDoAparelho();
    expect(document.querySelector('[data-testid="confirmar-acao"]')).toBeNull();
    expect(descarteAberto()).toBe(false);
    expect(textoAnotacao()).toBe("entregar no portão lateral");

    // 2. Botão "Voltar" da janela
    await act(async () => {
      botaoDevolver?.click();
    });
    await assentar();
    const janela = document.querySelector<HTMLElement>(
      '[data-testid="confirmar-acao"]',
    );
    await act(async () => {
      botao("Voltar", janela!)?.click();
      await esperar(80);
    });
    await assentar();
    expect(document.querySelector('[data-testid="confirmar-acao"]')).toBeNull();
    expect(descarteAberto()).toBe(false);
    expect(textoAnotacao()).toBe("entregar no portão lateral");
  });
});
