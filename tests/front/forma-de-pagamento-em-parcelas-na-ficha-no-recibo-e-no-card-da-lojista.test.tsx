// @vitest-environment jsdom
//
// A venda de R$ 149,80 em 3x no cartão: a cliente lê "Parcelado em 3x no
// cartão"; a lojista, para conferir com o extrato do Mercado Pago, precisa ler
// "em 3x" também. Aqui, as três telas do painel que desenham a forma de
// pagamento de UM pedido: a ficha (OrderDetail), o recibo de papel
// (OrderReceipt, montado escondido dentro da ficha) e o card da lista
// (AdminOrderCard). A planilha e a regra em si estão em
// forma-de-pagamento-em-parcelas-no-painel-da-lojista.test.ts.
//
// Molde de montagem: ficha-do-pedido-mesa-do-lojista.test.tsx (OrderDetail
// direto, @/lib/supabase mocado, `items: []`) e
// admin-order-card-forma-de-pagamento.test.tsx (AdminOrderCard).
import { AdminOrderCard } from "@/components/admin/orders/AdminOrderCard";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CREDITO = "Cartão de crédito pelo site";

function pedido(sobre: Partial<Order> = {}): Order {
  return {
    id: "aaaaaaaa-0000-0000-0000-000000eca2d5",
    customer: {
      name: "Ana Souza",
      whatsapp: "34999998888",
      address: "Rua das Flores",
      number: "123",
      neighborhood: "Centro",
      city: "Patos de Minas",
      state: "MG",
    },
    items: [],
    subtotal: 149.8,
    shipping: 0,
    discount: 0,
    total: 149.8,
    paymentMethod: "online",
    metodoOnline: "credito",
    parcelas: 3,
    status: "pending",
    paymentStatus: "pago",
    createdAt: "2026-09-01T14:32:00.000Z",
    updatedAt: "2026-09-01T14:32:00.000Z",
    cancelledAfterShipping: false,
    pagamentoRecebidoEm: null,
    pagamentoRecebidoPor: null,
    ...sobre,
  };
}

const casos = [
  ["crédito 3x", { parcelas: 3 }, `${CREDITO} em 3x`],
  ["crédito 12x", { parcelas: 12 }, `${CREDITO} em 12x`],
] as const;

// Quem NÃO pode ganhar "em Nx": crédito à vista, débito e PIX pelo site.
const semParcelas = [
  ["crédito à vista (1x)", { parcelas: 1 }, CREDITO],
  ["crédito sem parcelas gravadas", { parcelas: null }, CREDITO],
  [
    "débito",
    { metodoOnline: "debito", parcelas: null } as Partial<Order>,
    "Cartão de débito pelo site",
  ],
  [
    "PIX pelo site",
    { metodoOnline: "pix", parcelas: null } as Partial<Order>,
    "PIX pelo site",
  ],
] as const;

describe("painel da lojista — forma de pagamento com parcelas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function renderizarFicha(order: Order) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(<OrderDetail order={order} onStatusChange={vi.fn()} />);
    });
  }

  // O recibo de papel é um portal para o <body> (fica fora do hospedeiro).
  const papel = () => document.querySelector("[data-tema-fixo]");

  function textoDoCard(order: Order): string {
    act(() => {
      raiz.render(
        <AdminOrderCard
          order={order}
          viewMode="compact"
          onSelect={vi.fn()}
          onWhatsApp={vi.fn()}
          onRegistrarPagamento={vi.fn()}
          registrandoPagamento={false}
        />,
      );
    });
    return hospedeiro.textContent ?? "";
  }

  describe.each(casos)("%s", (_, sobre, esperado) => {
    it("a ficha do pedido diz o parcelamento", async () => {
      await renderizarFicha(pedido(sobre));
      expect(hospedeiro.textContent).toContain(esperado);
    });

    it("o recibo de papel diz o parcelamento", async () => {
      await renderizarFicha(pedido(sobre));
      expect(papel()?.textContent).toContain(`Pagamento: ${esperado}`);
    });

    it("o card da lista diz o parcelamento", () => {
      expect(textoDoCard(pedido(sobre))).toContain(esperado);
    });
  });

  describe.each(semParcelas)("%s fica como hoje", (_, sobre, esperado) => {
    it("ficha: sem 'em Nx'", async () => {
      await renderizarFicha(pedido(sobre));
      expect(hospedeiro.textContent).toContain(esperado);
      expect(hospedeiro.textContent).not.toMatch(/ em \d+x/);
    });

    it("recibo de papel: sem 'em Nx'", async () => {
      await renderizarFicha(pedido(sobre));
      expect(papel()?.textContent).toContain(`Pagamento: ${esperado}`);
      expect(papel()?.textContent).not.toMatch(/ em \d+x/);
    });

    it("card da lista: sem 'em Nx'", () => {
      const texto = textoDoCard(pedido(sobre));
      expect(texto).toContain(esperado);
      expect(texto).not.toMatch(/ em \d+x/);
    });
  });
});
