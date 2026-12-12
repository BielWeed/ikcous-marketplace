// @vitest-environment jsdom
//
// Lote 335 (item B): quando a leitura da configuração da loja falha
// (`configIndisponivel: true`), `config.originCep` vem vazio por ser o padrão
// de fábrica. O checkout não pode culpar a loja ("Esta loja ainda não calcula
// o frete pelo app...") nem rotular a entrega como "indisponível" na barra:
// precisa mostrar `AvisoDadosDaLojaIndisponiveis` com "Tentar de novo"
// chamando `refresh({ onlyConfig: true })`, mantendo o Finalizar travado.
// Com `configIndisponivel: false` (ou ausente em mocks legados) e sem CEP de
// origem, o aviso antigo e a barra "indisponível" continuam iguais.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const { mockConfig, mockStore, mockCarrinho } = vi.hoisted(() => ({
  mockConfig: {
    shippingCoverage: "national",
    originCep: "" as string,
    whatsappNumber: "" as string,
  },
  mockStore: {
    configIndisponivel: false as boolean | undefined,
    refresh: vi.fn(),
  },
  mockCarrinho: { freteIndefinido: true },
}));

vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => <section aria-label="Entrega e frete" />,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: mockConfig,
    isLoaded: true,
    configIndisponivel: mockStore.configIndisponivel,
    refresh: mockStore.refresh,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: vi.fn(),
    addAddress: vi.fn(),
    updateAddress: vi.fn(),
    loading: false,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, profile: null, loading: false }),
}));

vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: [
      {
        product: {
          id: "prod-1",
          name: "Produto Teste",
          description: "",
          price: 100,
          images: [],
          category: "geral",
          stock: 10,
          sold: 0,
          isActive: true,
          isBestseller: false,
          freeShipping: false,
          createdAt: "2026-12-01T00:00:00.000Z",
        },
        quantity: 1,
      },
    ],
    cartTotal: 100,
    shippingFee: 0,
    freteIndefinido: mockCarrinho.freteIndefinido,
    clearCart: vi.fn(),
    selectedShippingOption: null,
    shippingCep: "",
  }),
}));

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder: vi.fn() }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FRASE_SEM_CONTATO =
  "Esta loja ainda não calcula o frete pelo app e não cadastrou um contato aqui. Procure a loja pelos canais em que você a conheceu.";

describe("CheckoutView — configIndisponivel não culpa a loja pelo frete", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    mockConfig.originCep = "";
    mockConfig.whatsappNumber = "";
    mockStore.configIndisponivel = false;
    mockStore.refresh.mockReset();
    mockStore.refresh.mockResolvedValue(undefined);
    mockCarrinho.freteIndefinido = true;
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
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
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
    vi.restoreAllMocks();
  });

  async function montar() {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    // A barra de entrega/Finalizar monta com atraso proposital (useDeferredRender).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 900));
    });
  }

  const avisoLojaSemFrete = () =>
    document.querySelector("[data-testid='checkout-motivo-frete']");
  const avisoConfigIndisponivel = () =>
    document.querySelector("[data-aviso-dados-da-loja-indisponiveis]");
  const barraEntrega = () => document.querySelector(".checkout-delivery");
  const botaoFinalizar = () =>
    [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Finalizar Pedido"),
    ) as HTMLButtonElement | undefined;

  it("com configIndisponivel true e sem CEP: não culpa a loja, oferece 'Tentar de novo' (onlyConfig) e não marca entrega como indisponível", async () => {
    mockStore.configIndisponivel = true;
    await montar();

    expect(avisoLojaSemFrete()).toBeNull();
    expect(document.body.textContent).not.toContain("não calcula o frete");
    expect(barraEntrega()).not.toBeNull();
    expect(barraEntrega()?.textContent).not.toContain("indisponível");
    expect(barraEntrega()?.textContent).toContain("a calcular");

    const aviso = avisoConfigIndisponivel();
    expect(aviso).not.toBeNull();
    expect(aviso?.textContent).toContain(
      "Não conseguimos carregar os dados da loja agora.",
    );

    const tentarDeNovo = [...(aviso?.querySelectorAll("button") ?? [])].find(
      (b) => b.textContent?.includes("Tentar de novo"),
    );
    expect(tentarDeNovo).toBeDefined();

    await act(async () => {
      tentarDeNovo?.click();
    });

    expect(mockStore.refresh).toHaveBeenCalledTimes(1);
    expect(mockStore.refresh).toHaveBeenCalledWith({ onlyConfig: true });
    expect(botaoFinalizar()?.disabled).toBe(true);
  });

  it("com configIndisponivel false e sem CEP: mantém o aviso antigo e a barra 'indisponível'", async () => {
    mockStore.configIndisponivel = false;
    await montar();

    expect(avisoConfigIndisponivel()).toBeNull();
    expect(avisoLojaSemFrete()).not.toBeNull();
    expect(avisoLojaSemFrete()?.textContent).toBe(FRASE_SEM_CONTATO);
    expect(barraEntrega()?.textContent).toContain("indisponível");
    expect(botaoFinalizar()?.disabled).toBe(true);
  });

  it("com configIndisponivel ausente (undefined): comporta-se como false", async () => {
    mockStore.configIndisponivel = undefined;
    await montar();

    expect(avisoConfigIndisponivel()).toBeNull();
    expect(avisoLojaSemFrete()?.textContent).toBe(FRASE_SEM_CONTATO);
    expect(barraEntrega()?.textContent).toContain("indisponível");
  });

  it("com configIndisponivel true mas o frete já definido pelo carrinho: não mostra o aviso da loja (ele só ocupa o lugar do aviso falso)", async () => {
    mockStore.configIndisponivel = true;
    mockCarrinho.freteIndefinido = false;
    await montar();

    expect(avisoConfigIndisponivel()).toBeNull();
    expect(avisoLojaSemFrete()).toBeNull();
  });
});
