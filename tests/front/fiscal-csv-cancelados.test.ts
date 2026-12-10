// Testes unitários puros: pedidos pagos e cancelados no CSV do contador, em
// paridade com `fin_dre` (migration 20261690000000) e `fin__movimentos`
// (migration 20261679000000).
//
// Prova:
//  - pedido pago e cancelado sem estorno concluído é descontado na data do
//    cancelamento e faz o CSV fechar com a tela de Impostos / DRE;
//  - estorno ou devolução do mesmo pedido na data do cancelamento ou depois
//    (mesmo mês, mês seguinte ou ano seguinte) é suprimido e nunca desconta de novo;
//  - saída parcial ANTERIOR ao cancelamento (no mesmo mês ou em mês anterior)
//    fica na sua data e o cancelamento desconta só o restante;
//  - todas as regras de elegibilidade e data do CTE `cancelados` (pós-envio
//    sem/com volta, reativação + nota `cancelled -> cancelled`, pago após
//    cancelar, sem histórico, fuso America/Sao_Paulo, não pago).
import { describe, expect, it } from "vitest";

import {
  type HistoricoDeCancelamentoParaContador,
  type PedidoCanceladoParaContador,
  fatiasDeIntervalo,
  montarCancelamentosDoCsv,
  resolverPedidosCancelados,
  somarSaidasAnterioresPorPedido,
} from "@/lib/fiscal/cancelamentos-do-contador";
import { montarCsvDoContador } from "@/lib/fiscal/csv-do-contador";
import { receitaDoMes } from "@/lib/fiscal/receita-do-mes";
import type { DreFinanceira } from "@/types/financeiro";

const AGORA = new Date(2026, 9, 25, 10, 0);

const linhasDoCsv = (texto: string): string[] =>
  texto.replace(/^\uFEFF/, "").split("\r\n");

function pedidoBase(
  parcial: Partial<PedidoCanceladoParaContador> = {},
): PedidoCanceladoParaContador {
  return {
    id: "00000000-0000-4000-8000-000000aa11bb",
    total: 150,
    payment_status: "pago",
    pagamento_recebido_em: null,
    paid_at: "2026-10-05T15:00:00Z",
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    created_at: "2026-10-05T14:50:00Z",
    customer_name: "Ana Teste",
    canal: "online",
    estorno_manual_registrado_em: null,
    updated_at: "2026-10-10T15:00:00Z",
    ...parcial,
  };
}

function somaLiquidaDoCsvEmCentavos(texto: string): number {
  let total = 0;
  for (const linha of linhasDoCsv(texto).slice(1)) {
    const [tipo, , , , valorBr = "0,00"] = linha.split(";");
    const centavos = Math.round(Number(valorBr.replace(",", ".")) * 100);
    if (tipo === "Receita do dia") total += centavos;
    else if (tipo === "Devolução ou estorno" || tipo === "Pedido cancelado") {
      total -= centavos;
    }
  }
  return total;
}

