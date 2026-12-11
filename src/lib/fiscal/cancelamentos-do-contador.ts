// Regras puras para incluir os pedidos pagos e cancelados no CSV do contador,
// em paridade com `fin_dre` (migration 20261690000000) e `fin__movimentos`
// (migration 20261679000000).
//
// Sem rede, sem React, sem relógio escondido.
// Dinheiro é sempre somado em centavos inteiros.

import { ehDataIso, hojeEmSaoPaulo, paraCentavos } from "@/lib/financeiro";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import type { IntervaloDeDatas, LinhaDoExtrato } from "@/types/financeiro";

/** Os quatro status de pagamento que representam dinheiro que entrou no pedido. */
export const STATUS_DE_PAGAMENTO_CONCLUIDO = [
  "pago",
  "pago_apos_expirar",
  "recebido_na_entrega",
  "estornado",
] as const;

const STATUS_PAGOS_SET: ReadonlySet<string> = new Set(
  STATUS_DE_PAGAMENTO_CONCLUIDO,
);

/** Origens de saída derivada de pedido em `fin__movimentos`. */
export const ORIGENS_DE_SAIDA_DO_PEDIDO: ReadonlySet<string> = new Set([
  "estorno",
  "estorno_externo",
  "devolucao",
]);

/** Teto de dias que `fin_extrato` aceita por chamada (`p_fim - p_inicio <= 400`). */
const DIAS_MAXIMOS_DO_EXTRATO = 400;

export interface PedidoCanceladoParaContador {
  readonly id: string;
  readonly total: number;
  readonly payment_status: string | null;
  readonly pagamento_recebido_em: string | null;
  readonly paid_at: string | null;
  readonly cancelled_after_shipping: boolean | null;
  readonly returned_to_seller_at: string | null;
  readonly created_at: string | null;
  readonly customer_name: string | null;
  readonly canal: string | null;
  readonly estorno_manual_registrado_em: string | null;
  readonly updated_at: string | null;
}

export interface HistoricoDeCancelamentoParaContador {
  readonly order_id: string;
  readonly old_status: string | null;
  readonly created_at: string | null;
}

export interface CancelamentoDoCsv {
  readonly pedidoId: string;
  /** Dia em que o cancelamento abate a receita (`AAAA-MM-DD`, calendário SP). */
  readonly data: string;
  /** Valor total do pedido em reais. */
  readonly valor: number;
  readonly descricao: string;
  /**
   * Soma em reais de estornos/devoluções realizados desse pedido em datas
   * ANTERIORES ao período do `extrato`. Saídas que já estão dentro do `extrato`
   * do período (com `linha.data < data`) são abatidas por `montarCsvDoContador`.
   */
  readonly saidasAnteriores?: number;
}

interface PedidoCanceladoElegivel {
  readonly pedidoId: string;
  readonly dia: string;
  readonly diaPagamento: string;
  readonly diaCriacao: string | null;
  readonly total: number;
  readonly descricao: string;
  readonly estornado: boolean;
  readonly diaEstornoExterno: string | null;
}

/**
 * Converte um instante ISO (ou data `AAAA-MM-DD`) para o dia no calendário da
 * loja (`America/Sao_Paulo`), igual ao `fin__dia()` do banco.
 */
export function diaNoFusoDaLoja(
  instante: string | null | undefined,
): string | null {
  if (typeof instante !== "string" || instante.trim() === "") return null;
  if (ehDataIso(instante)) return instante;
  const data = new Date(instante);
  if (Number.isNaN(data.getTime())) return null;
  return hojeEmSaoPaulo(data);
}

/**
 * Descrição amigável da linha de cancelamento no CSV, no mesmo padrão de
 * `fin__movimentos` (20261391200000 / 20261679000000).
 */
function descricaoDoPedidoCancelado(
  pedido: Pick<PedidoCanceladoParaContador, "id" | "canal" | "customer_name">,
): string {
  const numero = numeroDoPedido(pedido.id);
  const nome = (pedido.customer_name ?? "").trim();
  if (pedido.canal === "presencial") {
    const sufixo =
      nome !== "" && nome !== "Venda no balcão" ? ` · ${nome}` : "";
    return `Venda no balcão #${numero}${sufixo}`;
  }
  const sufixo = nome !== "" ? ` · ${nome}` : "";
  return `Pedido #${numero}${sufixo}`;
}

/**
 * Última entrada em `'cancelled'` por pedido (`old_status IS DISTINCT FROM
 * 'cancelled'`), convertida para o dia de Brasília (`fin__dia(max(created_at))`).
 */
function ultimoCancelamentoPorPedido(
  historico: readonly HistoricoDeCancelamentoParaContador[],
): Map<string, string> {
  const maiorInstante = new Map<string, number>();
  for (const item of historico) {
    if (item.old_status === "cancelled") continue;
    if (!item.created_at) continue;
    const ms = Date.parse(item.created_at);
    if (!Number.isFinite(ms)) continue;
    const chave = item.order_id.toLowerCase();
    const atual = maiorInstante.get(chave);
    if (atual === undefined || ms > atual) {
      maiorInstante.set(chave, ms);
    }
  }
  const dias = new Map<string, string>();
  for (const [chave, ms] of maiorInstante) {
    dias.set(chave, hojeEmSaoPaulo(new Date(ms)));
  }
  return dias;
}

function maiorDia(a: string, b: string, c: string | null): string {
  let maior = a >= b ? a : b;
  if (c !== null && c > maior) maior = c;
  return maior;
}

