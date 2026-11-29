// O pagamento que chega com o pedido já cancelado (`pago_apos_expirar`) — o
// caso típico é o PIX pago depois que a varredura cancelou o pedido vencido.
// A varredura não grava histórico com autor, então a fonte de cancelamentos
// nunca o via e o dinheiro ficava parado sem aviso. A parte da TELA
// (montarAvisos): o aviso aparece, conta na bolinha e não repete o
// cancelamento da cliente do mesmo pedido.
import { describe, expect, it } from "vitest";

import {
  type SituacaoDoPagoDepois,
  detalheDoPagoDepois,
  pagoDepoisPedeAcao,
} from "@/lib/aviso-do-pago-depois";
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

// O pedido como a leitura o entrega: texto e "pede ato" montados pela MESMA
// régua (`@/lib/aviso-do-pago-depois`) a partir da situação do dinheiro.
function pagoDepois(
  extra: Partial<
    Omit<PagoDepoisDoCancelamento, "detalhe" | "pede_acao"> &
      SituacaoDoPagoDepois
  > = {},
): PagoDepoisDoCancelamento {
  const s = {
    id: PEDIDO,
    customer_name: "Maria Silva" as string | null,
    total: 149.9 as number | null,
    paid_at: "2026-11-28T15:00:00.000Z" as string | null,
    updated_at: "2026-11-28T15:00:01.000Z",
    valor_a_devolver: 149.9,
    em_andamento: 0,
    sem_confirmacao: 0,
    devolucao_conferida: true,
    em_duvida: false,
    ...extra,
  };
  return {
    id: s.id,
    customer_name: s.customer_name,
    total: s.total,
    paid_at: s.paid_at,
    updated_at: s.updated_at,
    detalhe: detalheDoPagoDepois(s),
    pede_acao: pagoDepoisPedeAcao(s),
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

  // Revisão de 29/11/2026: devolução PARCIAL mantém `pago_apos_expirar`. O
  // sino mandava devolver o total (R$ 100) enquanto a ficha pedia R$ 60 — quem
  // paga por PIX confiando no sino pagava R$ 40 a mais.
  it("devolução parcial: o valor é o que FALTA, nunca o total do pedido", () => {
    const [aviso] = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [
        pagoDepois({ total: 100, valor_a_devolver: 60 }),
      ],
    });
    expect(aviso.detalhe).toMatch(/^Falta devolver R\$\s60,00 de R\$\s100,00/);
    expect(aviso.detalhe).toContain("devolva só o que falta");
    expect(aviso.contaNoCracha).toBe(true);
  });

  it("devolução em andamento: diz que está em andamento e NÃO manda devolver", () => {
    const [aviso] = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [
        pagoDepois({ total: 100, valor_a_devolver: 0, em_andamento: 100 }),
      ],
    });
    expect(aviso.detalhe).toContain("Devolução em andamento");
    expect(aviso.detalhe).toMatch(/100,00/);
    expect(aviso.detalhe).not.toMatch(/devolva (o dinheiro|só)/);
    // Nada a fazer agora: o aviso some quando a devolução termina.
    expect(aviso.contaNoCracha).toBe(false);
  });

  it("em andamento com resto: mostra os dois valores e manda abrir o pedido antes", () => {
    const [aviso] = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [
        pagoDepois({ total: 100, valor_a_devolver: 60, em_andamento: 40 }),
      ],
    });
    expect(aviso.detalhe).toContain("Devolução em andamento");
    expect(aviso.detalhe).toMatch(/40,00/);
    expect(aviso.detalhe).toMatch(/60,00/);
    expect(aviso.detalhe).not.toMatch(/devolva (o dinheiro|só)/);
    expect(aviso.contaNoCracha).toBe(true);
  });

  it("devolução sem confirmação: manda conferir no Mercado Pago e CONTA", () => {
    const [aviso] = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [
        pagoDepois({ total: 100, valor_a_devolver: 0, sem_confirmacao: 100 }),
      ],
    });
    expect(aviso.detalhe).toContain("sem confirmação");
    expect(aviso.detalhe).toContain("painel do Mercado Pago");
    expect(aviso.detalhe).not.toMatch(/devolva (o dinheiro|só)/);
    expect(aviso.contaNoCracha).toBe(true);
  });

  // LOTE-753c: devolução que pode já ter saído (linha parada que pode ter
  // saído, ou devolvida por fora em parte). Mesmo com valor a devolver e
  // dinheiro em andamento, o texto não cita valor nenhum: manda abrir o pedido.
  it("em dúvida: nenhum valor no texto, manda abrir o pedido, conta no crachá", () => {
    const [aviso] = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [
        pagoDepois({
          total: 100,
          valor_a_devolver: 60,
          em_andamento: 40,
          sem_confirmacao: 10,
          em_duvida: true,
        }),
      ],
    });
    expect(aviso.detalhe).toMatch(/abra o pedido para conferir/i);
    expect(aviso.detalhe).not.toMatch(/R\$/);
    expect(aviso.detalhe).not.toMatch(/devolva/i);
    expect(aviso.contaNoCracha).toBe(true);
  });

  it("sem conferir a devolução em curso: não manda devolver, manda abrir o pedido", () => {
    const [aviso] = montarAvisos({
      ...VAZIO,
      pagosDepoisDoCancelamento: [
        pagoDepois({
          total: 100,
          valor_a_devolver: 100,
          devolucao_conferida: false,
        }),
      ],
    });
    expect(aviso.detalhe).toContain("Não deu para conferir");
    expect(aviso.detalhe).not.toMatch(/devolva (o dinheiro|só)/);
    expect(aviso.contaNoCracha).toBe(true);
  });

  it("o crachá da lista é o `pede_acao` da leitura — a mesma pergunta da bolinha", () => {
    const situacoes: SituacaoDoPagoDepois[] = [
      {
        total: 149.9,
        valor_a_devolver: 149.9,
        em_andamento: 0,
        sem_confirmacao: 0,
        devolucao_conferida: true,
        em_duvida: false,
      },
      {
        total: 149.9,
        valor_a_devolver: 0,
        em_andamento: 149.9,
        sem_confirmacao: 0,
        devolucao_conferida: true,
        em_duvida: false,
      },
      {
        total: 149.9,
        valor_a_devolver: 0,
        em_andamento: 0,
        sem_confirmacao: 149.9,
        devolucao_conferida: true,
        em_duvida: false,
      },
      {
        total: 149.9,
        valor_a_devolver: 149.9,
        em_andamento: 0,
        sem_confirmacao: 0,
        devolucao_conferida: false,
        em_duvida: false,
      },
      {
        total: 149.9,
        valor_a_devolver: 0,
        em_andamento: 0,
        sem_confirmacao: 0,
        devolucao_conferida: true,
        em_duvida: true,
      },
    ];
    expect(situacoes.map(pagoDepoisPedeAcao)).toEqual([
      true,
      false,
      true,
      true,
      true,
    ]);
    const casos = situacoes.map((situacao, i) =>
      pagoDepois({ ...situacao, id: `${PEDIDO.slice(0, -1)}${i}` }),
    );
    const avisos = montarAvisos({ ...VAZIO, pagosDepoisDoCancelamento: casos });
    expect(avisos.map((a) => a.contaNoCracha)).toEqual([
      true,
      false,
      true,
      true,
      true,
    ]);
  });
});
