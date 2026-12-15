import { PRAZO_DE_RESPOSTA_EM_DIAS } from "@/config/textos-de-privacidade";
import { LIMIAR_PADRAO_DE_ESTOQUE } from "@/lib/limiar-de-estoque";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { formatCurrency } from "@/lib/utils";
import {
  prazoParaAceitarConta,
  prazoParaAceitarVisitante,
} from "@/lib/vagas-de-visitante";
import type { Order, View } from "@/types";
import type { AvaliacaoCitada } from "./chegada-por-aviso";

export { LIMIAR_PADRAO_DE_ESTOQUE };

export type TipoDeAviso =
  | "pedido"
  | "cancelamento"
  | "pago_depois"
  | "devolucao"
  | "desistencia"
  | "privacidade"
  | "recebimento"
  | "pergunta"
  | "avaliacao"
  | "estoque";

export interface Aviso {
  id: string;
  tipo: TipoDeAviso;
  titulo: string;
  detalhe: string;
  quando: string;
  destino: {
    view: View;
    id?: string;
    /** A tela guarda filtro/busca/página: ao chegar por este aviso, zera. */
    limparFiltros?: true;
    /**
     * Depois de zerar, a tela Avaliações abre só com as "Sem resposta" (a
     * avaliação que o aviso cita está publicada e espera a resposta da loja).
     */
    soSemResposta?: true;
    /**
     * Depois de zerar, a tela Avaliações abre só com a fila "Em moderação"
     * (a avaliação que o aviso cita ainda não está publicada).
     */
    soEmModeracao?: true;
    /**
     * A tela Devoluções abre só em "Solicitadas": o aviso conta só essas, e a
     * lista nasce em "Todas" (as concluídas, mais novas, vêm na frente).
     */
    soSolicitadas?: true;
    /** A avaliação deste aviso: a tela Avaliações vai à página dela e a destaca. */
    avaliacaoCitada?: AvaliacaoCitada;
    /**
     * O botão que resolve não está na ficha: Pedidos abre no painel de
     * cancelados, com o pedido `id` em destaque.
     */
    noPainelDeCancelados?: true;
  };
  contaNoCracha: boolean;
}

export interface PedidoPendente {
  id: string;
  customer_name: string | null;
  total: number | null;
  created_at: string;
  /**
   * lote-792: o que diz se o banco cancela o pedido sozinho sem aceite (sem
   * pagamento pelo app nem marcado: visitante em 72 h, conta em 7 dias).
   * Ausentes (leitura sem as colunas): o aviso não inventa prazo.
   */
  user_id?: string | null;
  payment_method?: string | null;
  status?: string | null;
  payment_status?: string | null;
  gateway_payment_id?: string | null;
}

/** O prazo de aceite só para o pedido que o banco de fato cancela. */
function prazoDeAceite(pedido: PedidoPendente): string | null {
  // `undefined` é "não li a coluna", diferente de NULL (visitante).
  if (pedido.user_id === undefined || !pedido.status) return null;
  const dados = {
    userId: pedido.user_id ?? undefined,
    status: pedido.status as Order["status"],
    paymentMethod: (pedido.payment_method ?? null) as Order["paymentMethod"],
    paymentStatus: (pedido.payment_status ?? null) as Order["paymentStatus"],
    gatewayPaymentId: pedido.gateway_payment_id ?? null,
    createdAt: pedido.created_at,
  };
  return prazoParaAceitarVisitante(dados) ?? prazoParaAceitarConta(dados);
}