/**
 * Aplica exatamente a mesma seleção e regra de data do CTE `cancelados` de
 * `fin_dre` (20261690000000:229-247):
 *  - pago (`pago`, `pago_apos_expirar`, `recebido_na_entrega` ou `estornado`)
 *    com `pagamento_recebido_em` ou `paid_at` preenchido;
 *  - cancelado após o envio só entra quando `returned_to_seller_at` existe;
 *  - data = GREATEST(dia do pagamento, dia do último cancelamento no histórico,
 *    dia da volta quando cancelado após o envio).
 */
export function resolverPedidosCancelados(
  pedidos: readonly PedidoCanceladoParaContador[],
  historico: readonly HistoricoDeCancelamentoParaContador[],
): PedidoCanceladoElegivel[] {
  const ultimos = ultimoCancelamentoPorPedido(historico);
  const vistos = new Set<string>();
  const resultado: PedidoCanceladoElegivel[] = [];

  for (const pedido of pedidos) {
    const id = pedido.id.trim();
    if (id === "") continue;
    const chave = id.toLowerCase();
    if (vistos.has(chave)) continue;

    if (
      !pedido.payment_status ||
      !STATUS_PAGOS_SET.has(pedido.payment_status)
    ) {
      continue;
    }
    const diaPagamento = diaNoFusoDaLoja(
      pedido.pagamento_recebido_em ?? pedido.paid_at,
    );
    if (!diaPagamento) continue;

    const posEnvio = pedido.cancelled_after_shipping === true;
    const diaVolta = posEnvio
      ? diaNoFusoDaLoja(pedido.returned_to_seller_at)
      : null;
    if (posEnvio && diaVolta === null) continue;

    const diaHistorico = ultimos.get(chave) ?? diaPagamento;
    const dia = maiorDia(diaPagamento, diaHistorico, diaVolta);

    vistos.add(chave);
    resultado.push({
      pedidoId: id,
      dia,
      diaPagamento,
      diaCriacao: diaNoFusoDaLoja(pedido.created_at),
      total: Number.isFinite(pedido.total) ? pedido.total : 0,
      descricao: descricaoDoPedidoCancelado(pedido),
      estornado: pedido.payment_status === "estornado",
      diaEstornoExterno: diaNoFusoDaLoja(
        pedido.estorno_manual_registrado_em ?? pedido.updated_at,
      ),
    });
  }

  return resultado;
}

function somarDiasIso(iso: string, dias: number): string {
  const data = new Date(
    Date.UTC(
      Number(iso.slice(0, 4)),
      Number(iso.slice(5, 7)) - 1,
      Number(iso.slice(8, 10)),
    ),
  );
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10);
}

/** O dia imediatamente anterior a `iso` (`AAAA-MM-DD`). */
export function diaAnteriorIso(iso: string): string {
  return somarDiasIso(iso, -1);
}

/**
 * Quebra `[inicio, fim]` em intervalos inclusivos disjuntos que cabem no
 * limite de 400 dias do `fin_extrato`.
 */
export function fatiasDeIntervalo(
  inicio: string,
  fim: string,
  limiteDeDias: number = DIAS_MAXIMOS_DO_EXTRATO,
): IntervaloDeDatas[] {
  if (!ehDataIso(inicio) || !ehDataIso(fim) || fim < inicio) return [];
  const passo = Math.max(0, Math.trunc(limiteDeDias));
  const fatias: IntervaloDeDatas[] = [];
  let atual = inicio;
  while (atual <= fim) {
    const teto = somarDiasIso(atual, passo);
    const fimDaFatia = teto < fim ? teto : fim;
    fatias.push({ inicio: atual, fim: fimDaFatia });
    atual = somarDiasIso(fimDaFatia, 1);
  }
  return fatias;
}

/**
 * Soma (em reais, via centavos inteiros) os estornos e devoluções REALIZADOS
 * de cada pedido em datas estritamente anteriores ao limite do pedido.
 */
export function somarSaidasAnterioresPorPedido(
  linhas: readonly Pick<
    LinhaDoExtrato,
    "origem" | "tipo" | "status" | "valor" | "data" | "pedidoId"
  >[],
  limiteExclusivoPorPedido: ReadonlyMap<string, string>,
): Map<string, number> {
  const centavosPorPedido = new Map<string, number>();
  for (const linha of linhas) {
    if (linha.status !== "realizado") continue;
    if (linha.tipo !== "saida") continue;
    if (!ORIGENS_DE_SAIDA_DO_PEDIDO.has(linha.origem)) continue;
    if (!linha.pedidoId || !Number.isFinite(linha.valor)) continue;
    if (!ehDataIso(linha.data)) continue;
    const chave = linha.pedidoId.toLowerCase();
    const limite = limiteExclusivoPorPedido.get(chave);
    if (!limite || linha.data >= limite) continue;
    const centavos = Math.abs(paraCentavos(linha.valor));
    centavosPorPedido.set(
      chave,
      (centavosPorPedido.get(chave) ?? 0) + centavos,
    );
  }
  const reaisPorPedido = new Map<string, number>();
  for (const [chave, centavos] of centavosPorPedido) {
    reaisPorPedido.set(chave, centavos / 100);
  }
  return reaisPorPedido;
}

/** Converte os pedidos cancelados elegíveis para o formato de entrada do CSV. */
export function montarCancelamentosDoCsv(
  elegiveis: readonly PedidoCanceladoElegivel[],
  saidasAnterioresEmReais?: ReadonlyMap<string, number>,
): CancelamentoDoCsv[] {
  return elegiveis.map((elegivel) => {
    const anterior = saidasAnterioresEmReais?.get(
      elegivel.pedidoId.toLowerCase(),
    );
    return {
      pedidoId: elegivel.pedidoId,
      data: elegivel.dia,
      valor: elegivel.total,
      descricao: elegivel.descricao,
      ...(anterior !== undefined && anterior > 0
        ? { saidasAnteriores: anterior }
        : undefined),
    };
  });
}
