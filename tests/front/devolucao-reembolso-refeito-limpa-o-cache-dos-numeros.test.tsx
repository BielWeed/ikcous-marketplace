// @vitest-environment jsdom
//
// Refazer o reembolso ou registrar que devolveu por fora ("Tentar de novo",
// "Já devolvi por fora" e "Já devolvi por fora (depois de 7 dias)") chama o
// servidor direto em `ReembolsoDaDevolucao` e avisa a ficha por `aoMudar`.
// Sem limpar o cache dos números do painel ali — e de novo depois do
// `estornar-pagamento` na conclusão — Relatórios e CRM mostravam o número
// velho por até 30 s.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DetalheDaDevolucao } from "@/components/admin/devolucoes/DetalheDaDevolucao";
import { useDevolucaoAdmin } from "@/hooks/useDevolucoesAdmin";
import {
  BOTAO_POR_FORA_APOS_ESPERA,
  FRASE_DE_CONFIRMACAO_POR_FORA,
} from "@/lib/reembolso-em-duvida";

const { rpc, invoke, limparCache } = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  limparCache: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke },
    from: vi.fn(),
    storage: {
      from: () => ({
        createSignedUrl: () => Promise.resolve({ data: null, error: null }),
      }),
    },
  },
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: limparCache }));

function detalhe(extra: Record<string, unknown> = {}) {
  return {
    id: "00000000-0000-4000-8000-00000000000a",
    protocolo: "DV-dev-a",
    order_id: "pedido-a",
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: "reembolso",
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "concluida",
    valor_itens: 50,
    valor_frete_ida: 0,
    valor_reembolso: 50,
    refund_id: "refund-1",
    reembolso_manual: false,
    fotos: [],
    codigo_rastreio: null,
    codigo_postagem: null,
    me_reverse_id: null,
    etiqueta_url: null,
    coleta_em: null,
    mensagem_loja: null,
    observacao_inspecao: null,
    entregue_em: "2026-10-15T10:00:00Z",
    prazo_ate: "2026-10-22",
    politica: null,
    created_at: "2026-10-16T10:00:00Z",
    aprovada_em: "2026-10-16T11:00:00Z",
    postada_em: null,
    recebida_em: "2026-10-16T12:00:00Z",
    concluida_em: "2026-10-16T13:00:00Z",
    encerrada_em: null,
    itens: [],
    eventos: [],
    pedido: null,
    ...extra,
  };
}

function linhaDoSaldo(extra: Record<string, unknown> = {}) {
  return {
    id: "refund-1",
    status: "falhou",
    amount: 50,
    pode_ter_saido: false,
    por_fora_liberado_em: null,
    por_fora_apos_espera_liberado: false,
    substituida_por_manual: false,
    eh_pix: true,
    ...extra,
  };
}

function saldoCom(linhas: unknown[]) {
  return {
    total: 100,
    valor_estornado: 0,
    em_voo: 0,
    em_duvida: 0,
    manual: 0,
    disponivel: 100,
    reservado_por_fora: 0,
    linhas,
  };
}

const CONCLUSAO_PELO_APP = {
  id: "00000000-0000-4000-8000-00000000000a",
  status: "concluida",
  resolucao: "reembolso",
  valor_reembolso: 120,
  refund_id: "refund-1",
  reembolso_manual: false,
  reestocados: 1,
};

let raiz: Root;
let hospedeiro: HTMLDivElement;
let ficha: ReturnType<typeof useDevolucaoAdmin>;

function Sonda() {
  const lida = useDevolucaoAdmin(
    "00000000-0000-4000-8000-00000000000a",
    vi.fn(),
  );
  useEffect(() => {
    ficha = lida;
  });
  return null;
}

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

function botao(alvo: string): HTMLButtonElement | undefined {
  return Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").replace(/\s+/g, " ").includes(alvo),
  );
}

