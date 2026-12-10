// A chave do rascunho do formulário de endereço e a varredura do "Sair".
//
// Módulo PEQUENO de propósito: o `AuthContext` (carregado em toda visita)
// chama a varredura sem puxar o restante da lógica do rascunho de endereço
// para o pacote inicial da loja (mesmo padrão de
// `limpar-rascunhos-da-devolucao.ts`).

import { esquecerDaMemoriaDaSessao } from "./armazenamento-seguro";

/** Prefixo de toda chave de rascunho: `<prefixo><u:<conta>|convidado>:<e:<id>|novo>`. */
export const PREFIXO_DO_RASCUNHO_DO_ENDERECO = "ikcous:rascunho-do-endereco:";

/**
 * No "Sair" (`clearLocalUserData`, AuthContext) e na troca direta de conta:
 * apaga o rascunho de endereço de QUALQUER conta ou convidado nesta aba,
 * tanto no `sessionStorage` quanto na cópia em memória usada quando o
 * navegador o recusa. Nunca lança.
 */
export function limparTodosOsRascunhosDoEndereco(): void {
  esquecerDaMemoriaDaSessao((chave) =>
    chave.startsWith(PREFIXO_DO_RASCUNHO_DO_ENDERECO),
  );
  try {
    const armazem = globalThis.sessionStorage;
    if (!armazem) return;
    // De trás para a frente: o índice se desloca ao remover.
    for (let i = armazem.length - 1; i >= 0; i--) {
      const chave = armazem.key(i);
      if (chave?.startsWith(PREFIXO_DO_RASCUNHO_DO_ENDERECO)) {
        armazem.removeItem(chave);
      }
    }
  } catch {
    // Melhor esforço: o logout nunca depende do rascunho.
  }
}
