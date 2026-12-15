/**
 * O recado de um aviso para a tela Pedidos: "abra a lista de cancelados, com o
 * painel à vista e este pedido em destaque".
 *
 * Por que existe: "O produto voltou" e "Já devolvi ao cliente" moram só no
 * painel de cancelados da lista (`AlertasCancelados`). Os avisos abriam a
 * ficha do pedido, que não tem esses botões.
 *
 * Mesmo desenho (e mesmos motivos: não é o `id` da rota, vale uma vez e tem
 * validade) de `atalho-do-inicio-para-pedidos.ts`.
 */
import { pedirPedidosSemFiltroAntigo } from "@/lib/atalho-do-inicio-para-pedidos";

/** Tempo máximo entre o toque no aviso e a tela Pedidos ficar à vista. */
const VALIDADE_DO_PEDIDO_MS = 30_000;

/** `pedidoId` `null`: vários pedidos, nenhum em destaque. */
export interface ChamadoDoPainelDeCancelados {
  pedidoId: string | null;
}

let pedido: (ChamadoDoPainelDeCancelados & { desde: number }) | null = null;

/** O aviso chama ao tocar, antes de navegar para Pedidos (sem `id`). */
export function pedirPainelDeCancelados(
  pedidoId: string | null = null,
  agora: number = Date.now(),
): void {
  pedirPedidosSemFiltroAntigo("cancelled", agora);
  pedido = { desde: agora, pedidoId };
}

/** A tela Pedidos recebe o recado no máximo UMA vez, e só na validade. */
export function consumirPedidoDoPainelDeCancelados(
  agora: number = Date.now(),
): ChamadoDoPainelDeCancelados | null {
  const recado = pedido;
  pedido = null;
  return recado && agora - recado.desde <= VALIDADE_DO_PEDIDO_MS
    ? { pedidoId: recado.pedidoId }
    : null;
}