/**
 * Um pedido que o CLIENTE cancelou (14/10/2026): depois de pagar online ou
 * na entrega/retirada, ou sem pagamento quando o produto ainda nao saiu.
 * Uma linha por EVENTO de cancelamento (`id` e o da linha
 * do historico do pedido), nao por pedido: quem reativou e cancelou de novo
 * gerou outro evento.
 *
 * `situacao` e o que o lojista precisa saber sobre o dinheiro, e cada valor
 * tem a sua frase — nenhuma promete o que o banco nao faz:
 *   - reembolso_automatico: pago e nao enviado, o banco abriu a devolucao e a
 *     rotina de 10 minutos a faz sozinha;
 *   - ja_saiu: o produto ja estava na rua; o reembolso e do lojista, depois
 *     que o produto voltar;
 *   - ja_saiu_sem_pagamento: pedido a pagar na entrega que ja tinha saido
 *     quando a cliente cancelou; nao ha dinheiro online, mas o entregador esta
 *     com a mercadoria e o estoque so volta ao tocar em "O produto voltou";
 *   - retirada_pronta: retirada na loja que ja estava "Pronto para retirar"
 *     (gravada como `shipping`): o produto NUNCA saiu da loja, nao ha
 *     transporte. O banco trata como "ja saiu" (nao repoe o estoque nem abre o
 *     reembolso), entao o passo "O produto voltou" continua sendo da loja;
 *   - pago_depois: o pagamento entrou DEPOIS do cancelamento;
 *   - devolucao_combinada: pagamento recebido na entrega/retirada, sem
 *     devolucao pelo app; se o produto ainda nao voltou, `devolucaoCombinada`
 *     complementa a orientacao de transporte ou retirada;
 *   - sem_pagamento_online: nao havia pagamento online (dinheiro/cartao na
 *     entrega ou na retirada) e o produto nao tinha saido — nao ha dinheiro
 *     para devolver; o aviso existe para a loja NAO separar nem enviar uma
 *     mercadoria cancelada.
 */
export type SituacaoDoCancelamento =
  | "reembolso_automatico"
  | "ja_saiu"
  | "ja_saiu_sem_pagamento"
  | "retirada_pronta"
  | "pago_depois"
  | "devolucao_combinada"
  | "sem_pagamento_online"
  | "so_etiqueta_pendente";

export interface CancelamentoDoCliente {
  id: string;
  order_id: string;
  customer_name: string | null;
  total: number | null;
  created_at: string;
  situacao: SituacaoDoCancelamento;
  /** Combinar a devolucao ainda e necessario, alem de conferir o produto. */
  devolucaoCombinada?: true;
  /**
   * 27/11/2026: o pedido ja tinha etiqueta paga no Melhor Envio e o produto
   * nao saiu pelo que o app sabe. Cancelar o pedido NAO cancela a etiqueta: o
   * aviso manda a loja cancela-la (ou falar com a cliente, se ja postou).
   */
  etiquetaPaga?: true;
  /** Há uma etiqueta vinculada, mas não foi possível confirmar a compra. */
  etiquetaAConferir?: true;
}

/** Quanto tempo depois do cancelamento o aviso segue na tela (e no push). */
export const JANELA_DE_CANCELAMENTO_HORAS = 24;

/** O pedido embutido na linha do historico, so com o que a regra le. */
interface PedidoDoCancelamento {
  id: string;
  user_id: string | null;
  customer_name: string | null;
  total: number | null;
  payment_status: string | null;
  status: string | null;
  cancelled_after_shipping: boolean | null;
  /**
   * Quando a lojista tocou em "O produto voltou" (`returned_to_seller_at`).
   * Opcional: ausente = lido sem o campo, tratado como "ainda nao voltou".
   */
  returned_to_seller_at?: string | null;
  /**
   * `customer_data->>pickup_address`: o retrato do endereco da loja gravado so'
   * no pedido de RETIRADA NA LOJA (a mesma regra de
   * `enderecoDeRetiradaDoCustomerData`). Opcional: ausente/vazio = entrega.
   */
  pickup_address?: string | null;
  /**
   * Vínculo com a etiqueta no Melhor Envio. Existe antes da compra.
   */
  shipping_label_id?: string | null;
  shipping_label_url?: string | null;
}

/** A linha de `marketplace_order_history` como a consulta da tela a devolve. */
export interface LinhaDeCancelamento {
  id: string;
  order_id: string;
  old_status: string | null;
  created_by: string | null;
  created_at: string;
  marketplace_orders: PedidoDoCancelamento | PedidoDoCancelamento[] | null;
}

export type SituacaoDaEtiqueta = "confirmada" | "cancelada" | "postada";
export type SituacoesDasEtiquetas = ReadonlyMap<string, SituacaoDaEtiqueta>;

