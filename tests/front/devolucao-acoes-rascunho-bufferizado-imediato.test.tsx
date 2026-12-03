// @vitest-environment jsdom
//
// Lote D2: RascunhosBufferizados em AcoesDaDevolucao aciona `onSujoMudou(true)`
// imediatamente na digitação (sem blur nem debounce de 200 ms), limpa ao
// apagar/fechar o campo, e preserva os botões de alternância habilitados
// durante `emVoo`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FichaDaDevolucao } from "@/hooks/useDevolucoesAdmin";
import type { DevolucaoDetalhe } from "@/types/devolucao";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    from: () => {
      const c = {
        select: () => c,
        in: () => c,
        eq: () => c,
        order: () => c,
        // biome-ignore lint/suspicious/noThenProperty: builder thenable do supabase-js
        then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(ok, erro),
      };
      return c;
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function detalheDe(over: Partial<DevolucaoDetalhe> = {}): DevolucaoDetalhe {
  return {
    id: "d-1",
    protocolo: "DV261203-RASCU",
    order_id: "o-1",
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "solicitada",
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
    entregue_em: "2026-12-01T15:00:00Z",
    prazo_ate: "2026-12-08",
    politica: null,
    created_at: "2026-12-02T10:00:00Z",
    aprovada_em: null,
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
    ...over,
  } as DevolucaoDetalhe;
}

const sujoMudou = vi.fn();
let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: null, error: null });
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function renderizar(
  detalhe: DevolucaoDetalhe,
  emVoo: FichaDaDevolucao["emVoo"] = null,
) {
  const { AcoesDaDevolucao } = await import(
    "@/components/admin/devolucoes/AcoesDaDevolucao"
  );
  const ficha = {
    emVoo,
    aprovar: vi.fn(),
    recusar: vi.fn(),
    reprovar: vi.fn(),
    concluir: vi.fn(),
    marcarEmTransito: vi.fn(),
    marcarRecebida: vi.fn(),
    gerarEtiquetaReversa: vi.fn(),
    liberarVinculoReverso: vi.fn(),
  } as unknown as FichaDaDevolucao;

  await act(async () => {
    raiz.render(
      <AcoesDaDevolucao
        ficha={ficha}
        detalhe={detalhe}
        onSujoMudou={sujoMudou}
      />,
    );
  });
}

const botao = (texto: string) =>
  Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement | undefined;

async function clicar(el: HTMLElement | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.click();
  });
}

async function digitarSemBlur(seletor: string, texto: string) {
  const campo = hospedeiro.querySelector<
    HTMLInputElement | HTMLTextAreaElement
  >(seletor);
  expect(campo, seletor).toBeTruthy();
  const alvo = campo as HTMLInputElement | HTMLTextAreaElement;
  const prototipo =
    alvo instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    alvo.focus();
    Object.getOwnPropertyDescriptor(prototipo, "value")?.set?.call(alvo, texto);
    alvo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const ultimoSujo = () => sujoMudou.mock.calls.at(-1)?.[0];

describe("AcoesDaDevolucao — rascunho bufferizado imediato", () => {
  it("digitar na mensagem de aprovação sem blur nem timer já marca sujo e limpar/fechar desmarca", async () => {
    await renderizar(detalheDe({ status: "solicitada" }));
    await clicar(botao("Aprovar"));
    expect(ultimoSujo()).toBe(false);

    await digitarSemBlur("#devolucao-mensagem", "Embale com cuidado");
    expect(ultimoSujo()).toBe(true);

    // Só espaços ainda em foco desmarca o rascunho.
    await digitarSemBlur("#devolucao-mensagem", "   ");
    expect(ultimoSujo()).toBe(false);

    // Digita de novo e fecha o bloco antes de dar blur ou passar 200 ms.
    await digitarSemBlur("#devolucao-mensagem", "Leve à agência");
    expect(ultimoSujo()).toBe(true);
    await clicar(botao("Aprovar"));
    expect(ultimoSujo()).toBe(false);
  });

  it("digitar no rastreio e na observação da inspeção sem blur também marca sujo na hora", async () => {
    await renderizar(detalheDe({ status: "aprovada" }));
    expect(ultimoSujo()).toBe(false);

    await digitarSemBlur("#devolucao-rastreio", "AB12345");
    expect(ultimoSujo()).toBe(true);

    await renderizar(detalheDe({ id: "d-2", status: "recebida" }));
    await clicar(botao("Concluir"));
    expect(ultimoSujo()).toBe(false);

    await digitarSemBlur("#devolucao-observacao", "Etiqueta intacta");
    expect(ultimoSujo()).toBe(true);
  });

  it("digitar na busca de outro produto na troca não marca a ficha como suja", async () => {
    await renderizar(
      detalheDe({ status: "recebida", resolucao_desejada: "troca" }),
    );
    await clicar(botao("Concluir"));
    await clicar(botao("Outro produto"));
    expect(ultimoSujo()).toBe(false);

    await digitarSemBlur("#busca-manual-de-produto", "Camiseta");
    expect(ultimoSujo()).toBe(false);
  });

  it("não desabilita os botões de alternância (Aprovar, Recusar, Concluir, Reprovar) quando ocupado", async () => {
    await renderizar(detalheDe({ status: "solicitada" }), "decidir");
    expect(botao("Aprovar")?.disabled).toBe(false);
    expect(botao("Recusar")?.disabled).toBe(false);

    await renderizar(detalheDe({ status: "recebida" }), "concluir");
    expect(botao("Concluir")?.disabled).toBe(false);
    expect(botao("Reprovar")?.disabled).toBe(false);
  });
});
