import {
  PREFIXO_DE_AVALIACOES,
  gravarCopiaPorProduto,
} from "@/lib/copias-por-produto";
import type { Review } from "@/types";

// Cache de avaliações por produto (mostrado antes de a rede responder). Vive
// aqui, e não dentro de `useReviews`, para o `AuthContext` poder esvaziá-lo no
// logout sem importar o hook (que importa o `useAuth`, ou seja, o próprio
// `AuthContext` — import circular).
//
// A lista pode conter avaliações ainda NÃO aprovadas, com o nome do autor
// (lojista), ou as pendentes da cliente: por isso é dado de quem estava
// logado e some no logout e na troca de conta.
export const REVIEWS_CACHE_KEY_PREFIX = PREFIXO_DE_AVALIACOES;
const LIMITE_EM_MEMORIA = 50;

const memoryReviewsCache = new Map<string, Review[]>();

const gravarNaMemoria = (productId: string, lista: Review[]) => {
  memoryReviewsCache.delete(productId);
  memoryReviewsCache.set(productId, lista);
  while (memoryReviewsCache.size > LIMITE_EM_MEMORIA) {
    const maisAntiga = memoryReviewsCache.keys().next().value;
    if (maisAntiga === undefined) break;
    memoryReviewsCache.delete(maisAntiga);
  }
};

// Geração do cache: sobe a cada limpeza (logout, troca de conta). Quem começa
// uma leitura captura o número e, quando a resposta chega, só grava se ele não
// mudou — senão a resposta atrasada de quem acabou de sair devolveria ao
// aparelho (memória e `localStorage`) a lista que a limpeza apagou.
let geracaoDoCache = 0;

export const geracaoAtualDoCache = (): number => geracaoDoCache;

// O que veio do disco é de quem escreveu antes (versão velha, extensão,
// edição à mão): só é cache se for lista cujos itens são objetos.
const ehListaDeAvaliacoes = (valor: unknown): valor is Review[] =>
  Array.isArray(valor) &&
  valor.every(
    (item) => typeof item === "object" && item !== null && !Array.isArray(item),
  );

export const getReviewsCache = (productId: string): Review[] | null => {
  if (memoryReviewsCache.has(productId)) {
    const lista = memoryReviewsCache.get(productId) as Review[];
    memoryReviewsCache.delete(productId);
    memoryReviewsCache.set(productId, lista);
    return lista;
  }
  if (typeof window !== "undefined") {
    try {
      const stored = localStorage.getItem(
        `${REVIEWS_CACHE_KEY_PREFIX}${productId}`,
      );
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (ehListaDeAvaliacoes(parsed)) {
          gravarNaMemoria(productId, parsed);
          return parsed;
        }
        // Formato ruim (`{}`, texto, número, `[null]`): vale como "sem cache".
        // A chave é apagada para não derrubar a página a cada abertura — a
        // recuperação do app preserva o prefixo `ikcous_`.
        localStorage.removeItem(`${REVIEWS_CACHE_KEY_PREFIX}${productId}`);
      }
    } catch (e) {
      console.error("Failed to parse reviews cache", e);
    }
  }
  return null;
};

export const updateReviewsCache = (productId: string, newReviews: Review[]) => {
  gravarNaMemoria(productId, newReviews);
  if (typeof window !== "undefined") {
    try {
      gravarCopiaPorProduto(
        REVIEWS_CACHE_KEY_PREFIX,
        `${REVIEWS_CACHE_KEY_PREFIX}${productId}`,
        JSON.stringify(newReviews),
      );
    } catch (e) {
      console.error("Failed to update reviews cache", e);
    }
  }
};

/** Grava no cache só se nenhuma limpeza aconteceu desde que `geracao` foi
 * capturada (`geracaoAtualDoCache()` no começo da operação assíncrona).
 * Devolve se gravou. */
export const updateReviewsCacheSeMesmaGeracao = (
  productId: string,
  newReviews: Review[],
  geracao: number,
): boolean => {
  if (geracao !== geracaoDoCache) return false;
  updateReviewsCache(productId, newReviews);
  return true;
};

/** Esvazia SÓ o mapa em memória (não depende de `window`). A varredura das
 * chaves do `localStorage` é a de `clearLocalUserData`, no `AuthContext`. */
export function esvaziarAvaliacoesEmMemoria() {
  geracaoDoCache++;
  memoryReviewsCache.clear();
}

/** Memória + chaves do `localStorage`, para a troca direta de conta
 * (uid → uid), que não passa por `clearLocalUserData`. Protegido: modo
 * privado ou política do navegador podem lançar. */
export function esquecerAvaliacoesGuardadas() {
  geracaoDoCache++;
  memoryReviewsCache.clear();
  if (typeof window === "undefined") return;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(REVIEWS_CACHE_KEY_PREFIX)) {
        localStorage.removeItem(key);
      }
    }
    localStorage.removeItem(`ikcous_lru:${REVIEWS_CACHE_KEY_PREFIX}`);
  } catch {
    // localStorage indisponível: nada a apagar que se possa alcançar.
  }
}
