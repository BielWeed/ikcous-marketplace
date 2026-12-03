import {
  PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";

const TAMANHO_PAGINA_CUPONS = 500;
const MAX_PAGINAS_CUPONS = 20;

type LinhaDoCupom = Record<string, any>;
type RespostaDeCupons = { data: LinhaDoCupom[] | null; error: unknown };

interface ConsultaDeCupons {
  order?: (coluna: string, opts: { ascending: boolean }) => unknown;
  range?: (de: number, ate: number) => PromiseLike<RespostaDeCupons>;
}

export interface OpcoesDeLeituraDeCupons {
  deveInterromper?: () => boolean;
  /** Prazo máximo de espera por página (padrão: 12 s). */
  prazoPorPaginaMs?: number;
}

/**
 * Lê todas as páginas de `coupons` (blocos de 500, teto de 20 páginas = 10.000
 * cupons) com desempate determinístico por `id`, prazo individual por página e
 * deduplicação por `id` caso algum cupom mude de página entre requisições.
 *
 * Mantém compatibilidade com dublês de teste que encerram após `.order(...)`
 * sem expor `.order()` ou `.range()` encadeáveis.
 */
export async function lerCuponsEmPaginas(
  opcoes?: OpcoesDeLeituraDeCupons,
): Promise<RespostaDeCupons> {
  const todas: LinhaDoCupom[] = [];
  const vistos = new Set<unknown>();
  const prazoPorPaginaMs =
    opcoes?.prazoPorPaginaMs ?? PRAZO_DA_CONSULTA_DO_CHECKOUT_MS;

  for (let pagina = 0; pagina < MAX_PAGINAS_CUPONS; pagina++) {
    if (opcoes?.deveInterromper?.()) {
      return { data: null, error: null };
    }

    const de = pagina * TAMANHO_PAGINA_CUPONS;
    const ate = de + TAMANHO_PAGINA_CUPONS - 1;

    let consulta: unknown = supabase
      .from("coupons")
      .select("*")
      .order("created_at", { ascending: false });

    if (
      consulta &&
      typeof (consulta as ConsultaDeCupons).order === "function"
    ) {
      consulta = (consulta as Required<Pick<ConsultaDeCupons, "order">>).order(
        "id",
        { ascending: false },
      );
    }

    const suportaRange = Boolean(
      consulta && typeof (consulta as ConsultaDeCupons).range === "function",
    );
    const requisicao = suportaRange
      ? (consulta as Required<Pick<ConsultaDeCupons, "range">>).range(de, ate)
      : (consulta as PromiseLike<RespostaDeCupons>);

    let resposta: RespostaDeCupons;
    try {
      resposta = await aguardarComPrazo(
        Promise.resolve(requisicao),
        prazoPorPaginaMs,
        () => erroDeConsultaSemResposta(),
      );
    } catch (erro) {
      if (opcoes?.deveInterromper?.()) {
        return { data: null, error: null };
      }
      throw erro;
    }

    if (opcoes?.deveInterromper?.()) {
      return { data: null, error: null };
    }

    const error = resposta?.error ?? null;
    if (error) {
      return { data: null, error };
    }

    const linhas = resposta?.data ?? [];
    for (const linha of linhas) {
      const id = linha?.id;
      if (id !== undefined && id !== null) {
        if (vistos.has(id)) continue;
        vistos.add(id);
      }
      todas.push(linha);
    }

    if (!suportaRange || linhas.length < TAMANHO_PAGINA_CUPONS) {
      return { data: todas, error: null };
    }
  }

  console.warn(
    `[coupons] lista atingiu o teto defensivo de ${MAX_PAGINAS_CUPONS} páginas; os cupons além desse limite não foram lidos`,
  );
  return { data: todas, error: null };
}
