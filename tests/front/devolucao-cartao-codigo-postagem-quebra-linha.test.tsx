// @vitest-environment jsdom
//
// Cartão da devolução no pedido (DevolucaoDoPedidoCard): o código de postagem
// usava `truncate` ao lado dos botões Copiar e Etiqueta e saía cortado com
// reticências no celular. Deve aparecer inteiro, quebrando linha.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DevolucaoDetalhe } from "@/types/devolucao";

vi.mock("@/lib/supabase", () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CODIGO_LONGO = "PP12345678901234567890BR";

const devolucaoAprovada: DevolucaoDetalhe = {
  id: "d-postagem",
  protocolo: "DV261210-POSTA",
  order_id: "o-1",
  tipo: "arrependimento",
  motivo: "desisti",
  detalhe: null,
  resolucao_desejada: "reembolso",
  resolucao_final: null,
  modalidade: "nacional",
  metodo_retorno: "etiqueta_reversa",
  status: "aprovada",
  valor_itens: 100,
  valor_frete_ida: 20,
  valor_reembolso: null,
  refund_id: null,
  reembolso_manual: false,
  fotos: [],
  codigo_rastreio: null,
  codigo_postagem: CODIGO_LONGO,
  me_reverse_id: null,
  etiqueta_url: "https://exemplo.test/etiqueta.pdf",
  coleta_em: null,
  mensagem_loja: null,
  observacao_inspecao: null,
  entregue_em: null,
  prazo_ate: "2026-12-20",
  politica: null,
  created_at: "2026-12-10T12:00:00Z",
  aprovada_em: "2026-12-10T13:00:00Z",
  postada_em: null,
  recebida_em: null,
  concluida_em: null,
  encerrada_em: null,
  itens: [
    {
      id: "i-1",
      order_item_id: "oi-1",
      product_id: "p-1",
      variant_id: null,
      product_name: "Camiseta",
      image_url: null,
      quantidade: 1,
      valor_unitario: 100,
      condicao: null,
      reestocar: null,
      reestocado_em: null,
    },
  ],
  eventos: [],
  pedido: null,
};

describe("DevolucaoDoPedidoCard — código de postagem inteiro (quebrando linha)", () => {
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
  });

  it("exibe o código de postagem sem truncate e com quebra de linha (break-all)", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={devolucaoAprovada}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={vi.fn()}
        />,
      );
    });

    const codigo = hospedeiro.querySelector("code");
    expect(codigo).not.toBeNull();
    expect(codigo?.textContent).toBe(CODIGO_LONGO);
    const classes = (codigo?.className ?? "").split(/\s+/);
    expect(classes).not.toContain("truncate");
    expect(classes).toContain("break-all");
  });
});