describe("CSV do contador — pedidos pagos e cancelados", () => {
  it("desconta pedido pago e cancelado sem estorno concluído na data do cancelamento e fecha com a tela de Impostos/DRE", () => {
    const pedido = pedidoBase({
      id: "00000000-0000-4000-8000-000000c1a2b3",
      total: 150,
      paid_at: "2026-10-05T15:00:00Z",
    });
    const historico: HistoricoDeCancelamentoParaContador[] = [
      {
        order_id: pedido.id,
        old_status: "processing",
        created_at: "2026-10-10T18:00:00Z",
      },
    ];
    const cancelamentos = montarCancelamentosDoCsv(
      resolverPedidosCancelados([pedido], historico),
    );

    const csv = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      extrato: [
        {
          origem: "venda_online",
          tipo: "entrada",
          status: "realizado",
          valor: 400,
          data: "2026-10-05",
          descricao: "Vendas do dia",
          pedidoId: pedido.id,
        },
      ],
      guias: [],
      cancelamentos,
      agora: AGORA,
    });

    expect(csv).not.toBeNull();
    const linhas = linhasDoCsv(csv?.texto ?? "");
    expect(linhas).toEqual([
      "Tipo;Data;Competência;Vencimento;Valor (R$);Descrição",
      "Receita do dia;05/10/2026;;;400,00;",
      "Pedido cancelado;10/10/2026;;;150,00;Pedido #C1A2B3 · Ana Teste",
    ]);

    // Conferência contra a DRE / tela de Impostos: 400 de venda - 150 cancelado = 250.
    const dre: DreFinanceira = {
      receitaBruta: 400,
      receitaOnline: 400,
      receitaBalcao: 0,
      deducoes: 150,
      estornosEDevolucoesReais: 0,
      cancelamentos: 150,
      receitaLiquida: 250,
      cmv: 0,
      cmvEstimado: false,
      lucroBruto: 250,
      custosVariaveis: 0,
      margemContribuicao: 250,
      despesasFixas: 0,
      resultadoOperacional: 250,
      resultadoFinanceiro: 0,
      lucroLiquido: 250,
      linhas: [],
    };
    const tela = receitaDoMes(dre, null);
    expect(Math.round((tela.receita - tela.devolucoes) * 100)).toBe(25_000);
    expect(somaLiquidaDoCsvEmCentavos(csv?.texto ?? "")).toBe(25_000);
  });

  it("NÃO desconta duas vezes quando o estorno do pedido cancelado sai depois no MESMO mês (ou no mesmo dia)", () => {
    const id = "00000000-0000-4000-8000-00000000aa01";
    const cancelamentos = montarCancelamentosDoCsv(
      resolverPedidosCancelados(
        [
          pedidoBase({
            id,
            total: 150,
            payment_status: "estornado",
            paid_at: "2026-10-05T15:00:00Z",
          }),
        ],
        [
          {
            order_id: id,
            old_status: "processing",
            created_at: "2026-10-10T15:00:00Z",
          },
        ],
      ),
    );

    const csv = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      extrato: [
        {
          origem: "venda_online",
          tipo: "entrada",
          status: "realizado",
          valor: 150,
          data: "2026-10-05",
          descricao: "Pedido #00AA01",
          pedidoId: id,
        },
        // Mesmo dia do cancelamento (em maiúsculas para testar comparação case-insensitive)
        {
          origem: "estorno",
          tipo: "saida",
          status: "realizado",
          valor: 50,
          data: "2026-10-10",
          descricao: "Estorno parcial",
          pedidoId: id.toUpperCase(),
        },
        // Dias depois no mesmo mês
        {
          origem: "estorno_externo",
          tipo: "saida",
          status: "realizado",
          valor: 100,
          data: "2026-10-14",
          descricao: "Estorno registrado fora do app",
          pedidoId: id,
        },
      ],
      guias: [],
      cancelamentos,
      agora: AGORA,
    });

    expect(csv).not.toBeNull();
    const linhas = linhasDoCsv(csv?.texto ?? "");
    expect(linhas).toEqual([
      "Tipo;Data;Competência;Vencimento;Valor (R$);Descrição",
      "Receita do dia;05/10/2026;;;150,00;",
      "Pedido cancelado;10/10/2026;;;150,00;Pedido #00AA01 · Ana Teste",
    ]);
    expect(somaLiquidaDoCsvEmCentavos(csv?.texto ?? "")).toBe(0);
  });

  it("NÃO desconta de novo no MÊS SEGUINTE quando o estorno sai só no mês depois do cancelamento", () => {
    const id = "00000000-0000-4000-8000-00000000bb02";
    const cancelamentos = montarCancelamentosDoCsv(
      resolverPedidosCancelados(
        [
          pedidoBase({
            id,
            total: 200,
            payment_status: "estornado",
            paid_at: "2026-10-20T15:00:00Z",
          }),
        ],
        [
          {
            order_id: id,
            old_status: "processing",
            created_at: "2026-10-25T15:00:00Z",
          },
        ],
      ),
    );

    // Outubro já descontou os 200 na data do cancelamento (25/10).
    const csvOutubro = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      extrato: [
        {
          origem: "venda_online",
          tipo: "entrada",
          status: "realizado",
          valor: 200,
          data: "2026-10-20",
          descricao: "Pedido #00BB02",
          pedidoId: id,
        },
      ],
      guias: [],
      cancelamentos,
      agora: AGORA,
    });
    expect(somaLiquidaDoCsvEmCentavos(csvOutubro?.texto ?? "")).toBe(0);

    // Novembro só tem o estorno desse pedido -> suprimido -> arquivo vazio (null).
    const csvNovembroSoEstorno = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-11",
      extrato: [
        {
          origem: "estorno",
          tipo: "saida",
          status: "realizado",
          valor: 200,
          data: "2026-11-03",
          descricao: "Estorno do pedido #00BB02",
          pedidoId: id,
        },
      ],
      guias: [],
      cancelamentos,
      agora: AGORA,
    });
    expect(csvNovembroSoEstorno).toBeNull();

    // Novembro com outra venda e o estorno tardio do pedido cancelado em outubro:
    // só entra a venda nova de novembro (300), sem descontar os 200 de novo.
    const csvNovembroComVenda = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-11",
      extrato: [
        {
          origem: "venda_online",
          tipo: "entrada",
          status: "realizado",
          valor: 300,
          data: "2026-11-05",
          descricao: "Venda nova",
          pedidoId: "00000000-0000-4000-8000-00000000cc03",
        },
        {
          origem: "estorno",
          tipo: "saida",
          status: "realizado",
          valor: 200,
          data: "2026-11-03",
          descricao: "Estorno do pedido #00BB02",
          pedidoId: id,
        },
      ],
      guias: [],
      cancelamentos,
      agora: AGORA,
    });
    expect(csvNovembroComVenda).not.toBeNull();
    expect(linhasDoCsv(csvNovembroComVenda?.texto ?? "")).toEqual([
      "Tipo;Data;Competência;Vencimento;Valor (R$);Descrição",
      "Receita do dia;05/11/2026;;;300,00;",
    ]);
  });

  it("NÃO desconta de novo na virada de ANO (cancelado em dez/2025, estorno em jan/2026)", () => {
    const id = "00000000-0000-4000-8000-00000000dd04";
    const cancelamentos = montarCancelamentosDoCsv(
      resolverPedidosCancelados(
        [
          pedidoBase({
            id,
            total: 180,
            payment_status: "estornado",
            paid_at: "2025-12-20T15:00:00Z",
          }),
        ],
        [
          {
            order_id: id,
            old_status: "processing",
            created_at: "2025-12-28T15:00:00Z",
          },
        ],
      ),
    );

    const csv2026 = montarCsvDoContador({
      modo: "anual",
      referencia: "2026",
      extrato: [
        {
          origem: "estorno",
          tipo: "saida",
          status: "realizado",
          valor: 180,
          data: "2026-01-04",
          descricao: "Estorno tardio",
          pedidoId: id,
        },
      ],
      guias: [],
      cancelamentos,
      agora: AGORA,
    });
    expect(csv2026).toBeNull();
  });

  it("saída parcial ANTES do cancelamento no mesmo mês fica na sua data e o cancelamento abate só o restante", () => {
    const id = "00000000-0000-4000-8000-00000000ee05";
    const cancelamentos = montarCancelamentosDoCsv(
      resolverPedidosCancelados(
        [
          pedidoBase({
            id,
            total: 100,
            payment_status: "estornado",
            paid_at: "2026-10-05T15:00:00Z",
          }),
        ],
        [
          {
            order_id: id,
            old_status: "delivered",
            created_at: "2026-10-15T15:00:00Z",
          },
        ],
      ),
    );

    const csv = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      extrato: [
        {
          origem: "venda_online",
          tipo: "entrada",
          status: "realizado",
          valor: 100,
          data: "2026-10-05",
          descricao: "Pedido #00EE05",
          pedidoId: id,
        },
        {
          origem: "devolucao",
          tipo: "saida",
          status: "realizado",
          valor: 40,
          data: "2026-10-08",
          descricao: "Reembolso da devolução DEV-1",
          pedidoId: id,
        },
        {
          origem: "estorno",
          tipo: "saida",
          status: "realizado",
          valor: 60,
          data: "2026-10-20",
          descricao: "Estorno restante",
          pedidoId: id,
        },
      ],
      guias: [],
      cancelamentos,
      agora: AGORA,
    });

    expect(csv).not.toBeNull();
    expect(linhasDoCsv(csv?.texto ?? "")).toEqual([
      "Tipo;Data;Competência;Vencimento;Valor (R$);Descrição",
      "Receita do dia;05/10/2026;;;100,00;",
      "Devolução ou estorno;08/10/2026;;;40,00;Reembolso da devolução DEV-1",
      "Pedido cancelado;15/10/2026;;;60,00;Pedido #00EE05 · Ana Teste",
    ]);
    expect(somaLiquidaDoCsvEmCentavos(csv?.texto ?? "")).toBe(0);
  });

  it("saída parcial em MÊS ANTERIOR ao cancelamento é abatida via `saidasAnteriores`, e devolução integral anterior zera o cancelamento", () => {
    const idParcial = "00000000-0000-4000-8000-00000000ff06";
    const idIntegral = "00000000-0000-4000-8000-00000000ff07";

    const elegiveis = resolverPedidosCancelados(
      [
        pedidoBase({
          id: idParcial,
          total: 100,
          paid_at: "2026-09-20T15:00:00Z",
          created_at: "2026-09-20T14:50:00Z",
        }),
        pedidoBase({
          id: idIntegral,
          total: 80,
          paid_at: "2026-09-21T15:00:00Z",
          created_at: "2026-09-21T14:50:00Z",
        }),
      ],
      [
        {
          order_id: idParcial,
          old_status: "delivered",
          created_at: "2026-10-05T15:00:00Z",
        },
        {
          order_id: idIntegral,
          old_status: "delivered",
          created_at: "2026-10-06T15:00:00Z",
        },
      ],
    );

    const saidasAnteriores = somarSaidasAnterioresPorPedido(
      [
        {
          origem: "devolucao",
          tipo: "saida",
          status: "realizado",
          valor: 40,
          data: "2026-09-28",
          pedidoId: idParcial,
        },
        {
          origem: "devolucao",
          tipo: "saida",
          status: "realizado",
          valor: 80,
          data: "2026-09-29",
          pedidoId: idIntegral,
        },
      ],
      new Map([
        [idParcial, "2026-10-01"],
        [idIntegral, "2026-10-01"],
      ]),
    );

    const csvOutubro = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      extrato: [],
      guias: [],
      cancelamentos: montarCancelamentosDoCsv(elegiveis, saidasAnteriores),
      agora: AGORA,
    });

    expect(csvOutubro).not.toBeNull();
    // Só entra o saldo restante de `idParcial` (60,00); `idIntegral` (80 - 80 = 0) não gera linha.
    expect(linhasDoCsv(csvOutubro?.texto ?? "")).toEqual([
      "Tipo;Data;Competência;Vencimento;Valor (R$);Descrição",
      "Pedido cancelado;05/10/2026;;;60,00;Pedido #00FF06 · Ana Teste",
    ]);
  });

  it("respeita todas as regras de elegibilidade e data do CTE `cancelados` da `fin_dre`", () => {
    const semVolta = pedidoBase({
      id: "00000000-0000-4000-8000-000000000101",
      cancelled_after_shipping: true,
      returned_to_seller_at: null,
    });
    const comVolta = pedidoBase({
      id: "00000000-0000-4000-8000-000000000102",
      paid_at: "2026-10-05T15:00:00Z",
      cancelled_after_shipping: true,
      // 01:30Z em 19/10 = 22:30 do dia 18/10 em America/Sao_Paulo!
      returned_to_seller_at: "2026-10-19T01:30:00Z",
    });
    const reativado = pedidoBase({
      id: "00000000-0000-4000-8000-000000000103",
      paid_at: "2026-10-02T15:00:00Z",
    });
    const pagoAposCancelar = pedidoBase({
      id: "00000000-0000-4000-8000-000000000104",
      payment_status: "pago_apos_expirar",
      paid_at: "2026-10-12T15:00:00Z",
    });
    const semHistorico = pedidoBase({
      id: "00000000-0000-4000-8000-000000000105",
      payment_status: "recebido_na_entrega",
      pagamento_recebido_em: "2026-10-07T15:00:00Z",
      paid_at: null,
      canal: "presencial",
      customer_name: "Venda no balcão",
    });
    const naoPago = pedidoBase({
      id: "00000000-0000-4000-8000-000000000106",
      payment_status: "expirado",
      paid_at: null,
    });

    const historico: HistoricoDeCancelamentoParaContador[] = [
      {
        order_id: semVolta.id,
        old_status: "shipping",
        created_at: "2026-10-10T15:00:00Z",
      },
      {
        order_id: comVolta.id,
        old_status: "shipping",
        created_at: "2026-10-10T15:00:00Z",
      },
      // Reativado: primeiro cancelamento em 06/10, segundo em 14/10, nota em 20/10 (old_status = 'cancelled' ignorada)
      {
        order_id: reativado.id,
        old_status: "processing",
        created_at: "2026-10-06T15:00:00Z",
      },
      {
        order_id: reativado.id,
        old_status: "processing",
        created_at: "2026-10-14T15:00:00Z",
      },
      {
        order_id: reativado.id,
        old_status: "cancelled",
        created_at: "2026-10-20T15:00:00Z",
      },
      // Pago após cancelar: cancelado em 04/10, pago em 12/10 -> vale 12/10
      {
        order_id: pagoAposCancelar.id,
        old_status: "pending",
        created_at: "2026-10-04T15:00:00Z",
      },
    ];

    const elegiveis = resolverPedidosCancelados(
      [semVolta, comVolta, reativado, pagoAposCancelar, semHistorico, naoPago],
      historico,
    );

    expect(
      elegiveis.map((e) => ({
        id: e.pedidoId.slice(-6),
        dia: e.dia,
        descricao: e.descricao,
      })),
    ).toEqual([
      {
        id: "000102",
        dia: "2026-10-18",
        descricao: "Pedido #000102 · Ana Teste",
      },
      {
        id: "000103",
        dia: "2026-10-14",
        descricao: "Pedido #000103 · Ana Teste",
      },
      {
        id: "000104",
        dia: "2026-10-12",
        descricao: "Pedido #000104 · Ana Teste",
      },
      {
        id: "000105",
        dia: "2026-10-07",
        descricao: "Venda no balcão #000105",
      },
    ]);

    // Como `semVolta` ficou fora, o estorno dele no extrato CONTINUA aparecendo no CSV.
    const csv = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      extrato: [
        {
          origem: "estorno",
          tipo: "saida",
          status: "realizado",
          valor: 90,
          data: "2026-10-11",
          descricao: "Estorno sem volta",
          pedidoId: semVolta.id,
        },
      ],
      guias: [],
      cancelamentos: montarCancelamentosDoCsv(elegiveis),
      agora: AGORA,
    });
    expect(csv?.texto).toContain(
      "Devolução ou estorno;11/10/2026;;;90,00;Estorno sem volta",
    );
  });

  it("escapa descrição hostil no pedido cancelado e mantém 6 colunas fixas", () => {
    const csv = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      extrato: [],
      guias: [],
      cancelamentos: [
        {
          pedidoId: "00000000-0000-4000-8000-00000000ab12",
          data: "2026-10-09",
          valor: 75.5,
          descricao: '=SOMA(A1:A2); "teste"',
        },
      ],
      agora: AGORA,
    });

    expect(csv).not.toBeNull();
    const [, linha] = linhasDoCsv(csv?.texto ?? "");
    expect(linha).toBe(
      `Pedido cancelado;09/10/2026;;;75,50;"'=SOMA(A1:A2); ""teste"""`,
    );
  });

  it("fatia intervalos maiores que 400 dias em janelas inclusivas disjuntas", () => {
    expect(fatiasDeIntervalo("2025-01-01", "2026-09-30", 400)).toEqual([
      { inicio: "2025-01-01", fim: "2026-02-05" },
      { inicio: "2026-02-06", fim: "2026-09-30" },
    ]);
    expect(fatiasDeIntervalo("2026-10-01", "2026-09-30")).toEqual([]);
  });
});