// `estornado` entra na leitura (o cancelamento foi do cliente), mas o aviso so
// fica se ainda faltar algo: ver `selecionarCancelamentosDoCliente`.
const PAGAMENTO_QUE_ENTROU = [
  "pago",
  "pago_apos_expirar",
  "estornado",
  "recebido_na_entrega",
];

function ehRetirada(pedido: PedidoDoCancelamento): boolean {
  return (
    typeof pedido.pickup_address === "string" &&
    pedido.pickup_address.trim() !== ""
  );
}

/**
 * Das linhas de cancelamento do historico, fica so o que o CLIENTE cancelou:
 * o autor da linha e o proprio dono do pedido, nao e admin (`admins`: os ids
 * com papel admin entre os autores), nao e re-cancelamento, o pedido segue
 * cancelado e o pagamento entrou — OU o pedido nao tinha pagamento online
 * (`payment_status` nulo ou vazio: dinheiro/cartao na entrega ou retirada, o
 * mesmo "sem cobranca online" de `pedidos-para-preparar`) e o produto ainda
 * não tinha saído ou resta conferir a etiqueta. Pedido com PIX/cartao online
 * ainda nao pago (`aguardando`,
 * `expirado`, `recusado`) continua de fora: ele nunca entrou em "para
 * preparar", entao ninguem na loja esta separando nada.
 *
 * A seleção do cliente que cancelou segue a regra do push da rotina de
 * 10 minutos. O sino também confere a situação da etiqueta no histórico.
 *
 * A orientação sobre o produto ou o dinheiro some quando já estiver resolvida.
 * O retorno do produto não prova que a etiqueta foi usada: se ainda falta
 * conferir a etiqueta, o aviso fica só com essa orientação.
 * Para pagamento recebido na entrega, o retorno do produto nao resolve a
 * devolucao do dinheiro: o aviso continua, mas sem pedir outro clique.
 * (O push da rotina de 10 minutos nao precisa disto: sai na hora do cancelamento.)
 *
 * Autor ausente de `admins` conta como nao-admin: so admin tem papel para
 * cancelar pedido de OUTRA pessoa, e o dono so cancela o que e dele.
 *
 * `situacoesDasEtiquetas`: situação da etiqueta atual, por id de pedido.
 * Cancelamento ou postagem da etiqueta no Melhor Envio encerram o aviso da etiqueta,
 * mesmo se ainda houver link de impressão.
 */
