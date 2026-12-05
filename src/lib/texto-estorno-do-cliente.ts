import { formatCurrency } from "@/lib/utils";
import type { Order } from "@/types";

/**
 * Textos do estorno pelo app NA TELA DO CLIENTE (T7 do plano-mãe
 * `20260907-plano-estorno-pelo-app.md`). Funções PURAS — sem `supabase`, sem
 * `confirm`, sem JSX — para poder testar a tabela inteira sem montar
 * componente nenhum.
 *
 * Desde 07/09/2026 o cancelamento de um pedido PAGO e NÃO ENVIADO grava uma
 * linha em `order_refunds` na mesma transação (Task 1 do plano-mãe), e o
 * cron/edge (`estornar-pagamento`, `reconciliar-pagamentos`) tocam o
 * Mercado Pago sozinhos a partir dela — não existe mais "o dinheiro NÃO
 * volta automaticamente" para esse caso. O que ainda depende de alguém é
 * exatamente o caso oposto: pedido JÁ ENVIADO, onde a devolução física do
 * produto precisa acontecer antes de qualquer estorno fazer sentido.
 */

/** Status possíveis de UMA linha de `order_refunds` (mesmo vocabulário de
 * `useEstornosDoPedido.ts`, o hook do PAINEL — este arquivo não o importa,
 * de propósito: o cliente lê menos colunas que o lojista). */
export type StatusDevolucaoDoCliente =
  | "solicitado"
  | "em_processamento"
  | "concluido"
  | "falhou"
  | "recusado";

export interface LinhaDevolucaoDoCliente {
  amount: number;
  status: StatusDevolucaoDoCliente;
  solicitado_por: string;
  concluido_em: string | null;
}

// Fato comum à ficha do pedido e ao checkout, sem afirmar nada sobre a devolução.
export const PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO =
  "Este pedido foi cancelado, mas o seu pagamento foi recebido.";

const TEXTO_NAO_PAGO =
  "Tem certeza que deseja cancelar este pedido? Esta ação não pode ser desfeita.";

const TEXTO_PAGO_NAO_ENVIADO =
  "Você já pagou este pedido. Se cancelar, o dinheiro volta sozinho para você: PIX cai na sua conta; cartão aparece como crédito na fatura (o prazo é do seu banco). Tem certeza?";

const TEXTO_PAGO_JA_ENVIADO =
  "Este pedido já foi enviado. Se cancelar, você precisa devolver o produto à loja, e o dinheiro é devolvido pela loja depois que o produto chegar de volta. Tem certeza?";

const TEXTO_PAGO_NA_ENTREGA =
  "Você pagou este pedido na entrega. Se cancelar, combine a devolução do dinheiro diretamente com a loja. Tem certeza?";

// Mesma frase, para quem retira na loja: ela não recebe entrega, então o texto
// diz "na retirada" (só a palavra muda; o resto é idêntico).
const TEXTO_PAGO_NA_RETIRADA =
  "Você pagou este pedido na retirada. Se cancelar, combine a devolução do dinheiro diretamente com a loja. Tem certeza?";

// Se a própria cliente cancela a retirada pronta, a loja ainda precisa
// confirmar o que aconteceu no balcão. Não há estorno automático nessa etapa.
const TEXTO_PAGO_RETIRADA_PRONTA =
  "Este pedido já está pronto para retirar na loja. Se cancelar, a loja cuida do reembolso do seu dinheiro e pode entrar em contato com você. Tem certeza?";

// Pedido que já saiu uma vez, voltou para a loja (ou é retirada na loja) e foi
// reativado: o produto não está com a cliente, então não há o que devolver, e o
// servidor não abre devolução automática para ele (o carimbo de envio fica) —
// a loja devolve o dinheiro à mão. Não promete prazo nem meio.
const TEXTO_PAGO_LOJA_DEVOLVE =
  "Você já pagou este pedido. Se cancelar, a loja cuida de devolver o seu dinheiro e pode entrar em contato com você. Tem certeza?";

