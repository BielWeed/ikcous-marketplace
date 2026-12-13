// @vitest-environment jsdom
//
// Loja em preparo (`lojaSePreparando === true`): o carrinho já avisa no topo e
// esconde "Continuar como Convidado", mas antes deixava "Finalizar compra"
// ativo no resumo do computador e no rodapé fixo do celular — a cliente
// preenchia o checkout inteiro só para descobrir no fim que a loja ainda não
// recebe pedidos.
//
// Este teste prova, com CartView e CartFooterSummary REAIS:
//   1. com `lojaSePreparando === true` (sem forma de pagar ou sem entrega
//      liberada), os DOIS botões "Finalizar" ficam desabilitados, com a frase
//      existente ligada por `aria-describedby` perto de cada um, e tocar neles
//      não relê o catálogo nem abre o checkout;
//   2. se o pagamento pelo app é recusado durante a sessão, os dois botões
//      travam na hora (e uma conferência em voo não arrasta ao checkout);
//   3. CONTROLES: numa loja normal (`isLoaded: true`) ou enquanto a config da
//      loja ainda está carregando (`isLoaded: false`), os dois botões seguem
//      ativos e sem o aviso — não pisca desabilitado numa loja normal.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS } from "@/lib/loja-se-preparando";
import {
  esquecerRecusaDoPagamentoPeloApp,
  marcarPagamentoPeloAppRecusado,
} from "@/lib/pagamento-pelo-app-na-sessao";
import type { CartItem, View } from "@/types";

const itemNoCarrinho: CartItem = {
  product: {
    id: "prod-1",
    name: "Blusa Teste",
    description: "",
    price: 100,
    images: [],
    category: "Roupas",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  },
  quantity: 1,
};

const { estado, renovar } = vi.hoisted(() => ({
  estado: {
    pagamentoOnline: false,
    isLoaded: true,
    config: {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["pix", "card", "cash"],
    } as Record<string, unknown>,
  },
  renovar: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: estado.config,
    isLoaded: estado.isLoaded,
  }),
}));

vi.mock("@/lib/flags", async (original) => ({
  ...(await original<typeof import("@/lib/flags")>()),
  pagamentoOnlineLigado: () => estado.pagamentoOnline,
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ getFreeShippingEligibleProducts: () => [] }),
}));

vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: [itemNoCarrinho],
    cartTotal: 100,
    shippingFee: 10,
    updateQuantity: vi.fn(),
    removeFromCart: vi.fn(),
    selectedShippingOption: null,
    setSelectedShippingOption: vi.fn(),
    setShippingCep: vi.fn(),
    renovarCarrinhoPeloCatalogo: renovar,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: async () => {},
    loading: false,
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    fetchUserOrders: vi.fn().mockResolvedValue([]),
    orders: [],
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

