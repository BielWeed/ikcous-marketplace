import type { Product } from "@/types";

// O mapa em memória das recomendações por produto (SWR do hook
// `useRecomendacoesDeProduto`). Mora aqui, e não no hook, para o `AuthContext`
// poder esvaziá-lo no Sair e na troca direta de conta sem importar um hook
// (e o React dele) para o pacote inicial — o mesmo desenho de
// `esvaziarAvaliacoesEmMemoria` em cache-de-avaliacoes.ts. Sem imports de
// valor: só memória do módulo, não depende de `window` e nunca lança.
export const memoryRecsCache = new Map<string, Product[]>();

/** Esvazia o mapa em memória das recomendações (Sair e troca de conta). A
 * cópia no `localStorage` é apagada por `liberarCopiasPorProduto`. */
export function esquecerRecomendacoesEmMemoria(): void {
  memoryRecsCache.clear();
}
