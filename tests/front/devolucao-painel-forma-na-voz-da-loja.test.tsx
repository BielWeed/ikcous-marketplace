// @vitest-environment jsdom
//
// No PAINEL a forma de devolver não pode falar como a cliente ("Eu mesmo
// envio", "Você posta..."): quem lê é a lojista. A ficha da devolução, o card
// dentro do pedido e a política usam os textos neutros; o valor gravado não
// muda, e o que a cliente vê continua igual.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DetalheDaDevolucao } from "@/components/admin/devolucoes/DetalheDaDevolucao";
import { DevolucaoDoPedidoAdminCard } from "@/components/admin/orders/DevolucaoDoPedidoAdminCard";
import { PoliticaDeDevolucaoSection } from "@/components/admin/settings/PoliticaDeDevolucaoSection";
import { explicacaoMetodo, rotuloMetodo } from "@/lib/devolucao";

const { estado, politica } = vi.hoisted(() => ({
  estado: { detalhe: null as unknown },
  politica: {
    id: 1,
    prazo_arrependimento_dias: 7,
    prazo_troca_dias: 30,
    prazo_vicio_dias: 90,
    aceita_troca: true,
    aceita_vale: true,
    exige_fotos_vicio: true,
    metodos_locais: ["entrega_na_loja", "coleta"],
    metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
    reembolso_momento: "ao_receber",
    frete_troca_pago_por: "cliente",
    categorias_sem_troca: [],
    texto_politica: null,
    endereco_devolucao: null,
    updated_at: "2026-11-27T10:00:00Z",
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

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        in: () => Promise.resolve({ data: [], error: null }),
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: politica, error: null }),
        }),
      }),
    }),
    rpc: vi.fn(),
  },
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeAddress: "Rua das Flores, 100 — Centro" },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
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

const ENVIO_NA_LOJA = "Envio pelo cliente";

const DEVOLUCAO = {
  id: "d-1",
  protocolo: "DV261106-AAAAA",
  order_id: "o-1",
  tipo: "arrependimento",
  motivo: "desisti",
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
};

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

async function montarPolitica() {
  await act(async () => {
    raiz.render(<PoliticaDeDevolucaoSection />);
  });
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

/** O texto de ajuda que aparece embaixo do nome do interruptor. */
const ajudaDe = (rotulo: string) =>
  hospedeiro.querySelector(`[role="switch"][aria-label="${rotulo}"]`)
    ?.previousElementSibling?.lastElementChild?.textContent;

describe("painel: a forma de devolver não fala como a cliente", () => {
  it("a ficha mostra o envio próprio como envio pelo cliente", async () => {
    estado.detalhe = DEVOLUCAO;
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
      (el) => el.textContent === "Devolve por",
    );
    expect(dt?.nextElementSibling?.textContent).toBe(
      `${ENVIO_NA_LOJA} · Correios ou transportadora`,
    );
  });

  it("o card dentro do pedido mostra o envio pelo cliente", () => {
    act(() => {
      raiz.render(
        <DevolucaoDoPedidoAdminCard
          leituraDeDevolucoes={
            {
              devolucoes: [DEVOLUCAO],
              carregando: false,
              erro: false,
              recarregar: vi.fn(),
            } as never
          }
        />,
      );
    });
    expect(hospedeiro.textContent).toContain(`· ${ENVIO_NA_LOJA} ·`);
    expect(hospedeiro.textContent).not.toContain("Eu mesmo envio");
  });

  it("a política explica as formas falando DO cliente, não com ele", async () => {
    await montarPolitica();
    expect(ajudaDe("Entregar na loja")).toBe(
      "O cliente leva o produto até a loja.",
    );
    expect(ajudaDe(ENVIO_NA_LOJA)).toBe(
      "O cliente posta e informa o código de rastreio. O frete de volta não é devolvido sozinho: o cliente guarda o comprovante e combina com você.",
    );
    // A coleta já falava da loja e do pedido: fica o mesmo texto da cliente.
    expect(ajudaDe("Coleta no endereço do pedido")).toBe(
      explicacaoMetodo("coleta"),
    );
  });

  it("o texto da cliente continua na voz dela", () => {
    expect(rotuloMetodo("envio_proprio")).toBe("Eu mesmo envio");
    expect(explicacaoMetodo("entrega_na_loja")).toBe(
      "Você leva o produto até a loja.",
    );
    expect(explicacaoMetodo("envio_proprio")).toMatch(/^Você posta/);
  });
});
