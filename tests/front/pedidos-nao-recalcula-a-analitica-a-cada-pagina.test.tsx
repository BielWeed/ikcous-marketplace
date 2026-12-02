// @vitest-environment jsdom
//
// A tela Pedidos chamava `get_admin_analytics_v2` (janela de 3650 dias, a RPC
// mais pesada da loja) a cada troca de página, filtro, busca, avanço de status
// e evento ao vivo — para usar só 2 números dela: "Finalizados"
// (`deliveredTotal`) e o aviso de pago-e-cancelado (`paidOnCancelled`). Numa
// loja com ~50 mil pedidos isso podia passar do corte de 8 s e o cartão virava
// "—". Agora os dois saem de contagens só de cabeçalho (`head: true`) em
// `marketplace_orders`, como os outros quatro números do topo, e a RPC não é
// mais chamada ali. Os critérios são os do corpo vivo da RPC (migration
// 20261683000000, bloco "6. Dinheiro reconhecido"):
//   - deliveredTotal   = status = 'delivered'
//   - paidOnCancelled  = payment_status IN ('pago','pago_apos_expirar',
//                        'recebido_na_entrega') AND status = 'cancelled'
// ambos SEM janela de datas: o número novo é igual ao antigo para a mesma loja.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FINALIZADOS = 7;
const PAGO_E_CANCELADO = 2;
const PAGAMENTOS_COM_DINHEIRO = [
  "pago",
  "pago_apos_expirar",
  "recebido_na_entrega",
];

/** As consultas que o dublê respondeu, com a cadeia de filtros de cada uma. */
let cadeias: string[][] = [];
let finalizadosFalham = false;
let pagoECanceladoFalha = false;

const CADEIA_FINALIZADOS = [
  "from:marketplace_orders",
  "select:exact:true",
  "eq:status:delivered",
];
const ehDosFinalizados = (cadeia: string[]) =>
  cadeia.join("|") === CADEIA_FINALIZADOS.join("|");
const ehDoPagoECancelado = (cadeia: string[]) =>
  cadeia.includes(`in:payment_status:${PAGAMENTOS_COM_DINHEIRO.join(",")}`) &&
  cadeia.includes("eq:status:cancelled");

function criarBuilder(tabela: string) {
  const cadeia: string[] = [`from:${tabela}`];
  cadeias.push(cadeia);
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(
    (_colunas: string, opcoes?: { count?: string; head?: boolean }) => {
      cadeia.push(`select:${opcoes?.count ?? ""}:${String(opcoes?.head)}`);
      return builder;
    },
  );
  builder.in = vi.fn((coluna: string, valores: readonly string[]) => {
    cadeia.push(`in:${coluna}:${valores.join(",")}`);
    return builder;
  });
  builder.eq = vi.fn((coluna: string, valor: string) => {
    cadeia.push(`eq:${coluna}:${valor}`);
    return builder;
  });
  builder.or = vi.fn((filtro: string) => {
    cadeia.push(`or:${filtro}`);
    return builder;
  });
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase — mesmo padrão de pedidos-numeros-do-topo.
  builder.then = (resolve: unknown, reject?: unknown) => {
    let resposta: { count: number | null; error: unknown };
    if (ehDosFinalizados(cadeia)) {
      resposta = finalizadosFalham
        ? { count: null, error: { message: "caiu" } }
        : { count: FINALIZADOS, error: null };
    } else if (ehDoPagoECancelado(cadeia)) {
      resposta = pagoECanceladoFalha
        ? { count: null, error: { message: "caiu" } }
        : { count: PAGO_E_CANCELADO, error: null };
    } else {
      resposta = { count: 4, error: null };
    }
    return Promise.resolve(resposta).then(resolve as never, reject as never);
  };
  return builder;
}

