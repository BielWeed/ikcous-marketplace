import { usePushNotifications } from "@/hooks/usePushNotifications";

/**
 * Componente SEM TELA, montado no AdminLayout: mantém os avisos de pedido novo
 * vivos em QUALQUER tela do painel, não só no Início.
 *
 * O hook de push só montava no cartão do Início (e na tela de avisos): quem
 * abria o painel direto em Pedidos, Produtos ou PDV não tinha ninguém cuidando
 * de dois efeitos que rodam sem toque nenhum:
 *  - religar sozinho depois que a atualização obrigatória ou a recuperação de
 *    chunk desregistra o service worker (a inscrição morre junto) e o app
 *    recarrega no mesmo endereço;
 *  - gravar a inscrição que o navegador trocou por conta própria.
 *
 * As regras são as do hook, e nenhuma muda: só com conta, permissão já
 * "granted" e o marcador de que ESTA conta ligou os avisos neste aparelho;
 * nunca pede permissão ao navegador; nunca religa quem desligou de propósito.
 *
 * Não mostra nada. O cartão do Início e a tela de avisos usam o mesmo hook com
 * `cuidaDoCicloDeVida: false`, para só uma instância ouvir o service worker.
 */
export function GuardaDosAvisosDoAparelho(): null {
  usePushNotifications();
  return null;
}
