import type { Order } from "@/types";

/**
 * Pedido da visitante que o banco cancelou porque a loja não o aceitou em 72
 * horas (`expirar_pedidos_vencidos`, migration 20261681000000). O sinal vem
 * pronto do banco (`cancelado_por_falta_de_confirmacao`); a lista "Meus
 * pedidos" e a ficha do pedido leem ESTE predicado, para nunca darem dois
 * motivos diferentes para o mesmo cancelamento.
 */
export function canceladoPorFaltaDeConfirmacao(
  pedido: Pick<Order, "status" | "canceladoPorFaltaDeConfirmacao">,
): boolean {
  return (
    pedido.status === "cancelled" &&
    pedido.canceladoPorFaltaDeConfirmacao === true
  );
}
