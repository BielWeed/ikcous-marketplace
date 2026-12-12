// @vitest-environment jsdom
//
// `registrarPorForaAposEspera` com rede pendurada: sem prazo, a trava de envio
// do pedido nunca soltava e todos os botoes de estorno ficavam bloqueados.
import { PRAZO_DAS_ACOES_DO_PEDIDO_MS } from "@/lib/prazo-da-requisicao";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArmazenamentoComCota } from "./helpers/armazenamento-com-cota";

const PEDIDO_ID = "11111111-1111-4111-8111-111111111111";
const REFUND_ID = "22222222-2222-4222-8222-222222222222";

const LINHA_SALDO_INICIAL = {
  id: REFUND_ID,
  status: "falhou",
  amount: 100,
  pode_ter_saido: true,
  por_fora_liberado_em: null,
  por_fora_apos_espera_liberado: true,
  substituida_por_manual: false,
  eh_pix: true,
};

const SALDO_INICIAL = {
  total: 100,
  valor_estornado: 0,
  em_voo: 0,
  em_duvida: 100,
  manual: 0,
  disponivel: 0,
  reservado_por_fora: 0,
  linhas: [LINHA_SALDO_INICIAL],
};

const LINHA_DETALHE = {
  id: REFUND_ID,
  amount: 100,
  status: "falhou",
  solicitado_por: "lojista",
  mp_status: null,
  mp_status_detail: null,
  tentativas: 1,
  ultimo_erro: null,
  motivo: null,
  created_at: "2026-12-01T10:00:00.000Z",
  concluido_em: null,
};

const h = vi.hoisted(() => ({
  linhas: [] as Record<string, unknown>[],
  saldo: null as unknown,
  respostaPorFora: null as null | (() => Promise<unknown>),
  leituras: 0,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.order = () => {
        h.leituras += 1;
        return Promise.resolve({ data: h.linhas, error: null });
      };
      return builder;
    },
    rpc: (nome: string) => {
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({ data: h.saldo, error: null });
      }
      if (nome === "registrar_estorno_manual_apos_espera") {
        return h.respostaPorFora
          ? h.respostaPorFora()
          : Promise.resolve({
              data: { resultado: "registrado" },
              error: null,
            });
      }
      return Promise.resolve({ data: null, error: null });
    },
    functions: {
      invoke: () => Promise.resolve({ data: null, error: null }),
    },
  },
}));

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Leitura {
  manual: number;
  emDuvida: number;
  enviando: boolean;
  registrarPorForaAposEspera: (refundId: string) => Promise<boolean>;
}

const raizes: Array<{ unmount: () => void }> = [];

async function passar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function montarSonda() {
  const { useEstornosDoPedido } = await import("@/hooks/useEstornosDoPedido");
  const leituras: Leitura[] = [];
  function Sonda() {
    leituras.push(useEstornosDoPedido(PEDIDO_ID) as unknown as Leitura);
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  raizes.push(root);
  await act(async () => {
    root.render(createElement(Sonda));
  });
  await passar(0);
  return () => leituras.at(-1) as Leitura;
}

function pendurada() {
  let resolver: (valor: unknown) => void = () => undefined;
  const promessa = new Promise<unknown>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "localStorage",
    new ArmazenamentoComCota(Number.POSITIVE_INFINITY),
  );
  vi.clearAllMocks();
  h.linhas = [LINHA_DETALHE];
  h.saldo = SALDO_INICIAL;
  h.respostaPorFora = null;
  h.leituras = 0;
});

afterEach(() => {
  for (const raiz of raizes.splice(0)) {
    act(() => {
      raiz.unmount();
    });
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useEstornosDoPedido — saida dos 7 dias com prazo", () => {
  it("pendurada: estoura em 20 s, avisa, rele e solta a trava", async () => {
    const pendente = pendurada();
    h.respostaPorFora = () => pendente.promessa;
    const atual = await montarSonda();
    expect(h.leituras).toBe(1);

    let acao: Promise<boolean> | null = null;
    await act(async () => {
      acao = atual().registrarPorForaAposEspera(REFUND_ID);
    });
    await passar(PRAZO_DAS_ACOES_DO_PEDIDO_MS - 1);
    expect(atual().enviando).toBe(true);
    expect(h.leituras).toBe(1);

    h.saldo = {
      ...SALDO_INICIAL,
      em_duvida: 0,
      manual: 100,
      linhas: [
        {
          ...LINHA_SALDO_INICIAL,
          por_fora_liberado_em: "2026-12-12T10:00:00.000Z",
          por_fora_apos_espera_liberado: false,
        },
      ],
    };
    await passar(1);

    await expect(acao).resolves.toBe(false);
    expect(atual().enviando).toBe(false);
    expect(h.leituras).toBe(2);
    expect(atual().manual).toBe(100);
    expect(atual().emDuvida).toBe(0);
    expect(toastMock.warning).toHaveBeenCalledTimes(1);
    expect(toastMock.warning.mock.calls[0]?.[0]).toMatch(
      /sem resposta da rede/i,
    );
    expect(toastMock.error).not.toHaveBeenCalled();

    await act(async () => {
      pendente.resolver({ data: { resultado: "registrado" }, error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.leituras).toBe(3);
    expect(toastMock.warning).toHaveBeenCalledTimes(1);
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("queda de conexao sem resposta avisa para conferir e rele", async () => {
    h.respostaPorFora = () =>
      Promise.resolve({
        data: null,
        error: { message: "TypeError: Load failed", code: "" },
      });
    const atual = await montarSonda();

    let gravou: boolean | undefined;
    await act(async () => {
      gravou = await atual().registrarPorForaAposEspera(REFUND_ID);
    });

    expect(gravou).toBe(false);
    expect(atual().enviando).toBe(false);
    expect(h.leituras).toBe(2);
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(toastMock.warning).toHaveBeenCalledTimes(1);
    expect(toastMock.warning.mock.calls[0]?.[0]).toMatch(
      /conexão caiu antes da resposta/,
    );
  });
});
