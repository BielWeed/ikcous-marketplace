// @vitest-environment jsdom
//
// Dois defeitos na tela de Pedidos do admin:
//
// (Desde 02/12/2026 os dois números saem de contagens só de cabeçalho em
// `marketplace_orders` — `useNumerosDosPedidos` —, e não mais da RPC
// `get_admin_analytics_v2`; o dublê abaixo responde cada contagem pela cadeia
// de filtros que a consulta montou. A prova de que a RPC não é mais chamada
// está em pedidos-nao-recalcula-a-analitica-a-cada-pagina.test.tsx.)
//
// 1. O cartão "Total Concluído" usava `analyticsStats.month.count` — a
//    contagem de TODOS os pedidos não cancelados dos últimos 30 dias,
//    inclusive os que nunca saíram de "Novo Pedido". O filtro "Finalizado",
//    a poucos centímetros do cartão, devolve um número diferente. Prova:
//    com 6 pedidos não cancelados no mês e 3 entregues, o cartão mostra 3. (Onda F,
//    F3: o cartão se chama "Finalizados", o nome do chip de status; a
//    fonte é a contagem de entregues.)
// 2. Pedido pago depois de cancelado (`payment_status='pago_apos_expirar'`
//    + `status='cancelled'`) não tinha nenhum aviso fixo na tela — só uma
//    etiqueta no cartão da lista, que rola para fora de vista conforme
//    chegam pedidos novos. Prova: com 1 pedido pago e cancelado, aparece um aviso
//    fixo com o texto certo e um botão que filtra a lista para esses
//    pedidos (grava em localStorage, já que é isso que `useLocalStorage`
//    faz de fato).
//
// Segue o mesmo padrão de mock de admin-orders-payment-filter.test.tsx:
// `@/lib/supabase` mocado porque AdminOrdersView.tsx importa `supabase` no
// topo (usado no fetch de pedido avulso por deep link) — sem o mock, só
// IMPORTAR o módulo já dispara a leitura de env vars que não existem aqui.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// O que cada contagem do topo "devolve": `undefined` = a consulta falha.
let mockDelivered: number | undefined = undefined;
let mockPaidOnCancelled: number | undefined = undefined;
/** Cadeias de filtro de cada consulta feita (para contar as releituras). */
let cadeias: string[][] = [];
const PAGAMENTOS_COM_DINHEIRO = "pago,pago_apos_expirar,recebido_na_entrega";
const ehDoPagoECancelado = (cadeia: string[]) =>
  cadeia.includes(`in:payment_status:${PAGAMENTOS_COM_DINHEIRO}`) &&
  cadeia.includes("eq:status:cancelled");

function criarBuilder() {
  const cadeia: string[] = [];
  cadeias.push(cadeia);
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.in = vi.fn((coluna: string, valores: readonly string[]) => {
    cadeia.push(`in:${coluna}:${valores.join(",")}`);
    return builder;
  });
  builder.eq = vi.fn((coluna: string, valor: string) => {
    cadeia.push(`eq:${coluna}:${valor}`);
    return builder;
  });
  builder.or = vi.fn(() => builder);
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase — mesmo padrão de pedidos-numeros-do-topo.
  builder.then = (resolve: unknown, reject?: unknown) => {
    const valor = ehDoPagoECancelado(cadeia)
      ? mockPaidOnCancelled
      : cadeia.join("|") === "eq:status:delivered"
        ? mockDelivered
        : 0;
    return Promise.resolve(
      valor === undefined
        ? { count: null, error: { message: "caiu" } }
        : { count: valor, error: null },
    ).then(resolve as never, reject as never);
  };
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(() => criarBuilder()),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

// A-3 (laudo varredura 01/09): AdminOrdersView passou a ler o nome da loja
// (config.storeName) para o recibo impresso — mock mínimo do contexto, mesmo
// padrão de admin-coupons-view-expirado.test.tsx. Sem ele o useStore lança
// 'must be used within a StoreProvider' em toda montagem da view.
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));

