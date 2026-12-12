// @vitest-environment jsdom
//
// Botões e links só de ícone na ficha do pedido (OrderDetail): todos devem
// expor nome acessível via `aria-label` mantendo o `title` atual.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: (tabela: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () =>
            Promise.resolve({
              data:
                tabela === "config_mototaxi"
                  ? { whatsapp: null, nome: null }
                  : null,
              error: null,
            }),
        }),
      }),
    }),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoComRastreio(): Order {
  return {
    id: "8acf17aa-0000-0000-0000-000000000000",
    customer: { name: "Maria", whatsapp: "34999998888", address: "Rua A" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    paymentStatus: "pago",
    status: "shipping",
    trackingCode: "AA123456789BR",
    createdAt: "2026-10-08T14:00:00.000Z",
    updatedAt: "2026-10-08T14:00:00.000Z",
    cancelledAfterShipping: false,
  };
}

describe("OrderDetail — aria-label nos controles só de ícone", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    // Relógio fixo só no `Date` (o pedido é de 08/10/2026): timers e promessas
    // seguem reais, e a ficha não muda com o passar dos dias.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-09T12:00:00.000Z"));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function renderizar(order: Order) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(<OrderDetail order={order} onStatusChange={vi.fn()} />);
    });
  }

  it("expõe aria-label nos botões de imprimir, copiar, editar e no link de rastreio", async () => {
    await renderizar(pedidoComRastreio());

    const imprimir = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Imprimir Pedido"]',
    );
    expect(imprimir).not.toBeNull();
    expect(imprimir?.getAttribute("title")).toBe("Imprimir Pedido");

    const copiar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Copiar Código"]',
    );
    expect(copiar).not.toBeNull();
    expect(copiar?.getAttribute("title")).toBe("Copiar Código");

    const rastrear = hospedeiro.querySelector<HTMLAnchorElement>(
      'a[aria-label="Rastrear o pacote"]',
    );
    expect(rastrear).not.toBeNull();
    expect(rastrear?.getAttribute("title")).toBe("Rastrear o pacote");
    expect(rastrear?.getAttribute("href")).toBeTruthy();

    const editar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Editar Código"]',
    );
    expect(editar).not.toBeNull();
    expect(editar?.getAttribute("title")).toBe("Editar Código");
  });
});
