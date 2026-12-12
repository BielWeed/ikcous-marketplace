// @vitest-environment jsdom
//
// Lote 382 (Peça A): em AdminArea.tsx todos os painéis do admin ficam montados
// ao mesmo tempo, e o do Início aparece antes do de Pedidos. Ao trocar de
// página em Pedidos, buscar `.admin-scroll-container` no documento inteiro
// rolava o painel errado (escondido). Agora busca o ancestral a partir de
// `viewRef.current`, mantendo o fallback para `.active-scroll-container` e
// `<main>`.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn<() => void>(),
    from: vi.fn<() => void>(),
    functions: { invoke: vi.fn<() => void>() },
    channel: vi.fn<() => void>(),
    removeChannel: vi.fn<() => void>(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    updateConfig: vi.fn<() => void>(),
  }),
}));

let mockOrders: Order[] = [];
let mockTotalOrders = 0;
let mockLoadOrders: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: mockOrders,
    loadOrders: mockLoadOrders,
    updateOrderStatus: vi.fn<() => void>(),
    totalOrders: mockTotalOrders,
    isLoaded: true,
    loading: false,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    fetchExecutiveSummary: vi.fn<() => void>(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type EspiaoScrollTo = ReturnType<
  typeof vi.fn<(opcoes?: ScrollToOptions) => void>
>;

function criarPainelRolavel(
  tag: "div" | "main",
  classe?: string,
): { elemento: HTMLElement; scrollTo: EspiaoScrollTo } {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  elemento.scrollTop = 600;
  const scrollTo = vi.fn<(opcoes?: ScrollToOptions) => void>((opcoes) => {
    elemento.scrollTop = opcoes?.top ?? 0;
  });
  Object.defineProperty(elemento, "scrollTo", {
    configurable: true,
    value: scrollTo,
  });
  return { elemento, scrollTo };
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

describe("AdminOrdersView — rolagem ao trocar de página", () => {
  let raiz: Root;
  let armazem: Map<string, string>;
  let elementosCriados: HTMLElement[];

  beforeEach(() => {
    armazem = new Map<string, string>();
    elementosCriados = [];
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));

    mockLoadOrders = vi.fn<(...args: unknown[]) => void>();
    mockOrders = [];
    mockTotalOrders = 25;
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    for (const el of elementosCriados) {
      el.remove();
    }
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function montarEm(pai: HTMLElement) {
    const hospedeiro = document.createElement("div");
    pai.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(
        <AdminOrdersView onNavigate={vi.fn<() => void>()} active={true} />,
      );
    });
    await esperarAte(() => mockLoadOrders.mock.calls.length > 0);
    return hospedeiro;
  }

  function botaoProximo(hospedeiro: HTMLElement): HTMLButtonElement {
    const paginacao = hospedeiro.querySelector(
      '[data-testid="paginacao-admin"]',
    );
    const botao = [...(paginacao?.querySelectorAll("button") ?? [])].find((b) =>
      b.textContent?.includes("Próximo"),
    );
    if (!botao) throw new Error('Botão "Próximo" não encontrado');
    return botao;
  }

  it("com dois .admin-scroll-container, rola só o de Pedidos", async () => {
    const inicio = criarPainelRolavel("div", "admin-scroll-container");
    const pedidos = criarPainelRolavel("div", "admin-scroll-container");
    document.body.appendChild(inicio.elemento);
    document.body.appendChild(pedidos.elemento);
    elementosCriados.push(inicio.elemento, pedidos.elemento);

    const hospedeiro = await montarEm(pedidos.elemento);
    inicio.scrollTo.mockClear();
    pedidos.scrollTo.mockClear();
    inicio.elemento.scrollTop = 600;
    pedidos.elemento.scrollTop = 600;

    await act(async () => {
      botaoProximo(hospedeiro).click();
    });

    expect(pedidos.scrollTo).toHaveBeenCalledTimes(1);
    expect(pedidos.scrollTo).toHaveBeenCalledWith({
      top: 0,
      behavior: "smooth",
    });
    expect(pedidos.elemento.scrollTop).toBe(0);
    expect(inicio.scrollTo).not.toHaveBeenCalled();
    expect(inicio.elemento.scrollTop).toBe(600);
  });

  it("sem ancestral .admin-scroll-container, cai em <main>", async () => {
    const outroPainel = criarPainelRolavel("div", "admin-scroll-container");
    const main = criarPainelRolavel("main");
    document.body.appendChild(outroPainel.elemento);
    document.body.appendChild(main.elemento);
    elementosCriados.push(outroPainel.elemento, main.elemento);

    const hospedeiro = await montarEm(main.elemento);
    outroPainel.scrollTo.mockClear();
    main.scrollTo.mockClear();
    outroPainel.elemento.scrollTop = 600;
    main.elemento.scrollTop = 600;

    await act(async () => {
      botaoProximo(hospedeiro).click();
    });

    expect(main.scrollTo).toHaveBeenCalledTimes(1);
    expect(main.scrollTo).toHaveBeenCalledWith({
      top: 0,
      behavior: "smooth",
    });
    expect(main.elemento.scrollTop).toBe(0);
    expect(outroPainel.scrollTo).not.toHaveBeenCalled();
    expect(outroPainel.elemento.scrollTop).toBe(600);
  });
});
