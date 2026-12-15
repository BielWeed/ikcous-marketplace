// @vitest-environment jsdom
//
// Lote 346 (parte 1) — confirmação curta antes de finalizar pedido (`delivered`)
// tanto no cartão da lista (`AdminOrderCard`) quanto na ficha (`OrderDetail`).
import { AdminOrderCard } from "@/components/admin/orders/AdminOrderCard";
import type { Order, OrderStatus } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn((nome: string) =>
      nome === "devolucoes_do_pedido" ? { data: [], error: null } : undefined,
    ),
    from: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoBase(sobre: Partial<Order> = {}): Order {
  return {
    id: "pedido-abc123",
    userId: "cliente-1",
    customer: {
      name: "Maria Aparecida dos Santos",
      whatsapp: "11999999999",
    },
    items: [
      {
        productId: "p1",
        name: "Caneca térmica",
        quantity: 1,
        price: 100,
        image: "",
      },
    ],
    subtotal: 100,
    total: 100,
    shipping: 0,
    discount: 0,
    status: "shipping",
    paymentMethod: "online",
    paymentStatus: "pago",
    createdAt: "2026-10-17T12:00:00Z",
    updatedAt: "2026-10-17T12:00:00Z",
    cancelledAfterShipping: false,
    pagamentoRecebidoEm: null,
    pagamentoRecebidoPor: null,
    ...sobre,
  };
}

const TEXTO_SEM_CONTA =
  "A cliente não recebe aviso automático, e o prazo de devolução começa a contar hoje. Depois não dá para voltar etapa.";

function botaoPorTexto(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
}

function botaoAvancarEm(raizDom: ParentNode): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.trim().startsWith("Avançar →"),
  );
}

