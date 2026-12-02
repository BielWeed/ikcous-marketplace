/**
 * A sessão caiu com a tela de pagamento da conta aberta (lote-752, 29/11/2026).
 *
 * O App monta o checkout com `key` por conta (`chaveDaTelaDoCheckout`): quando
 * a sessão cai (SIGNED_OUT — token que não renova, "Sair" em outra aba) o
 * `user` vira `null`, a tela REMONTA como visitante e o QR do Pix some junto
 * com tudo o que a conta tinha na tela. O carrinho já tinha sido esvaziado na
 * criação do pedido, e a limpeza do logout apaga o resto: a cliente caía em
 * "Seu carrinho está vazio" sem saber se tinha pago — e podia comprar e pagar
 * de novo.
 *
 * A limpeza do logout (`clearLocalUserData`, no AuthContext) roda ANTES de a
 * tela remontar: ela anota aqui se havia uma tela de pagamento da conta aberta
 * naquele instante. O checkout de visitante que nasce em seguida lê a anotação
 * e avisa em vez de oferecer outra compra, até a cliente entrar de novo ou
 * dispensar o aviso.
 *
 * Só memória do módulo (some no F5) e nenhum dado da conta: nem id, nem
 * pedido, nem valor — o aviso não mostra nada de quem saiu.
 */
let telasDePagamentoDaConta = 0;
let sessaoCaiuComPagamentoNaTela = false;

/** A tela de pagamento de um pedido da conta está aberta. Devolve a baixa. */
export function registrarPagamentoDaContaNaTela(): () => void {
  telasDePagamentoDaConta += 1;
  let baixado = false;
  return () => {
    if (baixado) return;
    baixado = true;
    telasDePagamentoDaConta -= 1;
  };
}

/**
 * Chamada pela limpeza do logout: a sessão acabou de cair. Recalcula o aviso
 * a cada saída — uma saída sem tela de pagamento aberta apaga o de antes.
 */
export function anotarSessaoQueCaiu(): void {
  sessaoCaiuComPagamentoNaTela = telasDePagamentoDaConta > 0;
}

export function haAvisoDeSessaoQueCaiu(): boolean {
  return sessaoCaiuComPagamentoNaTela;
}

/** A cliente dispensou o aviso, ou entrou de novo na conta. */
export function esquecerAvisoDeSessaoQueCaiu(): void {
  sessaoCaiuComPagamentoNaTela = false;
}

/** A `key` com que o App monta o checkout: trocar de conta (ou sair) remonta a tela. */
export function chaveDaTelaDoCheckout(
  userId: string | null | undefined,
): string {
  return userId ? `checkout-${userId}` : "checkout-guest";
}
