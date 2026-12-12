// @vitest-environment jsdom
//
// Lote 376 — avisos na tela do cartão quando a loja muda a configuração:
// (1) desligar só crédito ou só débito com o formulário aberto explica por
//     que o formulário recomeça só com o tipo que sobrou;
// (3) recusa por limite de parcelas mostra o novo limite quando conhecido.
import {
  PagamentoComCartao,
  mensagemLimiteDeParcelas,
} from "@/components/checkout/PagamentoComCartao";
import {
  PagamentoOnline,
  avisoDeTipoDeCartaoDesligado,
} from "@/components/checkout/PagamentoOnline";
import {
  type ConfigDoCartao,
  esquecerConfigDoCartao,
} from "@/lib/config-do-cartao";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PEDIDO_A = "00000000-0000-4000-8000-000000000101";
const PEDIDO_B = "00000000-0000-4000-8000-000000000102";

const { criarPagamento, lerLinhaConfig } = vi.hoisted(() => ({
  criarPagamento: vi.fn(),
  lerLinhaConfig: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => lerLinhaConfig(tabela),
        }),
      }),
    }),
  },
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento }),
}));

const CHAVE_MP = "TEST-pub-00000000-0000-4000-8000-000000000001";

vi.mock("@/config/configuracaoDaLoja", () => ({
  chavePublicaMercadoPago: () => CHAVE_MP,
}));

vi.mock("@/components/checkout/sdk-mercado-pago", () => ({
  carregarSdkMercadoPago: () => Promise.resolve(),
}));

vi.mock("@/components/checkout/device-id-mercado-pago", () => ({
  carregarDeviceIdMercadoPago: () => {},
  lerDeviceIdDoMercadoPago: () => null,
  deviceIdValido: () => false,
}));

