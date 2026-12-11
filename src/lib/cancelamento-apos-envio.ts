import type { Order, OrderStatus } from "@/types";

/**
 * Deriva o novo valor de `cancelledAfterShipping` para o UPDATE OTIMISTA de
 * `updateOrderStatus` (achado da Task 5 do plano de cancelamento-com-
 * estorno, 26/08/2026) — espelha, do lado do cliente e SEM esperar a
 * resposta do servidor, a regra gravada pela migration `20261405600000` em
 * `update_order_status_atomic`: só vira `true` quando o pedido está sendo
 * cancelado agora a partir de `shipping` (exceto retirada na loja cancelada
 * pelo admin, em que a peça nunca saiu da loja) ou a partir de `delivered`
 * fora do balcão (`canal !== "presencial"`). Cancelar a partir de
 * `pending`/`processing` mantém `false` — o produto nunca saiu, não há nada
 * para "esperar voltar". Fora do caminho de cancelamento, o valor atual é
 * preservado tal como está (o campo é histórico e nunca volta a `false`
 * sozinho, ver comentário da coluna na migration).
 */
export function derivarCancelledAfterShipping(
  statusAnterior: OrderStatus,
  novoStatus: OrderStatus,
  valorAtual: boolean,
  opcoes?: {
    retiradaNaLoja?: boolean;
    isAdmin?: boolean;
    canal?: Order["canal"];
  },
): boolean {
  if (novoStatus === "cancelled") {
    if (
      statusAnterior === "shipping" &&
      !(opcoes?.retiradaNaLoja && opcoes?.isAdmin)
    ) {
      return true;
    }
    if (statusAnterior === "delivered" && opcoes?.canal !== "presencial") {
      return true;
    }
  }
  return valorAtual;
}