let mockOrders: Order[] = [];
let mockPedidosCancelados: Order[] = [];
let mockTotalOrders = 0;

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: mockOrders,
    pedidosCancelados: mockPedidosCancelados,
    loadOrders: vi.fn(),
    updateOrderStatus: vi.fn(),
    totalOrders: mockTotalOrders,
    isLoaded: true,
    loading: false,
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos outros testes de componente deste projeto.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// embla-carousel-react (usado pelo AdminKpiCarousel) usa ResizeObserver e
// IntersectionObserver internamente — ausentes no jsdom deste projeto.
// Mesmo padrão de premium-offers-gate-avaliacoes.test.tsx.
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

/** Espera até `condicao()` ficar verdadeira, testando a cada `passoMs` em
 * vez de dormir um tempo fixo — mesmo helper de
 * checkout-summary-bar.test.tsx, sem `@testing-library/react` (não
 * instalado neste projeto). */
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

describe("AdminOrdersView — Finalizados e aviso de pago após cancelado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    // jsdom deste ambiente não traz localStorage utilizável, mesmo dublê em
    // Map usado em admin-orders-payment-filter.test.tsx.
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
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    // AdminKpiCarousel usa embla-carousel-react, que chama
    // `window.matchMedia` direto no mount — o jsdom deste projeto não
    // implementa isso, e sem o stub o carrossel quebra silenciosamente
    // dentro do LocalErrorBoundary (mesmo achado documentado em
    // strategic-intelligence-error-banner.test.tsx para useMediaQuery).
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    // O botão "Ver pedidos" da pílula de alertas (02/09) rola até a lista
    // depois do clique — API que o jsdom deste projeto não implementa.
    // Sem o stub, o `setTimeout` do clique explode como unhandled error
    // FORA do teste (o assert passa; o erro vem depois). Mesmo padrão dos
    // stubs de ResizeObserver/matchMedia acima.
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
    mockOrders = [];
    mockPedidosCancelados = [];
    mockTotalOrders = 0;
    mockDelivered = undefined;
    mockPaidOnCancelled = undefined;
    cadeias = [];
  });

  /** Monta a tela e espera as contagens do topo (consultas de cabeçalho) chegarem. */
  async function montar() {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
  }

  it("cartão 'Finalizados' mostra as entregues (status='delivered'), não os 6 pedidos não cancelados do mês", async () => {
    mockDelivered = 3;
    mockPaidOnCancelled = 0;

    await montar();

    const rotulo = Array.from(hospedeiro.querySelectorAll("p")).find(
      (p) => p.textContent === "Finalizados",
    );
    expect(rotulo).toBeTruthy();
    const cartao = rotulo!.parentElement!.parentElement!;
    const valor = cartao.querySelector("h3")?.textContent;

    expect(valor).toBe("3");
    expect(valor).not.toBe("6");
  });

  it("contagem de entregues que falha, cartão mostra travessão — e não 0 (achado 3)", async () => {
    // `0` tem forma de fato: parece "zero entregues" quando na verdade é
    // "o dado não chegou". O traço é o único sinal visível de que a consulta
    // falhou (rede, permissão).
    mockDelivered = undefined;
    mockPaidOnCancelled = 0;

    await montar();

    const rotulo = Array.from(hospedeiro.querySelectorAll("p")).find(
      (p) => p.textContent === "Finalizados",
    );
    const cartao = rotulo!.parentElement!.parentElement!;
    expect(cartao.querySelector("h3")?.textContent).toBe("—");
    expect(cartao.querySelector("h3")?.textContent).not.toBe("0");
  });

  async function montarComAlerta() {
    await montar();
  }

  const alavancaDeAlertas = () =>
    hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="alertas-cancelados-alavanca"]',
    );

  it("sem contagem e com erro, abre o aviso e permite buscar o número novamente", async () => {
    mockPaidOnCancelled = undefined;
    await montarComAlerta();

    const aviso = "Não foi possível conferir os alertas";
    const alavanca = alavancaDeAlertas();
    expect(alavanca?.getAttribute("aria-label") ?? "").toContain(aviso);
    expect(
      alavanca?.querySelector('[data-testid="alertas-cancelados-badge"]')
        ?.textContent,
    ).toBe("!");
    await act(async () => alavanca?.click());
    const painel = hospedeiro.querySelector("#alertas-cancelados-conteudo");
    expect(painel?.textContent).toContain(aviso);

    const tentar = [...(painel?.querySelectorAll("button") ?? [])].find(
      (botao) => botao.textContent?.trim() === "Tentar de novo",
    );
    expect(tentar).toBeDefined();
    // "Tentar de novo" refaz a contagem de pago-e-cancelado agora, e com ela
    // respondendo 0 o aviso some.
    const consultasAntes = cadeias.filter(ehDoPagoECancelado).length;
    mockPaidOnCancelled = 0;
    await act(async () => tentar?.click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    expect(cadeias.filter(ehDoPagoECancelado).length).toBeGreaterThan(
      consultasAntes,
    );
    expect(alavancaDeAlertas()).toBeNull();
  });

  it("mantém a mercadoria esperando retorno encontrada na consulta separada", async () => {
    mockPaidOnCancelled = undefined;
    mockPedidosCancelados = [
      {
        id: "pedido-produto-voltando",
        customer: { name: "Cliente de teste", whatsapp: "" },
        items: [],
        subtotal: 100,
        shipping: 0,
        discount: 0,
        total: 100,
        paymentMethod: "pix",
        status: "cancelled",
        paymentStatus: "aguardando",
        createdAt: "2026-11-20T09:30:00Z",
        updatedAt: "2026-11-20T09:30:00Z",
        cancelledAfterShipping: true,
      },
    ];
    await montarComAlerta();

    expect(
      alavancaDeAlertas()?.querySelector(
        '[data-testid="alertas-cancelados-badge"]',
      )?.textContent,
    ).toBe("1");
    await act(async () => alavancaDeAlertas()?.click());
    const painel = hospedeiro.querySelector("#alertas-cancelados-conteudo");
    expect(painel?.textContent).toContain("Esperando o produto voltar (1)");
    expect(painel?.textContent).toContain(
      "Não foi possível conferir os alertas",
    );
  });

  it("preserva o número conhecido mesmo quando a releitura falha", async () => {
    mockPaidOnCancelled = 1;
    await montarComAlerta();
    // A releitura (volta do app para a frente) falha: o número conhecido fica.
    mockPaidOnCancelled = undefined;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((resolve) => setTimeout(resolve, 1300));
    });

    expect(alavancaDeAlertas()?.getAttribute("aria-label")).toContain(
      "1 pedido recebeu pagamento e está cancelado",
    );
    await act(async () => alavancaDeAlertas()?.click());
    expect(
      hospedeiro.querySelector("#alertas-cancelados-conteudo")?.textContent,
    ).not.toContain("Não foi possível conferir os alertas");
  });

  it("sem pedidos pagos após cancelado, nenhum aviso aparece", async () => {
    mockDelivered = 3;
    mockPaidOnCancelled = 0;

    await montar();

    expect(hospedeiro.textContent).not.toContain(
      "recebeu pagamento e está cancelado",
    );
    expect(hospedeiro.textContent).not.toContain(
      "receberam pagamento e estão cancelados",
    );
  });

  it("com 1 pedido pago após cancelado: aviso singular, e o botão leva para cancelados sem nenhum filtro restante (achados 1 e 2)", async () => {
    mockDelivered = 3;
    mockPaidOnCancelled = 1;
    // Uso anterior deixou busca e período no localStorage — o botão "Ver
    // pedidos" tem que limpar os dois, senão a lista de cancelados vem
    // filtrada por "maria" e aparece vazia (achado 2).
    window.localStorage.setItem(
      "admin_orders_search_query",
      JSON.stringify("maria"),
    );
    window.localStorage.setItem(
      "admin_orders_date_range",
      JSON.stringify({ start: "2026-08-01", end: "2026-08-10" }),
    );

    await montar();

    // O título conta o fato que vale nas duas portas do contrato ampliado
    // da migration (pago+cancelled OU pago_apos_expirar+cancelled) — não
    // só "pago depois de cancelado", que é falso para a primeira porta.
    // (Desde a pílula colapsável do pedido do Gabriel de 02/09, o título
    // vive na ALAVANA fechada; desde o BOTÃO compacto do mesmo dia à tarde,
    // fechado ele mora no aria-label — a frase visível desce no dropdown,
    // ver admin-orders-alertas-compactos.test.tsx.)
    const alavanca = hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="alertas-cancelados-alavanca"]',
    );
    expect(alavanca).toBeTruthy();
    expect(alavanca!.getAttribute("aria-label")).toContain(
      "1 pedido recebeu pagamento e está cancelado",
    );
    await act(async () => {
      alavanca!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(hospedeiro.textContent).toContain(
      "O dinheiro entrou e o pedido está cancelado",
    );
    // Achado 4: não promete estorno que nenhuma tela do admin registra.
    expect(hospedeiro.textContent).not.toContain(
      "Ou você entrega, ou devolve o valor",
    );
    expect(hospedeiro.textContent).toContain("Mercado Pago");

    const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Ver pedidos",
    );
    expect(botao).toBeTruthy();

    await act(async () => {
      botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Achado 1: o botão leva para os cancelados (o destino que dá pra
    // cumprir para as duas portas), não mais para o filtro estreito antigo.
    //
    // A chave é `admin_orders_filter_v2` desde que "Em Aberto" virou o padrão
    // da tela: a chave antiga (`admin_orders_filter`) foi aposentada de
    // propósito, para que quem já tivesse "Todos Ativos" salvo não ficasse
    // presa nele e visse a correção. O comportamento aqui não mudou — o botão
    // continua levando aos cancelados; só o nome da gaveta mudou.
    expect(window.localStorage.getItem("admin_orders_filter_v2")).toBe(
      '"cancelled"',
    );
    expect(window.localStorage.getItem("admin_orders_payment_filter")).toBe(
      '"all"',
    );
    expect(window.localStorage.getItem("admin_orders_current_page")).toBe("0");
    // Achado 2: nenhum filtro anterior sobrevive ao clique.
    expect(window.localStorage.getItem("admin_orders_search_query")).toBe('""');
    expect(window.localStorage.getItem("admin_orders_date_range")).toBe(
      JSON.stringify({ start: "", end: "" }),
    );
  });

  it("com N pedidos pagos após cancelado: aviso no plural", async () => {
    mockDelivered = 3;
    mockPaidOnCancelled = 2;

    await montar();

    // Plural mora no aria-label do botão fechado (desenho do botão compacto
    // de 02/09 à tarde — a frase visível só existe com o dropdown aberto).
    expect(
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'button[data-testid="alertas-cancelados-alavanca"]',
        )
        ?.getAttribute("aria-label"),
    ).toContain("2 pedidos receberam pagamento e estão cancelados");
  });

  it("clique em 'Ver pedidos' não deixa a lupa da busca girando para sempre (achado 2, regressão)", async () => {
    mockDelivered = 3;
    mockPaidOnCancelled = 1;
    // Busca com valor gravado de uma sessão anterior — é a zerada de fora
    // (`setSearchQuery("")`) que expõe o furo no `DebouncedSearchInput`.
    window.localStorage.setItem(
      "admin_orders_search_query",
      JSON.stringify("maria"),
    );

    await montar();

    // Pílula colapsável (02/09): o botão "Ver pedidos" mora dentro dela —
    // expandir antes de clicar.
    const alavanca = hospedeiro.querySelector<HTMLButtonElement>(
      'button[data-testid="alertas-cancelados-alavanca"]',
    );
    expect(alavanca).toBeTruthy();
    await act(async () => {
      alavanca!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Ver pedidos",
    );
    expect(botao).toBeTruthy();

    await act(async () => {
      botao!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // O input de busca (`DebouncedSearchInput`) tem atraso de 300ms e a
    // tela recarrega a lista em ~320ms — esperar o suficiente para o
    // efeito assíncrono do componente rodar de verdade, em vez de afirmar
    // logo depois do clique, quando o ícone ainda pode não ter trocado.
    const campoBusca = () =>
      hospedeiro.querySelector<HTMLInputElement>("#orders-search");
    const lupaGirando = () => {
      const container = campoBusca()?.closest(".group");
      return container?.querySelector("svg.animate-spin") ?? null;
    };

    await esperarAte(() => lupaGirando() === null, { timeoutMs: 2000 });

    expect(campoBusca()).toBeTruthy();
    expect(lupaGirando()).toBeNull();
  });
});
