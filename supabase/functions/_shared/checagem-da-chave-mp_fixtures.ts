// @ts-nocheck
// ============================================================================
// Dublês da checagem da chave do Mercado Pago — SÓ fixtures, nenhum Deno.test
// (o sufixo `_fixtures` mantém o arquivo fora da coleta do `deno test`).
//
// NENHUMA chamada real: o banco é um mapa em memória e o "Mercado Pago" é uma
// fila de respostas roteirizadas. Todo token aqui é de MENTIRA.
// ============================================================================

export type RespostaRoteirizada =
  | { status: number; corpo?: unknown; crua?: string }
  | "timeout"
  | "rede";

/**
 * Dublê de `fetch` que devolve as respostas na ordem roteirizada e CONTA cada
 * chamada (a prova de "nenhuma chamada real" e de "quantas vezes perguntou").
 * `"timeout"` nunca responde (só o sinal de aborto o solta); `"rede"` lança.
 * Esgotado o roteiro, repete a última resposta.
 */
export function mpRoteirizado(roteiro: RespostaRoteirizada[]) {
  const chamadas: Array<{ url: string; metodo: string; autorizacao: string; redirect?: string }> = [];
  const fetchImpl = (url: string | URL, init?: RequestInit): Promise<Response> => {
    const cabecalhos = (init?.headers ?? {}) as Record<string, string>;
    chamadas.push({ url: String(url), metodo: init?.method ?? "GET", autorizacao: cabecalhos.Authorization ?? "", redirect: init?.redirect });
    const passo = roteiro[Math.min(chamadas.length - 1, roteiro.length - 1)];
    if (passo === "rede") return Promise.reject(new TypeError("falha de rede (dublê)"));
    if (passo === "timeout") {
      return new Promise<Response>((_resolve, rejeitar) => {
        init?.signal?.addEventListener("abort", () => rejeitar(new DOMException("abortado", "AbortError")));
      });
    }
    const corpo = passo.crua ?? JSON.stringify(passo.corpo ?? { id: 123456, nickname: "LOJA_FALSA" });
    return Promise.resolve(new Response(corpo, { status: passo.status }));
  };
  return { fetchImpl, chamadas };
}

export const CHAVE_DO_REGISTRO = "pagamentos_mercado_pago";
export const CHAVE_DO_CONTADOR_FALSA = "mp_chave_recusada_seguidas";

type OpcoesDoBanco = {
  /** Linha cifrada do lojista em app_settings (ou null = loja sem chave cadastrada). */
  registroMp?: unknown | null;
  /** Estado inicial do contador (o JSON que mora em app_settings). */
  contadorInicial?: unknown;
  falharLeituraDoContador?: boolean;
  falharGravacaoDoContador?: boolean;
  falharReserva?: boolean;
  /** Lança dentro do rpc de reserva (erro síncrono). */
  reservaLanca?: boolean;
  chaveDoClient?: string;
};

/**
 * Banco em memória só com o que a checagem e a rodada tocam. Qualquer outra
 * leitura devolve vazio sem erro (dublê neutro, igual ao do batimento).
 * `avisosReservados` implementa a semântica de `reservar_aviso_ao_lojista`:
 * a 1ª chamada da chave devolve 'reservado'; depois de confirmada, 'enviado';
 * liberada, volta a reservar.
 */
