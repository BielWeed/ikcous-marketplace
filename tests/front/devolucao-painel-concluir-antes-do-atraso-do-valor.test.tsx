// @vitest-environment jsdom
//
// Lote 381: digitar um valor novo em `#devolucao-valor` (buffer de 200 ms) e
// clicar em "Concluir devolução" sem blur precisa usar o valor digitado no
// `confirm`, na folha de origem do reembolso e em `ficha.concluir`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FichaDaDevolucao } from "@/hooks/useDevolucoesAdmin";
import type { DevolucaoDetalhe } from "@/types/devolucao";

const { rpc } = vi.hoisted(() => ({
  rpc: vi.fn<
    (
      nome: string,
      args?: Record<string, unknown>,
    ) => Promise<{
      data: unknown;
      error: null;
    }>
  >(),
}));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ID_DEVOLUCAO = "00000000-0000-4000-8000-000000000001";
const ID_PEDIDO = "00000000-0000-4000-8000-000000000002";
const ID_ITEM = "00000000-0000-4000-8000-000000000003";
const ID_ORDER_ITEM = "00000000-0000-4000-8000-000000000004";
const ID_PRODUTO = "00000000-0000-4000-8000-000000000005";

function detalheDe(
  pedido?: Partial<NonNullable<DevolucaoDetalhe["pedido"]>>,
): DevolucaoDetalhe {
  return {
    id: ID_DEVOLUCAO,
    protocolo: "DV261212-VALOR",
    order_id: ID_PEDIDO,
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "recebida",
    valor_itens: 90,
    valor_frete_ida: 10,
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
    aprovada_em: "2026-12-02T11:00:00Z",
    postada_em: "2026-12-02T12:00:00Z",
    recebida_em: "2026-12-03T12:00:00Z",
    concluida_em: null,
    encerrada_em: null,
    itens: [
      {
        id: ID_ITEM,
        order_item_id: ID_ORDER_ITEM,
        product_id: ID_PRODUTO,
        variant_id: null,
        product_name: "Camiseta de teste",
        image_url: null,
        quantidade: 1,
        valor_unitario: 90,
        condicao: null,
        reestocar: null,
        reestocado_em: null,
      },
    ],
    eventos: [],
    pedido: {
      id: ID_PEDIDO,
      total: 100,
      shipping: 10,
      payment_method: "online",
      payment_status: "pago",
      canal: "online",
      customer_name: "Cliente Fictício",
      whatsapp: null,
      shipping_label_id: null,
      shipping_option_id: null,
      ...pedido,
    },
  };
}

const saldo = {
  total: 100,
  valor_estornado: 0,
  em_voo: 0,
  em_duvida: 0,
  manual: 0,
  disponivel: 100,
  reservado_por_fora: 0,
  linhas: [],
};

