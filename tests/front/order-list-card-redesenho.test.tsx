// @vitest-environment jsdom
//
// Redesenho do card de "Meus Pedidos" (25/09/2026). O card antigo repetia o
// status três vezes (selo, rodapé e uma barrinha na beirada) e ainda assim não
// dizia em que ponto o pedido estava. O novo tem UMA faixa de status com a
// trilha das 4 etapas nomeadas, e o card inteiro abre o pedido.
//
// O que este arquivo guarda:
//   - a trilha mostra as etapas e marca a atual; cancelado não tem trilha;
//   - o selo de pagamento continua dentro da faixa (é ele que diz "não pague");
//   - o card inteiro abre o pedido, e tocar no número só copia.
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order, OrderStatus, PaymentStatus, View } from "@/types";

vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: vi.fn().mockResolvedValue(true),
}));

const pedidoBase: Order = {
  id: "11111111-2222-3333-4444-555555555555",
  customer: { name: "Cliente Teste", whatsapp: "34999999999" },
  items: [
    {
      productId: "prod-1",
      name: "Blusa Teste",
      price: 100,
      quantity: 1,
      image: "",
    },
  ],
  subtotal: 100,
  shipping: 20,
  discount: 0,
  total: 120,
  paymentMethod: "pix",
  status: "pending",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("OrderList — card do pedido redesenhado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onNavigate: ReturnType<typeof vi.fn<(view: View, id?: string) => void>>;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    onNavigate = vi.fn();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizar(pedido: Order) {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    await act(async () => {
      raiz.render(<OrderList orders={[pedido]} onNavigate={onNavigate} />);
    });
  }

  it("bairro sem espaços quebra dentro do resumo sem comprimir o total", async () => {
    const bairro = "B".repeat(120);
    await renderizar({
      ...pedidoBase,
      customer: { ...pedidoBase.customer, neighborhood: bairro },
    });
    const resumo = [...hospedeiro.querySelectorAll("p")].find((el) =>
      el.textContent?.includes(bairro),
    )!;
    expect(resumo.classList.contains("[overflow-wrap:anywhere]")).toBe(true);
    expect(resumo.parentElement?.classList.contains("min-w-0")).toBe(true);
    const total = [...hospedeiro.querySelectorAll("span")].find(
      (el) => el.textContent === "Total do pedido",
    );
    expect(total).toBeDefined();
    expect(total?.parentElement?.classList.contains("flex-shrink-0")).toBe(
      true,
    );
  });

  it("os detalhes de dois pedidos têm nomes distintos para o leitor de tela", async () => {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    const pedidos = [
      pedidoBase,
      { ...pedidoBase, id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
    ];
    await act(async () => {
      raiz.render(<OrderList orders={pedidos} onNavigate={onNavigate} />);
    });
    const botoes = [
      ...hospedeiro.querySelectorAll('[data-testid="order-card-open"]'),
    ];
    expect(botoes).toHaveLength(2);
    expect(botoes.map((b) => b.getAttribute("aria-label"))).toEqual(
      pedidos.map((p) => `Ver detalhes do pedido #${numeroDoPedido(p.id)}`),
    );
    expect(new Set(botoes.map((b) => b.getAttribute("aria-label"))).size).toBe(
      2,
    );
    for (const b of botoes) expect(b.textContent?.trim()).toBe("Ver detalhes");
  });

  it.each<[OrderStatus, string, number]>([
    ["pending", "Recebido", 1],
    ["processing", "Em separação", 2],
    ["shipping", "A caminho", 3],
  ])(
    "status %s: etapa atual '%s' nomeada, sem corte no bloco neutro",
    async (status, atual, numero) => {
      await renderizar({ ...pedidoBase, status, paymentStatus: "pago" });
      const painel = hospedeiro.querySelector(
        '[data-testid="order-status-panel"]',
      );
      const trilha = painel?.querySelector(
        '[data-testid="order-status-trail"]',
      );
      expect(painel?.classList.contains("border-t")).toBe(true);
      expect(painel?.classList.contains("min-h-[136px]")).toBe(true);
      expect(
        painel?.querySelector('[class*="truncate"], [class*="line-clamp"]'),
      ).toBeNull();
      // Os conectores dividem só a sobra: uma coluna flex por etapa
      // espremeria a pílula longa de retirada em 320px.
      expect(trilha?.querySelectorAll("div.contents")).toHaveLength(4);
      expect(trilha?.getAttribute("role")).toBe("progressbar");
      expect(trilha?.getAttribute("aria-valuenow")).toBe(String(numero));
      expect(trilha?.getAttribute("aria-valuetext")).toContain(atual);
      expect(
        trilha?.querySelector("span.h-7.rounded-full.bg-foreground")
          ?.textContent,
      ).toBe(atual);
      for (const etapa of [
        "Recebido",
        "Em separação",
        "A caminho",
        "Entregue",
      ]) {
        expect(trilha?.textContent).toContain(etapa);
      }
      expect(painel?.textContent).toContain("Próxima etapa:");
      expect(painel?.textContent).not.toContain("Retomar pagamento");
      const selo = painel?.querySelector(
        '[data-testid="customer-payment-badge"]',
      );
      expect(selo?.classList.contains("h-7")).toBe(true);
      expect(selo?.querySelector("svg")).not.toBeNull();
    },
  );

  it("entregue: bloco compacto sem trilha que já não informa progresso", async () => {
    await renderizar({
      ...pedidoBase,
      status: "delivered",
      paymentStatus: "pago",
    });
    const painel = hospedeiro.querySelector(
      '[data-testid="order-status-panel"]',
    );
    expect(painel?.classList.contains("min-h-[74px]")).toBe(true);
    expect(
      painel?.querySelector('[data-testid="order-status-trail"]'),
    ).toBeNull();
    expect(painel?.textContent).toContain("Pedido entregue");
  });

  it("carregando sem pedidos: dois esqueletos da mesma geometria, sem falso vazio", async () => {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    await act(async () => {
      raiz.render(
        <OrderList orders={[]} isLoadingOrders onNavigate={onNavigate} />,
      );
    });
    expect(hospedeiro.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(
      hospedeiro.querySelectorAll('[data-testid="order-card-skeleton"]'),
    ).toHaveLength(2);
    expect(
      hospedeiro.querySelectorAll(
        '[data-testid="order-card-skeleton"] .min-h-\\[136px\\]',
      ),
    ).toHaveLength(2);
    expect(hospedeiro.textContent).toContain("Carregando pedidos");
    expect(hospedeiro.textContent).not.toContain("Nenhum pedido");
  });

  it.each<[PaymentStatus | undefined, string]>([
    [
      "expirado",
      "O prazo para pagar terminou. Se não pagou, é só comprar de novo.",
    ],
    [
      "aguardando",
      "Se o pagamento ainda estiver aberto no seu banco, não pague.",
    ],
    [
      "pago",
      "Seu pagamento foi recebido. Toque para ver o que acontece com ele.",
    ],
    [
      "recebido_na_entrega",
      "Seu pagamento foi recebido. Fale com a loja para resolver.",
    ],
    // Pago depois de o pedido já estar cancelado: a loja devolve (decisão do
    // sócio, 28/11/2026), como diz a ficha do pedido.
    [
      "pago_apos_expirar",
      "Seu pagamento foi recebido. A loja vai devolver o valor.",
    ],
    ["recusado", "O pagamento não foi aprovado e o pedido foi cancelado."],
    // A lista não lê o livro de devoluções, então não afirma que o dinheiro
    // voltou. Este pedido é PIX: sem contestação no cartão (29/11/2026).
    ["estornado", "Pagamento estornado. Toque para ver os detalhes."],
    [undefined, "Toque para ver os detalhes do pedido."],
  ])(
    "cancelado com %s: frase do gabarito, sem prometer devolução que a loja não decidiu",
    async (paymentStatus, frase) => {
      await renderizar({ ...pedidoBase, status: "cancelled", paymentStatus });
      const painel = hospedeiro.querySelector(
        '[data-testid="order-status-panel"]',
      );
      expect(painel?.textContent).toContain(frase);
      expect(painel?.classList.contains("min-h-[78px]")).toBe(true);
      expect(
        painel?.querySelector('[class*="truncate"], [class*="line-clamp"]'),
      ).toBeNull();
    },
  );

  it.each([
    [
      "credito",
      "Antes de comprar de novo, fale com a loja para confirmar se o pagamento do cartão foi aprovado.",
    ],
    [
      "debito",
      "Antes de comprar de novo, fale com a loja para confirmar se o pagamento do cartão foi aprovado.",
    ],
    ["pix", "O prazo para pagar terminou. Se não pagou, é só comprar de novo."],
  ] as const)(
    "pedido vencido com %s: orientação antes de recomprar",
    async (metodoOnline, frase) => {
      await renderizar({
        ...pedidoBase,
        status: "cancelled",
        paymentStatus: "expirado",
        metodoOnline,
      });
      const painel = hospedeiro.querySelector(
        '[data-testid="order-status-panel"]',
      );
      expect(painel?.textContent).toContain(frase);
      if (metodoOnline !== "pix") {
        expect(painel?.textContent).not.toContain("é só comprar de novo");
      }
    },
  );

  // Devolução da loja e contestação no cartão chegam à lista com o MESMO par
  // (`cancelled` + `estornado`) e sem o livro de devoluções: nos dois casos o
  // cartão não pode afirmar que o dinheiro voltou (quem decide é a ficha).
  // PIX não tem contestação no cartão, então não fala dela (29/11/2026).
  it.each([
    ["pix", "Pagamento estornado. Toque"],
    ["credito", "Pagamento estornado ou contestado no cartão."],
  ] as const)(
    "estornado com %s (devolução da loja ou contestação): não afirma que o dinheiro voltou",
    async (metodoOnline, frase) => {
      await renderizar({
        ...pedidoBase,
        paymentMethod: "online",
        status: "cancelled",
        paymentStatus: "estornado",
        metodoOnline,
      });
      const painel = hospedeiro.querySelector(
        '[data-testid="order-status-panel"]',
      );
      expect(painel?.textContent).toContain(frase);
      expect(painel?.textContent).not.toContain("foi devolvido");
    },
  );

  it("sem cobrança: altura menor, sem selo e sem botão de pagamento", async () => {
    await renderizar(pedidoBase);
    const painel = hospedeiro.querySelector(
      '[data-testid="order-status-panel"]',
    );
    expect(painel?.classList.contains("min-h-[104px]")).toBe(true);
    expect(
      painel?.querySelector('[data-testid="customer-payment-badge"]'),
    ).toBeNull();
    expect(painel?.querySelector("button")).toBeNull();
  });

  it("rastreio ocupa a legenda, quebra sem corte e não muda o mínimo do andamento", async () => {
    await renderizar({
      ...pedidoBase,
      status: "shipping",
      paymentStatus: "pago",
      trackingCode: "CODIGO-LONGO-1234567890123456789",
    });
    const painel = hospedeiro.querySelector(
      '[data-testid="order-status-panel"]',
    );
    expect(painel?.classList.contains("min-h-[136px]")).toBe(true);
    expect(painel?.querySelector(".break-all")?.textContent).toContain(
      "CODIGO-LONGO",
    );
    expect(painel?.textContent).not.toContain("Próxima etapa:");
  });

  it("pedido sem itens: sem <img> quebrada, mostra o ícone no lugar da foto", async () => {
    await renderizar({ ...pedidoBase, items: [] });

    expect(hospedeiro.querySelector("img")).toBeNull();
    expect(hospedeiro.textContent).toContain("Pedido");
  });

  it("cancelado aguardando pagamento: UM bloco âmbar com alerta, título 'não pague' e a frase", async () => {
    await renderizar({
      ...pedidoBase,
      status: "cancelled",
      paymentStatus: "aguardando" as PaymentStatus,
    });

    expect(
      hospedeiro.querySelector('[data-testid="order-status-trail"]'),
    ).toBeNull();
    const faixa = hospedeiro.querySelector(
      '[data-testid="order-status-panel"]',
    );
    expect(faixa?.classList.contains("border-t")).toBe(true);
    const bloco = faixa?.querySelector(
      '[data-testid="cancelled-order-notice"]',
    );
    expect(bloco).not.toBeNull();
    expect(bloco?.classList.contains("rounded-[14px]")).toBe(true);
    expect(bloco?.classList.contains("bg-amber-50")).toBe(true);
    expect(bloco?.classList.contains("dark:bg-amber-950/40")).toBe(true);
    expect(bloco?.querySelector("span.size-5 svg.text-white")).not.toBeNull();
    expect(
      bloco?.querySelector('[data-testid="cancelled-order-title"]')
        ?.textContent,
    ).toBe("Pedido cancelado — não pague");
    expect(
      bloco?.querySelector('[data-testid="cancelled-order-phrase"]')
        ?.textContent,
    ).toBe("Se o pagamento ainda estiver aberto no seu banco, não pague.");
    expect(faixa?.textContent).not.toContain("Este pedido foi cancelado");
    expect(
      faixa?.querySelector('[data-testid="customer-payment-badge"]'),
    ).toBeNull();
  });

  // O toque no card inteiro vem do `after:` do botão esticado sobre o card
  // (jsdom não desenha pseudo-elemento, então o que se prova aqui é a
  // montagem: o card é o `relative` que contém a camada, e o #id fica acima).
  it("o card inteiro é área de toque do 'Ver detalhes', e o número fica por cima", async () => {
    await renderizar(pedidoBase);

    const botao = hospedeiro.querySelector('[data-testid="order-card-open"]');
    expect(botao?.classList.contains("after:absolute")).toBe(true);
    expect(botao?.classList.contains("after:inset-0")).toBe(true);
    expect(botao?.classList.contains("relative")).toBe(false);

    const card = botao?.closest("div.relative.flex-col");
    expect(card?.classList.contains("relative")).toBe(true);

    const botaoId = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.includes(`#${numeroDoPedido(pedidoBase.id)}`),
    );
    expect(botaoId?.classList.contains("relative")).toBe(true);
    expect(botaoId?.classList.contains("z-10")).toBe(true);
  });

  it("'Ver detalhes' abre o pedido uma vez só (sem somar com o clique do card)", async () => {
    await renderizar(pedidoBase);

    const botao = Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Ver detalhes"),
    );
    await act(async () => {
      botao?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("tocar no número copia e NÃO abre o pedido", async () => {
    await renderizar(pedidoBase);

    const botaoId = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.includes(`#${numeroDoPedido(pedidoBase.id)}`),
    );
    expect(botaoId).toBeTruthy();
    await act(async () => {
      botaoId?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onNavigate).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain("Copiado!");
  });
});
