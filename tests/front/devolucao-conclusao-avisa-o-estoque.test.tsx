// @vitest-environment jsdom
//
// Ao concluir a devolução o estoque volta sozinho (e, na troca, a peça
// entregue sai sozinha). A tela não dizia: a lojista somava de novo na mão ou
// lançava a troca como venda no balcão. O aviso vale nas três resoluções.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FichaDaDevolucao } from "@/hooks/useDevolucoesAdmin";
import type { DevolucaoDetalhe } from "@/types/devolucao";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

/** `from(tabela).select().in().order()` sem linhas: a peça da troca não importa aqui. */
function consultaVazia() {
  const construtor = {
    select: () => construtor,
    in: () => construtor,
    eq: () => construtor,
    order: () => construtor,
    // biome-ignore lint/suspicious/noThenProperty: o construtor do supabase-js é "thenable"
    then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, erro),
  };
  return construtor;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    from: () => consultaVazia(),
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

const AVISO =
  'As peças marcadas em "Voltar ao estoque" voltam sozinhas ao concluir: não some essas na mão. Na troca, a peça entregue também sai sozinha: não lance como venda no balcão.';

const DETALHE: DevolucaoDetalhe = {
  id: "00000000-0000-4000-8000-000000000001",
  protocolo: "DV261213-AVISO",
  order_id: "ord-aviso-1",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  detalhe: null,
  resolucao_desejada: "reembolso",
  resolucao_final: null,
  modalidade: "local",
  metodo_retorno: "entrega_na_loja",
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
  entregue_em: "2026-12-08T15:00:00Z",
  prazo_ate: "2026-12-20",
  politica: null,
  created_at: "2026-12-09T10:00:00Z",
  aprovada_em: "2026-12-09T11:00:00Z",
  postada_em: null,
  recebida_em: "2026-12-10T12:00:00Z",
  concluida_em: null,
  encerrada_em: null,
  itens: [
    {
      id: "di-1",
      order_item_id: "oi-1",
      product_id: "p-1",
      variant_id: null,
      product_name: "Blusa",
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
    id: "ord-aviso-1",
    total: 100,
    shipping: 0,
    payment_method: "cash",
    payment_status: "recebido_na_entrega",
    canal: "presencial",
    customer_name: "Maria",
    whatsapp: "34999999999",
    shipping_label_id: null,
    shipping_option_id: null,
  },
};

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

async function clicar(rotulo: string) {
  const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => normalizar(b.textContent).trim() === rotulo,
  );
  expect(botao).toBeTruthy();
  await act(async () => {
    botao?.click();
    await Promise.resolve();
  });
}

async function montar() {
  const { AcoesDaDevolucao } = await import(
    "@/components/admin/devolucoes/AcoesDaDevolucao"
  );
  const ficha: FichaDaDevolucao = {
    detalhe: DETALHE,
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
    concluir: vi.fn(),
    registrarReembolsoPorFora: vi.fn(),
    reprovar: vi.fn(),
    desfazerRegistro: vi.fn(),
  };
  await act(async () => {
    raiz.render(
      <AcoesDaDevolucao
        ficha={ficha}
        detalhe={DETALHE}
        onSujoMudou={vi.fn()}
      />,
    );
    await Promise.resolve();
  });
}

const formulario = () =>
  normalizar(
    hospedeiro.querySelector('[data-testid="form-concluir"]')?.textContent,
  );

describe("Concluir devolução — a tela avisa o que acontece com o estoque", () => {
  it.each(["Reembolso", "Troca", "Vale-troca"])(
    "resolução %s: o formulário diz que o estoque volta sozinho",
    async (resolucao) => {
      await montar();
      await clicar("Concluir");
      await clicar(resolucao);

      expect(formulario()).toContain(AVISO);
    },
  );

  it("fora do modo concluir (reprovar) o aviso não aparece", async () => {
    await montar();
    await clicar("Reprovar");

    expect(normalizar(hospedeiro.textContent)).not.toContain(AVISO);
  });
});
