import { assinarConfiguracaoDaLoja } from "@/config/configuracaoDaLoja";
import { pagamentoOnlineLigado } from "@/lib/flags";
import { useSyncExternalStore } from "react";

/**
 * O pagamento pelo app COMO O CHECKOUT O CONHECE (caça 28/11/2026).
 *
 * `pagamentoOnlineLigado()` é o retrato síncrono da ficha injetada no BOOT da
 * página, e a ficha não se relê. A lojista pode desligar o pagamento pelo app
 * (`store_config.pagamento_online`) com o checkout aberto: a RPC recusa o
 * pedido "online" com "Esta forma de pagamento não está disponível nesta
 * loja. Escolha outra." — e, lendo só o boot, a tela continuava oferecendo o
 * PIX pelo app, a cliente o escolhia de novo e recebia a mesma recusa.
 *
 * A recusa ao criar o pedido "online" ou o código `pagamento_pausado` ao
 * emitir a cobrança são o SERVIDOR dizendo que a loja pausou o pagamento.
 * O checkout publica o sinal aqui. Até o fim da página, o pagamento pelo app
 * conta como desligado — inclusive se a cliente sair do checkout e voltar. Só
 * desliga: religar continua sendo a ficha do próximo carregamento, a mesma
 * régua de antes. Não há leitura nova no servidor.
 *
 * Irmão de `pagamento-pelo-app-no-painel.ts` (o eco do PAINEL); este é o da
 * vitrine, separado para a vitrine não importar módulo do painel.
 *
 * Estado do módulo = estado da SESSÃO (uma página, uma loja).
 */
let recusadoPelaLoja = false;
const ouvintes = new Set<() => void>();

export function pagamentoPeloAppNaSessao(confirmadoNoBanco?: boolean): boolean {
  if (recusadoPelaLoja) return false;
  if (typeof confirmadoNoBanco === "boolean") return confirmadoNoBanco;
  return pagamentoOnlineLigado();
}

/** O servidor recusou o pedido ou a cobrança porque a loja pausou o pagamento pelo app. */
export function marcarPagamentoPeloAppRecusado(): void {
  if (recusadoPelaLoja) return;
  recusadoPelaLoja = true;
  for (const ouvinte of ouvintes) ouvinte();
}

/** Só para teste: volta a palavra ao retrato do boot. */
export function esquecerRecusaDoPagamentoPeloApp(): void {
  recusadoPelaLoja = false;
  for (const ouvinte of ouvintes) ouvinte();
}

function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  const desassinarConfig =
    typeof assinarConfiguracaoDaLoja === "function"
      ? assinarConfiguracaoDaLoja(ouvinte)
      : undefined;
  return () => {
    ouvintes.delete(ouvinte);
    desassinarConfig?.();
  };
}

/** O pagamento pelo app vale nesta sessão? Re-renderiza quando a recusa ou a config do banco chega. */
export function usePagamentoPeloAppNaSessao(
  confirmadoNoBanco?: boolean,
): boolean {
  const ler = () => pagamentoPeloAppNaSessao(confirmadoNoBanco);
  return useSyncExternalStore(assinar, ler, ler);
}
