// @vitest-environment jsdom
//
// Território 4 — Lote A (Achado 4): polling `verificarPagamento` em CheckoutView
// precisa de trava de consulta em voo no intervalo (sem empilhar em 3G), prazo
// de 12 s com abort do AbortSignal, cancelamento imediato no unmount e troca de
// orderId, retomada fresca em `visibilitychange` e `"Já paguei — verificar"`,
// além de compatibilidade defensiva com mocks sem `.abortSignal`.
import { AVISO_PIX_SEM_SESSAO } from "@/components/checkout/PagamentoOnline";
import { esquecerRecusaDoPagamentoPeloApp } from "@/lib/pagamento-pelo-app-na-sessao";
import { PRAZO_DA_CONSULTA_DO_CHECKOUT_MS } from "@/lib/prazo-da-requisicao";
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

interface RespostaPoll {
  data: {
    payment_status: string | null;
    expires_at: string | null;
    gateway_payment_id?: string | null;
    status?: string | null;
    metodo_online?: string | null;
    parcelas?: number | null;
  } | null;
  error: { message: string; code?: string } | null;
  status?: number;
}

interface ConsultaRegistrada {
  orderId: string;
  signal: AbortSignal | null;
  resolver: (res: RespostaPoll) => void;
  rejeitar: (erro: unknown) => void;
}

const ROTULO_VERIFICAR_PIX = "Já paguei — verificar";
const PIX_AINDA_NAO_CONFIRMADO =
  "Ainda não confirmado. Se você já pagou no banco, não pague de novo: aguarde aqui ou confira em Meus pedidos, na aba Em andamento ou no Histórico.";

const criarPagamento = vi.fn();
const verificarPix = vi.fn();
let tentativaPix = 0;

const createOrder = vi
  .fn()
  .mockResolvedValue({ id: "ped-999", totalAmount: 100 });
const updateOrderStatus = vi.fn().mockResolvedValue(undefined);
const clearCart = vi.fn();
const addToCart = vi.fn();
const confettiMock = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();

const mockUser = { id: "user-1" };

const fromSpy = vi.fn();
const consultasEmVoo: ConsultaRegistrada[] = [];
let proximaRespostaAutomatica: RespostaPoll | null = null;
let exporAbortSignalNoMock = true;
const retomadasPorId = new Map<
  string,
  {
    total: number;
    metodo_online: string;
    gateway_payment_id: string | null;
    payment_status: string;
    status: string;
    user_id: string;
    parcelas: number | null;
  }
>();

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
      whatsappNumber: "34999998888",
    },
    isLoaded: true,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () =>
    comReleituraDeEnderecos({
      addresses: [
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
      ],
      addAddress: vi.fn(),
      updateAddress: vi.fn(),
      loading: false,
    }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser, profile: null, loading: false }),
}));

