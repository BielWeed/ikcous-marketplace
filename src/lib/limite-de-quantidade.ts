/**
 * Teto de unidades de UM item no carrinho, mesmo com estoque maior (trava contra
 * pedido inflado). Fica fora do CartContext para o seletor de quantidade e o
 * carrinho lerem o MESMO número: antes o seletor deixava pedir o estoque inteiro
 * e o carrinho cortava em silêncio.
 */
export const MAX_ITEM_QUANTITY = 500;

/** Frase do corte pelo teto (toast do carrinho). */
export const AVISO_DO_TETO_POR_ITEM = `Máximo de ${MAX_ITEM_QUANTITY} unidades por item em cada pedido.`;

/**
 * Teto de LINHAS (produto + variação) do carrinho, o mesmo número que o banco
 * aceita: create_marketplace_order_v23/v24 recusam `p_items` com mais de 100
 * linhas (migration 20261696000000) com a frase genérica "Quantidade inválida
 * para um dos itens.", que não explica o motivo. O carrinho e o checkout avisam
 * antes, com a frase abaixo; mexer aqui exige mexer na RPC, e vice-versa.
 * Uma linha por `CartItem`: o checkout manda `cart.map(...)` sem juntar nem
 * dividir linhas.
 */
export const MAX_LINHAS_DO_CARRINHO = 100;

/** Frase da 101ª linha recusada (toast do carrinho). */
export const AVISO_DO_TETO_DE_LINHAS = `Seu carrinho chegou a ${MAX_LINHAS_DO_CARRINHO} itens diferentes. Finalize este pedido e faça outro para o resto.`;

/** Id do toast acima: avisos repetidos (vários itens do "comprar de novo")
 *  trocam o mesmo aviso em vez de empilhar. */
export const ID_DO_AVISO_DO_TETO_DE_LINHAS = "carrinho-teto-de-linhas";

/** Aviso do checkout para carrinho JÁ salvo (aparelho antigo) acima do teto. */
export function avisoDeLinhasDemais(linhas: number): string {
  return `Seu carrinho tem ${linhas} itens diferentes e um pedido aceita até ${MAX_LINHAS_DO_CARRINHO}. Remova alguns itens para continuar.`;
}

/** Dica do "+" quando travou no teto, com estoque de sobra. */
export const DICA_DO_TETO_POR_PEDIDO = `Máximo de ${MAX_ITEM_QUANTITY} por pedido`;
