// @vitest-environment jsdom
//
// Devolução concluída (ou reembolso registrado por fora) muda os números de
// venda do painel — Relatórios desconta a devolução. Esses números ficam em
// cache de módulo por 30 s; sem limpar o cache aqui, a lojista que volta aos
// Relatórios logo depois via o número sem a devolução. Mesmo gesto que a
// anulação da venda do balcão já faz (`useAnularVendaDoBalcao`).
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDevolucaoAdmin } from "@/hooks/useDevolucoesAdmin";

const { rpc, invoke, limparCache } = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  limparCache: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke },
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
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "etiqueta_reversa",
    status: "recebida",
    valor_itens: 120,
    valor_frete_ida: 0,
    valor_reembolso: null,
    refund_id: null,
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
    concluida_em: null,
    encerrada_em: null,
    itens: [],
    eventos: [],
    pedido: null,
    ...extra,
  };
}

// Reembolso combinado por fora do Mercado Pago: sem `refund_id`, nada a enviar.
const CONCLUSAO_MANUAL = {
  id: "00000000-0000-4000-8000-00000000000a",
  status: "concluida",
  resolucao: "reembolso",
  valor_reembolso: 120,
  refund_id: null,
  reembolso_manual: true,
  reestocados: 0,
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
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}

function responder(porRpc: Map<string, unknown>) {
  rpc.mockImplementation((nome: string) => {
    if (nome === "devolucao_detalhe") {
      return Promise.resolve({ data: detalhe(), error: null });
    }
    if (porRpc.has(nome)) return Promise.resolve(porRpc.get(nome));
    return Promise.resolve({ data: null, error: null });
  });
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

describe("devolução concluída limpa o cache dos números do painel", () => {
  it("concluir com sucesso limpa o cache uma vez", async () => {
    responder(
      new Map([
        ["admin_devolucao_concluir", { data: CONCLUSAO_MANUAL, error: null }],
      ]),
    );
    await act(async () => raiz.render(<Sonda />));
    await drenar();
    expect(limparCache).not.toHaveBeenCalled();

    await act(async () => {
      await ficha.concluir({
        resolucao: "reembolso",
        itens: [],
        valorReembolso: 120,
        observacao: "",
      });
    });
    await drenar();

    expect(limparCache).toHaveBeenCalledTimes(1);
  });

  it("concluir recusado pelo banco NÃO limpa o cache (nada mudou)", async () => {
    responder(
      new Map([
        [
          "admin_devolucao_concluir",
          { data: null, error: { code: "P0001", message: "recusado" } },
        ],
      ]),
    );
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

    expect(limparCache).not.toHaveBeenCalled();
  });

  it("reembolso registrado por fora limpa o cache; se falhar, não", async () => {
    responder(
      new Map([
        [
          "admin_devolucao_reembolso_por_fora",
          { data: { ok: true }, error: null },
        ],
      ]),
    );
    await act(async () => raiz.render(<Sonda />));
    await drenar();

    await act(async () => {
      await ficha.registrarReembolsoPorFora("refund-1");
    });
    expect(limparCache).toHaveBeenCalledTimes(1);

    limparCache.mockClear();
    responder(
      new Map([
        [
          "admin_devolucao_reembolso_por_fora",
          { data: null, error: { code: "P0001", message: "recusado" } },
        ],
      ]),
    );
    await act(async () => {
      await expect(ficha.registrarReembolsoPorFora("refund-1")).rejects.toEqual(
        { code: "P0001", message: "recusado" },
      );
    });
    expect(limparCache).not.toHaveBeenCalled();
  });
});
