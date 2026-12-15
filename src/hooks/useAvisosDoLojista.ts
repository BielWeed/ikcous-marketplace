import { useCallback, useEffect, useRef, useState } from "react";

import { useProducts } from "@/hooks/useProducts";
import { FILTRO_POSTGREST_AVALIACAO_PARA_ATENDER } from "@/lib/avaliacoes-para-atender";
import { lerLinhasDeCancelamento } from "@/lib/cancelamentos-do-cliente";
import { contarDesistenciasDoPainel } from "@/lib/desistencias-do-painel";
import { contagemDe, lerListaAdmin } from "@/lib/devolucao";
import { statusDaEtiquetaCancelada } from "@/lib/elegibilidade-da-etiqueta";
import { buscarPagosDepoisDoCancelamento } from "@/lib/pagos-depois-do-cancelamento";
import {
  FILTRO_POSTGREST_PARA_PREPARAR,
  STATUS_PARA_PREPARAR,
} from "@/lib/pedidos-para-preparar";
import {
  buscarAvisosDeDevolucoesAFazer,
  buscarAvisosDeDinheiroADevolver,
  buscarAvisosDeProdutosParaVoltar,
  buscarAvisosDeReembolsosParados,
} from "@/lib/pendencias-do-painel";
import {
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { buscarRecebimentosPorMarcar } from "@/lib/recebimentos-por-marcar";
import { supabase } from "@/lib/supabase";
import type { Product } from "@/types";
import {
  type AvaliacaoSemResposta,
  type Aviso,
  type CancelamentoDoCliente,
  type LinhaDeCancelamento,
  type PedidoPendente,
  type ProdutoComEstoque,
  type SituacaoDaEtiqueta,
  type SituacoesDasEtiquetas,
  type TipoDeAviso,
  montarAvisos,
  selecionarCancelamentosDoCliente,
} from "@/utils/avisos-do-lojista";

/**
 * Quantos produtos COM ESTOQUE BAIXO a tela le por pagina. Quem filtra e o
 * servidor (`stock: "low"`, a mesma conta de `precisaDeReposicao`), entao o
 * tamanho do catalogo nao entra: so a quantidade de produtos acabando.
 */
const TAMANHO_DA_PAGINA_DE_PRODUTOS = 200;

/**
 * Ate quantos produtos acabando a tela junta, lendo pagina por pagina. Loja
 * com mais de 200 acabando nao pode ficar para sempre num "nao consegui
 * conferir" que atualizar nao resolve (10 consultas no maximo). Passando
 * disto a leitura devolve `truncou`, e a tela diz que a lista esta cortada e
 * manda ver o resto no Inicio — nunca "tudo em dia" sem ter visto.
 */
const TETO_DE_SEGURANCA_DE_PRODUTOS = 2000;

/**
 * Quantas avaliacoes sem resposta a lista mostra (as MAIS NOVAS). Sem
 * `.limit`/`.order` o servidor corta sozinho em 1.000, sem criterio. O sino
 * conta todas; a diferenca vira o aviso de lista cortada.
 */
const TETO_DE_AVALIACOES = 100;

/**
 * Quantos pedidos esperando o lojista a lista mostra (os MAIS ANTIGOS, que
 * mais urgem). O sino conta todos; passando disto a leitura devolve `truncou`
 * e a tela avisa que a lista esta cortada.
 */
const TETO_DE_PEDIDOS = 100;

/**
 * Quanto a tela espera CADA fonte antes de contar que ela nao respondeu.
 * Rede "pendurada" conecta e nao responde: sem prazo, uma fonte parada segurava
 * a lista inteira em "Atualizando os avisos..." (nem a falha aparecia, porque
 * ela so aparece quando a fonte REJEITA). Estourou = rejeicao, entra em
 * `fontesComFalha` e as outras fontes aparecem normalmente.
 */
const PRAZO_DA_FONTE_DE_AVISO_MS = 15_000;
const PRAZO_DOS_NOMES_DAS_AVALIACOES_MS = 3_000;

const comPrazoDaFonte = <T>(fonte: Promise<T>): Promise<T> =>
  aguardarComPrazo(fonte, PRAZO_DA_FONTE_DE_AVISO_MS, () =>
    erroDeConsultaSemResposta(),
  );

export interface AvisosDoLojista {
  avisos: Aviso[];
  /**
   * Quantos avisos acendem a bolinha do sino. NAO e `avisos.length`: o aviso
   * de estoque entra na lista e fica de fora da contagem, porque estoque
   * baixo so termina se o lojista repuser — e bolinha que nunca zera e
   * bolinha que se para de olhar.
   */
  quantidadeNoCracha: number;
  carregando: boolean;
  /** As fontes que nao responderam nesta rodada. A tela diz isso em voz alta. */
  fontesComFalha: TipoDeAviso[];
  /**
   * As listas que responderam, mas vieram CORTADAS (mais itens que o teto).
   * Nao e falha: atualizar nao resolve, entao a tela explica onde ver o resto
   * em vez de oferecer o botao de tentar de novo.
   */
  listasCortadas: TipoDeAviso[];
  recarregar: () => void;
}

interface AvaliacaoCrua {
  id: string;
  product_id: string;
  rating: number;
  created_at: string;
  status: string | null;
}

// A regra unica "para preparar" (onda F, F2b) — a mesma do selo de Pedidos
// e do Inicio. So status nao bastava: o PIX/cartao ainda nao pago virava
// "Pedido de X esperando voce", e quem espera ali e a CLIENTE.
//
// 26/11/2026: sem `.limit`/`.order` o servidor cortava sozinho em 1.000, em
// ordem qualquer — numa Black Friday o pedido MAIS ANTIGO (o que mais urge)
// podia ficar de fora sem aviso. Agora vem os mais antigos, com teto e
// `count: "exact"`, e o corte vira o aviso de lista cortada.
interface LeituraDePedidos {
  pedidos: PedidoPendente[];
  /** Havia mais pedidos esperando que o teto: esta lista traz so os mais antigos. */
  truncou: boolean;
}

async function buscarPedidosPendentes(): Promise<LeituraDePedidos> {
  const { data, error, count } = await supabase
    .from("marketplace_orders")
    // De user_id em diante: o prazo de aceite antes do cancelamento (lote-792).
    .select(
      "id, customer_name, total, created_at, user_id, payment_method, status, payment_status, gateway_payment_id",
      { count: "exact" },
    )
    .in("status", STATUS_PARA_PREPARAR as unknown as string[])
    .or(FILTRO_POSTGREST_PARA_PREPARAR)
    .order("created_at", { ascending: true })
    .limit(TETO_DE_PEDIDOS);

  if (error) throw error;
  const pedidos = (data ?? []) as unknown as PedidoPendente[];
  return {
    pedidos,
    // Sem numero na resposta, lista cheia conta como cortada (como nos
    // cancelamentos): pedido esperando e o aviso mais urgente, e falso alarme
    // custa uma linha, omissao custa um pedido que ninguem preparou.
    truncou:
      typeof count === "number"
        ? count > pedidos.length
        : pedidos.length >= TETO_DE_PEDIDOS,
  };
}

async function buscarPerguntasPendentes(): Promise<number> {
  // Mesma RPC que o cracha do AdminLayout ja usa (`p_page_size: 1`, so o
  // total interessa). Duas contagens diferentes para a mesma pergunta seria
  // pior que nenhuma.
  const { data, error } = await (
    supabase.rpc as unknown as (
      nome: string,
      argumentos: Record<string, unknown>,
    ) => Promise<{ data: { total_count?: number } | null; error: unknown }>
  )("get_admin_questions_paged", {
    p_search: "",
    p_filter: "pending",
    p_page: 0,
    p_page_size: 1,
  });

  if (error) throw error;
  // `??` e nao `||`: zero pergunta pendente e uma resposta legitima, e
  // `|| 0` daria o mesmo numero para "zero" e para "veio nulo".
  return data?.total_count ?? 0;
}

// A mesma RPC da tela de Devolucoes (`contagem` vem inteira, qualquer que
// seja o filtro): so `solicitada` acende o sino — e o estado em que a
// resposta e da loja e o prazo legal corre. Forma inesperada e FALHA da
// fonte, nunca "zero devolucao".
async function buscarDevolucoesSolicitadas(): Promise<number> {
  const { data, error } = await supabase.rpc("admin_devolucoes_listar", {
    p_status: "solicitada",
    p_limite: 1,
  });
  if (error) throw error;
  const lista = lerListaAdmin(data);
  if (!lista) throw new Error("resposta inesperada de admin_devolucoes_listar");
  return contagemDe(lista.contagem, "solicitada");
}

// 14/10/2026: pedidos de privacidade (exclusao de conta, correcao de e-mail) que
// a cliente abriu e a loja ainda nao respondeu. So conta (`head`, sem trazer
// linha nenhuma); a RLS deixa o administrador ver os de todas. Resposta sem
// numero e FALHA da fonte, nunca "zero pedido": o prazo legal corre.
async function buscarPedidosDePrivacidadeAbertos(): Promise<number> {
  const { count, error } = await supabase
    .from("pedidos_de_privacidade")
    .select("id", { count: "exact", head: true })
    .eq("situacao", "aberto");
  if (error) throw error;
  if (typeof count !== "number") {
    throw new Error("resposta inesperada de pedidos_de_privacidade");
  }
  return count;
}

// `merchant_reply.is.null` e nao "null ou string vazia": o SQL do painel trata
// resposta em branco como pendente, mas o app nunca grava uma — as duas telas
// de resposta barram com `if (!replyText.trim()) return` (AdminReviewsView)
// antes de chamar a RPC. Alem de "sem resposta" entra a avaliacao `pendente`
// (ainda nao publicada): responder nao a publica, entao ela continua no sino
// ate o Aprovar (`@/lib/avaliacoes-para-atender`, a mesma regra da bolinha).
interface LeituraDeAvaliacoes {
  avaliacoes: AvaliacaoSemResposta[];
  /** Havia mais sem resposta que o teto: esta lista traz so as mais novas. */
  truncou: boolean;
}

async function comPrazoDaAvaliacao<T>(
  consulta: Promise<T>,
  prazo: number,
  cancelamentos: Set<() => void>,
): Promise<T> {
  let cancelar!: () => void;
  const cancelamento = new Promise<never>((_, reject) => {
    cancelar = () => reject(new Error("consulta de avaliações cancelada"));
  });
  cancelamentos.add(cancelar);
  try {
    return await aguardarComPrazo(
      Promise.race([consulta, cancelamento]),
      prazo,
      erroDeConsultaSemResposta,
    );
  } finally {
    cancelamentos.delete(cancelar);
  }
}

async function buscarAvaliacoesSemResposta(
  rodadaContinua: () => boolean,
  cancelamentos: Set<() => void>,
): Promise<LeituraDeAvaliacoes> {
  const limite = performance.now() + PRAZO_DA_FONTE_DE_AVISO_MS;
  const { data, error, count } = await comPrazoDaAvaliacao(
    Promise.resolve(
      supabase
        .from("reviews")
        .select("id, product_id, rating, created_at, status", {
          count: "exact",
        })
        .or(FILTRO_POSTGREST_AVALIACAO_PARA_ATENDER)
        .order("created_at", { ascending: false })
        .limit(TETO_DE_AVALIACOES),
    ),
    PRAZO_DA_FONTE_DE_AVISO_MS,
    cancelamentos,
  );

  if (error) throw error;
  const avaliacoes = (data ?? []) as unknown as AvaliacaoCrua[];

  // O nome vem do id da avaliacao, nao da lista de estoque (que so traz os
  // produtos acabando). Consulta que cai ou produto que nao veio: a avaliacao
  // continua aparecendo com o rotulo generico em vez de sumir junto. O corte em
  // 100 ids guarda o tamanho do endereco da consulta.
  const ids = [...new Set(avaliacoes.map((a) => a.product_id))].slice(0, 100);
  const nomes = new Map<string, string>();
  const prazoDosNomes = Math.min(
    PRAZO_DOS_NOMES_DAS_AVALIACOES_MS,
    limite - performance.now(),
  );
  if (rodadaContinua() && ids.length > 0 && prazoDosNomes > 0) {
    try {
      const { data: produtos, error: erroDosNomes } = await comPrazoDaAvaliacao(
        Promise.resolve(
          supabase.from("vw_produtos_admin").select("id, nome").in("id", ids),
        ),
        prazoDosNomes,
        cancelamentos,
      );
      if (!erroDosNomes) {
        for (const p of (produtos ?? []) as Array<{
          id: string;
          nome: string;
        }>) {
          nomes.set(p.id, p.nome);
        }
      }
    } catch {
      // Só o nome é opcional; as avaliações já recebidas seguem na lista.
    }
  }
  return {
    avaliacoes: avaliacoes.map((a) => ({
      ...a,
      nomeDoProduto: nomes.get(a.product_id) ?? null,
    })),
    // Sem numero na resposta nao ha como afirmar corte: nao se inventa aviso.
    truncou: typeof count === "number" && count > avaliacoes.length,
  };
}

// 14/10/2026: o cliente cancelou um pedido que ja tinha pago, ou um pedido a
// pagar na entrega/retirada que a loja ainda nao enviou. A fonte e o
// HISTORICO do pedido (a `pedido__mudar_status`, ponto unico do cancelamento,
// grava `created_by` = quem cancelou); o administrador le a linha de todos
// pela politica de SELECT do historico. O papel dos autores vem de
// `profiles`: sem ele nao ha como excluir o admin que cancelou, entao a
// falha dele e falha da FONTE (lanca), nunca "nenhum cancelamento".
//
// 24/11/2026: o corte em 100 acontece ANTES de tirar os cancelamentos do admin.
// Com mais de 100 cancelamentos em 24 h (clientes + admin), o mais antigo de um
// pedido pago (dinheiro a devolver) ficava fora da leitura e nada avisava. Agora
// a consulta pede `count: "exact"` e a leitura devolve `truncou`, que vira o
// aviso de lista cortada, igual as avaliacoes e os recebimentos.
interface LeituraDeCancelamentos {
  cancelamentos: CancelamentoDoCliente[];
  /** Havia mais cancelamentos na janela que o teto: esta lista traz so os mais novos. */
  truncou: boolean;
}

async function buscarCancelamentosDoCliente(): Promise<LeituraDeCancelamentos> {
  const inicio = performance.now();
  const { linhas, admins, truncou } = await comPrazoDaFonte(
    lerLinhasDeCancelamento(),
  );
  // As leituras críticas mantêm o prazo original. O histórico de envio usa
  // só o tempo restante: se não responder, as linhas já lidas continuam úteis.
  const prazoRestante =
    PRAZO_DA_FONTE_DE_AVISO_MS - (performance.now() - inicio);
  return {
    cancelamentos: selecionarCancelamentosDoCliente(
      linhas,
      admins,
      await lerSituacoesDasEtiquetas(linhas, prazoRestante),
    ),
    truncou,
  };
}

// Um status pendente, mesmo sendo o último que chegou, pode ser de antes do
// débito: ausência de prova nunca vira prova de que a compra não aconteceu.
async function lerSituacoesDasEtiquetas(
  linhas: readonly LinhaDeCancelamento[],
  prazoRestante: number,
): Promise<SituacoesDasEtiquetas> {
  if (prazoRestante <= 0) return new Map();
  const etiquetasPorPedido = new Map<string, string>();
  for (const linha of linhas) {
    const bruto = linha.marketplace_orders;
    const pedido = Array.isArray(bruto) ? bruto[0] : bruto;
    const etiqueta = pedido?.shipping_label_id?.trim();
    if (pedido && etiqueta) etiquetasPorPedido.set(pedido.id, etiqueta);
  }
  if (etiquetasPorPedido.size === 0) return new Map();

  try {
    const { data, error, count } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .from("order_shipping_events")
          .select("order_id, event_type, payload", { count: "exact" })
          .in("order_id", [...etiquetasPorPedido.keys()])
          .in("event_type", ["rastreio_consultado", "etiqueta_gerada"]),
      ),
      prazoRestante,
      erroDeConsultaSemResposta,
    );
    if (error) throw error;

    const eventos = data ?? [];
    const historicoCompleto = count === eventos.length;
    const situacoes = new Map<string, SituacaoDaEtiqueta>();
    for (const { order_id, event_type, payload } of eventos) {
      const etiqueta = etiquetasPorPedido.get(order_id);
      if (
        !etiqueta ||
        !payload ||
        typeof payload !== "object" ||
        Array.isArray(payload) ||
        payload.label_id !== etiqueta
      )
        continue;

      if (event_type === "rastreio_consultado") {
        const status =
          typeof payload.status_etiqueta === "string"
            ? payload.status_etiqueta.trim().toLowerCase()
            : "";
        if (statusDaEtiquetaCancelada(status)) {
          situacoes.set(order_id, "cancelada");
        } else if (
          (status === "posted" || status === "delivered") &&
          situacoes.get(order_id) !== "cancelada"
        ) {
          situacoes.set(order_id, "postada");
        }
      } else if (
        historicoCompleto &&
        event_type === "etiqueta_gerada" &&
        !situacoes.has(order_id)
      ) {
        situacoes.set(order_id, "confirmada");
      }
    }
    return situacoes;
  } catch (erro) {
    console.error(
      "[useAvisosDoLojista] Historico de envio indisponivel:",
      erro,
    );
    // Sem histórico, mantemos a incerteza. A URL ainda pode provar a compra.
    return new Map();
  }
}

