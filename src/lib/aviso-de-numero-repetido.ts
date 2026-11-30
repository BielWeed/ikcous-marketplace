import { termoDeBuscaDoPedido } from "@/lib/filtro-da-lista-de-pedidos";
import { numeroDoPedido } from "@/lib/numero-do-pedido";

/** Exatamente um número de pedido: os 6 últimos caracteres (hex) do uuid. */
const NUMERO_DO_PEDIDO = /^[0-9a-f]{6}$/i;

/**
 * Aviso para a busca de Pedidos quando 2+ pedidos da página terminam com o
 * número buscado. O número (#A1B2C3) são os 6 últimos caracteres do id
 * (`numeroDoPedido`), então dois pedidos podem ter o mesmo; decisão do sócio
 * (30/11): o número NÃO muda — a busca avisa o gêmeo para a lojista conferir
 * antes de mexer.
 *
 * Só para busca que é EXATAMENTE um número (com ou sem "#", limpa por
 * `termoDeBuscaDoPedido`). Conta só a página carregada: o banco põe os
 * pedidos do número em primeiro na página 0 (`get_admin_orders_paged`,
 * migration 20261410000000), então a contagem local basta.
 *
 * `null` = nada a avisar (0 ou 1 pedido, ou busca que não é um número).
 */
export function avisoDeNumeroRepetido(
  busca: string | undefined,
  pedidos: readonly { id: string }[],
): string | null {
  const termo = termoDeBuscaDoPedido(busca);
  if (!NUMERO_DO_PEDIDO.test(termo)) return null;
  const numero = termo.toUpperCase();
  const quantos = pedidos.filter((p) => numeroDoPedido(p.id) === numero).length;
  if (quantos < 2) return null;
  return `${quantos} pedidos terminam com #${numero} — confira o nome e a data antes de mexer.`;
}
