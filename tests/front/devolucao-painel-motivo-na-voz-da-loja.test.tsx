// @vitest-environment jsdom
//
// No PAINEL o motivo da devolução não pode falar como a cliente ("Recebi o
// produto errado"): a devolução pode ter sido registrada pela própria loja. A
// lista e a ficha usam os rótulos neutros; o valor gravado não muda, e o que a
// cliente vê continua igual.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CartaoDaDevolucao } from "@/components/admin/devolucoes/CartaoDaDevolucao";
import { DetalheDaDevolucao } from "@/components/admin/devolucoes/DetalheDaDevolucao";
import { rotuloMotivo } from "@/lib/devolucao";
import type {
  DevolucaoDetalhe,
  LinhaDevolucaoAdmin,
  MotivoDevolucao,
} from "@/types/devolucao";

const { estado } = vi.hoisted(() => ({
  estado: { detalhe: null as unknown },
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        in: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
    rpc: vi.fn(),
  },
}));

vi.mock("@/hooks/useDevolucoesAdmin", () => {
  const nada = async () => true;
  return {
    useDevolucaoAdmin: () => ({
      detalhe: estado.detalhe,
      fotos: new Map(),
      carregando: false,
      erro: false,
      emVoo: null,
      recarregar: async () => {},
      aprovar: nada,
      recusar: nada,
      marcarEmTransito: nada,
      marcarRecebida: nada,
      gerarEtiquetaReversa: nada,
      liberarVinculoReverso: nada,
      concluir: nada,
      reprovar: nada,
      cancelar: nada,
    }),
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NA_LOJA: ReadonlyArray<[MotivoDevolucao, string]> = [
  ["tamanho_pequeno", "Ficou pequeno"],
  ["tamanho_grande", "Ficou grande"],
  ["nao_gostei", "Não agradou"],
  ["cor_diferente", "Cor diferente do esperado"],
  ["desisti", "Desistência da compra"],
  ["defeito", "Veio com defeito"],
  ["avariado_no_transporte", "Chegou danificado"],
  ["produto_errado", "Produto errado"],
  ["faltando_peca", "Falta peça ou item"],
  ["diferente_do_anuncio", "Diferente do anúncio"],
  ["outro", "Outro motivo"],
];

function linha(motivo: MotivoDevolucao): LinhaDevolucaoAdmin {
  return {
    id: "d-1",
    protocolo: "DV261106-AAAAA",
    cliente_nome: "Maria Teste",
    status: "solicitada",
    tipo: "arrependimento",
    motivo,
    valor_itens: 100,
    prazo_ate: null,
    created_at: "2026-11-02T10:00:00Z",
  } as unknown as LinhaDevolucaoAdmin;
}

function detalhe(motivo: MotivoDevolucao): DevolucaoDetalhe {
  return {
    id: "d-1",
    protocolo: "DV261106-AAAAA",
    order_id: "o-1",
    tipo: "arrependimento",
    motivo,
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "recebida",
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
    entregue_em: "2026-11-01T15:00:00Z",
    prazo_ate: "2026-11-08",
    politica: null,
    created_at: "2026-11-02T10:00:00Z",
    aprovada_em: "2026-11-02T11:00:00Z",
    postada_em: null,
    recebida_em: "2026-11-03T12:00:00Z",
    concluida_em: null,
    encerrada_em: null,
    itens: [],
    eventos: [],
    pedido: {
      id: "o-1",
      total: 100,
      shipping: 0,
      payment_method: "online",
      payment_status: "pago",
      canal: "online",
      customer_name: "Maria Teste",
      whatsapp: "34999990000",
      shipping_label_id: null,
      shipping_option_id: null,
    },
  } as unknown as DevolucaoDetalhe;
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
});

describe("painel: o motivo da devolução não fala como a cliente", () => {
  it.each(NA_LOJA)("a lista mostra %s como %j", (motivo, rotulo) => {
    act(() => {
      raiz.render(
        <CartaoDaDevolucao
          linha={linha(motivo)}
          selecionada={false}
          agora={new Date("2026-11-03T12:00:00Z")}
          onAbrir={vi.fn()}
        />,
      );
    });
    const textos = Array.from(hospedeiro.querySelectorAll("p")).map(
      (p) => p.textContent,
    );
    expect(textos).toContain(rotulo);
  });

  it.each(NA_LOJA)("a ficha mostra %s como %j", async (motivo, rotulo) => {
    estado.detalhe = detalhe(motivo);
    await act(async () => {
      raiz.render(
        <DetalheDaDevolucao
          id="d-1"
          onFechar={vi.fn()}
          onMudou={vi.fn()}
          onSujoMudou={vi.fn()}
          onAbrirPedido={vi.fn()}
        />,
      );
    });
    const dt = Array.from(hospedeiro.querySelectorAll("dt")).find(
      (el) => el.textContent === "Motivo",
    );
    expect(dt?.nextElementSibling?.textContent).toBe(rotulo);
  });

  it("o texto da cliente continua na voz dela", () => {
    expect(rotuloMotivo("produto_errado")).toBe("Recebi o produto errado");
    expect(rotuloMotivo("nao_gostei")).toBe("Não gostei");
    expect(rotuloMotivo("desisti")).toBe("Desisti da compra");
  });
});
