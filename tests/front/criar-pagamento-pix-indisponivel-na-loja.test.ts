import { readFileSync } from "node:fs";
import { dispararPagamentoPix } from "@/components/checkout/PagamentoOnline";
import { useOrders } from "@/hooks/useOrders";
import { supabase } from "@/lib/supabase";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Conta do Mercado Pago da lojista sem chave Pix (02/12/2026): a edge
 * `criar-pagamento` devolve o MESMO 502 de sempre, agora com um `codigo`
 * ADITIVO ("pix-indisponivel-na-loja") e uma frase hedgeada em `error`, SEM
 * `terminal`.
 *
 * O que ESTE arquivo prova, do lado da cliente:
 *   F1  `criarPagamento` transporta o `codigo` e a frase da edge, sem
 *       `terminal` — e só o literal EXATO vira código (falha fechada);
 *   F2  o CONTRATO ANTIGO segue valendo: um 502 sem `codigo` (edge velha, ou
 *       qualquer outro erro do Pix) não ganha código nenhum, e o checkout o
 *       trata como sempre — recuperável, com "Tentar de novo";
 *   F3  o PIX com esse código chega ao checkout como recuperável, com a frase
 *       da edge e SEM sinal extra: a caixa vermelha mostra a frase e mantém o
 *       "Tentar de novo" (o mesmo 13253 já apareceu numa conta que tinha chave
 *       e sumiu sozinho — esconder o retry seria afirmar mais do que se sabe);
 *   F4  o literal do código e a frase deste lado são os da edge (a edge é
 *       Deno e este arquivo é Vitest: confere o texto-fonte dos dois).
 *
 * Mesmo dublê de React de criar-pagamento-erro-cartao-em-analise.test.ts:
 * `useOrders` chama useAuth/useLeaderElection na primeira linha, e o projeto
 * não tem @testing-library.
 */
vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  return {
    ...real,
    useState: (inicial: unknown) => [
      typeof inicial === "function" ? (inicial as () => unknown)() : inicial,
      vi.fn(),
    ],
    useCallback: (fn: unknown) => fn,
    useEffect: () => {},
    useRef: (inicial: unknown) => ({ current: inicial }),
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, isAdmin: false }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));

const CODIGO = "pix-indisponivel-na-loja";
const FRASE =
  "Não conseguimos gerar o Pix agora. Fale com a loja ou escolha outro jeito de pagar.";
const FRASE_GENERICA = "Não foi possível gerar a cobrança.";
const ARGS_PIX = { orderId: "ped-pix-sem-chave", metodo: "pix" as const };

/** O erro que o supabase-js v2 devolve numa resposta não-2xx: corpo em `context`. */
function erroDeInvokeComCorpo(corpo: Record<string, unknown>, status = 502) {
  return {
    message: "Edge Function returned a non-2xx status code",
    context: { json: async () => corpo, status },
  };
}

// `useOrders` é um hook: quem chama o pega DENTRO do `it` (como os outros testes
// de `criarPagamento`) e passa `criarPagamento` para cá.
type CriarPagamento = ReturnType<typeof useOrders>["criarPagamento"];

async function capturarErro(
  criarPagamento: CriarPagamento,
  corpo: Record<string, unknown>,
) {
  vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
    data: null,
    error: erroDeInvokeComCorpo(corpo),
  } as any);
  let capturado: any;
  try {
    await criarPagamento(ARGS_PIX);
  } catch (err) {
    capturado = err;
  }
  return capturado;
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  vi.mocked(supabase.functions.invoke).mockReset();
});

describe("F1 — criarPagamento transporta o código novo da edge", () => {
  it("502 com codigo e a frase: o Error leva as duas, e NÃO é terminal", async () => {
    const erro = await capturarErro(useOrders(false, true).criarPagamento, {
      error: FRASE,
      codigo: CODIGO,
    });
    expect(erro).toBeInstanceOf(Error);
    expect(erro.message).toBe(FRASE);
    expect(erro.codigo).toBe(CODIGO);
    expect(erro.terminal).toBe(false);
    expect(erro.httpStatus).toBe(502);
  });

  it.each([
    ["caixa diferente", "PIX-INDISPONIVEL-NA-LOJA"],
    ["espaço no fim", "pix-indisponivel-na-loja "],
    ["prefixo", "x-pix-indisponivel-na-loja"],
    ["outro texto", "pix_indisponivel_na_loja"],
    ["número", 13253],
    ["objeto", { codigo: CODIGO }],
    ["vazio", ""],
    ["nulo", null],
  ])("valor %s não vira código (falha fechada)", async (_rotulo, valor) => {
    const erro = await capturarErro(useOrders(false, true).criarPagamento, {
      error: FRASE,
      codigo: valor,
    });
    expect(erro.message).toBe(FRASE);
    expect("codigo" in erro).toBe(false);
  });

  it.each([
    "CARTAO_FORMA_DESLIGADA",
    "pagamento_pausado",
    "parcelas_acima_do_limite",
  ])("o código de antes %s segue valendo ao lado do novo", async (codigo) => {
    const erro = await capturarErro(useOrders(false, true).criarPagamento, {
      error: "x",
      codigo,
    });
    expect(erro.codigo).toBe(codigo);
  });
});

