import { termoDeBuscaDoPedido } from "@/lib/filtro-da-lista-de-pedidos";
import { numeroDoPedido } from "@/lib/numero-do-pedido";

/** Exatamente um número de pedido: os 6 últimos caracteres (hex) do uuid. */
const NUMERO_DO_PEDIDO = /^[0-9a-f]{6}$/i;

/** A busca (limpa do "#" e dos espaços) é exatamente um número de pedido? */
export function ehBuscaPorNumeroDoPedido(busca: string | undefined): boolean {
  return NUMERO_DO_PEDIDO.test(termoDeBuscaDoPedido(busca));
}

/**
 * O status que a lista MANDA ao banco. O banco aplica o filtro de status ANTES
 * da busca (`get_admin_orders_paged`): em "Em aberto" (o filtro padrão), o
 * gêmeo entregue em agosto nem chegava à página, e o aviso abaixo não o via.
 * Busca que é exatamente um número de pedido procura em TODOS os status
 * ("all", o mesmo valor do filtro "Todos") — sem trocar o filtro escolhido
 * pela lojista: apagou a busca, a lista volta a ele.
 */
export function statusDaBuscaDePedidos<Filtro extends string>(
  filtro: Filtro,
  busca: string | undefined,
): Filtro | "all" {
  return ehBuscaPorNumeroDoPedido(busca) ? "all" : filtro;
}

/**
 * Aviso para a busca de Pedidos quando 2+ pedidos da página terminam com o
 * número buscado. O número (#A1B2C3) são os 6 últimos caracteres do id
 * (`numeroDoPedido`), então dois pedidos podem ter o mesmo; decisão do sócio
 * (30/11): o número NÃO muda — a busca avisa o gêmeo para a lojista conferir
 * antes de mexer.
 *
 * Só para busca que é EXATAMENTE um número (com ou sem "#", limpa por
 * `termoDeBuscaDoPedido`). Conta só a página carregada: essa busca vai ao
 * banco em todos os status (`statusDaBuscaDePedidos`) e o banco põe os
 * pedidos do número em primeiro na página 0 (`get_admin_orders_paged`,
 * migration 20261410000000), então a contagem local basta.
 *
 * `null` = nada a avisar (0 ou 1 pedido, ou busca que não é um número).
 */
export function avisoDeNumeroRepetido(
  busca: string | undefined,
  pedidos: readonly { id: string }[],
): string | null {
  if (!ehBuscaPorNumeroDoPedido(busca)) return null;
  const numero = termoDeBuscaDoPedido(busca).toUpperCase();
  const quantos = pedidos.filter((p) => numeroDoPedido(p.id) === numero).length;
  if (quantos < 2) return null;
  return `${quantos} pedidos terminam com #${numero} — confira o nome e a data antes de mexer.`;
}
