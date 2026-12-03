// @vitest-environment jsdom
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ler, sinais, modoAbortSignal } = vi.hoisted(() => ({
  ler: vi.fn(),
  sinais: [] as AbortSignal[],
  modoAbortSignal: {
    tipo: "retorna-novo-builder" as "retorna-novo-builder" | "ausente",
    usouRetornoDoAbortSignal: 0,
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: (colunas: string) => ({
        eq: (coluna: string, id: string) => {
          const lerAgora = () =>
            tabela === "config_mototaxi"
              ? Promise.resolve({
                  data: { whatsapp: null, nome: null },
                  error: null,
                })
              : ler(tabela, colunas, coluna, id);

          if (modoAbortSignal.tipo === "ausente") {
            return { maybeSingle: lerAgora };
          }

          // Dublê propositalmente retorna OUTRO builder em `abortSignal(sinal)`
          // para provar que `lerNotaInterna` usa o retorno de `abortSignal`.
          return {
            maybeSingle: lerAgora,
            abortSignal: (sinal: AbortSignal) => {
              sinais.push(sinal);
              return {
                maybeSingle: () => {
                  modoAbortSignal.usouRetornoDoAbortSignal += 1;
                  return lerAgora();
                },
              };
            },
          };
        },
      }),
    }),
    functions: { invoke: vi.fn() },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/components/admin/orders/EtiquetaDoPedidoCard", () => ({
  EtiquetaDoPedidoCard: () => null,
}));
vi.mock("@/components/admin/orders/EstornoCard", () => ({
  EstornoCard: () => null,
}));
vi.mock("@/components/admin/orders/DevolucaoDoPedidoAdminCard", () => ({
  DevolucaoDoPedidoAdminCard: () => null,
}));

import { OrderDetail } from "@/components/admin/orders/OrderDetail";
import { PRAZO_DAS_ACOES_DO_PEDIDO_MS } from "@/lib/prazo-da-requisicao";
import { toast } from "sonner";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedido(id = "A"): Order {
  return {
    id,
    notes: `Nota de ${id}`,
    trackingCode: `CODIGO-${id}`,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    paymentStatus: "pago",
    status: "processing",
    createdAt: "2026-10-16T10:00:00Z",
    updatedAt: "2026-10-16T10:00:00Z",
    cancelledAfterShipping: false,
  };
}

describe("OrderDetail.handleEditNotes — prazo, abortSignal e desmontagem (Achado #6)", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    sinais.length = 0;
    modoAbortSignal.tipo = "retorna-novo-builder";
    modoAbortSignal.usouRetornoDoAbortSignal = 0;
    ler
      .mockReset()
      .mockImplementation(
        (_tabela: string, _colunas: string, _coluna: string, id: string) =>
          Promise.resolve({
            data: { note: `Interna de ${id}`, updated_at: `v-${id}` },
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
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function mostrar(order: Order | null) {
    await act(async () => {
      raiz.render(
        order ? <OrderDetail order={order} onStatusChange={vi.fn()} /> : null,
      );
    });
    // Dispara timer zero de foco do jsdom sem interferir nos prazos da ficha.
    act(() => {
      vi.advanceTimersByTime(0);
    });
  }

  function botaoEditar() {
    return [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent === "Editar notas",
    );
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("rede pendurada ao abrir edição vence em PRAZO_DAS_ACOES_DO_PEDIDO_MS, aborta sinal, libera botão e avisa erro", async () => {
    await mostrar(pedido("A"));
    // Leitura inicial (useEffect) já usou o retorno de abortSignal.
    expect(modoAbortSignal.usouRetornoDoAbortSignal).toBe(1);

    let resolverTarde!: (valor: unknown) => void;
    ler.mockReturnValueOnce(
      new Promise((resolve) => {
        resolverTarde = resolve;
      }),
    );

    await act(async () => {
      botaoEditar()?.click();
    });

    expect(botaoEditar()?.disabled).toBe(true);
    expect(hospedeiro.querySelector("#notes-textarea")).toBeNull();
    expect(sinais).toHaveLength(2);
    expect(modoAbortSignal.usouRetornoDoAbortSignal).toBe(2);
    const sinalDaEdicao = sinais[1];
    expect(sinalDaEdicao.aborted).toBe(false);

    // 1 ms antes do prazo: ainda esperando.
    await avancar(PRAZO_DAS_ACOES_DO_PEDIDO_MS - 1);
    expect(botaoEditar()?.disabled).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
    expect(sinalDaEdicao.aborted).toBe(false);

    // Exatamente no prazo: aborta, libera botão e mostra aviso.
    await avancar(1);
    expect(sinalDaEdicao.aborted).toBe(true);
    expect(botaoEditar()?.disabled).toBe(false);
    expect(hospedeiro.querySelector("#notes-textarea")).toBeNull();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Não consegui abrir a edição. Tente de novo.",
    );

    // Resposta tardia após o estouro é descartada.
    await act(async () => {
      resolverTarde({
        data: { note: "Tardia", updated_at: "v-tardia" },
        error: null,
      });
    });
    expect(hospedeiro.querySelector("#notes-textarea")).toBeNull();

    // Tentar de novo agora funciona e abre o editor.
    await act(async () => {
      botaoEditar()?.click();
    });
    const campo =
      hospedeiro.querySelector<HTMLTextAreaElement>("#notes-textarea");
    expect(campo?.value).toBe("Interna de A");
  });

  it("desmontar OrderDetail durante leitura pendurada aborta o sinal e nunca dispara toast.error fantasma", async () => {
    await mostrar(pedido("A"));

    let rejeitarDepois!: (erro: Error) => void;
    ler.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejeitarDepois = reject;
      }),
    );

    await act(async () => {
      botaoEditar()?.click();
    });
    expect(sinais).toHaveLength(2);
    const sinalDaEdicao = sinais[1];
    expect(sinalDaEdicao.aborted).toBe(false);

    // Desmonta a ficha antes do prazo.
    act(() => raiz.unmount());
    expect(sinalDaEdicao.aborted).toBe(true);

    // Avançar o prazo inteiro e ainda rejeitar a promessa: ZERO toast fantasma.
    await avancar(PRAZO_DAS_ACOES_DO_PEDIDO_MS + 100);
    await act(async () => {
      rejeitarDepois(new Error("falha tardia pós-desmontagem"));
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("trocar de pedido durante leitura pendurada em A aborta A e nunca dispara toast sobre B", async () => {
    await mostrar(pedido("A"));
    ler.mockReturnValueOnce(new Promise(() => {}));

    await act(async () => {
      botaoEditar()?.click();
    });
    const sinalDeA = sinais[1];
    expect(sinalDeA.aborted).toBe(false);

    await mostrar(pedido("B"));
    expect(sinalDeA.aborted).toBe(true);
    expect(botaoEditar()?.disabled).toBe(false);

    await avancar(PRAZO_DAS_ACOES_DO_PEDIDO_MS + 100);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("lerNotaInterna segue compatível com dublês de teste sem método abortSignal", async () => {
    modoAbortSignal.tipo = "ausente";
    await mostrar(pedido("A"));

    await act(async () => {
      botaoEditar()?.click();
    });

    const campo =
      hospedeiro.querySelector<HTMLTextAreaElement>("#notes-textarea");
    expect(campo?.value).toBe("Interna de A");
    expect(toast.error).not.toHaveBeenCalled();
  });
});