async function clicar(b: HTMLButtonElement | undefined) {
  expect(b).toBeDefined();
  await act(async () => {
    b?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await drenar();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rpc.mockReset();
  invoke.mockReset();
  limparCache.mockReset();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

describe("reembolso refeito ou por fora na devolução limpa o cache dos números", () => {
  it("'Tentar de novo' limpa o cache antes de recarregar a ficha e avisar a lista", async () => {
    const ordem: string[] = [];
    const onMudou = vi.fn(() => {
      ordem.push("onMudou");
    });
    limparCache.mockImplementation(() => {
      ordem.push("cache");
    });
    rpc.mockImplementation((nome: string) => {
      if (nome === "devolucao_detalhe") {
        ordem.push("recarregar");
        return Promise.resolve({ data: detalhe(), error: null });
      }
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({
          data: saldoCom([linhaDoSaldo()]),
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });
    invoke
      .mockResolvedValueOnce({
        data: { resultado: "reemitido", refund_id: "refund-2" },
        error: null,
      })
      .mockResolvedValueOnce({ data: { status: "concluido" }, error: null });
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );

    await act(async () => {
      raiz.render(
        <DetalheDaDevolucao
          id="00000000-0000-4000-8000-00000000000a"
          onFechar={vi.fn()}
          onMudou={onMudou}
          onSujoMudou={vi.fn()}
          onAbrirPedido={vi.fn()}
        />,
      );
    });
    await drenar();
    expect(limparCache).not.toHaveBeenCalled();

    ordem.length = 0;
    await clicar(botao("Tentar de novo"));

    expect(limparCache).toHaveBeenCalledTimes(1);
    expect(onMudou).toHaveBeenCalledTimes(1);
    expect(ordem).toEqual(["cache", "recarregar", "onMudou"]);
  });

  it("'Já devolvi por fora' limpa o cache antes de recarregar a ficha e avisar a lista", async () => {
    const ordem: string[] = [];
    const onMudou = vi.fn(() => {
      ordem.push("onMudou");
    });
    limparCache.mockImplementation(() => {
      ordem.push("cache");
    });
    rpc.mockImplementation((nome: string) => {
      if (nome === "devolucao_detalhe") {
        ordem.push("recarregar");
        return Promise.resolve({ data: detalhe(), error: null });
      }
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({
          data: saldoCom([linhaDoSaldo()]),
          error: null,
        });
      }
      if (nome === "admin_devolucao_reembolso_por_fora_com_origem") {
        return Promise.resolve({
          data: { resultado: "combinado" },
          error: null,
        });
      }
      return Promise.resolve({ data: [], error: null });
    });

    await act(async () => {
      raiz.render(
        <DetalheDaDevolucao
          id="00000000-0000-4000-8000-00000000000a"
          onFechar={vi.fn()}
          onMudou={onMudou}
          onSujoMudou={vi.fn()}
          onAbrirPedido={vi.fn()}
        />,
      );
    });
    await drenar();
    expect(limparCache).not.toHaveBeenCalled();

    await clicar(botao("Já devolvi por fora"));
    ordem.length = 0;

    const opcaoPix = Array.from(
      document.querySelectorAll('[role="dialog"] button'),
    ).find(
      (b): b is HTMLButtonElement =>
        b instanceof HTMLButtonElement &&
        Boolean(b.textContent?.includes("PIX ou transferência")),
    );
    await clicar(opcaoPix);

    expect(limparCache).toHaveBeenCalledTimes(1);
    expect(onMudou).toHaveBeenCalledTimes(1);
    expect(ordem).toEqual(["cache", "recarregar", "onMudou"]);
  });

  it("'Já devolvi por fora (depois de 7 dias)' limpa o cache antes de recarregar e avisar", async () => {
    const ordem: string[] = [];
    const onMudou = vi.fn(() => {
      ordem.push("onMudou");
    });
    limparCache.mockImplementation(() => {
      ordem.push("cache");
    });
    rpc.mockImplementation((nome: string) => {
      if (nome === "devolucao_detalhe") {
        ordem.push("recarregar");
        return Promise.resolve({ data: detalhe(), error: null });
      }
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({
          data: saldoCom([
            linhaDoSaldo({
              pode_ter_saido: true,
              por_fora_apos_espera_liberado: true,
            }),
          ]),
          error: null,
        });
      }
      if (nome === "admin_devolucao_reembolso_por_fora_apos_espera") {
        return Promise.resolve({
          data: { resultado: "combinado" },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });
    vi.stubGlobal(
      "prompt",
      vi.fn(() => FRASE_DE_CONFIRMACAO_POR_FORA),
    );

    await act(async () => {
      raiz.render(
        <DetalheDaDevolucao
          id="00000000-0000-4000-8000-00000000000a"
          onFechar={vi.fn()}
          onMudou={onMudou}
          onSujoMudou={vi.fn()}
          onAbrirPedido={vi.fn()}
        />,
      );
    });
    await drenar();
    expect(limparCache).not.toHaveBeenCalled();

    ordem.length = 0;
    await clicar(botao(BOTAO_POR_FORA_APOS_ESPERA));

    expect(limparCache).toHaveBeenCalledTimes(1);
    expect(onMudou).toHaveBeenCalledTimes(1);
    expect(ordem).toEqual(["cache", "recarregar", "onMudou"]);
  });

  it("concluir devolução com reembolso pelo app limpa o cache antes e depois do estornar-pagamento", async () => {
    let resolverEdge!: (v: { data: unknown; error: unknown }) => void;
    invoke.mockImplementation(
      () =>
        new Promise((resolver) => {
          resolverEdge = resolver;
        }),
    );
    rpc.mockImplementation((nome: string) => {
      if (nome === "devolucao_detalhe") {
        return Promise.resolve({
          data: detalhe({
            status: "recebida",
            resolucao_final: null,
            valor_reembolso: null,
            refund_id: null,
            concluida_em: null,
          }),
          error: null,
        });
      }
      if (nome === "admin_devolucao_concluir") {
        return Promise.resolve({ data: CONCLUSAO_PELO_APP, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    await act(async () => raiz.render(<Sonda />));
    await drenar();
    expect(limparCache).not.toHaveBeenCalled();

    let promessa!: Promise<unknown>;
    await act(async () => {
      promessa = ficha.concluir({
        resolucao: "reembolso",
        itens: [],
        valorReembolso: 120,
        observacao: "",
      });
      for (let i = 0; i < 15; i++) await Promise.resolve();
    });

    // Já limpou uma vez depois da RPC, enquanto o estorno ainda está no ar.
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(limparCache).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolverEdge({ data: { status: "concluido" }, error: null });
      await promessa;
    });
    await drenar();

    // Limpou de novo depois de o `estornar-pagamento` terminar.
    expect(limparCache).toHaveBeenCalledTimes(2);
  });

  it("concluir com reembolso pelo app limpa o cache depois do estornar-pagamento mesmo se a chamada falhar", async () => {
    invoke.mockRejectedValueOnce(new Error("falha de rede"));
    rpc.mockImplementation((nome: string) => {
      if (nome === "devolucao_detalhe") {
        return Promise.resolve({
          data: detalhe({
            status: "recebida",
            resolucao_final: null,
            valor_reembolso: null,
            refund_id: null,
            concluida_em: null,
          }),
          error: null,
        });
      }
      if (nome === "admin_devolucao_concluir") {
        return Promise.resolve({ data: CONCLUSAO_PELO_APP, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    await act(async () => raiz.render(<Sonda />));
    await drenar();

    await act(async () => {
      await ficha.concluir({
        resolucao: "reembolso",
        itens: [],
        valorReembolso: 120,
        observacao: "",
      });
    });
    await drenar();

    expect(limparCache).toHaveBeenCalledTimes(2);
  });
});
