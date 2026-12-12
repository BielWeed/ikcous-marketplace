// @vitest-environment jsdom
/**
 * Ficha do pedido — rastreio normalizado igual ao já gravado.
 *
 * Quando o código digitado normaliza para o MESMO valor que já estava salvo
 * (ex.: "AA 123 456 789 BR" sobre "AA123456789BR", ou só espaços sobre vazio),
 * `order.trackingCode` não muda e o efeito de sincronia não roda de novo.
 * Sem atualizar `trackingValue` junto de `localTrackingCode` ao salvar, reabrir
 * a edição deixava o campo "sujo" com o texto não normalizado, exibia o aviso
 * falso "Salvo agora: ..." e acusava rascunho pendente no Voltar.
 */
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { atualizar } = vi.hoisted(() => ({ atualizar: vi.fn() }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: () => ({
          abortSignal() {
            return this;
          },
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
      update: (valores: unknown) => {
        atualizar(tabela, valores);
        const cadeia = {
          eq: () => cadeia,
          or: () => cadeia,
          select: () => Promise.resolve({ data: [{ id: "A" }], error: null }),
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

function pedido(trackingCode: string): Order {
  return {
    id: "A",
    notes: "",
    trackingCode,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    paymentStatus: "pago",
    status: "processing",
    createdAt: "2026-10-16T10:00:00Z",
    updatedAt: "2026-10-16T10:00:00Z",
    cancelledAfterShipping: false,
  };
}

describe("ficha do pedido — salvar rastreio que normaliza para o mesmo valor não deixa o campo sujo", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  const onStatusChange = vi.fn();
  const onRascunhoPendente = vi.fn();
  const ultimoRascunho = () => onRascunhoPendente.mock.calls.at(-1)?.[0];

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

  async function mostrar(order: Order) {
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={order}
          onStatusChange={onStatusChange}
          onRascunhoPendente={onRascunhoPendente}
        />,
      );
    });
  }

  function campoRastreio(): HTMLInputElement {
    const elemento =
      hospedeiro.querySelector<HTMLInputElement>("#tracking-input");
    if (!elemento) throw new Error("Campo ausente: #tracking-input");
    return elemento;
  }

  function clicar(texto: string) {
    const botao = [...hospedeiro.querySelectorAll("button")].find(
      (b) =>
        b.textContent?.trim() === texto || b.getAttribute("title") === texto,
    );
    if (!botao) throw new Error(`Botão ausente: ${texto}`);
    act(() => botao.click());
  }

  function digitarNoCampoDoCodigo(texto: string) {
    const elemento = campoRastreio();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    if (!setter) throw new Error("Campo sem setter de valor");
    act(() => {
      setter.call(elemento, texto);
      elemento.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("código com espaços e minúsculas igual ao já salvo: reabrir mostra o normalizado, sem aviso falso e sem rascunho pendente", async () => {
    await mostrar(pedido("AA123456789BR"));
    clicar("Editar Código");
    digitarNoCampoDoCodigo("aa 123 456 789 br");
    expect(ultimoRascunho()).toBe(true);

    await act(async () => clicar("Salvar"));

    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledWith("marketplace_orders", {
      tracking_code: "AA123456789BR",
    });
    expect(ultimoRascunho()).toBe(false);

    // Reabre a edição: o campo deve mostrar o valor normalizado, não os espaços antigos.
    clicar("Editar Código");
    expect(campoRastreio().value).toBe("AA123456789BR");
    expect(hospedeiro.textContent).not.toContain("Salvo agora:");
    expect(ultimoRascunho()).toBe(false);
  });

  it("só espaços sobre pedido sem rastreio: grava NULL e reabrir deixa o campo vazio sem rascunho pendente", async () => {
    await mostrar(pedido(""));
    clicar("Adicionar rastreio");
    digitarNoCampoDoCodigo("   ");
    expect(ultimoRascunho()).toBe(true);

    await act(async () => clicar("Salvar"));

    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledWith("marketplace_orders", {
      tracking_code: null,
    });
    expect(ultimoRascunho()).toBe(false);

    clicar("Adicionar rastreio");
    expect(campoRastreio().value).toBe("");
    expect(hospedeiro.textContent).not.toContain("Salvo agora:");
    expect(ultimoRascunho()).toBe(false);
  });

  it("apagar código existente com espaços grava NULL e reabrir não mantém espaços como rascunho", async () => {
    await mostrar(pedido("AA123456789BR"));
    clicar("Editar Código");
    digitarNoCampoDoCodigo("   ");
    expect(ultimoRascunho()).toBe(true);

    await act(async () => clicar("Salvar"));

    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledWith("marketplace_orders", {
      tracking_code: null,
    });
    expect(ultimoRascunho()).toBe(false);

    clicar("Adicionar rastreio");
    expect(campoRastreio().value).toBe("");
    expect(ultimoRascunho()).toBe(false);
  });
});
