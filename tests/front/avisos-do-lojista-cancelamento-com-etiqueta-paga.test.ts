// 27/11/2026 (caça): a cliente pode cancelar pedido em `processing` que JÁ TEM
// etiqueta paga no Melhor Envio. O banco devolve o
// estoque e abre o reembolso, mas cancelar o pedido NÃO cancela a etiqueta: o
// saldo segue gasto e o pacote pode até já estar no correio. O aviso do sino
// dizia só "pago, o reembolso é automático".
//
// O sino confirma a compra antes de mostrar a orientação sobre a etiqueta.
import { describe, expect, it } from "vitest";

import {
  type EntradaDeAvisos,
  type LinhaDeCancelamento,
  montarAvisos,
  selecionarCancelamentosDoCliente,
} from "@/utils/avisos-do-lojista";

const CLIENTE = "c1111111-1111-4111-8111-111111111111";
const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
// O valor sai com espaço NÃO separável (formatCurrency), como no resto do sino.
const ETIQUETA_COM_LINK = {
  shipping_label_id: "label-123",
  shipping_label_url: "https://exemplo.test/etiqueta",
};
const VALOR = "R$ 149,90";
const FRASE_DA_ETIQUETA =
  "Esse pedido já tinha etiqueta de envio: se ainda não postou, cancele a etiqueta no Melhor Envio para recuperar o valor; se já postou, fale com a cliente.";

const VAZIO: EntradaDeAvisos = {
  pedidos: [],
  perguntasPendentes: 0,
  avaliacoes: [],
  produtos: [],
};

function linha(
  extra: Partial<LinhaDeCancelamento> = {},
  pedido: Record<string, unknown> = {},
): LinhaDeCancelamento {
  return {
    id: "h1",
    order_id: PEDIDO,
    old_status: "processing",
    created_by: CLIENTE,
    created_at: "2026-11-27T11:57:00.000Z",
    marketplace_orders: {
      id: PEDIDO,
      user_id: CLIENTE,
      customer_name: "Maria Silva",
      total: 149.9,
      payment_status: "pago",
      status: "cancelled",
      cancelled_after_shipping: false,
      ...pedido,
    },
    ...extra,
  };
}

function detalheDoAviso(l: LinhaDeCancelamento) {
  const cancelamentosDoCliente = selecionarCancelamentosDoCliente(
    [l],
    new Set<string>(),
  );
  const avisos = montarAvisos({ ...VAZIO, cancelamentosDoCliente });
  const aviso = avisos.find((a) => a.tipo === "cancelamento");
  if (!aviso) throw new Error("aviso de cancelamento ausente");
  return aviso.detalhe;
}

