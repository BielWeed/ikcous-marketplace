// @vitest-environment jsdom
//
// EtiquetaDoPedidoCard — `already: true` NAO pode pintar de verde uma etiqueta
// que o Melhor Envio ja cancelou. A tela de quem clica "Confirmar e gerar" estava
// aberta de antes (sem a etiqueta); a edge responde "ja tinha etiqueta" e o card
// pulava a releitura, entao `situacao_da_compra` ficava indefinido: selo verde
// "ja tinha etiqueta" e link "Abrir etiqueta" de uma etiqueta cancelada (o
// cancelamento so grava em `order_shipping_events`, nenhum evento ao vivo avisa).
// Agora a resposta `already` tambem relê o pedido e o historico. A releitura
// NAO compra nada: so muda o que a tela mostra.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  invokeMock,
  pedidoState,
  leituraDoPedidoMock,
  eventosState,
  tabelasLidas,
  eqChamadas,
  colunasPedidas,
} = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  leituraDoPedidoMock: vi.fn(),
  // O histórico de envio (`order_shipping_events`) é uma leitura À PARTE, só
  // quando o pedido já tem vínculo com etiqueta (lote 227).
  eventosState: {
    data: [] as any,
    error: null as { message: string } | null,
    lanca: false,
  },
  tabelasLidas: [] as string[],
  pedidoState: {
    data: null as any,
    error: null as { message: string } | null,
  },
  eqChamadas: [] as string[],
  // A STRING que `select(...)` recebeu — sem capturar isso o mock aceitaria
  // QUALQUER coluna (inclusive nenhuma) e a suíte ficaria verde mesmo se um
  // refator apagasse `shipping_label_id`/`payment_status`/o campo do
  // serviço do checkout da consulta real, quebrando a elegibilidade em
  // produção sem nenhum teste vermelho (mesmo achado do card antigo,
  // admin-etiquetas-lista-pagina-busca-e-marca-emitidas.test.tsx).
  colunasPedidas: [] as string[],
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      tabelasLidas.push(tabela);
      if (tabela === "order_shipping_events") {
        return {
          select: (_colunas: string) => ({
            eq: (_coluna: string, valor: string) => {
              eqChamadas.push(valor);
              if (eventosState.lanca) {
                return Promise.reject(new Error("rede caiu"));
              }
              return Promise.resolve({
                data: eventosState.data,
                error: eventosState.error,
              });
            },
          }),
        };
      }
      return {
        select: (colunas: string) => {
          colunasPedidas.push(colunas);
          return {
            eq: (_coluna: string, valor: string) => {
              eqChamadas.push(valor);
              return {
                maybeSingle: leituraDoPedidoMock,
              };
            },
          };
        },
      };
    },
    functions: { invoke: invokeMock },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function pedido(over: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    status: "processing",
    payment_status: "pago",
    shipping: 24.9,
    shipping_cost: null,
    tracking_code: null,
    shipping_label_id: null,
    shipping_label_url: null,
    notes: null,
    shipping_option_id: "melhor-envio-3",
    // CPF válido de teste (exigido pelo Melhor Envio) — quem quer testar o
    // portão de CPF sobrescreve com `null`/inválido.
    cpf: "52998224725",
    ...over,
  };
}

const URL_DA_ETIQUETA = "https://melhorenvio.com.br/imprimir/existia";
const RESPOSTA_ALREADY = {
  data: {
    success: true,
    already: true,
    tracking_code: null,
    label_url: URL_DA_ETIQUETA,
    label_id: "lbl-existia",
  },
};

describe("EtiquetaDoPedidoCard — already de etiqueta cancelada no Melhor Envio", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    vi.clearAllMocks();
    eqChamadas.length = 0;
    colunasPedidas.length = 0;
    pedidoState.data = pedido();
    pedidoState.error = null;
    leituraDoPedidoMock
      .mockReset()
      .mockImplementation(() =>
        Promise.resolve({ data: pedidoState.data, error: pedidoState.error }),
      );
    eventosState.data = [];
    eventosState.error = null;
    eventosState.lanca = false;
    tabelasLidas.length = 0;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { _resetTravasDeReentranciaParaTeste } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );
    _resetTravasDeReentranciaParaTeste();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  const botao = (texto: string) =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    ) as HTMLButtonElement | undefined;
  const link = () => hospedeiro.querySelector(`a[href="${URL_DA_ETIQUETA}"]`);

  async function abrirCardEConfirmar() {
    const { EtiquetaDoPedidoCard } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          orderId="11111111-1111-1111-1111-111111111111"
          isOffline={false}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    // A tela abriu SEM etiqueta; depois o banco ganhou a etiqueta (outro
    // aparelho a emitiu) e ela foi cancelada no Melhor Envio.
    expect(botao("Gerar etiqueta")).toBeTruthy();
    pedidoState.data = pedido({
      shipping_label_id: "lbl-existia",
      shipping_label_url: URL_DA_ETIQUETA,
    });
    await act(async () => botao("Gerar etiqueta")?.click());
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  it("already: true com a etiqueta cancelada no Melhor Envio mostra cancelada, sem link nem selo verde", async () => {
    invokeMock.mockResolvedValue(RESPOSTA_ALREADY);
    eventosState.data = [
      {
        event_type: "rastreio_consultado",
        payload: { status_etiqueta: "canceled", label_id: "lbl-existia" },
      },
    ];

    await abrirCardEConfirmar();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain(
      "Etiqueta cancelada no Melhor Envio",
    );
    expect(link()).toBeNull();
    expect(hospedeiro.textContent).not.toContain("Abrir etiqueta");
    expect(hospedeiro.textContent).not.toContain("já tinha etiqueta");
    // Releitura nao compra: so a chamada do clique invoca a edge.
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("controle: already: true com a etiqueta viva continua com o link e o aviso de que nada foi comprado", async () => {
    invokeMock.mockResolvedValue(RESPOSTA_ALREADY);
    eventosState.data = [];

    await abrirCardEConfirmar();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).toContain(
      "Este pedido já tinha etiqueta — nada foi comprado de novo.",
    );
    expect(link()?.textContent).toBe("Abrir etiqueta");
    expect(hospedeiro.textContent).not.toContain("cancelada no Melhor Envio");
  });
});
