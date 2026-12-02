// @vitest-environment jsdom
//
// Achado 5 da caçada de 26/10/2026: o cartão "Devolução de dinheiro" mostrava
// `error.message` CRU. Quando a internet cai, o navegador entrega
// "TypeError: Failed to fetch" e era isso que o lojista lia no aviso. A frase
// que a RPC escreve de propósito em português (valor maior que o disponível,
// "Cancele o pedido antes…") continua passando como veio — só a falha de rede,
// que chega em inglês, vira frase nossa (a mesma das outras telas de
// devolução: `mensagemDoErro`).
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SALDO = {
  total: 100,
  valor_estornado: 0,
  em_voo: 0,
  em_duvida: 0,
  manual: 0,
  disponivel: 100,
  reservado_por_fora: 0,
  linhas: [],
};
let respostaSolicitar: unknown;
let respostaPorFora: unknown;

function builderDeLinhas() {
  const b: Record<string, unknown> = {};
  b.select = vi.fn(() => b);
  b.eq = vi.fn(() => b);
  b.order = vi.fn(() => b);
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase.
  b.then = (resolve: unknown, reject?: unknown) =>
    Promise.resolve({ data: [], error: null }).then(
      resolve as never,
      reject as never,
    );
  return b;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => builderDeLinhas()),
    rpc: vi.fn((nome: string) => {
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({ data: SALDO, error: null });
      }
      if (nome === "registrar_estorno_manual_apos_espera") {
        return Promise.resolve(respostaPorFora);
      }
      return Promise.resolve(respostaSolicitar);
    }),
    functions: { invoke: vi.fn() },
  },
}));