interface ParametrosConfirmarCancelamento {
  pagamentoJaEntrou: boolean;
  jaFoiEnviado: boolean;
  /**
   * Pedido de RETIRADA NA LOJA já pronto para retirar
   * (`retiradaNaLoja && status === "shipping"`). Opcional e aditivo: quem não
   * passa continua com o comportamento de antes. Quando verdadeiro, vence
   * `jaFoiEnviado` — "enviado" e "devolver o produto" não existem aqui.
   */
  retiradaPronta?: boolean;
  /**
   * `payment_status === 'recebido_na_entrega'` — pago na mão, nunca passou
   * pelo Mercado Pago (Task 3b de
   * docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md). O brief
   * desta tarefa (`20260908-brief-t7-...md`) lista um QUARTO texto para este
   * caso na tabela "Textos exatos", mas fixa a assinatura da função com só
   * DOIS booleanos (`pagamentoJaEntrou`, `jaFoiEnviado`) — nenhuma
   * combinação deles alcança o texto de `recebido_na_entrega` sem um
   * terceiro sinal. Este campo é a extensão mínima que resolve isso:
   * opcional, aditivo, não muda o comportamento de quem já chamava a função
   * só com os dois campos originais. Sinalizado no relatório da tarefa como
   * decisão do executor, não do brief.
   */
  pagamentoNaEntrega?: boolean;
  /**
   * `Order.cancelledAfterShipping`: o pedido já saiu uma vez, foi cancelado e
   * está VIVO de novo (reativado pela loja). Para ele o servidor não abre a
   * devolução automática: o "volta sozinho" seria falso. Opcional e aditivo
   * (ausente = como antes; o pedido do convidado por rastreio não traz o campo).
   */
  cancelladoAposEnvio?: boolean;
  /** `Order.returnedToSellerAt`: a loja já recebeu o produto de volta. */
  produtoJaVoltou?: boolean;
  /** `Order.retiradaNaLoja`: a cliente buscaria na loja, não há produto a devolver. */
  retiradaNaLoja?: boolean;
  /**
   * O pedido veio da cópia da consulta por código (`get_orders_by_otp_v2`), que
   * não traz `cancelled_after_shipping` nem `returned_to_seller_at`: não dá
   * para saber se o servidor abre a devolução automática. Opcional e aditivo
   * (ausente = como antes); quando verdadeiro, o "volta sozinho" não se promete.
   */
  envioDesconhecido?: boolean;
}

/**
 * Texto do `confirm()` antes de cancelar um pedido (`OrderDetailsView`,
 * `handleCancelOrder`). `!pagamentoJaEntrou` cobre tanto "nunca pagou" quanto
 * qualquer outro estado que não seja pago/pago_apos_expirar/
 * recebido_na_entrega — o texto original, sem mudar uma vírgula.
 */