vi.mock("@/components/checkout/email-de-teste-do-mercado-pago", () => ({
  emailDeTesteDoMercadoPago: () => null,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface MontagemBrick {
  readonly tipos: string[];
  readonly maxInstallments: number;
  readonly onSubmit: (
    dados: Record<string, unknown>,
    adicionais?: Record<string, unknown>,
  ) => Promise<void>;
}

const montagensDoBrick: MontagemBrick[] = [];

function instalarMercadoPagoDeTeste() {
  montagensDoBrick.length = 0;
  // @ts-expect-error dublê do SDK global do Mercado Pago.
  globalThis.MercadoPago = class {
    bricks() {
      return {
        create: async (
          _tipo: string,
          _containerId: string,
          opcoes: {
            customization: {
              paymentMethods: {
                maxInstallments: number;
                types: { included: string[] };
              };
            };
            callbacks: {
              onReady: () => void;
              onSubmit: MontagemBrick["onSubmit"];
            };
          },
        ) => {
          const pm = opcoes.customization.paymentMethods;
          montagensDoBrick.push({
            tipos: pm.types.included,
            maxInstallments: pm.maxInstallments,
            onSubmit: opcoes.callbacks.onSubmit,
          });
          opcoes.callbacks.onReady();
          return { unmount: vi.fn() };
        },
      };
    }
  };
}

function dadosDoCartao(
  paymentTypeId: "credit_card" | "debit_card",
  installments = 1,
) {
  return {
    token: "tok-00000000-0000-4000-8000-000000000099",
    payment_method_id: "visa",
    installments,
    payer: {
      email: "cliente@exemplo.com",
      identification: { type: "CPF", number: "12345678909" },
    },
    __adicionais: { paymentTypeId },
  };
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("mensagens puras do lote 376", () => {
  it("monta a frase certa para crédito ou débito desligado", () => {
    expect(avisoDeTipoDeCartaoDesligado("credit_card")).toBe(
      "A loja desligou o crédito. Use débito ou PIX.",
    );
    expect(avisoDeTipoDeCartaoDesligado("debit_card")).toBe(
      "A loja desligou o débito. Use crédito ou PIX.",
    );
  });

  it("diz o novo limite de parcelas quando conhecido e cai no geral", () => {
    expect(mensagemLimiteDeParcelas(3)).toBe(
      "A loja agora aceita até 3 parcelas. Escolha de novo.",
    );
    expect(mensagemLimiteDeParcelas(1)).toBe(
      "A loja agora aceita só à vista (1 parcela). Escolha de novo.",
    );
    expect(mensagemLimiteDeParcelas(null)).toBe(
      "A loja mudou o número de parcelas. Escolha de novo.",
    );
    expect(mensagemLimiteDeParcelas(0)).toBe(
      "A loja mudou o número de parcelas. Escolha de novo.",
    );
  });
});

describe("PagamentoOnline — aviso quando a loja desliga só um tipo", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    esquecerConfigDoCartao();
    criarPagamento.mockReset();
    lerLinhaConfig.mockReset();
    instalarMercadoPagoDeTeste();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    // @ts-expect-error limpando o global entre testes.
    globalThis.MercadoPago = undefined;
    esquecerConfigDoCartao();
    vi.restoreAllMocks();
  });

  async function montarOnline(config: ConfigDoCartao, orderId = PEDIDO_A) {
    await act(async () => {
      raiz.render(
        <PagamentoOnline
          orderId={orderId}
          valor={120}
          metodo="cartao"
          configDoCartao={config}
          emailDoPagador="cliente@exemplo.com"
          onErro={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  it("avisa ao desligar só o crédito e remonta só com o débito", async () => {
    const erro = Object.assign(new Error("Forma desligada."), {
      codigo: "CARTAO_FORMA_DESLIGADA",
    });
    criarPagamento.mockRejectedValueOnce(erro);

    await montarOnline({ credito: true, debito: true, parcelasMax: 6 });
    expect(montagensDoBrick).toHaveLength(1);
    expect(montagensDoBrick[0].tipos).toEqual(["credit_card", "debit_card"]);

    const { __adicionais, ...dados } = dadosDoCartao("credit_card", 3);
    await act(async () => {
      await montagensDoBrick[0].onSubmit(dados, __adicionais).catch(() => {});
      await esperarMicrotarefas();
    });

    expect(montagensDoBrick).toHaveLength(2);
    expect(montagensDoBrick[1].tipos).toEqual(["debit_card"]);
    expect(hospedeiro.textContent).toContain(
      "A loja desligou o crédito. Use débito ou PIX.",
    );
  });

  it("avisa ao desligar só o débito e remonta só com o crédito", async () => {
    const erro = Object.assign(new Error("Forma desligada."), {
      codigo: "CARTAO_FORMA_DESLIGADA",
    });
    criarPagamento.mockRejectedValueOnce(erro);

    await montarOnline({ credito: true, debito: true, parcelasMax: 6 });
    const { __adicionais, ...dados } = dadosDoCartao("debit_card", 1);
    await act(async () => {
      await montagensDoBrick[0].onSubmit(dados, __adicionais).catch(() => {});
      await esperarMicrotarefas();
    });

    expect(montagensDoBrick).toHaveLength(2);
    expect(montagensDoBrick[1].tipos).toEqual(["credit_card"]);
    expect(hospedeiro.textContent).toContain(
      "A loja desligou o débito. Use crédito ou PIX.",
    );
  });

  it("avisa quando a prop perde só um tipo no mesmo pedido", async () => {
    await montarOnline({ credito: true, debito: true, parcelasMax: 6 });
    expect(hospedeiro.textContent).not.toContain("A loja desligou o crédito");

    await montarOnline({ credito: false, debito: true, parcelasMax: 1 });
    expect(hospedeiro.textContent).toContain(
      "A loja desligou o crédito. Use débito ou PIX.",
    );

    // Trocar de pedido não carrega o aviso do pedido anterior.
    await montarOnline(
      { credito: false, debito: true, parcelasMax: 1 },
      PEDIDO_B,
    );
    expect(hospedeiro.textContent).not.toContain("A loja desligou o crédito");
  });

  it("sem aviso falso quando a loja já começa só com débito", async () => {
    await montarOnline({ credito: false, debito: true, parcelasMax: 1 });
    expect(hospedeiro.textContent).not.toContain("A loja desligou");
  });

  it("cai em cartão indisponível quando os dois tipos desligam", async () => {
    const erro = Object.assign(new Error("Forma desligada."), {
      codigo: "CARTAO_FORMA_DESLIGADA",
    });
    criarPagamento.mockRejectedValueOnce(erro).mockRejectedValueOnce(erro);

    await montarOnline({ credito: true, debito: true, parcelasMax: 6 });
    const c = dadosDoCartao("credit_card", 1);
    await act(async () => {
      await montagensDoBrick[0].onSubmit(c, c.__adicionais).catch(() => {});
      await esperarMicrotarefas();
    });
    const d = dadosDoCartao("debit_card", 1);
    await act(async () => {
      await montagensDoBrick[1].onSubmit(d, d.__adicionais).catch(() => {});
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain(
      "O pagamento com cartão não está disponível nesta loja agora.",
    );
    expect(hospedeiro.textContent).not.toContain("A loja desligou o débito");
  });
});

describe("PagamentoComCartao — aviso de novo limite de parcelas", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    esquecerConfigDoCartao();
    criarPagamento.mockReset();
    lerLinhaConfig.mockReset();
    instalarMercadoPagoDeTeste();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    // @ts-expect-error limpando o global entre testes.
    globalThis.MercadoPago = undefined;
    esquecerConfigDoCartao();
    vi.restoreAllMocks();
  });

  async function montarCartao(config: ConfigDoCartao) {
    await act(async () => {
      raiz.render(
        <PagamentoComCartao
          orderId={PEDIDO_A}
          valor={120}
          config={config}
          emailDoPagador="cliente@exemplo.com"
          onErro={vi.fn()}
          onPagarComPix={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  it("diz o novo limite quando a releitura traz parcelas_max", async () => {
    const erro = Object.assign(new Error("Parcelas acima do limite."), {
      codigo: "parcelas_acima_do_limite",
    });
    criarPagamento.mockRejectedValueOnce(erro);
    lerLinhaConfig.mockResolvedValueOnce({
      data: { credito: true, debito: true, parcelas_max: 3 },
      error: null,
    });

    await montarCartao({ credito: true, debito: true, parcelasMax: 6 });
    const c = dadosDoCartao("credit_card", 6);
    await act(async () => {
      await montagensDoBrick[0].onSubmit(c, c.__adicionais).catch(() => {});
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain(
      "A loja agora aceita até 3 parcelas. Escolha de novo.",
    );
    expect(montagensDoBrick.at(-1)?.maxInstallments).toBe(3);
  });

  it("usa a frase geral quando a releitura das parcelas falha", async () => {
    const erro = Object.assign(new Error("Parcelas acima do limite."), {
      codigo: "parcelas_acima_do_limite",
    });
    criarPagamento.mockRejectedValueOnce(erro);
    lerLinhaConfig.mockResolvedValueOnce({
      data: null,
      error: { message: "rede indisponivel" },
    });

    await montarCartao({ credito: true, debito: true, parcelasMax: 6 });
    const c = dadosDoCartao("credit_card", 6);
    await act(async () => {
      await montagensDoBrick[0].onSubmit(c, c.__adicionais).catch(() => {});
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain(
      "A loja mudou o número de parcelas. Escolha de novo.",
    );
  });
});