export function bancoDaChecagem(opcoes: OpcoesDoBanco = {}) {
  const configuracoes = new Map<string, string>();
  if (opcoes.registroMp) configuracoes.set(CHAVE_DO_REGISTRO, JSON.stringify(opcoes.registroMp));
  if (opcoes.contadorInicial !== undefined) {
    configuracoes.set(
      CHAVE_DO_CONTADOR_FALSA,
      typeof opcoes.contadorInicial === "string" ? opcoes.contadorInicial : JSON.stringify(opcoes.contadorInicial),
    );
  }
  const avisos = new Map<string, "reservado" | "enviado">();
  const rpcs: Array<{ nome: string; args: any }> = [];
  const escritasNasConfiguracoes: Array<{ tipo: "upsert" | "delete"; chave: string; valor?: string }> = [];
  const tabelas: string[] = [];
  /** Tudo que a rodada tocou, na ordem: "from:tabela" e "rpc:nome". */
  const ordem: string[] = [];

  const tabelaConfiguracoes = () => {
    const q: any = { operacao: "select", chave: null, objeto: null };
    q.select = () => q;
    q.eq = (coluna: string, valor: string) => {
      if (coluna === "key") q.chave = valor;
      return q;
    };
    q.upsert = (objeto: any) => {
      q.operacao = "upsert";
      q.objeto = objeto;
      return q;
    };
    q.delete = () => {
      q.operacao = "delete";
      return q;
    };
    q.maybeSingle = () => {
      if (opcoes.falharLeituraDoContador && q.chave === CHAVE_DO_CONTADOR_FALSA) {
        return Promise.resolve({ data: null, error: { message: "leitura fora do ar (dublê)" } });
      }
      const valor = configuracoes.get(q.chave);
      return Promise.resolve({ data: valor === undefined ? null : { value: valor }, error: null });
    };
    q.then = (resolver: (v: unknown) => unknown, rejeitar?: (e: unknown) => unknown) => {
      let resultado: { data: unknown; error: unknown } = { data: null, error: null };
      if (q.operacao === "upsert") {
        if (opcoes.falharGravacaoDoContador && q.objeto?.key === CHAVE_DO_CONTADOR_FALSA) {
          resultado = { data: null, error: { message: "gravação fora do ar (dublê)" } };
        } else {
          configuracoes.set(q.objeto.key, q.objeto.value);
          escritasNasConfiguracoes.push({ tipo: "upsert", chave: q.objeto.key, valor: q.objeto.value });
        }
      } else if (q.operacao === "delete") {
        if (opcoes.falharGravacaoDoContador && q.chave === CHAVE_DO_CONTADOR_FALSA) {
          resultado = { data: null, error: { message: "gravação fora do ar (dublê)" } };
        } else {
          configuracoes.delete(q.chave);
          escritasNasConfiguracoes.push({ tipo: "delete", chave: q.chave });
        }
      }
      return Promise.resolve(resultado).then(resolver, rejeitar);
    };
    return q;
  };

  const tabelaNeutra = () => {
    const q: any = {};
    const encadeados = ["select", "eq", "neq", "in", "is", "lt", "lte", "gt", "gte", "not", "order", "limit", "like", "ilike", "or", "filter", "contains", "update", "insert", "upsert", "delete"];
    Object.assign(q, Object.fromEntries(encadeados.map((nome) => [nome, () => q])));
    q.maybeSingle = () => Promise.resolve({ data: null, error: null });
    q.single = () => Promise.resolve({ data: null, error: null });
    q.then = (resolver: (v: unknown) => unknown, rejeitar?: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolver, rejeitar);
    return q;
  };

  const supabase = {
    supabaseKey: opcoes.chaveDoClient,
    from: (tabela: string) => {
      tabelas.push(tabela);
      ordem.push(`from:${tabela}`);
      return tabela === "app_settings" ? tabelaConfiguracoes() : tabelaNeutra();
    },
    rpc: (nome: string, args: any) => {
      rpcs.push({ nome, args });
      ordem.push(`rpc:${nome}`);
      if (nome === "reservar_aviso_ao_lojista") {
        if (opcoes.reservaLanca) throw new Error("reserva lançou (dublê)");
        if (opcoes.falharReserva) return Promise.resolve({ data: null, error: { message: "reserva fora do ar (dublê)" } });
        const estado = avisos.get(args.p_chave);
        if (estado === "enviado") return Promise.resolve({ data: "enviado", error: null });
        avisos.set(args.p_chave, "reservado");
        return Promise.resolve({ data: "reservado", error: null });
      }
      if (nome === "confirmar_aviso_ao_lojista") {
        avisos.set(args.p_chave, "enviado");
        return Promise.resolve({ data: true, error: null });
      }
      if (nome === "liberar_aviso_ao_lojista") {
        if (avisos.get(args.p_chave) === "reservado") avisos.delete(args.p_chave);
        return Promise.resolve({ data: true, error: null });
      }
      if (nome === "pagamentos_a_reconciliar") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { supabase, configuracoes, avisos, rpcs, escritasNasConfiguracoes, tabelas, ordem };
}
