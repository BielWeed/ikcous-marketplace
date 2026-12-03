// @vitest-environment jsdom
//
// OrderList — copiedTimerRef + montadoRef:
// 1. Copiar um segundo pedido 1000 ms depois do primeiro limpa o timer anterior:
//    o estado "Copiado!" do segundo pedido nao some aos 2000 ms do primeiro,
//    mas sim aos 2000 ms do segundo clique.
// 2. Desmontar durante a espera da copia ou do timer cancela o timer e nao
//    toca estado/toast apos o desmonte.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Order } from "@/types";

const copiar = vi.hoisted(() => vi.fn());
const aviso = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("@/lib/copiar-para-clipboard", () => ({ copiarParaClipboard: copiar }));
vi.mock("sonner", () => ({ toast: aviso }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

function criarPedido(id: string): Order {
  return {
    id,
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
}

const pedido1 = criarPedido("aaaaaaaa-1111-2222-3333-444444111111");
const pedido2 = criarPedido("bbbbbbbb-2222-3333-4444-555555222222");

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("OrderList: reagendamento de copiedTimerRef e cleanup no unmount", () => {
  beforeAll(async () => {
    await import("@/components/ui/custom/OrderList");
  }, 60_000);

  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    vi.useFakeTimers();
    copiar.mockReset();
    aviso.success.mockReset();
    aviso.error.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    await act(async () => {
      raiz.render(
        <OrderList orders={[pedido1, pedido2]} onNavigate={vi.fn()} />,
      );
    });
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  const botoesCopiar = () =>
    Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>(
        'button[aria-label="Copiar número do pedido"]',
      ),
    );

  it("segundo clique 1000ms depois do primeiro preserva 'Copiado!' pelos 2000ms completos do segundo clique", async () => {
    copiar.mockResolvedValue(true);

    await act(async () => {
      botoesCopiar()[0].click();
    });
    expect(botoesCopiar()[0].textContent).toContain("Copiado!");

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {
      botoesCopiar()[1].click();
    });
    expect(botoesCopiar()[1].textContent).toContain("Copiado!");

    // Aos 2000ms do primeiro clique (1000ms do segundo), o timer antigo nao pode limpar!
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(botoesCopiar()[1].textContent).toContain("Copiado!");

    // Aos 2000ms do segundo clique, limpa.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(botoesCopiar()[1].textContent).not.toContain("Copiado!");
  });

  it("desmontar antes de copiarParaClipboard resolver nao dispara toast nem timer", async () => {
    let resolver!: (ok: boolean) => void;
    copiar.mockReturnValue(
      new Promise<boolean>((res) => {
        resolver = res;
      }),
    );

    await act(async () => {
      botoesCopiar()[0].click();
    });
    act(() => {
      raiz.unmount();
    });

    await act(async () => {
      resolver(true);
    });
    expect(aviso.success).not.toHaveBeenCalled();
    expect(aviso.error).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