describe("Confirmação antes de finalizar pedido — AdminOrderCard", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onStatusChange: ReturnType<
    typeof vi.fn<
      (
        orderId: string,
        status: OrderStatus,
        statusEsperado?: OrderStatus,
      ) => Promise<void>
    >
  >;
  let onReceberAntesDeAvancar: ReturnType<
    typeof vi.fn<(orderId: string, recebido: boolean) => Promise<void>>
  >;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    onStatusChange = vi.fn(async () => {});
    onReceberAntesDeAvancar = vi.fn(async () => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function montar(order: Order) {
    act(() => {
      raiz.render(
        <AdminOrderCard
          order={order}
          viewMode="compact"
          onSelect={vi.fn()}
          onWhatsApp={vi.fn()}
          onRegistrarPagamento={vi.fn()}
          registrandoPagamento={false}
          onStatusChange={onStatusChange}
          onReceberAntesDeAvancar={onReceberAntesDeAvancar}
          destaquePrimario
        />,
      );
    });
  }

  const dialogo = () => document.querySelector<HTMLElement>('[role="dialog"]');

  it("finalizar abre pergunta com título e texto de entrega e NÃO grava até confirmar", async () => {
    montar(pedidoBase());
    const avancar = botaoAvancarEm(hospedeiro);
    expect(avancar).toBeTruthy();

    await act(async () => avancar!.click());

    expect(onStatusChange).not.toHaveBeenCalled();
    const caixa = dialogo();
    expect(caixa).not.toBeNull();
    expect(caixa?.textContent).toContain(
      "Finalizar o pedido #ABC123 da Maria?",
    );
    expect(caixa?.textContent).toContain(
      'A cliente recebe o aviso "Pedido entregue", e o prazo de devolução começa a contar hoje. Depois não dá para voltar etapa.',
    );
    expect(botaoPorTexto(caixa!, "Voltar")).toBeTruthy();
    expect(botaoPorTexto(caixa!, "Sim, finalizar")).toBeTruthy();
  });

  it("Voltar fecha a pergunta e NÃO grava", async () => {
    montar(pedidoBase());
    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    expect(dialogo()).not.toBeNull();

    await act(async () => botaoPorTexto(dialogo()!, "Voltar")!.click());

    expect(dialogo()).toBeNull();
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("toque dentro dos 500 ms é ignorado; após 500 ms confirma e grava UMA vez", async () => {
    montar(pedidoBase());
    await act(async () => botaoAvancarEm(hospedeiro)!.click());

    // Toque imediato (0 ms) e aos 499 ms não gravam nem fecham a pergunta.
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(dialogo()).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(499);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(dialogo()).not.toBeNull();

    // Aos 500 ms libera e grava exatamente uma vez.
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());

    expect(onStatusChange).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenCalledWith(
      "pedido-abc123",
      "delivered",
      "shipping",
    );
  });

  it("retirada na loja diz 'Pedido retirado'", async () => {
    montar(
      pedidoBase({
        retiradaNaLoja: true,
        enderecoDeRetirada: "Rua da Loja, 1",
      }),
    );
    await act(async () => botaoAvancarEm(hospedeiro)!.click());

    const texto = dialogo()?.textContent ?? "";
    expect(texto).toContain(
      'A cliente recebe o aviso "Pedido retirado", e o prazo de devolução começa a contar hoje. Depois não dá para voltar etapa.',
    );
    expect(texto).not.toContain('"Pedido entregue"');
  });

  it.each([false, true])(
    "pedido sem conta não promete aviso (retirada: %s)",
    async (retiradaNaLoja) => {
      montar(pedidoBase({ userId: undefined, retiradaNaLoja }));
      await act(async () => botaoAvancarEm(hospedeiro)!.click());

      const texto = dialogo()?.textContent ?? "";
      expect(texto).toContain(TEXTO_SEM_CONTA);
      expect(texto).not.toContain("recebe o aviso");
    },
  );

  it.each([
    { de: "pending", para: "processing" },
    { de: "processing", para: "shipping" },
  ] as const)(
    "etapa anterior ($de -> $para) continua com um toque só, sem pergunta",
    async ({ de, para }) => {
      montar(pedidoBase({ status: de }));
      await act(async () => botaoAvancarEm(hospedeiro)!.click());

      expect(dialogo()).toBeNull();
      expect(onStatusChange).toHaveBeenCalledTimes(1);
      expect(onStatusChange).toHaveBeenCalledWith("pedido-abc123", para, de);
    },
  );

  it("pedido de R$ 0,00 (cupom de 100%) também abre a pergunta e, ao confirmar, registra recebimento e depois finaliza", async () => {
    const ordem: string[] = [];
    onReceberAntesDeAvancar.mockImplementation(async () => {
      ordem.push("receber");
    });
    onStatusChange.mockImplementation(async () => {
      ordem.push("delivered");
    });

    montar(
      pedidoBase({
        paymentMethod: "cash",
        paymentStatus: null,
        total: 0,
        subtotal: 100,
        discount: 100,
      }),
    );

    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    expect(dialogo()?.textContent).toContain(
      "Finalizar o pedido #ABC123 da Maria?",
    );
    expect(dialogo()?.textContent).not.toMatch(/Recebeu/i);
    expect(onReceberAntesDeAvancar).not.toHaveBeenCalled();
    expect(onStatusChange).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());

    expect(onReceberAntesDeAvancar).toHaveBeenCalledExactlyOnceWith(
      "pedido-abc123",
      true,
    );
    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith(
      "pedido-abc123",
      "delivered",
      "shipping",
    );
    expect(ordem).toEqual(["receber", "delivered"]);
  });

  it("toqueEmCartaoQueMexeu continua valendo e vem ANTES da pergunta de finalizar", async () => {
    vi.spyOn(toast, "warning").mockImplementation(() => "");
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(
      function (this: HTMLElement) {
        if (this.dataset.testid !== "pedido-card" || !this.parentElement) {
          return 0;
        }
        return [...this.parentElement.children].indexOf(this) * 300;
      },
    );
    const outro = pedidoBase({
      id: "pedido-novo01",
      customer: { name: "Carla", whatsapp: "11988888888" },
    });
    const alvo = pedidoBase();

    const renderLista = (pedidos: Order[]) => {
      act(() => {
        raiz.render(
          <div>
            {pedidos.map((p) => (
              <AdminOrderCard
                key={p.id}
                order={p}
                viewMode="compact"
                onSelect={vi.fn()}
                onWhatsApp={vi.fn()}
                onRegistrarPagamento={vi.fn()}
                registrandoPagamento={false}
                onStatusChange={onStatusChange}
                onReceberAntesDeAvancar={onReceberAntesDeAvancar}
              />
            ))}
          </div>,
        );
      });
    };

    renderLista([alvo]);
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    // Novo pedido entra no topo e desloca o cartão alvo para baixo.
    renderLista([outro, alvo]);

    const cartaoAlvo = [
      ...hospedeiro.querySelectorAll<HTMLElement>(
        '[data-testid="pedido-card"]',
      ),
    ][1]!;
    const avancar = botaoAvancarEm(cartaoAlvo)!;
    await act(async () => {
      avancar.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
      );
    });

    expect(toast.warning).toHaveBeenCalled();
    expect(dialogo()).toBeNull();
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("reabrir a pergunta recomeça os 500 ms: o toque logo após reabrir não grava", async () => {
    montar(pedidoBase());
    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Voltar")!.click());
    expect(dialogo()).toBeNull();

    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());

    expect(onStatusChange).not.toHaveBeenCalled();
    expect(dialogo()).not.toBeNull();
  });

  it("dois toques no mesmo instante em 'Sim, finalizar' gravam UMA vez só", async () => {
    let soltar: () => void = () => {};
    onStatusChange.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          soltar = resolve;
        }),
    );
    montar(pedidoBase());
    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    const confirmar = botaoPorTexto(dialogo()!, "Sim, finalizar")!;

    await act(async () => {
      confirmar.click();
      confirmar.click();
    });

    expect(onStatusChange).toHaveBeenCalledTimes(1);
    await act(async () => {
      soltar();
    });
  });

  it("se o pedido muda de status em outro aparelho com a pergunta aberta, fecha com aviso e confirmar não grava", async () => {
    const aviso = vi.spyOn(toast, "warning").mockImplementation(() => "");
    montar(pedidoBase());
    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    expect(dialogo()?.textContent).toContain(
      "Finalizar o pedido #ABC123 da Maria?",
    );

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    const confirmar = botaoPorTexto(dialogo()!, "Sim, finalizar")!;

    // Outro aparelho muda o status do pedido enquanto a pergunta está aberta.
    montar(pedidoBase({ status: "cancelled" }));

    expect(dialogo()).toBeNull();
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(aviso).toHaveBeenCalledWith(
      "O pedido mudou de situação. Confira antes de avançar.",
    );
    await act(async () => confirmar.click());
    expect(onStatusChange).not.toHaveBeenCalled();
  });
});