export function selecionarCancelamentosDoCliente(
  linhas: readonly LinhaDeCancelamento[],
  admins: ReadonlySet<string>,
  situacoesDasEtiquetas: SituacoesDasEtiquetas = new Map(),
): CancelamentoDoCliente[] {
  const escolhidos: CancelamentoDoCliente[] = [];
  for (const linha of linhas) {
    const bruto = linha.marketplace_orders;
    const pedido = Array.isArray(bruto) ? bruto[0] : bruto;
    if (!pedido || !linha.created_by) continue;
    if (linha.old_status === "cancelled") continue;
    if (linha.created_by !== pedido.user_id) continue;
    if (admins.has(linha.created_by)) continue;
    if (pedido.status !== "cancelled") continue;
    const jaSaiu =
      linha.old_status === "shipping" ||
      pedido.cancelled_after_shipping === true;
    // `!payment_status` pega nulo E vazio, os dois "sem cobranca online".
    const pagamento = pedido.payment_status;
    if (pagamento && !PAGAMENTO_QUE_ENTROU.includes(pagamento)) continue;
    const recebidoNaEntrega = pagamento === "recebido_na_entrega";
    const retornoConfirmado = jaSaiu && !!pedido.returned_to_seller_at;
    // "Enviado" no painel não prova que o pacote usou o Melhor Envio.
    const situacaoDaEtiqueta = situacoesDasEtiquetas.get(pedido.id);
    const temEtiquetaParaVerificar =
      !!pedido.shipping_label_id?.trim() &&
      situacaoDaEtiqueta !== "cancelada" &&
      situacaoDaEtiqueta !== "postada";
    const etiquetaPaga =
      temEtiquetaParaVerificar &&
      !jaSaiu &&
      (situacaoDaEtiqueta === "confirmada" ||
        !!pedido.shipping_label_url?.trim());
    const etiquetaAConferir = temEtiquetaParaVerificar && !etiquetaPaga;
    const semPagamentoNaEntregaQueJaSaiu =
      jaSaiu && !pagamento && !ehRetirada(pedido) && !retornoConfirmado;
    // Confirmar o retorno do produto não confirma a devolução paga na mão.
    const soEtiquetaPendente = jaSaiu
      ? (!pagamento && !semPagamentoNaEntregaQueJaSaiu) ||
        (retornoConfirmado && !recebidoNaEntrega)
      : pagamento === "estornado";
    if (soEtiquetaPendente && !temEtiquetaParaVerificar) continue;
    escolhidos.push({
      id: linha.id,
      order_id: linha.order_id,
      customer_name: pedido.customer_name,
      total: pedido.total,
      created_at: linha.created_at,
      situacao: soEtiquetaPendente
        ? "so_etiqueta_pendente"
        : semPagamentoNaEntregaQueJaSaiu
          ? "ja_saiu_sem_pagamento"
          : !pagamento
            ? "sem_pagamento_online"
            : jaSaiu && !retornoConfirmado
              ? ehRetirada(pedido)
                ? "retirada_pronta"
                : "ja_saiu"
              : recebidoNaEntrega
                ? "devolucao_combinada"
                : pagamento === "pago_apos_expirar"
                  ? "pago_depois"
                  : "reembolso_automatico",
      ...(recebidoNaEntrega && jaSaiu && !retornoConfirmado
        ? { devolucaoCombinada: true }
        : {}),
      ...(etiquetaPaga ? { etiquetaPaga: true } : {}),
      ...(etiquetaAConferir ? { etiquetaAConferir: true } : {}),
    });
  }
  return escolhidos;
}

const DEVOLUCAO_COMBINADA = "devolução combinada com a cliente";
// Mesma frase do push (`FRASE_DA_ETIQUETA_PAGA` em
// supabase/functions/_shared/aviso-de-cancelamento-do-cliente.ts).
const FRASE_DA_ETIQUETA_PAGA =
  "Esse pedido já tinha etiqueta de envio: se ainda não postou, cancele a etiqueta no Melhor Envio para recuperar o valor; se já postou, fale com a cliente.";
const FRASE_DA_ETIQUETA_A_CONFERIR =
  "Confira no Melhor Envio se a etiqueta deste pedido foi paga. Se foi, cancele para recuperar o valor.";
const CONFIRMAR_RETORNO_DA_RETIRADA =
  'pago, o produto não saiu da loja: toque em "O produto voltou" para repor o estoque';
const FRASE_DO_DINHEIRO: Record<
  Exclude<
    SituacaoDoCancelamento,
    "sem_pagamento_online" | "ja_saiu_sem_pagamento" | "so_etiqueta_pendente"
  >,
  string
> = {
  reembolso_automatico: "pago, o reembolso é automático",
  ja_saiu: "pago, o produto já saiu: avise o transporte",
  retirada_pronta: `${CONFIRMAR_RETORNO_DA_RETIRADA} e liberar a devolução do dinheiro`,
  devolucao_combinada: DEVOLUCAO_COMBINADA,
  pago_depois: "pago depois do cancelamento: confira o pedido",
};

/**
 * Pedido entregue, pago na entrega, sem recebimento marcado (ver
 * `@/lib/recebimentos-por-marcar`). `updated_at` e a data da entrega.
 */
export interface RecebimentoPorMarcar {
  id: string;
  customer_name: string | null;
  total: number | null;
  updated_at: string;
}

/**
 * Pedido cancelado cujo pagamento chegou depois (`pago_apos_expirar`), ver
 * `@/lib/pagos-depois-do-cancelamento`. `paid_at` é quando o pagamento entrou.
 * `detalhe` e `pede_acao` chegam prontos da leitura (`@/lib/aviso-do-pago-depois`,
 * a régua da lista "Devolver ao cliente"): este módulo vai no pacote da
 * vitrine, e o texto e a régua do painel não pesam no JS da cliente.
 */
