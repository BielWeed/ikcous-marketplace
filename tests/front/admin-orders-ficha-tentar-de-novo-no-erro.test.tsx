// @vitest-environment jsdom
//
// Achado 5 (ficha do pedido): quando o carregamento por link (?id=X) falha por
// erro de rede, a tela pedia "Verifique a conexão e tente novamente" mas só
// oferecia "Voltar aos pedidos" (apagando o ?id=X da URL). Agora oferece
// "Tentar de novo" sem navegar para fora; quando o pedido não existe
// (PGRST116 / 22P02), continua oferecendo apenas "Voltar aos pedidos".
import type { Order } from "@/types";
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const from = vi.fn();
const eqDaBuscaAvulsa = vi.fn();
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
    useOrders: () => ({
      orders: mockOrders,
      loadOrders: vi.fn(),
      updateOrderStatus: vi.fn(),
      totalOrders: mockOrders.length,
      isLoaded: true,
      loading: false,
    }),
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

const PEDIDO_ID = "11111111-1111-4111-8111-111111111111";

function linhaCruaDoPedido() {
  return {
    id: PEDIDO_ID,
    status: "processing",
    payment_status: "pago",
    payment_method: "pix",
    total: 120,
    subtotal: 100,
    shipping: 20,
    discount: 0,
    customer_name: "Cliente da Ficha",
    customer_data: { whatsapp: "34999999999" },
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
    items: [],
    address: null,
  };
}

function builderDaBusca(resposta: { data: unknown; error: unknown }) {
  const builder: any = {};
  let ehFichaAvulsa = false;
  builder.abortSignal = vi.fn(() => builder);
  builder.select = vi.fn((colunas: unknown) => {
    ehFichaAvulsa =
      typeof colunas === "string" &&
      colunas.includes("marketplace_order_items");
    return builder;
  });
  builder.eq = vi.fn((...args: unknown[]) => {
    if (ehFichaAvulsa) eqDaBuscaAvulsa(...args);
    return builder;
  });
  builder.single = vi.fn(() => Promise.resolve(resposta));
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: null, error: null }),
  );
  return builder;
}

describe("AdminOrdersView — botão 'Tentar de novo' no erro de rede da ficha (achado 5)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockOrders = [];
    from.mockReset();
    eqDaBuscaAvulsa.mockReset();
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
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function assentar() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function abrirFicha(onNavigate = vi.fn()) {
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(
        <AdminOrdersView
          onNavigate={onNavigate}
          active={true}
          selectedOrderId={PEDIDO_ID}
        />,
      );
    });
    await assentar();
  }

  function botaoComTexto(texto: string) {
    return Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(texto),
    );
  }

  it("erro de rede: mostra 'Tentar de novo', mantém o link sem navegar e carrega a ficha ao tentar novamente", async () => {
    from.mockImplementation(() =>
      builderDaBusca({
        data: null,
        error: { code: "08006", message: "connection failure" },
      }),
    );
    const onNavigate = vi.fn();

    await abrirFicha(onNavigate);

    expect(hospedeiro.textContent).toContain("Não foi possível carregar");
    const tentarDeNovo = botaoComTexto("Tentar de novo");
    expect(tentarDeNovo).toBeTruthy();
    expect(botaoComTexto("Voltar aos pedidos")).toBeTruthy();
    expect(eqDaBuscaAvulsa).toHaveBeenCalledTimes(1);

    // A rede volta e a lojista toca em "Tentar de novo".
    from.mockImplementation(() =>
      builderDaBusca({ data: linhaCruaDoPedido(), error: null }),
    );
    await act(async () => {
      tentarDeNovo?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await assentar();

    expect(onNavigate).not.toHaveBeenCalled();
    expect(eqDaBuscaAvulsa).toHaveBeenCalledTimes(2);
    expect(eqDaBuscaAvulsa).toHaveBeenLastCalledWith("id", PEDIDO_ID);
    expect(hospedeiro.textContent).toContain("Cliente da Ficha");
    expect(hospedeiro.textContent).not.toContain("Não foi possível carregar");
  });

  it("controle: pedido inexistente (PGRST116) não mostra 'Tentar de novo'", async () => {
    from.mockImplementation(() =>
      builderDaBusca({
        data: null,
        error: { code: "PGRST116", message: "0 rows" },
      }),
    );

    await abrirFicha();

    expect(hospedeiro.textContent).toContain("Pedido não encontrado");
    expect(botaoComTexto("Voltar aos pedidos")).toBeTruthy();
    expect(botaoComTexto("Tentar de novo")).toBeUndefined();
  });
});