export function textoConfirmarCancelamento({
  pagamentoJaEntrou,
  jaFoiEnviado,
  retiradaPronta = false,
  pagamentoNaEntrega = false,
  cancelladoAposEnvio = false,
  produtoJaVoltou = false,
  retiradaNaLoja = false,
  envioDesconhecido = false,
}: ParametrosConfirmarCancelamento): string {
  if (!pagamentoJaEntrou) return TEXTO_NAO_PAGO;
  // Retirada pronta vem ANTES de `jaFoiEnviado` (e, portanto, também antes do
  // texto de "já enviado" que mandaria devolver um produto que a cliente
  // nunca levou). Pago na loja mantém o texto de combinar com a loja.
  if (retiradaPronta) {
    if (pagamentoNaEntrega) return TEXTO_PAGO_NA_RETIRADA;
    return TEXTO_PAGO_RETIRADA_PRONTA;
  }
  // Rodada 2 (laudo Opus PR#457, BLOQUEIA 2): `jaFoiEnviado` vem ANTES de
  // `pagamentoNaEntrega`. O estado é alcançável hoje pela interface
  // (`podeRegistrarPagamento` não exige `delivered`, e o botão "Marcar como
  // recebido" existe também para pedido `shipping`) — pago na entrega COM o
  // produto já enviado precisa do MESMO aviso de devolver o produto que
  // qualquer outro pedido enviado, não do texto de "combine com a loja" que
  // some o dever de devolver a mercadoria. Ordem antiga (pagamentoNaEntrega
  // primeiro) perdia esse aviso.
  if (jaFoiEnviado) return TEXTO_PAGO_JA_ENVIADO;
  // Retirada ainda em separação, paga na mão: a cliente retira, não recebe
  // entrega — a frase diz "na retirada".
  if (pagamentoNaEntrega) {
    return retiradaNaLoja ? TEXTO_PAGO_NA_RETIRADA : TEXTO_PAGO_NA_ENTREGA;
  }
  // Enviado, cancelado e reativado (status voltou a pending/processing): sem
  // linha de devolução automática. O que a cliente precisa saber depende de
  // onde o produto está.
  if (cancelladoAposEnvio) {
    return retiradaNaLoja || produtoJaVoltou
      ? TEXTO_PAGO_LOJA_DEVOLVE
      : TEXTO_PAGO_JA_ENVIADO;
  }
  // Sem saber se o pedido já saiu e voltou, a frase que não promete prazo nem
  // meio (a mesma do enviado-cancelado-reativado).
  if (envioDesconhecido) return TEXTO_PAGO_LOJA_DEVOLVE;
  return TEXTO_PAGO_NAO_ENVIADO;
}

const TEXTO_EM_ANDAMENTO =
  "Devolução: em andamento — o dinheiro volta sozinho.";

export function comOrientacaoDaDevolucao(
  texto: string,
  metodoOnline: Order["metodoOnline"],
): string {
  switch (metodoOnline) {
    case "pix":
      return `${texto} No Pix, o valor volta para a conta de origem.`;
    case "credito":
      return `${texto} No crédito, consulte a fatura do cartão.`;
    case "debito":
      return `${texto} No débito, consulte o extrato da conta.`;
    default:
      return texto;
  }
}

const TEXTO_LOJA_FAZ_DEPOIS =
  "Devolução: a loja faz depois de receber o produto de volta.";

const TEXTO_LOJA_JA_RECEBEU =
  "Devolução: a loja já recebeu o produto e vai devolver o dinheiro.";

const TEXTO_LOJA_CUIDANDO =
  "Devolução: a loja está cuidando disso — fale com ela se demorar.";

// Retirada na loja cancelada depois de pronta, sem linha de estorno: não há
// produto que a cliente tenha levado e precise voltar. Neutro de propósito
// (vale também se a loja marcou o "produto voltou" ou se a retirada foi
// cancelada depois de entregue — não dá para distinguir os dois pelo dado).
const TEXTO_LOJA_CUIDA_DA_RETIRADA =
  "Devolução do dinheiro: a loja cuida disso e pode entrar em contato com você.";

const ESTADOS_EM_CURSO: readonly StatusDevolucaoDoCliente[] = [
  "solicitado",
  "em_processamento",
];

/** Uma tentativa em curso vence qualquer tentativa antiga. Sem tentativa
 * ativa, uma falha com confirmação parcial no app pede orientação da loja:
 * o histórico lido pela cliente não inclui o que foi devolvido por fora. */
type DesfechoDaDevolucao =
  | "em_curso"
  | "parcial_com_falha"
  | "concluida"
  | "sem_devolucao_automatica";

function totalConfirmadoDaDevolucao(linhas: LinhaDevolucaoDoCliente[]): number {
  return linhas.reduce(
    (soma, linha) => soma + (linha.status === "concluido" ? linha.amount : 0),
    0,
  );
}

function devolucaoParcialConfirmada(
  confirmado: number,
  totalDoPedido: number,
): boolean {
  // Compara em centavos para não tratar ruído de ponto flutuante como parcial.
  const confirmadoEmCentavos = Math.round(confirmado * 100);
  return (
    confirmadoEmCentavos > 0 &&
    confirmadoEmCentavos < Math.round(totalDoPedido * 100)
  );
}

