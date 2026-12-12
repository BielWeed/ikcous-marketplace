// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { OrderReceipt } from "@/components/admin/orders/OrderReceipt";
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

const pedido: Order = {
  id: "8acf17aa-0000-0000-0000-000000000000",
  customer: { name: "Cliente Teste", whatsapp: "" },
  items: [],
  subtotal: 100,
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "online",
  metodoOnline: "pix",
  status: "delivered",
  paymentStatus: "pago",
  createdAt: "",
  updatedAt: "",
  cancelledAfterShipping: false,
};

describe("recibo impresso — somente o estorno confirmado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  const papel = () => document.querySelector("[data-tema-fixo]");

  function renderizar(order: Order, valorEstornado?: number) {
    const props = { order, valorEstornado, storeName: "Loja Teste" };
    act(() => raiz.render(<OrderReceipt {...props} />));
  }

  function conferirTotais(reembolsado: string, totalMenosReembolsoMP: string) {
    const rotulo = [...(papel()?.querySelectorAll("span") ?? [])].find(
      (elemento) => elemento.textContent === "TOTAL",
    );
    const totais = rotulo?.parentElement?.parentElement;
    expect(totais?.classList.contains("print:break-inside-avoid")).toBe(true);
    const linhas = [...(totais?.children ?? [])].map((linha) =>
      [...linha.childNodes]
        .map((parte) => parte.textContent)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    expect(linhas.slice(linhas.indexOf("TOTAL R$ 100,00"), -2)).toEqual([
      "TOTAL R$ 100,00",
      `Reembolsado pelo Mercado Pago: R$ ${reembolsado}`,
      `Total menos reembolso do Mercado Pago: R$ ${totalMenosReembolsoMP}`,
    ]);
  }

  it("reimprime pela ficha sem apresentar o desconto só do Mercado Pago como saldo final", async () => {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={{
            ...pedido,
            retiradaNaLoja: true,
            valorEstornado: 20,
            valorDevolvidoPorDevolucao: 30,
          }}
          onStatusChange={vi.fn()}
        />,
      );
    });
    conferirTotais("20,00", "80,00");
  });

  it.each([
    [33.33, "33,33", "66,67"],
    [100, "100,00", "0,00"],
    [130, "100,00", "0,00"],
  ])(
    "de R$ 100,00 com estorno de %s, imprime R$ %s reembolsados pelo Mercado Pago e R$ %s após descontar apenas esse valor",
    (estorno, reembolsado, totalMenosReembolsoMP) => {
      renderizar(pedido, estorno);
      conferirTotais(reembolsado, totalMenosReembolsoMP);
    },
  );

  it("não imprime as linhas de reembolso em pedido cancelado", () => {
    renderizar({ ...pedido, status: "cancelled" }, 30);
    expect(papel()?.textContent).toContain("Cancelado · nada a receber");
    expect(papel()?.textContent).not.toMatch(/Reembolsado|Total .*reembolso/);
  });

  it.each([undefined, 0])(
    "mantém HTML e CSS de impressão byte a byte com estorno %s, mesmo havendo devolução manual",
    (estorno) => {
      renderizar({ ...pedido, valorDevolvidoPorDevolucao: 45 }, estorno);
      // Capturado no recibo anterior à correção (0acb3ef4c), incluindo o CSS; o hash
      // foi renovado só porque este pedido tem 0 itens e agora imprime "Sem itens
      // registrados" no lugar da lista vazia (única diferença no HTML).
      // Renovado de novo em 12/12/2026 (1.5.312): os valores de Subtotal, Frete,
      // Desconto e TOTAL ganharam "gap-2 / shrink-0 whitespace-nowrap" para não
      // quebrarem nem encostarem no rótulo (commit 22e742e05) — só classes.
      const recibo = createHash("sha256")
        .update(document.body.innerHTML)
        .digest("hex");
      expect(recibo).toBe(
        "ad8f240ac2dfa66104955d6d398d7d9ddad0561efb2b1089e10c40fb8a29d5d5",
      );
    },
  );
});
