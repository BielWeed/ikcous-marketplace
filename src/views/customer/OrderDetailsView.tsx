import { paymentStatusKey } from "@/components/admin/orders/OrderStatusBadge";
import "./pedido-detalhe-desktop.css";
import { DevolucaoDoPedidoCard } from "@/components/devolucao/DevolucaoDoPedidoCard";
import { EntradaDaDesistencia } from "@/components/devolucao/EntradaDaDesistencia";
import { SolicitarDevolucaoSheet } from "@/components/devolucao/SolicitarDevolucaoSheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { CustomerPaymentBadge } from "@/components/ui/custom/CustomerPaymentBadge";
import { FotoDoItemDoPedido } from "@/components/ui/custom/FotoDoItemDoPedido";
import { ReviewForm } from "@/components/ui/custom/ReviewForm";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useDevolucaoCliente } from "@/hooks/useDevolucaoCliente";
import { useDevolucaoDoPedidoCliente } from "@/hooks/useDevolucaoDoPedidoCliente";
import { useFolhaSobeComOTeclado } from "@/hooks/useFolhaSobeComOTeclado";
import { useLojaInformouADevolucao } from "@/hooks/useLojaInformouADevolucao";
import { useMarcarAvisosDoPedidoComoLidos } from "@/hooks/useMarcarAvisosDoPedidoComoLidos";
import {
  ErroCancelamentoNaoConcluido,
  MENSAGEM_FALHA_AO_CARREGAR_PEDIDOS,
  PRAZO_BUSCA_PONTUAL_PEDIDO_MS,
  SELECT_PEDIDOS_CLIENTE,
  mesclarAtualizacaoRealtime,
  useOrders,
} from "@/hooks/useOrders";
import {
  chaveDoRotuloDaVariacao,
  useRotulosDasVariacoes,
} from "@/hooks/useRotulosDasVariacoes";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { AVISO_DE_ACEITE_DA_CONTA } from "@/lib/aviso-de-aceite-da-visitante";
import { avisoDeCartaoNoPedidoVencido } from "@/lib/aviso-de-cartao-no-pedido-vencido";
import { canceladoPorFaltaDeConfirmacao } from "@/lib/cancelado-sem-confirmacao";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { dataNoFusoDaLoja } from "@/lib/data-da-loja";
import { enderecoParaDevolver } from "@/lib/devolucao";
import { devolucaoConcluidaPorInteiro } from "@/lib/devolucao-do-dinheiro-concluida";
import {
  avisoDeJurosDoParcelamento,
  ePixOnline,
  pedidoSemValorAPagar,
  rotuloDaFormaDoPedido,
} from "@/lib/forma-de-pagamento";
import { manterItensEEnderecoDaTela } from "@/lib/fundir-pedido-do-hook";
import { linhasDoEndereco } from "@/lib/linhas-do-endereco-do-pedido";
import {
  linkDeRastreioDeCodigoValido,
  normalizarCodigoDeRastreio,
} from "@/lib/link-de-rastreio";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { mapOrderFromDB } from "@/lib/mappers";
import { mesmoIdDePedido, numeroDoPedido } from "@/lib/numero-do-pedido";
import { pluralizar } from "@/lib/pluralizar";
import { podeReenviarComprovante } from "@/lib/pode-reenviar-comprovante";
import { podeRetomarPagamento } from "@/lib/pode-retomar-pagamento";
import {
  MENSAGEM_REENVIO_DO_COMPROVANTE_SEM_RESPOSTA,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { quemVaiReceberSeForOutro } from "@/lib/quem-vai-receber";
import {
  PRAZO_DO_RETRATO_MS,
  lerRetratoDoConvidado,
  limparRetratoDoConvidado,
  retratoVenceu,
  textoDoRetrato,
} from "@/lib/retrato-do-convidado";
import {
  ROTULOS_DAS_ETAPAS,
  ROTULO_RETIRADA_FEITA,
  ROTULO_RETIRADA_PRONTA,
} from "@/lib/rotulos-das-etapas";
import { supabase } from "@/lib/supabase";
import { limparTelefoneBrasileiro } from "@/lib/telefone-br";
import {
  AVISO_FALHA_LEITURA_DEVOLUCAO,
  motivoDaDevolucaoIndisponivel,
} from "@/lib/texto-devolucao-indisponivel";
import {
  type LinhaDevolucaoDoCliente,
  PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO,
  comOrientacaoDaDevolucao,
  desfechoDaDevolucao,
  textoConfirmarCancelamento,
  textoDevolucao,
} from "@/lib/texto-estorno-do-cliente";
import { cn, formatCurrency } from "@/lib/utils";
import { prazoParaAceitarConta } from "@/lib/vagas-de-visitante";
import { escolherVersaoDoPedido } from "@/lib/versao-do-pedido";
import type {
  Order,
  OrderItem,
  OrderStatus,
  PaymentStatus,
  View,
} from "@/types";
import { haptic } from "@/utils/haptic";
import { motion } from "framer-motion";
import {
  Check,
  CheckCircle,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Loader2,
  Mail,
  MapPin,
  Package,
  RotateCcw,
  Star,
  Store,
  Truck,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

interface OrderDetailsViewProps {
  orderId: string;
  onBack: () => void;
  // O `id` opcional só é usado pelo "Entrar" de quem abriu o pedido sem conta:
  // vai ao state do login para o App devolver a cliente a ESTE pedido.
  onNavigate: (view: View, id?: string) => void;
  // Frente 10 (missão de pagamentos, 29/09/2026): retomada do pagamento a
  // partir do card do pedido pendente. O checkout perde o `orderId` ao
  // desmontar (useState) — sem esta porta, o cliente que sai antes de pagar
  // não tem NENHUM caminho de volta à tela de pagamento.
  onRetomarPagamento?: (orderId: string) => void;
}

const statusConfig: Record<
  OrderStatus,
  {
    label: string;
    icon: LucideIcon;
    description: string;
  }
> = {
  pending: {
    label: "Pedido recebido",
    icon: Package,
    description:
      "Aguardando confirmação de pagamento para iniciar a separação.",
  },
  processing: {
    label: ROTULOS_DAS_ETAPAS.separado,
    icon: Clock,
    description: "Seu pedido está sendo preparado com todo cuidado e atenção.",
  },
  shipping: {
    // Rodada 2 (revisor Opus, 25/09/2026): o rótulo dizia "Em Trânsito"
    // enquanto a linha do tempo do mesmo cartão (TIMELINE_STEPS, abaixo)
    // chamava a etapa atual de "A caminho" — dois nomes para o mesmo estado
    // dentro do MESMO cartão. Unificado para o vocabulário da linha do
    // tempo, que é quem o cliente lê primeiro.
    label: "A caminho",
    icon: Truck,
    description: "Seu pedido já saiu para entrega e chegará em breve.",
  },
  delivered: {
    label: "Entregue",
    icon: CheckCircle,
    description:
      "O pedido foi entregue com sucesso. Aproveite sua experiência!",
  },
  cancelled: {
    label: "Cancelado",
    icon: XCircle,
    description: "Este pedido foi cancelado e não seguirá para entrega.",
  },
};

/**
 * Redesenho visual (25/09/2026): o título grande do cabeçalho da ficha é uma
 * frase própria por status — diferente de `statusConfig[status].label`, que
 * continua existindo e aparece dentro do cartão de status (hero). As duas
 * coisas coexistem de propósito: este título fala com quem está lendo
 * ("Chegando até você"); o `label` do hero nomeia o estado do pedido em
 * frase normal ("A caminho").
 */
const heroTitleByStatus: Record<OrderStatus, string> = {
  pending: "Pedido recebido",
  processing: "Preparando seu pedido",
  shipping: "Chegando até você",
  delivered: "Chegou!",
  cancelled: "Pedido cancelado",
};

/**
 * RETIRADA NA LOJA (14/10/2026): o caminho de status é o mesmo da entrega e o
 * valor gravado continua `shipping`, mas "A caminho"/"Chegando até você"/
 * "saiu para entrega" mentiam — a cliente vai BUSCAR. Só o texto muda; a regra
 * de status fica como está. Pedido de entrega não passa por aqui.
 */
const PRONTO_PARA_RETIRAR = {
  label: ROTULO_RETIRADA_PRONTA,
  icon: Store,
  description: "Seu pedido está pronto! Venha retirar na loja.",
  heroTitle: ROTULO_RETIRADA_PRONTA,
};

/**
 * RETIRADA JA RETIRADA (caca 8, lote 208): o ajuste de 14/10 so tratou o
 * estado `shipping`. Pedido de retirada em `delivered` dizia "Chegou!" e "foi
 * entregue com sucesso" -- a cliente foi BUSCAR. So o texto muda.
 */
const RETIRADO_NA_LOJA = {
  label: ROTULO_RETIRADA_FEITA,
  icon: CheckCircle,
  description: "Pedido retirado na loja. Aproveite sua experiência!",
  heroTitle: ROTULO_RETIRADA_FEITA,
};

/**
 * COMPRA NO BALCÃO (canal "presencial") vinculada à conta: nasce entregue,
 * sem frete nem endereço, então "Chegou!"/"entregue com sucesso" mentiam. Só
 * o texto muda; o pedido online não passa por aqui.
 */
const COMPRA_NA_LOJA = {
  label: "Compra na loja",
  icon: Store,
  description: "Compra concluída no balcão da loja. Obrigado!",
  heroTitle: "Compra concluída",
};

/**
 * Aviso do quadro da retirada, conforme o ponto do pedido: esperar só vale
 * ANTES de a loja avisar; depois de entregue, mandar aguardar é contradição.
 */
function avisoDaRetirada(status: string): string | null {
  switch (status) {
    case "shipping":
      return "A loja já confirmou: pode retirar.";
    case "delivered":
      return "Pedido retirado na loja.";
    case "cancelled":
      return null;
    default:
      return "Aguarde a confirmação da loja para retirar.";
  }
}

/**
 * A linha do tempo de 4 etapas do cartão de status. Mesma guarda de status
 * desconhecido do resto do arquivo (a mesma ideia de
 * `statusConfig[order.status as OrderStatus] || statusConfig.pending`, mais
 * abaixo): `indexOf` devolve -1 para um valor fora da lista (ex.: 'new'), e
 * -1 nunca é `>= i` nem `=== i` — nenhuma etapa fica marcada como passada ou
 * atual, mas a lista renderiza sem quebrar.
 */
const TIMELINE_STATUS_ORDER: OrderStatus[] = [
  "pending",
  "processing",
  "shipping",
  "delivered",
];
const TIMELINE_STEPS: Array<{
  status: OrderStatus;
  label: string;
  icon: LucideIcon;
}> = [
  { status: "pending", label: ROTULOS_DAS_ETAPAS.recebido, icon: Package },
  { status: "processing", label: ROTULOS_DAS_ETAPAS.separado, icon: Clock },
  { status: "shipping", label: ROTULOS_DAS_ETAPAS.aCaminho, icon: Truck },
  {
    status: "delivered",
    label: ROTULOS_DAS_ETAPAS.entregue,
    icon: CheckCircle,
  },
];

const AVISO_DE_QUEM_JA_PAGOU =
  "Já pagou? Não faça outro pedido. Se a confirmação não aparecer, fale com a loja.";

/**
 * Em `pending`, a descrição explica o estado do pagamento a partir de
 * `paymentStatusKey`. A loja pode avançar o pedido sem confirmar o Pix:
 * nesse caso, o aviso de quem já pagou também acompanha a descrição da etapa.
 *
 *
 * `sem_cobranca` NÃO é "falta pagar": a compra "na entrega" grava
 * `payment_status` nulo (RPC v23, sem cobrança online nenhuma), e a frase de
 * "aguardando confirmação de pagamento" mandava a cliente achar que devia
 * algo ao app. Só vale para forma de pagamento que não é `online` — um
 * pedido online sem status é dado incompleto, e esse continua com o texto
 * de sempre em vez de afirmar "você paga na entrega". Sem prazo inventado:
 * a loja é quem separa e confirma.
 *
 * Compra que fechou em R$ 0,00 (cupom de 100%, `pedidoSemValorAPagar`): o
 * servidor a grava como "pagar na entrega", mas não há nada a pagar — a frase
 * diz isso em vez de mandar a cliente pagar.
 */
function pendingDescription(
  paymentStatus: PaymentStatus | null | undefined,
  forma: {
    paymentMethod: Order["paymentMethod"];
    metodoOnline?: Order["metodoOnline"];
    retiradaNaLoja?: boolean;
    total?: number | null;
    subtotal?: number | null;
    discount?: number | null;
    shipping?: number | null;
  },
): string {
  const key = paymentStatusKey(paymentStatus);
  switch (key) {
    case "sem_cobranca":
      if (forma.paymentMethod === "online") {
        return statusConfig.pending.description;
      }
      if (pedidoSemValorAPagar(forma)) {
        return forma.retiradaNaLoja === true
          ? "Recebemos seu pedido. A loja vai separar e você não paga nada na retirada."
          : "Recebemos seu pedido. A loja vai separar e você não paga nada.";
      }
      return forma.retiradaNaLoja === true
        ? "Recebemos seu pedido. A loja vai separar e você paga na loja, na hora de retirar."
        : "Recebemos seu pedido. A loja vai separar e você paga na entrega.";
    case "pago":
    case "pago_apos_expirar":
    case "recebido_na_entrega":
      // Task 3b de docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md:
      // a loja confirmou o recebimento na entrega — mesmo tratamento de
      // `pago`.
      return "Pagamento confirmado. A loja vai iniciar a separação.";
    case "aguardando":
      if (ePixOnline(forma)) {
        return `${statusConfig.pending.description} ${AVISO_DE_QUEM_JA_PAGOU}`;
      }
      return statusConfig.pending.description;
    case "recusado":
      return "O pagamento não foi aprovado. Tente novamente ou fale com a loja.";
    case "expirado":
      return "O prazo de pagamento venceu. Fale com a loja para gerar um novo.";
    case "estornado":
      return "O pagamento foi estornado. Fale com a loja.";
    default:
      return statusConfig.pending.description;
  }
}

/**
 * Estado da consulta da devolução de um pedido cancelado e pago: ainda
 * conferindo (carregando, ou erro com nova tentativa a caminho), não deu para
 * conferir (desistiu) ou lida (a partir daí valem as frases de sempre).
 */
type LeituraDaDevolucao = "conferindo" | "falhou" | "lida";

const TEXTO_CONFERINDO_DEVOLUCAO = "Conferindo sua devolução…";
const TEXTO_NAO_CONSEGUI_CONFERIR =
  "Não consegui conferir agora. Tente de novo mais tarde ou fale com a loja.";

/**
 * `cancelled` (esteira) quase sempre significa "não seguirá para entrega",
 * mas há um par real que a produção gera (rastreado no SQL,
 * `20260810000000_confirmar_pagamento_guarda_status.sql`, ~118-120 e
 * ~173-176): `pago` e `pago_apos_expirar` também aparecem com
 * `status='cancelled'` quando o cliente pagou o PIX depois que a reserva
 * venceu ou depois que a lojista cancelou. O estoque já voltou, o pedido está
 * morto, mas o dinheiro está com a loja — a description fixa de "cancelado,
 * não seguirá para entrega" escondia isso do comprador. Mesma forma de
 * `pendingDescription`: função pequena em cima de `paymentStatusKey`, os
 * demais casos de `cancelled` mantêm o texto de `statusConfig` sem mudar uma
 * vírgula.
 *
 * `aguardando` é o par oposto, e o mais perigoso dos dois: o cliente cancelou
 * um PIX que ainda NÃO pagou. `update_order_status_atomic` grava
 * `status='cancelled'` e devolve o estoque, mas não toca em `payment_status`
 * — rastreado em `20260812000000_reconciliar_pedido_cancelado.sql`
 * (linhas 6-17). Sem este ramo, a description fixa de "cancelado" não avisava
 * nada, e o selo ao lado (`CustomerPaymentBadge`) dizia "Aguardando
 * pagamento" — a tela inteira convidava o cliente a pagar um pedido morto com
 * o QR do PIX ainda aberto no banco dele. Não há estorno automático neste
 * app.
 *
 * Rodada 3 (laudo Opus PR#457, BLOQUEIA A/B): a decisão trocou
 * `cancelledAfterShipping` por "existe linha em `linhasDevolucao`?" — a
 * rodada 2 promovia "volta sozinho" INFERINDO a condição da RPC a partir de
 * `payment_status`+`cancelledAfterShipping`, e essa inferência mentia em
 * dois estados alcançáveis hoje: `pago_apos_expirar` (o valor só existe
 * DEPOIS do cancelamento — no instante em que a RPC decidiu, `payment_status`
 * ainda era `aguardando`/`expirado`, então nenhuma linha nasceu) e convidado
 * por rastreio (`get_orders_by_otp_v1` não inclui `cancelled_after_shipping`,
 * que vira `false` e passava por "não enviado"). A RPC
 * `update_order_status_atomic`
 * (`supabase/migrations/2026110000000_o_estorno_nasce_no_ledger.sql:388-401`)
 * só grava a linha automática quando SEIS coisas são verdade ao mesmo
 * tempo — `status` novo é `cancelled`, `status` antigo era
 * `pending`/`processing`, `payment_status` é `pago`/`pago_apos_expirar`,
 * `paid_at` não é nulo, o pedido NÃO foi enviado, e ainda NÃO existe linha
 * `solicitado`/`em_processamento`/`concluido` para o pedido (`NOT EXISTS`,
 * a guarda que impede duplicar no ciclo reativar→cancelar de novo — linha
 * `falhou`/`recusado` não bloqueia, o retry é legítimo) — avaliadas no
 * instante do cancelamento, nunca depois. Observar a linha em vez de
 * re-derivar essa condição no front fecha as três divergências de uma vez
 * (inclusive `paid_at` nulo em pedido legado): a tela só promete o que o
 * banco já fez.
 *
 * Rodada 4 (laudo Opus PR#457, decisão da hub): "existe linha?" sozinho
 * ainda deixava passar um QUARTO caso da mesma família — linha `falhou`/
 * `recusado` sozinha é dinheiro que o automático JÁ DESISTIU de mover, não
 * "em movimento". O card e `textoDevolucao` (logo abaixo) agora leem o
 * MESMO predicado `desfechoDaDevolucao` — os dois não podem mais divergir
 * sobre a mesma pergunta.
 */
const TEXTO_PAGO_APOS_EXPIRAR =
  "Este pedido foi cancelado antes de o seu pagamento chegar. A loja vai devolver o valor; se ainda quiser a peça, faça um pedido novo.";

function cancelledDescription(
  paymentStatus: PaymentStatus | null | undefined,
  linhasDevolucao: LinhaDevolucaoDoCliente[],
  leituraDaDevolucao: LeituraDaDevolucao = "lida",
  noBalcao = false,
  retiradaNaLoja = false,
  metodoOnline?: Order["metodoOnline"],
  totalDoPedido = 0,
  semConfirmacaoDaLoja = false,
  pagoNoPix = false,
  lojaInformouDevolucao = false,
  semSessaoDona = false,
  semFormaOnlineCompleta = false,
): string {
  const key = paymentStatusKey(paymentStatus);
  // `recebido_na_entrega` fica fora do Mercado Pago (brief T7): a devolução
  // depende sempre da loja, enviado ou não — por isso não entra no ramo de
  // baixo, que só existe para dinheiro que passou pelo MP e tem cron/edge
  // devolvendo sozinho.
  if (key === "recebido_na_entrega") {
    return "Este pedido foi cancelado, mas o seu pagamento foi recebido. Fale com a loja para resolver.";
  }
  if (key === "pago" || key === "pago_apos_expirar") {
    // Consulta por código sem sessão dona: o retrato não traz o livro de
    // devoluções (`order_refunds`), então o app não pode afirmar se há
    // devolução automática em andamento nem que a loja não devolveu.
    if (semSessaoDona) {
      return key === "pago_apos_expirar"
        ? TEXTO_PAGO_APOS_EXPIRAR
        : "Este pedido foi cancelado e o pagamento foi recebido. Para acompanhar a devolução do valor, entre na conta usada na compra ou fale com a loja.";
    }
    // Rodada 4 (laudo Opus PR#457, decisão da hub): o card lê o MESMO
    // predicado que `textoDevolucao` — nunca mais "existe linha?" sozinho
    // (rodada 3), que confundia `falhou`/`recusado` (dinheiro que o
    // automático já desistiu de mover) com "em movimento". EM CURSO: o
    // processo já começou (a mesma linha que `textoDevolucao`, logo abaixo,
    // narra em detalhe) — "o dinheiro volta sozinho" é verdade. CONCLUÍDA: o
    // card não fala de dinheiro — quem afirma o valor, no passado, é o
    // parágrafo `textoDevolucao` ("Devolução concluída: R$ X") logo abaixo.
    // SEM DEVOLUÇÃO AUTOMÁTICA (sem linha, ou só `falhou`/`recusado`): "fale
    // com a loja" cobre de uma vez pago já enviado (a RPC nunca grava),
    // `pago_apos_expirar` (o valor só existe depois do cancelamento),
    // convidado por rastreio (a RPC de OTP não carrega
    // `cancelled_after_shipping`), pedido legado sem `paid_at`, cache velho
    // do `localStorage` sem a chave nova, e o automático que desistiu.
    // 14/10/2026: ANTES de a consulta da devolução voltar, `linhasDevolucao`
    // é `[]` — e `[]` é exatamente o "sem devolução automática" que manda
    // "fale com a loja". "Ainda não sei" não pode se passar por "sei que não
    // há": enquanto a leitura não deu certo, a tela só diz o que já é fato.
    if (leituraDaDevolucao === "conferindo") {
      return `${PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO} ${TEXTO_CONFERINDO_DEVOLUCAO}`;
    }
    if (leituraDaDevolucao === "falhou") {
      return `${PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO} ${TEXTO_NAO_CONSEGUI_CONFERIR}`;
    }
    const desfecho = desfechoDaDevolucao(linhasDevolucao, totalDoPedido);
    if (desfecho === "em_curso") {
      return comOrientacaoDaDevolucao(
        `${PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO} O dinheiro volta sozinho para você.`,
        metodoOnline,
      );
    }
    if (desfecho === "parcial_com_falha") {
      return `${PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO} Fale com a loja para confirmar se falta algum valor da devolução.`;
    }
    if (desfecho === "concluida") {
      return "Este pedido foi cancelado, mas o seu pagamento foi recebido.";
    }
    // Pago depois de o pedido já estar cancelado (decisão do sócio,
    // 28/11/2026): o guia da lojista oferece UM caminho só, devolver pelo
    // app — então a cliente lê o que vai acontecer, não "fale com a loja".
    if (key === "pago_apos_expirar") {
      return TEXTO_PAGO_APOS_EXPIRAR;
    }
    return "Este pedido foi cancelado, mas o seu pagamento foi recebido. Fale com a loja para resolver.";
  }
  // `estornado` é o MESMO par de status para a devolução pedida pela loja ou
  // pela cliente e para a contestação no cartão (chargeback) — em análise,
  // ganha pela loja (o dinheiro fica com ela) ou perdida. Só o livro separa:
  // "o dinheiro foi devolvido" exige a mesma prova do selo do painel
  // (`devolucaoConcluidaPorInteiro`: linhas `concluido` pedidas por PESSOA
  // cobrindo o total), e só depois de o livro deste pedido ter sido lido. Sem
  // ela (contestação, estorno feito no painel do Mercado Pago — também linha
  // `sistema`, que a cliente não distingue da contestação —, "Já estornei",
  // pedido antigo sem livro, leitura em curso ou falha), o texto vale para
  // qualquer desfecho — salvo o "Já estornei" avisado no sino e o PIX, que
  // não fala em cartão (29/11/2026, logo abaixo). O
  // valor, quando há linha concluída no livro, vem da linha "Devolução
  // concluída" do bloco de pagamento — a descrição só diz o desfecho.
  if (key === "estornado") {
    // Venda do balcão anulada: o app não devolve nada, a loja acerta com a
    // cliente na mão. Não afirmar que o dinheiro voltou.
    if (noBalcao) {
      return "Esta compra foi anulada pela loja. A devolução do valor é combinada diretamente com a loja.";
    }
    if (
      leituraDaDevolucao === "lida" &&
      devolucaoConcluidaPorInteiro(linhasDevolucao, totalDoPedido)
    ) {
      return "Este pedido foi cancelado e o seu pagamento foi estornado: o dinheiro foi devolvido.";
    }
    // "Já estornei" (29/11/2026): o sino já disse "a loja informou que
    // devolveu" (aviso `estorno_manual_registrado`, `useLojaInformouADevolucao`);
    // a tela diz o mesmo, sem cartão nem contestação. É a palavra da loja, não
    // prova do livro: por isso "informou" e o caminho se o dinheiro não chegar.
    if (lojaInformouDevolucao) {
      return "A loja informou que devolveu o seu dinheiro. Se não aparecer na sua conta em alguns dias, fale com a loja.";
    }
    // PIX não tem contestação no cartão nem "banco do seu cartão". No retrato
    // de consulta por código (sem `metodo_online`), não afirma cartão/contestação.
    const formaCartaoConhecida =
      metodoOnline === "credito" || metodoOnline === "debito";
    if (pagoNoPix || (semFormaOnlineCompleta && !formaCartaoConhecida)) {
      return "Este pedido foi cancelado e o pagamento foi estornado. Se o dinheiro não aparecer na sua conta em alguns dias, fale com a loja para confirmar a devolução.";
    }
    return "Este pedido foi cancelado e o pagamento foi estornado ou contestado no cartão. Se você contestou a compra, acompanhe o resultado com o banco do seu cartão. Se não, fale com a loja para confirmar a devolução.";
  }
  if (key === "aguardando") {
    return "Este pedido foi cancelado. Se o pagamento ainda estiver aberto no seu banco, não pague.";
  }
  // 14/10/2026: o cron que vence a reserva de 30 minutos grava
  // `status='cancelled'` + `payment_status='expirado'` (migration
  // 20261186000000, `expirar_pedidos_vencidos`). A frase genérica de baixo
  // ("não seguirá para entrega") não dizia POR QUÊ: quem só demorou para pagar
  // achava que a loja cancelou.
  if (key === "expirado") {
    const avisoDeCartao = avisoDeCartaoNoPedidoVencido(metodoOnline);
    if (avisoDeCartao) return avisoDeCartao;
    // Pagou no fim do prazo e o vencimento passou antes da confirmação do
    // Mercado Pago: o pedido fica minutos como `expirado` e só depois vira
    // `pago_apos_expirar`. Comprar de novo na hora seria pagar duas vezes.
    return `O prazo do pagamento terminou e o pedido foi cancelado. ${AVISO_DE_QUEM_JA_PAGOU} Se não pagou, é só comprar de novo.`;
  }
  // O banco só cancela por falta de confirmação o pedido sem pagamento
  // registrado; a lista "Meus pedidos" já dá este motivo pelo mesmo sinal.
  if (semConfirmacaoDaLoja) {
    return "Este pedido foi cancelado porque a loja não confirmou a tempo.";
  }
  return retiradaNaLoja
    ? "Este pedido foi cancelado e não seguirá para retirada."
    : statusConfig.cancelled.description;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function OrderDetailsView({
  orderId,
  onBack,
  onNavigate,
  onRetomarPagamento,
}: OrderDetailsViewProps) {
  const onRealtimeFallbackRef = useRef<((payload: any) => void) | null>(null);
  const aoReceberEventoRealtime = useCallback((payload: any) => {
    onRealtimeFallbackRef.current?.(payload);
  }, []);
  const {
    orders,
    ordersLoadError,
    temMaisPedidosDoCliente,
    fetchUserOrders,
    verificarSeTemMaisPedidosDoCliente,
    updateOrderStatus,
    reenviarComprovante,
  } = useOrders(true, false, {
    onRealtimeEvent: aoReceberEventoRealtime,
  });
  const { config } = useStore();
  const { user, profile, loading: authLoading } = useAuth();
  const [order, setOrder] = useState<Order | null>(null);
  // O pedido na tela veio do RETRATO do rastreio sem conta (sessionStorage), e
  // não do servidor: o status é o de quando a pessoa consultou e não atualiza
  // sozinho. Guarda o horário da consulta (`null` = retrato antigo, sem hora).
  const [retratoDoConvidado, setRetratoDoConvidado] = useState<{
    consultadoEm: number | null;
  } | null>(null);
  // A conta DONA do pedido na tela (27/11/2026). Pedido que veio do retrato
  // não é desta conta: a consulta por e-mail + código existe também DENTRO da
  // conta (ConsultaSemContaNaConta) e acha pedido de outra conta. Ali a tela
  // é a do visitante — sem Cancelar, Retomar pagamento, Reenviar comprovante,
  // Devolução nem Avaliar (o servidor recusa todos: a dona é outra), e com o
  // "fale com a loja". Se a lista da conta traz o mesmo pedido, o retrato sai
  // (efeito da lista viva abaixo) e as ações voltam.
  // Exceção: o retrato traz o `user_id` do pedido. A cliente logada que
  // consultou o PRÓPRIO pedido e o abre com a lista da conta falhando ou vazia
  // é a dona — as ações dela não somem por causa do caminho que a trouxe.
  // Menos o "Reenviar comprovante" e a promessa de devolução automática na
  // pergunta do Cancelar: os dois dependem do que a cópia não traz.
  const retratoDaPropriaConta =
    !!user && !!order?.userId && order.userId === user.id;
  const contaDona = retratoDoConvidado && !retratoDaPropriaConta ? null : user;
  // Qual cor/tamanho cada linha do pedido mostrava na compra.
  const rotulosDasVariacoes = useRotulosDasVariacoes(order?.items);
  // O mesmo texto, por id da LINHA do pedido: é a chave que a folha de devolução
  // usa (`order_item_id`) para distinguir duas linhas do mesmo produto.
  const rotulosPorLinhaDoPedido = useMemo(() => {
    const porLinha: Record<string, string> = {};
    for (const linha of order?.items ?? []) {
      const rotulo = rotulosDasVariacoes[chaveDoRotuloDaVariacao(linha)];
      if (linha.id && rotulo) porLinha[linha.id] = rotulo;
    }
    return porLinha;
  }, [order?.items, rotulosDasVariacoes]);
  const [loading, setLoading] = useState(true);
  // Falha da busca pontual fallback (quando o pedido está fora da 1ª página de
  // 50 e a consulta direta por `id` + `user_id` falhou ou estourou 15 s). Sem
  // isto, `ordersLoadError` seria `null` (a 1ª página carregou) e a tela
  // mostraria falsamente "Pedido não encontrado".
  const [erroBuscaPontual, setErroBuscaPontual] = useState<string | null>(null);
  const [relendoPedido, setRelendoPedido] = useState(false);
  const relendoPedidoRef = useRef(false);
  const [isCancelling, setIsCancelling] = useState(false);
  // Espelho de `isCancelling` para o efeito que acompanha a lista (ele não
  // pode depender do estado: religar o efeito ao terminar o cancelamento
  // reaplicaria uma versão da lista que talvez ainda não tenha o desfecho).
  const cancelandoRef = useRef(false);
  // A última versão deste pedido que a lista emitiu ENQUANTO o cancelamento
  // durava (o efeito que acompanha a lista a guarda aqui em vez de aplicar).
  const emitidoDuranteOCancelamentoRef = useRef<Order | null>(null);
  const [copiedTracking, setCopiedTracking] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reviewedProductIds, setReviewedProductIds] = useState<Set<string>>(
    new Set(),
  );
  // A conferência de "quais itens já avaliei" falhou: sem saber, não se afirma
  // "0 de N" nem se oferece avaliar (a cliente avaliaria o mesmo produto de
  // novo). `tentativaDeConferir` refaz a consulta pelo botão "Tentar de novo".
  const [conferenciaFalhou, setConferenciaFalhou] = useState(false);
  const [conferindoAvaliacoes, setConferindoAvaliacoes] = useState(true);
  const [tentativaDeConferir, setTentativaDeConferir] = useState(0);
  const [reviewingItem, setReviewingItem] = useState<{
    productId: string;
    productName: string;
    // Redesenho 25/09/2026: quando a folha abre a partir de uma estrela do
    // cartão "O que achou da compra?", a nota já vem pré-selecionada — abrir
    // pelo botão "Escrever avaliação" deixa isto `undefined` (0 estrelas).
    rating?: number;
  } | null>(null);
  // Laudo de acessibilidade 05/09 (onda 3, item B5): guarda o botão
  // "Avaliar" que abriu a folha (há um por item do pedido) para devolver o
  // foco a ele quando a folha fechar.
  const avaliarTriggerRef = useRef<HTMLButtonElement | null>(null);
  // O foco volta DEPOIS de a folha sair do DOM (efeito abaixo): publicar troca
  // as estrelas por "Avaliado" e o botão de origem some no mesmo render. Sem
  // ele, o foco vai para o título do cartão de avaliação (tabIndex -1) em vez
  // de se perder em <body>.
  const devolverFocoRef = useRef<HTMLButtonElement | null | undefined>(
    undefined,
  );
  const tituloDoCartaoDeAvaliacaoRef = useRef<HTMLHeadingElement | null>(null);
  const fecharAvaliacao = useCallback(() => {
    devolverFocoRef.current = avaliarTriggerRef.current;
    setReviewingItem(null);
  }, []);
  // Fechar a folha desmonta o formulário e apaga o comentário escrito: com
  // texto digitado (o formulário avisa por `avaliacaoTemTextoRef`), fechar por
  // toque fora, Esc ou X vira uma pergunta. Publicar com sucesso fecha direto.
  const avaliacaoTemTextoRef = useRef(false);
  const [confirmandoDescarteAvaliacao, setConfirmandoDescarteAvaliacao] =
    useState(false);
  // Com o envio em curso a folha não fecha (nem pergunta): fechar e reabrir no
  // meio dele deixava avaliar o mesmo produto duas vezes. Quando o envio
  // confirma, o próprio onSuccess marca "Avaliado" e fecha.
  const avaliacaoEnviandoRef = useRef(false);
  const fecharAvaliacaoPerguntando = useCallback(() => {
    if (avaliacaoEnviandoRef.current) return;
    if (avaliacaoTemTextoRef.current) {
      setConfirmandoDescarteAvaliacao(true);
      return;
    }
    fecharAvaliacao();
  }, [fecharAvaliacao]);
  // O Voltar do aparelho faz o MESMO que o X: sem texto fecha a folha, com texto
  // faz a pergunta (e então a folha continua aberta: `false` devolve a entrada
  // que o Voltar consumiu). Com a pergunta na tela, Voltar é "Continuar
  // escrevendo".
  useVoltarFechaAFolha(reviewingItem !== null, () => {
    if (confirmandoDescarteAvaliacao) {
      setConfirmandoDescarteAvaliacao(false);
      return false;
    }
    // Enviando: a folha fica aberta, como quando pergunta.
    const naoVaiFechar =
      avaliacaoTemTextoRef.current || avaliacaoEnviandoRef.current;
    fecharAvaliacaoPerguntando();
    return !naoVaiFechar;
  });
  // Rodada 2 (Codex, 08/09, item 1): o foco continuava no botão "Avaliar"
  // de fora depois de abrir a folha — Esc não chegava a ela e o Tab
  // seguia percorrendo o fundo apesar do aria-modal. A folha agora se
  // autofoca ao montar e prende o Tab enquanto está aberta.
  const avaliacaoFolhaRef = useRef<HTMLDivElement | null>(null);
  const estiloDoTecladoDaAvaliacao = useFolhaSobeComOTeclado(
    'data-pedido-detalhe-dialogo="avaliacao"',
  );
  useEffect(() => {
    if (!reviewingItem) return;
    avaliacaoFolhaRef.current?.focus();
  }, [reviewingItem]);
  useEffect(() => {
    if (reviewingItem || devolverFocoRef.current === undefined) return;
    const alvo = devolverFocoRef.current;
    devolverFocoRef.current = undefined;
    if (alvo?.isConnected) alvo.focus();
    else tituloDoCartaoDeAvaliacaoRef.current?.focus();
  }, [reviewingItem]);

  // UI-191 (G10): a pergunta de cancelar é a caixa de confirmação da casa
  // (AlertDialog), não o `confirm()` do navegador. O texto é o MESMO de antes
  // (`textoConfirmarCancelamento`, a fonte única do que acontece com o
  // dinheiro em cada caso), mas é calculado a cada render a partir do pedido
  // VIVO: se a loja marcar "enviado" com a caixa aberta, a frase muda junto.
  // Guardar o texto no momento do clique deixaria "o dinheiro volta sozinho"
  // na tela de um pedido que já saiu.
  const [perguntandoCancelar, setPerguntandoCancelar] = useState(false);
  const botaoCancelarPedidoRef = useRef<HTMLButtonElement>(null);
  const tituloDoPedidoRef = useRef<HTMLHeadingElement>(null);

  // O MESMO critério mostra o botão "Cancelar Pedido" e mantém a caixa aberta.
  // Exige sessão: o convidado chega aqui pelo fallback de sessionStorage e
  // update_order_status_atomic recusa chamador sem auth.uid() (PEDIDO-010,
  // #115). 'pending'/'processing'/'shipping': o divisor da regra do Gabriel
  // (24/08/2026) é se o produto SAIU, não se foi pago -- 'delivered' fica fora,
  // é devolução, outro assunto.
  const podeCancelarPedido =
    Boolean(contaDona) &&
    order !== null &&
    ["pending", "processing", "shipping"].includes(order.status);

  useVoltarFechaAFolha(perguntandoCancelar && podeCancelarPedido, () =>
    setPerguntandoCancelar(false),
  );

  // Se o pedido deixa de ser cancelável com a caixa aberta (a loja marcou como
  // entregue), a caixa fecha junto com o botão e a pergunta é DESARMADA: sem
  // isso ela reabriria sozinha se o pedido voltasse a ser cancelável.
  useEffect(() => {
    if (!podeCancelarPedido) setPerguntandoCancelar(false);
  }, [podeCancelarPedido]);

  const textoDoCancelamentoDe = (pedido: Order): string => {
    // Regra do Gabriel (24/08/2026): o botão "Cancelar Pedido" aparece para
    // pedido 'pending', 'processing' OU 'shipping' com usuário logado — o
    // divisor é se o produto JÁ SAIU, não se foi pago. 'delivered' fica de
    // fora: produto entregue é devolução, outro assunto. Este é o espelho na
    // tela da mesma trava do servidor (validateStatusUpdate, useOrders.ts, e
    // update_order_status_atomic no banco).
    //
    // O aviso, por sua vez, ainda depende do pagamento. Desde 07/09/2026
    // (Task 1 do plano-mãe `20260907-plano-estorno-pelo-app.md`) o
    // cancelamento de um pedido PAGO e NÃO ENVIADO grava a linha de
    // devolução em `order_refunds` na MESMA transação, e o cron/edge
    // (`estornar-pagamento`, `reconciliar-pagamentos`) tocam o Mercado Pago
    // sozinhos a partir dela — a frase antiga ("o dinheiro NÃO volta
    // automaticamente") deixou de ser verdade para esse caso. O que
    // continua dependendo de alguém é o caso oposto: pedido JÁ ENVIADO,
    // onde a loja só devolve o dinheiro depois que o PRODUTO físico voltar.
    // `textoConfirmarCancelamento` (texto-estorno-do-cliente.ts) é a fonte
    // única dos textos possíveis (não pago / pago não enviado / pago já
    // enviado / pago na entrega / pago com retirada pronta).
    // `===` e nao `.includes()`: o array seria inferido como `string[]` e
    // aceitaria qualquer coisa, entao um rename futuro de `PaymentStatus`
    // quebraria os dois `switch` deste arquivo e passaria calado AQUI —
    // `pagamentoJaEntrou` viraria `false` para sempre e quem pagou voltaria
    // a ler o texto generico. Com `===` o TypeScript reprova (TS2678).
    const chavePagamento = paymentStatusKey(pedido.paymentStatus);
    const pagamentoJaEntrou =
      chavePagamento === "pago" ||
      chavePagamento === "pago_apos_expirar" ||
      chavePagamento === "recebido_na_entrega";
    // Retirada na loja pronta (`shipping` + `retiradaNaLoja`, mesmo critério de
    // `prontoParaRetirar` mais abaixo e de OrderList): ninguém enviou nada e a
    // cliente não tem produto para devolver — só o texto muda, a regra de
    // cancelar é a mesma.
    const retiradaPronta =
      pedido.retiradaNaLoja === true && pedido.status === "shipping";
    const jaFoiEnviado = pedido.status === "shipping" && !retiradaPronta;
    const pagamentoNaEntrega = chavePagamento === "recebido_na_entrega";
    return textoConfirmarCancelamento({
      pagamentoJaEntrou,
      jaFoiEnviado,
      retiradaPronta,
      pagamentoNaEntrega,
      // Enviado, cancelado e reativado: o servidor não abre a devolução
      // automática para ele, então o texto não pode prometê-la.
      cancelladoAposEnvio: pedido.cancelledAfterShipping === true,
      produtoJaVoltou: Boolean(pedido.returnedToSellerAt),
      retiradaNaLoja: pedido.retiradaNaLoja === true,
      // A cópia da consulta por código não traz `cancelled_after_shipping` nem
      // `returned_to_seller_at`: sem eles, a pergunta não promete a devolução
      // automática.
      envioDesconhecido: retratoDoConvidado !== null,
    });
  };

  const handleCancelOrder = () => {
    if (!order) return;
    setPerguntandoCancelar(true);
  };

  // O cancelamento de verdade: só roda depois do "sim" na caixa acima, e é
  // EXATAMENTE o caminho de antes (mesma chamada `updateOrderStatus`, mesmas
  // guardas de eco e de leitura do servidor) -- só a pergunta mudou de lugar.
  const executarCancelamento = async () => {
    if (!order) return;
    // Duplo toque no "sim": a caixa fica ~200 ms na tela enquanto some, com o
    // botão ainda clicável. Cancelamento em andamento = o segundo toque não
    // faz nada (o servidor já é seguro, mas a tela não pede duas vezes).
    if (cancelandoRef.current) return;
    cancelandoRef.current = true;
    emitidoDuranteOCancelamentoRef.current = null;
    setIsCancelling(true);
    haptic.medium();
    try {
      // A etapa que a tela mostrava (a mesma da frase de dinheiro da caixa)
      // vai junto: se a loja já andou com o pedido em outro aparelho, o
      // servidor responde "mudou" e nada é cancelado com regras que a cliente
      // não leu (ex.: pedido enviado, que pede devolver o produto).
      await updateOrderStatus(
        order.id,
        "cancelled",
        undefined,
        false,
        order.status,
        // O pagamento que a tela exibia: pago no meio vira "mudou", nunca um
        // cancelamento de pedido que a cliente não sabia que estava pago.
        order.paymentStatus
          ? { pagamentoEsperado: order.paymentStatus }
          : undefined,
      );
      setOrder((prev) => (prev ? { ...prev, status: "cancelled" } : null));
    } catch (error) {
      console.error("Failed to cancel order:", error);
      // S1 (04/10/2026): o pedido NÃO foi cancelado e o aviso já saiu (o
      // hook mostrou o desfecho da edge). Pago no meio ou mudou: relê do
      // servidor para a tela mostrar o estado de verdade (o pago aparece
      // quando a confirmação do Mercado Pago chegar). Em análise e "tente de
      // novo" não mudam nada na tela.
      if (
        error instanceof ErroCancelamentoNaoConcluido &&
        (error.desfecho === "ja_pago" || error.desfecho === "mudou")
      ) {
        void loadOrder();
      }
    } finally {
      cancelandoRef.current = false;
      setIsCancelling(false);
      // O que a lista emitiu DURANTE o cancelamento ficou guardado (o efeito
      // que acompanha a lista não mexe na tela enquanto ele dura, e não roda
      // de novo ao terminar). Pior caso: o pagamento é confirmado e o eco do
      // cancelamento chega dentro da janela — sem isto a tela ficava em
      // "cancelado, se o pagamento ainda estiver aberto não pague" com o
      // dinheiro já dentro, até a próxima mudança na lista. Aplica-se só o
      // que de fato foi emitido (lista parada = nada muda: uma lista que
      // ainda não refletiu o cancelamento não desfaz o `cancelled` que acabou
      // de ser gravado) e pela MESMA regra de versão do efeito: mais velha
      // nunca ganha, sem nova busca.
      // (O `as` é porque o TypeScript lembra do `= null` do começo da função e
      // não enxerga que o efeito pode ter gravado outra coisa no meio.)
      const emitidoNoMeio =
        emitidoDuranteOCancelamentoRef.current as Order | null;
      emitidoDuranteOCancelamentoRef.current = null;
      // Aqui a regra é MAIS ESTRITA que a do efeito: só vale versão com
      // `updatedAt` ESTRITAMENTE mais novo que o da tela. A atualização
      // otimista do hook (cancelado na lista, mesma data) e uma busca velha
      // (pendente, mesma data) emitidas no meio têm a data da tela — "mesma
      // data, conteúdo diferente ganha" (a regra do efeito, que serve ao
      // cancelamento otimista e ao desfazer dele) faria a busca velha
      // regredir a tela de "cancelado" para pedido aberto, e a otimista
      // sozinha mostraria "cancelado" depois de um cancelamento que falhou.
      // O eco REAL do servidor sempre avança a data
      // (`update_order_status_atomic` grava `updated_at = NOW()`). Data
      // ausente ou ilegível dá NaN, e `NaN >` nunca é verdade: não aplica.
      if (emitidoNoMeio) {
        setOrder((prev) =>
          prev &&
          prev.id === emitidoNoMeio.id &&
          Date.parse(emitidoNoMeio.updatedAt) > Date.parse(prev.updatedAt)
            ? escolherVersaoDoPedido(prev, emitidoNoMeio)
            : prev,
        );
      }
    }
  };

  // `orders` fica num ref, e NÃO nas dependências do useCallback abaixo.
  //
  // O que acontecia antes (PEDIDO-040, #84): `loadOrder` dependia de `orders`,
  // o efeito dependia de `loadOrder`, e `fetchUserOrders` trocava a referência
  // de `orders` a cada volta — inclusive devolvendo `[]` para quem nunca
  // comprou. Cada volta recriava o callback, que redisparava o efeito, que
  // fazia outra requisição: loop infinito no Supabase com o spinner girando
  // para sempre. A outra metade da correção está no `setOrders` do
  // `useOrders.ts`, que agora devolve a mesma referência quando nada mudou.
  //
  // O ref é atualizado num efeito, e não durante o render: escrever em ref no
  // meio do render é o que o React desaconselha em modo concorrente. O valor
  // inicial já vem do cache do localStorage (`useOrders.ts:117-133`), que é o
  // que o passo 1 abaixo precisa.
  const ordersRef = useRef(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  const orderAtualRef = useRef<Order | null>(order);
  useEffect(() => {
    orderAtualRef.current = order;
  }, [order]);

  const retratoDoConvidadoRef = useRef(retratoDoConvidado);
  useEffect(() => {
    retratoDoConvidadoRef.current = retratoDoConvidado;
  }, [retratoDoConvidado]);

  const temMaisPedidosDoClienteRef = useRef(Boolean(temMaisPedidosDoCliente));
  useEffect(() => {
    temMaisPedidosDoClienteRef.current = Boolean(temMaisPedidosDoCliente);
  }, [temMaisPedidosDoCliente]);

  const ordersLoadErrorRef = useRef<string | null>(ordersLoadError ?? null);
  useEffect(() => {
    ordersLoadErrorRef.current = ordersLoadError ?? null;
  }, [ordersLoadError]);

  const desmontadoRef = useRef(false);
  const fallbackAbortControllerRef = useRef<AbortController | null>(null);
  const buscaPontualGeracaoRef = useRef(0);
  useEffect(() => {
    desmontadoRef.current = false;
    return () => {
      desmontadoRef.current = true;
      buscaPontualGeracaoRef.current += 1;
      fallbackAbortControllerRef.current?.abort();
      fallbackAbortControllerRef.current = null;
    };
  }, []);

  const userIdAtualRef = useRef<string | null>(user?.id ?? null);
  useEffect(() => {
    userIdAtualRef.current = user?.id ?? null;
    buscaPontualGeracaoRef.current += 1;
    fallbackAbortControllerRef.current?.abort();
    fallbackAbortControllerRef.current = null;
    setErroBuscaPontual(null);
  }, [user?.id]);

  // Uma consulta antiga pode seguir a substituta mesmo após trocar de pedido.
  const orderIdAtualRef = useRef<string | null>(orderId);
  useEffect(() => {
    orderIdAtualRef.current = orderId;
    buscaPontualGeracaoRef.current += 1;
    fallbackAbortControllerRef.current?.abort();
    fallbackAbortControllerRef.current = null;
    setErroBuscaPontual(null);
    relendoPedidoRef.current = false;
    setRelendoPedido(false);
    setCopiedTracking(false);
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    return () => {
      orderIdAtualRef.current = null;
      fallbackAbortControllerRef.current?.abort();
      fallbackAbortControllerRef.current = null;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, [orderId]);

  // Mantém atualizado ao vivo o pedido carregado via busca pontual fallback
  // (que não está na 1ª página de `orders`). Pedidos presentes em `orders`
  // continuam sendo acompanhados pelo efeito de `doPedidoNaLista`, abaixo.
  useEffect(() => {
    onRealtimeFallbackRef.current = (payload: any) => {
      if (
        payload?.eventType !== "UPDATE" ||
        !payload?.new?.id ||
        !mesmoIdDePedido(payload.new.id, orderId)
      ) {
        return;
      }
      if (ordersRef.current.some((o) => mesmoIdDePedido(o.id, orderId))) {
        return;
      }
      if (cancelandoRef.current) {
        const atual = orderAtualRef.current;
        if (atual && mesmoIdDePedido(atual.id, orderId)) {
          emitidoDuranteOCancelamentoRef.current = mesclarAtualizacaoRealtime(
            atual,
            payload.new,
          );
        }
        return;
      }
      setOrder((prev) =>
        prev && mesmoIdDePedido(prev.id, orderId)
          ? mesclarAtualizacaoRealtime(prev, payload.new)
          : prev,
      );
    };
    return () => {
      onRealtimeFallbackRef.current = null;
    };
  }, [orderId]);

  const loadOrder = useCallback(async () => {
    const geracaoDaBusca = ++buscaPontualGeracaoRef.current;
    fallbackAbortControllerRef.current?.abort();
    fallbackAbortControllerRef.current = null;
    setErroBuscaPontual(null);

    const idLimpo = orderId.trim();
    if (!idLimpo) {
      setLoading(false);
      return;
    }

    const userIdNaChamada = userIdAtualRef.current;
    // 1. Pinta com o que já está em memória (vem do cache do localStorage ou do
    //    próprio pedido já carregado via busca pontual na mesma conta), para a
    //    tela não ficar branca nem piscar spinner enquanto a rede revalida.
    //
    //    Todo `setOrder` que traz uma versão de FORA (esta, e a do passo 2)
    //    passa por `escolherVersaoDoPedido`: a tela pode já ter recebido uma
    //    versão mais nova pela lista do tempo real (efeito logo abaixo), e a
    //    resposta de uma busca que nasceu antes do pagamento não a desfaz.
    const pedidoJaNaTela =
      orderAtualRef.current &&
      mesmoIdDePedido(orderAtualRef.current.id, orderId) &&
      !retratoDoConvidadoRef.current &&
      (!userIdNaChamada || orderAtualRef.current.userId === userIdNaChamada)
        ? orderAtualRef.current
        : undefined;
    const emMemoria =
      ordersRef.current.find((o) => mesmoIdDePedido(o.id, orderId)) ??
      pedidoJaNaTela;
    if (emMemoria) {
      setOrder((prev) =>
        prev ? escolherVersaoDoPedido(prev, emMemoria) : emMemoria,
      );
      setLoading(false);
    } else {
      setLoading(true);
    }

    // 2. Revalida no servidor SEMPRE, uma vez por abertura. Antes, ter cache
    //    fazia a tela pular esta busca e nunca mais conferir o status do
    //    pedido com o banco.
    //
    //    `aguardarSubstituta`: se esta busca for CANCELADA por outra (a recarga
    //    ao voltar ao app), o `[]` dela não prova que o pedido não existe. Com
    //    a opção o hook devolve o que a busca substituta trouxer, e a tela
    //    segue em "Sincronizando" até lá -- "Pedido não encontrado" só vem de
    //    uma resposta que de fato chegou sem este pedido.
    const doServidor = await fetchUserOrders(false, {
      aguardarSubstituta: true,
    });
    if (
      desmontadoRef.current ||
      orderIdAtualRef.current !== orderId ||
      userIdAtualRef.current !== userIdNaChamada ||
      buscaPontualGeracaoRef.current !== geracaoDaBusca
    ) {
      return;
    }
    let encontrado = doServidor.find((o) => mesmoIdDePedido(o.id, orderId));

    // 2.5. Busca pontual fallback para cliente autenticada quando a 1ª página
    //      de 50 pedidos ficou truncada (ex.: pedido nº 55 aberto por link ou
    //      notificação). Só roda quando há mais páginas além da 1ª — contas com
    //      <= 50 pedidos já receberam todos em `doServidor`, evitando 1 query
    //      desnecessária no banco na escala de 300 lojas.
    const podeEstarEmOutraPagina =
      typeof verificarSeTemMaisPedidosDoCliente === "function"
        ? verificarSeTemMaisPedidosDoCliente()
        : Boolean(temMaisPedidosDoClienteRef.current) &&
          !ordersLoadErrorRef.current;

    if (!encontrado && userIdNaChamada && podeEstarEmOutraPagina) {
      const controladorFallback = new AbortController();
      fallbackAbortControllerRef.current = controladorFallback;
      const idConsulta = UUID_REGEX.test(idLimpo)
        ? idLimpo.toLowerCase()
        : idLimpo;
      try {
        const consultaBase = supabase
          .from("marketplace_orders")
          .select(SELECT_PEDIDOS_CLIENTE)
          .eq("id", idConsulta)
          .eq("user_id", userIdNaChamada);
        const consultaComSinal =
          typeof (consultaBase as { abortSignal?: unknown }).abortSignal ===
          "function"
            ? consultaBase.abortSignal(controladorFallback.signal)
            : consultaBase;
        const consultaFinal =
          typeof (consultaComSinal as { maybeSingle?: unknown }).maybeSingle ===
          "function"
            ? consultaComSinal.maybeSingle()
            : consultaComSinal;
        const { data: linhaUnica, error: erroUnico } = await aguardarComPrazo(
          Promise.resolve(consultaFinal),
          PRAZO_BUSCA_PONTUAL_PEDIDO_MS,
          () => erroDeConsultaSemResposta(),
        );
        if (
          desmontadoRef.current ||
          orderIdAtualRef.current !== orderId ||
          userIdAtualRef.current !== userIdNaChamada ||
          buscaPontualGeracaoRef.current !== geracaoDaBusca
        ) {
          return;
        }
        if (erroUnico) {
          // Erro 22P02 = sintaxe inválida de UUID: o pedido não existe no banco
          // (não é falha de rede nem recuperável com "Tentar de novo").
          if ((erroUnico as { code?: string }).code !== "22P02") {
            throw erroUnico;
          }
        } else if (linhaUnica && !Array.isArray(linhaUnica)) {
          const registro = linhaUnica as { id?: string; user_id?: string };
          if (
            mesmoIdDePedido(registro.id, idLimpo) &&
            registro.user_id === userIdNaChamada
          ) {
            encontrado = mapOrderFromDB(linhaUnica as any);
          }
        }
      } catch (err: any) {
        const buscaDescartada =
          desmontadoRef.current ||
          orderIdAtualRef.current !== orderId ||
          userIdAtualRef.current !== userIdNaChamada ||
          buscaPontualGeracaoRef.current !== geracaoDaBusca;
        if (buscaDescartada) {
          return;
        }
        // Só trata como cancelamento silencioso quando o NOSSO AbortController
        // disparou o aborto. Um AbortError externo (troca Wi-Fi/4G, proxy ou
        // suspensão do SO) com geração vigente precisa cair no erro recuperável
        // e liberar `loading` (nunca congelar em "Sincronizando pedido…").
        if (controladorFallback.signal.aborted) {
          if (
            !desmontadoRef.current &&
            buscaPontualGeracaoRef.current === geracaoDaBusca
          ) {
            setLoading(false);
          }
          return;
        }
        if (ehConsultaSemResposta(err)) controladorFallback.abort();
        console.error("Error fetching fallback order by id:", err);
        setErroBuscaPontual(MENSAGEM_FALHA_AO_CARREGAR_PEDIDOS);
      } finally {
        if (fallbackAbortControllerRef.current === controladorFallback) {
          fallbackAbortControllerRef.current = null;
        }
      }
    }

    // 3. Convidado que rastreou pedido por OTP não tem linha em
    //    marketplace_orders para o user_id dele; o pedido fica no
    //    sessionStorage.
    //    `lerRetratoDoConvidado` devolve null para retrato vencido ou do
    //    formato antigo (sem horário) e nunca lança.
    let doRetrato: { consultadoEm: number | null } | null = null;
    if (!encontrado) {
      const retrato = lerRetratoDoConvidado();
      const noRetrato = retrato?.pedidos.find((o) =>
        mesmoIdDePedido(o?.id, orderId),
      );
      if (retrato && noRetrato) {
        encontrado = noRetrato;
        doRetrato = { consultadoEm: retrato.consultadoEm };
      }
    }

    // Se a revalidação não achou nada mas havia algo em memória, mantém o que
    // está na tela: melhor um dado de um segundo atrás do que piscar para
    // "pedido não encontrado" por causa de uma resposta abortada.
    // Busca que termina VAZIA (cancelada por outra busca, por exemplo) nunca
    // apaga um pedido que a tela já tem: `novo ?? prev`. Pedido que de fato
    // não existe chega aqui sem pedido do MESMO id e continua "não encontrado".
    if (encontrado || !emMemoria) {
      // Só o pedido que veio do retrato leva o aviso de "pode ter mudado".
      setRetratoDoConvidado(doRetrato);
      const novo = encontrado ?? null;
      setOrder((prev) =>
        novo && prev
          ? escolherVersaoDoPedido(prev, novo)
          : (novo ?? (mesmoIdDePedido(prev?.id, orderId) ? prev : null)),
      );
    }
    if (
      !desmontadoRef.current &&
      buscaPontualGeracaoRef.current === geracaoDaBusca
    ) {
      setLoading(false);
    }
  }, [orderId, fetchUserOrders, verificarSeTemMaisPedidosDoCliente]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  // O retrato venceu (15 min) com o detalhe aberto: o pedido está nesta tela em
  // estado, então endereço e dados da compra seguiam à vista de quem usar o
  // aparelho depois. Mesma régua e mesmos gatilhos da lista na CartView
  // (`retratoVenceu`; o relógio sozinho não basta, ele dorme com o aparelho):
  // o pedido sai da memória, a leitura apaga o retrato vencido do aparelho e a
  // tela volta para a lista, que manda consultar de novo.
  const consultadoEm = retratoDoConvidado?.consultadoEm ?? null;
  useEffect(() => {
    if (consultadoEm === null) return;
    const soltar = () => {
      setOrder(null);
      setRetratoDoConvidado(null);
      lerRetratoDoConvidado();
      onBack();
    };
    if (retratoVenceu(consultadoEm)) {
      soltar();
      return;
    }
    const aoVoltarAoPrimeiroPlano = () => {
      if (
        document.visibilityState === "visible" &&
        retratoVenceu(consultadoEm)
      ) {
        soltar();
      }
    };
    document.addEventListener("visibilitychange", aoVoltarAoPrimeiroPlano);
    const relogio = setTimeout(
      soltar,
      consultadoEm + PRAZO_DO_RETRATO_MS - Date.now() + 1,
    );
    return () => {
      clearTimeout(relogio);
      document.removeEventListener("visibilitychange", aoVoltarAoPrimeiroPlano);
    };
  }, [consultadoEm, onBack]);

  // A tela acompanha o pedido enquanto ele está aberto. A cliente paga o PIX
  // no app do banco e volta aqui: o tempo real já atualizou o pedido na lista
  // `orders`, mas a tela só lia a lista na abertura (`loadOrder`) e ficava em
  // "Aguardando pagamento", com o "Retomar pagamento", até sair e voltar.
  //
  // O efeito depende da REFERÊNCIA do pedido na lista, não da lista: o
  // `setOrders` do hook mantém a mesma referência de quem não mudou quando a
  // mudança vem do tempo real, então só dispara quando ESTE pedido mudou —
  // outro pedido mudando não mexe aqui. Nem toda atualização é assim: o
  // `fetchUserOrders` troca a lista INTEIRA (objetos novos para todo mundo), e
  // aí o efeito dispara com conteúdo igual; quem absorve isso é o comparador
  // por conteúdo de `escolherVersaoDoPedido`, que devolve a mesma referência e
  // não deixa o React refazer nada. Nenhuma busca nova é feita (nada de laço)
  // e a tela não volta ao carregamento: é um `setOrder` funcional, e o
  // comparador também descarta versão mais velha.
  //
  // Durante o cancelamento (`cancelandoRef`) a lista não mexe na tela: o hook
  // aplica o cancelamento na lista de forma otimista e, se o servidor recusar,
  // desfaz — quem decide o que a tela mostra nesse intervalo é o
  // `handleCancelOrder`, que no fim grava `cancelled`, relê o servidor e
  // aplica o que a lista emitiu no meio (guardado em
  // `emitidoDuranteOCancelamentoRef`).
  const doPedidoNaLista = orders.find((o) => mesmoIdDePedido(o.id, orderId));
  useEffect(() => {
    if (!doPedidoNaLista) return;
    // A lista viva trouxe o pedido: o status daqui em diante é o do servidor,
    // não o do retrato do rastreio.
    setRetratoDoConvidado(null);
    if (cancelandoRef.current) {
      emitidoDuranteOCancelamentoRef.current = doPedidoNaLista;
      return;
    }
    setOrder((prev) => {
      // Sem pedido na tela (a busca da abertura foi cancelada e voltou vazia),
      // adota o que a lista trouxe.
      if (!prev) return doPedidoNaLista;
      if (prev.id !== doPedidoNaLista.id) return prev;
      const escolhida = escolherVersaoDoPedido(prev, doPedidoNaLista);
      if (escolhida !== doPedidoNaLista) return escolhida;
      // A linha do tempo real não traz itens nem endereço: o que só a
      // abertura do pedido trouxe não some da tela. Se, com isso, o conteúdo
      // fica igual ao da tela, o comparador devolve a mesma referência.
      return escolherVersaoDoPedido(
        prev,
        manterItensEEnderecoDaTela(prev, doPedidoNaLista),
      );
    });
  }, [doPedidoNaLista]);

  // Outro pedido na tela = outras avaliações: o conjunto do anterior não pode
  // aparecer como "Avaliado" no novo. Reseta pelo ID (e não pelo objeto), senão
  // cada revalidação do mesmo pedido piscaria os botões "Avaliar".
  const pedidoIdAtual = order?.id;
  useEffect(() => {
    setReviewedProductIds(new Set());
    setConferenciaFalhou(false);
    setConferindoAvaliacoes(true);
  }, [pedidoIdAtual]);

  useEffect(() => {
    if (!contaDona || !order || order.status !== "delivered") return;

    // Resposta velha não sobrescreve a nova: se o pedido mudou (ou a tela
    // saiu) antes da consulta voltar, o efeito já foi limpo e ignora o dado.
    let cancelado = false;

    const checkIfReviewed = async () => {
      setConferindoAvaliacoes(true);
      try {
        // Item sem produto vinculado (`productId` vazio: o produto saiu do
        // catálogo) não tem como ser avaliado e não entra na consulta. Sem
        // nenhum item avaliável não há o que conferir: zera o conjunto e o
        // aviso de falha em vez de consultar uma lista vazia.
        const productIds = Array.from(
          new Set(order.items.map((item) => item.productId).filter(Boolean)),
        );
        if (productIds.length === 0) {
          setReviewedProductIds(new Set());
          setConferenciaFalhou(false);
          return;
        }
        const avaliados: string[] = [];
        // Cem ids por endereço, sem ultrapassar o limite do gateway.
        for (let i = 0; i < productIds.length; i += 100) {
          const lote = productIds.slice(i, i + 100);
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("reviews" as any)
                .select("product_id")
                .eq("user_id", contaDona.id)
                .in("product_id", lote),
            ),
            15000,
            erroDeConsultaSemResposta,
          );

          if (cancelado) return;
          if (error || !data) {
            setConferenciaFalhou(true);
            return;
          }
          for (const r of data as unknown as Array<{ product_id: string }>) {
            avaliados.push(r.product_id);
          }
        }

        if (cancelado) return;
        const reviewedSet = new Set<string>(avaliados);
        setReviewedProductIds((atuais) => new Set([...atuais, ...reviewedSet]));
        setConferenciaFalhou(false);
      } catch (e) {
        if (!cancelado) {
          console.error("Failed to check existing reviews:", e);
          setConferenciaFalhou(true);
        }
      } finally {
        if (!cancelado) setConferindoAvaliacoes(false);
      }
    };

    checkIfReviewed();

    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contaDona?.id, order, tentativaDeConferir]);

  // Brief "o app não mente quando copia" (08/09/2026): copiava sem
  // await/catch e já comemorava mesmo quando a cópia falhava (permissão
  // negada, janela sem foco, API ausente) — mesma família do laudo 0109 (A-8)
  // que corrigiu OrderDetail.tsx (painel). `copiarParaClipboard` devolve
  // `false` quando a API recusa, e aí o aviso é de erro, não de sucesso.
  //
  // UI-191 (G6): copia o número que o chip ESCREVE (#3884BE, os 6 finais), não
  // o id interno de 36 caracteres.
  const handleCopyId = async () => {
    const ok = await copiarParaClipboard(numeroDoPedido(orderId));
    if (!ok) {
      toast.error(
        "Não foi possível copiar. Selecione o texto e copie manualmente.",
      );
      return;
    }
    toast.success("Número do pedido copiado");
    haptic.light();
  };

  /**
   * Código de rastreio, já descartado o que não serve para rastrear (#105).
   *
   * O campo do painel é texto livre: a lojista salva, apaga e volta a salvar, e
   * o que sobra no banco é `""` ou espaço. Bloco "Código de Rastreio" em branco
   * é pior que bloco nenhum — parece que o envio saiu e não saiu.
   */
  const codigoDeRastreio =
    normalizarCodigoDeRastreio(order?.trackingCode ?? "") || null;
  const linkDoRastreio = linkDeRastreioDeCodigoValido(codigoDeRastreio ?? "");

  const handleCopyTracking = async () => {
    if (!codigoDeRastreio) return;
    const idDaCopia = orderId;
    const ok = await copiarParaClipboard(codigoDeRastreio);
    if (orderIdAtualRef.current !== idDaCopia) return;
    if (!ok) {
      toast.error(
        "Não foi possível copiar. Selecione o texto e copie manualmente.",
      );
      return;
    }
    setCopiedTracking(true);
    toast.success("Código de rastreio copiado!");
    haptic.light();
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = globalThis.setTimeout(() => {
      copiedTimerRef.current = null;
      if (orderIdAtualRef.current === idDaCopia) {
        setCopiedTracking(false);
      }
    }, 2000);
  };

  // O ÚNICO montador do link do WhatsApp da loja nesta tela: o "Falar com a
  // loja" e o "A peça da troca veio com problema" mudam só o texto.
  const abrirWhatsappDaLoja = (message: string) => {
    let phone = limparTelefoneBrasileiro(config.whatsappNumber);
    if (phone.length === 11 || phone.length === 10) {
      phone = `55${phone}`;
    }
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    abrirWhatsapp(url);
    haptic.light();
  };

  const handleWhatsAppSupport = () =>
    abrirWhatsappDaLoja(
      `Olá! Tenho uma dúvida sobre meu pedido #${numeroDoPedido(orderId)}.`,
    );

  const avisarPecaDaTrocaComProblema = (protocolo: string) =>
    abrirWhatsappDaLoja(
      `Olá! A peça que recebi na troca do pedido #${numeroDoPedido(orderId)} (protocolo ${protocolo}) veio com problema.`,
    );

  // Decisão de 30/08 (PRs #358-#365, "sem número, o botão some") chegou ao
  // ProductView mas não aqui — laudo 31/08 (C1): com a sentinela de fábrica
  // morta, `wa.me/` sem destinatário é link quebrado na tela de PÓS-VENDA.
  // Mesma régua do ProductView: menos de 10 dígitos, sem botão.
  const lojaTemWhatsappAgora = lojaTemWhatsapp(config.whatsappNumber);

  // Laudo 0109 (B2): o comprovante saía só pela chamada solta do navegador
  // na hora da compra — rede caída ou aba fechada no segundo errado e o
  // e-mail nunca chegava, sem retry e sem ninguém saber. A trava de "um
  // e-mail por pedido" é do banco (`reivindicar_email_de_confirmacao`), e
  // os desfechos dela viram frases honestas: enviado de novo, já tinha
  // saido, loja sem e-mail configurado, ou falha de agora.
  const [isResendingReceipt, setIsResendingReceipt] = useState(false);
  const reenviandoComprovanteRef = useRef(false);
  const handleResendReceipt = async () => {
    if (!order || reenviandoComprovanteRef.current || isResendingReceipt)
      return;
    reenviandoComprovanteRef.current = true;
    setIsResendingReceipt(true);
    try {
      const desfecho = await reenviarComprovante(order.id);
      if (desfecho.ok) {
        toast.success(
          "Comprovante reenviado! Confira a caixa de entrada do e-mail deste pedido.",
        );
      } else if (desfecho.motivo === "ja_enviado") {
        toast.info("O comprovante deste pedido já foi enviado por e-mail.");
      } else if (desfecho.motivo === "teto_diario") {
        toast.error(
          "A loja atingiu o limite de e-mails de hoje. Tente de novo mais tarde.",
        );
      } else if (desfecho.motivo === "sem_remetente") {
        toast.error(
          "A loja ainda não configurou o envio de e-mails. Fale com o lojista.",
        );
      } else if (desfecho.motivo === "sem_resposta") {
        // Prazo da tela estourado: o e-mail pode ter saído. Nem "reenviado",
        // nem "não conseguimos": manda conferir antes de tentar de novo.
        toast.error(MENSAGEM_REENVIO_DO_COMPROVANTE_SEM_RESPOSTA);
      } else {
        toast.error(
          "Não conseguimos reenviar o comprovante agora. Tente de novo em instantes.",
        );
      }
    } finally {
      reenviandoComprovanteRef.current = false;
      setIsResendingReceipt(false);
    }
  };

  // Só pedido `cancelled` com pagamento ONLINE confirmado (`pago` ou
  // `pago_apos_expirar` — via `paymentStatusKey`) tem devolução para
  // mostrar: `recebido_na_entrega` nunca passou pelo Mercado Pago, e para
  // qualquer outro estado a pergunta "cadê meu dinheiro?" nem se aplica. O
  // hook é chamado INCONDICIONAL (regra do React: hook não vai atrás de
  // `if`) — `order` pode ser `null` no primeiro render, antes de qualquer
  // pedido ter carregado, e é por isso que `mostrarDevolucao` usa `order?.`.
  const chaveDoPagamento = paymentStatusKey(order?.paymentStatus);
  // `estornado` entra só para mostrar o valor da devolução CONCLUÍDA: é o
  // estado em que o pagamento vira quando o reembolso termina, e sem ler o
  // livro a frase "Devolução concluída: R$ X" nunca aparecia.
  const mostrarDevolucao =
    order?.status === "cancelled" &&
    (chaveDoPagamento === "pago" ||
      chaveDoPagamento === "pago_apos_expirar" ||
      chaveDoPagamento === "estornado");
  // Sem sessão dona (visitante ou consulta por código de outra conta), a RLS
  // de `order_refunds` devolveria `[]` sem erro — pareceria "lido e sem
  // devolução". O hook só consulta com `contaDona`.
  const podeLerDevolucao = mostrarDevolucao && Boolean(contaDona);
  const {
    linhas: linhasDevolucao,
    lido: devolucaoLida,
    desistiu: devolucaoDesistiu,
  } = useDevolucaoDoPedidoCliente(
    orderId,
    podeLerDevolucao,
    order?.paymentStatus,
    order?.valorEstornado,
  );
  const leituraDaDevolucao: LeituraDaDevolucao = devolucaoLida
    ? "lida"
    : devolucaoDesistiu
      ? "falhou"
      : "conferindo";

  // Devolução/troca de produto ENTREGUE (plano 2026-09-26, seção
  // "Devoluções") — outro assunto que a devolução de DINHEIRO de pedido
  // cancelado logo acima (`useDevolucaoDoPedidoCliente`, ledger
  // `order_refunds`). Só pedido `delivered` e só com sessão: as RPCs
  // exigem `auth.uid()` dono do pedido, e o convidado que rastreou por OTP
  // não tem. Mesma regra do hook de cima: chamado sempre, ligado por flag.
  const podeUsarDevolucao = order?.status === "delivered" && !!contaDona;
  const devolucaoDoProduto = useDevolucaoCliente(orderId, podeUsarDevolucao);
  // Abrir o pedido apaga do sino os avisos dele — depois de a devolução já
  // estar relida por causa deles (senão a pista some antes de a tela mudar).
  useMarcarAvisosDoPedidoComoLidos(orderId, devolucaoDoProduto.aguardandoAviso);
  const lojaInformouDevolucao = useLojaInformouADevolucao(orderId);
  const [pedindoDevolucao, setPedindoDevolucao] = useState(false);

  const linkIncompleto = !orderId.trim();
  // Sessão ainda sendo verificada e nenhum pedido na tela: não é "sem conta"
  // ainda, e o convite de login abaixo não pode piscar para quem está logada.
  if (!linkIncompleto && (loading || (authLoading && !user && !order))) {
    return (
      <div
        data-pedido-detalhe="carregando"
        className="flex min-h-full flex-col items-center justify-center space-y-4 bg-zinc-50/30"
      >
        <div className="size-12 animate-spin rounded-full border-4 border-zinc-900 border-t-transparent" />
        <p className="text-sm font-semibold text-zinc-500">
          Sincronizando pedido…
        </p>
      </div>
    );
  }

  if (linkIncompleto || !order) {
    // Sem conta aberta (sessão vencida, aviso aberto em outro aparelho) o
    // pedido não é "inexistente": a lista dele só aparece para quem entrou.
    // O convidado que rastreou por código já achou o pedido no sessionStorage
    // acima e nem chega aqui. Falha de rede continua sendo falha de rede.
    const falhaDeCarregamento =
      !linkIncompleto && Boolean(ordersLoadError || erroBuscaPontual);
    const semConta = !linkIncompleto && !user && !falhaDeCarregamento;
    return (
      <div
        data-pedido-detalhe="indisponivel"
        className="flex min-h-full flex-col items-center justify-center bg-white p-8 text-center"
      >
        <div className="mb-6 flex size-20 items-center justify-center rounded-[2.5rem] bg-zinc-100">
          <XCircle className="size-10 text-zinc-300" />
        </div>
        <h2 className="mb-2 text-xl font-black tracking-tighter text-zinc-900">
          {linkIncompleto
            ? "Este link de pedido está incompleto"
            : falhaDeCarregamento
              ? "Não conseguimos carregar agora"
              : semConta
                ? "Entre na conta para ver este pedido"
                : "Pedido não encontrado"}
        </h2>
        <p className="mb-8 text-sm font-medium leading-relaxed text-zinc-500">
          {linkIncompleto
            ? "Volte aos seus pedidos para encontrar a compra que procura."
            : falhaDeCarregamento
              ? "Verifique sua conexão e tente de novo."
              : semConta
                ? "Seu pedido está salvo na sua conta. Entre para ver os detalhes."
                : "Não conseguimos localizar as informações deste pedido em nosso sistema."}
        </p>
        {semConta && (
          <button
            onClick={() => onNavigate("auth", orderId)}
            className="mb-3 h-12 rounded-2xl bg-zinc-900 px-8 text-sm font-bold text-white transition-all active:scale-95"
          >
            Entrar
          </button>
        )}
        {falhaDeCarregamento && (
          <button
            onClick={() => {
              void loadOrder();
            }}
            className="mb-3 h-12 rounded-2xl bg-zinc-900 px-8 text-sm font-bold text-white transition-all active:scale-95"
          >
            Tentar de novo
          </button>
        )}
        <button
          onClick={onBack}
          className="h-12 rounded-2xl bg-zinc-900 px-8 text-sm font-bold text-white transition-all active:scale-95"
        >
          Voltar aos pedidos
        </button>
      </div>
    );
  }

  // O CHECK do banco (marketplace_orders_status_check, baseline
  // 20260806000000:3981) aceita SEIS status: pending, processing, shipping,
  // delivered, cancelled, new. Este `statusConfig` (linha 43) só conhece os
  // CINCO do type `OrderStatus` — falta 'new'. A migration
  // 20260327000003_sync_order_status_constraint.sql migrou todo pedido
  // 'new' para 'pending' (linhas 20-24) e manteve 'new' no CHECK só por
  // compatibilidade histórica: hoje há 0 pedidos nesse estado, mas o banco
  // continua aceitando o valor, e sem o `|| statusConfig.pending` esta tela
  // fica em branco se um chegar. Mesma guarda de OrderList.tsx:209.
  const prontoParaRetirar =
    order.retiradaNaLoja === true && order.status === "shipping";
  const jaRetirado =
    order.retiradaNaLoja === true && order.status === "delivered";
  const noBalcao = order.canal === "presencial";
  // Compra para outra pessoa ("Quem vai receber"): só entrega em casa tem quem receba.
  const quemRecebe =
    noBalcao || order.retiradaNaLoja
      ? ""
      : quemVaiReceberSeForOutro(
          order.customer.name,
          order.customer.recipientName,
        );
  const compraNaLoja = noBalcao && order.status === "delivered";
  const currentStatus = prontoParaRetirar
    ? PRONTO_PARA_RETIRAR
    : jaRetirado
      ? RETIRADO_NA_LOJA
      : compraNaLoja
        ? COMPRA_NA_LOJA
        : statusConfig[order.status as OrderStatus] || statusConfig.pending;
  const StatusIcon = currentStatus.icon;
  // Conta, na entrega/retirada: a mesma frase de "Pedido recebido!", e só para
  // quem o banco cancela sem aceite (`prazoParaAceitarConta` devolve null fora).
  const avisoDeAceite =
    prazoParaAceitarConta(order) === null ? "" : ` ${AVISO_DE_ACEITE_DA_CONTA}`;
  const statusDescription =
    order.status === "pending"
      ? pendingDescription(order.paymentStatus, {
          paymentMethod: order.paymentMethod,
          metodoOnline: order.metodoOnline,
          retiradaNaLoja: order.retiradaNaLoja,
          total: order.total,
          subtotal: order.subtotal,
          discount: order.discount,
          shipping: order.shipping,
        }) + avisoDeAceite
      : order.status === "cancelled"
        ? cancelledDescription(
            order.paymentStatus,
            linhasDevolucao,
            leituraDaDevolucao,
            noBalcao,
            order.retiradaNaLoja,
            order.metodoOnline,
            order.total,
            canceladoPorFaltaDeConfirmacao(order),
            ePixOnline(order),
            lojaInformouDevolucao,
            !contaDona,
            !contaDona || Boolean(retratoDoConvidado),
          )
        : (order.status === "processing" || order.status === "shipping") &&
            chaveDoPagamento === "aguardando" &&
            ePixOnline(order)
          ? `${currentStatus.description} ${AVISO_DE_QUEM_JA_PAGOU}`
          : currentStatus.description;
  // Estornado: o dinheiro já voltou, então só a linha CONCLUÍDA tem o que dizer
  // (o valor). "Em andamento", "a loja faz depois" e "cuidando disso" seriam
  // falsos aqui, e sem linha (chargeback, "Já estornei") a descrição acima basta.
  const textoDaDevolucao = !podeLerDevolucao
    ? null
    : chaveDoPagamento === "estornado"
      ? // Estornado = o total voltou, mas o livro pode ter só uma parte (devolução
        // parcial pelo app + "Já estornei" no resto): mostrar o valor do livro
        // diria que voltou menos do que voltou. Valor só quando cobre o pedido.
        devolucaoLida &&
        desfechoDaDevolucao(linhasDevolucao) === "concluida" &&
        linhasDevolucao
          .filter((linha) => linha.status === "concluido")
          .reduce((soma, linha) => soma + linha.amount, 0) >=
          order.total - 0.005
        ? textoDevolucao({
            linhas: linhasDevolucao,
            cancelledAfterShipping: order.cancelledAfterShipping,
          })
        : null
      : leituraDaDevolucao === "conferindo"
        ? TEXTO_CONFERINDO_DEVOLUCAO
        : leituraDaDevolucao === "falhou"
          ? TEXTO_NAO_CONSEGUI_CONFERIR
          : textoDevolucao({
              linhas: linhasDevolucao,
              totalDoPedido: order.total,
              cancelledAfterShipping: order.cancelledAfterShipping,
              returnedToSellerAt: order.returnedToSellerAt,
              metodoOnline: order.metodoOnline,
              retiradaNaLoja: order.retiradaNaLoja === true,
            });

  // Cartão "O que achou da compra?" (redesenho 25/09/2026) — mesma trava de
  // sempre (ADMIN-090, #101): sem `enableReviews`, sem `user`, ou fora de
  // `delivered`, o cartão inteiro não existe (nada de "cartão vazio").
  const mostrarCartaoDeAvaliacao =
    !!contaDona && config.enableReviews && order.status === "delivered";
  // Rotulos da variacao, por produto (a avaliacao e por produto: o mesmo
  // produto comprado em dois tamanhos mostra os dois, sem repetir).
  const rotulosDoProduto = (productId: string): string[] => {
    const vistos = new Set<string>();
    for (const linha of order.items) {
      if (linha.productId !== productId) continue;
      const rotulo = rotulosDasVariacoes[chaveDoRotuloDaVariacao(linha)];
      if (rotulo) vistos.add(rotulo);
    }
    return [...vistos];
  };
  // Um produto por `productId`, sem duplicar — o mesmo pedido pode ter mais
  // de uma linha do MESMO produto (ex.: variantes diferentes).
  const produtosParaAvaliar: OrderItem[] = [];
  const productIdsJaListados = new Set<string>();
  for (const item of order.items) {
    // Sem produto vinculado (`productId` vazio): não há o que avaliar —
    // publicar falharia sempre. O item continua na lista "Itens do pedido".
    if (!item.productId) continue;
    // Produto excluído ou pausado (a consulta do pedido não o devolveu): não
    // está à venda, então não há o que avaliar. O item segue em "Itens do pedido".
    if (item.productVisible === false) continue;
    if (!productIdsJaListados.has(item.productId)) {
      productIdsJaListados.add(item.productId);
      produtosParaAvaliar.push(item);
    }
  }
  const totalProdutosAvaliados = produtosParaAvaliar.filter((item) =>
    reviewedProductIds.has(item.productId),
  ).length;
  const proximoProdutoNaoAvaliado = produtosParaAvaliar.find(
    (item) => !reviewedProductIds.has(item.productId),
  );
  const temEnderecoDoPedido = linhasDoEndereco(order.customer).length > 0;
  const mostrarEnderecoNaRetirada =
    temEnderecoDoPedido && !order.enderecoDoCadastroAtual;
  const timelineIndex = TIMELINE_STATUS_ORDER.indexOf(
    order.status as OrderStatus,
  );

  // BLOQUEIA B1 (revisor Opus, rodada 2, 25/09/2026): "Total pago" só é
  // verdade quando o dinheiro de fato entrou — mesma chave
  // (`chaveDoPagamento`, calculada acima para `mostrarDevolucao`) que decide
  // a descrição e o selo — E o pedido não está cancelado. Cancelado nunca
  // afirma "pago" aqui, mesmo com dinheiro confirmado: quem conta essa
  // história é `cancelledDescription`/`textoDevolucao`, não o rótulo do
  // total. Antes desta correção "Total pago" aparecia também para PIX
  // `aguardando`, `recusado`, `expirado`, `estornado` e pagamento na entrega
  // ainda não confirmado — uma afirmação falsa sobre dinheiro.
  const dinheiroConfirmado =
    chaveDoPagamento === "pago" ||
    chaveDoPagamento === "pago_apos_expirar" ||
    chaveDoPagamento === "recebido_na_entrega";
  const creditoParcelado =
    order.status !== "cancelled" &&
    dinheiroConfirmado &&
    order.metodoOnline === "credito" &&
    (order.parcelas ?? 0) > 1;
  const rotuloDoTotal = creditoParcelado
    ? "Total do pedido"
    : order.status !== "cancelled" && dinheiroConfirmado
      ? "Total pago"
      : "Total";

  // Unidades, como o carrinho e o painel contam: 1 produto x 3 = "3 itens".
  const unidades = order.items.reduce(
    (soma, item) => soma + (item.quantity || 1),
    0,
  );

  return (
    <div
      data-pedido-detalhe="pronto"
      className="pb-customer min-h-full bg-zinc-50/50"
    >
      {/* Cabeçalho */}
      <div data-pedido-detalhe-titulo="" className="px-6 pb-2 pt-6 lg:px-0">
        <div
          data-pedido-detalhe-cabecalho=""
          className="flex items-start justify-between gap-3"
        >
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-500">Meu pedido</p>
            <h1
              ref={tituloDoPedidoRef}
              tabIndex={-1}
              className="mt-0.5 text-2xl font-black tracking-tighter text-zinc-900"
            >
              {prontoParaRetirar
                ? PRONTO_PARA_RETIRAR.heroTitle
                : jaRetirado
                  ? RETIRADO_NA_LOJA.heroTitle
                  : compraNaLoja
                    ? COMPRA_NA_LOJA.heroTitle
                    : heroTitleByStatus[order.status as OrderStatus] ||
                      heroTitleByStatus.pending}
            </h1>
          </div>
          {lojaTemWhatsappAgora && (
            <BotaoWhatsapp
              somenteIcone
              onClick={handleWhatsAppSupport}
              // Laudo 05/09, M5: botão só-ícone era "botão" para o leitor
              // de tela — sem nome, pedir ajuda ficava sem significado.
              aria-label="Falar com a loja no WhatsApp"
            />
          )}
        </div>

        {/* Frente 10 (29/09/2026): a porta de volta ao pagamento, governada
            pela regra única `podeRetomarPagamento` (usuário logado — P6;
            `pending` com `aguardando`/`recusado`, ou pedido adiantado para
            `processing`/`shipping`/`delivered` com `aguardando` dentro do
            prazo `expiraEm`, como o servidor aceita em `podeCobrar`).
            Pago/expirado/estornado/cancelado não têm o que retomar. O servidor
            é quem decide o que é seguro: reconsulta e devolve o MESMO QR se a
            cobrança vive, cria outra com chave nova se a anterior morreu, e
            409 terminal se o pedido não é mais cobrável — nunca cobrança
            duplicada. */}
        {podeRetomarPagamento({
          status: order.status,
          paymentStatus: order.paymentStatus,
          logado: !!contaDona,
          expiraEm: order.expiraEm,
        }) &&
          onRetomarPagamento && (
            <button
              data-pedido-detalhe-retomar=""
              onClick={() => onRetomarPagamento(order.id)}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 px-4 py-3.5 text-sm font-bold text-white shadow-sm transition-all active:scale-95 lg:max-w-md"
            >
              <CreditCard className="size-4" aria-hidden="true" />
              Retomar pagamento
            </button>
          )}

        {/* Chips: ID do pedido (copiável) e data */}
        <div
          data-pedido-detalhe-metadados=""
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <div
            role="button"
            tabIndex={0}
            aria-label={`Copiar número do pedido #${numeroDoPedido(order.id)}`}
            // Visual de 28px; o ::after estende a área de toque a 44px (8px
            // para cima e para baixo, dentro do espaço entre as linhas).
            className="relative flex cursor-pointer items-center gap-1.5 rounded-full border border-solid border-zinc-100 bg-white px-3 py-1.5 text-xs font-bold text-zinc-600 shadow-sm transition-opacity after:absolute after:-inset-y-2 after:inset-x-0 after:content-[''] hover:opacity-80 focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
            onClick={handleCopyId}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleCopyId();
              }
            }}
          >
            <span className="font-mono">#{numeroDoPedido(order.id)}</span>
            {/* Laudo Opus 07/09 (C2): `zinc-550` é token VIVO — o
                tailwind.config.js define os tons intermediários
                550/650/750/850 de propósito. */}
            <Copy className="size-3 text-zinc-550" />
          </div>
          <span className="rounded-full border border-zinc-100 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-600 shadow-sm">
            {dataNoFusoDaLoja(new Date(order.createdAt), {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </span>
        </div>
      </div>

      <div
        className="mx-auto max-w-2xl space-y-4 px-6 py-4 lg:grid lg:max-w-none lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0 lg:px-0"
        data-pedido-detalhe-grade=""
      >
        {/* Pedido achado pelo rastreio sem conta: o status é o RETRATO de quando
            a pessoa consultou e não atualiza sozinho. Diz de que hora é e leva
            de volta ao rastreio por código, que apaga o retrato. */}
        {retratoDoConvidado && (
          <div
            data-testid="aviso-retrato-do-convidado"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200/60 bg-amber-50 px-4 py-3 lg:col-span-2"
          >
            <p className="min-w-0 flex-1 text-[13px] font-medium text-amber-900">
              {textoDoRetrato(retratoDoConvidado.consultadoEm)}
            </p>
            <button
              type="button"
              onClick={() => {
                haptic.light();
                limparRetratoDoConvidado();
                onBack();
              }}
              className="min-h-11 rounded-xl bg-zinc-900 px-4 text-sm font-bold text-white transition-all active:scale-95"
            >
              Consultar de novo
            </button>
          </div>
        )}

        {(ordersLoadError || erroBuscaPontual) && !retratoDoConvidado && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-[14px] border border-border px-3 py-2 text-left text-xs font-medium text-amber-700 dark:text-amber-400 lg:col-span-2"
          >
            <span>
              Não conseguimos atualizar este pedido agora. O que aparece pode
              estar desatualizado.
            </span>
            <button
              type="button"
              onClick={async () => {
                if (relendoPedidoRef.current || relendoPedido) return;
                const idDaReleitura = orderId;
                relendoPedidoRef.current = true;
                setRelendoPedido(true);
                try {
                  await loadOrder();
                } finally {
                  if (orderIdAtualRef.current === idDaReleitura) {
                    relendoPedidoRef.current = false;
                    setRelendoPedido(false);
                  }
                }
              }}
              disabled={relendoPedido}
              aria-disabled={relendoPedido}
              className="min-h-11 shrink-0 rounded-xl border border-solid border-border px-3 text-xs font-semibold text-foreground active:scale-95 aria-disabled:opacity-60"
            >
              {relendoPedido ? "Carregando…" : "Tentar de novo"}
            </button>
          </div>
        )}

        {/* Cartão de status (hero) */}
        <motion.div
          data-testid="cartao-status"
          data-pedido-detalhe-situacao={order.status}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className={cn(
            "relative overflow-hidden rounded-3xl p-5 shadow-sm lg:col-span-2",
            order.status === "delivered"
              ? // BLOQUEIA B2 (revisor Opus, rodada 2, 25/09/2026): o
                // degradê antigo (emerald-400→600→700) reprovava AA — o
                // texto sentava sobre o emerald-400 claro, e mesmo o
                // emerald-600 mede 3,77:1 contra branco (abaixo do mínimo
                // 4,5:1). emerald-700 já mede 5,48:1; este degradê fica
                // inteiro em 700-900, nunca mais claro que 700 em ponto
                // nenhum do cartão.
                "bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-900 text-white"
              : order.status === "cancelled"
                ? "border border-red-100 bg-white text-zinc-900"
                : "bg-gradient-to-br from-zinc-700 via-zinc-900 to-zinc-950 text-white",
          )}
        >
          <div
            data-pedido-detalhe-status=""
            className="flex items-center gap-3.5"
          >
            <div
              className={cn(
                "flex size-12 flex-shrink-0 items-center justify-center rounded-2xl",
                order.status === "cancelled" ? "bg-red-50" : "bg-white/15",
              )}
            >
              <StatusIcon
                className={cn(
                  "size-5",
                  order.status === "cancelled" ? "text-red-600" : "text-white",
                )}
              />
            </div>
            <div className="min-w-0">
              <h2
                className={cn(
                  "text-lg font-black tracking-tight",
                  order.status === "cancelled" && "text-red-700",
                )}
              >
                {currentStatus.label}
              </h2>
              {order.status !== "cancelled" && (
                // BLOQUEIA B2: `text-white/80` reprovava AA sobre o
                // emerald-400/600 antigo do cartão entregue — branco sólido
                // nunca reprova, em qualquer um dos fundos escuros deste
                // cartão (dark ou emerald).
                <p className="mt-0.5 text-[13px] leading-snug text-white">
                  {statusDescription}
                </p>
              )}
            </div>
          </div>

          {/* Linha do tempo de 4 etapas — some no cancelado, que tem seu
              próprio quadro de aviso logo abaixo. */}
          {order.status !== "cancelled" && !noBalcao && (
            <div
              data-pedido-detalhe-trilha=""
              className="mt-5 flex items-start justify-between gap-1"
            >
              {TIMELINE_STEPS.map((step, i) => {
                const isPast = timelineIndex > i;
                const isCurrent = timelineIndex === i;
                const isLast = i === TIMELINE_STEPS.length - 1;
                // Na retirada a etapa se chama "Pronto para retirar" em TODOS
                // os estados (igual à trilha do painel).
                const noPronto =
                  order.retiradaNaLoja === true && step.status === "shipping";
                const StepIcon = noPronto
                  ? PRONTO_PARA_RETIRAR.icon
                  : step.icon;
                return (
                  <div
                    key={step.status}
                    data-pedido-detalhe-etapa={
                      isPast ? "concluida" : isCurrent ? "atual" : "pendente"
                    }
                    className="relative flex flex-1 flex-col items-center gap-1.5"
                  >
                    {/* Trilha em SEGMENTOS entre nós, nunca uma linha única
                        atrás deles: o nó pendente é vazado (só borda), e a
                        linha única aparecia cortando o ícone por dentro.
                        Cada segmento vai da borda deste nó à do próximo, com
                        8px de folga — o dobro do `ring-4` do nó atual, para
                        não encostar nele. Geometria: nó `size-7` (28px,
                        metade 14px) centrado numa coluna `flex-1`; o centro
                        do próximo fica a 100% + 4px (`gap-1`) deste. */}
                    {!isLast && (
                      <div
                        aria-hidden
                        data-pedido-detalhe-segmento=""
                        className={cn(
                          "absolute top-[13px] h-0.5 rounded-full transition-colors duration-700",
                          isPast ? "bg-white" : "bg-white/20",
                        )}
                        style={{
                          left: "calc(50% + 22px)",
                          width: "calc(100% + 4px - 44px)",
                        }}
                      />
                    )}
                    <div
                      data-pedido-detalhe-no=""
                      className={cn(
                        "flex size-7 items-center justify-center rounded-full transition-colors",
                        isPast
                          ? order.status === "delivered"
                            ? "bg-white text-emerald-700"
                            : "bg-white text-zinc-900"
                          : isCurrent
                            ? "bg-white text-zinc-900 ring-4 ring-white/25"
                            : "border border-white/25 text-white/70",
                      )}
                    >
                      {isPast ? (
                        <Check className="size-3.5" />
                      ) : (
                        <StepIcon className="size-3.5" />
                      )}
                    </div>
                    <span
                      data-pedido-detalhe-rotulo=""
                      className={cn(
                        "text-center text-[11px] font-semibold leading-none",
                        isPast || isCurrent ? "text-white" : "text-white/75",
                      )}
                    >
                      {noPronto
                        ? PRONTO_PARA_RETIRAR.label
                        : order.retiradaNaLoja === true &&
                            step.status === "delivered"
                          ? RETIRADO_NA_LOJA.label
                          : step.label}
                    </span>
                    <span className="sr-only">
                      {isPast
                        ? "etapa concluída"
                        : isCurrent
                          ? "etapa atual"
                          : "etapa ainda não alcançada"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Cancelado: a descrição (cancelledDescription, sem mudar uma
              vírgula) vai num quadro de aviso, não sob o título. */}
          {order.status === "cancelled" && (
            <div className="mt-4 flex gap-2.5 rounded-2xl bg-red-50 p-3">
              <Clock className="mt-0.5 size-4 flex-shrink-0 text-red-600" />
              <p className="text-[13px] leading-relaxed text-red-800">
                {statusDescription}
              </p>
            </div>
          )}

          {/* Venceu o prazo do pagamento: o caminho para comprar de novo é a
              vitrine (a mesma porta `home` que as outras telas de fim de
              compra usam — nenhum fluxo novo). */}
          {order.status === "cancelled" && chaveDoPagamento === "expirado" && (
            <button
              type="button"
              data-pedido-detalhe-loja=""
              onClick={() => onNavigate("home")}
              className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-sm font-bold text-white transition-all active:scale-95"
            >
              <Store className="size-4" aria-hidden="true" />
              Voltar para a loja
            </button>
          )}

          {/* Rastreio (PEDIDO-060, #105).
              Só aparece quando existe código de verdade — ver `codigoDeRastreio`.
              Fica DENTRO do cartão de status porque é a resposta à única
              pergunta que traz o cliente a esta tela: "onde está meu pedido?". */}
          {codigoDeRastreio && linkDoRastreio && (
            <div
              data-pedido-detalhe-rastreio=""
              className={cn(
                "mt-4 flex flex-wrap items-center gap-2 rounded-2xl p-[min(0.75rem,12px)]",
                order.status === "cancelled" ? "bg-zinc-50" : "bg-white/10",
              )}
            >
              {/* Letra grande: os botões descem de linha antes de o código
                  virar uma coluna de uma letra. */}
              <div className="min-w-[min(100%,3.5rem)] flex-1">
                <span
                  className={cn(
                    "block text-[11px] font-semibold",
                    // BLOQUEIA B2: mesmo motivo do parágrafo de descrição —
                    // `text-white/60` reprovava AA sobre o cartão entregue.
                    order.status === "cancelled"
                      ? "text-zinc-500"
                      : "text-white",
                  )}
                >
                  Código de rastreio
                </span>
                <code
                  className={cn(
                    // Código livre quebra em qualquer ponto, sem corte.
                    "block break-all font-mono text-xs font-bold tracking-tight",
                    order.status === "cancelled"
                      ? "text-zinc-900"
                      : "text-white",
                  )}
                >
                  {codigoDeRastreio}
                </code>
              </div>
              <button
                type="button"
                onClick={handleCopyTracking}
                title="Copiar código de rastreio"
                aria-label="Copiar código de rastreio"
                className={cn(
                  "relative flex size-9 flex-shrink-0 items-center justify-center rounded-xl transition-colors after:absolute after:-inset-1 after:content-[''] active:scale-95",
                  order.status === "cancelled"
                    ? "bg-white text-zinc-500 hover:text-zinc-900"
                    : // BLOQUEIA B2: ícone em branco sólido — só o fundo
                      // muda de opacidade no hover, nunca o texto/ícone.
                      "bg-white/10 text-white hover:bg-white/20",
                )}
              >
                {copiedTracking ? (
                  <Check className="size-4 text-emerald-400" />
                ) : (
                  <Copy className="size-4" />
                )}
              </button>
              <a
                href={linkDoRastreio}
                target="_blank"
                rel="noopener noreferrer"
                title="Rastrear entrega"
                className={cn(
                  "relative flex h-9 flex-shrink-0 items-center gap-1.5 rounded-xl px-[min(0.875rem,14px)] text-[length:min(0.75rem,4vw)] font-bold leading-[1.334] transition-colors after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] active:scale-95",
                  order.status === "cancelled"
                    ? "bg-zinc-900 text-white hover:bg-zinc-800"
                    : "bg-white text-zinc-900 hover:bg-white/90",
                )}
              >
                <Truck className="size-[min(0.875rem,14px)]" />
                Rastrear
              </a>
            </div>
          )}

          {/* Espaço reservado: botão "Continuar pagamento Pix" do PR #648 entra aqui */}
        </motion.div>

        {/* Cartão "O que achou da compra?" — em destaque, redesenho 25/09/2026 */}
        {mostrarCartaoDeAvaliacao && produtosParaAvaliar.length > 0 && (
          <motion.div
            data-testid="cartao-avaliacao"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="rounded-3xl border border-amber-200/60 bg-gradient-to-b from-amber-50 to-white p-5 shadow-sm lg:col-span-2"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h4
                ref={tituloDoCartaoDeAvaliacaoRef}
                tabIndex={-1}
                className="min-w-min flex-1 text-[15px] font-extrabold tracking-tight text-zinc-900 focus:outline-none"
              >
                O que achou da compra?
              </h4>
              {!conferenciaFalhou && !conferindoAvaliacoes && (
                <span className="text-xs font-semibold text-zinc-500">
                  {`Você avaliou ${pluralizar(totalProdutosAvaliados, "produto", "produtos")} de ${produtosParaAvaliar.length}.`}
                </span>
              )}
            </div>

            {conferindoAvaliacoes ? (
              <p role="status" className="text-sm text-zinc-600">
                Conferindo suas avaliações...
              </p>
            ) : conferenciaFalhou ? (
              <div role="alert" className="space-y-3">
                <p className="text-sm font-medium text-zinc-600">
                  Não deu para conferir suas avaliações agora.
                </p>
                <button
                  type="button"
                  data-testid="avaliacoes-tentar-de-novo"
                  onClick={() => setTentativaDeConferir((n) => n + 1)}
                  className="h-11 rounded-2xl bg-zinc-900 px-6 text-sm font-bold text-white transition-all active:scale-95"
                >
                  Tentar de novo
                </button>
              </div>
            ) : (
              <>
                <div data-pedido-detalhe-avaliaveis="" className="space-y-4">
                  {produtosParaAvaliar.map((item) => {
                    const avaliado = reviewedProductIds.has(item.productId);
                    return (
                      <div
                        key={item.productId}
                        className="flex items-start gap-3"
                      >
                        <div className="flex size-14 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-100 bg-zinc-50">
                          <FotoDoItemDoPedido
                            src={item.image}
                            alt={item.name}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 break-words text-sm font-bold text-zinc-900">
                            {item.name}
                          </p>
                          {rotulosDoProduto(item.productId).map((rotulo) => (
                            <p
                              key={rotulo}
                              data-testid="variacao-do-item"
                              className="mt-0.5 break-words text-xs font-medium text-zinc-600"
                            >
                              {rotulo}
                            </p>
                          ))}
                          {avaliado ? (
                            <span className="mt-1.5 inline-flex select-none items-center gap-1 rounded-lg border border-emerald-100 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700 duration-300 animate-in fade-in">
                              <Check className="size-3" />
                              Avaliado
                            </span>
                          ) : (
                            <div
                              data-pedido-detalhe-estrelas=""
                              className="mt-1.5 flex gap-1"
                            >
                              {[1, 2, 3, 4, 5].map((nota) => (
                                <button
                                  key={nota}
                                  type="button"
                                  aria-label={`Dar ${nota} ${nota === 1 ? "estrela" : "estrelas"} para ${item.name}`}
                                  onClick={(e) => {
                                    avaliarTriggerRef.current = e.currentTarget;
                                    setReviewingItem({
                                      productId: item.productId,
                                      productName: item.name,
                                      rating: nota,
                                    });
                                  }}
                                  className="flex size-10 items-center justify-center rounded-lg text-amber-400 transition-transform active:scale-90"
                                >
                                  <Star className="size-5 fill-amber-400" />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {proximoProdutoNaoAvaliado && (
                  <button
                    type="button"
                    onClick={(e) => {
                      avaliarTriggerRef.current = e.currentTarget;
                      setReviewingItem({
                        productId: proximoProdutoNaoAvaliado.productId,
                        productName: proximoProdutoNaoAvaliado.name,
                      });
                    }}
                    data-pedido-detalhe-escrever=""
                    className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-sm font-bold text-white transition-all active:scale-[0.98]"
                  >
                    <Star className="size-4 fill-amber-400 text-amber-400" />
                    Escrever avaliação
                  </button>
                )}
              </>
            )}
          </motion.div>
        )}

        {/* Devolução/troca em andamento (ou a última) deste pedido: status,
            protocolo, o que a loja escreveu e a próxima ação do cliente. */}
        {podeUsarDevolucao &&
          devolucaoDoProduto.atual &&
          devolucaoDoProduto.elegibilidade &&
          mesmoIdDePedido(devolucaoDoProduto.atual.order_id, orderId) && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.08 }}
              className="lg:col-span-2"
            >
              <DevolucaoDoPedidoCard
                atual={devolucaoDoProduto.atual}
                anteriores={devolucaoDoProduto.devolucoes.filter(
                  (d) => d.id !== devolucaoDoProduto.atual?.id,
                )}
                enderecoVivo={enderecoParaDevolver(
                  devolucaoDoProduto.elegibilidade.politica,
                  config.storeAddress,
                )}
                enderecoDaLoja={config.storeAddress ?? null}
                horarioDaLoja={config.businessHours ?? null}
                onCancelar={devolucaoDoProduto.cancelar}
                onInformarEnvio={devolucaoDoProduto.informarEnvio}
                onPecaDaTrocaComProblema={
                  lojaTemWhatsappAgora
                    ? avisarPecaDaTrocaComProblema
                    : undefined
                }
              />
            </motion.div>
          )}

        {/* Cartão "Itens do pedido" */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          data-pedido-detalhe-bloco="itens"
          className="rounded-3xl border border-zinc-100 bg-white p-5 shadow-sm"
        >
          <div className="mb-4 flex items-center justify-between">
            <h4 className="text-[15px] font-extrabold tracking-tight text-zinc-900">
              Itens do pedido
            </h4>
            <span className="text-xs font-semibold text-zinc-500">
              {unidades} {unidades === 1 ? "item" : "itens"}
            </span>
          </div>

          <div data-pedido-detalhe-lista-itens="" className="space-y-4">
            {order.items.map((item: OrderItem, idx: number) => (
              <div
                key={idx}
                className={cn(
                  // 27/11/2026: em 320 px (fonte em 130%) sobravam ~52 px para o
                  // nome e o "Qtd. 2 · R$ 499,90 un.". A coluna tem largura mínima
                  // e, quando não cabe, o total desce (à direita) em vez de invadir.
                  "group flex flex-wrap items-center gap-x-3.5 gap-y-1",
                  order.status === "cancelled" && "opacity-60",
                )}
              >
                <div className="relative flex size-14 flex-shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-zinc-100 bg-zinc-50">
                  <FotoDoItemDoPedido
                    src={item.image}
                    alt=""
                    className="transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <div className="flex min-w-24 flex-1 flex-col justify-center">
                  <h5 className="break-words text-sm font-bold leading-tight text-zinc-900 transition-colors group-hover:text-zinc-650">
                    {item.name}
                  </h5>
                  {rotulosDasVariacoes[chaveDoRotuloDaVariacao(item)] && (
                    <p
                      data-testid="variacao-do-item"
                      className="mt-0.5 break-words text-xs font-medium text-zinc-600"
                    >
                      {rotulosDasVariacoes[chaveDoRotuloDaVariacao(item)]}
                    </p>
                  )}
                  <p className="mt-0.5 text-xs font-medium text-zinc-500">
                    Qtd. {item.quantity}
                    {item.quantity > 1 && (
                      <>
                        {" · "}
                        <span className="whitespace-nowrap">
                          {formatCurrency(item.price)}
                        </span>
                        {" un."}
                      </>
                    )}
                  </p>
                </div>
                <span
                  className={cn(
                    "ml-auto flex-shrink-0 text-sm font-bold",
                    order.status === "cancelled"
                      ? "text-zinc-500 line-through"
                      : "text-zinc-900",
                  )}
                >
                  {/* `item.price` é o unitário (o painel mostra "qtd × preço" e
                      soma a linha); a coluna mostra o total da linha, que é o
                      que fecha com "Produtos" no resumo. */}
                  {formatCurrency(item.price * item.quantity)}
                </span>
              </div>
            ))}
          </div>
        </motion.div>

        {/* Cartão "Resumo" */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          data-pedido-detalhe-bloco="resumo"
          className="rounded-3xl border border-zinc-100 bg-white p-5 shadow-sm"
        >
          <h4 className="mb-3 text-[15px] font-extrabold tracking-tight text-zinc-900">
            Resumo
          </h4>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13px] font-medium text-zinc-600">
              <span>Produtos</span>
              <span className="font-bold text-zinc-900">
                {formatCurrency(order.subtotal)}
              </span>
            </div>
            {!noBalcao && (
              <div className="flex items-center justify-between text-[13px] font-medium text-zinc-600">
                <span>Frete</span>
                <span
                  className={cn(
                    "font-bold",
                    order.shipping === 0 && !order.retiradaNaLoja
                      ? "text-emerald-700"
                      : "text-zinc-900",
                  )}
                >
                  {order.shipping > 0
                    ? formatCurrency(order.shipping)
                    : order.retiradaNaLoja
                      ? "Sem frete (retirada)"
                      : "Grátis"}
                </span>
              </div>
            )}
            {order.discount > 0 && (
              <div className="flex items-center justify-between text-[13px] font-bold text-emerald-700">
                <span>Desconto</span>
                <span>- {formatCurrency(order.discount)}</span>
              </div>
            )}
            <div className="my-3 border-t border-dashed border-zinc-200" />
            <div
              data-pedido-detalhe-total=""
              className="flex items-baseline justify-between"
            >
              <span className="text-sm font-semibold text-zinc-500">
                {rotuloDoTotal}
              </span>
              <span
                className={cn(
                  "text-2xl font-black tracking-tight",
                  order.status === "cancelled"
                    ? "text-zinc-500"
                    : "text-zinc-950",
                )}
              >
                {formatCurrency(order.total)}
              </span>
            </div>
            {creditoParcelado && (
              <p>
                <small>{avisoDeJurosDoParcelamento(order.parcelas)}</small>
              </p>
            )}
          </div>
        </motion.div>

        {/* Cartão de informações: endereço e pagamento */}
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.3 }}
          data-pedido-detalhe-bloco="informacoes"
          className="rounded-3xl border border-zinc-100 bg-white p-5 shadow-sm lg:col-span-2"
        >
          {/* Destino */}
          <div className="flex items-start gap-3">
            <div className="flex size-9 flex-shrink-0 items-center justify-center rounded-xl bg-zinc-100">
              <MapPin className="size-4 text-zinc-500" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-zinc-500">
                {noBalcao
                  ? "Compra na loja"
                  : order.retiradaNaLoja
                    ? "Retirada na loja"
                    : order.enderecoDoCadastroAtual
                      ? "Seu endereço atual (cadastro)"
                      : "Endereço de entrega"}
              </p>
              {order.retiradaNaLoja && (
                // O endereço REAL da loja no momento da compra, e o aviso
                // neutro — nenhum prazo inventado: a loja confirma quando
                // o pedido está separado.
                <div className="mt-1 space-y-0.5">
                  <p className="break-words text-sm font-bold text-zinc-900">
                    {order.status === "cancelled"
                      ? "Local de retirada original:"
                      : order.status === "delivered"
                        ? "Local da retirada:"
                        : "Retire em:"}{" "}
                    {order.enderecoDeRetirada}
                  </p>
                  {avisoDaRetirada(order.status) && (
                    <p className="text-xs font-medium leading-relaxed text-zinc-500">
                      {avisoDaRetirada(order.status)}
                    </p>
                  )}
                  {prontoParaRetirar && (
                    <p className="text-xs text-zinc-500">
                      {config.businessHours?.trim()
                        ? `Horário: ${config.businessHours}`
                        : "Confirme o horário de retirada com a loja antes de vir."}
                    </p>
                  )}
                  {mostrarEnderecoNaRetirada && (
                    <p className="pt-1.5 text-xs font-semibold text-zinc-500">
                      Seu endereço
                    </p>
                  )}
                </div>
              )}
              {/* Retirada sem endereco de quem comprou (ou com endereco vindo
                  do cadastro atual): nada de rotulo "Seu endereco" sobre um
                  nome solto nem cadastro atual exibido como se fosse da compra. */}
              {(mostrarEnderecoNaRetirada || !order.retiradaNaLoja) && (
                <p className="mt-1 break-words text-sm font-bold text-zinc-900">
                  {order.customer.name}
                </p>
              )}
              {/* Compra para outra pessoa ("Quem vai receber"): quem comprou
                  confere para quem a entrega vai. Mesma regra do recibo e da
                  ficha da loja. */}
              {quemRecebe && (
                <p className="mt-0.5 break-words text-sm font-medium text-zinc-700">
                  Recebe: {quemRecebe}
                </p>
              )}
              {/* As mesmas linhas do recibo e da ficha da loja: rua, número e
                  complemento; bairro, cidade/UF e CEP. A cidade é a do
                  PEDIDO, nunca a da loja — é o endereço de quem comprou. */}
              {(mostrarEnderecoNaRetirada || !order.retiradaNaLoja) && (
                <p className="mt-0.5 break-words text-xs font-medium leading-relaxed text-zinc-500">
                  {linhasDoEndereco(order.customer).map((linha, i) => (
                    <Fragment key={linha}>
                      {i > 0 && <br />}
                      {linha}
                    </Fragment>
                  ))}
                </p>
              )}
            </div>
          </div>

          {/* Pagamento */}
          <div className="mt-4 flex items-start gap-3 border-t border-zinc-100 pt-4">
            <div className="flex size-9 flex-shrink-0 items-center justify-center rounded-xl bg-zinc-100">
              <CreditCard className="size-4 text-zinc-500" />
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-xs font-semibold text-zinc-500">Pagamento</p>
              {/* O rótulo em português da planilha e da ficha da loja — o
                  valor cru do banco ("cash", "online") não é texto. */}
              <p className="text-sm font-bold tracking-tight text-zinc-900">
                {rotuloDaFormaDoPedido(order)}
              </p>
              <CustomerPaymentBadge
                paymentStatus={order.paymentStatus}
                orderStatus={order.status}
                noBalcao={noBalcao}
              />
              {/* T7 do plano-mãe de estorno pelo app, corrigido na rodada 3
                  (laudo Opus PR#457, BLOQUEIA A/B): o selo acima é NEUTRO
                  para pago+cancelado (não afirma nem "fale com a loja" nem
                  "volta sozinho" — ele não tem a linha de devolução para
                  saber qual é verdade); quem afirma é esta linha e o card
                  de status acima, os dois lendo a MESMA `linhasDevolucao`.
                  Esta linha nunca mostra id do Mercado Pago nem texto
                  técnico de erro (ver `textoDevolucao`). */}
              {textoDaDevolucao && (
                <p className="text-xs font-medium leading-relaxed text-zinc-500">
                  {textoDaDevolucao}
                </p>
              )}
            </div>
          </div>
        </motion.div>

        {/* Lista de ações */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35 }}
          data-pedido-detalhe-bloco="acoes"
          className="overflow-hidden rounded-3xl border border-zinc-100 bg-white shadow-sm lg:col-span-2"
        >
          {lojaTemWhatsappAgora && (
            <div
              data-pedido-detalhe-contato=""
              className="border-b border-zinc-100 p-3 last:border-b-0"
            >
              <BotaoWhatsapp onClick={handleWhatsAppSupport}>
                Falar com a loja
              </BotaoWhatsapp>
            </div>
          )}

          {/* Laudo 0109 (B2): segunda chance do comprovante — ver o
              comentário do handleResendReceipt. Fora do bloco do cancelar
              de propósito: o reenvio faz sentido em QUALQUER estágio do
              pedido, inclusive entregue — MAS só quando o e-mail que a edge
              mandaria é o comprovante de verdade (ver
              `podeReenviarComprovante`): com PIX online ainda aguardando,
              o toque gastava a única vaga de e-mail do pedido com o texto
              de "aguardando" e o de "pago" nunca mais saía. Pedido
              cancelado também não oferece: o e-mail diria "Recebemos seu
              pedido" sem falar do cancelamento. */}
          {/* O reenvio exige sessao (a edge recusa sem ela): quem acompanha
              por codigo, sem conta, nao ve um botao que sempre falharia. */}
          {/* Nem pela cópia da consulta por código: o status dela é o da
              consulta, e um pedido que a loja cancelou depois ainda aparece
              ativo — o e-mail "Recebemos seu pedido" gastaria a reserva. */}
          {!!contaDona &&
            !retratoDoConvidado &&
            podeReenviarComprovante(order) && (
              <button
                onClick={handleResendReceipt}
                disabled={isResendingReceipt}
                className="flex w-full items-center gap-3 border-b border-zinc-100 px-5 py-3.5 text-left text-sm font-semibold text-zinc-900 transition-colors last:border-b-0 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-50"
              >
                <span className="flex size-8 flex-shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
                  {isResendingReceipt ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Mail className="size-4" />
                  )}
                </span>
                {isResendingReceipt ? "Reenviando…" : "Reenviar comprovante"}
                <ChevronRight className="ml-auto size-4 flex-shrink-0 text-zinc-400" />
              </button>
            )}

          {podeUsarDevolucao &&
            devolucaoDoProduto.erro &&
            !devolucaoDoProduto.carregando && (
              <div
                role="alert"
                className="border-b border-zinc-100 px-5 py-3.5 last:border-b-0"
              >
                <p className="text-sm text-zinc-600">
                  {AVISO_FALHA_LEITURA_DEVOLUCAO}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void devolucaoDoProduto.recarregar();
                  }}
                  className="mt-2 min-h-11 rounded-xl bg-zinc-100 px-3 text-sm font-semibold text-zinc-900 transition-colors hover:bg-zinc-200 active:bg-zinc-300"
                >
                  Tentar de novo
                </button>
              </div>
            )}

          {!contaDona && !authLoading && order.status !== "cancelled" && (
            <>
              <p className="border-b border-zinc-100 px-5 py-3.5 text-sm text-zinc-600 last:border-b-0">
                {order.status === "delivered"
                  ? "Para devolução ou troca, fale com a loja informando o número do pedido."
                  : "Para cancelar, fale com a loja informando o número do pedido."}
              </p>
              <EntradaDaDesistencia
                origem="pedido"
                whatsappDaLoja={config.whatsappNumber}
              />
            </>
          )}
          {/* Devolução ou troca (CDC art. 49 e Decreto 7.962/2013: o cliente
              desiste pelo MESMO canal da compra). A linha só existe quando o
              servidor diz que pode (`devolucao_elegibilidade.pode`); quando
              não pode e ainda não há devolução, o motivo aparece discreto —
              "por que não tenho o botão?" tem resposta na própria tela. */}
          {podeUsarDevolucao &&
            devolucaoDoProduto.elegibilidade?.pode &&
            !devolucaoDoProduto.elegibilidadeDesatualizada && (
              <button
                type="button"
                data-testid="acao-solicitar-devolucao"
                onClick={() => {
                  haptic.light();
                  setPedindoDevolucao(true);
                }}
                className="flex w-full items-center gap-3 border-b border-zinc-100 px-5 py-3.5 text-left text-sm font-semibold text-zinc-900 transition-colors last:border-b-0 hover:bg-zinc-50 active:bg-zinc-100"
              >
                <span className="flex size-8 flex-shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                  <RotateCcw className="size-4" />
                </span>
                Solicitar devolução ou troca
                <ChevronRight className="ml-auto size-4 flex-shrink-0 text-zinc-400" />
              </button>
            )}
          {podeUsarDevolucao &&
            devolucaoDoProduto.elegibilidade &&
            !devolucaoDoProduto.elegibilidade.pode &&
            devolucaoDoProduto.elegibilidade.motivo_bloqueio &&
            devolucaoDoProduto.devolucoes.length === 0 && (
              <div
                data-testid="devolucao-indisponivel"
                className="flex w-full items-center gap-3 border-b border-zinc-100 px-5 py-3.5 last:border-b-0"
              >
                <span className="flex size-8 flex-shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-400">
                  <RotateCcw className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-zinc-500">
                    Devolução ou troca
                  </span>
                  <span className="block text-xs leading-snug text-zinc-500">
                    {motivoDaDevolucaoIndisponivel(
                      devolucaoDoProduto.elegibilidade.motivo_bloqueio,
                      order,
                    )}
                  </span>
                </span>
              </div>
            )}

          {/* Exige sessão: o convidado chega nesta tela pelo fallback de
              sessionStorage do loadOrder, e update_order_status_atomic passou a
              recusar chamador sem auth.uid() (PEDIDO-010, #115). Sem esta
              condição o botão continuaria visível e falharia sempre.
              'pending'/'processing'/'shipping': o divisor da regra do
              Gabriel (24/08/2026) é se o produto SAIU, não se foi pago —
              'delivered' fica fora, é devolução, outro assunto. */}
          {podeCancelarPedido && (
            <button
              ref={botaoCancelarPedidoRef}
              data-pedido-detalhe-cancelar=""
              onClick={handleCancelOrder}
              disabled={isCancelling}
              className="flex w-full items-center gap-3 border-b border-zinc-100 px-5 py-3.5 text-left text-sm font-semibold text-red-600 transition-colors last:border-b-0 hover:bg-red-50 active:bg-red-100 disabled:opacity-50"
            >
              <span className="flex size-8 flex-shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
                {isCancelling ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <XCircle className="size-4" />
                )}
              </span>
              {isCancelling ? "Processando" : "Cancelar Pedido"}
              <ChevronRight className="ml-auto size-4 flex-shrink-0 text-red-200" />
            </button>
          )}
        </motion.div>
      </div>

      {/* Montada enquanto houver elegibilidade (não só enquanto `pode`): ao
          confirmar, a releitura derruba o `pode` e a folha precisa continuar
          no ar para mostrar o protocolo. */}
      {podeUsarDevolucao && contaDona && devolucaoDoProduto.elegibilidade && (
        <SolicitarDevolucaoSheet
          aberto={pedindoDevolucao}
          onAbertoMudou={setPedindoDevolucao}
          elegibilidade={devolucaoDoProduto.elegibilidade}
          elegibilidadeDesatualizada={
            devolucaoDoProduto.elegibilidadeDesatualizada
          }
          recarregarElegibilidade={devolucaoDoProduto.recarregar}
          rotulosDosItens={rotulosPorLinhaDoPedido}
          pedidoComDesconto={order.discount > 0}
          freteDoPedido={order.shipping}
          orderId={orderId}
          userId={contaDona.id}
          enderecoDaLoja={config.storeAddress ?? null}
          horarioDaLoja={config.businessHours ?? null}
          solicitar={devolucaoDoProduto.solicitar}
          enviarFoto={devolucaoDoProduto.enviarFoto}
          descartarFotos={devolucaoDoProduto.descartarFotos}
        />
      )}

      {reviewingItem &&
        typeof document !== "undefined" &&
        createPortal(
          // A folha termina ACIMA da barra de navegação (mesma régua da folha
          // de opções do card: --folha-acima-da-barra). Em inset-0 ela ia até
          // o fundo da tela, por baixo da barra (z-120 contra z-50), e o
          // botão Publicar avaliação sumia atrás dela. Ficar acima da barra,
          // e não por cima, mantém o aviso de descarte (AlertDialog, z-50)
          // na frente da folha.
          <div
            data-pedido-detalhe-envoltorio="avaliacao"
            style={estiloDoTecladoDaAvaliacao}
            className="fixed inset-x-0 bottom-[var(--folha-acima-da-barra)] top-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm duration-300 animate-in fade-in lg:bottom-0 lg:z-[130] lg:items-center"
          >
            <div
              className="fixed inset-0"
              onClick={fecharAvaliacaoPerguntando}
              role="button"
              aria-label="Fechar avaliação"
              tabIndex={-1}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  fecharAvaliacaoPerguntando();
                }
              }}
            />
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- padrão APG de dialog: Esc no próprio container fecha (mesmo precedente em ImageAdjuster.tsx:1151) */}
            <div
              ref={avaliacaoFolhaRef}
              data-pedido-detalhe-dialogo="avaliacao"
              tabIndex={-1}
              className="relative z-10 max-h-[calc(100dvh-var(--folha-acima-da-barra)-72px)] w-full max-w-md overflow-y-auto rounded-t-[2.5rem] bg-zinc-50 p-6 shadow-2xl duration-300 animate-in slide-in-from-bottom lg:max-h-[85dvh] lg:rounded-3xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="titulo-avaliacao"
              // Laudo de acessibilidade 05/09 (onda 3, item B5): o Esc vivia
              // no backdrop acima (tabIndex={-1}, nunca alcançado por
              // teclado — o mesmo bug do menu de ordenar da home).
              // Rodada 2 (Codex, 08/09, item 1): trap simples de Tab — no
              // último focável, Tab volta ao primeiro; no primeiro,
              // Shift+Tab vai ao último. Sem isso o foco escapava para o
              // fundo da tela apesar do aria-modal.
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  fecharAvaliacaoPerguntando();
                  return;
                }
                if (e.key === "Tab") {
                  const focaveis =
                    e.currentTarget.querySelectorAll<HTMLElement>(
                      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                    );
                  if (focaveis.length === 0) return;
                  const primeiro = focaveis[0];
                  const ultimo = focaveis[focaveis.length - 1];
                  // Logo ao abrir o foco está na própria folha: para o
                  // Shift+Tab ela também é "o primeiro".
                  if (
                    e.shiftKey &&
                    (document.activeElement === primeiro ||
                      document.activeElement === e.currentTarget)
                  ) {
                    e.preventDefault();
                    ultimo.focus();
                  } else if (!e.shiftKey && document.activeElement === ultimo) {
                    e.preventDefault();
                    primeiro.focus();
                  }
                }
              }}
            >
              {/* Header */}
              <div className="mb-6 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-600">
                    Avaliação do Produto
                  </span>
                  <h3
                    id="titulo-avaliacao"
                    className="mt-0.5 max-w-[280px] truncate text-base font-extrabold uppercase leading-tight text-zinc-900"
                  >
                    {reviewingItem.productName}
                  </h3>
                </div>
                <button
                  onClick={fecharAvaliacaoPerguntando}
                  // Laudo 05/09, M5: o nome acessível era "✕" — agora diz
                  // o que fecha.
                  aria-label="Fechar avaliação"
                  className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-xs font-bold text-zinc-650 transition-colors after:absolute after:-inset-1.5 after:content-[''] hover:bg-zinc-300 hover:text-zinc-900"
                >
                  ✕
                </button>
              </div>

              <ReviewForm
                productId={reviewingItem.productId}
                nomeCadastrado={profile?.full_name}
                initialRating={reviewingItem.rating}
                temTextoRef={avaliacaoTemTextoRef}
                enviandoRef={avaliacaoEnviandoRef}
                onSuccess={() => {
                  setReviewedProductIds((prev) => {
                    const next = new Set(prev);
                    next.add(reviewingItem.productId);
                    return next;
                  });
                  fecharAvaliacao();
                }}
              />
            </div>
          </div>,
          document.body,
        )}

      <AlertDialog
        open={confirmandoDescarteAvaliacao}
        onOpenChange={setConfirmandoDescarteAvaliacao}
      >
        <AlertDialogContent
          data-pedido-detalhe-dialogo="confirmacao"
          overlayClassName="z-[130]"
          className="z-[130]"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Descartar o que você escreveu?</AlertDialogTitle>
            <AlertDialogDescription>
              Se sair agora, o comentário que você escreveu será perdido.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar escrevendo</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                avaliacaoTemTextoRef.current = false;
                setConfirmandoDescarteAvaliacao(false);
                fecharAvaliacao();
              }}
            >
              Descartar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={perguntandoCancelar && podeCancelarPedido}
        onOpenChange={setPerguntandoCancelar}
      >
        <AlertDialogContent
          data-pedido-detalhe-dialogo="confirmacao"
          overlayClassName="z-[130]"
          className="z-[130] sm:max-w-sm"
          onCloseAutoFocus={(event) => {
            const botao = botaoCancelarPedidoRef.current;
            const destino =
              botao && !botao.disabled ? botao : tituloDoPedidoRef.current;
            if (!destino) return;
            event.preventDefault();
            destino.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar este pedido?</AlertDialogTitle>
            <AlertDialogDescription aria-live="polite">
              {/* Pedido que não é mais cancelável não ganha frase sobre o
                  dinheiro, nem no render em que a caixa está fechando. */}
              {order && podeCancelarPedido
                ? textoDoCancelamentoDe(order)
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">
              Manter pedido
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                // O primeiro "sim" fecha a pergunta. Enquanto a caixa some
                // (~200 ms) o botão ainda está na tela: um segundo toque
                // chega aqui já com a pergunta fechada e não faz nada --
                // mesmo que o servidor tenha respondido rápido e a guarda
                // de `cancelandoRef` já tenha sido solta.
                if (!perguntandoCancelar) return;
                setPerguntandoCancelar(false);
                void executarCancelamento();
              }}
            >
              Cancelar pedido
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
