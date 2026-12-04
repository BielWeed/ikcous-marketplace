import type { Question } from "@/hooks/useQuestions";
import {
  PREFIXO_DE_PERGUNTAS,
  gravarCopiaPorProduto,
} from "@/lib/copias-por-produto";

const QUESTIONS_CACHE_KEY_PREFIX = PREFIXO_DE_PERGUNTAS;
const LIMITE_EM_MEMORIA = 50;
const memoryQuestionsCache = new Map<string, Question[]>();

const gravarNaMemoria = (chave: string, lista: Question[]) => {
  memoryQuestionsCache.delete(chave);
  memoryQuestionsCache.set(chave, lista);
  while (memoryQuestionsCache.size > LIMITE_EM_MEMORIA) {
    const maisAntiga = memoryQuestionsCache.keys().next().value;
    if (maisAntiga === undefined) break;
    memoryQuestionsCache.delete(maisAntiga);
  }
};

const ehObjeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

const ehListaDePerguntas = (valor: unknown): valor is Question[] =>
  Array.isArray(valor) &&
  valor.every(
    (item) =>
      ehObjeto(item) &&
      typeof item.id === "string" &&
      typeof item.question === "string" &&
      (item.customerName == null || typeof item.customerName === "string") &&
      Array.isArray(item.answers) &&
      item.answers.every((r) => ehObjeto(r) && typeof r.answer === "string"),
  );

// A visão pública não inclui autor nem selo. Cada conta logada tem sua
// própria cópia; não reutilize a antiga chave compartilhada ":auth".
const chaveDoCache = (productId: string, conta: string | undefined) =>
  conta ? `${productId}:auth:${conta}` : `${productId}:pub`;

export const getQuestionsCache = (
  productId: string,
  conta: string | undefined,
): Question[] | null => {
  const chave = chaveDoCache(productId, conta);
  if (memoryQuestionsCache.has(chave)) {
    const lista = memoryQuestionsCache.get(chave) as Question[];
    memoryQuestionsCache.delete(chave);
    memoryQuestionsCache.set(chave, lista);
    return lista;
  }
  if (typeof window !== "undefined") {
    const chaveCompleta = `${QUESTIONS_CACHE_KEY_PREFIX}${chave}`;
    try {
      const stored = localStorage.getItem(chaveCompleta);
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (ehListaDePerguntas(parsed)) {
          gravarNaMemoria(chave, parsed);
          return parsed;
        }
        localStorage.removeItem(chaveCompleta);
      }
    } catch (e) {
      console.error("Failed to parse questions cache", e);
    }
  }
  return null;
};

export const updateQuestionsCache = (
  productId: string,
  conta: string | undefined,
  newQuestions: Question[],
) => {
  const chave = chaveDoCache(productId, conta);
  gravarNaMemoria(chave, newQuestions);
  if (typeof window !== "undefined") {
    try {
      gravarCopiaPorProduto(
        QUESTIONS_CACHE_KEY_PREFIX,
        `${QUESTIONS_CACHE_KEY_PREFIX}${chave}`,
        JSON.stringify(newQuestions),
      );
    } catch (e) {
      console.error("Failed to update questions cache", e);
    }
  }
};

// Uma leitura iniciada antes do logout não pode repor a cópia apagada.
let geracao = 0;
export const geracaoDoCacheDePerguntas = () => geracao;

export function esquecerPerguntasGuardadas() {
  geracao++;
  memoryQuestionsCache.clear();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const chave = localStorage.key(i);
      if (chave?.startsWith(PREFIXO_DE_PERGUNTAS))
        localStorage.removeItem(chave);
    }
    localStorage.removeItem(`ikcous_lru:${PREFIXO_DE_PERGUNTAS}`);
  } catch {
    // Sem acesso ao armazenamento, a cópia em memória já foi apagada.
  }
}
