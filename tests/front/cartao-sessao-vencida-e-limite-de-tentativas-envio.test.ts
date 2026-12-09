// @vitest-environment jsdom
//
// CARTÃO — dois erros que a tela contava errado (caça 09/12/2026), provados
// em `enviarPagamentoComCartao`, a função que decide o que o erro da edge vira:
//
// 1. SESSÃO VENCIDA. Na janela em que a renovação do login falha, o POST sai
//    só com a chave pública: o gateway barra com 401 (a função nem rodou) ou a
//    edge responde 404 terminal "Pedido não encontrado." (não sabe de quem é o
//    pedido). Nos dois NADA foi cobrado. Antes, o 401 virava erro recuperável
//    SEM sinal (o CheckoutView marca "cobrança incerta" e esconde "Cancelar
//    pedido") e o 404 virava a frase final "Pedido não encontrado.".
// 2. LIMITE DE TENTATIVAS. O 409 `{ limiteDeTentativas: true }` da edge só
//    nasce onde a decisão já é CRIAR cobrança nova: nenhuma foi criada.
//
// CONTROLES (a proteção contra cobrança dupla NÃO pode enfraquecer): rede
// caída, 5xx, 404 com sessão viva, 404 sem a marca terminal e a forma
// desligada de verdade seguem exatamente como eram.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { enviarPagamentoComCartao } from "@/components/checkout/PagamentoComCartao";
import { AVISO_PIX_SEM_SESSAO } from "@/components/checkout/PagamentoOnline";
import { supabase } from "@/lib/supabase";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
    auth: { getSession: vi.fn() },
  },
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento: vi.fn() }),
}));

const SEM_SESSAO = { data: { session: null }, error: null } as never;
const COM_SESSAO = {
  data: { session: { access_token: "jwt-da-cliente" } },
  error: null,
} as never;

const entrada = {
  orderId: "ped-1",
  dados: {
    token: "TEST-ficticio-0000",
    payment_method_id: "master",
    installments: 1,
    payer: {
      email: "cliente@exemplo.com",
      identification: { type: "CPF", number: "123.456.789-09" },
    },
  },
  adicionais: { paymentTypeId: "credit_card" },
  config: { credito: true, debito: true, parcelasMax: 6 },
};

/** O Error no formato que `useOrders/criarPagamento` lança. */
function erroDaEdge(mensagem: string, campos: Record<string, unknown> = {}) {
  return Object.assign(new Error(mensagem), {
    terminal: false,
    cartaoEmAnalise: false,
    ...campos,
  });
}

function enviarComErro(erro: unknown) {
  const criar = vi.fn().mockRejectedValue(erro);
  return {
    criar,
    resultado: enviarPagamentoComCartao({ ...entrada, criarPagamento: criar }),
  };
}

