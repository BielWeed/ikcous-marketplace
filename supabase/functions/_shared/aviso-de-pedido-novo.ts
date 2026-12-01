// @ts-nocheck
/**
 * AVISO "PEDIDO NOVO" AO LOJISTA — o texto, a chave e o envio com reserva, num
 * lugar só (lote-779, 29/11/2026). Antes, tudo isto morava dentro de
 * `notify-new-order/index.ts`, e só o navegador da cliente o disparava: se as
 * duas tentativas daquela chamada falhassem, a reserva era liberada e ninguém
 * tentava de novo. Agora o cron `reconciliar-pagamentos` também tenta, e os
 * dois chamadores usam ESTE módulo — o texto e a chave não podem divergir, senão
 * a reserva deixa de impedir o aviso em dobro.
 *
 * O módulo não sobe servidor: importar `notify-new-order/index.ts` de outra
 * função chamaria o `serve` dele (o guarda de teste só olha o módulo principal).
 */
import { type Aviso, avisarAdminUmaVez } from "./aviso-ao-lojista.ts";
import { formatarBRL, numeroDoPedido } from "./pedido.ts";

/** A chave da reserva em `avisos_ao_lojista`: uma por pedido. */
export function chaveDoAvisoDePedidoNovo(orderId: string): string {
  return `pedido_novo:${orderId}`;
}

/**
 * Monta o texto do aviso. Os três dados do critério 2 da issue #89 — número do
 * pedido, valor e nome do cliente — em uma linha, porque notificação de sistema
 * corta cedo e o que importa tem que caber antes do corte.
 */
export function montarAvisoDePedidoNovo(pedido: {
  id: string;
  total?: unknown;
  total_amount?: unknown;
  customer_name?: string | null;
}): Aviso {
  const valor = pedido.total ?? pedido.total_amount;
  const cliente = (pedido.customer_name || "").trim() || "cliente sem nome";
  return {
    title: "Pedido novo",
    body: `${numeroDoPedido(pedido.id)} · ${formatarBRL(valor)} · ${cliente}`,
    url: `/admin-orders?id=${encodeURIComponent(pedido.id)}`,
  };
}

/**
 * UMA tentativa do aviso, pela reserva `pedido_novo:<id>` (`avisarAdminUmaVez`).
 * Devolve quantas inscrições ESTA tentativa alcançou, ou `null` quando ela nem
 * tentou (a reserva disse 'enviado' ou 'em_envio': outra chamada cuida; ou, com
 * `exigirReserva`, a reserva não confirmou a posse). Push que lança conta como 0.
 * Nunca lança.
 *
 * `exigirReserva`: o cron não avisa no escuro se a reserva falhar; o navegador
 * mantém a falha aberta de sempre.
 */
export async function avisarPedidoNovoUmaVez(args: {
  supabase: unknown;
  pedido: Parameters<typeof montarAvisoDePedidoNovo>[0];
  enviarPushContado: (a: { supabase: unknown; aviso: Aviso }) => Promise<number>;
  exigirReserva?: boolean;
  rotulo: string;
}): Promise<number | null> {
  let entregues: number | null = null;
  await avisarAdminUmaVez({
    supabase: args.supabase,
    enviarPushContado: async (a) => {
      entregues = 0;
      entregues = await args.enviarPushContado(a);
      return entregues;
    },
    chave: chaveDoAvisoDePedidoNovo(args.pedido.id),
    aviso: montarAvisoDePedidoNovo(args.pedido),
    exigirReserva: args.exigirReserva,
    rotulo: args.rotulo,
  });
  return entregues;
}
