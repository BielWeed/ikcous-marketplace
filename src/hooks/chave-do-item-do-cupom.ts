// A chave do item no cupom do balcão — um único lugar monta a string, para o
// caixa (useVendaPresencial) e a busca manual (BuscaDeProduto) nunca divergirem
// do formato. Mora num módulo próprio porque a busca do PDV também é usada na
// troca da devolução (PecaEntregueNaTroca): importar o hook inteiro do caixa só
// por esta função puxava o grafo do PDV para a tela de Devoluções e mudava os
// chunks que a vitrine baixa (PR #2280).
export function chaveDoItemDoCupom(
  productId: string,
  variantId: string | null,
): string {
  return `${productId}::${variantId ?? ""}`;
}
