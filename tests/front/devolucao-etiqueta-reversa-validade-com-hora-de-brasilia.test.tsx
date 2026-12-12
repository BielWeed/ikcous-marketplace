// @vitest-environment jsdom
//
// Lote 343 (4): o toast de sucesso ao gerar código de postagem reversa mostra
// DIA E HORA de `validade_ate` no fuso de Brasília (a edge devolve o instante
// ISO exato), nunca só o dia nem o fuso do aparelho.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDevolucaoAdmin } from "@/hooks/useDevolucoesAdmin";

const { rpc, invoke, toast } = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

vi.mock("sonner", () => ({ toast }));

const APROVADA = {
  id: "00000000-0000-4000-8000-000000000343",
  protocolo: "DV-ETIQUETA-343",
  order_id: "pedido-etiqueta-343",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  detalhe: null,
  resolucao_desejada: "reembolso",
  resolucao_final: null,
  modalidade: "nacional",
  metodo_retorno: "etiqueta_reversa",
  status: "aprovada",
  valor_itens: 100,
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
  entregue_em: "2026-11-15T15:00:00Z",
  prazo_ate: "2026-11-22",
  politica: null,
  created_at: "2026-11-16T15:00:00Z",
  aprovada_em: "2026-11-16T16:00:00Z",
  postada_em: null,
  recebida_em: null,
  concluida_em: null,
  encerrada_em: null,
  itens: [],
  eventos: [],
  pedido: null,
};

const fusoDaMaquina =
  process.env.TZ ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;

let raiz: Root;
let hospedeiro: HTMLDivElement;
let ficha: ReturnType<typeof useDevolucaoAdmin>;

function Sonda() {
  const lida = useDevolucaoAdmin(
    "00000000-0000-4000-8000-000000000343",
    vi.fn(),
  );
  useEffect(() => {
    ficha = lida;
  });
  return null;
}

describe("useDevolucaoAdmin — validade do código de postagem com dia e hora em Brasília", () => {
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-18T01:07:00.000Z"));
    vi.clearAllMocks();
    rpc.mockResolvedValue({ data: APROVADA, error: null });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => raiz.render(<Sonda />));
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    process.env.TZ = fusoDaMaquina;
  });

  it("exibe dia e hora de validade_ate no fuso de Brasília mesmo com aparelho em UTC", async () => {
    process.env.TZ = "UTC";
    // 25/11/2026 01:07 UTC = 24/11/2026 22:07 em Brasília (dia anterior).
    invoke.mockResolvedValueOnce({
      data: {
        ok: true,
        already: false,
        codigo_postagem: "PX343BR",
        etiqueta_url: "https://example.invalid/dace.pdf",
        me_reverse_id: "me-rev-343",
        validade_ate: "2026-11-25T01:07:00.000Z",
      },
      error: null,
    });

    await act(async () => {
      await ficha.gerarEtiquetaReversa();
    });

    expect(toast.success).toHaveBeenCalledTimes(1);
    const [mensagem] = toast.success.mock.calls[0] as [string];
    expect(mensagem).toMatch(
      /^Código de postagem gerado: PX343BR \(vale até 24\/11\/2026,? 22:07\)\. O cliente já vê no pedido\.$/,
    );
    expect(mensagem).not.toContain("25/11/2026");
    expect(mensagem).not.toContain("01:07");
  });

  it("sem validade_ate legível, não imprime parêntese vazio", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        ok: true,
        already: false,
        codigo_postagem: "PX343BR",
        etiqueta_url: "https://example.invalid/dace.pdf",
        me_reverse_id: "me-rev-343",
        validade_ate: "data-invalida",
      },
      error: null,
    });

    await act(async () => {
      await ficha.gerarEtiquetaReversa();
    });

    expect(toast.success).toHaveBeenCalledWith(
      "Código de postagem gerado: PX343BR. O cliente já vê no pedido.",
    );
  });
});