const itemPadrao = {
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
    createdAt: new Date().toISOString(),
  },
  quantity: 1,
};
let mockCart = [itemPadrao];
let mockCartTotal = 100;

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: mockCart,
      cartTotal: mockCartTotal,
      shippingFee: 0,
      clearCart: () => {
        clearCart();
        mockCart = [];
        mockCartTotal = 0;
      },
      addToCart,
      selectedShippingOption: {
        id: "local-delivery",
        name: "Entrega Local",
        price: 0,
        deliveryDays: 1,
        provider: "local",
      },
      shippingCep: "38500-000",
    })),
  };
});
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ createOrder, updateOrderStatus, criarPagamento }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { ESTADO_PRONTO_SEM_CARTAO } = await import(
    "./duble-use-config-do-cartao"
  );
  return { useConfigDoCartao: () => ESTADO_PRONTO_SEM_CARTAO };
});
vi.mock("canvas-confetti", () => ({ default: confettiMock }));
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: (_colunas: string) => ({
        eq: (_coluna: string, valor: string) => {
          let signalCapturado: AbortSignal | null = null;
          const executarSingle = () => {
            fromSpy(tabela, valor);
            if (proximaRespostaAutomatica !== null) {
              const res = proximaRespostaAutomatica;
              return Promise.resolve(res);
            }
            let resolver!: (res: RespostaPoll) => void;
            let rejeitar!: (erro: unknown) => void;
            const promessa = new Promise<RespostaPoll>((res, rej) => {
              resolver = res;
              rejeitar = rej;
            });
            consultasEmVoo.push({
              orderId: valor,
              signal: signalCapturado,
              resolver,
              rejeitar,
            });
            return promessa;
          };
          const executarMaybeSingle = () => {
            const dados = retomadasPorId.get(valor) ?? null;
            return Promise.resolve({ data: dados, error: null });
          };
          const builderSemAbort = {
            single: executarSingle,
            maybeSingle: executarMaybeSingle,
          };
          if (!exporAbortSignalNoMock) {
            return builderSemAbort;
          }
          const builderComAbort = {
            abortSignal: (signal: AbortSignal) => {
              signalCapturado = signal;
              return builderComAbort;
            },
            single: executarSingle,
            maybeSingle: executarMaybeSingle,
          };
          return builderComAbort;
        },
      }),
    }),
  },
}));

// @ts-expect-error flag interna do React, como nos testes vizinhos.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type CheckoutViewProps = ComponentProps<typeof CheckoutView>;

let CheckoutViewComponente: ComponentType<CheckoutViewProps>;

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function localizarBotaoPorTexto(
  raiz: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function definirVisibilidade(estado: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    value: estado,
    configurable: true,
  });
}

beforeAll(async () => {
  const mod = await import("@/views/customer/CheckoutView");
  CheckoutViewComponente = mod.CheckoutView;
});

