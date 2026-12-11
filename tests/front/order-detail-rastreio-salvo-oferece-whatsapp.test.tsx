// @vitest-environment jsdom
// Achado 2 (app): ao salvar o código de rastreio em pedido já enviado, o toast
// oferece o botão WhatsApp com a mensagem de status levando o código salvo.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { abrirWhatsapp } = vi.hoisted(() => ({
  abrirWhatsapp: vi.fn(),
}));

vi.mock("@/lib/abrir-whatsapp", () => ({
  abrirWhatsapp: (...args: unknown[]) => abrirWhatsapp(...args),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      update: () => {
        const cadeia = {
          eq: () => cadeia,
          or: () => cadeia,
          select: () =>
            Promise.resolve({ data: [{ id: "ped-1" }], error: null }),
        };
        return cadeia;
      },
      select: () => {
        const cadeia = {
          eq: () => cadeia,
          neq: () => cadeia,
          in: () => cadeia,
          abortSignal: () => cadeia,
          limit: () => Promise.resolve({ data: [], error: null }),
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        };
        return cadeia;
      },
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const pedidoEnviado: Order = {
  id: "ped-enviado-123456",
  customer: { name: "Maria Teste", whatsapp: "34999999999" },
  items: [],
  subtotal: 100,
  shipping: 20,
  discount: 0,
  total: 120,
  paymentMethod: "online",
  paymentStatus: "pago",
  status: "shipping",
  createdAt: "2026-11-27T10:00:00Z",
  updatedAt: "2026-11-27T10:00:00Z",
  cancelledAfterShipping: false,
};

describe("OrderDetail — salvar rastreio oferece botão WhatsApp", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  function botao(texto: string) {
    const encontrado = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === texto,
    );
    if (!encontrado) throw new Error(`Botão ausente: ${texto}`);
    return encontrado;
  }

  it("toast ao salvar rastreio em pedido enviado tem ação WhatsApp com o código salvo", async () => {
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={pedidoEnviado}
          onStatusChange={vi.fn()}
          storeName="Loja Exemplo"
        />,
      );
    });

    act(() => botao("Adicionar rastreio").click());
    const campo = hospedeiro.querySelector<HTMLInputElement>("#tracking-input");
    if (!campo) throw new Error("Campo de rastreio ausente");
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    if (!setter) throw new Error("Campo sem setter");
    act(() => {
      setter.call(campo, "BR987654321BR");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      botao("Salvar").click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const chamada = vi
      .mocked(toast.success)
      .mock.calls.find(([titulo]) => titulo === "Código de rastreio salvo!");
    const acao = (
      chamada?.[1] as { action?: { label: string; onClick: () => void } }
    )?.action;
    expect(acao?.label).toBe("WhatsApp");

    act(() => acao?.onClick());
    expect(abrirWhatsapp).toHaveBeenCalledTimes(1);
    const url = String(abrirWhatsapp.mock.calls[0]?.[0] ?? "");
    const mensagem = decodeURIComponent(url.split("?text=")[1] ?? "");
    expect(mensagem).toContain("Status: A caminho");
    expect(mensagem).toContain("Código de rastreio: BR987654321BR");
    expect(mensagem).toContain("Loja Exemplo");
  });
});