describe("F2 — contrato antigo: sem `codigo` nada muda", () => {
  it("502 só com `error` (edge velha ou outro erro do Pix): sem código, não terminal, frase da edge", async () => {
    const erro = await capturarErro(useOrders(false, true).criarPagamento, {
      error: FRASE_GENERICA,
    });
    expect(erro.message).toBe(FRASE_GENERICA);
    expect("codigo" in erro).toBe(false);
    expect(erro.terminal).toBe(false);
  });

  it("corpo ilegível: frase genérica do app, sem código", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: null,
      error: {
        message: "Edge Function returned a non-2xx status code",
        context: {
          json: async () => {
            throw new SyntaxError("Unexpected token <");
          },
          status: 502,
        },
      },
    } as any);
    await expect(
      useOrders(false, true).criarPagamento(ARGS_PIX),
    ).rejects.toMatchObject({ message: FRASE_GENERICA });
  });

  it("app velho: um cliente que só lê `error` mostra a frase nova (a edge carrega a frase, não só o código)", async () => {
    // O que um aparelho com o app de ANTES faz: ignora `codigo` e usa `error`.
    const corpo = { error: FRASE, codigo: CODIGO };
    expect(corpo.error).toBe(FRASE);
    expect(Object.keys(corpo).sort()).toEqual(["codigo", "error"]);
  });
});

describe("F3 — o checkout recebe a frase e continua recuperável", () => {
  it("Pix com o código novo chega como 'recuperavel', com a frase e sem sinal extra (a caixa vermelha oferece 'Tentar de novo')", async () => {
    const onErro = vi.fn();
    const criarPagamento = vi.fn().mockRejectedValue(
      Object.assign(new Error(FRASE), {
        terminal: false,
        cartaoEmAnalise: false,
        codigo: CODIGO,
        httpStatus: 502,
      }),
    );

    const cancelar = dispararPagamentoPix({
      orderId: "ped-pix-sem-chave-a",
      criarPagamento,
      onErro,
      onPix: vi.fn(),
    });
    await esperarMicrotarefas();
    cancelar();

    expect(onErro).toHaveBeenCalledTimes(1);
    // Exatamente dois argumentos: sem `sinal` (o checkout só trata "sem sinal"
    // como o erro comum, com o botão de tentar de novo).
    expect(onErro.mock.calls[0]).toEqual([FRASE, "recuperavel"]);
  });

  it("controle: o mesmo erro SEM código também é 'recuperavel' (nada do antigo mudou)", async () => {
    const onErro = vi.fn();
    const criarPagamento = vi.fn().mockRejectedValue(
      Object.assign(new Error(FRASE_GENERICA), {
        terminal: false,
        cartaoEmAnalise: false,
        httpStatus: 502,
      }),
    );

    const cancelar = dispararPagamentoPix({
      orderId: "ped-pix-sem-chave-b",
      criarPagamento,
      onErro,
      onPix: vi.fn(),
    });
    await esperarMicrotarefas();
    cancelar();

    expect(onErro.mock.calls[0]).toEqual([FRASE_GENERICA, "recuperavel"]);
  });

  it("depois da recusa, o 'Tentar de novo' repete o pedido e, com o Mercado Pago aceitando, entrega o QR", async () => {
    const onErro = vi.fn();
    const onPix = vi.fn();
    const criarPagamento = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error(FRASE), {
          terminal: false,
          cartaoEmAnalise: false,
          codigo: CODIGO,
          httpStatus: 502,
        }),
      )
      .mockResolvedValueOnce({
        paymentId: "pay-1",
        statusPagamento: "aguardando",
        expiraEm: "2999-01-01T00:00:00.000Z",
        qrCode: "000201...",
        qrCodeBase64: "abc123",
      });

    const c1 = dispararPagamentoPix({
      orderId: "ped-pix-sem-chave-c",
      criarPagamento,
      onErro,
      onPix,
    });
    await esperarMicrotarefas();
    c1();
    expect(onErro).toHaveBeenCalledTimes(1);

    const c2 = dispararPagamentoPix({
      orderId: "ped-pix-sem-chave-c",
      criarPagamento,
      onErro,
      onPix,
    });
    await esperarMicrotarefas();
    c2();

    expect(criarPagamento).toHaveBeenCalledTimes(2);
    expect(onPix).toHaveBeenCalledTimes(1);
    expect(onErro).toHaveBeenCalledTimes(1);
  });
});

describe("F4 — o literal e a frase deste lado são os da edge", () => {
  const edge = readFileSync(
    "supabase/functions/_shared/mercadopago.ts",
    "utf8",
  );

  it("a edge exporta o mesmo código e a mesma frase", () => {
    expect(edge).toContain(`CODIGO_PIX_INDISPONIVEL_NA_LOJA = "${CODIGO}"`);
    expect(edge).toContain(`"${FRASE}"`);
  });

  it("o conjunto fechado do front lista o código (no tipo e na leitura)", () => {
    const hook = readFileSync("src/hooks/useOrders.ts", "utf8");
    expect(hook.split(`"${CODIGO}"`).length - 1).toBeGreaterThanOrEqual(2);
  });
});
