// @vitest-environment jsdom
//
// Cartão do pedido CANCELADO na lista do cliente (OrderList): antes o cartão
// repetia o cancelamento três vezes (ponto + "Este pedido foi cancelado", selo
// CustomerPaymentBadge e a frase abaixo). Agora SOMENTE `status === "cancelled"`
// usa UM bloco arredondado (`rounded-[14px] p-3`) com ícone branco em círculo
// de 20 px, título 15 px semibold (derivado de `customerPaymentStatusEntry`,
// sem duplicar a regra) e a frase atual em 13 px / leading-4 / text-foreground/80.
//
// Falha no código antigo: "cancelado" aparecia repetido no painel (frase fixa +
// selo), havia CustomerPaymentBadge e ponto `size-2.5` no cartão cancelado.
import { customerPaymentStatusEntry } from "@/components/ui/custom/CustomerPaymentBadge";
import type { Order, OrderStatus, PaymentStatus } from "@/types";
import { AlertTriangle, DollarSign, X } from "lucide-react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: vi.fn().mockResolvedValue(true),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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
  paymentMethod: "online",
  metodoOnline: "pix",
  status: "cancelled",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

function contarCancelado(texto: string): number {
  return (texto.match(/cancelado/gi) ?? []).length;
}

function desenhoDoIcone(Icone: typeof X): string {
  const lado = document.createElement("div");
  document.body.appendChild(lado);
  const outraRaiz = createRoot(lado);
  act(() => {
    outraRaiz.render(<Icone />);
  });
  const formas = lado.querySelector("svg")?.innerHTML ?? "";
  act(() => outraRaiz.unmount());
  lado.remove();
  return formas;
}

