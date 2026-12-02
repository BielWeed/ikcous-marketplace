// @vitest-environment jsdom
//
// Linha do tempo "Andamento" do cartão da devolução: o estado de cada etapa
// (feita, atual, pendente, encerrada) só existia em cor e ícone, e o rótulo
// das etapas futuras era zinc-400 sobre branco (2,57:1, abaixo dos 4,5:1 do AA).
// A irmã `OrderTimeline` já diz o estado em texto só para leitor de tela.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DevolucaoDetalhe } from "@/types/devolucao";

vi.mock("@/lib/supabase", () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function detalhe(extra: Partial<DevolucaoDetalhe> = {}): DevolucaoDetalhe {
  return {
    id: "d-1",
    protocolo: "DV1",
    order_id: "o-1",
    tipo: "arrependimento",
    motivo: "desisti",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: "reembolso",
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "concluida",
    valor_itens: 100,
    valor_frete_ida: 20,
    valor_reembolso: 50,
    refund_id: null,
    reembolso_manual: true,
    fotos: [],
    codigo_rastreio: null,
    codigo_postagem: null,
    me_reverse_id: null,
    etiqueta_url: null,
    coleta_em: null,
    mensagem_loja: null,
    observacao_inspecao: "Só a camiseta voltou no pacote.",
    entregue_em: null,
    prazo_ate: "2026-11-10",
    politica: null,
    created_at: "2026-11-01T12:00:00Z",
    aprovada_em: null,
    postada_em: null,
    recebida_em: null,
    concluida_em: "2026-11-03T12:00:00Z",
    encerrada_em: null,
    itens: [
      {
        id: "i-1",
        order_item_id: "oi-1",
        product_id: "p-1",
        variant_id: null,
        product_name: "Camiseta",
        image_url: null,
        quantidade: 2,
        valor_unitario: 50,
        condicao: "ausente",
        reestocar: false,
        reestocado_em: null,
      },
    ],
    eventos: [],
    pedido: null,
    ...extra,
  };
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
});

async function montar(extra: Partial<DevolucaoDetalhe> = {}) {
  const { DevolucaoDoPedidoCard } = await import(
    "@/components/devolucao/DevolucaoDoPedidoCard"
  );
  await act(async () => {
    raiz.render(
      <DevolucaoDoPedidoCard
        atual={detalhe(extra)}
        anteriores={[]}
        enderecoDaLoja={null}
        horarioDaLoja={null}
        onCancelar={vi.fn()}
        onInformarEnvio={vi.fn()}
      />,
    );
  });
}

function etapa(rotulo: string) {
  const rotuloEl = Array.from(
    hospedeiro.querySelectorAll('ol[aria-label="Andamento"] li > span'),
  ).find((s) => s.textContent === rotulo);
  return { rotuloEl, estadoEl: rotuloEl?.nextElementSibling };
}

describe("cartão da devolução: linha do tempo acessível", () => {
  it("etapas feita, atual e pendente dizem o estado em texto só para leitor de tela", async () => {
    await montar({ status: "aprovada", concluida_em: null });
    const feita = etapa("Solicitada").estadoEl;
    expect(feita?.classList.contains("sr-only")).toBe(true);
    expect(feita?.textContent).toBe("etapa concluída");
    const atual = etapa("Aprovada").estadoEl;
    expect(atual?.classList.contains("sr-only")).toBe(true);
    expect(atual?.textContent).toBe("etapa atual");
    const pendente = etapa("Concluída").estadoEl;
    expect(pendente?.classList.contains("sr-only")).toBe(true);
    expect(pendente?.textContent).toBe("etapa ainda não alcançada");
  });

  it("devolução concluída: todas as etapas dizem que foram concluídas", async () => {
    await montar({ status: "concluida" });
    const textos = Array.from(
      hospedeiro.querySelectorAll('ol[aria-label="Andamento"] li .sr-only'),
    ).map((el) => el.textContent);
    expect(textos.length).toBeGreaterThanOrEqual(4);
    expect(new Set(textos)).toEqual(new Set(["etapa concluída"]));
  });

  it("etapa que encerrou sem sucesso diz que encerrou", async () => {
    await montar({ status: "reprovada", concluida_em: null });
    const texto = Array.from(
      hospedeiro.querySelectorAll('ol[aria-label="Andamento"] li .sr-only'),
    ).at(-1)?.textContent;
    expect(texto).toBe("etapa encerrada");
  });

  it("rótulo da etapa pendente tem contraste AA (zinc-500, não zinc-400)", async () => {
    await montar({ status: "aprovada", concluida_em: null });
    const { rotuloEl } = etapa("Concluída");
    expect(rotuloEl).toBeDefined();
    expect(rotuloEl?.classList.contains("text-zinc-500")).toBe(true);
    expect(rotuloEl?.classList.contains("text-zinc-400")).toBe(false);
  });
});
