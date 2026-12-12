// @vitest-environment jsdom
//
// Cartão de pedido cancelado com pagamento recebido: a faixa do cartão precisa
// avisar em âmbar que há valor a devolver pela ficha, em vez de mostrar apenas
// "Pedido cancelado" em vermelho (e sem falar "antes de avançar", já que pedido
// cancelado não avança). Molde: admin-order-card-prova-forte.test.tsx.
import { AdminOrderCard } from "@/components/admin/orders/AdminOrderCard";
import type { Order } from "@/types";
import { TriangleAlert, XCircle } from "lucide-react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

const pedido = (sobre: Partial<Order> = {}): Order => ({
  id: "pedido-abc123",
  customer: { name: "Maria Aparecida", whatsapp: "11999999999" },
  items: [
    {
      productId: "p1",
      name: "Caneca térmica Inox 500 ml",
      quantity: 2,
      price: 10,
      image: "",
    },
  ],
  subtotal: 20,
  total: 20,
  shipping: 0,
  discount: 0,
  status: "cancelled",
  paymentMethod: "online",
  paymentStatus: "pago_apos_expirar",
  createdAt: "2026-10-17T12:00:00Z",
  updatedAt: "2026-10-17T12:00:00Z",
  cancelledAfterShipping: false,
  ...sobre,
});

function desenhar(order: Order, viewMode: "compact" | "detailed" = "compact") {
  act(() =>
    root.render(
      <AdminOrderCard
        order={order}
        viewMode={viewMode}
        onSelect={vi.fn()}
        onWhatsApp={vi.fn()}
        onRegistrarPagamento={vi.fn()}
        registrandoPagamento={false}
        onStatusChange={vi.fn()}
        onReceberAntesDeAvancar={vi.fn()}
        onAnularVenda={vi.fn()}
        isOffline={false}
        destaquePrimario
      />,
    ),
  );
}

function desenhoDoIcone(Icone: typeof TriangleAlert): string {
  const caixa = document.createElement("div");
  document.body.append(caixa);
  const raizIcone = createRoot(caixa);
  act(() => raizIcone.render(<Icone />));
  const formas = caixa.querySelector("svg")?.innerHTML ?? "";
  act(() => raizIcone.unmount());
  caixa.remove();
  return formas;
}

const faixa = () => host.querySelector<HTMLElement>(".pedido-linha-aviso");
const textoDoCartao = () => (host.textContent ?? "").replace(/\s+/g, " ");

let iconeAtencao = "";
let iconeCancelado = "";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-17T13:00:00Z"));
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  iconeAtencao = desenhoDoIcone(TriangleAlert);
  iconeCancelado = desenhoDoIcone(XCircle);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Cartão do pedido — cancelado com pagamento recebido avisa devolução", () => {
  it("os ícones de referência têm desenhos distintos (controle do teste)", () => {
    expect(iconeAtencao).not.toBe("");
    expect(iconeCancelado).not.toBe("");
    expect(iconeAtencao).not.toBe(iconeCancelado);
  });

  describe.each(["compact", "detailed"] as const)("modo %s", (viewMode) => {
    it.each(["pago_apos_expirar", "pago", "recebido_na_entrega"] as const)(
      "cancelado com %s mostra aviso âmbar para devolver o valor pela ficha, sem 'antes de avançar'",
      (paymentStatus) => {
        desenhar(
          pedido({
            status: "cancelled",
            paymentStatus,
            paymentMethod:
              paymentStatus === "recebido_na_entrega" ? "cash" : "online",
          }),
          viewMode,
        );

        const aviso = faixa();
        expect(aviso, "faixa de aviso do cartão").not.toBeNull();
        expect(aviso?.textContent?.trim()).toBe(
          paymentStatus === "recebido_na_entrega"
            ? "Pago e cancelado — combine a devolução do valor com o cliente."
            : "Pago e cancelado — devolva o valor pela ficha.",
        );
        expect(aviso?.className).toContain("text-amber-400");
        expect(aviso?.className).not.toContain("text-red-400");
        expect(aviso?.querySelector("svg")?.innerHTML).toBe(iconeAtencao);
        expect(aviso?.querySelector("svg")?.innerHTML).not.toBe(iconeCancelado);
        expect(textoDoCartao()).not.toContain("antes de avançar");
        expect(textoDoCartao()).not.toContain("Pedido cancelado");
      },
    );
  });

  it.each([
    "aguardando",
    "recusado",
    "expirado",
    "estornado",
    null,
    undefined,
  ] as const)(
    "cancelado sem pagamento recebido (%s) continua em vermelho dizendo 'Pedido cancelado'",
    (paymentStatus) => {
      desenhar(pedido({ status: "cancelled", paymentStatus }));

      const aviso = faixa();
      expect(aviso, "faixa de aviso do cartão").not.toBeNull();
      expect(aviso?.textContent?.trim()).toBe("Pedido cancelado");
      expect(aviso?.className).toContain("text-red-400");
      expect(aviso?.className).not.toContain("text-amber-400");
      expect(aviso?.querySelector("svg")?.innerHTML).toBe(iconeCancelado);
      expect(aviso?.querySelector("svg")?.innerHTML).not.toBe(iconeAtencao);
      expect(textoDoCartao()).not.toContain("devolva o valor pela ficha");
    },
  );

  it("controles: pedido não cancelado com pagamento recebido não ganha a faixa de devolução", () => {
    desenhar(pedido({ status: "pending", paymentStatus: "pago" }));
    expect(faixa()).toBeNull();

    desenhar(
      pedido({
        status: "delivered",
        paymentMethod: "cash",
        paymentStatus: "recebido_na_entrega",
      }),
    );
    expect(faixa()).toBeNull();
  });

  it("defensivo: pedido aberto com pago_apos_expirar mantém o aviso âmbar de conferência", () => {
    desenhar(pedido({ status: "pending", paymentStatus: "pago_apos_expirar" }));

    const aviso = faixa();
    expect(aviso).not.toBeNull();
    expect(aviso?.textContent?.trim()).toBe(
      "Pago fora do fluxo — precisa de atenção. Confira o pagamento na ficha antes de avançar.",
    );
    expect(aviso?.className).toContain("text-amber-400");
    expect(aviso?.querySelector("svg")?.innerHTML).toBe(iconeAtencao);
  });
});