describe("aviso de cancelamento do cliente — etiqueta já paga", () => {
  it("pago, em processing, com etiqueta: o aviso manda cuidar da etiqueta no Melhor Envio", () => {
    const [c] = selecionarCancelamentosDoCliente(
      [linha({}, ETIQUETA_COM_LINK)],
      new Set<string>(),
    );
    expect(c.situacao).toBe("reembolso_automatico");
    expect(c.etiquetaPaga).toBe(true);
    expect(detalheDoAviso(linha({}, ETIQUETA_COM_LINK))).toBe(
      `${VALOR} — pago, o reembolso é automático. ${FRASE_DA_ETIQUETA}`,
    );
  });

  it("o estorno mantém o aviso só da etiqueta, até ela ser cancelada", () => {
    const pedido = ETIQUETA_COM_LINK;
    expect(detalheDoAviso(linha({}, pedido))).toContain(FRASE_DA_ETIQUETA);

    const estornado = linha({}, { ...pedido, payment_status: "estornado" });
    const cancelamentosDoCliente = selecionarCancelamentosDoCliente(
      [estornado],
      new Set<string>(),
    );
    const avisos = montarAvisos({ ...VAZIO, cancelamentosDoCliente });
    expect(avisos).toHaveLength(1);
    expect(avisos[0].detalhe).toBe(FRASE_DA_ETIQUETA);

    expect(
      selecionarCancelamentosDoCliente(
        [estornado],
        new Set<string>(),
        new Map([[PEDIDO, "cancelada"]]),
      ),
    ).toEqual([]);
  });

  it("sem pagamento online, com etiqueta: o aviso também fala da etiqueta", () => {
    expect(
      detalheDoAviso(linha({}, { ...ETIQUETA_COM_LINK, payment_status: null })),
    ).toBe(`Não precisa separar nem enviar. ${FRASE_DA_ETIQUETA}`);
  });

  it("produto que já saiu não prova postagem: mantém a orientação de transporte e pede para conferir", () => {
    for (const [extra, pedido] of [
      [{ old_status: "shipping" }, { cancelled_after_shipping: true }],
      [{ old_status: "processing" }, { cancelled_after_shipping: true }],
    ] as const) {
      const l = linha(extra, { ...pedido, ...ETIQUETA_COM_LINK });
      const [c] = selecionarCancelamentosDoCliente([l], new Set<string>());
      expect(c.etiquetaPaga).toBeUndefined();
      expect(c.etiquetaAConferir).toBe(true);
      expect(detalheDoAviso(l)).toContain("avise o transporte");
      expect(detalheDoAviso(l)).toContain(
        "Confira no Melhor Envio se a etiqueta deste pedido foi paga.",
      );
    }
  });

  it("produto que já saiu sem pagamento online: avisa do transporte e da etiqueta; depois do retorno, avisa só para conferir a etiqueta", () => {
    const naRua = linha(
      { old_status: "shipping" },
      { ...ETIQUETA_COM_LINK, payment_status: null },
    );
    expect(detalheDoAviso(naRua)).toContain("avise o transporte");
    expect(detalheDoAviso(naRua)).toContain("Confira no Melhor Envio");
    expect(detalheDoAviso(naRua)).not.toContain(
      "Não precisa separar nem enviar",
    );

    const jaVoltou = linha(
      { old_status: "shipping" },
      {
        ...ETIQUETA_COM_LINK,
        payment_status: null,
        returned_to_seller_at: "2026-11-27T13:00:00.000Z",
      },
    );
    expect(detalheDoAviso(jaVoltou)).toMatch(/^Confira no Melhor Envio/);
    expect(detalheDoAviso(jaVoltou)).not.toContain(
      "Não precisa separar nem enviar",
    );
  });

  it("sem etiqueta (nula, ausente, vazia ou só espaços): o texto de sempre, sem o campo novo", () => {
    for (const shipping_label_id of [null, undefined, "", "   "]) {
      const l = linha({}, { shipping_label_id });
      const [c] = selecionarCancelamentosDoCliente([l], new Set<string>());
      expect(Object.hasOwn(c, "etiquetaPaga")).toBe(false);
      expect(detalheDoAviso(l)).toBe(
        `${VALOR} — pago, o reembolso é automático`,
      );
    }
  });
});

// `shipping_label_id` nunca é apagado: a etiqueta cancelada no Melhor Envio
// continua no pedido. O histórico de envio tem a situação mais atual.
describe("aviso de cancelamento do cliente — etiqueta JÁ CANCELADA no Melhor Envio", () => {
  it("etiqueta no conjunto das canceladas: o aviso não manda cancelar de novo", () => {
    const l = linha({}, ETIQUETA_COM_LINK);
    const [c] = selecionarCancelamentosDoCliente(
      [l],
      new Set<string>(),
      new Map([[PEDIDO, "cancelada"]]),
    );
    expect(Object.hasOwn(c, "etiquetaPaga")).toBe(false);
    const avisos = montarAvisos({ ...VAZIO, cancelamentosDoCliente: [c] });
    expect(avisos.find((a) => a.tipo === "cancelamento")?.detalhe).toBe(
      `${VALOR} — pago, o reembolso é automático`,
    );
  });

  it("cancelada foi a etiqueta de OUTRO pedido: a frase da etiqueta continua", () => {
    const [c] = selecionarCancelamentosDoCliente(
      [linha({}, ETIQUETA_COM_LINK)],
      new Set<string>(),
      new Map([["outro-pedido", "cancelada"]]),
    );
    expect(c.etiquetaPaga).toBe(true);
  });
});
