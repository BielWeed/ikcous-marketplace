// @vitest-environment jsdom
//
// CHECKOUT, tela do cartão — dois erros que a cliente lia errado (caça
// 09/12/2026), provados NO COMPONENTE QUE DESENHA o resultado: o CheckoutView
// monta o `PagamentoOnline` e o `PagamentoComCartao` DE VERDADE (só o SDK do
// Mercado Pago e o `criarPagamento` são dublês).
//
// 1. Sessão vencida (401 do gateway): nada foi cobrado. A tela dizia um erro
//    sem sinal e o CheckoutView marcava "cobrança incerta" — sumia o "Cancelar
//    pedido" e a cliente ia investigar uma cobrança que não existe.
// 2. Limite de tentativas do cartão (409 `limiteDeTentativas`): o cartão sumia
//    sem aviso, a frase dizia "não está disponível nesta loja" (falso) e a
//    cobrança ficava marcada como incerta.
//
// CONTROLES: o erro SEM status (rede/502) continua marcando a cobrança incerta,
// e uma cobrança que JÁ estava incerta continua incerta depois do limite — a
// proteção contra cobrança dupla não enfraquece.
//
// Andaime: o mesmo de checkout-view-cartao-forma-desligada.test.tsx.
import { act } from "react";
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

import { carregarSdkMercadoPago } from "@/components/checkout/sdk-mercado-pago";

const createOrder = vi.fn();
const updateOrderStatus = vi.fn();
const onNavigate = vi.fn();
const onSetBackOverride = vi.fn();
const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));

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
      whatsappNumber: undefined,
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

const mockUser = { id: "user-1", email: "cliente@exemplo.com" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser, profile: null, loading: false }),
}));

function carrinhoDeTeste() {
  return [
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
        createdAt: new Date().toISOString(),
      },
      quantity: 1,
    },
  ];
}
let mockCart = carrinhoDeTeste();

vi.mock("@/hooks/useCart", async () => {
  const { criarUseCartDeTeste } = await import("./duble-use-cart");
  return {
    useCart: criarUseCartDeTeste(() => ({
      cart: mockCart,
      cartTotal: 100,
      shippingFee: 20,
      clearCart: () => {
        mockCart = [];
      },
      addToCart: vi.fn(),
      selectedShippingOption: {
        id: "opt-mock",
        name: "Entrega Padrão",
        price: 20,
        deliveryDays: 3,
        provider: "flat_fee",
      },
      shippingCep: "38500-000",
    })),
  };
});

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({ validateCoupon: vi.fn() }),
}));

vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: () => ({ createOrder, updateOrderStatus, criarPagamento }),
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

