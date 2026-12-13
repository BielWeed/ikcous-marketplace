// "Registrar devolução" na ficha do pedido: quando o botão aparece. É só
// ESPELHO — quem decide é o banco (inclusive o prazo da loja, que não se copia
// aqui). Vale para o pedido entregue e pago na mão (balcão incluído, com ou sem
// conta). O que passou pelo Mercado Pago fica de fora.

import type { Order, PaymentStatus } from "@/types";

/** `gatewayPaymentId` não vem no `Order`: a chave é obrigatória para quem chama
 * ter de informá-la, e não passar o pedido achando que a trava foi conferida. */
type PedidoDaDevolucaoNaLoja = Pick<
  Order,
  "status" | "paymentStatus" | "paymentMethod"
> & { gatewayPaymentId: string | null | undefined };

const PAGAMENTOS_RECEBIDOS: readonly PaymentStatus[] = [
  "pago",
  "pago_apos_expirar",
  "recebido_na_entrega",
];

export function podeRegistrarDevolucaoNaLoja(
  pedido: PedidoDaDevolucaoNaLoja,
): boolean {
  if (pedido.status !== "delivered") return false;
  if (!pedido.paymentStatus) return false;
  if (!PAGAMENTOS_RECEBIDOS.includes(pedido.paymentStatus)) return false;
  return pedido.paymentMethod !== "online" && !pedido.gatewayPaymentId;
}
