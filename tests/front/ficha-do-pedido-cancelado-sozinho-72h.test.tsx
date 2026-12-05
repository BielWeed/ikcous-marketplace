// @vitest-environment jsdom
//
// lote-792: o pedido de visitante que a loja não aceitou em 72 h é cancelado
// SOZINHO pelo banco (`expirar_pedidos_vencidos`, histórico com `created_by`
// NULL e a nota 'visitante_sem_confirmacao_72h'). Na ficha do painel, o aviso
// genérico "Este pedido foi cancelado e não pode prosseguir." deixava a
// lojista sem saber POR QUE a venda sumiu. Agora a ficha diz o motivo.
//
// A regra é a MESMA da tela da cliente (`get_orders_by_otp_v2`): vale a ÚLTIMA
// linha 'cancelled' do histórico — reativado e cancelado de novo pela loja é
// cancelamento da loja.
import { DIAS_PARA_VENCER_PEDIDO_DE_CONTA } from "@/lib/vagas-de-visitante";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { historico, chamadas } = vi.hoisted(() => ({
  historico: {
    resposta: { data: null, error: null } as {
      data: Record<string, unknown> | null;
      error: unknown;
    },
  },
  chamadas: [] as unknown[][],
}));

// Cadeia que aceita qualquer método do PostgREST e assenta no fim. Só o
// histórico do pedido devolve algo; o resto da ficha lê "nada".
vi.mock("@/lib/supabase", () => {
  const cadeia = (tabela: string): unknown => {
    const resposta = () =>
      tabela === "marketplace_order_history"
        ? historico.resposta
        : { data: null, error: null };
    const alvo = {} as Record<string | symbol, unknown>;
    return new Proxy(alvo, {
      get(_, nome) {
        if (nome === "then") {
          return (
            ok: (v: unknown) => unknown,
            falha?: (e: unknown) => unknown,
          ) => Promise.resolve(resposta()).then(ok, falha);
        }
        if (nome === "maybeSingle" || nome === "single") {
          return () => Promise.resolve(resposta());
        }
        return (...args: unknown[]) => {
          if (tabela === "marketplace_order_history")
            chamadas.push([nome, ...args]);
          return cadeia(tabela);
        };
      },
    });
  };
  return {
    supabase: {
      from: (tabela: string) => cadeia(tabela),
      rpc: vi.fn(() => Promise.resolve({ data: [], error: null })),
      functions: { invoke: vi.fn() },
      channel: vi.fn(),
      removeChannel: vi.fn(),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoCancelado(id = "ped-visitante-123456"): Order {
  return {
    id,
    customer: {
      name: "Visitante Teste",
      whatsapp: "349998888777",
      address: "Rua das Flores",
      number: "123",
      neighborhood: "Centro",
      city: "Patos de Minas",
      state: "MG",
    },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "cash",
    status: "cancelled",
    paymentStatus: null,
    createdAt: "2026-11-25T14:32:00.000Z",
    updatedAt: "2026-11-28T14:32:00.000Z",
    cancelledAfterShipping: false,
    pagamentoRecebidoEm: null,
    pagamentoRecebidoPor: null,
  };
}

describe("ficha do pedido — cancelado sozinho pelas 72 h", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    historico.resposta = { data: null, error: null };
    chamadas.length = 0;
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

  async function renderizar(order: Order) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(<OrderDetail order={order} onStatusChange={vi.fn()} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    return hospedeiro.querySelector("header")?.textContent ?? "";
  }

  it("último cancelamento é do sistema pelas 72 h: a ficha diz o motivo", async () => {
    historico.resposta = {
      data: { created_by: null, notes: "visitante_sem_confirmacao_72h" },
      error: null,
    };
    const cabecalho = await renderizar(pedidoCancelado());
    expect(cabecalho).toContain("Pedido cancelado");
    expect(cabecalho).toContain("Cancelado sozinho: ninguém aceitou em 72 h.");
    expect(cabecalho).not.toContain("não pode prosseguir");
    // Lê só o ÚLTIMO cancelamento DESTE pedido.
    expect(chamadas).toContainEqual(["eq", "order_id", "ped-visitante-123456"]);
    expect(chamadas).toContainEqual(["eq", "new_status", "cancelled"]);
    expect(chamadas).toContainEqual([
      "order",
      "created_at",
      { ascending: false, nullsFirst: false },
    ]);
    expect(chamadas).toContainEqual(["limit", 1]);
  });

  // Migration 1703: o pedido "pagar na entrega/retirada" de CONTA (user_id não
  // nulo) que a lojista não aceitou vence em 7 dias, não em 72 h; o banco grava
  // a MESMA nota nos dois. O prazo na frase sai do dono do pedido.
  it("pedido de CONTA cancelado sozinho: a ficha diz 7 dias, não 72 h", async () => {
    historico.resposta = {
      data: { created_by: null, notes: "visitante_sem_confirmacao_72h" },
      error: null,
    };
    const cabecalho = await renderizar({
      ...pedidoCancelado("ped-conta-123456"),
      userId: "user-1",
    });
    expect(cabecalho).toContain(
      "Cancelado sozinho: ninguém aceitou em 7 dias.",
    );
    expect(cabecalho).not.toContain("72 h");
  });

  it("pedido sem dono (user_id nulo ou ausente) continua em 72 h", async () => {
    historico.resposta = {
      data: { created_by: null, notes: "visitante_sem_confirmacao_72h" },
      error: null,
    };
    const semDono = {
      ...pedidoCancelado("ped-sem-dono-1"),
      userId: null as unknown as undefined,
    };
    const cabecalho = await renderizar(semDono);
    expect(cabecalho).toContain("Cancelado sozinho: ninguém aceitou em 72 h.");
    expect(cabecalho).not.toContain("7 dias");
  });

  it("os 7 dias vêm de uma constante nomeada", () => {
    expect(DIAS_PARA_VENCER_PEDIDO_DE_CONTA).toBe(7);
  });

  it("cancelado pela loja (tem autor): o aviso de sempre", async () => {
    historico.resposta = {
      data: { created_by: "admin-1", notes: "visitante_sem_confirmacao_72h" },
      error: null,
    };
    const cabecalho = await renderizar(pedidoCancelado());
    expect(cabecalho).toContain(
      "Este pedido foi cancelado e não pode prosseguir.",
    );
    expect(cabecalho).not.toContain("Cancelado sozinho");
  });

  it("cancelado pelo sistema por outro motivo, ou sem histórico: o aviso de sempre", async () => {
    historico.resposta = {
      data: { created_by: null, notes: "outra coisa" },
      error: null,
    };
    expect(await renderizar(pedidoCancelado())).not.toContain(
      "Cancelado sozinho",
    );
    historico.resposta = { data: null, error: null };
    expect(await renderizar(pedidoCancelado("ped-outro-654321"))).not.toContain(
      "Cancelado sozinho",
    );
  });

  it("leitura com erro não inventa o motivo", async () => {
    historico.resposta = {
      data: { created_by: null, notes: "visitante_sem_confirmacao_72h" },
      error: { message: "permissão" },
    };
    expect(await renderizar(pedidoCancelado())).not.toContain(
      "Cancelado sozinho",
    );
  });

  it("pedido que não está cancelado nem consulta o histórico", async () => {
    await renderizar({ ...pedidoCancelado(), status: "pending" });
    expect(chamadas).toEqual([]);
  });
});
