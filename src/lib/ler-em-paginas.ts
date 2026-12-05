// O PostgREST devolve no máximo 1.000 linhas por chamada (teto do projeto),
// sem avisar: quem lê "tudo" numa chamada só recebe um pedaço e acha que é o
// todo. Aqui a leitura anda de 1.000 em 1.000 com `.range()` até a página vir
// menor que o tamanho — a prova de que acabou.
export const TAMANHO_DA_PAGINA = 1000;
// Freio contra laço infinito (100 mil linhas); nunca chega nele na prática.
export const MAXIMO_DE_PAGINAS = 100;

type Resposta<T> = { data: T[] | null; error: unknown };

export async function lerEmPaginas<T>(
  buscar: (de: number, ate: number) => PromiseLike<Resposta<T>>,
  opcoes?: { signal?: AbortSignal },
): Promise<{ data: T[] | null; error: unknown }> {
  const signal = opcoes?.signal;
  const todas: T[] = [];
  for (let pagina = 0; pagina < MAXIMO_DE_PAGINAS; pagina++) {
    if (signal?.aborted) {
      return { data: null, error: signal.reason ?? new Error("AbortError") };
    }
    const de = pagina * TAMANHO_DA_PAGINA;
    const { data, error } = await buscar(de, de + TAMANHO_DA_PAGINA - 1);
    if (signal?.aborted) {
      return { data: null, error: signal.reason ?? new Error("AbortError") };
    }
    if (error) return { data: null, error };
    const linhas = data ?? [];
    todas.push(...linhas);
    if (linhas.length < TAMANHO_DA_PAGINA) return { data: todas, error: null };
  }
  // A ultima pagina ainda veio cheia: nao se sabe se acabou. Devolver o pedaco
  // como se fosse tudo seria o corte silencioso de volta; vira erro.
  return {
    data: null,
    error: new Error("Lista grande demais para ler de uma vez"),
  };
}

/** Para leituras que só podem sair inteiras: não aceita corte nem ids repetidos. */
export async function lerEmPaginasComContagem<T extends { id: string }>(
  buscar: (
    de: number,
    ate: number,
  ) => PromiseLike<{ data: T[] | null; count: number | null }>,
  erroDeLeitura: () => Error,
): Promise<T[]> {
  const todas: T[] = [];
  const ids = new Set<string>();
  let total: number | undefined;

  for (let pagina = 0; pagina < MAXIMO_DE_PAGINAS; pagina++) {
    // Avança pelo que veio, mesmo se o banco tiver um teto menor por página.
    const de = todas.length;
    const { data, count } = await buscar(de, de + TAMANHO_DA_PAGINA - 1);
    if (
      count === null ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      (total !== undefined && count !== total) ||
      !Array.isArray(data) ||
      de + data.length > count ||
      (data.length === 0 && de < count)
    ) {
      break;
    }
    total = count;
    for (const linha of data) {
      if (!linha?.id || ids.has(linha.id)) throw erroDeLeitura();
      ids.add(linha.id);
      todas.push(linha);
    }
    if (todas.length === total) return todas;
  }
  throw erroDeLeitura();
}
