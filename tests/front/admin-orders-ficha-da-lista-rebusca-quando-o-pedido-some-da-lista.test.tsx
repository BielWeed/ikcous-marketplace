// @vitest-environment jsdom
//
// Ficha aberta pela LISTA de um pedido pago (filtro "abertos"). A lojista deixa
// a aba em segundo plano, a cliente cancela e, ao voltar, a lista recarrega SEM
// esse pedido (cancelado sai do filtro; ou 12 pedidos novos o empurram para a
// pagina 2). A ficha ficava congelada em "Em preparo/Pago" com impressao e
// etiqueta ativas de um pedido ja cancelado: o efeito via `nextOrder = null` e
// o id "ja resolvido" e saia sem rebuscar. Agora, se o pedido ESTAVA na lista
// e deixou de estar, a ficha o busca de novo (em silencio) e mostra a verdade.
import { mapOrderFromDB } from "@/lib/mappers";
import type { Order } from "@/types";
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const from = vi.fn();
// Conta só as chamadas da busca avulsa da ficha (`.eq("id", …).single()`).
const eqDaBuscaAvulsa = vi.fn();

// `orders` do hook fica VAZIO: o pedido nunca está na página carregada.
let mockOrders: Order[] = [];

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
    useOrders: () => {
      return {
        orders: mockOrders,
        loadOrders: vi.fn(),
        updateOrderStatus: vi.fn(),
        totalOrders: mockOrders.length,
        isLoaded: true,
        loading: false,
      };
    },
  };
});

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));

vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({
    open,
    children,
  }: {
    open: boolean;
    children: ReactNode;
  }) => (open ? <div>{children}</div> : null),
  AlertDialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogTitle: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogDescription: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogAction: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
  AlertDialogCancel: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (...args: unknown[]) => from(...args),
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos outros testes de componente deste projeto.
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

const PEDIDO_ID = "pedido-da-lista-0912";

/** Linha crua que `supabase.from("marketplace_orders").select(...).eq("id",
 * …).single()` devolve — mesma forma mínima de
 * painel-avancar-rele-pedido-do-deep-link.test.tsx. `notes` de propósito
 * ausente: o pedido nasce SEM anotação, para o teste digitar uma. */
function linhaCruaDoDeepLink() {
  return {
    id: PEDIDO_ID,
    status: "processing",
    payment_status: "pago",
    payment_method: "pix",
    total: 120,
    subtotal: 100,
    shipping: 20,
    discount: 0,
    customer_name: "Cliente Teste",
    customer_data: { whatsapp: "34999999999" },
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
    items: [],
    address: null,
  };
}

// A ficha renderiza `EtiquetaDoPedidoCard` (OrderDetail.tsx), que faz a SUA
// PRÓPRIA busca avulsa (`.eq("id", orderId).maybeSingle()`) na mesma tabela
// `marketplace_orders` — sem distinguir, ela contaria como uma segunda
// chamada de `fetchSingleOrder` (`eqDaBuscaAvulsa`) e quebraria as
// asserções de "busca de novo?" deste arquivo, que são sobre A VIEW, não
// sobre o card do pedido. A distinção é pela STRING de `select()`:
// `fetchSingleOrder` (AdminOrdersView.tsx) é a ÚNICA consulta que pede
// `marketplace_order_items` (join de itens); o card pede colunas soltas.
function ehSelectDaFichaAvulsa(colunas: unknown): boolean {
  return (
    typeof colunas === "string" && colunas.includes("marketplace_order_items")
  );
}

function builderPedidoUnico(linha: unknown) {
  const builder: any = {};
  let ehFichaAvulsa = false;
  builder.abortSignal = vi.fn(() => builder);
  builder.select = vi.fn((colunas: unknown) => {
    ehFichaAvulsa = ehSelectDaFichaAvulsa(colunas);
    return builder;
  });
  builder.eq = vi.fn((...args: unknown[]) => {
    if (ehFichaAvulsa) eqDaBuscaAvulsa(...args);
    return builder;
  });
  builder.single = vi.fn(() => Promise.resolve({ data: linha, error: null }));
  // Busca do EtiquetaDoPedidoCard — nunca é o pedido X/Y deste arquivo,
  // resolve vazio (o card mostra "Pedido não encontrado", irrelevante aqui).
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: null, error: null }),
  );
  return builder;
}

function definirVisibilidade(estado: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => estado,
  });
}

describe("AdminOrdersView — ficha aberta pela lista rebusca o pedido que some da lista (r0912)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    from.mockReset();
    eqDaBuscaAvulsa.mockReset();
    mockOrders = [mapOrderFromDB(linhaCruaDoDeepLink() as never)];
    from.mockImplementation(() => builderPedidoUnico(linhaCruaDoDeepLink()));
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
    definirVisibilidade("visible");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    Reflect.deleteProperty(document, "visibilityState");
    vi.unstubAllGlobals();
  });

  async function renderizar() {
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
  }

  async function assentar() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("o pedido sai da lista (cancelado em outro lugar): a ficha busca o pedido e mostra Pedido cancelado", async () => {
    await renderizar();
    // Aberto pela lista: nenhuma busca avulsa, ficha em "Em preparo".
    expect(eqDaBuscaAvulsa).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).not.toContain("Pedido cancelado");

    from.mockImplementation(() =>
      builderPedidoUnico({ ...linhaCruaDoDeepLink(), status: "cancelled" }),
    );
    // A lista recarrega sem o pedido.
    mockOrders = [];
    await renderizar();

    expect(eqDaBuscaAvulsa).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain("Pedido cancelado");
    expect(hospedeiro.textContent).not.toContain("Carregando Pedido");
  });

  it("a busca de quem saiu da lista falha: a ficha fica na tela, sem tela de erro", async () => {
    await renderizar();
    vi.spyOn(console, "error").mockImplementation(() => {});
    from.mockImplementation(() => {
      const builder = builderPedidoUnico(null);
      builder.single = vi.fn(() =>
        Promise.resolve({ data: null, error: { message: "sem rede" } }),
      );
      return builder;
    });
    mockOrders = [];
    await renderizar();

    expect(eqDaBuscaAvulsa).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).not.toContain("Não foi possível carregar");
    expect(hospedeiro.textContent).toContain("Cliente Teste");
  });

  it("o pedido continua na lista: nenhuma busca avulsa", async () => {
    await renderizar();
    mockOrders = [...mockOrders];
    await renderizar();
    expect(eqDaBuscaAvulsa).not.toHaveBeenCalled();
  });
});