describe("OrderList — cartão cancelado em bloco único (3 tons)", () => {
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
  });

  async function renderizar(extra: Partial<Order>) {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    await act(async () => {
      raiz.render(
        <OrderList
          orders={[{ ...pedidoBase, ...extra }]}
          onNavigate={() => undefined}
        />,
      );
    });
  }

  const painel = () =>
    hospedeiro.querySelector<HTMLElement>('[data-testid="order-status-panel"]');
  const bloco = () =>
    painel()?.querySelector<HTMLElement>(
      '[data-testid="cancelled-order-notice"]',
    );
  const titulo = () =>
    bloco()?.querySelector<HTMLElement>(
      '[data-testid="cancelled-order-title"]',
    );
  const frase = () =>
    bloco()?.querySelector<HTMLElement>(
      '[data-testid="cancelled-order-phrase"]',
    );

  it.each<[string, Partial<Order>, string, string]>([
    [
      "aguardando (não pague)",
      { paymentStatus: "aguardando" },
      "Pedido cancelado — não pague",
      "Se o pagamento ainda estiver aberto no seu banco, não pague.",
    ],
    [
      "pago",
      { paymentStatus: "pago" },
      "Pedido cancelado · Pago",
      "Seu pagamento foi recebido. Toque para ver o que acontece com ele.",
    ],
    [
      "pago após expirar",
      { paymentStatus: "pago_apos_expirar" },
      "Pedido cancelado · Pagamento recebido — pedido já encerrado",
      "Seu pagamento foi recebido. A loja vai devolver o valor.",
    ],
    [
      "recebido na entrega",
      { paymentStatus: "recebido_na_entrega" },
      "Pedido cancelado · Pago — fale com a loja",
      "Seu pagamento foi recebido. Fale com a loja para resolver.",
    ],
    [
      "estornado online (PIX)",
      { paymentStatus: "estornado", metodoOnline: "pix" },
      "Pedido cancelado · Pagamento estornado",
      "Pagamento estornado. Toque para ver os detalhes.",
    ],
    [
      "estornado online (cartão)",
      { paymentStatus: "estornado", metodoOnline: "credito" },
      "Pedido cancelado · Pagamento estornado",
      "Pagamento estornado ou contestado no cartão. Toque para ver os detalhes.",
    ],
    [
      "estornado no balcão",
      { paymentStatus: "estornado", canal: "presencial" },
      "Pedido cancelado · Venda anulada",
      "Esta compra foi anulada pela loja. A devolução do valor é combinada com a loja.",
    ],
    [
      "expirado no PIX",
      { paymentStatus: "expirado", metodoOnline: "pix" },
      "Pedido cancelado",
      "O prazo para pagar terminou. Se não pagou, é só comprar de novo.",
    ],
    [
      "expirado no cartão",
      { paymentStatus: "expirado", metodoOnline: "credito" },
      "Pedido cancelado",
      "O prazo do pagamento terminou e o pedido foi cancelado. Antes de comprar de novo, fale com a loja para confirmar se o pagamento do cartão foi aprovado.",
    ],
    [
      "recusado",
      { paymentStatus: "recusado" },
      "Pedido cancelado",
      "O pagamento não foi aprovado e o pedido foi cancelado.",
    ],
    [
      "sem cobrança",
      { paymentStatus: null },
      "Pedido cancelado",
      "Toque para ver os detalhes do pedido.",
    ],
    [
      "sem confirmação da loja",
      { paymentStatus: null, canceladoPorFaltaDeConfirmacao: true },
      "Cancelado: a loja não confirmou a tempo",
      "Toque para ver os detalhes do pedido.",
    ],
  ])(
    "%s: a palavra 'cancelado' aparece uma vez só como título, sem selo nem ponto repetidos",
    async (_caso, extra, tituloEsperado, fraseEsperada) => {
      await renderizar(extra);

      expect(
        painel()?.querySelector('[data-testid="customer-payment-badge"]'),
      ).toBeNull();
      expect(painel()?.querySelector("span.size-2\\.5")).toBeNull();
      expect(painel()?.textContent).not.toContain("Este pedido foi cancelado");

      const tituloEl = titulo();
      const fraseEl = frase();
      expect(tituloEl?.textContent).toBe(tituloEsperado);
      expect(fraseEl?.textContent).toBe(fraseEsperada);

      // Fora do parágrafo da frase, a palavra "cancelado" existe UMA vez só (o título).
      const textoDoPainelSemFrase = (painel()?.textContent ?? "").replace(
        fraseEsperada,
        "",
      );
      expect(contarCancelado(textoDoPainelSemFrase)).toBe(1);
      expect(contarCancelado(tituloEl?.textContent ?? "")).toBe(1);

      // Tipografia e geometria do bloco único.
      expect(bloco()?.className).toContain("rounded-[14px]");
      expect(bloco()?.className).toContain("p-3");
      expect(tituloEl?.className).toContain("text-[15px]");
      expect(tituloEl?.className).toContain("font-semibold");
      expect(fraseEl?.className).toContain("text-[13px]");
      expect(fraseEl?.className).toContain("leading-4");
      expect(fraseEl?.className).toContain("text-foreground/80");
    },
  );

  it("tom 1 (aguardando): fundo âmbar claro + dark, círculo 20px com alerta branco", async () => {
    await renderizar({ paymentStatus: "aguardando" });

    expect(bloco()?.className).toContain("bg-amber-50");
    expect(bloco()?.className).toContain("dark:bg-amber-950/40");
    expect(titulo()?.className).toContain("text-amber-900");
    expect(titulo()?.className).toContain("dark:text-amber-200");

    const circulo = bloco()?.querySelector("span.size-5.rounded-full");
    expect(circulo?.className).toContain("bg-amber-700");
    expect(circulo?.className).toContain("dark:bg-amber-600");
    const svg = circulo?.querySelector("svg");
    expect(svg?.classList.contains("text-white")).toBe(true);
    expect(svg?.innerHTML).toBe(desenhoDoIcone(AlertTriangle));
  });

  it.each<PaymentStatus>([
    "pago",
    "pago_apos_expirar",
    "recebido_na_entrega",
    "estornado",
  ])(
    "tom 2 (dinheiro: %s): fundo sky + dark, círculo 20px com ícone de dinheiro branco",
    async (paymentStatus) => {
      await renderizar({ paymentStatus });

      expect(bloco()?.className).toContain("bg-sky-50");
      expect(bloco()?.className).toContain("dark:bg-sky-950/40");
      expect(titulo()?.className).toContain("text-sky-900");
      expect(titulo()?.className).toContain("dark:text-sky-200");

      const circulo = bloco()?.querySelector("span.size-5.rounded-full");
      expect(circulo?.className).toContain("bg-sky-700");
      expect(circulo?.className).toContain("dark:bg-sky-600");
      const svg = circulo?.querySelector("svg");
      expect(svg?.classList.contains("text-white")).toBe(true);
      expect(svg?.innerHTML).toBe(desenhoDoIcone(DollarSign));
    },
  );

  it.each<PaymentStatus | null>(["expirado", "recusado", null])(
    "tom 3 (%s): fundo bg-muted, círculo 20px vermelho + dark com X branco",
    async (paymentStatus) => {
      await renderizar({ paymentStatus });

      expect(bloco()?.className).toContain("bg-muted");
      expect(titulo()?.className).toContain("text-foreground");

      const circulo = bloco()?.querySelector("span.size-5.rounded-full");
      expect(circulo?.className).toContain("bg-red-600");
      expect(circulo?.className).toContain("dark:bg-red-500");
      const svg = circulo?.querySelector("svg");
      expect(svg?.classList.contains("text-white")).toBe(true);
      expect(svg?.innerHTML).toBe(desenhoDoIcone(X));
    },
  );

  it("rastreio histórico continua visível no cartão cancelado", async () => {
    await renderizar({
      paymentStatus: "pago",
      trackingCode: "BR123456789BR",
    });

    expect(bloco()).not.toBeNull();
    expect(painel()?.textContent).toContain("Rastreio BR123456789BR");
  });

  it.each<OrderStatus>(["pending", "processing", "shipping", "delivered"])(
    "controle — cartão NÃO cancelado (%s) não muda: mantém ponto, selo e trilha",
    async (status) => {
      await renderizar({ status, paymentStatus: "pago" });

      expect(bloco()).toBeNull();
      expect(painel()?.querySelector("span.size-2\\.5")).not.toBeNull();
      expect(
        painel()?.querySelector('[data-testid="customer-payment-badge"]')
          ?.textContent,
      ).toBe("Pagamento confirmado");
      if (status === "delivered") {
        expect(
          painel()?.querySelector('[data-testid="order-status-trail"]'),
        ).toBeNull();
      } else {
        expect(
          painel()?.querySelector('[data-testid="order-status-trail"]'),
        ).not.toBeNull();
      }
    },
  );

  it("customerPaymentStatusEntry centraliza 'Venda anulada' do balcão sem duplicar a regra", () => {
    expect(customerPaymentStatusEntry("estornado", "cancelled", true)).toEqual({
      label: "Venda anulada",
      tone: "neutro",
    });
    expect(customerPaymentStatusEntry("estornado", "cancelled", false)).toEqual(
      {
        label: "Pagamento estornado",
        tone: "neutro",
      },
    );
  });
});
