// @vitest-environment jsdom
//
// Trem 15 — Lote 1 (`OrderDetailsView.tsx`):
//   Em `checkIfReviewed`, deduplica `productIds` e fatia `.in("product_id", lote)`
//   em lotes de 100 (padrão de `useReviews.ts`), prevenindo estouro de URL de 8 KB
//   em vendas presenciais com até 200+ itens, sem quebrar união monotônica,
//   falha parcial de lote nem cancelamento no desmonte.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchUserOrders = vi.fn();
let pedidoDaVez: Order;

const consultasIn: string[][] = [];
type RespostaIn =
  | { data: Array<{ product_id: string }> | null; error: unknown }
  | Promise<{ data: Array<{ product_id: string }> | null; error: unknown }>;
let responderIn: (ids: string[], chamada: number) => RespostaIn;

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [pedidoDaVez],
    fetchUserOrders,
    updateOrderStatus: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "conta-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true, whatsappNumber: "34999999999" },
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela !== "reviews") {
        throw new Error(`Tabela inesperada: ${tabela}`);
      }
      return {
        select: () => ({
          eq: () => ({
            in: (_col: string, ids: string[]) => {
              const indice = consultasIn.length;
              consultasIn.push([...ids]);
              return Promise.resolve(responderIn(ids, indice));
            },
          }),
        }),
      };
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarPedido(id: string, productIds: string[]): Order {
  return {
    id,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: productIds.map((productId, idx) => ({
      productId,
      name: `Produto ${idx + 1}`,
      price: 10,
      quantity: 1,
      image: "",
    })),
    subtotal: productIds.length * 10,
    shipping: 0,
    discount: 0,
    total: productIds.length * 10,
    paymentMethod: "cash",
    status: "delivered",
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: "2026-11-02T12:00:00.000Z",
    cancelledAfterShipping: false,
  };
}

describe("OrderDetailsView — checkIfReviewed deduplica e fatia .in em lotes de 100", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    consultasIn.length = 0;
    responderIn = () => ({ data: [], error: null });
    fetchUserOrders.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function abrir(pedido: Order) {
    pedidoDaVez = pedido;
    fetchUserOrders.mockResolvedValue([pedido]);
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId={pedido.id}
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
  }

  it("deduplica productIds repetidos e ignora vazios em uma única consulta", async () => {
    const pedido = criarPedido("ped-dedup", [
      "prod-1",
      "prod-2",
      "prod-1",
      "",
      "prod-2",
      "prod-1",
    ]);
    await abrir(pedido);

    expect(consultasIn).toEqual([["prod-1", "prod-2"]]);
  });

  it("fronteira exata: 100 ids únicos disparam 1 lote de 100; 101 ids únicos disparam 2 lotes (100 + 1)", async () => {
    const cem = Array.from({ length: 100 }, (_, i) => `p-${i + 1}`);
    await abrir(criarPedido("ped-100", cem));
    expect(consultasIn.map((l) => l.length)).toEqual([100]);

    consultasIn.length = 0;
    const centoEUm = Array.from({ length: 101 }, (_, i) => `q-${i + 1}`);
    await abrir(criarPedido("ped-101", centoEUm));
    expect(consultasIn.map((l) => l.length)).toEqual([100, 1]);
    expect(consultasIn[1]).toEqual(["q-101"]);
  });

  it("205 ids únicos com duplicatas fatiam em 3 lotes (100 + 100 + 5) e unem os avaliados de todos os lotes", async () => {
    const duzentosECinco = Array.from(
      { length: 205 },
      (_, i) => `prod-${i + 1}`,
    );
    // Inclui duplicatas extras (total 220 itens) para provar dedup + lote juntos.
    const itensComDuplicatas = [
      ...duzentosECinco,
      ...duzentosECinco.slice(0, 15),
    ];
    const avaliadosNoBanco = new Set(["prod-1", "prod-150", "prod-205"]);
    responderIn = (ids) => ({
      data: ids
        .filter((id) => avaliadosNoBanco.has(id))
        .map((product_id) => ({ product_id })),
      error: null,
    });

    await abrir(criarPedido("ped-205", itensComDuplicatas));

    expect(consultasIn.map((l) => l.length)).toEqual([100, 100, 5]);
    expect(consultasIn.flat()).toEqual(duzentosECinco);
    expect(hospedeiro.textContent).toMatch(/Você avaliou 3 produtos de 205\./);
  });

  it("falha no 2º lote entra em estado de falha sem afirmar contagem parcial nem oferecer estrelas", async () => {
    const centoECinquenta = Array.from(
      { length: 150 },
      (_, i) => `prod-${i + 1}`,
    );
    responderIn = (_ids, chamada) =>
      chamada === 0
        ? { data: [{ product_id: "prod-1" }], error: null }
        : { data: null, error: { message: "rede caiu no lote 2" } };

    await abrir(criarPedido("ped-falha-lote2", centoECinquenta));

    expect(consultasIn.map((l) => l.length)).toEqual([100, 50]);
    expect(hospedeiro.textContent).toContain(
      "Não deu para conferir suas avaliações",
    );
    expect(hospedeiro.textContent).not.toMatch(/Você avaliou/);
    expect(
      hospedeiro.querySelector('[data-testid="avaliacoes-tentar-de-novo"]'),
    ).not.toBeNull();
  });

  it("desmonte enquanto o 1º lote está pendente cancela e NÃO dispara o 2º lote", async () => {
    const centoECinquenta = Array.from(
      { length: 150 },
      (_, i) => `prod-${i + 1}`,
    );
    let resolverLote1!: (v: {
      data: Array<{ product_id: string }>;
      error: null;
    }) => void;
    responderIn = (_ids, chamada) => {
      if (chamada === 0) {
        return new Promise((resolve) => {
          resolverLote1 = resolve;
        });
      }
      return { data: [], error: null };
    };

    const pedido = criarPedido("ped-unmount", centoECinquenta);
    pedidoDaVez = pedido;
    fetchUserOrders.mockResolvedValue([pedido]);
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId={pedido.id}
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    expect(consultasIn).toHaveLength(1);

    await act(async () => {
      raiz.unmount();
    });
    await act(async () => {
      resolverLote1({ data: [], error: null });
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    expect(consultasIn).toHaveLength(1);
    raiz = createRoot(hospedeiro);
  });
});