let raiz: Root;
let hospedeiro: HTMLDivElement;
let concluirMock: ReturnType<typeof vi.fn<FichaDaDevolucao["concluir"]>>;
let confirmMock: ReturnType<typeof vi.fn<(mensagem?: string) => boolean>>;
let onSujoMudou: ReturnType<typeof vi.fn<(sujo: boolean) => void>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  concluirMock = vi.fn<FichaDaDevolucao["concluir"]>(async () => null);
  confirmMock = vi.fn<(mensagem?: string) => boolean>(() => true);
  onSujoMudou = vi.fn<(sujo: boolean) => void>();
  vi.stubGlobal("confirm", confirmMock);
  rpc.mockImplementation((nome) =>
    Promise.resolve({
      data: nome === "pedido_reembolsos_e_saldo" ? saldo : [],
      error: null,
    }),
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

async function montar(detalhe: DevolucaoDetalhe) {
  const { AcoesDaDevolucao } = await import(
    "@/components/admin/devolucoes/AcoesDaDevolucao"
  );
  const ficha = {
    detalhe,
    fotos: new Map<string, string | null>(),
    carregando: false,
    erro: false,
    naoEncontrada: false,
    emVoo: null,
    recarregar: vi.fn<FichaDaDevolucao["recarregar"]>(async () => {}),
    aprovar: vi.fn<FichaDaDevolucao["aprovar"]>(async () => false),
    recusar: vi.fn<FichaDaDevolucao["recusar"]>(async () => false),
    marcarEmTransito: vi.fn<FichaDaDevolucao["marcarEmTransito"]>(
      async () => false,
    ),
    marcarRecebida: vi.fn<FichaDaDevolucao["marcarRecebida"]>(
      async () => false,
    ),
    gerarEtiquetaReversa: vi.fn<FichaDaDevolucao["gerarEtiquetaReversa"]>(
      async () => false,
    ),
    avisoDaEtiqueta: null,
    liberarVinculoReverso: vi.fn<FichaDaDevolucao["liberarVinculoReverso"]>(
      async () => false,
    ),
    concluir: concluirMock,
    registrarReembolsoPorFora: vi.fn<
      FichaDaDevolucao["registrarReembolsoPorFora"]
    >(async () => null),
    reprovar: vi.fn<FichaDaDevolucao["reprovar"]>(async () => false),
    desfazerRegistro: vi.fn<FichaDaDevolucao["desfazerRegistro"]>(
      async () => false,
    ),
  } satisfies FichaDaDevolucao;

  await act(async () => {
    raiz.render(
      <AcoesDaDevolucao
        ficha={ficha}
        detalhe={detalhe}
        onSujoMudou={onSujoMudou}
      />,
    );
  });
  await drenar();
}

async function clicarBotao(texto: string) {
  const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
  expect(botao, texto).toBeDefined();
  await act(async () => botao?.click());
  await drenar();
}

async function digitarSemBlur(seletor: string, valor: string) {
  const campo = hospedeiro.querySelector<
    HTMLInputElement | HTMLTextAreaElement
  >(seletor);
  if (!campo) throw new Error(`Campo ${seletor} não encontrado`);
  const prototipo =
    campo instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    campo.focus();
    Object.getOwnPropertyDescriptor(prototipo, "value")?.set?.call(
      campo,
      valor,
    );
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return campo;
}

describe("AcoesDaDevolucao — concluir sem blur lê o valor vivo", () => {
  it("pago pelo app: confirm e ficha.concluir usam o valor novo", async () => {
    await montar(detalheDe());
    await clicarBotao("Concluir");
    await clicarBotao("Nova, sem uso");

    const campo = await digitarSemBlur("#devolucao-valor", "5000");
    expect(campo.value).toBe("50,00");
    expect(document.activeElement).toBe(campo);

    await clicarBotao("Concluir devolução");

    expect(confirmMock).toHaveBeenCalledWith(
      expect.stringMatching(/^Devolver R\$\s50,00 ao cliente/),
    );
    expect(concluirMock).toHaveBeenCalledExactlyOnceWith({
      resolucao: "reembolso",
      itens: [{ item_id: ID_ITEM, condicao: "nova", reestocar: true }],
      valorReembolso: 50,
      observacao: "",
    });
  });

  it("pago fora do app: folha e ficha.concluir usam o valor novo", async () => {
    await montar(
      detalheDe({
        payment_method: "pix",
        payment_status: "recebido_na_entrega",
      }),
    );
    await clicarBotao("Concluir");
    await clicarBotao("Nova, sem uso");

    const campo = await digitarSemBlur("#devolucao-valor", "4550");
    expect(campo.value).toBe("45,50");
    expect(document.activeElement).toBe(campo);

    await clicarBotao("Concluir devolução");

    expect(confirmMock).not.toHaveBeenCalled();
    const folha = document.querySelector('[role="dialog"]');
    expect(folha?.textContent).toMatch(/R\$\s45,50/);
    const origem = Array.from(folha?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.includes("PIX ou transferência"),
    );
    expect(origem).toBeDefined();
    await act(async () => origem?.click());
    await drenar();

    expect(concluirMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        resolucao: "reembolso",
        valorReembolso: 45.5,
        origemSaida: "banco_pix",
      }),
    );
  });
});