export interface PagoDepoisDoCancelamento {
  id: string;
  customer_name: string | null;
  total: number | null;
  paid_at: string | null;
  updated_at: string;
  /** O que falta devolver, ou o que está em andamento — nunca o total cru. */
  detalhe: string;
  /** Pede um ato agora (`pagoDepoisPedeAcao`): conta no crachá. */
  pede_acao: boolean;
}

export interface AvaliacaoSemResposta {
  id: string;
  product_id: string;
  nomeDoProduto: string | null;
  rating: number;
  created_at: string;
  /**
   * `pendente` = ainda nao publicada (espera o Aprovar da loja). Opcional:
   * ausente = lida sem o campo, tratada como ja publicada.
   */
  status?: string | null;
}

export interface ProdutoComEstoque {
  id: string;
  name: string;
  stock: number;
  estoqueMinimo: number | null;
  created_at: string;
}

export interface EntradaDeAvisos {
  pedidos: PedidoPendente[];
  perguntasPendentes: number;
  avaliacoes: AvaliacaoSemResposta[];
  produtos: ProdutoComEstoque[];
  /**
   * Pedidos de devolução/troca esperando a resposta da loja (status
   * `solicitada`). Opcional: ausente = a fonte não entrou nesta rodada.
   */
  devolucoesSolicitadas?: number;
  desistenciasPorConferir?: number;
  /**
   * Pedidos que o cliente cancelou depois de pagar, na janela do sino (36 h) (ja
   * filtrados por `selecionarCancelamentosDoCliente`). Opcional: ausente = a
   * fonte nao entrou nesta rodada.
   */
  cancelamentosDoCliente?: CancelamentoDoCliente[];
  /**
   * Pedidos de privacidade (exclusão de conta ou correção de e-mail) que a cliente
   * abriu e a loja ainda não respondeu (20261238000000). A loja tem prazo de 15 dias
   * para responder (LGPD). Opcional: ausente = a fonte não entrou nesta rodada.
   */
  pedidosDePrivacidadeAbertos?: number;
  /**
   * Pedidos entregues, pagos na entrega, sem recebimento marcado, dentro do
   * prazo de devolucao da loja (90 por padrao). Opcional: ausente = a fonte
   * nao entrou nesta rodada.
   */
  recebimentosPorMarcar?: RecebimentoPorMarcar[];
  /**
   * Pedidos cancelados cujo pagamento chegou depois, ainda sem devolução
   * (`pago_apos_expirar`). Opcional: ausente = a fonte nao entrou nesta rodada.
   */
  pagosDepoisDoCancelamento?: PagoDepoisDoCancelamento[];
  /** Avisos já montados pelo painel (`@/lib/pendencias-do-painel`): aqui só
   * entram na ordem de urgência, para o texto não ir no pacote da vitrine. */
  outros?: Aviso[];
}

/**
 * `?? LIMIAR_PADRAO_DE_ESTOQUE`, nunca `||`: um produto com `estoque_minimo`
 * ZERO significa avisar só quando o estoque chegar a zero (`estoque <= 0`,
 * como no rótulo "Avisar quando o estoque chegar a"), e `|| 5` transformaria
 * essa escolha em 5.
 */
export function precisaDeReposicao(
  estoque: number,
  estoqueMinimo: number | null,
): boolean {
  return estoque <= (estoqueMinimo ?? LIMIAR_PADRAO_DE_ESTOQUE);
}

// Devolução logo depois de pedido: a resposta da loja tem prazo legal
// correndo (CDC art. 26 §2º I — a reclamação suspende o prazo até a resposta).
const ORDEM_DE_URGENCIA: TipoDeAviso[] = [
  "pedido",
  // Cancelamento logo depois do pedido: e o que impede o lojista de despachar
  // produto cujo dinheiro ja voltou.
  "cancelamento",
  // Dinheiro que entrou com o pedido ja cancelado: a cliente espera a devolucao.
  "pago_depois",
  "devolucao",
  "desistencia",
  // Pedido de privacidade tem prazo legal (15 dias) correndo, como a devolucao.
  "privacidade",
  // Marcar o recebimento destrava a cliente que quer devolver: logo depois da
  // devolucao, antes do que pode esperar.
  "recebimento",
  "pergunta",
  "avaliacao",
  "estoque",
];

