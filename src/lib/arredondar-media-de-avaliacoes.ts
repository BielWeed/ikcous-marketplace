// Décimos, metade para cima: 97/20 convertido direto com toFixed(1) dá "4,8",
// diferente do round(avg(rating), 1) do banco. A vitrine passa soma e contagem
// inteiras; se a média já veio do banco, basta passar essa média.
export function arredondarMediaDeAvaliacoes(
  somaOuMedia: number,
  quantidade = 1,
): number {
  return quantidade > 0
    ? Math.floor((20 * somaOuMedia + quantidade) / (2 * quantidade)) / 10
    : 0;
}