vi.mock("@/components/ui/custom/CartItemsList", () => ({
  CartItemsList: () => <div data-testid="itens" />,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => <div data-testid="calculadora" />,
}));
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: () => <div data-testid="progresso" />,
}));
vi.mock("@/components/ui/custom/OrderList", () => ({
  OrderList: () => <div data-testid="pedidos" />,
}));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => <div data-testid="busca-pedido" />,
}));
vi.mock("@/components/ui/custom/EmptyCart", () => ({
  EmptyCart: () => <div data-testid="carrinho-vazio" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("CartView — loja em preparo desabilita Finalizar no computador e no celular", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onNavigate = vi.fn<(view: View, id?: string) => void>();

  beforeEach(() => {
    estado.pagamentoOnline = false;
    estado.isLoaded = true;
    estado.config = {
      shippingFee: 10,
      freeShippingMin: 0,
      formasPagamentoEntrega: ["pix", "card", "cash"],
    };
    renovar.mockReset().mockResolvedValue(undefined);
    onNavigate.mockReset();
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
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    esquecerRecusaDoPagamentoPeloApp();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarCarrinho() {
    const { CartView } = await import("@/views/customer/CartView");
    await act(async () => {
      raiz.render(<CartView onNavigate={onNavigate} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  function resumoDoComputador(): HTMLElement {
    const el = hospedeiro.querySelector<HTMLElement>(
      '[data-carrinho-peca="resumo"]',
    );
    if (!el) throw new Error("resumo do computador não está na tela");
    return el;
  }

  function rodapeDoCelular(): HTMLElement {
    const el = document.body.querySelector<HTMLElement>(
      ".bottom-docked-navigation",
    );
    if (!el) throw new Error("rodapé fixo do celular não está na tela");
    return el;
  }

  function botaoDentro(
    container: HTMLElement,
    texto: string,
  ): HTMLButtonElement {
    const achado = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === texto,
    );
    if (!achado) throw new Error(`botão "${texto}" não achado no contêiner`);
    return achado as HTMLButtonElement;
  }

  function conferirTravadoComFrase(
    container: HTMLElement,
    rotuloDoBotao: string,
  ) {
    const botao = botaoDentro(container, rotuloDoBotao);
    expect(botao.disabled).toBe(true);
    const idAviso = botao.getAttribute("aria-describedby");
    expect(idAviso).toBeTruthy();
    const aviso = idAviso ? document.getElementById(idAviso) : null;
    expect(aviso).not.toBeNull();
    expect(container.contains(aviso)).toBe(true);
    expect(aviso?.textContent?.trim()).toBe(
      FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS,
    );
    expect(aviso?.getAttribute("role")).toBeNull();
    expect(aviso?.getAttribute("aria-live")).toBeNull();
    return botao;
  }

  async function escoarMicrotarefas() {
    await act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
  }

  it("sem pagamento pelo app e com pagamento na entrega pendente: desabilita os dois botões e mostra a frase perto de cada um", async () => {
    estado.config = {
      ...estado.config,
      pagamentoNaEntregaLiberado: false,
    };
    await montarCarrinho();

    const botaoComputador = conferirTravadoComFrase(
      resumoDoComputador(),
      "Finalizar Compra",
    );
    const botaoCelular = conferirTravadoComFrase(
      rodapeDoCelular(),
      "Finalizar compra",
    );

    await act(async () => {
      botaoComputador.click();
      botaoCelular.click();
    });
    await escoarMicrotarefas();

    expect(renovar).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("loja só na cidade com entrega local pendente: também desabilita os dois botões com a frase perto", async () => {
    estado.config = {
      ...estado.config,
      shippingCoverage: "local",
      pagamentoNaEntregaLiberado: true,
      entregaLocalLiberada: false,
    };
    await montarCarrinho();

    conferirTravadoComFrase(resumoDoComputador(), "Finalizar Compra");
    conferirTravadoComFrase(rodapeDoCelular(), "Finalizar compra");
  });

  it("quando o pagamento pelo app é recusado na sessão durante conferência, trava os dois botões e cancela a ida ao checkout", async () => {
    estado.pagamentoOnline = true;
    estado.config = {
      ...estado.config,
      pagamentoNaEntregaLiberado: false,
    };
    let terminarReleitura!: () => void;
    renovar.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          terminarReleitura = resolve;
        }),
    );

    await montarCarrinho();

    const botaoComputador = botaoDentro(
      resumoDoComputador(),
      "Finalizar Compra",
    );
    const botaoCelular = botaoDentro(rodapeDoCelular(), "Finalizar compra");
    expect(botaoComputador.disabled).toBe(false);
    expect(botaoCelular.disabled).toBe(false);

    await act(async () => {
      botaoCelular.click();
    });
    expect(renovar).toHaveBeenCalledTimes(1);
    expect(botaoCelular.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      marcarPagamentoPeloAppRecusado();
    });

    conferirTravadoComFrase(resumoDoComputador(), "Finalizar Compra");
    const botaoCelularTravado = conferirTravadoComFrase(
      rodapeDoCelular(),
      "Finalizar compra",
    );
    expect(botaoCelularTravado.getAttribute("aria-busy")).toBeNull();

    await act(async () => {
      terminarReleitura();
    });
    await escoarMicrotarefas();

    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("CONTROLE — loja normal (lojaSePreparando === false): os dois botões seguem ativos, sem aviso, e levam ao checkout", async () => {
    estado.config = {
      ...estado.config,
      pagamentoNaEntregaLiberado: true,
      entregaLocalLiberada: true,
    };
    await montarCarrinho();

    const resumo = resumoDoComputador();
    const rodape = rodapeDoCelular();
    const botaoComputador = botaoDentro(resumo, "Finalizar Compra");
    const botaoCelular = botaoDentro(rodape, "Finalizar compra");

    expect(botaoComputador.disabled).toBe(false);
    expect(botaoComputador.getAttribute("aria-describedby")).toBeNull();
    expect(resumo.textContent).not.toContain("se preparando");

    expect(botaoCelular.disabled).toBe(false);
    expect(botaoCelular.getAttribute("aria-describedby")).toBeNull();
    expect(rodape.textContent).not.toContain("se preparando");

    await act(async () => {
      botaoComputador.click();
    });
    await escoarMicrotarefas();
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("checkout");

    onNavigate.mockReset();
    await act(async () => {
      botaoCelular.click();
    });
    await escoarMicrotarefas();
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("checkout");
  });

  it("CONTROLE — enquanto a configuração da loja ainda carrega (isLoaded: false), não pisca desabilitado nem mostra aviso", async () => {
    estado.isLoaded = false;
    estado.config = {
      ...estado.config,
      pagamentoNaEntregaLiberado: false,
    };
    await montarCarrinho();

    const resumo = resumoDoComputador();
    const rodape = rodapeDoCelular();
    const botaoComputador = botaoDentro(resumo, "Finalizar Compra");
    const botaoCelular = botaoDentro(rodape, "Finalizar compra");

    expect(botaoComputador.disabled).toBe(false);
    expect(botaoComputador.getAttribute("aria-describedby")).toBeNull();
    expect(botaoCelular.disabled).toBe(false);
    expect(botaoCelular.getAttribute("aria-describedby")).toBeNull();
    expect(hospedeiro.textContent).not.toContain("se preparando");
    expect(rodape.textContent).not.toContain("se preparando");
  });

  it("CartFooterSummary isolado: respeita lojaSePreparando sem depender de contexto", async () => {
    const { CartFooterSummary } = await import(
      "@/components/ui/custom/CartFooterSummary"
    );
    const navegar = vi.fn();

    await act(async () => {
      raiz.render(
        <CartFooterSummary
          subtotal={100}
          cartCount={1}
          shipping={10}
          total={110}
          lojaSePreparando
          onNavigate={navegar}
        />,
      );
    });

    const botaoTravado = conferirTravadoComFrase(
      rodapeDoCelular(),
      "Finalizar compra",
    );
    await act(async () => {
      botaoTravado.click();
    });
    expect(navegar).not.toHaveBeenCalled();

    await act(async () => {
      raiz.render(
        <CartFooterSummary
          subtotal={100}
          cartCount={1}
          shipping={10}
          total={110}
          onNavigate={navegar}
        />,
      );
    });

    const botaoLivre = botaoDentro(rodapeDoCelular(), "Finalizar compra");
    expect(botaoLivre.disabled).toBe(false);
    expect(botaoLivre.getAttribute("aria-describedby")).toBeNull();
    expect(rodapeDoCelular().textContent).not.toContain("se preparando");
    await act(async () => {
      botaoLivre.click();
    });
    expect(navegar).toHaveBeenCalledExactlyOnceWith("checkout");
  });
});