const toastMock = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
};
vi.mock("sonner", () => ({ toast: toastMock }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Leitura {
  solicitarEstorno: (a: {
    amount: number;
    motivo: string;
    quantidadeVista: number;
  }) => Promise<void>;
  registrarPorForaAposEspera: (id: string) => Promise<boolean>;
  registrarEstornoManual: ReturnType<
    typeof import("@/hooks/useEstornosDoPedido").useEstornosDoPedido
  >["registrarEstornoManual"];
}
const raizes: Array<{ unmount: () => void }> = [];

async function montarSonda(orderId = "pedido-1") {
  const { useEstornosDoPedido } = await import("@/hooks/useEstornosDoPedido");
  const leituras: Leitura[] = [];
  function Sonda() {
    leituras.push(useEstornosDoPedido(orderId) as unknown as Leitura);
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  raizes.push(root);
  await act(async () => {
    root.render(createElement(Sonda));
  });
  await act(async () => {});
  return () => leituras[leituras.length - 1];
}

const FRASE_SEM_REDE =
  "Sem conexão com a internet. Confira a rede e tente de novo.";

beforeEach(() => {
  vi.clearAllMocks();
  respostaSolicitar = { data: { refund_id: "r-1" }, error: null };
  respostaPorFora = { data: null, error: null };
});

afterEach(() => {
  for (const r of raizes.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

it.each([
  { origem: undefined, rpcEsperada: "registrar_estorno_manual" },
  {
    origem: "maquininha" as const,
    rpcEsperada: "registrar_estorno_manual_com_origem",
  },
])(
  "estorno manual chama $rpcEsperada com a origem escolhida, se houver",
  async ({ origem, rpcEsperada }) => {
    const atual = await montarSonda();
    const { supabase } = await import("@/lib/supabase");
    vi.mocked(supabase.rpc).mockClear();

    await act(async () => {
      await atual().registrarEstornoManual(origem);
    });

    expect(supabase.rpc).toHaveBeenNthCalledWith(1, rpcEsperada, {
      p_order_id: "pedido-1",
      ...(origem === undefined ? {} : { p_origem_saida: origem }),
    });
  },
);

describe("useEstornosDoPedido — erro de rede vira frase em português", () => {
  it("devolver: 'TypeError: Failed to fetch' não chega ao lojista cru", async () => {
    respostaSolicitar = {
      data: null,
      error: { message: "TypeError: Failed to fetch" },
    };
    const atual = await montarSonda();

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 50,
        motivo: "",
        quantidadeVista: 0,
      });
    });

    expect(toastMock.error).toHaveBeenCalledWith(
      `Devolução do pedido #${numeroDoPedido("pedido-1")}: ${FRASE_SEM_REDE}`,
    );
    const dito = toastMock.error.mock.calls.map((c) => String(c[0])).join("\n");
    expect(dito).not.toMatch(/Failed to fetch|TypeError/);
  });

  it("devolver: a conexão CAI sem resposta (forma real do postgrest-js) — não manda 'tente de novo', manda conferir a lista relida", async () => {
    respostaSolicitar = {
      data: null,
      error: { message: "TypeError: Load failed", code: "" },
    };
    const atual = await montarSonda();
    const { supabase } = await import("@/lib/supabase");
    const leiturasAntes = vi
      .mocked(supabase.rpc)
      .mock.calls.filter(
        ([nome]) => nome === "pedido_reembolsos_e_saldo",
      ).length;

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 50,
        motivo: "",
        quantidadeVista: 0,
      });
    });

    expect(toastMock.error).not.toHaveBeenCalled();
    expect(toastMock.warning).toHaveBeenCalledWith(
      `Devolução do pedido #${numeroDoPedido("pedido-1")}: a conexão caiu antes da resposta. A devolução pode ter sido registrada: confira a lista abaixo antes de tocar de novo.`,
      { duration: 15_000 },
    );
    expect(
      vi
        .mocked(supabase.rpc)
        .mock.calls.filter(([nome]) => nome === "pedido_reembolsos_e_saldo")
        .length,
    ).toBeGreaterThan(leiturasAntes);
  });

  it("devolver: a frase em português da própria RPC passa como veio (não é trocada por genérica)", async () => {
    respostaSolicitar = {
      data: null,
      error: { message: "Cancele o pedido antes de devolver o dinheiro." },
    };
    const atual = await montarSonda();

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 50,
        motivo: "",
        quantidadeVista: 0,
      });
    });

    expect(toastMock.error).toHaveBeenCalledWith(
      `Devolução do pedido #${numeroDoPedido("pedido-1")}: Cancele o pedido antes de devolver o dinheiro.`,
    );
  });

  it("'Já devolvi por fora (depois de 7 dias)': o erro de rede também vira frase", async () => {
    respostaPorFora = {
      data: null,
      error: { message: "NetworkError when attempting to fetch resource." },
    };
    const atual = await montarSonda();

    let gravou: boolean | undefined;
    await act(async () => {
      gravou = await atual().registrarPorForaAposEspera("r-9");
    });

    expect(gravou).toBe(false);
    expect(toastMock.error).toHaveBeenCalledWith(
      `Devolução do pedido #${numeroDoPedido("pedido-1")}: ${FRASE_SEM_REDE}`,
    );
  });

  // L2-39 (02/12/2026): o site novo chegou numa loja cujo banco ficou para trás
  // e a função de devolução ainda não existe. A lojista lia "Não foi possível
  // concluir agora. Tente de novo." para sempre. Agora lê que a loja está em
  // atualização e que nada foi registrado — e NADA é chamado no lugar da função
  // que falta: recuar para a função antiga reabriria o pagamento em dobro que a
  // migration 20261674 fechou.
  it.each([
    {
      codigo: "PGRST202",
      message:
        "Could not find the function public.solicitar_estorno_com_estado_visto(p_amount, p_chave, p_motivo, p_order_id, p_quantidade_vista) in the schema cache",
    },
    {
      codigo: "42883",
      message:
        "function public.solicitar_estorno_com_estado_visto(uuid, numeric, text, text, integer) does not exist",
    },
  ])(
    "devolver com a função ausente no banco ($codigo): frase de atualização em andamento, sem recuo e com a mesma chave no próximo toque",
    async ({ codigo, message }) => {
      respostaSolicitar = { data: null, error: { message, code: codigo } };
      const atual = await montarSonda();
      const { supabase } = await import("@/lib/supabase");

      for (let toque = 0; toque < 2; toque++) {
        await act(async () => {
          await atual().solicitarEstorno({
            amount: 50,
            motivo: "",
            quantidadeVista: 0,
          });
        });
      }

      const frase =
        "A devolução ainda não está ativada nesta loja (atualização em andamento). Nada foi registrado. Tente de novo em alguns minutos.";
      expect(toastMock.error).toHaveBeenCalledTimes(2);
      expect(toastMock.error).toHaveBeenNthCalledWith(
        1,
        `Devolução do pedido #${numeroDoPedido("pedido-1")}: ${frase}`,
      );
      const dito = toastMock.error.mock.calls
        .map((c) => String(c[0]))
        .join("\n");
      expect(dito).not.toMatch(
        /Could not find|does not exist|schema cache|Tente de novo\.$/m,
      );

      // Só a função nova foi chamada, duas vezes: nenhuma outra de devolução
      // entrou no lugar dela.
      const chamadas = vi
        .mocked(supabase.rpc)
        .mock.calls.filter(([nome]) => /estorno/.test(String(nome)));
      expect(chamadas.map(([nome]) => nome)).toEqual([
        "solicitar_estorno_com_estado_visto",
        "solicitar_estorno_com_estado_visto",
      ]);
      // Nada foi gravado, então a intenção continua a mesma: o segundo toque
      // repete a chave do primeiro.
      const chaves = chamadas.map(
        ([, args]) => (args as { p_chave: string }).p_chave,
      );
      expect(chaves[0]).toBeTruthy();
      expect(chaves[1]).toBe(chaves[0]);
    },
  );

  it("devolver: 'Could not find the function' SEM código continua na frase genérica (a frase de atualização exige o código do banco)", async () => {
    respostaSolicitar = {
      data: null,
      error: {
        message:
          "Could not find the function public.solicitar_estorno_com_estado_visto in the schema cache",
      },
    };
    const atual = await montarSonda();

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 50,
        motivo: "",
        quantidadeVista: 0,
      });
    });

    expect(toastMock.error).toHaveBeenCalledWith(
      `Devolução do pedido #${numeroDoPedido("pedido-1")}: Não foi possível concluir agora. Tente de novo.`,
    );
  });

  it("erro sem mensagem nenhuma: cai numa frase nossa, não em 'undefined'", async () => {
    respostaSolicitar = { data: null, error: {} };
    const atual = await montarSonda();

    await act(async () => {
      await atual().solicitarEstorno({
        amount: 50,
        motivo: "",
        quantidadeVista: 0,
      });
    });

    const dito = String(toastMock.error.mock.calls[0]?.[0]);
    expect(dito).toContain(`#${numeroDoPedido("pedido-1")}`);
    expect(dito).not.toContain("undefined");
  });
});
