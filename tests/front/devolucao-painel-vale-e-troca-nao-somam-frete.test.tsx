// @vitest-environment jsdom
//
// Regra da casa (migration 20261658000000): o frete de ida só volta com
// reembolso — nunca em vale-troca nem em troca.
// Antes:
//  - AcoesDaDevolucao somava `valor_frete_ida` em "Valor sugerido do vale" e
//    ainda avisava "Frete não incluído" quando um item faltava no vale;
//  - DetalheDaDevolucao exibia a linha "Frete de ida" na seção Itens mesmo
//    quando a resolução (escolhida na conclusão, final ou desejada) era vale
//    ou troca.
// Reembolso continua idêntico.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FichaDaDevolucao } from "@/hooks/useDevolucoesAdmin";
import type { DevolucaoDetalhe } from "@/types/devolucao";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke: vi.fn() },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function item(
  id: string,
  nome: string,
  quantidade: number,
  valor_unitario: number,
) {
  return {
    id,
    order_item_id: `o-${id}`,
    product_id: `p-${id}`,
    variant_id: null,
    product_name: nome,
    image_url: null,
    quantidade,
    valor_unitario,
    condicao: null,
    reestocar: null,
    reestocado_em: null,
  };
}

function detalheComFrete(
  over: Partial<DevolucaoDetalhe> = {},
): DevolucaoDetalhe {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    protocolo: "DV261201-FRETE",
    order_id: "ord-frete-1",
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "recebida",
    valor_itens: 100,
    valor_frete_ida: 20,
    valor_reembolso: null,
    refund_id: null,
    reembolso_manual: false,
    fotos: [],
    codigo_rastreio: "AB123456789BR",
    codigo_postagem: null,
    me_reverse_id: null,
    etiqueta_url: null,
    coleta_em: null,
    mensagem_loja: null,
    observacao_inspecao: null,
    entregue_em: "2026-11-28T15:00:00Z",
    prazo_ate: "2026-12-05",
    politica: null,
    created_at: "2026-11-29T10:00:00Z",
    aprovada_em: "2026-11-29T11:00:00Z",
    postada_em: "2026-11-29T12:00:00Z",
    recebida_em: "2026-11-30T12:00:00Z",
    concluida_em: null,
    encerrada_em: null,
    itens: [item("a", "Camiseta azul", 1, 50), item("b", "Calça preta", 1, 50)],
    eventos: [],
    pedido: {
      id: "ord-frete-1",
      total: 120,
      shipping: 20,
      payment_method: "online",
      payment_status: "pago",
      canal: "online",
      customer_name: "Maria",
      whatsapp: "34999999999",
      shipping_label_id: null,
      shipping_option_id: null,
    },
    ...over,
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replace(/\s+/g, " ");

const botao = (rotulo: string) =>
  Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => normalizar(b.textContent).trim() === rotulo,
  );

const condicaoDe = (produto: string, rotulo: string) => {
  const grupo = hospedeiro.querySelector(
    `[role="group"][aria-label="Condição de ${produto}"]`,
  );
  return Array.from(grupo?.querySelectorAll("button") ?? []).find(
    (b) => normalizar(b.textContent).trim() === rotulo,
  );
};

async function clicar(el: HTMLElement | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.click();
    await Promise.resolve();
  });
}