interface LeituraDeProdutos {
  produtos: ProdutoComEstoque[];
  /** Havia mais produtos acabando que o teto de seguranca: NAO viu tudo. */
  truncou: boolean;
}

async function buscarProdutosComEstoqueBaixo(
  carregar: (
    pagina?: number,
    tamanho?: number,
    filtros?: Record<string, unknown>,
  ) => Promise<{ products: Product[]; total: number } | null>,
): Promise<LeituraDeProdutos> {
  // Por id: o mesmo produto em duas paginas (cadastro mexido no meio da
  // leitura, ou empate de data na fronteira) conta uma vez so, senao a conta
  // fecha com um produto faltando e a tela nao avisa.
  const unicos = new Map<string, Product>();
  let total = 0;
  const maximoDePaginas = Math.ceil(
    TETO_DE_SEGURANCA_DE_PRODUTOS / TAMANHO_DA_PAGINA_DE_PRODUTOS,
  );

  // Pagina por pagina (o `loadProducts` aborta a consulta anterior, entao
  // nada de paralelo) ate cobrir o total do servidor ou bater o teto.
  for (let pagina = 0; pagina < maximoDePaginas; pagina++) {
    // Prazo POR PAGINA: o estoque le ate 10 paginas em serie, entao um prazo
    // so para a fonte inteira cortaria uma leitura que esta andando, so lenta.
    const resultado = await comPrazoDaFonte(
      carregar(pagina, TAMANHO_DA_PAGINA_DE_PRODUTOS, {
        silent: true,
        // So os ativos com estoque baixo: a conta e a do servidor, igual a
        // `precisaDeReposicao`. O `.filter` abaixo e `montarAvisos` continuam
        // conferindo (a copia de offline do `loadProducts` nao e filtrada).
        stock: "low",
        status: "active",
      }),
    );

    // `loadProducts` engole o erro e devolve `null`. `null` NAO e "zero
    // produtos", e "nao sei" — tratar como lista vazia esconderia a falha e a
    // tela diria "nenhum produto acabando" sem ter olhado. Vale para qualquer
    // pagina: com uma do meio faltando a lista nao esta completa.
    if (!resultado) throw new Error("nao consegui listar os produtos");

    for (const produto of resultado.products) unicos.set(produto.id, produto);
    total = resultado.total;
    if (unicos.size >= total) break;
    // Pagina vazia sem ter chegado ao total: o servidor se contradiz. Parar
    // aqui como "falha" evita um laco e nao finge que a lista esta completa.
    if (resultado.products.length === 0) {
      throw new Error("paginas de produtos incompletas");
    }
  }

  const produtos = [...unicos.values()]
    // Produto desativado nao esta a venda: avisar que ele "esta acabando"
    // e alarme falso sobre uma decisao que o lojista ja tomou.
    .filter((produto) => produto.isActive)
    .map((produto) => ({
      id: produto.id,
      name: produto.name,
      // `stock` ja e o estoque efetivo (soma das variantes ativas quando
      // existem) porque veio do `mapProductFromDB` — a mesma conta do KPI.
      stock: produto.stock,
      estoqueMinimo: produto.estoqueMinimo ?? null,
      created_at: produto.createdAt,
    }));

  // A comparacao e com os produtos LIDOS (unicos), nao com a lista filtrada: o
  // `.filter` acima e decisao nossa, o teto e limite da leitura.
  return { produtos, truncou: total > unicos.size };
}

