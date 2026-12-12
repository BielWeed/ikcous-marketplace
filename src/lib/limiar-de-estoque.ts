/**
 * Limiar padrão de estoque baixo do projeto (5 unidades).
 *
 * Não é um número inventado no front: acompanha `COALESCE(estoque_minimo, 5)`
 * no banco (`20260902000000_kpi_usa_o_mesmo_estoque_que_a_tela.sql`) e é a
 * régua única de "últimas unidades" em toda a vitrine.
 *
 * Fica neste módulo pequeno sem imports para que a vitrine nunca arraste
 * `src/utils/avisos-do-lojista.ts` (texto e regras do painel) para o pacote da
 * cliente.
 */
export const LIMIAR_PADRAO_DE_ESTOQUE = 5;