function maisRecentePrimeiro(a: Aviso, b: Aviso): number {
  return b.quando.localeCompare(a.quando);
}

function formatarReais(valor: number | null): string {
  return formatCurrency(valor ?? 0);
}

export function montarAvisos(entrada: EntradaDeAvisos): Aviso[] {
  const avisos: Aviso[] = [...(entrada.outros ?? [])];

  for (const pedido of entrada.pedidos) {
    const prazo = prazoDeAceite(pedido);
    avisos.push({
      id: `pedido:${pedido.id}`,
      tipo: "pedido",
      titulo: `Pedido de ${(pedido.customer_name ?? "").trim() || "cliente"} esperando você`,
      detalhe: prazo
        ? `${formatarReais(pedido.total)} — aceite até ${prazo}`
        : formatarReais(pedido.total),
      quando: pedido.created_at,
      destino: { view: "admin-orders", id: pedido.id },
      contaNoCracha: true,
    });
  }

  // O mesmo pedido pode vir tambem pelo historico (a cliente cancelou e pagou
  // depois): fica so o aviso do pagamento, que conta no cracha e dura ate a
  // devolucao, em vez de dois avisos para o mesmo dinheiro.
  const pagosDepois = entrada.pagosDepoisDoCancelamento ?? [];
  const pedidosPagosDepois = new Set(pagosDepois.map((pedido) => pedido.id));

  for (const cancelamento of entrada.cancelamentosDoCliente ?? []) {
    if (pedidosPagosDepois.has(cancelamento.order_id)) continue;
    const nome = (cancelamento.customer_name ?? "").trim() || "Cliente";
    const numero = numeroDoPedido(cancelamento.order_id);
    const soEtiquetaPendente = cancelamento.situacao === "so_etiqueta_pendente";
    const jaSaiuSemPagamento =
      cancelamento.situacao === "ja_saiu_sem_pagamento";
    const fraseDaEtiqueta = cancelamento.etiquetaAConferir
      ? FRASE_DA_ETIQUETA_A_CONFERIR
      : cancelamento.etiquetaPaga
        ? FRASE_DA_ETIQUETA_PAGA
        : null;
    const orientacaoBase =
      cancelamento.situacao === "sem_pagamento_online"
        ? "Não precisa separar nem enviar."
        : cancelamento.situacao === "ja_saiu_sem_pagamento"
          ? 'O produto já saiu para entrega: avise o transporte e toque em "O produto voltou" para repor o estoque.'
          : cancelamento.situacao === "so_etiqueta_pendente"
            ? (fraseDaEtiqueta ?? FRASE_DA_ETIQUETA_A_CONFERIR)
            : cancelamento.devolucaoCombinada
              ? `${cancelamento.situacao === "retirada_pronta" ? CONFIRMAR_RETORNO_DA_RETIRADA : FRASE_DO_DINHEIRO[cancelamento.situacao]}; ${DEVOLUCAO_COMBINADA}`
              : FRASE_DO_DINHEIRO[cancelamento.situacao];
    // A frase base de "sem pagamento" ja termina em ponto.
    const orientacao =
      fraseDaEtiqueta && !soEtiquetaPendente
        ? `${orientacaoBase.replace(/\.$/, "")}. ${fraseDaEtiqueta}`
        : orientacaoBase;
    avisos.push({
      id: `cancelamento:${cancelamento.id}`,
      tipo: "cancelamento",
      // Sem pagamento online nao ha "dinheiro" para falar: o recado e' um so,
      // e e' o que impede a loja de separar/enviar mercadoria cancelada.
      titulo:
        cancelamento.situacao === "sem_pagamento_online"
          ? `Pedido #${numero} cancelado pela cliente`
          : `${nome} cancelou o pedido #${numero}`,
      detalhe:
        cancelamento.situacao === "sem_pagamento_online" ||
        jaSaiuSemPagamento ||
        soEtiquetaPendente
          ? orientacao
          : `${formatarReais(cancelamento.total)} — ${orientacao}`,
      quando: cancelamento.created_at,
      destino: {
        view: "admin-orders",
        id: cancelamento.order_id,
        // Os dois avisos que mandam tocar em "O produto voltou".
        ...(jaSaiuSemPagamento || cancelamento.situacao === "retirada_pronta"
          ? { noPainelDeCancelados: true as const }
          : {}),
      },
      // O pedido que ja saiu (ou a retirada pronta) CONTA no cracha: o estoque
      // fica preso ate a lojista tocar em "O produto voltou" (tem "feito"
      // concreto que apaga a bolinha). Os demais seguem fora do cracha.
      contaNoCracha:
        jaSaiuSemPagamento ||
        cancelamento.situacao === "ja_saiu" ||
        cancelamento.situacao === "retirada_pronta",
    });
  }

  for (const pedido of pagosDepois) {
    // Sem nome, o titulo fica sem o "de ..." (como no recebimento).
    const nome = (pedido.customer_name ?? "").trim();
    avisos.push({
      id: `pago_depois:${pedido.id}`,
      tipo: "pago_depois",
      titulo: `Pedido #${numeroDoPedido(pedido.id)}${nome ? ` de ${nome}` : ""} pago depois de cancelado`,
      detalhe: pedido.detalhe,
      quando: pedido.paid_at ?? pedido.updated_at,
      destino: { view: "admin-orders", id: pedido.id },
      // CONTA no cracha quando pede um ato: devolver e o ato que faz o aviso
      // sumir (nada mais a devolver, o pedido sai da leitura). Devolucao so
      // em andamento nao conta: some sozinha quando termina.
      contaNoCracha: pedido.pede_acao,
    });
  }

  const devolucoes = entrada.devolucoesSolicitadas ?? 0;
  if (devolucoes > 0) {
    const uma = devolucoes === 1;
    avisos.push({
      id: "devolucao:solicitadas",
      tipo: "devolucao",
      titulo: uma
        ? "1 devolução esperando sua resposta"
        : `${devolucoes} devoluções esperando sua resposta`,
      detalhe: "Clientes pediram para devolver ou trocar produtos",
      quando: "",
      destino: { view: "admin-devolucoes", soSolicitadas: true },
      contaNoCracha: true,
    });
  }

  const desistencias = entrada.desistenciasPorConferir ?? 0;
  if (desistencias > 0) {
    avisos.push({
      id: "desistencia:a-conferir",
      tipo: "desistencia",
      titulo:
        desistencias === 1
          ? "1 desistência por contato a conferir"
          : `${desistencias} desistências por contato a conferir`,
      detalhe: "Pedidos de desistência de quem comprou sem conta",
      quando: "",
      destino: { view: "admin-devolucoes" },
      contaNoCracha: true,
    });
  }

  const privacidade = entrada.pedidosDePrivacidadeAbertos ?? 0;
  if (privacidade > 0) {
    const um = privacidade === 1;
    avisos.push({
      id: "privacidade:abertos",
      tipo: "privacidade",
      titulo: um
        ? "1 pedido de privacidade esperando resposta"
        : `${privacidade} pedidos de privacidade esperando resposta`,
      detalhe: `Exclusão de conta ou correção de e-mail. Abra Ajustes > Minha loja. Prazo: ${PRAZO_DE_RESPOSTA_EM_DIAS} dias`,
      quando: "",
      // A lista mora em Ajustes (seção "Pedidos de privacidade dos clientes").
      destino: { view: "admin-settings", id: "privacidade" },
      // Conta no cracha: tem "feito" (marcar o pedido como atendido) e prazo legal.
      contaNoCracha: true,
    });
  }

  for (const recebimento of entrada.recebimentosPorMarcar ?? []) {
    // Como os outros avisos de pedido, traz o nome da cliente; sem nome, o
    // titulo fica sem o "de ..." em vez de dizer "de cliente".
    const nome = (recebimento.customer_name ?? "").trim();
    avisos.push({
      id: `recebimento:${recebimento.id}`,
      tipo: "recebimento",
      titulo: `Pedido #${numeroDoPedido(recebimento.id)}${nome ? ` de ${nome}` : ""} finalizado: você já recebeu o pagamento?`,
      detalhe: `${formatarReais(recebimento.total)} — marque para a cliente poder pedir devolução`,
      quando: recebimento.updated_at,
      destino: { view: "admin-orders", id: recebimento.id },
      // CONTA no cracha, ao contrario do estoque e do cancelamento: marcar o
      // recebimento e o ato que faz o aviso sumir (e o que destrava a cliente
      // que quer devolver), e a janela do prazo de devolucao limita o que
      // fica parado.
      contaNoCracha: true,
    });
  }

  if (entrada.perguntasPendentes > 0) {
    const uma = entrada.perguntasPendentes === 1;
    avisos.push({
      id: "pergunta:pendentes",
      tipo: "pergunta",
      titulo: uma
        ? "1 pergunta esperando resposta"
        : `${entrada.perguntasPendentes} perguntas esperando resposta`,
      detalhe: "Clientes perguntaram sobre seus produtos",
      quando: "",
      destino: { view: "admin-qa", limparFiltros: true },
      contaNoCracha: true,
    });
  }

  for (const avaliacao of entrada.avaliacoes) {
    // Avaliacao `pendente` ainda nao esta no produto: o ato que falta e' o
    // Aprovar, nao a resposta. Responder nao a publica, entao o titulo diz
    // "aguardando aprovacao" e a tela abre ja em "Em moderacao". A ja
    // publicada abre em "Sem resposta": em "Todas" (10 por pagina, as mais
    // novas primeiro) ela ficaria na pagina 2 ou 3 se chegassem mais de 10
    // avaliacoes depois, e o aviso mentiria.
    const aguardaAprovacao = avaliacao.status === "pendente";
    const avaliacaoCitada = {
      id: avaliacao.id,
      criadaEm: avaliacao.created_at,
    };
    avisos.push({
      id: `avaliacao:${avaliacao.id}`,
      tipo: "avaliacao",
      titulo: `Avaliação de ${avaliacao.rating} estrela${avaliacao.rating === 1 ? "" : "s"} ${aguardaAprovacao ? "aguardando aprovação" : "sem resposta"}`,
      detalhe: avaliacao.nomeDoProduto || "Produto",
      quando: avaliacao.created_at,
      destino: aguardaAprovacao
        ? {
            view: "admin-reviews",
            limparFiltros: true,
            soEmModeracao: true,
            avaliacaoCitada,
          }
        : {
            view: "admin-reviews",
            limparFiltros: true,
            soSemResposta: true,
            avaliacaoCitada,
          },
      contaNoCracha: true,
    });
  }

  // Urgencia: o que zerou primeiro, depois o de menor estoque. O aviso nao tem
  // "quando" (a data do produto e' a do cadastro, nao a de quando o estoque
  // baixou), entao o `sort` final empata e, sendo estavel, mantem esta ordem.
  const produtosPorUrgencia = [...entrada.produtos].sort(
    (a, b) => a.stock - b.stock,
  );
  for (const produto of produtosPorUrgencia) {
    if (!precisaDeReposicao(produto.stock, produto.estoqueMinimo)) continue;
    avisos.push({
      id: `estoque:${produto.id}`,
      tipo: "estoque",
      titulo:
        produto.stock === 0
          ? `${produto.name} acabou`
          : `${produto.name} está acabando`,
      detalhe:
        produto.stock === 0
          ? "Sem nenhuma unidade"
          : produto.stock === 1
            ? "1 unidade restante"
            : `${produto.stock} unidades restantes`,
      quando: "",
      destino: { view: "admin-product-form", id: produto.id },
      // NAO conta no cracha, e isso e' deliberado: estoque baixo so' termina
      // se o lojista repuser. Se ele decidir nao repor, o aviso fica para
      // sempre e a bolinha nunca zera — e bolinha que nunca zera e' bolinha
      // que se para de olhar, o que apaga tambem os tres que importam.
      contaNoCracha: false,
    });
  }

  return avisos.sort((a, b) => {
    const posicao =
      ORDEM_DE_URGENCIA.indexOf(a.tipo) - ORDEM_DE_URGENCIA.indexOf(b.tipo);
    return posicao !== 0 ? posicao : maisRecentePrimeiro(a, b);
  });
}