/**
 * Junta as fontes de aviso do lojista numa lista so (a quinta,
 * devolucao, entrou com o plano 2026-09-26; a sexta, cancelamento do cliente,
 * e a setima, pedido de privacidade, e a oitava, recebimento por marcar, em
 * 14/10/2026; a nona, pagamento que chegou depois do cancelamento, em
 * 29/11/2026; a decima, desistencias por contato). As pendencias sem prazo
 * de validade (reembolso parado, devolucao a fazer, produto por voltar e
 * dinheiro de pedido cancelado) vem de `@/lib/pendencias-do-painel`.
 *
 * Falha parcial nao derruba a tela: as consultas correm em
 * `Promise.allSettled`, e a que cair entra em `fontesComFalha` enquanto as
 * outras seguem. Tela em branco por causa de uma consulta e pior que tela
 * incompleta e honesta.
 */
export function useAvisosDoLojista(): AvisosDoLojista {
  const { loadProducts } = useProducts({ autoFetch: false });

  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [fontesComFalha, setFontesComFalha] = useState<TipoDeAviso[]>([]);
  const [listasCortadas, setListasCortadas] = useState<TipoDeAviso[]>([]);
  const [carregando, setCarregando] = useState(true);

  const ativoRef = useRef(true);
  // Numero da rodada. Sem ele, quem termina por ultimo vence — e o
  // `loadProducts` garante que a rodada VELHA termine por ultimo e mal: ele
  // aborta a consulta anterior e devolve `null` para ela, que aqui vira
  // "falha da fonte estoque". Resultado sem o token: o lojista toca duas
  // vezes em atualizar (ou o StrictMode monta duas vezes em desenvolvimento)
  // e a tela acende "nao consegui conferir produtos" com a rede saudavel.
  const rodadaRef = useRef(0);
  const cancelamentosDaAvaliacaoRef = useRef(new Set<() => void>());

  const buscar = useCallback(async () => {
    const rodada = ++rodadaRef.current;
    const rodadaContinua = () =>
      ativoRef.current && rodada === rodadaRef.current;
    setCarregando(true);

    const [
      rPedidos,
      rPerguntas,
      rAvaliacoes,
      rProdutos,
      rDevolucoes,
      rDesistencias,
      rCancelamentos,
      rPrivacidade,
      rRecebimentos,
      rPagosDepois,
      rReembolsosParados,
      rDevolucoesAFazer,
      rProdutosParaVoltar,
      rDinheiroADevolver,
    ] = await Promise.allSettled([
      comPrazoDaFonte(buscarPedidosPendentes()),
      comPrazoDaFonte(buscarPerguntasPendentes()),
      buscarAvaliacoesSemResposta(
        rodadaContinua,
        cancelamentosDaAvaliacaoRef.current,
      ),
      // O prazo do estoque e por pagina (dentro da funcao).
      buscarProdutosComEstoqueBaixo(
        loadProducts as unknown as Parameters<
          typeof buscarProdutosComEstoqueBaixo
        >[0],
      ),
      comPrazoDaFonte(buscarDevolucoesSolicitadas()),
      comPrazoDaFonte(contarDesistenciasDoPainel()),
      buscarCancelamentosDoCliente(),
      comPrazoDaFonte(buscarPedidosDePrivacidadeAbertos()),
      comPrazoDaFonte(buscarRecebimentosPorMarcar()),
      // O PIX pago depois que a varredura cancelou o pedido nao deixa historico
      // com autor: a fonte de cancelamentos acima nunca o ve.
      comPrazoDaFonte(buscarPagosDepoisDoCancelamento()),
      comPrazoDaFonte(buscarAvisosDeReembolsosParados()),
      comPrazoDaFonte(buscarAvisosDeDevolucoesAFazer()),
      comPrazoDaFonte(buscarAvisosDeProdutosParaVoltar()),
      comPrazoDaFonte(buscarAvisosDeDinheiroADevolver()),
    ]);

    // Componente desmontado, ou rodada atropelada por outra mais nova: em
    // ambos os casos esta resposta nao tem mais tela para ir.
    if (!rodadaContinua()) return;

    const falhas: TipoDeAviso[] = [];

    const pedidos =
      rPedidos.status === "fulfilled" ? rPedidos.value.pedidos : [];
    if (rPedidos.status === "rejected") falhas.push("pedido");

    const perguntasPendentes =
      rPerguntas.status === "fulfilled" ? rPerguntas.value : 0;
    if (rPerguntas.status === "rejected") falhas.push("pergunta");

    const devolucoesSolicitadas =
      rDevolucoes.status === "fulfilled" ? rDevolucoes.value : 0;
    if (rDevolucoes.status === "rejected") falhas.push("devolucao");

    const desistenciasPorConferir =
      rDesistencias.status === "fulfilled" ? rDesistencias.value : 0;
    if (rDesistencias.status === "rejected") falhas.push("desistencia");

    const cancelamentosDoCliente =
      rCancelamentos.status === "fulfilled"
        ? rCancelamentos.value.cancelamentos
        : [];
    if (rCancelamentos.status === "rejected") falhas.push("cancelamento");

    const pedidosDePrivacidadeAbertos =
      rPrivacidade.status === "fulfilled" ? rPrivacidade.value : 0;
    if (rPrivacidade.status === "rejected") falhas.push("privacidade");
    const recebimentosPorMarcar =
      rRecebimentos.status === "fulfilled"
        ? rRecebimentos.value.recebimentos
        : [];
    if (rRecebimentos.status === "rejected") falhas.push("recebimento");
    const pagosDepoisDoCancelamento =
      rPagosDepois.status === "fulfilled" ? rPagosDepois.value.pedidos : [];
    if (rPagosDepois.status === "rejected") falhas.push("pago_depois");

    const cortadas: TipoDeAviso[] = [];
    // Mais pedidos esperando que o teto: a lista traz os mais antigos, e os
    // mais novos ficaram fora da leitura.
    if (rPedidos.status === "fulfilled" && rPedidos.value.truncou) {
      cortadas.push("pedido");
    }
    // Mais cancelamentos na janela de 24 h que o teto: a lista traz os mais
    // novos, e o que ficou de fora pode ser um pedido pago a devolver.
    if (rCancelamentos.status === "fulfilled" && rCancelamentos.value.truncou) {
      cortadas.push("cancelamento");
    }
    // Mais pagamentos por marcar que o teto: a lista traz os mais recentes e a
    // tela precisa dizer isso (o sino conta todos).
    if (rRecebimentos.status === "fulfilled" && rRecebimentos.value.truncou) {
      cortadas.push("recebimento");
    }
    // Mais pagamentos a devolver que o teto: a lista traz os mais antigos.
    if (rPagosDepois.status === "fulfilled" && rPagosDepois.value.truncou) {
      cortadas.push("pago_depois");
    }

    const avaliacoes =
      rAvaliacoes.status === "fulfilled" ? rAvaliacoes.value.avaliacoes : [];
    if (rAvaliacoes.status === "rejected") falhas.push("avaliacao");
    // Lista cortada nao e falha (a rede respondeu): e aviso a parte, sem o
    // botao de atualizar, porque atualizar traria as mesmas.
    if (rAvaliacoes.status === "fulfilled" && rAvaliacoes.value.truncou) {
      cortadas.push("avaliacao");
    }

    const leituraDeProdutos =
      rProdutos.status === "fulfilled" ? rProdutos.value : null;
    const produtos = leituraDeProdutos?.produtos ?? [];
    if (rProdutos.status === "rejected") falhas.push("estoque");
    // Passou do teto de seguranca: a lista que veio e verdadeira, mas
    // incompleta, e a tela precisa dizer isso em vez de "tudo em dia".
    if (leituraDeProdutos?.truncou) cortadas.push("estoque");

    for (const [fonte, tipo] of [
      [rReembolsosParados, "devolucao"],
      [rDevolucoesAFazer, "devolucao"],
      [rProdutosParaVoltar, "devolucao"],
      [rDinheiroADevolver, "pago_depois"],
    ] as const) {
      if (fonte.status === "rejected") falhas.push(tipo);
      else if (fonte.value.truncou) cortadas.push(tipo);
    }
    // O mesmo pedido nao ganha dois cartoes: o cancelamento recente que ja
    // manda confirmar a volta cobre o "produto por voltar"; o dinheiro
    // pendente cobre o cancelamento que so falava do dinheiro (o que fala de
    // etiqueta fica).
    // (O cancelamento de um pedido "pago depois" nao vira cartao em
    // `montarAvisos`, entao nao cobre nada.)
    const comPagoDepois = new Set(pagosDepoisDoCancelamento.map((p) => p.id));
    const jaPedemAVolta = new Set(
      cancelamentosDoCliente
        .filter(
          (c) =>
            !comPagoDepois.has(c.order_id) &&
            ["ja_saiu", "ja_saiu_sem_pagamento", "retirada_pronta"].includes(
              c.situacao,
            ),
        )
        .map((c) => c.order_id),
    );
    const dinheiro =
      rDinheiroADevolver.status === "fulfilled"
        ? rDinheiroADevolver.value.avisos
        : [];
    const comDinheiroPendente = new Set(dinheiro.map((a) => a.pedidoId));
    const pendencias: Aviso[] = [
      ...(rReembolsosParados.status === "fulfilled"
        ? rReembolsosParados.value.avisos
        : []),
      ...(rDevolucoesAFazer.status === "fulfilled"
        ? rDevolucoesAFazer.value.avisos
        : []),
      ...(rProdutosParaVoltar.status === "fulfilled"
        ? rProdutosParaVoltar.value.avisos.filter(
            (a) => !jaPedemAVolta.has(a.pedidoId),
          )
        : []),
      ...dinheiro,
    ];

    setAvisos(
      montarAvisos({
        pedidos,
        perguntasPendentes,
        avaliacoes,
        produtos,
        devolucoesSolicitadas,
        desistenciasPorConferir,
        cancelamentosDoCliente: cancelamentosDoCliente.filter(
          (c) =>
            !comDinheiroPendente.has(c.order_id) ||
            c.etiquetaPaga ||
            c.etiquetaAConferir,
        ),
        outros: pendencias,
        pedidosDePrivacidadeAbertos,
        recebimentosPorMarcar,
        pagosDepoisDoCancelamento,
      }),
    );
    // Duas leituras da mesma fonte caidas contam (e se chamam) uma vez so.
    setFontesComFalha([...new Set(falhas)]);
    setListasCortadas([...new Set(cortadas)]);
    setCarregando(false);
  }, [loadProducts]);

  useEffect(() => {
    ativoRef.current = true;
    const cancelamentos = cancelamentosDaAvaliacaoRef.current;
    void buscar();
    // A tela fica aberta no balcão: relê quando a aba volta a ficar visível,
    // quando a janela recupera o foco e quando o prazo de devolução muda. Sem
    // canal em tempo real próprio — a `rodadaRef` já descarta a rodada
    // atropelada.
    let ultimoVisivelEm = 0;
    const reler = () => {
      void buscar();
    };
    const aoMudarAVisibilidade = () => {
      if (document.visibilityState === "visible") {
        ultimoVisivelEm = Date.now();
        reler();
      }
    };
    const aoFocar = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - ultimoVisivelEm >= 250
      ) {
        reler();
      }
    };
    document.addEventListener("visibilitychange", aoMudarAVisibilidade);
    window.addEventListener("focus", aoFocar);
    window.addEventListener("admin:recontar-avisos", reler);
    // O sino da barra mudou de numero (chegou pedido, pergunta...): a lista
    // relê, senao ela diz "Tudo em dia" com a bolinha acesa.
    window.addEventListener("admin:sino-mudou", reler);
    return () => {
      ativoRef.current = false;
      for (const cancelar of cancelamentos) cancelar();
      cancelamentos.clear();
      document.removeEventListener("visibilitychange", aoMudarAVisibilidade);
      window.removeEventListener("focus", aoFocar);
      window.removeEventListener("admin:recontar-avisos", reler);
      window.removeEventListener("admin:sino-mudou", reler);
    };
  }, [buscar]);

  const recarregar = useCallback(() => {
    void buscar();
  }, [buscar]);

  return {
    avisos,
    quantidadeNoCracha: avisos.filter((aviso) => aviso.contaNoCracha).length,
    carregando,
    fontesComFalha,
    listasCortadas,
    recarregar,
  };
}
