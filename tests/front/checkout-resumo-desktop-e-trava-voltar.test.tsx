// @vitest-environment jsdom
//
// Trem 14 — Lote 4A:
// 1) Fechar `isSummaryPanelOpen` ao cruzar `<1024px -> >=1024px`, consumir
//    limpo eventual `{ modal: "checkout-summary" }` sem deixar órfão nem
//    disparar `history.back()` em cliques/Escape/foco futuros no desktop
//    (inclusive no botão "Finalizar pedido").
// 2) Precedência das travas de Voltar (`cartaoNoAr`, `isCancelandoPedido`,
//    `isSubmitting`, `showSuccess || aguardandoPagamento`) acima de
//    `isSummaryPanelOpen`, fechamento seguro do painel ao iniciar envio e em
//    `limparCompraCriada`, e gatilho desabilitado enquanto `isSubmitting`.
// 3) Guarda de portal desconectado (`!telaDeComputador && headerSlotEl &&
//    headerSlotEl.isConnected`) para eliminar micro-render em nó desconectado.
import { readFileSync } from "node:fs";
import { HEADER_CENTER_SLOT_ID } from "@/components/ui/custom/Header";
import {
  AVISO_ENVIO_DO_CHECKOUT_EM_CURSO,
  marcarEnvioDoCheckout,
} from "@/lib/envio-do-checkout-em-curso";
import type { CartItem, Product } from "@/types";
import type { CheckoutView } from "@/views/customer/CheckoutView";
import { type ComponentProps, type ComponentType, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { comReleituraDeEnderecos } from "./duble-releitura-de-enderecos";

const { toastInfo, toastError } = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  toastError: vi.fn(),
}));

const createOrder = vi.fn();
const updateOrderStatus = vi.fn().mockResolvedValue(undefined);
const onNavigate = vi.fn();
let backOverride: (() => void) | null = null;
const onSetBackOverride = vi.fn();

const mockUser = { id: "user-1", email: "cliente@exemplo.com" };
const mockEnderecos = [
  {
    id: "addr-1",
    user_id: "user-1",
    name: "Casa",
    recipient_name: "Cliente Teste",
    cep: "38500-000",
    street: "Rua Teste",
    number: "100",
    neighborhood: "Centro",
    city: "Monte Carmelo",
    state: "MG",
    is_default: true,
  },
];

vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn(), info: toastInfo },
}));
vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: async () => true,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => null,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      shippingCoverage: "local",
      originCep: "38500-000",
      enableCoupons: false,
    },
    isLoaded: true,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: mockEnderecos,
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser, profile: null, loading: false }),
}));
vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: [],
      cartTotal: 0,
      shippingFee: 0,
      clearCart: vi.fn(),
      addToCart: vi.fn(),
      selectedShippingOption: {
        id: "local-delivery",
        name: "Entrega Local",
        price: 5,
        deliveryDays: 1,
        provider: "flat_fee",
      },
      shippingCep: "38500-000",
      setSelectedShippingOption: vi.fn(),
      setShippingCep: vi.fn(),
      freteIndefinido: false,
    })),
  };
});
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return { ...real, useOrders: () => ({ createOrder, updateOrderStatus }) };
});
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: mockUser, access_token: "tok-teste" } },
        error: null,
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: null, error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
      update: () => ({
        eq: () => ({
          is: () => ({
            setHeader: async () => ({ error: null }),
          }),
          eq: () => ({
            setHeader: async () => ({ error: null }),
          }),
        }),
      }),
    }),
  },
}));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => false,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

// @ts-expect-error flag interna do React, mesmo padrão dos testes vizinhos.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type CheckoutViewProps = ComponentProps<typeof CheckoutView>;
let CheckoutViewComponente: ComponentType<CheckoutViewProps>;

function produto(overrides: Partial<Product> = {}): Product {
  return {
    id: overrides.id ?? "prod-1",
    name: overrides.name ?? "Coxinha de frango",
    description: "",
    price: overrides.price ?? 20,
    images: overrides.images ?? [],
    category: "geral",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function esperarBarraMontar() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 420));
  });
}

function localizarBotaoFinalizar() {
  return [...document.body.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === "Finalizar pedido",
  ) as HTMLButtonElement | undefined;
}