describe("Confirmação antes de finalizar pedido — OrderDetail", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onStatusChange: ReturnType<
    typeof vi.fn<
      (
        orderId: string,
        status: OrderStatus,
        statusEsperado?: OrderStatus,
      ) => Promise<void>
    >
  >;
  let onRegistrarPagamento: ReturnType<
    typeof vi.fn<(orderId: string, recebido: boolean) => Promise<void>>
  >;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    onStatusChange = vi.fn(async () => {});
    onRegistrarPagamento = vi.fn(async () => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montar(order: Order) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={order}
          onStatusChange={onStatusChange}
          onRegistrarPagamento={onRegistrarPagamento}
        />,
      );
    });
  }

  const dialogo = () =>
    document.querySelector<HTMLElement>('[role="alertdialog"]');

  it("finalizar abre pergunta, Voltar não grava, toque nos 500 ms é ignorado e após 500 ms grava uma vez", async () => {
    await montar(pedidoBase());
    await act(async () => botaoAvancarEm(hospedeiro)!.click());

    expect(onStatusChange).not.toHaveBeenCalled();
    expect(dialogo()?.textContent).toContain(
      "Finalizar o pedido #ABC123 da Maria?",
    );
    expect(dialogo()?.textContent).toContain(
      'A cliente recebe o aviso "Pedido entregue", e o prazo de devolução começa a contar hoje. Depois não dá para voltar etapa.',
    );

    // Voltar fecha sem gravar.
    await act(async () => botaoPorTexto(dialogo()!, "Voltar")!.click());
    expect(dialogo()).toBeNull();
    expect(onStatusChange).not.toHaveBeenCalled();

    // Abre novamente e tenta confirmar dentro dos 500 ms: não grava nem fecha.
    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    await act(async () => {
      vi.advanceTimersByTime(499);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(dialogo()).not.toBeNull();

    // Aos 500 ms confirma e grava UMA vez.
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());
    expect(onStatusChange).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenCalledWith(
      "pedido-abc123",
      "delivered",
      "shipping",
    );
  });

  it("retirada na loja diz 'Pedido retirado'", async () => {
    await montar(
      pedidoBase({
        retiradaNaLoja: true,
        enderecoDeRetirada: "Rua da Loja, 1",
      }),
    );
    await act(async () => botaoAvancarEm(hospedeiro)!.click());

    const texto = dialogo()?.textContent ?? "";
    expect(texto).toContain(
      'A cliente recebe o aviso "Pedido retirado", e o prazo de devolução começa a contar hoje. Depois não dá para voltar etapa.',
    );
    expect(texto).not.toContain('"Pedido entregue"');
  });

  it.each([false, true])(
    "pedido sem conta não promete aviso (retirada: %s)",
    async (retiradaNaLoja) => {
      await montar(pedidoBase({ userId: undefined, retiradaNaLoja }));
      await act(async () => botaoAvancarEm(hospedeiro)!.click());

      const texto = dialogo()?.textContent ?? "";
      expect(texto).toContain(TEXTO_SEM_CONTA);
      expect(texto).not.toContain("recebe o aviso");
    },
  );

  it.each([
    { de: "pending", para: "processing" },
    { de: "processing", para: "shipping" },
  ] as const)(
    "etapa anterior ($de -> $para) segue sem pergunta",
    async ({ de, para }) => {
      await montar(pedidoBase({ status: de }));
      await act(async () => botaoAvancarEm(hospedeiro)!.click());

      expect(dialogo()).toBeNull();
      expect(onStatusChange).toHaveBeenCalledTimes(1);
      expect(onStatusChange).toHaveBeenCalledWith("pedido-abc123", para, de);
    },
  );

  it("pedido de R$ 0,00 (cupom de 100%) também pergunta e grava recebimento antes do status", async () => {
    const ordem: string[] = [];
    onRegistrarPagamento.mockImplementation(async () => {
      ordem.push("receber");
    });
    onStatusChange.mockImplementation(async () => {
      ordem.push("delivered");
    });

    await montar(
      pedidoBase({
        paymentMethod: "cash",
        paymentStatus: null,
        total: 0,
        subtotal: 100,
        discount: 100,
      }),
    );
    await act(async () => botaoAvancarEm(hospedeiro)!.click());

    expect(dialogo()?.textContent).toContain(
      "Finalizar o pedido #ABC123 da Maria?",
    );
    expect(onRegistrarPagamento).not.toHaveBeenCalled();
    expect(onStatusChange).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());

    expect(onRegistrarPagamento).toHaveBeenCalledExactlyOnceWith(
      "pedido-abc123",
      true,
    );
    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith(
      "pedido-abc123",
      "delivered",
      "shipping",
    );
    expect(ordem).toEqual(["receber", "delivered"]);
  });

  it("reabrir a pergunta recomeça os 500 ms: o toque logo após reabrir não grava", async () => {
    await montar(pedidoBase());
    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    await act(async () => botaoPorTexto(dialogo()!, "Voltar")!.click());
    expect(dialogo()).toBeNull();

    await act(async () => botaoAvancarEm(hospedeiro)!.click());
    await act(async () => botaoPorTexto(dialogo()!, "Sim, finalizar")!.click());

    expect(onStatusChange).not.toHaveBeenCalled();
    expect(dialogo()).not.toBeNull();
  });

  it("pagamento na entrega com valor: abre só 'Recebeu' (sem pergunta dupla) e 'Recebi' grava dinheiro e depois o status", async () => {
    const ordem: string[] = [];
    onRegistrarPagamento.mockImplementation(async () => {
      ordem.push("receber");
    });
    onStatusChange.mockImplementation(async () => {
      ordem.push("delivered");
    });
    await montar(
      pedidoBase({ paymentMethod: "cash", paymentStatus: null, total: 100 }),
    );
    await act(async () => botaoAvancarEm(hospedeiro)!.click());

    const texto = dialogo()?.textContent ?? "";
    expect(texto).toContain("Recebeu os R$");
    expect(texto).not.toContain("Finalizar o pedido");

    await act(async () => botaoPorTexto(dialogo()!, "Recebi")!.click());

    expect(onRegistrarPagamento).toHaveBeenCalledExactlyOnceWith(
      "pedido-abc123",
      true,
    );
    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith(
      "pedido-abc123",
      "delivered",
      "shipping",
    );
    expect(ordem).toEqual(["receber", "delivered"]);
    expect(dialogo()).toBeNull();
  });

  it("pedido sem pagamento confirmado: só a pergunta do pagamento, e confirmar avança uma vez sem pergunta nova", async () => {
    await montar(pedidoBase({ paymentStatus: "aguardando" }));
    await act(async () => botaoAvancarEm(hospedeiro)!.click());

    const texto = dialogo()?.textContent ?? "";
    expect(texto).toContain("Este pedido não está com o pagamento confirmado");
    expect(texto).not.toContain("Finalizar o pedido");

    await act(async () =>
      botaoPorTexto(dialogo()!, "Avançar sem pagamento confirmado")!.click(),
    );

    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith(
      "pedido-abc123",
      "delivered",
      "shipping",
    );
    expect(dialogo()).toBeNull();
  });
});
