import { normalizeText } from "@/lib/utils";

/**
 * Normaliza texto para busca por trecho (`includes`): aplica `normalizeText`
 * (sem acento, minúsculas e trim) e reduz sequências de espaços internos a um
 * único espaço ("camiseta  azul" → "camiseta azul").
 *
 * Fica separada de `normalizeText` de propósito: alguns consumidores comparam
 * por igualdade ou mapeiam índices caractere a caractere de volta ao texto
 * original (`partesDoTrecho`), onde juntar espaços deslocaria o destaque.
 */
export function normalizarParaBusca(texto: string | null | undefined): string {
  return normalizeText(texto).replace(/\s+/g, " ");
}
