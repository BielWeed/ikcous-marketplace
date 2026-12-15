// @vitest-environment jsdom
//
// O que a cliente lê sobre devolução desfeita pela loja ("Registrei errado")
// versus cancelada por ela mesma: o rótulo só vale para o que a loja realmente
// desfez, e o cancelamento da cliente nunca herda o texto da loja.
import { DevolucaoDoPedidoCard } from "@/components/devolucao/DevolucaoDoPedidoCard";
import {
  foiDesfeitaPelaLoja,
  instrucaoParaOCliente,
  lerDevolucaoDetalhe,
  rotuloStatus,
} from "@/lib/devolucao";
import type { DevolucaoDetalhe, ResumoDevolucao } from "@/types/devolucao";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    from: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const evento = (
  id: number,
  de: string | null,
  para: string,
  ator: "cliente" | "loja",
) => ({
  id,
  de_status: de,
  para_status: para,
  ator,
  nota: null,
  created_at: "2026-12-13T12:00:00Z",
});

const BASE = {
  id: "00000000-0000-4000-8000-00000000000b",
  protocolo: "DV261213-BBBB",
  order_id: "pedido-b",
  origem: "cliente",
  tipo: "troca",
  motivo: "tamanho_pequeno",
  detalhe: null,
  resolucao_desejada: "troca",
  resolucao_final: null,
  modalidade: "local",
  metodo_retorno: "entrega_na_loja",
  status: "cancelada",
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
  entregue_em: "2026-12-10T10:00:00Z",
  prazo_ate: "2026-12-20",
  politica: null,
  created_at: "2026-12-13T10:00:00Z",
  aprovada_em: null,
  postada_em: null,
  recebida_em: null,
  concluida_em: null,
  encerrada_em: "2026-12-13T11:00:00Z",
  itens: [],
  eventos: [] as unknown[],
  pedido: null,
};

const ficha = (over: Record<string, unknown>): DevolucaoDetalhe => {
  const lido = lerDevolucaoDetalhe({ ...BASE, ...over });
  if (!lido) throw new Error("fixture invalida");
  return lido;
};

describe("quem desfez: a loja, ou a cliente depois de a loja agir", () => {
  it("a loja aprovou e DEPOIS a cliente cancelou: continua sendo cancelamento da cliente", () => {
    const d = ficha({
      eventos: [
        evento(1, null, "solicitada", "cliente"),
        evento(2, "solicitada", "aprovada", "loja"),
        evento(3, "aprovada", "cancelada", "cliente"),
      ],
    });
    expect(foiDesfeitaPelaLoja(d)).toBe(false);
    expect(instrucaoParaOCliente(d, {})).toBe("Você cancelou esta devolução.");
    expect(instrucaoParaOCliente(d, {})).not.toContain("A loja desfez");
  });

  it("quando é a loja que cancela depois de aprovar, aí sim a cliente lê que a loja desfez", () => {
    const d = ficha({
      eventos: [
        evento(1, null, "solicitada", "cliente"),
        evento(2, "solicitada", "aprovada", "loja"),
        evento(3, "aprovada", "cancelada", "loja"),
      ],
    });
    expect(foiDesfeitaPelaLoja(d)).toBe(true);
    expect(instrucaoParaOCliente(d, {})).toContain(
      "A loja desfez este registro",
    );
  });

  it("só conta como desfeita se a devolução ESTÁ cancelada, mesmo com evento de cancelamento da loja no histórico", () => {
    expect(
      foiDesfeitaPelaLoja({
        status: "recebida",
        eventos: [evento(4, "recebida", "cancelada", "loja")] as never,
      }),
    ).toBe(false);
    expect(
      foiDesfeitaPelaLoja({
        status: "cancelada",
        eventos: [evento(4, "recebida", "cancelada", "loja")] as never,
      }),
    ).toBe(true);
  });
});

describe("a cliente lê as outras devoluções do pedido", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  beforeEach(() => {
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ data: null, error: null });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  const resumo = (over: Partial<ResumoDevolucao>): ResumoDevolucao => ({
    id: "r-1",
    protocolo: "DV261001-AAAA",
    status: "concluida",
    tipo: "troca",
    resolucao_desejada: "troca",
    metodo_retorno: "entrega_na_loja",
    valor_itens: 50,
    created_at: "2026-12-01T10:00:00Z",
    ...over,
  });

  it("só a que a loja desfez diz 'Desfeita pela loja'; as outras mantêm o próprio status", async () => {
    const atual = ficha({
      status: "recebida",
      origem: "loja",
      encerrada_em: null,
      eventos: [
        evento(1, null, "solicitada", "loja"),
        evento(2, "solicitada", "aprovada", "loja"),
        evento(3, "aprovada", "recebida", "loja"),
      ],
    });
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={atual}
          anteriores={[
            resumo({
              id: "r-1",
              protocolo: "DV261001-CONCL",
              status: "concluida",
            }),
            resumo({
              id: "r-2",
              protocolo: "DV261002-CANCE",
              status: "cancelada",
            }),
            resumo({
              id: "r-3",
              protocolo: "DV261003-DESFE",
              status: "cancelada",
              desfeita_pela_loja: true,
            }),
          ]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    const linhas = [...hospedeiro.querySelectorAll("li")].map((li) =>
      (li.textContent ?? "").replace(/\s+/g, " "),
    );
    const de = (protocolo: string) =>
      linhas.find((l) => l.includes(protocolo)) ?? "";
    expect(de("DV261001-CONCL")).toContain(rotuloStatus("concluida"));
    expect(de("DV261001-CONCL")).not.toContain("Desfeita pela loja");
    expect(de("DV261002-CANCE")).toContain(rotuloStatus("cancelada"));
    expect(de("DV261002-CANCE")).not.toContain("Desfeita pela loja");
    expect(de("DV261003-DESFE")).toContain("Desfeita pela loja");
  });
});