// Identidades ESTÁVEIS (o estado `pronto` é memorizado por objeto).
const SO_CREDITO = { credito: true, debito: false, parcelasMax: 6 };
const CREDITO_E_DEBITO = { credito: true, debito: true, parcelasMax: 6 };
let mockConfigDoCartao = SO_CREDITO;
vi.mock("@/hooks/useConfigDoCartao", async () => {
  const { estadoPronto } = await import("./duble-use-config-do-cartao");
  return { useConfigDoCartao: () => estadoPronto(mockConfigDoCartao) };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({ data: { status: "pending" }, error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => true,
  lerFlagPagamentoOnline: (v: string | undefined) => v === "true",
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CODIGO = "CARTAO_FORMA_DESLIGADA";
const MENSAGEM_DO_LIMITE =
  "Muitas tentativas com cartão. Para concluir, pague com PIX.";
const AVISO_INDISPONIVEL =
  "O pagamento com cartão não está disponível nesta loja agora.";
const SESSAO_VENCIDA = "Sua sessão venceu.";
const CANCELAR = "Cancelar pedido";

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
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

function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function instalarSdkFalso() {
  const create = vi.fn(
    async (_brick: string, _container: string, _config: any) => ({
      unmount: vi.fn(),
    }),
  );
  // @ts-expect-error stub do SDK
  globalThis.MercadoPago = vi.fn(function MercadoPagoStub() {
    return { bricks: () => ({ create }) };
  });
  return create;
}

/** O Error no formato que `useOrders/criarPagamento` lança. */
function erroDaEdge(mensagem: string, campos: Record<string, unknown> = {}) {
  return Object.assign(new Error(mensagem), {
    terminal: false,
    cartaoEmAnalise: false,
    ...campos,
  });
}

/** O que a verificação (só consulta, sem cobrar) devolve: vaga livre. */
const VAGA_LIVRE = {
  verificacao: "livre",
  paymentId: null,
  expiraEm: "2999-01-01T00:00:00.000Z",
};

const erroDoGateway401 = () =>
  erroDaEdge("Não foi possível gerar a cobrança.", { httpStatus: 401 });
const erroDoLimite = () =>
  erroDaEdge(MENSAGEM_DO_LIMITE, {
    codigo: CODIGO,
    limiteDeTentativas: true,
    httpStatus: 409,
  });

beforeAll(async () => {
  const promessa = carregarSdkMercadoPago();
  // `load` só vale como "SDK chegou" com `MercadoPago` já construtor.
  const global = globalThis as { MercadoPago?: unknown };
  const anterior = global.MercadoPago;
  global.MercadoPago = function MercadoPago() {};
  document
    .querySelector("script[data-mp-sdk]")
    ?.dispatchEvent(new Event("load"));
  global.MercadoPago = anterior;
  await promessa;
});

describe("CheckoutView + PagamentoOnline de verdade — cartão: sessão vencida e limite de tentativas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let create: ReturnType<typeof instalarSdkFalso>;

  beforeEach(() => {
    vi.stubEnv("VITE_MP_PUBLIC_KEY", "TEST-000000-0000-0000-0000-000000000000");
    mockConfigDoCartao = SO_CREDITO;
    createOrder.mockReset().mockResolvedValue({ id: "ped-777" });
    updateOrderStatus.mockReset().mockResolvedValue(undefined);
    criarPagamento.mockReset();
    onNavigate.mockClear();
    mockCart = carrinhoDeTeste();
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
    create = instalarSdkFalso();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    // @ts-expect-error limpando o global entre testes
    globalThis.MercadoPago = undefined;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function chegarNoPagamentoComCartao() {
    const { CheckoutView } = await import("@/views/customer/CheckoutView");
    await act(async () => {
      raiz.render(
        <CheckoutView
          onNavigate={onNavigate}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      botaoPorTexto("Cartão de crédito")!.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      digitar("checkout-name", "Cliente Teste");
      digitar("checkout-tel", "34999999999");
      digitar("checkout-cpf", "11144477735");
      await esperarMicrotarefas();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
    });
    await act(async () => {
      botaoPorTexto("Finalizar Pedido")!.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  async function enviarCartao() {
    const chamada = create.mock.calls.at(-1);
    if (!chamada) throw new Error("O Brick não foi criado.");
    const { callbacks } = chamada[2];
    await act(async () => {
      callbacks.onReady();
    });
    await act(async () => {
      try {
        await callbacks.onSubmit(
          {
            token: "tok-teste",
            issuer_id: "25",
            payment_method_id: "master",
            transaction_amount: 120,
            installments: 1,
            payer: {
              email: "cliente@exemplo.com",
              identification: { type: "CPF", number: "11144477735" },
            },
          },
          { paymentTypeId: "credit_card" },
        );
      } catch {
        // O Brick recebe a recusa; o que importa é a tela.
      }
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  async function clicar(texto: string) {
    const botao = botaoPorTexto(texto);
    expect(botao, `o botão '${texto}' deveria estar na tela`).toBeDefined();
    await act(async () => {
      botao!.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  describe("sessão vencida (401 do gateway: a função nem rodou)", () => {
    it("diz 'Sua sessão venceu', NÃO marca cobrança incerta ('Cancelar pedido' continua lá) e não repete o POST", async () => {
      criarPagamento
        .mockRejectedValueOnce(erroDoGateway401())
        // Só para a versão SEM a correção falhar numa asserção (ela abre a
        // verificação, que consulta); com a correção ninguém consulta nada.
        .mockResolvedValue(VAGA_LIVRE);
      await chegarNoPagamentoComCartao();

      await enviarCartao();

      expect(hospedeiro.textContent).toContain(SESSAO_VENCIDA);
      expect(botaoPorTexto("Tentar de novo")).toBeDefined();
      // Cobrança incerta esconderia o botão e o trocaria por "Ver meus pedidos".
      expect(botaoPorTexto(CANCELAR)).toBeDefined();
      expect(botaoPorTexto("Ver meus pedidos")).toBeUndefined();
      // Sem sessão o PIX também não nasce: nenhuma saída de pagamento é oferecida.
      expect(botaoPorTexto("Pagar com PIX")).toBeUndefined();
      expect(criarPagamento).toHaveBeenCalledTimes(1);
    });

    it("CONTROLE: o MESMO erro sem status (rede caiu / 502) segue marcando a cobrança incerta — abre a verificação, sem 'Cancelar pedido'", async () => {
      criarPagamento
        .mockRejectedValueOnce(erroDaEdge("Não foi possível gerar a cobrança."))
        .mockResolvedValue(VAGA_LIVRE);
      await chegarNoPagamentoComCartao();

      await enviarCartao();
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await esperarMicrotarefas();
        });
      }

      // Cobrança incerta: a tela vira a VERIFICAÇÃO (só consulta), nunca a
      // frase de sessão, nunca "Cancelar pedido".
      expect(criarPagamento.mock.calls[1]?.[0]).toMatchObject({
        metodo: "verificar",
      });
      expect(hospedeiro.textContent).not.toContain(SESSAO_VENCIDA);
      expect(botaoPorTexto(CANCELAR)).toBeUndefined();
    });

    it("CONTROLE: 502 com status explícito também segue incerto", async () => {
      criarPagamento
        .mockRejectedValueOnce(
          erroDaEdge("Não foi possível gerar a cobrança.", { httpStatus: 502 }),
        )
        .mockResolvedValue(VAGA_LIVRE);
      await chegarNoPagamentoComCartao();

      await enviarCartao();
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await esperarMicrotarefas();
        });
      }

      expect(criarPagamento.mock.calls[1]?.[0]).toMatchObject({
        metodo: "verificar",
      });
      expect(hospedeiro.textContent).not.toContain(SESSAO_VENCIDA);
      expect(botaoPorTexto(CANCELAR)).toBeUndefined();
    });

    it("uma cobrança que JÁ era incerta continua incerta depois de um 401 (o marcador é por pedido e nunca desmarca)", async () => {
      criarPagamento
        .mockRejectedValueOnce(erroDaEdge("Erro de infraestrutura (502)."))
        .mockResolvedValueOnce(VAGA_LIVRE)
        .mockRejectedValueOnce(erroDoGateway401())
        .mockResolvedValue(VAGA_LIVRE);
      await chegarNoPagamentoComCartao();

      await enviarCartao();
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await esperarMicrotarefas();
        });
      }
      await clicar("Cartão de crédito");
      await enviarCartao();

      expect(criarPagamento).toHaveBeenCalledTimes(3);
      expect(hospedeiro.textContent).toContain(SESSAO_VENCIDA);
      expect(botaoPorTexto(CANCELAR)).toBeUndefined();
    });
  });

  describe("limite de tentativas do cartão (409 limiteDeTentativas)", () => {
    it("diz que são muitas tentativas (não que o cartão 'não está disponível'), oferece o PIX, e o PIX seguinte NÃO deixa a cobrança incerta", async () => {
      criarPagamento
        .mockRejectedValueOnce(erroDoLimite())
        .mockRejectedValueOnce(
          erroDaEdge("Não foi possível gerar a cobrança."),
        );
      await chegarNoPagamentoComCartao();

      await enviarCartao();

      expect(hospedeiro.textContent).toContain("Muitas tentativas com cartão");
      expect(hospedeiro.textContent).not.toContain(AVISO_INDISPONIVEL);
      expect(botaoPorTexto(CANCELAR)).toBeUndefined();
      // O PIX só nasce se ela tocar: a tela não cria cobrança sozinha.
      expect(criarPagamento).toHaveBeenCalledTimes(1);

      await clicar("Pagar com PIX");

      expect(criarPagamento).toHaveBeenCalledTimes(2);
      expect(criarPagamento.mock.calls[1][0]).toEqual({
        orderId: "ped-777",
        metodo: "pix",
      });
      expect(hospedeiro.textContent).toContain(
        "Não foi possível gerar a cobrança.",
      );
      // Sem cobrança incerta: "Cancelar pedido" volta (o contrário da forma
      // desligada, onde o cartão pode ter sido cobrado).
      expect(botaoPorTexto(CANCELAR)).toBeDefined();
    });

    it("tira crédito E débito juntos: o formulário NÃO é remontado só com o débito que sobraria", async () => {
      mockConfigDoCartao = CREDITO_E_DEBITO;
      criarPagamento.mockRejectedValueOnce(erroDoLimite());
      await chegarNoPagamentoComCartao();
      expect(create).toHaveBeenCalledTimes(1);

      await enviarCartao();

      expect(create).toHaveBeenCalledTimes(1);
      expect(hospedeiro.textContent).toContain("Muitas tentativas com cartão");
      expect(botaoPorTexto("Pagar com PIX")).toBeDefined();
    });

    it("CONTROLE: a forma desligada de verdade (sem a marca) segue a frase de sempre e o cartão esteve em cena (sem 'Cancelar pedido' depois do PIX)", async () => {
      criarPagamento
        .mockRejectedValueOnce(
          erroDaEdge(
            "Esta forma de pagamento não está disponível nesta loja.",
            {
              codigo: CODIGO,
              httpStatus: 409,
            },
          ),
        )
        .mockRejectedValueOnce(
          erroDaEdge("Não foi possível gerar a cobrança."),
        );
      await chegarNoPagamentoComCartao();

      await enviarCartao();

      expect(hospedeiro.textContent).toContain(AVISO_INDISPONIVEL);
      expect(hospedeiro.textContent).not.toContain("Muitas tentativas");

      await clicar("Pagar com PIX");

      expect(botaoPorTexto(CANCELAR)).toBeUndefined();
    });

    it("com cobrança JÁ incerta (502 ambíguo antes): o limite mostra a frase do limite mas nunca PIX nem 'Cancelar pedido', só 'Ver meus pedidos'", async () => {
      criarPagamento
        .mockRejectedValueOnce(erroDaEdge("Erro de infraestrutura (502)."))
        .mockResolvedValueOnce(VAGA_LIVRE)
        .mockRejectedValueOnce(erroDoLimite())
        .mockResolvedValue(VAGA_LIVRE);
      await chegarNoPagamentoComCartao();

      await enviarCartao();
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await esperarMicrotarefas();
        });
      }
      await clicar("Cartão de crédito");
      await enviarCartao();

      expect(criarPagamento).toHaveBeenCalledTimes(3);
      expect(hospedeiro.textContent).toContain("Muitas tentativas com cartão");
      expect(botaoPorTexto("Pagar com PIX")).toBeUndefined();
      expect(botaoPorTexto(CANCELAR)).toBeUndefined();
      expect(botaoPorTexto("Ver meus pedidos")).toBeDefined();
    });
  });
});