describe("CheckoutView — polling de pagamento: em voo, prazo, abort e prioridades", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    createOrder.mockClear();
    updateOrderStatus.mockClear();
    verificarPix.mockReset().mockResolvedValue({ verificacao: "pix" });
    criarPagamento.mockReset().mockImplementation(async ({ metodo }) => {
      if (metodo === "verificar") return verificarPix();
      if (metodo === "pix") {
        return {
          paymentId: `pix-ficticio-${++tentativaPix}`,
          statusPagamento: "aguardando",
          expiraEm: "2099-11-17T23:59:00Z",
          qrCode: "PIX-FICTICIO",
          qrCodeBase64: "abc123",
        };
      }
      throw new Error(`Método inesperado: ${metodo}`);
    });
    clearCart.mockClear();
    addToCart.mockClear();
    confettiMock.mockClear();
    onNavigate.mockClear();
    onSetBackOverride.mockClear();
    fromSpy.mockClear();
    consultasEmVoo.length = 0;
    proximaRespostaAutomatica = null;
    exporAbortSignalNoMock = true;
    retomadasPorId.clear();
    mockCart = [itemPadrao];
    mockCartTotal = 100;
    definirVisibilidade("visible");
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
    vi.useFakeTimers();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    esquecerRecusaDoPagamentoPeloApp();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function chegarNaTelaDeAguardarPagamento() {
    await act(async () => {
      raiz.render(
        <CheckoutViewComponente
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });

    const botaoOnline = localizarBotaoPorTexto(
      hospedeiro,
      "Pagar agora com PIX",
    )!;
    await act(async () => {
      botaoOnline.click();
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(420);
    });
    const botaoFinalizar = localizarBotaoPorTexto(
      document.body,
      "Finalizar Pedido",
    )!;
    await act(async () => {
      botaoFinalizar.click();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    fromSpy.mockClear();
    consultasEmVoo.length = 0;
  }

  it("em 3G (consulta do tick 1 pendente): avançar mais 10 s (tick 2) não dispara 2ª consulta em paralelo", async () => {
    await chegarNaTelaDeAguardarPagamento();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(consultasEmVoo).toHaveLength(1);
    expect(consultasEmVoo[0].signal).not.toBeNull();
    expect(consultasEmVoo[0].signal!.aborted).toBe(false);

    // Tick 2 (t = 20 s): consulta do tick 1 ainda está em voo (< 12 s) -> pula.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(consultasEmVoo).toHaveLength(1);
  });

  it("consulta pendurada por 12 s: estoura prazo, aborta signal, não marca sessão vencida, libera trava e próximo tick confirma pago", async () => {
    await chegarNaTelaDeAguardarPagamento();

    // t = 10 s: tick 1 dispara consulta pendurada.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    const primeira = consultasEmVoo[0];
    expect(primeira.signal).not.toBeNull();
    expect(primeira.signal!.aborted).toBe(false);

    // t = 21.999 ms (passou pelo tick 2 em t = 20 s, que foi pulado): ainda viva.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_CHECKOUT_MS - 1);
    });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(primeira.signal!.aborted).toBe(false);

    // t = 22.000 ms: prazo de 12 s esgota -> aborta signal e libera trava.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(primeira.signal!.aborted).toBe(true);
    expect(hospedeiro.textContent).not.toContain(AVISO_PIX_SEM_SESSAO);

    // Próximo tick do intervalo (t = 30.000 ms -> +8.000 ms): dispara nova consulta e confirma pago.
    proximaRespostaAutomatica = {
      data: { payment_status: "pago", expires_at: null },
      error: null,
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(fromSpy).toHaveBeenCalledTimes(2);
    expect(hospedeiro.textContent).toContain("Pagamento Confirmado");
    expect(hospedeiro.textContent).not.toContain(AVISO_PIX_SEM_SESSAO);
  });

  it("unmount com polling em voo: aborta signal imediatamente e ignora resposta tardia pago", async () => {
    await chegarNaTelaDeAguardarPagamento();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(consultasEmVoo).toHaveLength(1);
    const pendente = consultasEmVoo[0];
    expect(pendente.signal).not.toBeNull();
    expect(pendente.signal!.aborted).toBe(false);

    await act(async () => {
      raiz.unmount();
    });
    expect(pendente.signal!.aborted).toBe(true);

    // Resposta tardia de um transporte que ignorou o signal não quebra nem vaza timer.
    await act(async () => {
      pendente.resolver({
        data: { payment_status: "pago", expires_at: null },
        error: null,
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hospedeiro.textContent).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("troca de orderId com polling em voo: aborta signal do pedido antigo imediatamente e ignora resposta tardia pago", async () => {
    retomadasPorId.set("ped-1", {
      total: 100,
      metodo_online: "pix",
      gateway_payment_id: null,
      payment_status: "aguardando",
      status: "pending",
      user_id: "user-1",
      parcelas: null,
    });
    retomadasPorId.set("ped-2", {
      total: 200,
      metodo_online: "pix",
      gateway_payment_id: null,
      payment_status: "aguardando",
      status: "pending",
      user_id: "user-1",
      parcelas: null,
    });

    await act(async () => {
      raiz.render(
        <CheckoutViewComponente
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
          retomarPedidoId="ped-1"
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    fromSpy.mockClear();
    consultasEmVoo.length = 0;

    // Dispara tick 1 do pedido ped-1 (fica em voo).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(consultasEmVoo).toHaveLength(1);
    expect(consultasEmVoo[0].orderId).toBe("ped-1");
    expect(consultasEmVoo[0].signal).not.toBeNull();
    expect(consultasEmVoo[0].signal!.aborted).toBe(false);
    const pollingAntigo = consultasEmVoo[0];

    // Troca de orderId na mesma instância via retomada do ped-2.
    await act(async () => {
      raiz.render(
        <CheckoutViewComponente
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
          retomarPedidoId="ped-2"
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(pollingAntigo.signal!.aborted).toBe(true);

    // Resposta tardia de ped-1 dizendo 'pago' precisa ser ignorada na tela de ped-2.
    await act(async () => {
      pollingAntigo.resolver({
        data: { payment_status: "pago", expires_at: null },
        error: null,
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hospedeiro.textContent).not.toContain("Pagamento Confirmado");
    expect(hospedeiro.textContent).toContain("Finalize o pagamento");
  });

  it("visibilitychange com polling do intervalo pendurado em 3G: aborta o velho e abre leitura fresca que confirma pago sem esperar 10 s", async () => {
    await chegarNaTelaDeAguardarPagamento();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    const pollingVelho = consultasEmVoo[0];
    expect(pollingVelho.signal).not.toBeNull();
    expect(pollingVelho.signal!.aborted).toBe(false);

    // Volta para a aba 1 s depois (sem esperar o próximo tick de 10 s).
    proximaRespostaAutomatica = {
      data: { payment_status: "pago", expires_at: null },
      error: null,
    };
    definirVisibilidade("visible");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(pollingVelho.signal!.aborted).toBe(true);
    expect(fromSpy).toHaveBeenCalledTimes(2);
    expect(hospedeiro.textContent).toContain("Pagamento Confirmado");

    // Resposta tardia 401 do polling velho abortado não marca sessão vencida.
    await act(async () => {
      pollingVelho.resolver({
        data: null,
        error: { message: "JWT expired", code: "PGRST301" },
        status: 401,
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hospedeiro.textContent).not.toContain(AVISO_PIX_SEM_SESSAO);
  });

  it("'Já paguei — verificar' com polling do intervalo em voo: aborta o velho, faz leitura fresca e confirma Pagamento Confirmado", async () => {
    await chegarNaTelaDeAguardarPagamento();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    const pollingVelho = consultasEmVoo[0];
    expect(pollingVelho.signal).not.toBeNull();
    expect(pollingVelho.signal!.aborted).toBe(false);

    verificarPix.mockResolvedValueOnce({ verificacao: "pago" });
    proximaRespostaAutomatica = {
      data: { payment_status: "pago", expires_at: null },
      error: null,
    };

    const botaoVerificar = localizarBotaoPorTexto(
      hospedeiro,
      ROTULO_VERIFICAR_PIX,
    )!;
    expect(botaoVerificar).toBeDefined();

    await act(async () => {
      botaoVerificar.click();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(pollingVelho.signal!.aborted).toBe(true);
    expect(fromSpy).toHaveBeenCalledTimes(2);
    expect(hospedeiro.textContent).toContain("Pagamento Confirmado");
    expect(hospedeiro.textContent).not.toContain(PIX_AINDA_NAO_CONFIRMADO);
  });

  it("visibilitychange não interrompe leitura imediata ('Já paguei — verificar') em voo", async () => {
    await chegarNaTelaDeAguardarPagamento();

    verificarPix.mockResolvedValueOnce({ verificacao: "pago" });
    const botaoVerificar = localizarBotaoPorTexto(
      hospedeiro,
      ROTULO_VERIFICAR_PIX,
    )!;
    await act(async () => {
      botaoVerificar.click();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fromSpy).toHaveBeenCalledTimes(1);
    const leituraImediata = consultasEmVoo[0];
    expect(leituraImediata.signal).not.toBeNull();
    expect(leituraImediata.signal!.aborted).toBe(false);

    // Volta à aba enquanto a leitura imediata ainda está em voo -> não aborta nem duplica.
    definirVisibilidade("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(leituraImediata.signal!.aborted).toBe(false);
    expect(fromSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      leituraImediata.resolver({
        data: { payment_status: "pago", expires_at: null },
        error: null,
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hospedeiro.textContent).toContain("Pagamento Confirmado");
  });

  it("controle: mock sem .abortSignal funciona normalmente sem lançar erro", async () => {
    exporAbortSignalNoMock = false;
    proximaRespostaAutomatica = {
      data: { payment_status: "pago", expires_at: null },
      error: null,
    };
    await chegarNaTelaDeAguardarPagamento();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain("Pagamento Confirmado");
  });
});
