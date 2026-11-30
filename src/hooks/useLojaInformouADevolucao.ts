import { NotificationContext } from "@/contexts/NotificationContextCore";
import { mesmoIdDePedido } from "@/lib/numero-do-pedido";
import { useContext } from "react";

/** O `dados.evento` que o "Já estornei" grava no sino (migration 20261686000000). */
export const EVENTO_ESTORNO_MANUAL = "estorno_manual_registrado";

/**
 * A loja registrou o "Já estornei" deste pedido (devolveu por fora do app)?
 * O sinal é o aviso da PRÓPRIA cliente com `dados.evento =
 * 'estorno_manual_registrado'`, lido da lista que o sino já carrega — nenhuma
 * consulta nova. A coluna `estorno_manual_registrado_em` não serve: o banco a
 * preenche em TODO estorno (Mercado Pago, contestação, balcão).
 *
 * `useContext` (e não `useNotificationCenter`, que lança): a tela do pedido
 * também abre sem o provedor do sino, e aí a resposta é `false`. Aviso apagado
 * pela cliente, ou fora dos 50 mais recentes, também dá `false` — a tela volta
 * ao texto de antes, que não afirma a devolução.
 */
export function useLojaInformouADevolucao(orderId: string): boolean {
  const centro = useContext(NotificationContext);
  return (
    centro?.notifications.some(
      (n) =>
        n.evento === EVENTO_ESTORNO_MANUAL &&
        mesmoIdDePedido(n.order_id, orderId),
    ) ?? false
  );
}