describe("Devolução no painel — vale-troca e troca nunca somam o frete de ida", () => {
  it("AcoesDaDevolucao: com tudo voltando, reembolso soma o frete (R$ 120,00) mas vale-troca sugere só os itens (R$ 100,00) e troca não mostra frete", async () => {
    const { AcoesDaDevolucao } = await import(
      "@/components/admin/devolucoes/AcoesDaDevolucao"
    );
    const detalhe = detalheComFrete();
    const ficha: FichaDaDevolucao = {
      detalhe,
      fotos: new Map(),
      carregando: false,
      erro: false,
      naoEncontrada: false,
      emVoo: null,
      recarregar: vi.fn(),
      aprovar: vi.fn(),
      recusar: vi.fn(),
      marcarEmTransito: vi.fn(),
      marcarRecebida: vi.fn(),
      gerarEtiquetaReversa: vi.fn(),
      avisoDaEtiqueta: null,
      liberarVinculoReverso: vi.fn(),
      concluir: vi.fn().mockResolvedValue({}),
      registrarReembolsoPorFora: vi.fn(),
      reprovar: vi.fn(),
      desfazerRegistro: vi.fn(),
    };

    await act(async () => {
      raiz.render(
        <AcoesDaDevolucao
          ficha={ficha}
          detalhe={detalhe}
          onSujoMudou={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await clicar(botao("Concluir"));
    await clicar(condicaoDe("Camiseta azul", "Nova, sem uso"));
    await clicar(condicaoDe("Calça preta", "Nova, sem uso"));

    // Controle positivo: reembolso continua somando o frete de ida (100 + 20).
    const campoValor =
      hospedeiro.querySelector<HTMLInputElement>("#devolucao-valor");
    expect(campoValor?.value).toBe("120,00");
    expect(normalizar(hospedeiro.textContent)).toContain(
      "+ frete de ida R$ 20,00",
    );

    // Vale-troca: valor sugerido = R$ 100,00 (sem frete de ida).
    await clicar(botao("Vale-troca"));
    const textoVale = normalizar(
      hospedeiro.querySelector('[data-testid="valor-sugerido-do-vale"]')
        ?.textContent,
    );
    expect(textoVale).toContain("Valor sugerido do vale: R$ 100,00");
    expect(textoVale).not.toContain("120,00");
    expect(textoVale).not.toContain("frete de ida");

    // Com item "Não veio" no vale: desconta o item e não menciona frete.
    await clicar(condicaoDe("Calça preta", "Não veio"));
    const textoValeParcial = normalizar(
      hospedeiro.querySelector('[data-testid="valor-sugerido-do-vale"]')
        ?.textContent,
    );
    const aviso = normalizar(
      hospedeiro.querySelector('[data-testid="aviso-item-fora-do-valor"]')
        ?.textContent,
    );
    expect(textoValeParcial).toContain("Valor sugerido do vale: R$ 50,00");
    expect(aviso).not.toContain("Frete não incluído");

    // Troca: não soma nem menciona frete.
    await clicar(botao("Troca"));
    expect(normalizar(hospedeiro.textContent)).not.toContain("frete de ida");
    expect(
      normalizar(
        hospedeiro.querySelector('[data-testid="aviso-item-fora-do-valor"]')
          ?.textContent,
      ),
    ).not.toContain("Frete não incluído");
  });

  it("DetalheDaDevolucao: oculta 'Frete de ida' na seção Itens quando a lojista escolhe vale-troca ou troca na conclusão, e mantém no reembolso", async () => {
    const { DetalheDaDevolucao } = await import(
      "@/components/admin/devolucoes/DetalheDaDevolucao"
    );
    rpc.mockImplementation((nome: string) => {
      if (nome === "devolucao_detalhe") {
        return Promise.resolve({ data: detalheComFrete(), error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    await act(async () => {
      raiz.render(
        <DetalheDaDevolucao
          id="00000000-0000-4000-8000-000000000001"
          onFechar={vi.fn()}
          onMudou={vi.fn()}
          onSujoMudou={vi.fn()}
          onAbrirPedido={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const secaoItens = () =>
      normalizar(
        hospedeiro.querySelector('[data-devolucoes-secao="itens"]')
          ?.textContent,
      );

    // Solicitada como reembolso: mostra o frete de ida.
    expect(secaoItens()).toContain("Frete de ida");
    expect(secaoItens()).toContain("R$ 20,00");

    // Abre conclusão e muda para Vale-troca: a ficha não mostra mais o frete.
    await clicar(botao("Concluir"));
    await clicar(botao("Vale-troca"));
    expect(secaoItens()).not.toContain("Frete de ida");
    expect(
      normalizar(
        hospedeiro.querySelector('[data-testid="valor-sugerido-do-vale"]')
          ?.textContent,
      ),
    ).toContain("R$ 100,00");

    // Muda para Troca: continua sem frete de ida.
    await clicar(botao("Troca"));
    expect(secaoItens()).not.toContain("Frete de ida");

    // Volta para Reembolso: frete de ida reaparece.
    await clicar(botao("Reembolso"));
    expect(secaoItens()).toContain("Frete de ida");
    expect(secaoItens()).toContain("R$ 20,00");
  });

  it.each(["vale", "troca"] as const)(
    "DetalheDaDevolucao: ficha concluída ou solicitada com resolução '%s' não exibe 'Frete de ida'",
    async (resolucao) => {
      const { DetalheDaDevolucao } = await import(
        "@/components/admin/devolucoes/DetalheDaDevolucao"
      );
      rpc.mockImplementation((nome: string) => {
        if (nome === "devolucao_detalhe") {
          return Promise.resolve({
            data: detalheComFrete({
              status: "concluida",
              resolucao_desejada: "reembolso",
              resolucao_final: resolucao,
              valor_frete_ida: 20,
              concluida_em: "2026-12-01T10:00:00Z",
            }),
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      });

      await act(async () => {
        raiz.render(
          <DetalheDaDevolucao
            id="00000000-0000-4000-8000-000000000001"
            onFechar={vi.fn()}
            onMudou={vi.fn()}
            onSujoMudou={vi.fn()}
            onAbrirPedido={vi.fn()}
          />,
        );
        await Promise.resolve();
      });
      await act(async () => {
        await Promise.resolve();
      });

      const secaoItens = normalizar(
        hospedeiro.querySelector('[data-devolucoes-secao="itens"]')
          ?.textContent,
      );
      expect(secaoItens).toContain("Itens");
      expect(secaoItens).toContain("R$ 100,00");
      expect(secaoItens).not.toContain("Frete de ida");
    },
  );
});
