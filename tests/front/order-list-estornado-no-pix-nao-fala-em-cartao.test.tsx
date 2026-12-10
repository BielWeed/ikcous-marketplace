// @vitest-environment jsdom
//
// "Meus pedidos", pedido cancelado e estornado (29/11/2026, continuação do
// conserto da ficha do pedido). A frase da lista dizia "Pagamento estornado ou
// contestado no cartão" até para quem pagou no PIX — e PIX não tem contestação
// no cartão. E depois do "Já estornei" da loja, o sino já diz "a loja informou
// que devolveu", mas a lista seguia falando em cartão. Mesmo critério da ficha:
//   - aviso do "Já estornei" deste pedido no sino → "A loja informou...";
//   - PIX (pelo site ou gravado como forma) → frase sem cartão;
//   - cartão ou forma desconhecida → o texto de sempre (controle).
// O sinal do "Já estornei" é o aviso que o sino JÁ carregou (nenhuma consulta
// nova): aqui o contexto do sino é montado à mão.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  NotificationContext,
  type ValorDoContextoDeNotificacoes,
} from "@/contexts/NotificationContextCore";
import type { Notification, Order } from "@/types";

vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: vi.fn().mockResolvedValue(true),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TEXTO_DO_CARTAO =
  "Pagamento estornado ou contestado no cartão. Toque para ver os detalhes.";
const TEXTO_DO_PIX = "Pagamento estornado. Toque para ver os detalhes.";
const LOJA_INFORMOU =
  "A loja informou que devolveu o seu dinheiro. Toque para ver os detalhes.";

function pedido(extra: Partial<Order>): Order {
  return {
    id: "pedido-1",
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [
      { productId: "p1", name: "Blusa", price: 100, quantity: 1, image: "" },
    ],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "online",
    metodoOnline: "pix",
    status: "cancelled",
    paymentStatus: "estornado",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    cancelledAfterShipping: false,
    ...extra,
  };
}

function aviso(extra: Partial<Notification> = {}): Notification {
  return {
    id: "aviso-1",
    title: "A loja informou a devolução",
    message: "A loja informou que já devolveu o dinheiro deste pedido.",
    type: "system",
    read: true,
    created_at: new Date(0).toISOString(),
    order_id: "pedido-1",
    evento: "estorno_manual_registrado",
    ...extra,
  };
}

function sino(notifications: Notification[]): ValorDoContextoDeNotificacoes {
  return {
    notifications,
    unreadCount: 0,
    loading: false,
    erro: null,
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    deleteNotification: vi.fn(),
    refresh: vi.fn(),
    markOrderAsRead: vi.fn(),
  };
}

describe("Meus pedidos — cancelado e estornado: a frase segue a forma de pagamento", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
  });

  // Devolve a frase do pedido cancelado (o parágrafo abaixo do título).
  async function frase(
    extra: Partial<Order>,
    avisos: Notification[] | null,
  ): Promise<string> {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    const lista = (
      <OrderList orders={[pedido(extra)]} onNavigate={() => undefined} />
    );
    await act(async () => {
      raiz.render(
        avisos === null ? (
          lista
        ) : (
          <NotificationContext.Provider value={sino(avisos)}>
            {lista}
          </NotificationContext.Provider>
        ),
      );
    });
    const p = host.querySelector(
      '[data-testid="order-status-panel"] p[data-testid="cancelled-order-phrase"]',
    );
    expect(p).not.toBeNull();
    return p?.textContent ?? "";
  }

  it.each<[string, Partial<Order>]>([
    ["PIX pelo site", { paymentMethod: "online", metodoOnline: "pix" }],
    [
      "PIX gravado como forma de pagamento",
      { paymentMethod: "pix", metodoOnline: null },
    ],
  ])("%s, sem aviso: não fala em cartão", async (_nome, forma) => {
    const texto = await frase(forma, []);
    expect(texto).toBe(TEXTO_DO_PIX);
    expect(texto).not.toMatch(/cartão|contestad/i);
  });

  it("PIX fora do provedor do sino: também sem cartão", async () => {
    expect(await frase({}, null)).toBe(TEXTO_DO_PIX);
  });

  it("PIX com o aviso do 'Já estornei': a loja informou a devolução", async () => {
    expect(await frase({}, [aviso()])).toBe(LOJA_INFORMOU);
  });

  it("cartão com o aviso do 'Já estornei': também a loja informou, sem contestação", async () => {
    expect(await frase({ metodoOnline: "credito" }, [aviso()])).toBe(
      LOJA_INFORMOU,
    );
  });

  it("o id do aviso compara sem diferença de maiúsculas", async () => {
    expect(await frase({}, [aviso({ order_id: "PEDIDO-1" })])).toBe(
      LOJA_INFORMOU,
    );
  });

  it.each<[string, Partial<Order>]>([
    ["crédito", { metodoOnline: "credito" }],
    ["débito", { metodoOnline: "debito" }],
    ["forma online desconhecida", { metodoOnline: null }],
    ["cartão na entrega", { paymentMethod: "card", metodoOnline: null }],
  ])(
    "%s, sem aviso: mantém o texto do cartão (controle)",
    async (_nome, forma) => {
      expect(await frase(forma, [])).toBe(TEXTO_DO_CARTAO);
    },
  );

  it("aviso de OUTRO evento ou de OUTRO pedido não vale como devolução informada", async () => {
    expect(
      await frase({ metodoOnline: "credito" }, [
        aviso({ evento: "status_alterado" }),
        aviso({ id: "aviso-2", order_id: "pedido-2" }),
      ]),
    ).toBe(TEXTO_DO_CARTAO);
  });

  it("venda anulada no balcão continua com a frase do balcão, mesmo com aviso", async () => {
    expect(await frase({ canal: "presencial" }, [aviso()])).toBe(
      "Esta compra foi anulada pela loja. A devolução do valor é combinada com a loja.",
    );
  });
});
