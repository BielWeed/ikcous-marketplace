// @vitest-environment jsdom
//
// Ficha da devolução/troca no PAINEL: o link "WhatsApp" abre a conversa com o
// substantivo compatível com o tipo ("Sobre a sua troca" quando o tipo é
// "troca"; "Sobre a sua devolução" nos demais tipos) e só aparece quando o
// pedido tem telefone válido do cliente.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DevolucaoDetalhe, TipoDevolucao } from "@/types/devolucao";

const { estado } = vi.hoisted(() => ({
  estado: { detalhe: null as DevolucaoDetalhe | null },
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
      fotos: new Map<string, string>(),
      carregando: false,
      erro: false,
      emVoo: null,
      recarregar: async () => {},
      aprovar: nada,
      recusar: nada,
      marcarEmTransito: nada,
      marcarRecebida: nada,
      gerarEtiquetaReversa: nada,
      avisoDaEtiqueta: null,
      liberarVinculoReverso: nada,
      concluir: nada,
      registrarReembolsoPorFora: nada,
      reprovar: nada,
    }),
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function detalheDe(
  tipo: TipoDevolucao,
  whatsapp: string | null = "11900001234",
  protocolo = "DV261212-EX001",
): DevolucaoDetalhe {
  return {
    id: "dev-teste-1",
    protocolo,
    order_id: "ped-teste-1",
    tipo,
    motivo: "tamanho_pequeno",
    detalhe: null,
    resolucao_desejada: tipo === "troca" ? "troca" : "reembolso",
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "solicitada",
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
    entregue_em: "2026-12-01T15:00:00Z",
    prazo_ate: "2026-12-15",
    politica: null,
    created_at: "2026-12-02T10:00:00Z",
    aprovada_em: null,
    postada_em: null,
    recebida_em: null,
    concluida_em: null,
    encerrada_em: null,
    itens: [],
    eventos: [],
    pedido: {
      id: "ped-teste-1",
      total: 120,
      shipping: 0,
      payment_method: "online",
      payment_status: "pago",
      canal: "online",
      customer_name: "Cliente Exemplo",
      whatsapp,
      shipping_label_id: null,
      shipping_option_id: null,
    },
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  estado.detalhe = null;
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
});

async function montar(detalhe: DevolucaoDetalhe) {
  estado.detalhe = detalhe;
  const { DetalheDaDevolucao } = await import(
    "@/components/admin/devolucoes/DetalheDaDevolucao"
  );
  await act(async () => {
    raiz.render(
      <DetalheDaDevolucao
        id={detalhe.id}
        onFechar={vi.fn()}
        onMudou={vi.fn()}
        onSujoMudou={vi.fn()}
        onAbrirPedido={vi.fn()}
      />,
    );
  });
  await act(async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}

function linkWhatsapp(): HTMLAnchorElement | undefined {
  const links = Array.from(hospedeiro.querySelectorAll("a"));
  return links.find((a) => a.textContent?.includes("WhatsApp"));
}

describe("DetalheDaDevolucao — texto do link WhatsApp", () => {
  it("tipo troca diz Sobre a sua troca e não diz devolução", async () => {
    await montar(detalheDe("troca", "11900001234", "DV261212-TR001"));
    const link = linkWhatsapp();
    expect(link).toBeDefined();
    const href = decodeURIComponent(link?.getAttribute("href") ?? "");
    expect(href).toContain("https://wa.me/5511900001234?text=");
    expect(href).toContain("Sobre a sua troca");
    expect(href).toContain("DV261212-TR001");
    expect(href).not.toContain("devolução");
  });

  it.each<TipoDevolucao>(["arrependimento", "vicio"])(
    "tipo %s abre dizendo Sobre a sua devolução",
    async (tipo) => {
      await montar(detalheDe(tipo, "11900001234", "DV261212-DV001"));
      const link = linkWhatsapp();
      expect(link).toBeDefined();
      const href = decodeURIComponent(link?.getAttribute("href") ?? "");
      expect(href).toContain("https://wa.me/5511900001234?text=");
      expect(href).toContain("Sobre a sua devolução");
      expect(href).toContain("DV261212-DV001");
      expect(href).not.toContain("Sobre a sua troca");
    },
  );

  it("sem telefone do cliente o link WhatsApp não aparece", async () => {
    await montar(detalheDe("troca", null, "DV261212-TR002"));
    expect(linkWhatsapp()).toBeUndefined();
  });
});
