import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import { produtoDisponivel } from "@/lib/vitrine";
import type { Product, SortOption } from "@/types";

/**
 * As ordenações que a vitrine oferece à cliente.
 *
 * "Mais Vendidos" saiu em 14/10/2026: a coluna `sold` dos produtos nunca é
 * atualizada por nenhum fluxo de pedido ou pagamento (vale 0 em toda loja),
 * então a opção ordenava tudo empatado em zero e dizia à cliente que a lista
 * era dos mais vendidos sem ser. O selo MANUAL `isBestseller` (a lojista marca
 * à mão) e a vitrine "Destaques" continuam como estão.
 */
export const ORDENACOES_DA_HOME: readonly SortOption[] = [
  "default",
  "price-asc",
  "price-desc",
];

/**
 * Qualquer valor que não seja uma ordenação de hoje cai em "default"
 * (Relevância). Cobre quem ainda carrega o valor antigo `"sold"` — a vitrine
 * continua mostrando os produtos, na ordem padrão, nunca uma lista vazia.
 */
export function ordenacaoValida(valor: unknown): SortOption {
  return ORDENACOES_DA_HOME.find((ordem) => ordem === valor) ?? "default";
}

/**
 * A ORDEM da lista da Home (com e sem busca), em uma função: disponível antes
 * de esgotado; depois a ordenação escolhida (Relevância pelos `pontos` da
 * busca, ou preço que o card ANUNCIA); empate pela data (mais novo primeiro)
 * e, por fim, pelo id -- a ordem de chegada do cache ou do tempo real nunca
 * decide.
 *
 * Loja grande (01/12/2026): o preço de vitrine e a disponibilidade eram
 * calculados DENTRO da comparação (~2 x n log n vezes, cada uma varrendo as
 * variações). Agora são calculados uma vez por produto, antes de ordenar; a
 * ordem é exatamente a de antes. Ordena a própria lista recebida (como o
 * `.sort` de antes) e a devolve.
 */
export function ordenarListaDaHome<T extends Product>(
  lista: T[],
  sortBy: SortOption,
  pontos: ReadonlyMap<string, number> | null,
): T[] {
  const disponivel = new Map<T, number>();
  for (const produto of lista) {
    disponivel.set(produto, produtoDisponivel(produto) ? 1 : 0);
  }
  const porPreco = sortBy === "price-asc" || sortBy === "price-desc";
  const preco = new Map<T, number>();
  if (porPreco) {
    for (const produto of lista) {
      preco.set(produto, precoDeVitrine(produto).preco);
    }
  }
  const precoDe = (produto: T) => preco.get(produto) ?? 0;
  return lista.sort((a, b) => {
    const aAvailable = disponivel.get(a) ?? 0;
    const bAvailable = disponivel.get(b) ?? 0;
    if (aAvailable !== bAvailable) {
      return bAvailable - aAvailable;
    }

    const porData = (b.createdTime ?? 0) - (a.createdTime ?? 0);
    const desempate = porData || a.id.localeCompare(b.id);
    switch (sortBy) {
      // Ordena pelo preço que o card ANUNCIA (menor das opções à venda).
      case "price-asc":
        return precoDe(a) - precoDe(b) || desempate;
      case "price-desc":
        return precoDe(b) - precoDe(a) || desempate;
      default:
        // Busca e preço não dependem da ordem de chegada do cache ou do tempo
        // real. A data e depois o id desempatam também sem termo de busca.
        return pontos
          ? (pontos.get(b.id) ?? 0) - (pontos.get(a.id) ?? 0) || desempate
          : desempate;
    }
  });
}