const { rpcEspiao } = vi.hoisted(() => ({ rpcEspiao: vi.fn() }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcEspiao,
    from: vi.fn((tabela: string) => criarBuilder(tabela)),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

const { loadOrdersEspiao, fetchExecutiveSummary } = vi.hoisted(() => ({
  loadOrdersEspiao: vi.fn(),
  fetchExecutiveSummary: vi.fn(),
}));
let eventoDeTempoReal: ((payload: unknown) => void) | null = null;
// Identidades estáveis, como no hook real.
const SEM_PEDIDOS: never[] = [];

vi.mock("@/hooks/useOrders", () => ({
  useOrders: (
    _ativo: boolean,
    _admin: boolean,
    opcoes?: { onRealtimeEvent?: (payload: unknown) => void },
  ) => {
    eventoDeTempoReal = opcoes?.onRealtimeEvent ?? null;
    return {
      orders: SEM_PEDIDOS,
      loadOrders: loadOrdersEspiao,
      updateOrderStatus: vi.fn(),
      totalOrders: 0,
      isLoaded: true,
      loading: false,
    };
  },
}));

// A tela não pode mais pedir o resumo: o espião fica aqui para provar isso.
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    error: null,
    fetchExecutiveSummary,
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 2000, passoMs = 20 } = {},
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

describe("AdminOrdersView — Finalizados e pago-e-cancelado sem a RPC analítica", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    cadeias = [];
    finalizadosFalham = false;
    pagoECanceladoFalha = false;
    eventoDeTempoReal = null;
    loadOrdersEspiao.mockClear();
    fetchExecutiveSummary.mockClear();
    rpcEspiao.mockReset();
    rpcEspiao.mockResolvedValue({ data: null, error: null });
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
    Element.prototype.scrollIntoView =
      vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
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

  async function montar() {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
  }

  /** O valor (h3) do cartão cujo rótulo é exatamente `rotulo`. */
  function valorDoCartao(rotulo: string): string | null {
    const p = Array.from(hospedeiro.querySelectorAll("p")).find(
      (el) => el.textContent === rotulo,
    );
    return (
      p?.parentElement?.parentElement?.querySelector("h3")?.textContent ?? null
    );
  }

  const alavanca = () =>
    hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="alertas-cancelados-alavanca"]',
    );

  /** Deixa passar o carregamento da lista (`loadAllData`, ~320 ms). */
  const deixarALista = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });

  const chamouAAnalitica = () =>
    fetchExecutiveSummary.mock.calls.length > 0 ||
    rpcEspiao.mock.calls.some(([nome]) => nome === "get_admin_analytics_v2");

  it("'Finalizados' vem de uma contagem de cabeçalho com status = 'delivered' (sem janela de datas)", async () => {
    await montar();
    await esperarAte(
      () => valorDoCartao("Finalizados") === String(FINALIZADOS),
    );

    expect(valorDoCartao("Finalizados")).toBe(String(FINALIZADOS));
    expect(cadeias.filter(ehDosFinalizados).length).toBeGreaterThan(0);
  });

  it("o aviso de pago-e-cancelado vem de uma contagem com as 3 formas de pagamento recebido + status = 'cancelled'", async () => {
    await montar();
    await esperarAte(() => alavanca() !== null);

    expect(alavanca()?.getAttribute("aria-label")).toContain(
      `${PAGO_E_CANCELADO} pedidos receberam pagamento e estão cancelados`,
    );
    const doAviso = cadeias.filter(ehDoPagoECancelado);
    expect(doAviso.length).toBeGreaterThan(0);
    for (const cadeia of doAviso) {
      expect(cadeia).toEqual([
        "from:marketplace_orders",
        "select:exact:true",
        `in:payment_status:${PAGAMENTOS_COM_DINHEIRO.join(",")}`,
        "eq:status:cancelled",
      ]);
    }
  });

  it("montar, trocar o filtro de status e receber evento ao vivo NÃO chamam get_admin_analytics_v2", async () => {
    await montar();
    await esperarAte(
      () => valorDoCartao("Finalizados") === String(FINALIZADOS),
    );
    await deixarALista();
    const listasAntes = loadOrdersEspiao.mock.calls.length;

    const abrir = Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.getAttribute("aria-label")?.startsWith("Status do pedido"),
    );
    expect(abrir).toBeTruthy();
    await act(async () => {
      abrir!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const chip = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Em Trânsito",
    );
    expect(chip).toBeTruthy();
    await act(async () => {
      chip!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await deixarALista();
    // A lista recarregou (é o que antes puxava a RPC junto)...
    expect(loadOrdersEspiao.mock.calls.length).toBeGreaterThan(listasAntes);

    await act(async () => {
      eventoDeTempoReal!({
        eventType: "UPDATE",
        new: { id: "p1", status: "pending" },
        old: { id: "p1", status: "pending" },
      });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2300));
    });

    // ...e a RPC pesada não foi chamada em nenhum momento.
    expect(chamouAAnalitica()).toBe(false);
  });

  it("contagem de 'Finalizados' que falha mostra '—', nunca '0'", async () => {
    finalizadosFalham = true;
    await montar();
    await esperarAte(() => cadeias.some(ehDosFinalizados));
    await deixarALista();

    expect(valorDoCartao("Finalizados")).toBe("—");
    expect(valorDoCartao("Finalizados")).not.toBe("0");
  });

  it("contagem de pago-e-cancelado que falha avisa que não conferiu — nunca finge '0'", async () => {
    pagoECanceladoFalha = true;
    await montar();
    await esperarAte(() => alavanca() !== null);

    expect(alavanca()?.getAttribute("aria-label") ?? "").toContain(
      "Não foi possível conferir os alertas",
    );
  });
});
