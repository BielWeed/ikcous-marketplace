// @vitest-environment jsdom
//
// Defeito observado na ficha do pedido: nenhum lugar da tela dizia se o
// dinheiro tinha entrado, e o botão "Avançar" não tinha trava nenhuma ligada
// a pagamento — dava para levar um pedido não pago até "Finalizado" sem o
// painel dizer uma palavra. Este teste cobre as duas partes da correção:
//
//   1. o badge de status de pagamento aparece no cabeçalho e na seção
//      "Pagamento" (mesmo componente `PaymentStatusBadge` já usado na lista
//      de pedidos, para o vocabulário ficar idêntico);
//   2. clicar em "Avançar" com `paymentStatus` em 'aguardando', 'recusado'
//      ou 'estornado' abre uma confirmação antes de mudar o status;
//      `pago_apos_expirar` tem um aviso próprio; `null`/'pago' avançam direto.
//
// `@/lib/supabase` é mocado pelo mesmo motivo dos outros testes deste
// componente: OrderDetail.tsx importa `supabase` no topo (usado no useEffect
// que busca SKU dos itens), e sem o mock a leitura de
// VITE_SUPABASE_URL/ANON_KEY em src/lib/env.ts explode por design. Como os
// pedidos de teste têm `items: []`, o efeito cai no ramo "nada para buscar"
// antes de chamar `supabase.from(...)`.
//
// `@/components/ui/alert-dialog` é mocado porque o Radix real depende de
// PointerEvent/ResizeObserver que o jsdom não implementa — mesmo padrão de
// tests/front/admin-products-view-toast-de-exclusao.test.tsx.
import type { Order, PaymentStatus } from "@/types";
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  desligarDialogoDeConfirmacao,
  ligarDialogoDeConfirmacao,
} from "./duble-dialogo-de-confirmacao";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    // `from` cobre também a busca PRÓPRIA do card de etiqueta
    // (EtiquetaDoPedidoCard, dentro de OrderDetail) — `.select().eq("id",
    // ...).maybeSingle()` sem esse builder cairia em "Cannot read properties
    // of undefined" e o card só logaria a exceção (achado da revisão Opus:
    // ruído silencioso nestes testes, sem mudar nenhuma asserção deles).
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(() =>
            Promise.resolve({ data: null, error: null }),
          ),
        })),
      })),
    })),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({
    open,
    children,
  }: {
    open: boolean;
    children: ReactNode;
  }) => (open ? <div>{children}</div> : null),
  // Lote 230: a janela de confirmação do painel (`useConfirmarAcao`) se
  // reconhece por este `data-testid` e pela descrição com `data-slot`.
  AlertDialogContent: ({
    children,
    "data-testid": idDeTeste,
  }: {
    children: ReactNode;
    "data-testid"?: string;
  }) => <div data-testid={idDeTeste}>{children}</div>,
  AlertDialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogTitle: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogDescription: ({ children }: { children: ReactNode }) => (
    <div data-slot="alert-dialog-description">{children}</div>
  ),
  AlertDialogAction: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
  AlertDialogCancel: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos outros testes de componente deste projeto.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoFake(paymentStatus: PaymentStatus | null | undefined): Order {
  return {
    id: "ped-teste",
    customer: {
      name: "Cliente Teste",
      whatsapp: "34999999999",
      address: "Rua das Flores",
      number: "123",
      neighborhood: "Centro",
      city: "Patos de Minas",
      state: "MG",
    },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    paymentStatus,
    status: "pending",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    cancelledAfterShipping: false,
  };
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function localizarBotaoPorTexto(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("OrderDetail — mostra o pagamento e avisa antes de avançar pedido não pago", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    ligarDialogoDeConfirmacao();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    desligarDialogoDeConfirmacao();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  it.each([
    ["processing", "aguardando", "pix", "2000-01-01T00:00:00Z", true],
    ["shipping", "aguardando", "pix", "2000-01-01T00:00:00Z", true],
    ["delivered", "aguardando", "pix", "2000-01-01T00:00:00Z", false],
    ["processing", "pago", "pix", "2000-01-01T00:00:00Z", false],
    ["processing", "aguardando", "credito", "2000-01-01T00:00:00Z", false],
    ["pending", "aguardando", "pix", "2000-01-01T00:00:00Z", false],
    ["processing", "aguardando", "pix", "2099-01-01T00:00:00Z", false],
  ] as const)(
    "aviso de Pix: %s, %s, %s, vence em %s",
    async (status, paymentStatus, metodoOnline, expiraEm, mostraAviso) => {
      const { OrderDetail } = await import(
        "@/components/admin/orders/OrderDetail"
      );
      const order: Order = {
        ...pedidoFake(paymentStatus),
        status,
        paymentMethod: "online",
        metodoOnline,
        expiraEm,
      };

      await act(async () => {
        raiz.render(<OrderDetail order={order} onStatusChange={vi.fn()} />);
      });
      expect(
        hospedeiro.textContent?.includes("O Pix deste pedido venceu"),
      ).toBe(mostraAviso);
    },
  );

  it("avisa na ficha que o Pix venceu quando a retirada está pronta", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order: Order = {
      ...pedidoFake("aguardando"),
      status: "shipping",
      canal: "online",
      retiradaNaLoja: true,
      paymentMethod: "online",
      metodoOnline: "pix",
      expiraEm: "2000-01-01T00:00:00Z",
    };

    await act(async () => {
      raiz.render(<OrderDetail order={order} onStatusChange={vi.fn()} />);
    });
    expect(hospedeiro.textContent).toContain("O Pix deste pedido venceu");
  });

  it("mostra 'Aguardando pagamento' UMA vez, na seção Pagamento (redesenho 08/10/2026: o selo saiu do cabeçalho e da caixa 'Como vai ser pago')", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake("aguardando");

    await act(async () => {
      raiz.render(<OrderDetail order={order} onStatusChange={vi.fn()} />);
    });

    const ocorrencias = hospedeiro.textContent?.split(
      "Aguardando pagamento",
    ).length;
    // split por N ocorrências dá N+1 pedaços: UMA ocorrência vira 2 pedaços.
    expect(ocorrencias).toBe(2);
    // E ela mora na seção Pagamento (a que tem o h3 "Pagamento").
    const secao = Array.from(hospedeiro.querySelectorAll("h3"))
      .find((h) => h.textContent?.trim() === "Pagamento")
      ?.closest("section");
    expect(secao?.textContent).toContain("Aguardando pagamento");
  });

  it("paymentStatus nulo mostra 'Sem cobrança online', não texto de reserva inventado", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake(null);

    await act(async () => {
      raiz.render(<OrderDetail order={order} onStatusChange={vi.fn()} />);
    });

    expect(hospedeiro.textContent).toContain("Sem cobrança online");
  });

  it("'aguardando': clicar em Avançar abre a confirmação e NÃO muda o status ainda", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order: Order = {
      ...pedidoFake("aguardando"),
      paymentMethod: "online",
      metodoOnline: "pix",
    };
    const onStatusChange = vi.fn();

    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });

    const botaoAvancar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Avançar →"),
    ) as HTMLButtonElement;
    expect(botaoAvancar).toBeDefined();

    await act(async () => {
      botaoAvancar.click();
    });

    expect(hospedeiro.textContent).toContain(
      "Este pedido não está com o pagamento confirmado",
    );
    // Diz à lojista o que fazer, além de avisar do risco. O "Cancelar" do próprio
    // aviso só o fecha: o cancelamento é o botão Cancelar pedido da ficha, e a
    // venda se registra na tela Vender (nomes-do-painel.ts, admin-pdv).
    expect(hospedeiro.textContent).toContain(
      "O pagamento ainda não foi confirmado. Não despache até aparecer “Pago”.",
    );
    expect(hospedeiro.textContent).toContain(
      "Se você avançar, a mercadoria caminha para sair mesmo assim — e, depois de finalizado, não dá mais para cancelar e devolver ao estoque. Se a cliente pagou na loja, feche este aviso, cancele o pedido (botão Cancelar pedido) e registre a venda em Vender.",
    );
    expect(hospedeiro.textContent).toContain(
      "Avançar não confirma o Pix. Se você não recebeu por fora, confira com o cliente antes de seguir. Se o Pix vencer, as peças não voltam sozinhas ao estoque.",
    );
    expect(hospedeiro.textContent).not.toContain("balcão");
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("'aguardando': confirmar no diálogo avança o status normalmente", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake("aguardando");
    const onStatusChange = vi.fn();

    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });

    const botaoAvancar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Avançar →"),
    ) as HTMLButtonElement;

    await act(async () => {
      botaoAvancar.click();
    });

    const botaoConfirmar = localizarBotaoPorTexto(
      hospedeiro,
      "Avançar sem pagamento confirmado",
    )!;
    expect(botaoConfirmar).toBeDefined();

    await act(async () => {
      botaoConfirmar.click();
      await esperarMicrotarefas();
    });

    expect(onStatusChange).toHaveBeenCalledWith(
      "ped-teste",
      "processing",
      "pending",
    );
  });

  it("O1: fechar a confirmação se o cliente cancelar enquanto ela está aberta", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const { toast } = await import("sonner");
    const aviso = vi.spyOn(toast, "warning");
    const order = pedidoFake("aguardando");
    const onStatusChange = vi.fn();
    await act(async () =>
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      ),
    );
    await act(async () =>
      localizarBotaoPorTexto(hospedeiro, "Avançar →")!.click(),
    );
    expect(
      localizarBotaoPorTexto(hospedeiro, "Avançar sem pagamento confirmado"),
    ).toBeDefined();
    await act(async () =>
      raiz.render(
        <OrderDetail
          order={{ ...order, status: "cancelled" }}
          onStatusChange={onStatusChange}
        />,
      ),
    );
    expect(
      localizarBotaoPorTexto(hospedeiro, "Avançar sem pagamento confirmado"),
    ).toBeUndefined();
    expect(aviso).toHaveBeenCalledWith(
      "O pedido mudou de situação. Confira antes de avançar.",
    );
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it.each(["pago", "recusado"] as const)(
    "fecha a confirmação se o pagamento ficar %s sem mudar a etapa",
    async (paymentStatus) => {
      const { OrderDetail } = await import(
        "@/components/admin/orders/OrderDetail"
      );
      const order = pedidoFake("aguardando");
      const onStatusChange = vi.fn();
      await act(async () =>
        raiz.render(
          <OrderDetail order={order} onStatusChange={onStatusChange} />,
        ),
      );
      await act(async () =>
        localizarBotaoPorTexto(hospedeiro, "Avançar →")!.click(),
      );
      expect(hospedeiro.textContent).toContain(
        "Este pedido não está com o pagamento confirmado",
      );

      await act(async () =>
        raiz.render(
          <OrderDetail
            order={{ ...order, paymentStatus }}
            onStatusChange={onStatusChange}
          />,
        ),
      );

      expect(hospedeiro.textContent).not.toContain(
        "Este pedido não está com o pagamento confirmado",
      );
      expect(onStatusChange).not.toHaveBeenCalled();
    },
  );

  it("O1: confirmação envia a situação de origem mesmo depois de outro render", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake("aguardando");
    const onStatusChange = vi.fn();
    await act(async () =>
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      ),
    );
    await act(async () =>
      localizarBotaoPorTexto(hospedeiro, "Avançar →")!.click(),
    );
    await act(async () =>
      raiz.render(
        <OrderDetail
          order={{ ...order, total: 90 }}
          onStatusChange={onStatusChange}
        />,
      ),
    );
    await act(async () =>
      localizarBotaoPorTexto(
        hospedeiro,
        "Avançar sem pagamento confirmado",
      )!.click(),
    );
    expect(onStatusChange).toHaveBeenCalledWith(
      "ped-teste",
      "processing",
      "pending",
    );
  });

  it("paymentStatus nulo: clicar em Avançar muda o status direto, sem aviso", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake(null);
    const onStatusChange = vi.fn();

    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });

    const botaoAvancar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Avançar →"),
    ) as HTMLButtonElement;

    await act(async () => {
      botaoAvancar.click();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).not.toContain(
      "Este pedido não está com o pagamento confirmado",
    );
    expect(onStatusChange).toHaveBeenCalledWith(
      "ped-teste",
      "processing",
      "pending",
    );
  });

  it("paymentStatus 'pago': clicar em Avançar muda o status direto, sem aviso", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake("pago");
    const onStatusChange = vi.fn();

    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });

    const botaoAvancar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Avançar →"),
    ) as HTMLButtonElement;

    await act(async () => {
      botaoAvancar.click();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).not.toContain(
      "Este pedido não está com o pagamento confirmado",
    );
    expect(onStatusChange).toHaveBeenCalledWith(
      "ped-teste",
      "processing",
      "pending",
    );
  });

  it("pago fora do fluxo: só avança após confirmar a conferência do pagamento", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake("pago_apos_expirar");
    const onStatusChange = vi.fn();
    await act(async () =>
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      ),
    );

    await act(async () =>
      localizarBotaoPorTexto(hospedeiro, "Avançar →")!.click(),
    );
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain(
      "Este pedido está marcado como pago fora do fluxo. Confirme que o pagamento foi conferido antes de avançar.",
    );

    await act(async () =>
      localizarBotaoPorTexto(hospedeiro, "Avançar mesmo assim")!.click(),
    );
    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith(
      "ped-teste",
      "processing",
      "pending",
    );
  });

  it("'recusado': clicar em Avançar abre a confirmação e NÃO muda o status ainda", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake("recusado");
    const onStatusChange = vi.fn();

    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });

    const botaoAvancar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Avançar →"),
    ) as HTMLButtonElement;
    expect(botaoAvancar).toBeDefined();

    await act(async () => {
      botaoAvancar.click();
    });

    expect(hospedeiro.textContent).toContain(
      "Este pedido não está com o pagamento confirmado",
    );
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("'estornado': o aviso distingue o estorno e ainda permite avançar após confirmar", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order: Order = {
      ...pedidoFake("estornado"),
      status: "processing",
      shipping: 10,
      total: 110,
      shippingLabelId: "etiqueta-teste",
    };
    const onStatusChange = vi.fn();

    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });

    const botaoAvancar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Avançar →"),
    ) as HTMLButtonElement;
    expect(botaoAvancar).toBeDefined();

    await act(async () => {
      botaoAvancar.click();
    });

    expect(hospedeiro.textContent).toContain(
      "Este pedido não está com o pagamento confirmado",
    );
    const descricao = hospedeiro.querySelector(
      '[data-slot="alert-dialog-description"]',
    )?.textContent;
    expect(descricao).toBe(
      "O pagamento deste pedido foi estornado. Se avançar, o pedido segue sem esse pagamento. Depois de finalizado, não dá mais para cancelar e devolver ao estoque.",
    );
    expect(onStatusChange).not.toHaveBeenCalled();

    const confirmar = localizarBotaoPorTexto(
      hospedeiro,
      "Avançar sem pagamento confirmado",
    );
    expect(confirmar).toBeDefined();
    await act(async () => {
      confirmar?.click();
      await esperarMicrotarefas();
    });
    expect(onStatusChange).toHaveBeenCalledWith(
      "ped-teste",
      "shipping",
      "processing",
    );
  });

  it("botão 'Cancelar pedido' (era 'Abortar Operação') continua sendo uma porta separada do diálogo de pagamento — COM confirmação própria (laudo #2, L-1)", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    // paymentStatus 'aguardando' é justamente o caso que dispara o aviso
    // para o botão "Avançar" — o teste prova que o botão de cancelar é uma
    // porta estrutural separada. Desde o laudo #2 (L-1), cancelar pede
    // CONFIRMAÇÃO (a ação mais destrutiva do painel não é mais um clique
    // sem guarda): o texto avisa o caso do pedido e o clique só vale com
    // o confirm aceito.
    const order = pedidoFake("aguardando");
    const onStatusChange = vi.fn();
    const confirmEspiao = vi.fn((_texto?: string) => true);
    const confirmOriginal = globalThis.confirm;
    globalThis.confirm = confirmEspiao as unknown as typeof confirm;

    try {
      await act(async () => {
        raiz.render(
          <OrderDetail order={order} onStatusChange={onStatusChange} />,
        );
      });

      const botaoCancelar = hospedeiro.querySelector(
        'button[title="Cancelar pedido"]',
      ) as HTMLButtonElement;
      expect(botaoCancelar).toBeDefined();

      await act(async () => {
        botaoCancelar.click();
        await esperarMicrotarefas();
      });

      expect(hospedeiro.textContent).not.toContain(
        "Este pedido não está com o pagamento confirmado",
      );
      expect(confirmEspiao).toHaveBeenCalledTimes(1);
      const texto = String(confirmEspiao.mock.calls[0][0]);
      // texto honesto por caso: sem pagamento, a pergunta fala do estoque e
      // do aviso ao cliente — e termina em pergunta
      expect(texto).toContain("O estoque volta");
      expect(texto.endsWith("?")).toBe(true);
      // O pagamento que a ficha mostrava ("aguardando") segue junto: a edge
      // recusa se o webhook já gravou outro.
      expect(onStatusChange).toHaveBeenCalledWith(
        "ped-teste",
        "cancelled",
        "pending",
        "aguardando",
      );
    } finally {
      globalThis.confirm = confirmOriginal;
    }
  });

  it("cancelamento sem confirmar NÃO cancela o pedido (laudo #2, L-1)", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    const order = pedidoFake("aguardando");
    const onStatusChange = vi.fn();
    const confirmOriginal = globalThis.confirm;
    globalThis.confirm = vi.fn(() => false) as unknown as typeof confirm;

    try {
      await act(async () => {
        raiz.render(
          <OrderDetail order={order} onStatusChange={onStatusChange} />,
        );
      });

      const botaoCancelar = hospedeiro.querySelector(
        'button[title="Cancelar pedido"]',
      ) as HTMLButtonElement;

      await act(async () => {
        botaoCancelar.click();
        await esperarMicrotarefas();
      });

      expect(onStatusChange).not.toHaveBeenCalled();
    } finally {
      globalThis.confirm = confirmOriginal;
    }
  });
});