export function desfechoDaDevolucao(
  linhas: LinhaDevolucaoDoCliente[],
  totalDoPedido?: number,
): DesfechoDaDevolucao {
  const emCurso = linhas.some((linha) =>
    ESTADOS_EM_CURSO.includes(linha.status),
  );
  if (emCurso) return "em_curso";
  const temConcluida = linhas.some((linha) => linha.status === "concluido");
  if (temConcluida) {
    if (
      totalDoPedido !== undefined &&
      linhas.some(
        (linha) => linha.status === "falhou" || linha.status === "recusado",
      ) &&
      devolucaoParcialConfirmada(
        totalConfirmadoDaDevolucao(linhas),
        totalDoPedido,
      )
    ) {
      return "parcial_com_falha";
    }
    return "concluida";
  }
  return "sem_devolucao_automatica";
}

interface ParametrosTextoDevolucao {
  linhas: LinhaDevolucaoDoCliente[];
  totalDoPedido?: number;
  cancelledAfterShipping: boolean;
  returnedToSellerAt?: string | null;
  metodoOnline?: Order["metodoOnline"];
  /** `Order.retiradaNaLoja`: a cliente buscaria na loja — não há produto de
   * volta a esperar. Opcional e aditivo (ausente = entrega, como antes). */
  retiradaNaLoja?: boolean;
}

/**
 * Texto do estado da devolução, mostrado no bloco de pagamento de um pedido
 * `cancelled` pago online. `null` = nada a mostrar (não há linha, e o
 * cancelamento não foi depois do envio — combinação que Task 1 do plano-mãe
 * não deveria produzir para pedido pago-não-enviado, porque a própria RPC já
 * grava a linha `solicitado` na mesma transação do cancelamento; se aparecer
 * mesmo assim, o mais seguro é a tela não afirmar nada sobre um estado que
 * não devia existir).
 */
export function textoDevolucao({
  linhas,
  totalDoPedido,
  cancelledAfterShipping,
  returnedToSellerAt,
  metodoOnline,
  retiradaNaLoja = false,
}: ParametrosTextoDevolucao): string | null {
  const desfecho = desfechoDaDevolucao(linhas, totalDoPedido);

  if (desfecho === "em_curso") {
    return comOrientacaoDaDevolucao(TEXTO_EM_ANDAMENTO, metodoOnline);
  }

  if (desfecho === "parcial_com_falha" || desfecho === "concluida") {
    const confirmado = totalConfirmadoDaDevolucao(linhas);
    if (
      desfecho === "parcial_com_falha" ||
      (totalDoPedido !== undefined &&
        devolucaoParcialConfirmada(confirmado, totalDoPedido))
    ) {
      return `${formatCurrency(confirmado)} devolvidos pelo app. Fale com a loja para confirmar se falta algum valor.`;
    }
    return `Devolução concluída: ${formatCurrency(confirmado)}`;
  }

  // desfecho === "sem_devolucao_automatica": sem linha nenhuma, ou só
  // `falhou`/`recusado`. Os dois casos precisam de textos DIFERENTES (sem
  // linha depende de `cancelledAfterShipping`; com linha morta, nunca o
  // texto técnico do erro — `mp_status_detail`, `ultimo_erro` — o cliente não
  // tem o que fazer com isso, só a loja), por isso o predicado sozinho não
  // basta aqui: ele só decide QUE não há devolução automática, não qual das
  // duas frases mostrar.
  if (linhas.length === 0) {
    if (!cancelledAfterShipping) return null;
    if (retiradaNaLoja) return TEXTO_LOJA_CUIDA_DA_RETIRADA;
    return returnedToSellerAt ? TEXTO_LOJA_JA_RECEBEU : TEXTO_LOJA_FAZ_DEPOIS;
  }

  return TEXTO_LOJA_CUIDANDO;
}