function criarConsultaDeMidia(matchesInicial: boolean) {
  const ouvintes = new Set<() => void>();
  const consulta = {
    matches: matchesInicial,
    addEventListener: (_evento: string, fn: () => void) => ouvintes.add(fn),
    removeEventListener: (_evento: string, fn: () => void) =>
      ouvintes.delete(fn),
  };
  const alterarPara = async (novoValor: boolean) => {
    await act(async () => {
      consulta.matches = novoValor;
      for (const fn of ouvintes) fn();
    });
  };
  return { consulta, alterarPara };
}

beforeAll(async () => {
  const mod = await import("@/views/customer/CheckoutView");
  CheckoutViewComponente = mod.CheckoutView;
});

describe("CheckoutView — transição desktop do resumo, precedência do Voltar e portal desconectado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let slotDoHeader: HTMLDivElement;

  function fecharPeloPopstate() {
    backOverride?.();
  }

  function localizarGatilhoDoResumo() {
    return [...slotDoHeader.querySelectorAll("button")].find((b) =>
      b.hasAttribute("aria-expanded"),
    ) as HTMLButtonElement | undefined;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    marcarEnvioDoCheckout(false);
    createOrder.mockReset().mockResolvedValue({
      id: "ped-12345678",
      totalAmount: 25,
      discount: 0,
    });
    updateOrderStatus.mockReset().mockResolvedValue(undefined);
    onNavigate.mockReset();
    onSetBackOverride.mockReset();
    toastInfo.mockReset();
    toastError.mockReset();
    backOverride = null;
    onSetBackOverride.mockImplementation((updater: unknown) => {
      backOverride =
        typeof updater === "function"
          ? (updater as () => (() => void) | null)()
          : null;
    });
    globalThis.addEventListener("popstate", fecharPeloPopstate);

    vi.stubGlobal("scrollTo", () => {});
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
    sessionStorage.clear();
    globalThis.history.replaceState(
      { view: "checkout", from: "cart" },
      "",
      "/checkout",
    );

    slotDoHeader = document.createElement("div");
    slotDoHeader.id = HEADER_CENTER_SLOT_ID;
    document.body.appendChild(slotDoHeader);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    slotDoHeader.remove();
    globalThis.removeEventListener("popstate", fecharPeloPopstate);
    marcarEnvioDoCheckout(false);
    sessionStorage.clear();
    globalThis.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarCheckout(
    cart: CartItem[] = [{ product: produto(), quantity: 1 }],
    propsExtras: Partial<CheckoutViewProps> = {},
  ) {
    await act(async () => {
      raiz.render(
        <CheckoutViewComponente
          cart={cart}
          subtotal={20}
          shipping={5}
          total={25}
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
          {...propsExtras}
        />,
      );
    });
    await esperarBarraMontar();
  }

  async function preencherDadosObrigatorios() {
    await act(async () => {
      const botaoEditar = document.getElementById("resumo-editar-dados");
      if (botaoEditar) botaoEditar.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
  }

  it("item 1: cruzar <1024px -> >=1024px com painel aberto fecha o painel, consome { modal: 'checkout-summary' } e evita history.back() em cliques/Escape/foco no desktop", async () => {
    const { consulta, alterarPara } = criarConsultaDeMidia(false);
    vi.stubGlobal("matchMedia", () => consulta);

    await montarCheckout();
    await preencherDadosObrigatorios();

    const gatilho = localizarGatilhoDoResumo()!;
    expect(gatilho).toBeDefined();
    await act(async () => {
      gatilho.click();
    });
    expect(gatilho.getAttribute("aria-expanded")).toBe("true");
    expect(globalThis.history.state).toEqual({ modal: "checkout-summary" });
    expect(
      document.querySelector('[role="dialog"][aria-label="Resumo do pedido"]'),
    ).not.toBeNull();
    expect(backOverride).not.toBeNull();

    // Cruza <1024px -> >=1024px (simula também o Header desmontando no PC).
    await alterarPara(true);
    await act(async () => {
      await esperarMicrotarefas();
    });

    // 1) Entrada do resumo no histórico foi consumida (sem modal órfão) e voltou ao estado anterior.
    expect(globalThis.history.state).toEqual({
      view: "checkout",
      from: "cart",
    });
    expect(globalThis.history.state?.modal).toBeUndefined();
    // 2) Sem diálogo mobile nem backOverride órfão no desktop.
    expect(
      document.querySelector('[role="dialog"][aria-label="Resumo do pedido"]'),
    ).toBeNull();
    expect(
      document.querySelector('[role="region"][aria-label="Resumo do pedido"]'),
    ).not.toBeNull();
    expect(backOverride).toBeNull();

    // 3) Cliques futuros no desktop (inclusive pointerdown + click no botão "Finalizar pedido"),
    //    Escape e foco em campo NÃO disparam history.back().
    let resolverPedido!: (res: {
      id: string;
      totalAmount: number;
      discount: number;
    }) => void;
    createOrder.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverPedido = resolve;
        }),
    );
    const historyBackSpy = vi.spyOn(globalThis.history, "back");

    await act(async () => {
      globalThis.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      const campoNome = document.getElementById(
        "checkout-name",
      ) as HTMLInputElement;
      campoNome.focus();
      await esperarMicrotarefas();
    });
    expect(historyBackSpy).not.toHaveBeenCalled();

    const botaoFinalizar = localizarBotaoFinalizar()!;
    expect(botaoFinalizar).toBeDefined();
    expect(botaoFinalizar.disabled).toBe(false);

    await act(async () => {
      botaoFinalizar.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, cancelable: true }),
      );
      botaoFinalizar.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(historyBackSpy).not.toHaveBeenCalled();
    expect(createOrder).toHaveBeenCalledTimes(1);

    // Conclui o envio para deixar o estado limpo.
    await act(async () => {
      resolverPedido({ id: "ped-desktop-1", totalAmount: 25, discount: 0 });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    // 4) Em outra instância: voltar do desktop para mobile mantém painel fechado.
    const { consulta: consulta2, alterarPara: alterarPara2 } =
      criarConsultaDeMidia(false);
    vi.stubGlobal("matchMedia", () => consulta2);
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    globalThis.history.replaceState(
      { view: "checkout", from: "cart" },
      "",
      "/checkout",
    );
    await montarCheckout();
    const gatilho2 = localizarGatilhoDoResumo()!;
    await act(async () => gatilho2.click());
    expect(gatilho2.getAttribute("aria-expanded")).toBe("true");
    await alterarPara2(true);
    await act(async () => {
      await esperarMicrotarefas();
    });
    await alterarPara2(false);
    await act(async () => {
      await esperarMicrotarefas();
    });
    const gatilhoAposVolta = localizarGatilhoDoResumo()!;
    expect(gatilhoAposVolta.getAttribute("aria-expanded")).toBe("false");
    expect(
      document.querySelector('[role="dialog"][aria-label="Resumo do pedido"]'),
    ).toBeNull();
  });

  it("item 1 (borda): cruzar <1024px -> >=1024px com painel FECHADO não chama history.back()", async () => {
    const { consulta, alterarPara } = criarConsultaDeMidia(false);
    vi.stubGlobal("matchMedia", () => consulta);

    await montarCheckout();
    const historyBackSpy = vi.spyOn(globalThis.history, "back");

    await alterarPara(true);
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(historyBackSpy).not.toHaveBeenCalled();
    expect(globalThis.history.state).toEqual({
      view: "checkout",
      from: "cart",
    });
  });

  it("item 1 (borda de corrida): pointerdown fora do painel seguido de resize imediato antes do popstate chama history.back() uma única vez", async () => {
    const { consulta, alterarPara } = criarConsultaDeMidia(false);
    vi.stubGlobal("matchMedia", () => consulta);

    await montarCheckout();
    const gatilho = localizarGatilhoDoResumo()!;
    await act(async () => {
      gatilho.click();
    });
    expect(globalThis.history.state).toEqual({ modal: "checkout-summary" });

    const historyBackSpy = vi.spyOn(globalThis.history, "back");
    await act(async () => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, cancelable: true }),
      );
      consulta.matches = true;
      // Notifica o resize no mesmo tick, antes do popstate do pointerdown chegar.
      await alterarPara(true);
      await esperarMicrotarefas();
    });

    expect(historyBackSpy).toHaveBeenCalledTimes(1);
    expect(globalThis.history.state).toEqual({
      view: "checkout",
      from: "cart",
    });
  });

  it("item 2: iniciar envio com painel aberto fecha o painel, trava o gatilho, substitui { modal: 'checkout-summary' } sem órfão e preserva o override de isSubmitting", async () => {
    const { consulta } = criarConsultaDeMidia(false);
    vi.stubGlobal("matchMedia", () => consulta);

    let resolverPedido!: (res: {
      id: string;
      totalAmount: number;
      discount: number;
    }) => void;
    createOrder.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverPedido = resolve;
        }),
    );

    await montarCheckout();
    await preencherDadosObrigatorios();

    const gatilho = localizarGatilhoDoResumo()!;
    await act(async () => {
      gatilho.click();
    });
    expect(gatilho.getAttribute("aria-expanded")).toBe("true");
    expect(globalThis.history.state).toEqual({ modal: "checkout-summary" });

    const historyBackSpy = vi.spyOn(globalThis.history, "back");
    const historyPushSpy = vi.spyOn(globalThis.history, "pushState");
    const historyReplaceSpy = vi.spyOn(globalThis.history, "replaceState");
    const botaoFinalizar = localizarBotaoFinalizar()!;
    expect(botaoFinalizar.disabled).toBe(false);

    // Clique direto (como teclado/Enter ou toque sintético) com o painel ainda aberto.
    await act(async () => {
      botaoFinalizar.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    // 1) Painel fechou (`aria-expanded` é síncrono ao estado, sem depender do
    //    fade-out de 200ms do AnimatePresence) e gatilho ficou desabilitado.
    expect(gatilho.getAttribute("aria-expanded")).toBe("false");
    expect(gatilho.disabled).toBe(true);
    // 2) Nenhum history.back() espúrio e nenhuma entrada duplicada empilhada:
    //    a entrada `{ modal: "checkout-summary" }` no topo foi substituída por
    //    `{ modal: "checkout-enviando" }` via replaceState.
    expect(historyBackSpy).not.toHaveBeenCalled();
    expect(historyPushSpy).not.toHaveBeenCalled();
    expect(historyReplaceSpy).toHaveBeenCalledWith(
      { modal: "checkout-enviando" },
      "",
      "/checkout",
    );
    expect(globalThis.history.state).toEqual({ modal: "checkout-enviando" });

    // 3) Tentar clicar no gatilho enquanto isSubmitting não reabre o painel nem rouba o Voltar.
    await act(async () => {
      gatilho.click();
    });
    expect(gatilho.getAttribute("aria-expanded")).toBe("false");

    // 4) Voltar durante isSubmitting executa a trava de envio, nunca o fechamento de painel.
    expect(backOverride).not.toBeNull();
    const pushesAntes = historyPushSpy.mock.calls.length;
    backOverride!();
    expect(toastInfo).toHaveBeenCalledWith(AVISO_ENVIO_DO_CHECKOUT_EM_CURSO);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(historyPushSpy.mock.calls.length).toBe(pushesAntes + 1);
    expect(historyPushSpy.mock.calls.at(-1)?.[0]).toEqual({
      modal: "checkout-enviando",
    });

    // 5) Ao concluir o pedido, entra na tela de sucesso sem navegação espúria e sem summary órfão.
    await act(async () => {
      resolverPedido({ id: "ped-envio-1", totalAmount: 25, discount: 0 });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    expect(document.body.textContent).toContain("Pedido recebido");
    expect(onNavigate).not.toHaveBeenCalled();
    expect(globalThis.history.state?.modal).not.toBe("checkout-summary");

    // Voltar na tela de sucesso navega para home.
    backOverride!();
    expect(onNavigate).toHaveBeenCalledWith("home");
  });

  it("item 2 (borda): createOrder resolvendo imediato (limparCompraCriada) com painel aberto limpa { modal: 'checkout-summary' } sem disparar history.back() nem expulsar da tela de sucesso", async () => {
    const { consulta } = criarConsultaDeMidia(false);
    vi.stubGlobal("matchMedia", () => consulta);

    await montarCheckout();
    await preencherDadosObrigatorios();

    const gatilho = localizarGatilhoDoResumo()!;
    await act(async () => {
      gatilho.click();
    });
    expect(globalThis.history.state).toEqual({ modal: "checkout-summary" });

    const historyBackSpy = vi.spyOn(globalThis.history, "back");
    await act(async () => {
      localizarBotaoFinalizar()!.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(document.body.textContent).toContain("Pedido recebido");
    expect(historyBackSpy).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(globalThis.history.state?.modal).not.toBe("checkout-summary");
  });

  it("item 2 (precedência): todas as travas de pagamento/envio (cartaoNoAr, isCancelandoPedido, isSubmitting, showSuccess || aguardandoPagamento) precedem o painel de resumo na cadeia onSetBackOverride", async () => {
    const fonte = readFileSync("src/views/customer/CheckoutView.tsx", "utf8");
    const inicioCadeia = fonte.indexOf("if (isAddressModalOpen) {");
    const fimCadeia = fonte.indexOf(
      "return () => onSetBackOverride(null);",
      inicioCadeia,
    );
    const cadeia = fonte.slice(inicioCadeia, fimCadeia);
    const posCartao = cadeia.indexOf("else if (cartaoNoAr)");
    const posCancelando = cadeia.indexOf("else if (isCancelandoPedido)");
    const posSubmitting = cadeia.indexOf("else if (isSubmitting)");
    const posSucesso = cadeia.indexOf(
      "else if (showSuccess || aguardandoPagamento)",
    );
    const posResumo = cadeia.search(
      /else if \((?:painelDeResumoAberto|isSummaryPanelOpen)/,
    );
    expect(posCartao).toBeGreaterThan(-1);
    expect(posCancelando).toBeGreaterThan(-1);
    expect(posSubmitting).toBeGreaterThan(-1);
    expect(posSucesso).toBeGreaterThan(-1);
    expect(posResumo).toBeGreaterThan(-1);
    expect(posCartao).toBeLessThan(posResumo);
    expect(posCancelando).toBeLessThan(posResumo);
    expect(posSubmitting).toBeLessThan(posResumo);
    expect(posSucesso).toBeLessThan(posResumo);
  });

  it("item 3: guarda de portal desconectado evita micro-render no slot do cabeçalho quando desconectado ou ao cruzar para desktop", async () => {
    const { consulta } = criarConsultaDeMidia(false);
    vi.stubGlobal("matchMedia", () => consulta);

    const cartInicial: CartItem[] = [
      { product: produto({ id: "p1", name: "Coxinha" }), quantity: 1 },
    ];
    await montarCheckout(cartInicial);
    expect(localizarGatilhoDoResumo()).toBeDefined();

    // Caso 3a: slot desconectado no mobile antes de o efeito atualizar -> re-render
    // desmonta imediatamente o portal em vez de continuar portando no nó desconectado.
    const slotDesconectado = slotDoHeader;
    slotDesconectado.remove();
    expect(slotDesconectado.isConnected).toBe(false);

    const cartAtualizado: CartItem[] = [
      { product: produto({ id: "p1", name: "Coxinha" }), quantity: 2 },
    ];
    await act(async () => {
      raiz.render(
        <CheckoutViewComponente
          cart={cartAtualizado}
          subtotal={40}
          shipping={5}
          total={45}
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    expect(slotDesconectado.querySelector("button")).toBeNull();

    // Caso 3b: recria o slot conectado no mobile, depois transita para desktop + remove
    // o slot no mesmo batch com atualização de cart — observa que nenhum texto novo
    // ("3 itens") é gravado dentro do nó desconectado durante a transição.
    slotDoHeader = document.createElement("div");
    slotDoHeader.id = HEADER_CENTER_SLOT_ID;
    document.body.appendChild(slotDoHeader);
    await act(async () => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await montarCheckout(cartInicial);
    expect(slotDoHeader.querySelector("button")?.textContent).toContain(
      "1 item",
    );

    const slotTransicao = slotDoHeader;
    const textosObservadosNoSlotDesconectado: string[] = [];
    const observador = new MutationObserver(() => {
      if (!slotTransicao.isConnected && slotTransicao.textContent) {
        textosObservadosNoSlotDesconectado.push(slotTransicao.textContent);
      }
    });
    observador.observe(slotTransicao, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    await act(async () => {
      consulta.matches = true;
      slotTransicao.remove();
      raiz.render(
        <CheckoutViewComponente
          cart={[
            { product: produto({ id: "p1", name: "Coxinha" }), quantity: 3 },
          ]}
          subtotal={60}
          shipping={5}
          total={65}
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    observador.disconnect();

    expect(
      textosObservadosNoSlotDesconectado.some((t) => t.includes("3 itens")),
    ).toBe(false);
    expect(slotTransicao.querySelector("button")).toBeNull();
  });
});
