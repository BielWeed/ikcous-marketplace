// O pagamento que chega com o pedido já cancelado (`pago_apos_expirar`) — o
// caso típico é o PIX pago depois que a varredura cancelou o pedido vencido.
// A varredura não grava histórico com autor, então a fonte de cancelamentos
// nunca o via e o dinheiro ficava parado sem aviso. A parte da TELA
// (montarAvisos): o aviso aparece, conta na bolinha e não repete o
// cancelamento da cliente do mesmo pedido.
import { describe, expect, it } from "vitest";

import {
  type CancelamentoDoCliente,
  type EntradaDeAvisos,
  type PagoDepoisDoCancelamento,
  montarAvisos,
} from "@/utils/avisos-do-lojista";

const VAZIO: EntradaDeAvisos = {
  pedidos: [],
  perguntasPendentes: 0,
  avaliacoes: [],
  produtos: [],
};

const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

function pagoDepois(
  extra: Partial<PagoDepoisDoCancelamento> = {},
): PagoDepoisDoCancelamento {
  return {
    id: PEDIDO,
    customer_name: "Maria Silva",
    total: 149.9,
    paid_at: "2026-11-28T15:00:00.000Z",
    updated_at: "2026-11-28T15:00:01.000Z",
    ...extra,
  };
}

function cancelamento(
  extra: Partial<CancelamentoDoCliente> = {},
): CancelamentoDoCliente {
  return {
    id: "historico-1",
    order_id: PEDIDO,
    customer_name: "Maria Silva",
    total: 149.9,
    created_at: "2026-11-28T14:00:00.000Z",
    situacao: "pago_depois",
    ...extra,
  };
}

describe("montarAvisos — pago depois do cancelamento", () => {
  it("vira um aviso curto que manda devolver, abre AQUELE pedido e CONTA no crachá", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [pagoDepois()],
    });

    expect(avisos).toEqual([
      {
        id: `pago_depois:${PEDIDO}`,
        tipo: "pago_depois",
        titulo: "Pedido #4F5A6B de Maria Silva pago depois de cancelado",
        detalhe: expect.stringContaining(
          "o pagamento chegou com o pedido já cancelado: devolva o dinheiro",
        ),
        quando: "2026-11-28T15:00:00.000Z",
        destino: { view: "admin-orders", id: PEDIDO },
        contaNoCracha: true,
      },
    ]);
    expect(avisos[0].detalhe).toContain("149,90");
  });

  it("sem nome nem data do pagamento: sem o 'de ...' e com a data da última mudança", () => {
    const [aviso] = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [
        pagoDepois({ customer_name: "  ", paid_at: null }),
      ],
    });
    expect(aviso.titulo).toBe("Pedido #4F5A6B pago depois de cancelado");
    expect(aviso.quando).toBe("2026-11-28T15:00:01.000Z");
  });

  it("o cancelamento da cliente do MESMO pedido não vira um segundo aviso", () => {
    const outro = "9a8b7c6d-1111-4222-8333-444455556666";
    const avisos = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [pagoDepois()],
      cancelamentosDoCliente: [
        cancelamento(),
        cancelamento({
          id: "historico-2",
          order_id: outro,
          situacao: "reembolso_automatico",
        }),
      ],
    });

    expect(avisos.map((a) => a.id)).toEqual([
      "cancelamento:historico-2",
      `pago_depois:${PEDIDO}`,
    ]);
    expect(avisos.filter((a) => a.contaNoCracha)).toHaveLength(1);
  });
});
