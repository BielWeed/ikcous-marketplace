export const INICIO_HISTORICO_CATEGORIAS = "2020-01-01T00:00:00.000Z";

/**
 * Limite superior para `get_category_analytics`: o SQL filtra
 * `o.created_at <= end_date` em UTC. Usar `T23:59:59.999Z` do dia UTC atual
 * estabiliza a `rangeKey` do cache ao longo do dia sem nunca arredondar para
 * trás (pedidos de hoje continuam incluídos).
 */
export function fimDoDiaUtcCategorias(): string {
  return `${new Date().toISOString().slice(0, 10)}T23:59:59.999Z`;
}