beforeEach(() => {
  vi.mocked(supabase.auth.getSession).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sessão vencida no cartão: nada foi cobrado, a tela diz a frase certa", () => {
  it("401 do gateway: 'sessão venceu', recuperável, com sinal PRÓPRIO (nunca sem sinal), sem reler a sessão e sem repetir o POST", async () => {
    const { criar, resultado } = enviarComErro(
      erroDaEdge("Não foi possível gerar a cobrança.", { httpStatus: 401 }),
    );
    await expect(resultado).resolves.toEqual({
      tipo: "erro",
      mensagem: AVISO_PIX_SEM_SESSAO,
      categoria: "recuperavel",
      sinal: "sessaoVencida",
    });
    // 401 é sempre sessão: nem consulta o SDK. E o POST não se repete.
    expect(supabase.auth.getSession).not.toHaveBeenCalled();
    expect(criar).toHaveBeenCalledTimes(1);
  });

  it("404 terminal com a leitura local CONFIRMANDO que não há sessão: mesma frase, em vez de 'Pedido não encontrado.'", async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue(SEM_SESSAO);
    const { resultado } = enviarComErro(
      erroDaEdge("Pedido não encontrado.", {
        httpStatus: 404,
        terminal: true,
      }),
    );
    await expect(resultado).resolves.toEqual({
      tipo: "erro",
      mensagem: AVISO_PIX_SEM_SESSAO,
      categoria: "recuperavel",
      sinal: "sessaoVencida",
    });
  });

  it("CONTROLE: 404 terminal COM sessão viva é pedido alheio — segue terminal, como sempre foi", async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue(COM_SESSAO);
    const { resultado } = enviarComErro(
      erroDaEdge("Pedido não encontrado.", {
        httpStatus: 404,
        terminal: true,
      }),
    );
    await expect(resultado).resolves.toEqual({
      tipo: "erro",
      mensagem: "Pedido não encontrado.",
      categoria: "terminal",
      sinal: undefined,
    });
  });

  it("CONTROLE: 404 terminal e o SDK NÃO SABE dizer (lança): 'não sei' nunca vira 'sessão venceu'", async () => {
    vi.mocked(supabase.auth.getSession).mockRejectedValue(new Error("boom"));
    const { resultado } = enviarComErro(
      erroDaEdge("Pedido não encontrado.", {
        httpStatus: 404,
        terminal: true,
      }),
    );
    await expect(resultado).resolves.toMatchObject({
      tipo: "erro",
      mensagem: "Pedido não encontrado.",
      categoria: "terminal",
    });
  });

  it("CONTROLE: 404 SEM a marca terminal nem consulta a sessão — erro sem sinal, como sempre (o pai o trata como cobrança incerta)", async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue(SEM_SESSAO);
    const { resultado } = enviarComErro(
      erroDaEdge("Não encontrado.", { httpStatus: 404 }),
    );
    await expect(resultado).resolves.toEqual({
      tipo: "erro",
      mensagem: "Não encontrado.",
      categoria: "recuperavel",
      sinal: undefined,
    });
    expect(supabase.auth.getSession).not.toHaveBeenCalled();
  });

  it.each([
    ["502 do Mercado Pago/infra", { httpStatus: 502 }],
    ["503 sem verificação", { httpStatus: 503 }],
    ["500", { httpStatus: 500 }],
    ["rede caiu (sem status nenhum)", {}],
    ["conexão caiu sem resposta", { conexaoCaiu: true }],
  ])(
    "CONTROLE: %s continua erro recuperável SEM sinal — a cobrança segue incerta (nunca vira 'sessão venceu')",
    async (_nome, campos) => {
      vi.mocked(supabase.auth.getSession).mockResolvedValue(SEM_SESSAO);
      const { resultado } = enviarComErro(
        erroDaEdge("Não foi possível gerar a cobrança.", campos),
      );
      await expect(resultado).resolves.toEqual({
        tipo: "erro",
        mensagem: "Não foi possível gerar a cobrança.",
        categoria: "recuperavel",
        sinal: undefined,
      });
    },
  );

  it("CONTROLE: 401 que também diz 'cartão em análise' não é rebaixado a sessão vencida (o sinal mais forte vence)", async () => {
    const { resultado } = enviarComErro(
      erroDaEdge("Há um pagamento em análise.", {
        httpStatus: 401,
        cartaoEmAnalise: true,
      }),
    );
    await expect(resultado).resolves.toMatchObject({
      tipo: "erro",
      sinal: "cartaoEmAnalise",
    });
  });
});

describe("limite de tentativas do cartão: resultado próprio, nunca erro sem sinal", () => {
  const MENSAGEM_DA_EDGE =
    "Muitas tentativas com cartão. Para concluir, pague com PIX.";
  const CORPO_DO_409 = {
    codigo: "CARTAO_FORMA_DESLIGADA",
    limiteDeTentativas: true,
    httpStatus: 409,
  };

  it("o 409 da edge (mesmo código da forma desligada + limiteDeTentativas) vira 'limite-de-tentativas', não 'forma-desligada'", async () => {
    const { criar, resultado } = enviarComErro(
      erroDaEdge(MENSAGEM_DA_EDGE, CORPO_DO_409),
    );
    await expect(resultado).resolves.toEqual({ tipo: "limite-de-tentativas" });
    expect(criar).toHaveBeenCalledTimes(1);
  });

  it("CONTROLE: a forma desligada de verdade (sem a marca) segue 'forma-desligada' com o tipo enviado", async () => {
    const { resultado } = enviarComErro(
      erroDaEdge("Esta forma de pagamento não está disponível nesta loja.", {
        codigo: "CARTAO_FORMA_DESLIGADA",
        httpStatus: 409,
      }),
    );
    await expect(resultado).resolves.toEqual({
      tipo: "forma-desligada",
      tipoRecusado: "credit_card",
    });
  });

  it("CONTROLE: 'limiteDeTentativas' que não é o booleano true literal não conta", async () => {
    const { resultado } = enviarComErro(
      erroDaEdge(MENSAGEM_DA_EDGE, {
        codigo: "CARTAO_FORMA_DESLIGADA",
        limiteDeTentativas: "true",
      }),
    );
    await expect(resultado).resolves.toEqual({
      tipo: "forma-desligada",
      tipoRecusado: "credit_card",
    });
  });

  it.each([
    ["terminal", { terminal: true }, "terminal"],
    ["cartaoEmAnalise", { cartaoEmAnalise: true }, "recuperavel"],
  ])(
    "CONTROLE: se o MESMO erro traz '%s', o sinal mais forte vence e não vira limite",
    async (_nome, campos, categoria) => {
      const { resultado } = enviarComErro(
        erroDaEdge(MENSAGEM_DA_EDGE, { ...CORPO_DO_409, ...campos }),
      );
      await expect(resultado).resolves.toMatchObject({
        tipo: "erro",
        categoria,
      });
    },
  );
});
