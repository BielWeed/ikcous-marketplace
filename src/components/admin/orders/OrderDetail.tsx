import { LazyImage } from "@/components/LazyImage";
import { DesistenciaNaFicha } from "@/components/admin/orders/AvisoDeDesistencia";
import {
  AvisoDeCaixaNoRecebimento,
  ConfirmarRecebimento,
} from "@/components/admin/orders/ConfirmarRecebimento";
import { DesfazerRecebimento } from "@/components/admin/orders/DesfazerRecebimento";
import { EnviarAoMototaxi } from "@/components/admin/orders/EnviarAoMototaxi";
import { RegistrarDevolucaoNaLoja } from "@/components/admin/orders/RegistrarDevolucaoSheet";
import {
  AVISO_DE_RESERVA_AO_AVANCAR_PIX,
  aguardaPixOnline,
  avisoDePixVencido,
} from "@/components/admin/orders/aviso-de-pix-vencido";
import { avisoDeRastreio } from "@/components/admin/orders/aviso-de-rastreio";
import {
  corpoFinalizarPedido,
  tituloFinalizarPedido,
} from "@/components/admin/orders/texto-de-finalizar-pedido";
import { AnularVendaDoBalcao } from "@/components/admin/pdv/AnularVendaDoBalcao";
import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { branding } from "@/config/branding";
import { useAgoraDoPainel } from "@/hooks/useAgoraDoPainel";
import { useAnularVendaDoBalcao } from "@/hooks/useAnularVendaDoBalcao";
import { useCanceladoSozinhoDoPedido } from "@/hooks/useCanceladoSozinhoDoPedido";
import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import { useDevolucaoConcluidaDoPedido } from "@/hooks/useDevolucaoConcluidaDoPedido";
import { useDevolucoesDoPedidoAdmin } from "@/hooks/useDevolucoesDoPedidoAdmin";
import { instanteDoDia, useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import {
  DEPOIS_DO_DIA_COM_CLIENTE,
  DEPOIS_DO_DIA_SEM_CLIENTE,
  FRASE_ANULAR_SO_NO_MESMO_DIA,
  anulacaoDoBalcaoPassouDoDia,
  podeAnularVendaDoBalcao,
} from "@/lib/anulacao-do-balcao";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { anoNoFusoDaLoja, dataNoFusoDaLoja } from "@/lib/data-da-loja";
import type { DesistenciaNoPedido } from "@/lib/desistencias-do-painel";
import { formaDeEntregaDaNota } from "@/lib/forma-de-entrega-da-nota";
import {
  ROTULO_SEM_VALOR_A_PAGAR,
  momentoDoPagamentoNaMao,
  pedidoSemValorAPagar,
  rotuloDaFormaDoPedidoParaALojista,
} from "@/lib/forma-de-pagamento";
import {
  fraseDeEsperaDoPedido,
  idadeDoPedidoPendente,
} from "@/lib/idade-do-pedido-pendente";
import { montarLinhasDoEndereco } from "@/lib/linhas-do-endereco-do-pedido";
import {
  codigoDeRastreioPareceLink,
  codigoDeRastreioTemLetraOuDigito,
  linkDeRastreioDeCodigoValido,
  normalizarCodigoDeRastreio,
} from "@/lib/link-de-rastreio";
import {
  mensagemDoStatusNoWhatsapp,
  rotuloDoStatusParaACliente,
} from "@/lib/mensagem-do-status-no-whatsapp";
import { nomeDaClienteNoPedido } from "@/lib/nome-da-cliente-no-balcao";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import {
  MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA,
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  PRAZO_DA_LEITURA_DO_TAMANHO_E_COR_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { quemVaiReceberSeForOutro } from "@/lib/quem-vai-receber";
import { buscaDoMapaDoEndereco } from "@/lib/query-maps-do-endereco";
import {
  rotuloDaVariacao,
  rotuloDaVariacaoGuardada,
} from "@/lib/rotulo-da-variacao";
import { consultarSituacaoDoCaixa } from "@/lib/situacao-do-caixa";
import { supabase } from "@/lib/supabase";
import { telefoneDaLojaParaExibicao } from "@/lib/telefone-br";
import { textoCancelamentoDoPainel } from "@/lib/texto-cancelamento-do-painel";
import { textoSemControlesDeDirecao } from "@/lib/texto-sem-controles-de-direcao";
import { tipoDeEntregaDoPedido } from "@/lib/tipo-de-entrega-do-pedido";
import { cn } from "@/lib/utils";
import { DIAS_PARA_VENCER_PEDIDO_DE_CONTA } from "@/lib/vagas-de-visitante";
import { linkWhatsappDoCliente } from "@/lib/whatsapp-do-cliente";
import type { Order, OrderStatus, PaymentStatus } from "@/types";
import {
  Check,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Loader2,
  MapPin,
  Package,
  Plus,
  Printer,
  Tag,
  Truck,
  X,
  XCircle,
} from "lucide-react";
import {
  type RefObject,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { AvisoDeReembolsoEmDobro } from "./AvisoDeReembolsoEmDobro";
import {
  AvisoFalhaNaLeituraDasDevolucoes,
  DevolucaoDoPedidoAdminCard,
} from "./DevolucaoDoPedidoAdminCard";
import { EstornoCard } from "./EstornoCard";
import { EtiquetaDoPedidoCard } from "./EtiquetaDoPedidoCard";
import { OrderReceipt } from "./OrderReceipt";
import {
  OrderStatusBadge,
  PaymentStatusBadge,
  ROTULO_PRONTO_PARA_RETIRAR,
  rotuloDoPagamento,
  rotuloDoStatus,
} from "./OrderStatusBadge";
import { podeRegistrarPagamento } from "./podeRegistrarPagamento";
import { rascunhosDaNota, rascunhosDoRastreio } from "./rascunhos-da-ficha";

const statusFlow: OrderStatus[] = [
  "pending",
  "processing",
  "shipping",
  "delivered",
];
const TRAVA_CONFIRMAR_FINALIZAR_MS = 500;

function adicionarId(
  atual: ReadonlySet<string>,
  id: string,
): ReadonlySet<string> {
  if (atual.has(id)) return atual;
  const proximo = new Set(atual);
  proximo.add(id);
  return proximo;
}

function removerId(
  atual: ReadonlySet<string>,
  id: string,
): ReadonlySet<string> {
  if (!atual.has(id)) return atual;
  const proximo = new Set(atual);
  proximo.delete(id);
  return proximo;
}

// Os três estados em que a cobrança online não se resolveu a favor do
// lojista: dinheiro ainda não entrou (ou não vai entrar). Avançar o pedido
// nesses estados encaminha mercadoria sem o dinheiro confirmado — por isso
// pedem confirmação de pedido não pago. `pago_apos_expirar` pede uma
// conferência diferente: houve pagamento, mas fora do fluxo. `pago` e
// `null` (sem cobrança online, ex.: pagamento na entrega) ficam fora da lista.
//
// Falta um SEXTO valor nesta conta, e a omissão é deliberada: `expirado`
// (o PIX venceu e o dinheiro nunca entrou) pertenceria à lista pelo
// critério acima, e não está nela porque HOJE ele nunca aparece sozinho —
// todo escritor de `payment_status='expirado'` grava `status='cancelled'`
// no mesmo UPDATE (`expirar_pedidos_vencidos`, e o backfill de
// 20260807000002), e pedido cancelado não mostra o botão "Avançar". Ou
// seja: a lista está certa por uma garantia que mora em OUTRO arquivo.
//
// ! Se algum dia existir caminho que deixe um `expirado` com status vivo
// (um "reabrir pedido", uma reconciliação que marque sem cancelar), o
// aviso deixa de disparar EM SILÊNCIO no caso mais óbvio de "não pagou".
// Achado da 2ª revisão da ficha, que derrubou o próprio achado para hoje e
// registrou o gatilho. O tipo `PaymentStatus[]` não obriga ninguém a
// decidir sobre valor novo — se a união crescer, esta linha não reclama.
//
// VERIFICADO (Task 3c do plano
// docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md): a revisão
// avaliou `recebido_na_entrega` como oitavo candidato a este array e
// refutou por polaridade — esta lista é de "NÃO pagou"
// (`aguardando`/`recusado`/`estornado`), e `recebido_na_entrega` é
// exatamente o dinheiro entrando pela mão da loja. Ficar de fora é o
// comportamento certo: o botão "Avançar" não precisa pedir confirmação
// quando o pagamento já foi confirmado. Não reabrir isto sem fato novo.
const paymentStatusQuePedeConfirmacao: PaymentStatus[] = [
  "aguardando",
  "recusado",
  "estornado",
];

const getNextStatus = (current: OrderStatus): OrderStatus | null => {
  const currentIndex = statusFlow.indexOf(current);
  if (currentIndex < statusFlow.length - 1) {
    return statusFlow[currentIndex + 1];
  }
  return null;
};

// Rótulo do método de pagamento na ficha. T3 (lote B, 12/09): "Rede PIX" e
// "Rede Crédito" eram vocabulário de operador. Agora a ficha usa o MESMO
// rótulo da planilha e da lista (`rotuloDaFormaDoPedido`, defeito D4 de
// 28/09): cartão no balcão é "na maquininha", no site é "na entrega", e
// "online" nunca vira "Dinheiro" (quem lança o caixa a partir daqui não pode
// ler dinheiro e cobrar de novo). O PIX segue curto, como a ficha já dizia —
// menos na compra de R$ 0,00 (cupom de 100%), que não tem forma de pagamento:
// ali vale o rótulo único ("Sem valor a pagar").
const getPaymentMethodLabel = (order: Order) =>
  order.paymentMethod === "pix" && !pedidoSemValorAPagar(order)
    ? "PIX"
    : rotuloDaFormaDoPedidoParaALojista(order);

// T3 (lote B, 12/09) — a frase-situação do dinheiro no cabeçalho da seção
// Pagamento (emprestada da direção "Dinheiro primeiro"): a primeira dúvida
// ao abrir a ficha é "esse pedido está pago?". Uma linha, derivada SÓ de
// dados que já existem no pedido — nenhuma regra nova de dinheiro aqui.
//
// 🔴 A fonte do "estado do dinheiro" é a MESMA do selo (`rotuloDoPagamento`,
// de OrderStatusBadge): é ela que resolve o cruzamento pago+cancelado →
// "Pago e cancelado — precisa de atenção" (e os outros casos de atenção).
// Quando o selo pede atenção, a frase REPETE o veredito dele — frase e selo
// saem da mesma decisão e não podem discordar justamente no caso em que o
// dinheiro está preso. Só os casos SEM atenção pendente ganham frase de
// contexto (site/entrega).
//
// `devolucaoConcluida`: entregue + estornado só é caso resolvido com a PROVA de
// que a devolução desse pedido foi concluída (ver `OrderStatusBadge`); sem
// ela, o selo — e, portanto, esta frase — pede atenção (pode ser chargeback).
function fraseSituacaoDoPagamento(
  order: Order,
  devolucaoConcluida: boolean,
): string {
  const valor = (order?.total || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
  });
  const rotuloDoSelo = rotuloDoPagamento(
    order.paymentStatus,
    order.status,
    order.canal,
    devolucaoConcluida,
    !!order.retiradaNaLoja,
  );
  if (rotuloDoSelo.includes("precisa de atenção")) {
    return `${rotuloDoSelo} · R$ ${valor}`;
  }
  // Pedido CANCELADO sem dinheiro entrado (achado 2, menor, da revisão
  // cruzada do PR 549): "Falta receber na entrega" num pedido morto mandava
  // o lojista cobrar quem nunca vai pagar — o próprio
  // `podeRegistrarPagamento` já esconde o botão nesses pedidos. Os casos em
  // que o dinheiro ENTROU e o pedido morreu (pago, recebido_na_entrega)
  // caíram no ramo de atenção acima; o que chega aqui é "nada entrou, nada
  // se deve" — cobre também o online aguardando num pedido já cancelado.
  // Cancelado e devolvido por inteiro: caso resolvido (o selo é neutro), e a
  // frase diz o que aconteceu com o dinheiro em vez de "nada a receber".
  if (order.status === "cancelled" && order.paymentStatus === "estornado") {
    return `Estornado · R$ ${valor}`;
  }
  if (order.status === "cancelled") {
    return "Cancelado · nada a receber";
  }
  // Pagamento na entrega (cash/pix/card): quem decide "entrou" é o registro
  // do recebimento — a MESMA verdade que decide o botão "Marcar como
  // recebido" (`podeRegistrarPagamento`). `recebido_na_entrega` + cancelado
  // já caiu no ramo de atenção acima.
  if (order.paymentMethod !== "online") {
    // Compra que fechou em R$ 0,00 (cupom de 100%): o servidor a grava como
    // "pagar na entrega", mas não há o que receber — "Falta receber na
    // entrega · R$ 0,00" mandaria a lojista cobrar de quem não deve nada.
    if (pedidoSemValorAPagar(order)) {
      return ROTULO_SEM_VALOR_A_PAGAR;
    }
    // D1 (lote C4): o banco não ganhou canal como oitavo payment_status — a
    // venda de balcão grava o MESMO `recebido_na_entrega`/pagamento pendente
    // de sempre. Só a FRASE muda de "entrega" para "balcão" quando o canal
    // é presencial; sem canal presencial, nada muda.
    if (order.canal === "presencial") {
      return order.pagamentoRecebidoEm
        ? `Recebido no balcão · R$ ${valor}`
        : `Falta receber no balcão · R$ ${valor}`;
    }
    // Retirada na loja: a cliente vem buscar, ninguém entrega — "na retirada".
    const momento = momentoDoPagamentoNaMao(order.retiradaNaLoja);
    return order.pagamentoRecebidoEm
      ? `Recebido na ${momento} · R$ ${valor}`
      : `Falta receber na ${momento} · R$ ${valor}`;
  }
  // Cobrança pelo site, sem atenção pendente.
  if (order.paymentStatus === "pago") {
    return `Pago no site · R$ ${valor}`;
  }
  if (order.paymentStatus === "aguardando") {
    return `Aguardando pagamento no site · R$ ${valor}`;
  }
  if (order.paymentStatus === "recusado") {
    return `Pagamento recusado no site · R$ ${valor}`;
  }
  if (order.paymentStatus === "expirado") {
    return `Pagamento expirado no site · R$ ${valor}`;
  }
  // `null` com cobrança online não existe na prática (a cobrança nasce
  // "aguardando"); se aparecer, o rótulo do selo é a frase — sem inventar.
  return `${rotuloDoSelo} · R$ ${valor}`;
}

interface OrderDetailProps {
  order: Order;
  active?: boolean;
  onBack?: () => void;
  onStatusChange: (
    orderId: string,
    status: OrderStatus,
    statusEsperado?: OrderStatus,
    /** Só no cancelamento: o `payment_status` que a ficha mostrava ao abrir a
     *  confirmação. A edge recusa se o gravado já é outro (webhook). */
    pagamentoEsperado?: string,
  ) => Promise<void> | void;
  isOffline?: boolean;
  /**
   * Task 4b do plano docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md
   * — a função CRUA do hook (`useOrders.registrarPagamentoRecebido`), que
   * LANÇA em caso de falha. Não é o wrapper que `AdminOrdersView` usa no
   * cartão da lista (`handleRegistrarPagamento`, que engole o erro pra não
   * duplicar toast): a ficha precisa SABER se a gravação falhou antes de
   * decidir se avança o status (ver `confirmarRecebimentoEAvancar` abaixo),
   * e um wrapper que sempre resolve não deixaria ela saber.
   *
   * Opcional só para não quebrar os testes que montam `<OrderDetail>`
   * direto sem essa prop (ex.: painel-avisa-pedido-pago-e-cancelado.test.tsx).
   * Em produção, `AdminOrdersView` sempre passa.
   */
  onRegistrarPagamento?: (
    orderId: string,
    recebido: boolean,
  ) => Promise<unknown>;
  /**
   * A-3 (laudo varredura 01/09): nome da LOJA para o recibo impresso, vindo
   * de cima (`AdminOrdersView`, que lê `config.storeName` do useStore).
   * Opcional: os testes que montam `<OrderDetail>` direto sem a prop fazem o
   * recibo cair no fallback do branding (ver OrderReceiptProps).
   */
  storeName?: string;
  /**
   * Leva à tela de Devoluções (o card de devolução do produto abre a
   * devolução escolhida lá). Opcional pelo mesmo motivo das outras: testes
   * montam `<OrderDetail>` sem ela, e aí o card só informa.
   */
  onAbrirDevolucoes?: (id: string) => void;
  /**
   * Só vem quando o pedido está no painel de cancelados da lista: é lá que
   * moram "O produto voltou" e "Já devolvi ao cliente". Só navega.
   */
  onAbrirCancelados?: (pedidoId: string) => void;
  /**
   * Avisa a cada mudança se há anotação ou código de rastreio digitados e
   * ainda não salvos (texto diferente do gravado). É com isso que a tela de
   * cima segura o Voltar e pergunta antes de descartar. Opcional pelo mesmo
   * motivo das outras: testes montam `<OrderDetail>` sem ela.
   */
  onRascunhoPendente?: (pendente: boolean) => void;
  /**
   * Chamado quando um estorno manual (ou saída total dos 7 dias) marca o pedido
   * inteiro como `estornado` pelo cartão de devolução da ficha.
   */
  onEstornado?: (orderId: string) => void;
  /**
   * Avisa a tela de cima quando o código de rastreio do pedido foi salvo (ou
   * relido do servidor), para manter o pedido no pai em dia antes do envio da
   * mensagem no WhatsApp. Opcional para testes que montam `<OrderDetail>` direto.
   */
  onTrackingSaved?: (orderId: string, trackingCode: string) => void;
  /**
   * Abre o WhatsApp do pedido usando a mensagem do status atual (e o horário
   * de atendimento da loja). Opcional para testes que montam `<OrderDetail>` direto.
   */
  onWhatsApp?: (order: Order) => void;
  /** Desistência localizada neste pedido (a conferir ou já conferida). */
  desistencia?: DesistenciaNoPedido;
  /** A leitura das desistências caiu: não dá para dizer que não há. */
  falhaNaDesistencia?: boolean;
  onConferirDesistenciaDeNovo?: () => void;
  /** Atalho para Devoluções; sem argumento, a lista de sempre. */
  onAbrirDesistencia?: (desistencia?: DesistenciaNoPedido) => void;
}

const globalSkuCache: Record<string, string> = {};
const UUID_DO_CATALOGO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ehIdDoCatalogo(id: string | null | undefined): id is string {
  return typeof id === "string" && UUID_DO_CATALOGO.test(id);
}
// Rótulo da variação ("Cor Azul · Tamanho M") por id da variação, lido na
// mesma consulta do código interno. Vale como reserva quando a linha do
// pedido ainda não tem retrato. "" = lida, sem texto.
//
// A cópia VENCE em 60 s (`lidoEm`): a lojista corrige o nome da opção no
// produto e volta ao pedido, e o papel não pode sair com o nome antigo (a
// exportação em CSV já lê o cadastro de novo a cada vez). Dentro do minuto a
// ficha reaproveita, para abrir pedidos em sequência sem piscar nem repetir
// consulta. Vencida = conta como "ainda não lida" e a ficha lê de novo.
const VALIDADE_DO_ROTULO_DA_VARIACAO_MS = 60_000;
type CopiaDoRotuloDaVariacao = { rotulo: string; lidoEm: number };
const globalVariacaoCache = new Map<string, CopiaDoRotuloDaVariacao>();
const rotuloDaVariacaoEmDia = (id: string): boolean => {
  const copia = globalVariacaoCache.get(id);
  return (
    copia !== undefined &&
    Date.now() - copia.lidoEm < VALIDADE_DO_ROTULO_DA_VARIACAO_MS
  );
};
const FIM_DA_FILA_DE_NOTAS = "fim-da-fila-de-notas";
const filaNotas = new Map<
  string,
  { pendente: Promise<unknown>; eventos: EventTarget }
>();

// Carimbo (`updated_at`, posto pelo servidor) da anotação como ESTA tela a viu
// por último, por pedido; `null` = não havia anotação. Salvar só vale se a
// anotação ainda tiver esse carimbo: sem isso, dois aparelhos no mesmo pedido
// se apagam em silêncio (o último "ganha"). Vive no módulo, como `filaNotas`,
// porque quem lê é a gravação que sai da fila, depois do clique: um segundo
// salvar atrás de um primeiro ainda no ar usa o carimbo que o primeiro deixou.
const versoesDasNotas = new Map<string, string | null>();

// Código que o servidor devolve quando o `insert` esbarra numa anotação que
// já existe (um aparelho criou depois que o outro leu "sem anotação").
const CODIGO_LINHA_JA_EXISTE = "23505";

// Teto do código de rastreio (o banco não tem trava); a devolução usa o mesmo
// 60 no banco. Vale para o código JÁ sem espaços.
const LIMITE_CODIGO_RASTREIO = 60;

const MENSAGEM_RASTREIO_NAO_GRAVADO =
  "O código de rastreio não foi salvo. Tente de novo ou recarregue a página: sua sessão pode ter expirado.";

/**
 * 27/11/2026 (caça): o "Salvar" do rastreio aceitava, sem aviso, um código que
 * já estava em OUTRO pedido da loja (colado do pedido errado): a cliente deste
 * pedido passava a acompanhar o pacote de outra pessoa. Devolve o id de outro
 * pedido (id diferente) que já tem o código JÁ LIMPO, ou `null`. Quem chama
 * pergunta antes de gravar, sem bloquear (envio conjunto é legítimo).
 *
 * Falha, recusa ou falta de resposta devolvem `null`: a pergunta é ajuda, e
 * nunca pode impedir a loja de salvar o rastreio (o que já funcionava). A
 * leitura é a do admin atual (`marketplace_orders_select_policy`); quem não é
 * admin só enxerga os próprios pedidos e, por isso, não vê o aviso.
 */
async function outroPedidoComORastreio(
  pedidoId: string,
  codigo: string,
): Promise<string | null> {
  try {
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .from("marketplace_orders")
          .select("id")
          .eq("tracking_code", codigo)
          .neq("id", pedidoId)
          .limit(1),
      ),
      PRAZO_DAS_ACOES_DO_PEDIDO_MS,
      () => erroDeConsultaSemResposta(),
    );
    if (error) return null;
    const outro = data?.[0]?.id;
    return typeof outro === "string" && outro !== "" ? outro : null;
  } catch {
    return null;
  }
}

const lerNotaInterna = async (pedidoId: string, sinal?: AbortSignal) => {
  const consulta = supabase
    .from("marketplace_order_internal_notes")
    .select("note, updated_at")
    .eq("order_id", pedidoId);
  const comSinal =
    (sinal && typeof consulta.abortSignal === "function"
      ? consulta.abortSignal(sinal)
      : undefined) ?? consulta;
  const { data, error } = await comSinal.maybeSingle();
  if (error) throw error;
  return {
    note: data?.note || "",
    updatedAt: data ? data.updated_at : null,
  };
};

// Grava a anotação SÓ se ela ainda estiver como esta tela a viu pela última
// vez. `conflito` = nenhuma linha foi gravada porque outro aparelho mexeu
// antes (nada foi sobrescrito).
const gravarNotaInterna = async (pedidoId: string, note: string) => {
  const tabela = supabase.from("marketplace_order_internal_notes");
  const visto = versoesDasNotas.get(pedidoId) ?? null;
  if (visto === null) {
    // Não havia anotação quando a tela leu.
    if (!note) return { error: null, conflito: false };
    const { data, error } = await tabela
      .insert({ order_id: pedidoId, note })
      .select("updated_at");
    if (error?.code === CODIGO_LINHA_JA_EXISTE) {
      return { error: null, conflito: true };
    }
    if (!error) versoesDasNotas.set(pedidoId, data?.[0]?.updated_at ?? null);
    return { error, conflito: false };
  }
  const filtrada = note
    ? tabela.update({ note }).eq("order_id", pedidoId).eq("updated_at", visto)
    : tabela.delete().eq("order_id", pedidoId).eq("updated_at", visto);
  const { data, error } = await filtrada.select("updated_at");
  if (error) return { error, conflito: false };
  if (!data?.length) return { error: null, conflito: true };
  versoesDasNotas.set(pedidoId, note ? (data[0].updated_at ?? null) : null);
  return { error: null, conflito: false };
};

// Redesenho da ficha (08/10/2026, aprovado pelo dono): a MESMA linguagem do
// card de pedido redesenhado em 07/10 (`AdminOrderCard`) — blocos
// `rounded-2xl border-admin-border bg-admin-raised`, sem vidro pesado nem brilho,
// rótulos em minúsculas com inicial maiúscula, nada abaixo de 12px. Só
// APARÊNCIA e ORDEM mudaram: nenhuma regra de dinheiro, status ou permissão.
const blocoDaFicha = "rounded-2xl border border-admin-border bg-admin-raised";
const tituloDoBloco = "text-sm font-medium text-zinc-200";

// Os selos de status vêm de `OrderStatusBadge.tsx` (componente compartilhado
// com a lista, escrito em caixa alta de 9px e com `truncate`). Aqui, por
// fora, o texto do selo ganha a escala da ficha e QUEBRA linha em vez de
// virar "PAGO E CANCELADO — PRECIS…" — sem tocar no componente dos outros
// usos (que continua como está).
const seloDaFicha =
  "selo-ficha w-fit [&>span]:whitespace-normal [&>span]:text-xs [&>span]:font-semibold [&>span]:normal-case [&>span]:tracking-normal";

// Mesmo número que o resto da ficha sempre mostrou (`toLocaleString` pt-BR com
// duas casas) — só deixou de repetir a chamada em cada linha.
const formatarValor = (valor: number) =>
  valor.toLocaleString("pt-BR", { minimumFractionDigits: 2 });

function ItemSkuBadge({
  loading,
  itemSku,
  productId,
}: Readonly<{
  loading: boolean;
  itemSku?: string;
  productId?: string;
}>) {
  if (loading) {
    return (
      <span className="animate-pulse font-mono text-xs text-zinc-400">
        Carregando código…
      </span>
    );
  }
  if (itemSku) {
    return (
      <span className="rounded bg-admin-gold/10 px-1.5 py-0.5 font-mono text-xs text-admin-gold">
        Código do cadastro: {itemSku}
      </span>
    );
  }
  // Achado 15 da auditoria de 20/08/2026: sem SKU e sem produto vinculado
  // (item.productId vazio — product_id nulo no banco), a tela imprimia
  // "ID: #" sozinho, um campo com cara de quebrado. Sem id nenhum para
  // mostrar, o campo inteiro some em vez de aparecer vazio.
  if (!productId) {
    return null;
  }
  return (
    <span className="font-mono text-xs text-zinc-400">
      ID: #{productId.slice(-6)}
    </span>
  );
}

// Cabeçalho da ficha: título curto, data e hora, e a espera do pedido
// pendente parado numa pílula (LOTE-758: neutra de 3 a 6 dias, âmbar de 7 em
// diante — cor só onde pede atenção). Os botões de ação moram na barra fixa
// do topo (`OrderActionBar`, pedido do dono 20/09). O status do PEDIDO já é
// lido na trilha e a situação do PAGAMENTO mora no bloco do dinheiro (uma
// vez só) — por isso nenhum dos dois selos fica aqui, com TRÊS exceções:
//  - pedido CANCELADO não tem trilha: o aviso "Pedido cancelado" é o status;
//  - status FORA da trilha que não seja cancelado (ex.: `new`, desconhecido):
//    o selo do pedido fica aqui, senão a ficha não diria em que pé ele está;
//  - pagamento que "precisa de atenção" (pago e cancelado, estornado, pago
//    fora do fluxo): o selo continua no TOPO, onde o olho cai primeiro — o
//    dinheiro preso não pode ficar só no meio da ficha.
interface OrderHeaderProps {
  order: Order;
  /** A devolução do pedido entregue e estornado foi concluída por inteiro
   * (prova que torna o selo neutro; ver `useDevolucaoConcluidaDoPedido`). */
  devolucaoConcluida: boolean;
  /** Pix do app vencido num pedido já em andamento (`avisoDePixVencido`). */
  avisoDoPixVencido: string | null;
  /** Dias cheios de espera do pedido pendente (`idadeDoPedidoPendente`). */
  diasDeEspera: number | null;
  // Motivo pelo qual o papel ainda não pode sair com tamanho e cor (achado e8
  // da caça): o texto aparece ao lado do botão desligado. `null` = pode imprimir.
  motivoDeNaoImprimir?: string | null;
  /** Alvo do foco quando a pergunta de cancelar fecha e o botão que a abriu
   * ficou desligado ou sumiu (ver `useConfirmarAcao`). */
  tituloRef?: RefObject<HTMLHeadingElement | null>;
}

function OrderHeader({
  order,
  devolucaoConcluida,
  avisoDoPixVencido,
  diasDeEspera,
  motivoDeNaoImprimir = null,
  tituloRef,
}: Readonly<OrderHeaderProps>) {
  const criadoEm = new Date(order.createdAt);
  // Mesmo calendário de Brasília usado pelo filtro da lista de pedidos, no
  // formato curto do desenho: "18 nov 2026" (o Intl escreve "nov.", sem o ponto).
  // Data inválida: `formatToParts` LANÇA (derrubaria a ficha); fica o texto
  // que `toLocaleDateString` sempre deu nesse caso.
  const data = Number.isNaN(criadoEm.getTime())
    ? criadoEm.toLocaleDateString("pt-BR")
    : (() => {
        const partes = new Intl.DateTimeFormat("pt-BR", {
          timeZone: "America/Sao_Paulo",
          day: "numeric",
          month: "short",
          year: "numeric",
        }).formatToParts(criadoEm);
        const parte = (tipo: Intl.DateTimeFormatPartTypes) =>
          partes.find((p) => p.type === tipo)?.value ?? "";
        return `${parte("day")} ${parte("month").replace(".", "")} ${parte("year")}`;
      })();
  const hora = criadoEm.toLocaleTimeString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  });
  const statusForaDaTrilha =
    order.status !== "cancelled" && !statusFlow.includes(order.status);
  // A frase inteira de sempre ("Este pedido espera você há N dias.") fica
  // para o leitor de tela; na tela, a pílula curta. A partir de 3 dias, como
  // antes (`fraseDeEsperaDoPedido` decide).
  const fraseDeEspera = fraseDeEsperaDoPedido(diasDeEspera);
  const esperaPedeAtencao = (diasDeEspera ?? 0) >= 7;
  const pagamentoPedeAtencao = rotuloDoPagamento(
    order.paymentStatus,
    order.status,
    order.canal,
    devolucaoConcluida,
  ).includes("precisa de atenção");
  // lote-792: o pedido que ninguém aceitou a tempo (visitante 72 h, conta
  // 7 dias) é cancelado pelo banco; sem o motivo, a lojista não sabia por que
  // a venda sumiu.
  const canceladoSozinho = useCanceladoSozinhoDoPedido(order);
  const prazoDoCancelamentoSozinho =
    order.userId == null ? "72 h" : `${DIAS_PARA_VENCER_PEDIDO_DE_CONTA} dias`;

  return (
    <header className="space-y-2">
      {/* Imprimir mora na linha do título, no canto direito (pedido do dono):
          o texto à esquerda tem min-w-0 e pode quebrar; o botão é shrink-0
          e nunca sai da tela, nem em 320px. */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1
              ref={tituloRef}
              tabIndex={-1}
              className="break-words text-2xl font-semibold leading-tight tracking-tight text-white"
            >
              Pedido #{numeroDoPedido(order.id)}
            </h1>
            {statusForaDaTrilha && (
              <OrderStatusBadge
                status={order.status}
                retiradaNaLoja={order.retiradaNaLoja}
                className={seloDaFicha}
              />
            )}
          </div>
          <p className="text-sm tabular-nums text-zinc-400">
            {data} · {hora}
          </p>
        </div>
        <Button
          variant="ghost"
          onClick={() => globalThis.print()}
          disabled={!!motivoDeNaoImprimir}
          aria-describedby={
            motivoDeNaoImprimir ? "motivo-de-nao-imprimir" : undefined
          }
          className="size-11 shrink-0 rounded-[12px] border border-solid border-admin-border bg-white/5 p-0 text-zinc-200 transition-colors hover:bg-white/10 active:scale-95"
          title="Imprimir Pedido"
          aria-label="Imprimir Pedido"
        >
          <Printer className="size-5" />
        </Button>
      </div>
      {motivoDeNaoImprimir && (
        <p id="motivo-de-nao-imprimir" className="text-xs text-amber-300">
          {motivoDeNaoImprimir}
        </p>
      )}

      {pagamentoPedeAtencao && (
        <PaymentStatusBadge
          paymentStatus={order.paymentStatus}
          orderStatus={order.status}
          canal={order.canal}
          devolucaoConcluida={devolucaoConcluida}
          className={seloDaFicha}
        />
      )}

      {order.status === "cancelled" && (
        <div className="flex items-start gap-3 rounded-2xl border border-admin-border bg-admin-surface p-3.5">
          <XCircle className="mt-0.5 size-5 shrink-0 text-red-400" />
          <div>
            <p className="text-sm font-medium text-red-400">Pedido cancelado</p>
            <p className="mt-0.5 text-xs text-zinc-400">
              {canceladoSozinho
                ? `Cancelado sozinho: ninguém aceitou em ${prazoDoCancelamentoSozinho}.`
                : "Este pedido foi cancelado e não pode prosseguir."}
            </p>
          </div>
        </div>
      )}

      {avisoDoPixVencido && (
        <p className="flex items-center gap-1.5 text-sm text-amber-400">
          <Clock className="size-4 shrink-0" />
          {avisoDoPixVencido}
        </p>
      )}

      {fraseDeEspera && (
        <p
          data-testid="espera-do-pedido"
          className={cn(
            "flex h-7 w-fit items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium",
            esperaPedeAtencao
              ? "border-amber-500/30 bg-amber-500/[0.12] text-amber-300"
              : "border-transparent bg-white/[0.06] text-zinc-300",
          )}
        >
          <Clock
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0",
              esperaPedeAtencao && "text-amber-400",
            )}
          />
          <span aria-hidden="true">Esperando há {diasDeEspera} dias</span>
          <span className="sr-only">{fraseDeEspera}</span>
        </p>
      )}
    </header>
  );
}

interface OrderActionBarProps {
  orderId: string;
  orderStatus: OrderStatus;
  nextStatus: OrderStatus | null;
  /** Retirada na loja: o avanço para `shipping` se lê "Pronto para retirar". */
  retiradaNaLoja?: boolean;
  mensagemDeRastreio?: string;
  isOffline: boolean;
  isUpdatingStatus: boolean;
  // Dois callbacks, não um: "Avançar" e "Cancelar pedido" são ações
  // distintas por natureza (uma confirma pagamento pendente, a outra
  // confirma o CANCELAMENTO — laudo #2, L-1: cancelar parou de ser um
  // clique sem guarda) — a distinção continua estrutural, cada botão chama
  // o seu; quem pergunta é o handler de cada um.
  onAdvance: (
    id: string,
    nextStatus: OrderStatus,
    botao: HTMLButtonElement,
  ) => void;
  onCancel: (id: string) => void;
}

// Pedido do dono (20/09/2026, com captura): a ação do momento volta para o
// TOPO, PRESA logo abaixo da barra "ADMIN" do painel — onde o olho já está.
// É sticky (não fixed): gruda no topo do painel de rolagem, que fica
// exatamente sob a barra ADMIN (h-11, lg:hidden), e não depende de
// containing block — a mesma lição do bug da barra que rolava junto. No
// desktop a barra ADMIN não existe e ela gruda no topo do painel. São os
// MESMOS botões e guardas de sempre (o 🖨 imprimir foi para o cabeçalho): ✕ Cancelar pedido
// (pílula de contorno vermelho suave, sem preenchimento) · Avançar → próxima etapa
// (dourado, primária, ocupa o resto). Redesenho de 08/10: menos brilho e
// sombra, letra de 14px em vez de 10–11px em caixa alta, alvo de toque de 44px.
function OrderActionBar({
  orderId,
  orderStatus,
  nextStatus,
  retiradaNaLoja,
  mensagemDeRastreio,
  isOffline,
  isUpdatingStatus,
  onAdvance,
  onCancel,
}: Readonly<OrderActionBarProps>) {
  const podeCancelar =
    orderStatus !== "cancelled" && orderStatus !== "delivered";
  const podeAvancar = nextStatus !== null && orderStatus !== "cancelled";

  // Sem ação nenhuma (pedido entregue ou cancelado) a barra não existe: o
  // botão de imprimir mora no cabeçalho, e uma faixa vazia só gastaria tela.
  if (!podeCancelar && !podeAvancar) return null;

  // z-40 basta: dentro do painel é o elemento mais alto ao rolar; a barra
  // ADMIN (z-50) e o menu inferior (z-[60]) vivem FORA do painel e não
  // competem. Linha separadora embaixo (border-b): ela é o teto da ficha.
  // Fundo OPACO: o conteúdo rola por baixo e não pode aparecer através.
  return (
    <div
      data-pedidos-acoes-ficha=""
      className="sticky top-0 z-40 border-b border-admin-border bg-admin-bg"
    >
      <div className="mx-auto flex w-full max-w-[600px] items-center gap-2 px-4 py-3 xl:max-w-none xl:px-6">
        {podeCancelar && (
          <Button
            onClick={() => onCancel(orderId)}
            disabled={isOffline || isUpdatingStatus}
            variant="ghost"
            className="flex h-11 shrink-0 items-center gap-1 rounded-full border border-solid border-red-400/25 px-3 text-sm font-medium text-red-400 transition-colors hover:bg-red-500/10 hover:text-red-300 active:scale-95 disabled:pointer-events-none disabled:opacity-40 min-[420px]:gap-1.5 min-[420px]:px-4"
            title="Cancelar pedido"
            aria-label="Cancelar pedido"
          >
            <XCircle className="size-4" />
            {/* Em tela estreita o botão principal precisa do espaço para o
                texto COMPLETO ("Avançar → Em Separação"): o Cancelar encolhe
                para "Cancelar" e o " pedido" volta a partir de 420px. O nome
                acessível continua "Cancelar pedido" (title e aria-label). */}
            <span>
              Cancelar<span className="hidden min-[420px]:inline"> pedido</span>
            </span>
          </Button>
        )}

        {podeAvancar && nextStatus && (
          <Button
            onClick={(event) => {
              if (!isUpdatingStatus) {
                onAdvance(orderId, nextStatus, event.currentTarget);
              }
            }}
            // Gravando é passageiro: `aria-disabled` mantém o foco no botão
            // (com `disabled` o Chrome joga o foco no <body>). O clique
            // repetido para na guarda acima. Sem internet continua `disabled`.
            disabled={isOffline}
            aria-disabled={isUpdatingStatus && !isOffline ? true : undefined}
            className="flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-normal rounded-xl bg-foreground px-2.5 text-sm font-semibold leading-tight text-background transition-colors hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40 lg:ml-auto lg:min-w-72 lg:flex-none lg:px-8"
          >
            {isUpdatingStatus ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                <span>Processando</span>
              </>
            ) : (
              <span className="text-center">{`Avançar → ${rotuloDoStatus(nextStatus, retiradaNaLoja)}`}</span>
            )}
          </Button>
        )}
      </div>
      {podeAvancar && mensagemDeRastreio && (
        <p className="mx-auto w-full max-w-[600px] px-4 pb-3 text-xs text-zinc-400 xl:max-w-none xl:px-6">
          {mensagemDeRastreio}
        </p>
      )}
    </div>
  );
}

interface OrderStepperPipelineProps {
  orderStatus: OrderStatus;
  retiradaNaLoja?: boolean;
  /** Venda de balcão: a trilha mostra só "Novo" e "Finalizado". */
  vendaDeBalcao?: boolean;
}

const statusesStepper: { key: OrderStatus; label: string }[] = [
  { key: "pending", label: "Novo" },
  { key: "processing", label: "Separação" },
  { key: "shipping", label: "Trânsito" },
  { key: "delivered", label: "Finalizado" },
];

// Trilha fina: bolinhas pequenas ligadas por uma linha de 2 px. LOTE-758 (sem
// dourado): a etapa ATUAL é a única clara (bolinha de 12 px com halo e rótulo
// forte); as demais têm bolinha de 10 px com contorno de 2 px, e a que já
// passou fica preenchida com a mesma cor do contorno — o "já foi" continua
// legível sem cor de destaque.
function OrderStepperPipeline({
  orderStatus,
  retiradaNaLoja,
  vendaDeBalcao,
}: Readonly<OrderStepperPipelineProps>) {
  if (orderStatus === "cancelled") return null;

  const posicaoNoFluxo = statusFlow.indexOf(orderStatus);
  // Venda de balcão não separa nem despacha: só "Novo" → "Finalizado". Cada
  // passo guarda a posição que tem no fluxo completo; o passo ativo é o
  // último já alcançado, então "Separação"/"Trânsito" (se existirem num
  // balcão) continuam marcando "Novo" e a trilha nunca fica sem passo ativo.
  const passos = statusesStepper
    .map((step, posicao) => ({ step, posicao }))
    .filter(
      ({ step }) =>
        !vendaDeBalcao || step.key === "pending" || step.key === "delivered",
    );
  const indiceAtivo =
    posicaoNoFluxo < 0
      ? -1
      : passos.reduce(
          (ativo, { posicao }, i) => (posicao <= posicaoNoFluxo ? i : ativo),
          -1,
        );
  const currentStepperIndex = indiceAtivo;

  return (
    <ol
      aria-label="Etapas do pedido"
      data-pedidos-etapas=""
      className="flex w-full items-start px-1"
    >
      {passos.map(({ step }, idx) => {
        const isCompleted = idx < currentStepperIndex;
        const isActive = idx === currentStepperIndex;

        return (
          <li
            key={step.key}
            aria-current={isActive ? "step" : undefined}
            className="relative flex flex-1 flex-col items-center gap-1.5"
          >
            {idx > 0 && (
              <span
                aria-hidden="true"
                className="absolute right-1/2 top-[5px] h-0.5 w-full bg-admin-border-strong"
              />
            )}
            <span
              aria-hidden="true"
              className={cn(
                "relative z-10 rounded-full",
                isActive &&
                  "size-3 bg-current text-white ring-4 ring-white/[0.14]",
                isCompleted &&
                  "my-px size-2.5 border-2 border-admin-border-strong bg-admin-border-strong",
                !isActive &&
                  !isCompleted &&
                  "my-px size-2.5 border-2 border-admin-border-strong bg-admin-bg",
              )}
            />
            <span
              className={cn(
                "text-center text-xs",
                isActive ? "font-semibold text-zinc-100" : "text-zinc-400",
              )}
            >
              {retiradaNaLoja && step.key === "shipping"
                ? ROTULO_PRONTO_PARA_RETIRAR
                : step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

interface OrderDeliveryCardProps {
  storeName?: string;
  order: Order;
  isOffline: boolean;
  copiedAddress: boolean;
  mapsUrlQuery: string;
  onCopyAddress: () => void;
  onWhatsAppDirect: () => void;
  // Laudo 0109 (A-7): null = número não abre conversa — sem botão.
  whatsappUrl: string | null;
}

// Bloco "Entrega": junta quem recebe (nome + WhatsApp), onde (endereço, ou
// o painel de retirada na loja) e como vai (forma de entrega da nota do
// checkout). Antes eram o card "Cliente" e, soltas na etiqueta, as dicas de
// frete.
function OrderDeliveryCard({
  storeName,
  order,
  isOffline,
  copiedAddress,
  mapsUrlQuery,
  onCopyAddress,
  onWhatsAppDirect,
  whatsappUrl,
}: Readonly<OrderDeliveryCardProps>) {
  // Retirada na loja: a cliente BUSCA — a linha diz isso em vez de ler a nota
  // de frete. Entrega comum: nome e prazo da nota do checkout; sem nota
  // (pedido antigo, venda de balcão), a linha simplesmente não aparece.
  const formaDeEntrega = order.retiradaNaLoja
    ? "Retirada na loja"
    : (() => {
        const forma = formaDeEntregaDaNota(order.notes);
        return forma ? `${forma.nome} · ${forma.prazo}` : null;
      })();

  // Venda de balcão: a cliente levou na hora. Fica só quem comprou (nome e
  // WhatsApp) — sem endereço, sem "Copiar/Maps", sem forma de entrega. O
  // endereço, se existir, continua gravado no banco; só não é mostrado.
  const ehBalcao = tipoDeEntregaDoPedido(order) === "balcao";

  // Visitante que RETIRA na loja é gravado sem endereço de casa (só CEP, nome
  // e WhatsApp), e quem tem conta pode ter apagado o do cadastro. Sem rua,
  // bairro e cidade não há o que copiar nem apontar no mapa: a ficha diz só
  // que ela retira, em uma linha, sem afirmar se informou ou não.
  // RETIRADA COM CONTA (26/11/2026, retirada pede só o CEP): o pedido de
  // retirada não leva mais endereço de casa. O pedido antigo que ainda aponta
  // para o cadastro (Order.enderecoDoCadastroAtual) também diz só que ela
  // retira — sem o endereço nem o CEP de HOJE, que não são os da compra. A
  // cópia gravada NA compra (pedido antigo de visitante) continua como era.
  const semEnderecoDeCasa =
    order.retiradaNaLoja &&
    (!!order.enderecoDoCadastroAtual ||
      [order.customer.address, order.customer.neighborhood, order.customer.city]
        .map((parte) => (parte ?? "").trim())
        .every((parte) => parte === ""));
  const cepDaRetirada = order.enderecoDoCadastroAtual
    ? ""
    : (order.customer.cep ?? "").trim();

  const linhasDoEndereco = montarLinhasDoEndereco(order.customer);

  // "Recebe: X" só quando a cliente digitou OUTRA pessoa no endereço (presente, portaria): o nome de quem comprou já está no topo.
  const quemRecebe = quemVaiReceberSeForOutro(
    order.customer.name,
    order.customer.recipientName,
  );

  return (
    <section
      data-testid="bloco-entrega"
      className={cn(blocoDaFicha, "space-y-4 p-5 xl:self-stretch")}
    >
      <h3 className={tituloDoBloco}>
        {ehBalcao ? "Cliente" : order.retiradaNaLoja ? "Retirada" : "Entrega"}
      </h3>

      {/* T3 (lote B, 12/09): a comanda é de coluna única — nome e WhatsApp
          empilhados, e o botão do WhatsApp à direita. LOTE-758: glifo OFICIAL
          (o balão genérico não era o da marca) e o rótulo escrito, numa
          pílula de contorno verde. `border-solid` em todo <button> com
          contorno desta ficha: o reset de src/index.css (`button { border:
          none }`) zera o ESTILO da borda, e `border` só devolve a largura. */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-base font-medium leading-tight text-white">
            {order.customer.name}
          </p>
          <p className="mt-0.5 text-sm tabular-nums text-zinc-400">
            {/^[1-9]\d{9,10}$/.test(order.customer.whatsapp)
              ? telefoneDaLojaParaExibicao(order.customer.whatsapp)
              : order.customer.whatsapp}
          </p>
        </div>
        {whatsappUrl && (
          <button
            onClick={onWhatsAppDirect}
            disabled={isOffline}
            className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-solid border-[#25D366]/35 bg-[#25D366]/10 px-4 text-sm font-semibold text-zinc-100 transition-colors hover:bg-[#25D366]/20 disabled:pointer-events-none disabled:opacity-40"
            title="Conversar no WhatsApp"
            aria-label="Conversar no WhatsApp"
          >
            <IconeWhatsapp className="size-5 shrink-0 text-[#25D366]" />
            WhatsApp
          </button>
        )}
      </div>

      {!ehBalcao && order.retiradaNaLoja && (
        // Retirada na loja: a cliente BUSCA — nada a enviar nem etiqueta a
        // gerar. O endereço é o retrato da compra (customer_data).
        <div
          className="space-y-1 rounded-xl border border-admin-border bg-admin-surface p-3"
          aria-label="Retirada na loja"
        >
          <p className="text-sm font-medium text-emerald-400">
            Retirada na loja
          </p>
          <p className="break-words text-sm leading-relaxed text-zinc-200">
            A cliente busca o pedido em: {order.enderecoDeRetirada}
          </p>
        </div>
      )}

      {!ehBalcao && semEnderecoDeCasa && (
        <p className="border-t border-admin-border pt-4 text-sm leading-relaxed text-zinc-400">
          Cliente retira na loja.
          {cepDaRetirada ? (
            <>
              <br />
              CEP: {cepDaRetirada}
            </>
          ) : null}
        </p>
      )}

      {!ehBalcao && !semEnderecoDeCasa && (
        <div className="space-y-2 border-t border-admin-border pt-4">
          <p className="text-xs text-zinc-400">
            {order.retiradaNaLoja
              ? "Endereço do cliente"
              : "Endereço de entrega"}
          </p>
          <p className="break-words text-sm leading-relaxed text-zinc-200">
            {linhasDoEndereco.primeira}
            <br />
            <span className="text-zinc-400">{linhasDoEndereco.segunda}</span>
          </p>
          {quemRecebe && (
            <p
              data-testid="pedido-quem-recebe"
              className="break-words text-sm font-medium text-white"
            >
              Recebe: {quemRecebe}
            </p>
          )}
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={onCopyAddress}
              className="flex h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[12px] border border-solid border-admin-border bg-white/5 px-2 text-[13px] font-medium text-white transition-colors hover:bg-white/10 active:scale-95"
              title="Copiar Endereço"
            >
              {copiedAddress ? (
                <>
                  <Check className="size-[15px] text-emerald-400" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="size-[15px] text-zinc-400" />
                  Copiar endereço
                </>
              )}
            </button>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsUrlQuery)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[12px] border border-solid border-admin-border bg-white/5 px-2 text-[13px] font-medium text-white transition-colors hover:bg-white/10 active:scale-95"
              title="Ver no Google Maps"
            >
              <MapPin className="size-[15px] text-zinc-400" />
              Ver no Maps
            </a>
          </div>
        </div>
      )}

      {!ehBalcao && <EnviarAoMototaxi order={order} loja={storeName ?? ""} />}

      {!ehBalcao && formaDeEntrega && (
        <p
          data-testid="forma-de-entrega"
          className="flex items-center gap-2 border-t border-admin-border pt-4 text-sm text-zinc-300"
        >
          <Truck className="size-4 shrink-0 text-zinc-400" />
          <span>Como vai: {formaDeEntrega}</span>
        </p>
      )}
    </section>
  );
}

interface OrderItemsCardProps {
  order: Order;
  skus: Record<string, string>;
  variacoes: Record<string, string>;
  variacoesVencidas: Record<string, string>;
  loadingSkus: boolean;
  avisoDeLeitura: string | null;
  onTentarDeNovo: () => void;
}

// Bloco "Itens": linhas compactas e, logo abaixo, a conta do pedido
// (subtotal, desconto, frete, total) — que antes morava no bloco de
// pagamento. Os números e as fórmulas são os mesmos de sempre, só mudaram
// de lugar.
function OrderItemsCard({
  order,
  skus,
  variacoes,
  variacoesVencidas,
  loadingSkus,
  avisoDeLeitura,
  onTentarDeNovo,
}: Readonly<OrderItemsCardProps>) {
  const { items } = order;
  const totalUnits = items.reduce((acc, item) => acc + item.quantity, 0);

  return (
    <section data-testid="bloco-itens" className={cn(blocoDaFicha, "p-5")}>
      <div className="flex items-center justify-between gap-3">
        <h3 className={tituloDoBloco}>Itens do pedido</h3>
        <span className="text-xs text-zinc-400">
          {totalUnits} {totalUnits === 1 ? "unidade" : "unidades"}
        </span>
      </div>
      {avisoDeLeitura && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/40 px-3 py-2 text-xs text-amber-400"
        >
          <p className="min-w-0 flex-1">{avisoDeLeitura}</p>
          <Button
            variant="ghost"
            size="sm"
            onClick={onTentarDeNovo}
            className="h-11"
          >
            Tentar de novo
          </Button>
        </div>
      )}
      <div className="mt-3 divide-y divide-admin-border">
        {items.map((item, indice) => {
          const itemSku = item.variantId
            ? skus[`var-${item.variantId}`] || skus[`prod-${item.productId}`]
            : skus[`prod-${item.productId}`];
          const variacaoEmDia =
            rotuloDaVariacaoGuardada(item) ||
            (item.variantId ? variacoes[item.variantId] : "");
          const variacaoVencida =
            !variacaoEmDia && item.variantId
              ? variacoesVencidas[item.variantId]
              : undefined;
          const variacao = variacaoEmDia || variacaoVencida;
          const foto = item.image?.trim();

          return (
            <div
              key={`${item.productId}-${item.variantId || "default"}-${indice}`}
              className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              {foto ? (
                <div className="size-12 shrink-0 overflow-hidden rounded-xl border border-admin-border">
                  <LazyImage
                    src={foto}
                    alt={item.name}
                    className="size-full object-cover"
                  />
                </div>
              ) : (
                // Sem foto (produto sem imagem ou apagado): mostra o icone no
                // mesmo tamanho em vez de deixar o esqueleto piscando.
                <span
                  data-testid="item-sem-foto"
                  className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-indigo-300/20 bg-indigo-300/10 text-indigo-300"
                >
                  <Package aria-hidden="true" className="size-6" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium text-white">
                  {item.name}
                </p>
                {variacao && (
                  <p
                    data-testid="variacao-do-item"
                    className={cn(
                      "mt-0.5 break-words text-xs font-medium text-zinc-200",
                      variacaoVencida && "print:hidden",
                    )}
                  >
                    {variacao}
                    {variacaoVencida && " (atualize a ficha)"}
                  </p>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-xs tabular-nums text-zinc-400">
                    {item.quantity} × R$ {formatarValor(item.price)}
                  </span>
                  <ItemSkuBadge
                    loading={loadingSkus}
                    itemSku={itemSku}
                    productId={item.productId}
                  />
                </div>
              </div>
              <p className="shrink-0 text-sm font-medium tabular-nums text-white">
                R$ {formatarValor((item.price || 0) * (item.quantity || 0))}
              </p>
            </div>
          );
        })}
      </div>

      <div
        className={cn(
          "space-y-1.5 text-sm tabular-nums",
          items.length > 0 && "mt-4 border-t border-admin-border pt-4",
        )}
      >
        <div className="flex justify-between text-zinc-300">
          <span>Subtotal</span>
          <span>R$ {formatarValor(order?.subtotal || 0)}</span>
        </div>

        {(order?.discount > 0 || order?.couponCode) && (
          <div className="flex justify-between text-amber-400">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5 gap-y-1">
              Desconto
              {order.couponCode && (
                <span className="min-w-0 break-all rounded border border-admin-border bg-admin-surface px-1.5 py-0.5 text-xs font-medium">
                  {order.couponCode}
                </span>
              )}
            </span>
            <span className="shrink-0 whitespace-nowrap">
              - R$ {formatarValor(order?.discount || 0)}
            </span>
          </div>
        )}

        {tipoDeEntregaDoPedido(order) === "retirada" &&
        (order?.shipping || 0) === 0 ? (
          // Retirada na loja não tem frete: "Frete: Grátis" sugeria uma entrega
          // que não existe.
          <div className="flex justify-between text-zinc-300">
            <span>Retirada na loja</span>
          </div>
        ) : (
          tipoDeEntregaDoPedido(order) !== "balcao" && (
            <div className="flex justify-between text-zinc-300">
              <span>Frete</span>
              <span
                className={
                  (order?.shipping || 0) === 0 ? "text-emerald-400" : ""
                }
              >
                {(order?.shipping || 0) === 0
                  ? "Grátis"
                  : `R$ ${formatarValor(order?.shipping || 0)}`}
              </span>
            </div>
          )
        )}

        <div className="flex justify-between border-t border-admin-border pt-2 text-base font-semibold text-white">
          <span>Total</span>
          <span>R$ {formatarValor(order?.total || 0)}</span>
        </div>
      </div>
    </section>
  );
}

interface OrderFinanceCardProps {
  order: Order;
  active?: boolean;
  /** Prova de devolução concluída (ver `OrderHeaderProps.devolucaoConcluida`). */
  devolucaoConcluida: boolean;
  leituraDeDevolucoes: ReturnType<typeof useDevolucoesDoPedidoAdmin>;
  /** Task 4b — `undefined` só nos testes que montam `<OrderDetail>` direto
   * sem a prop (ver `OrderDetailProps.onRegistrarPagamento`); nesse caso o
   * bloco de recebimento não renderiza (ver guarda no JSX abaixo). */
  onRegistrarPagamento?: (orderId: string, recebido: boolean) => Promise<void>;
  registrandoPagamento?: boolean;
}

/**
 * Data do recebimento no calendário da loja (Brasília): sem ano quando é o ano
 * atual ("20 de dez."), com ano quando é outro ("20 de dez. de 2025"). Mesmo
 * critério do cartão da lista (`AdminOrderCard`).
 */
function formatarDataDeRecebimento(iso: string, agora: Date = new Date()) {
  const data = new Date(iso);
  // `Intl.format` lança em data ilegível; `toLocaleDateString` só devolve texto.
  const outroAno =
    !Number.isNaN(data.getTime()) &&
    anoNoFusoDaLoja(data) !== anoNoFusoDaLoja(agora);
  return dataNoFusoDaLoja(data, {
    day: "2-digit",
    month: "short",
    ...(outroAno ? { year: "numeric" } : {}),
  });
}

// Bloco do dinheiro ("Pagamento"), logo depois da trilha: a forma de pagamento
// num chip ao lado do título, o total grande, UMA frase com a situação (e o
// selo, uma vez só) numa caixa com o valor à direita, e, por último, o botão
// de recebimento. A conta (subtotal, desconto, frete) foi
// para o bloco "Itens".
function OrderFinanceCard({
  order,
  active = true,
  devolucaoConcluida,
  leituraDeDevolucoes,
  onRegistrarPagamento,
  registrandoPagamento,
}: Readonly<OrderFinanceCardProps>) {
  // Anular venda do balcão (migration 20261204000000): só o BOTÃO mora aqui; a
  // regra de verdade é do banco. Esta ficha NÃO é desmontada quando o pedido
  // aberto troca (as abas do painel ficam montadas), então tudo que A anulou,
  // está anulando ou digitou é amarrado ao ID do pedido, nunca a um booleano:
  //  - `anuladoId` segura o aviso de sucesso mesmo depois que o pedido muda
  //    para cancelado (a regra do botão passa a dizer não e o aviso sumiria);
  //  - `anulandoIds` segura cada pedido no ar enquanto a chamada está em voo
  //    (o tempo real pode trazer o pedido cancelado antes da resposta, e trocar
  //    para B e concluir B não pode destravar A);
  //  - `key={order.id}` na peça zera a pergunta aberta e o motivo digitado.
  const { anular } = useAnularVendaDoBalcao();
  const dia = useDiaDeSaoPaulo(order.canal === "presencial");
  const hoje = instanteDoDia(dia);
  const podeAnular = podeAnularVendaDoBalcao(order, hoje);
  const prazoEncerrado = anulacaoDoBalcaoPassouDoDia(order, hoje);
  const [anuladoId, setAnuladoId] = useState<string | null>(null);
  const [anulandoIds, setAnulandoIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // Trocou de pedido: o aviso de A não volta quando se reabre A (A já está
  // cancelada; a peça, remontada, ofereceria anular de novo). Ajuste de estado
  // durante a renderização, o padrão documentado do React para isto.
  const [pedidoVisto, setPedidoVisto] = useState(order.id);
  if (pedidoVisto !== order.id) {
    setPedidoVisto(order.id);
    setAnuladoId(null);
  }
  const anularEstePedido = async (motivo: string) => {
    const id = order.id;
    setAnulandoIds((atual) => adicionarId(atual, id));
    try {
      const resultado = await anular(id, motivo);
      setAnuladoId(id);
      return resultado;
    } finally {
      setAnulandoIds((atual) => removerId(atual, id));
    }
  };
  // T3 (lote B, 12/09) — a frase-situação do dinheiro responde "esse pedido
  // está pago?" antes de qualquer outra coisa. Verde quando o dinheiro entrou
  // SEM pendência; âmbar para tudo o mais — inclusive os "precisa de
  // atenção", que não podem pintar de verde só porque a frase começa com
  // "Pago" (pago e cancelado é dinheiro PRESO, não resolvido).
  const situacao = fraseSituacaoDoPagamento(order, devolucaoConcluida);
  // "Recebido no balcão" (D1, lote C4) é o MESMO fato que "Recebido na
  // entrega" num canal diferente — dinheiro entrou, sem pendência. Sem esta
  // linha, a venda de balcão paga ficava âmbar (cor de pendência), o
  // oposto da verdade.
  const situacaoPositiva =
    !situacao.includes("precisa de atenção") &&
    (situacao.startsWith("Pago no site") ||
      situacao === ROTULO_SEM_VALOR_A_PAGAR ||
      situacao.startsWith("Recebido na entrega") ||
      situacao.startsWith("Recebido na retirada") ||
      situacao.startsWith("Recebido no balcão"));
  // Cancelado e já devolvido: nada pendente, então nem verde nem âmbar.
  const situacaoResolvida = situacao.startsWith("Estornado ·");
  let corDaSituacao = "text-amber-400";
  if (situacaoPositiva) corDaSituacao = "text-emerald-400";
  else if (situacaoResolvida) corDaSituacao = "text-zinc-400";
  // A frase termina em " · R$ 187,70" quando tem valor; a caixa mostra o
  // rótulo e o valor separados. Sem valor ("Cancelado · nada a receber",
  // "Sem valor a pagar"), a frase inteira é o rótulo, na cor da situação.
  const corteDoValor = situacao.lastIndexOf(" · R$ ");
  const rotuloDaSituacao =
    corteDoValor < 0 ? situacao : situacao.slice(0, corteDoValor);
  const valorDaSituacao =
    corteDoValor < 0 ? null : situacao.slice(corteDoValor + 3);

  // Ainda permite desfazer um recebimento que já foi registrado.
  const mostraRegistroDePagamento =
    podeRegistrarPagamento(order) &&
    (Boolean(order.pagamentoRecebidoEm) || !pedidoSemValorAPagar(order));

  return (
    <section
      data-testid="bloco-dinheiro"
      className={cn(blocoDaFicha, "space-y-4 p-5")}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className={tituloDoBloco}>Pagamento</h3>
        <p
          data-testid="forma-de-pagamento"
          className="flex h-6 items-center rounded-full bg-white/[0.08] px-2.5 text-xs font-semibold text-zinc-200"
        >
          {getPaymentMethodLabel(order)}
        </p>
      </div>

      <div>
        <p className="text-xs text-zinc-400">Total do pedido</p>
        <p className="mt-1 text-[34px] font-bold tabular-nums leading-none text-white">
          <span className="mr-1 text-lg font-medium text-zinc-400">R$</span>
          {formatarValor(order?.total || 0)}
        </p>
      </div>

      {/* A frase e o selo vão em LINHAS PRÓPRIAS (o selo tem `truncate` e,
          dividindo linha com outra coisa, voltava a virar "PAGO E CANCELADO —
          PRECIS…"). LOTE-758: a frase vira caixa — rótulo claro à esquerda,
          selo embaixo dele e só o VALOR, na cor da situação, à direita. A
          grade põe cada peça no lugar sem partir a frase: o `<p>` some da
          caixa (`contents`), e o texto lido continua "Falta receber na
          entrega · R$ 187,70" (o " · " fica para o leitor de tela). */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-[14px] border border-admin-border bg-white/[0.03] px-4 py-3">
        <p className={cn("contents", corDaSituacao)}>
          <span
            className={cn(
              "col-start-1 row-start-1 text-[13px] font-medium",
              valorDaSituacao ? "text-zinc-100" : "col-span-2",
            )}
          >
            {rotuloDaSituacao}
          </span>
          {valorDaSituacao && (
            <>
              <span className="sr-only"> · </span>
              <span
                data-testid="valor-da-situacao"
                className="col-start-2 row-span-2 row-start-1 text-[17px] font-bold tabular-nums"
              >
                {valorDaSituacao}
              </span>
            </>
          )}
        </p>
        <PaymentStatusBadge
          paymentStatus={order.paymentStatus}
          orderStatus={order.status}
          canal={order.canal}
          devolucaoConcluida={devolucaoConcluida}
          retiradaNaLoja={order.retiradaNaLoja}
          className={cn(seloDaFicha, "col-start-1 row-start-2")}
        />
      </div>

      {onRegistrarPagamento && mostraRegistroDePagamento && (
        <div
          data-pedidos-recebimento=""
          className="flex items-center justify-between gap-2 border-t border-admin-border pt-4"
        >
          {order.pagamentoRecebidoEm ? (
            <>
              <span className="text-sm font-medium text-emerald-400">
                Recebido em{" "}
                {formatarDataDeRecebimento(order.pagamentoRecebidoEm)}
              </span>
              <DesfazerRecebimento
                key={order.id}
                order={order}
                active={active}
                leituraDeDevolucoes={leituraDeDevolucoes}
                aoDesfazer={() => onRegistrarPagamento(order.id, false)}
                disabled={registrandoPagamento || anulandoIds.has(order.id)}
                className="h-11 shrink-0 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
              />
            </>
          ) : (
            <ConfirmarRecebimento
              key={order.id}
              total={order.total}
              disabled={registrandoPagamento}
              retiradaNaLoja={order.retiradaNaLoja}
              consultarCaixa={
                order.paymentMethod === "cash"
                  ? consultarSituacaoDoCaixa
                  : undefined
              }
              aoConfirmar={() => onRegistrarPagamento(order.id, true)}
            />
          )}
        </div>
      )}

      {order.status !== "delivered" && leituraDeDevolucoes.erro && (
        <AvisoFalhaNaLeituraDasDevolucoes
          carregando={leituraDeDevolucoes.carregando}
          recarregar={leituraDeDevolucoes.recarregar}
        />
      )}

      {(anuladoId === order.id ||
        anulandoIds.has(order.id) ||
        podeAnular ||
        prazoEncerrado) && (
        <div
          className={
            prazoEncerrado && anuladoId !== order.id
              ? undefined
              : "border-t border-admin-border pt-4"
          }
        >
          {/* Some ao anular (e durante a chamada): o hook não atualiza o
              pedido local, e com o tempo real atrasado "anule hoje" ficaria
              ao lado de "Venda anulada". */}
          {podeAnular &&
            anuladoId !== order.id &&
            !anulandoIds.has(order.id) && (
              <p className="mb-3 text-xs leading-relaxed text-zinc-400">
                Venda do balcão não se cancela: se foi engano, anule hoje — o
                estoque volta e o Financeiro desconta.
              </p>
            )}
          <AnularVendaDoBalcao
            key={order.id}
            total={order.total}
            forma={order.paymentMethod}
            clienteComConta={Boolean(order.userId)}
            aoAnular={anularEstePedido}
            prazoEncerrado={prazoEncerrado}
          />
          {prazoEncerrado && anuladoId !== order.id && (
            <p
              role="status"
              className="border-t border-admin-border pt-4 text-xs leading-relaxed text-zinc-400"
            >
              {FRASE_ANULAR_SO_NO_MESMO_DIA}{" "}
              {order.userId
                ? DEPOIS_DO_DIA_COM_CLIENTE
                : DEPOIS_DO_DIA_SEM_CLIENTE}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

interface OrderLogisticsCardProps {
  localTrackingCode: string;
  isEditingTracking: boolean;
  trackingValue: string;
  isSavingTracking: boolean;
  copiedTracking: boolean;
  isOffline: boolean;
  setTrackingValue: (val: string) => void;
  setIsEditingTracking: (val: boolean) => void;
  onSaveTracking: () => void;
  onCopyTracking: () => void;
}

// Linha "Código de rastreio" da lista de envio: vazia convida com "Adicionar"
// (dourado); preenchida mostra o código em fonte mono com copiar / rastrear /
// editar; editar abre o campo ali mesmo. O "rastreio" fica só para leitor de
// tela (`sr-only`): na lista há dois "Adicionar" e o botão precisa dizer qual.
function OrderLogisticsCard({
  localTrackingCode,
  isEditingTracking,
  trackingValue,
  isSavingTracking,
  copiedTracking,
  isOffline,
  setTrackingValue,
  setIsEditingTracking,
  onSaveTracking,
  onCopyTracking,
}: Readonly<OrderLogisticsCardProps>) {
  if (isEditingTracking) {
    return (
      <div className="space-y-3 px-4 py-3.5 duration-300 animate-in fade-in">
        <label
          htmlFor="tracking-input"
          className="block text-sm font-medium text-zinc-200"
        >
          Código de rastreio
        </label>
        <Input
          id="tracking-input"
          name="trackingCode"
          autoComplete="off"
          value={trackingValue}
          onChange={(e) => setTrackingValue(e.target.value.toUpperCase())}
          placeholder="EX: BR123456789BR"
          className="h-11 rounded-xl border-admin-border bg-zinc-950 font-mono text-sm text-white focus:border-admin-gold/30 lg:max-w-lg"
          disabled={isSavingTracking}
        />
        {/* Código que já está salvo (inclusive o de outro aparelho): ver antes
            do 2º "Salvar" sem cancelar a edição e perder o que foi digitado. */}
        {localTrackingCode && localTrackingCode !== trackingValue && (
          <p
            role="status"
            className="break-all text-xs text-admin-gold lg:max-w-lg"
          >
            Salvo agora: {localTrackingCode}
          </p>
        )}
        <div className="flex justify-end gap-2 lg:max-w-lg">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTrackingValue(localTrackingCode);
              setIsEditingTracking(false);
            }}
            className="h-11 min-w-11 rounded-xl px-3 text-zinc-300 hover:text-white"
            disabled={isSavingTracking}
            aria-label="Cancelar edição do código"
          >
            <X className="size-4" />
          </Button>
          <Button
            size="sm"
            onClick={onSaveTracking}
            className="flex h-11 items-center gap-1.5 rounded-xl bg-foreground px-4 text-sm font-semibold text-background hover:opacity-90"
            disabled={isSavingTracking}
          >
            {isSavingTracking ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Check className="size-4" />
            )}
            Salvar
          </Button>
        </div>
      </div>
    );
  }

  if (!localTrackingCode) {
    // T3 (lote B, 12/09) — estado vazio como CONVITE, agora em linha (era uma
    // caixa tracejada grande).
    return (
      <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-zinc-200">
            Código de rastreio
          </h3>
          <p className="text-xs text-zinc-400">
            Quando despachar, cole o código da transportadora.
          </p>
        </div>
        <Button
          variant="ghost"
          onClick={() => setIsEditingTracking(true)}
          disabled={isOffline}
          className="flex h-11 shrink-0 items-center gap-1 rounded-xl px-3 text-sm font-medium text-admin-gold hover:bg-admin-gold/10 hover:text-admin-gold active:scale-95 disabled:pointer-events-none disabled:opacity-40"
        >
          <Plus className="size-4" />
          <span>
            Adicionar<span className="sr-only"> rastreio</span>
          </span>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <h3 className="text-sm font-medium text-zinc-200">
          Código de rastreio
        </h3>
        <span className="block select-all break-all font-mono text-sm font-medium tracking-wider text-white">
          {localTrackingCode}
        </span>
      </div>
      <div className="flex shrink-0 items-center">
        <button
          onClick={onCopyTracking}
          className="flex size-11 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/5 hover:text-white"
          title="Copiar Código"
          aria-label="Copiar Código"
        >
          {copiedTracking ? (
            <Check className="size-4 text-emerald-400" />
          ) : (
            <Copy className="size-4" />
          )}
        </button>
        {linkDeRastreioDeCodigoValido(localTrackingCode) && (
          <a
            href={linkDeRastreioDeCodigoValido(localTrackingCode)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex size-11 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/5 hover:text-white"
            title="Rastrear o pacote"
            aria-label="Rastrear o pacote"
          >
            <ExternalLink className="size-4" />
          </a>
        )}
        <button
          onClick={() => setIsEditingTracking(true)}
          disabled={isOffline}
          className="flex size-11 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/5 hover:text-white disabled:pointer-events-none disabled:opacity-40"
          title="Editar Código"
          aria-label="Editar Código"
        >
          <Edit3 className="size-4" />
        </button>
      </div>
    </div>
  );
}

interface OrderNotesCardProps {
  localNotes: string;
  isEditingNotes: boolean;
  notesValue: string;
  /** Anotação como está salva agora, quando outro aparelho a mudou. */
  notaDeOutroAparelho: string | null;
  isSavingNotes: boolean;
  isOffline: boolean;
  notesStatus: "loading" | "ready" | "error" | "timeout";
  abrindoEdicao: boolean;
  onRetry: () => void;
  onEditNotes: () => void;
  setNotesValue: (val: string) => void;
  setIsEditingNotes: (val: boolean) => void;
  onSaveNotes: () => void;
}

// Anotação privada da equipe, separada da observação pública do pedido.
function OrderNotesCard({
  localNotes,
  isEditingNotes,
  notesValue,
  notaDeOutroAparelho,
  isSavingNotes,
  isOffline,
  notesStatus,
  abrindoEdicao,
  onRetry,
  onEditNotes,
  setNotesValue,
  setIsEditingNotes,
  onSaveNotes,
}: Readonly<OrderNotesCardProps>) {
  if (notesStatus !== "ready") {
    let mensagem: string;
    switch (notesStatus) {
      case "loading":
        mensagem = "Carregando anotação interna…";
        break;
      case "error":
        mensagem = "Não consegui carregar a anotação interna";
        break;
      case "timeout":
        mensagem =
          "A anotação demorou para carregar. Tentar de novo não altera o que já foi salvo.";
        break;
    }
    return (
      <div className="space-y-2 px-4 py-3.5">
        <h3 className="text-sm font-medium text-zinc-200">
          Anotações internas
        </h3>
        <p className="text-xs text-zinc-400" role="status">
          {mensagem}
        </p>
        {notesStatus !== "loading" && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRetry}
            disabled={isOffline}
            className="h-11"
          >
            Tentar de novo
          </Button>
        )}
      </div>
    );
  }

  if (isEditingNotes) {
    return (
      <div className="space-y-3 px-4 py-3.5 duration-300 animate-in fade-in">
        <label
          htmlFor="notes-textarea"
          className="block text-sm font-medium text-zinc-200"
        >
          Anotações internas
        </label>
        <p id="notes-ajuda" className="text-xs text-zinc-400">
          Só você e sua equipe veem esta anotação. A cliente não vê.
        </p>
        {notaDeOutroAparelho !== null && (
          <div
            role="status"
            className="space-y-1 rounded-xl border border-admin-gold/30 bg-admin-gold/5 p-3"
          >
            <p className="text-xs font-medium text-zinc-200">
              Esta anotação mudou em outro aparelho. Salva agora:
            </p>
            <p className="whitespace-pre-line break-words text-sm text-zinc-200">
              {notaDeOutroAparelho || "(a anotação foi apagada)"}
            </p>
          </div>
        )}
        <textarea
          id="notes-textarea"
          aria-describedby="notes-ajuda"
          name="notes"
          autoComplete="off"
          maxLength={2000}
          value={notesValue}
          onChange={(e) => setNotesValue(e.target.value)}
          placeholder="Ex: Cliente solicitou entrega após as 18h..."
          className="h-24 w-full resize-none rounded-xl border border-admin-border bg-zinc-950 p-3 text-sm text-white focus:border-admin-gold/30 focus:outline-none"
          disabled={isSavingNotes}
        />
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setNotesValue(localNotes);
              setIsEditingNotes(false);
            }}
            className="h-11 min-w-11 rounded-xl px-3 text-zinc-300 hover:text-white"
            disabled={isSavingNotes}
            aria-label="Cancelar edição das anotações"
          >
            <X className="size-4" />
          </Button>
          <Button
            size="sm"
            onClick={onSaveNotes}
            className="flex h-11 items-center gap-1.5 rounded-xl bg-foreground px-4 text-sm font-semibold text-background hover:opacity-90"
            disabled={isSavingNotes || isOffline}
          >
            {isSavingNotes ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Check className="size-4" />
            )}
            Salvar
          </Button>
        </div>
      </div>
    );
  }

  if (!localNotes) {
    // T3 (lote B, 12/09) — estado vazio como CONVITE, agora em linha.
    return (
      <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-zinc-200">
            Anotações internas
          </h3>
          <p className="text-xs text-zinc-400">
            Combinados com o cliente: horário, presente, troca…
          </p>
        </div>
        <Button
          variant="ghost"
          onClick={onEditNotes}
          disabled={isOffline || abrindoEdicao}
          className="flex h-11 shrink-0 items-center gap-1 rounded-xl px-3 text-sm font-medium text-admin-gold hover:bg-admin-gold/10 hover:text-admin-gold active:scale-95 disabled:pointer-events-none disabled:opacity-40"
        >
          <Plus className="size-4" />
          <span>
            Adicionar<span className="sr-only"> anotação</span>
          </span>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2 px-4 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-zinc-200">
          Anotações internas
        </h3>
        <Button
          variant="ghost"
          onClick={onEditNotes}
          disabled={isOffline || abrindoEdicao}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-zinc-300 hover:bg-white/5 hover:text-white active:scale-95 disabled:pointer-events-none disabled:opacity-40"
        >
          <Edit3 className="size-4 text-zinc-400" />
          <span>
            Editar<span className="sr-only"> notas</span>
          </span>
        </Button>
      </div>
      <p className="whitespace-pre-line break-words text-sm leading-relaxed text-zinc-200">
        {localNotes}
      </p>
    </div>
  );
}

export const OrderDetail = memo(function OrderDetail({
  order,
  active = true,
  onStatusChange,
  isOffline = false,
  onRegistrarPagamento,
  storeName,
  onAbrirDevolucoes,
  onAbrirCancelados,
  onRascunhoPendente,
  onEstornado,
  onTrackingSaved,
  onWhatsApp,
  desistencia,
  falhaNaDesistencia = false,
  onConferirDesistenciaDeNovo,
  onAbrirDesistencia,
}: Readonly<OrderDetailProps>) {
  const [localTrackingCode, setLocalTrackingCode] = useState(
    order.trackingCode || "",
  );
  const [isEditingTracking, setIsEditingTracking] = useState(false);
  const [trackingValue, setTrackingValue] = useState(order.trackingCode || "");
  const [isSavingTracking, setIsSavingTracking] = useState(false);

  // Espelho do pedido que ESTE componente está mostrando agora — escrita no
  // corpo do render (não em `useEffect`) porque, ao contrário do card de
  // etiqueta, `OrderDetail` é `memo`d e NÃO desmonta ao trocar de pedido: o
  // pai troca a prop `order`, este componente recebe a renderização nova, e
  // o valor fica correto a tempo de qualquer callback que chegue depois.
  // Usado para validar o `orderId` que `EtiquetaDoPedidoCard` devolve no
  // `onTrackingAtualizado` (2ª rodada da revisão Opus sobre aadbf4c): o
  // card pode estar desmontado (com `key={order.id}`) quando a resposta de
  // um pedido antigo chega, então a defesa que protege O ESTADO DESTE
  // componente tem que morar AQUI, não só dentro do card.
  const orderIdAtualRef = useRef(order.id);
  orderIdAtualRef.current = order.id;
  const activeRef = useRef(active);
  activeRef.current = active;
  // Cada salvamento ganha um número; trocar de pedido invalida os
  // que estavam no ar (ir de A para B e voltar a A não revive a resposta).
  const salvamentoNotasRef = useRef(0);
  const encerrarEsperaDaNotaRef = useRef<(() => void) | null>(null);
  const montadoRef = useRef(true);
  const controladorEdicaoNotaRef = useRef<{
    pedidoId: string;
    controlador: AbortController;
  } | null>(null);
  const salvamentoRastreioRef = useRef(0);
  const salvamentoRastreioEmVooRef = useRef<{
    pedidoId: string;
    salvamento: number;
  } | null>(null);

  // Ao fechar a ficha, invalida as respostas antes que possam mudar o
  // carimbo compartilhado. Só a espera da tela acaba, não a gravação.
  useLayoutEffect(
    () => () => {
      montadoRef.current = false;
      salvamentoNotasRef.current++;
      encerrarEsperaDaNotaRef.current?.();
      controladorEdicaoNotaRef.current?.controlador.abort();
      controladorEdicaoNotaRef.current = null;
    },
    [],
  );

  const [localNotes, setLocalNotes] = useState("");
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [notesValue, setNotesValue] = useState("");
  // Anotação como está salva agora, mostrada ao lado do rascunho quando o
  // "Salvar" descobriu que outro aparelho a mudou (`null` = sem aviso).
  const [notaDeOutroAparelho, setNotaDeOutroAparelho] = useState<string | null>(
    null,
  );
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [leituraNotas, setLeituraNotas] = useState<{
    pedidoId: string;
    estado: OrderNotesCardProps["notesStatus"];
  }>({ pedidoId: order.id, estado: "loading" });
  const [tentativaNotas, setTentativaNotas] = useState(0);
  const [abrindoEdicao, setAbrindoEdicao] = useState(false);
  const notesStatus =
    leituraNotas.pedidoId === order.id ? leituraNotas.estado : "loading";

  // A anotação e o código de rastreio digitados só existem neste estado local
  // até a lojista salvar: recarregar o app (atualização obrigatória, ao ir para
  // segundo plano) apagaria o texto. Enquanto houver texto diferente do salvo,
  // ou gravação em curso, a atualização espera.
  const escritaPendente =
    (isEditingNotes && notesValue !== localNotes) ||
    isSavingNotes ||
    (isEditingTracking && trackingValue !== localTrackingCode) ||
    isSavingTracking;
  useEffect(() => {
    if (!escritaPendente) return;
    return marcarOperacaoSensivel("anotacao-do-pedido");
  }, [escritaPendente]);

  // O mesmo texto digitado também precisa proteger a SAÍDA: quem manda na
  // navegação (AdminOrdersView) pergunta antes de o Voltar jogá-lo fora. Aqui
  // só vale rascunho de verdade — texto diferente do gravado; abrir o campo e
  // não mexer, ou a gravação em curso, não seguram o Voltar.
  const rascunhoNaoSalvo =
    (isEditingNotes && notesValue !== localNotes) ||
    (isEditingTracking && trackingValue !== localTrackingCode);
  useEffect(() => {
    onRascunhoPendente?.(rascunhoNaoSalvo);
  }, [rascunhoNaoSalvo, onRascunhoPendente]);
  // Ficha que some leva o rascunho junto: o pai não pode ficar com o desvio.
  useEffect(() => () => onRascunhoPendente?.(false), [onRascunhoPendente]);

  const [skus, setSkus] = useState<Record<string, string>>({});
  const [copiasDasVariacoes, setCopiasDasVariacoes] = useState<
    Record<string, CopiaDoRotuloDaVariacao>
  >({});
  const [, atualizarValidadeDasVariacoes] = useState(0);
  const [loadingSkus, setLoadingSkus] = useState(false);
  const [falhaNaLeitura, setFalhaNaLeitura] = useState(false);
  const [tentativaSkus, setTentativaSkus] = useState(0);

  const [copiedAddress, setCopiedAddress] = useState(false);
  const [copiedTracking, setCopiedTracking] = useState(false);
  const copiedAddressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const copiedTrackingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (copiedAddressTimerRef.current !== null) {
        clearTimeout(copiedAddressTimerRef.current);
        copiedAddressTimerRef.current = null;
      }
      if (copiedTrackingTimerRef.current !== null) {
        clearTimeout(copiedTrackingTimerRef.current);
        copiedTrackingTimerRef.current = null;
      }
    };
  }, []);

  const [atualizandoStatusIds, setAtualizandoStatusIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [registrandoPagamentoIds, setRegistrandoPagamentoIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const operacaoEmVooRef = useRef(new Set<string>());
  const pedidoOcupado =
    atualizandoStatusIds.has(order.id) || registrandoPagamentoIds.has(order.id);

  // A mesma caixa pergunta sobre pedido não pago, pagamento fora do fluxo
  // ou recebimento na entrega. Sem avanço pendente, fica fechada.
  const botaoDoAvancoForaDoFluxoRef = useRef<HTMLButtonElement>(null);
  // O "Avançar" que pediu a última troca: ao finalizar, a barra some com ele
  // e o foco cairia no <body> (ver o efeito junto de `tituloDaFichaRef`).
  const botaoQueAvancouRef = useRef<HTMLButtonElement | null>(null);
  const pagoForaDoFluxo = order.paymentStatus === "pago_apos_expirar";
  const [pendingAdvance, setPendingAdvance] = useState<{
    orderId: string;
    status: OrderStatus;
    statusOrigem: OrderStatus;
    pagamentoOrigem: Order["paymentStatus"];
    motivo: "naoPago" | "foraDoFluxo" | "recebimento" | "finalizar";
    receberAntes?: boolean;
  } | null>(null);
  const [finalizarLiberado, setFinalizarLiberado] = useState(false);
  const finalizarAbertoEmRef = useRef(0);

  useEffect(() => {
    if (pendingAdvance?.motivo !== "finalizar") {
      setFinalizarLiberado(false);
      return;
    }
    const timer = setTimeout(() => {
      setFinalizarLiberado(true);
    }, TRAVA_CONFIRMAR_FINALIZAR_MS);
    return () => clearTimeout(timer);
  }, [pendingAdvance]);

  useVoltarFechaAFolha(
    active && pendingAdvance !== null,
    () => setPendingAdvance(null),
    true,
  );
  useEffect(() => {
    if (active) return;
    setPendingAdvance(null);
    if (copiedAddressTimerRef.current !== null) {
      clearTimeout(copiedAddressTimerRef.current);
      copiedAddressTimerRef.current = null;
    }
    if (copiedTrackingTimerRef.current !== null) {
      clearTimeout(copiedTrackingTimerRef.current);
      copiedTrackingTimerRef.current = null;
    }
    setCopiedAddress(false);
    setCopiedTracking(false);
  }, [active]);

  const avancoDesatualizado =
    pendingAdvance !== null &&
    (pendingAdvance.orderId !== order.id ||
      pendingAdvance.statusOrigem !== order.status ||
      pendingAdvance.pagamentoOrigem !== order.paymentStatus);

  useEffect(() => {
    if (avancoDesatualizado) {
      setPendingAdvance(null);
      toast.warning("O pedido mudou de situação. Confira antes de avançar.");
    }
  }, [avancoDesatualizado]);

  const handleStatusChange = async (
    orderId: string,
    nextStatus: OrderStatus,
    statusEsperado = order.status,
    pagamentoEsperado?: string,
  ) => {
    if (operacaoEmVooRef.current.has(orderId)) return;
    operacaoEmVooRef.current.add(orderId);
    setAtualizandoStatusIds((prev) => adicionarId(prev, orderId));
    try {
      // O 4º argumento só existe quando há pagamento fotografado (só o
      // cancelamento o passa): o avanço segue com as três de sempre.
      await (pagamentoEsperado
        ? onStatusChange(orderId, nextStatus, statusEsperado, pagamentoEsperado)
        : onStatusChange(orderId, nextStatus, statusEsperado));
    } catch {
      // parent component handles error
    } finally {
      operacaoEmVooRef.current.delete(orderId);
      setAtualizandoStatusIds((prev) => removerId(prev, orderId));
    }
  };

  // 🔴 Task 4b — a ordem não se negocia: grava o dinheiro PRIMEIRO, avança o
  // status DEPOIS, e SÓ SE a gravação não tiver lançado. `onRegistrarPagamento`
  // já mostra o próprio toast de erro (ver `useOrders.registrarPagamentoRecebido`)
  // — o catch aqui só ABORTA, sem chamar `onStatusChange`: o pedido
  // continua "em aberto" e o botão de registrar continua na tela, em vez de
  // ficar "entregue" e sem registro nenhum — o dano silencioso que esta
  // tarefa existe pra evitar.
  //
  // Trava de reentrada por orderId: `OrderDetail` não desmonta ao trocar A→B,
  // então a trava mora em `operacaoEmVooRef` por pedido. Adquire UMA vez para
  // cobrir dinheiro + status sem auto-bloqueio (não chama `handleStatusChange`),
  // migra o estado visual de pagamento para status sem janela aberta e sempre
  // limpa tudo no `finally`.
  const registrarRecebimentoEAvancar = async (
    orderId: string,
    status: OrderStatus,
    statusEsperado = order.status,
  ) => {
    if (!onRegistrarPagamento) return;
    if (operacaoEmVooRef.current.has(orderId)) return;
    operacaoEmVooRef.current.add(orderId);
    setRegistrandoPagamentoIds((prev) => adicionarId(prev, orderId));
    try {
      try {
        await onRegistrarPagamento(orderId, true);
      } catch (err) {
        console.error(
          "[OrderDetail] Erro ao registrar pagamento recebido antes de avançar:",
          err,
        );
        return;
      }
      setRegistrandoPagamentoIds((prev) => removerId(prev, orderId));
      setAtualizandoStatusIds((prev) => adicionarId(prev, orderId));
      try {
        await onStatusChange(orderId, status, statusEsperado);
      } catch {
        // parent component handles error
      }
    } finally {
      operacaoEmVooRef.current.delete(orderId);
      setRegistrandoPagamentoIds((prev) => removerId(prev, orderId));
      setAtualizandoStatusIds((prev) => removerId(prev, orderId));
    }
  };

  // Ponto de entrada exclusivo do botão "Avançar"; cancelar tem sua própria
  // confirmação.
  const requestStatusChange = (
    orderId: string,
    nextStatus: OrderStatus,
    botao: HTMLButtonElement,
  ) => {
    if (operacaoEmVooRef.current.has(orderId)) return;
    botaoQueAvancouRef.current = botao;
    if (
      pagoForaDoFluxo ||
      (order.paymentStatus &&
        paymentStatusQuePedeConfirmacao.includes(order.paymentStatus))
    ) {
      if (pagoForaDoFluxo) botaoDoAvancoForaDoFluxoRef.current = botao;
      setPendingAdvance({
        orderId,
        status: nextStatus,
        statusOrigem: order.status,
        pagamentoOrigem: order.paymentStatus,
        motivo: pagoForaDoFluxo ? "foraDoFluxo" : "naoPago",
      });
      return;
    }

    // Compra que fechou em R$ 0,00 (cupom de 100%): não há dinheiro a trocar
    // de mão, então NÃO pergunta "Recebeu R$ 0,00?" — pergunta se quer
    // finalizar e, ao confirmar, registra o "Recebi" pelo MESMO caminho
    // (dinheiro primeiro, status depois), para o pedido seguir como pago para
    // devolução e troca.
    if (
      onRegistrarPagamento &&
      nextStatus === "delivered" &&
      !order.pagamentoRecebidoEm &&
      podeRegistrarPagamento(order) &&
      pedidoSemValorAPagar(order)
    ) {
      finalizarAbertoEmRef.current = Date.now();
      setFinalizarLiberado(false);
      setPendingAdvance({
        orderId,
        status: nextStatus,
        statusOrigem: order.status,
        pagamentoOrigem: order.paymentStatus,
        motivo: "finalizar",
        receberAntes: true,
      });
      return;
    }

    // Task 4b — o instante em que o dinheiro troca de mão: pedido de
    // pagamento na entrega (não "online"), ainda sem recebimento
    // registrado, avançando justo para "delivered". `podeRegistrarPagamento`
    // é a MESMA condição que decide o botão do cartão e da ficha — ver
    // `podeRegistrarPagamento.ts`. Sem `onRegistrarPagamento` (só acontece
    // nos testes que montam `<OrderDetail>` direto, ver `OrderDetailProps`)
    // não há como gravar nada, então não faz sentido abrir a pergunta.
    if (
      onRegistrarPagamento &&
      nextStatus === "delivered" &&
      !order.pagamentoRecebidoEm &&
      podeRegistrarPagamento(order)
    ) {
      setPendingAdvance({
        orderId,
        status: nextStatus,
        statusOrigem: order.status,
        pagamentoOrigem: order.paymentStatus,
        motivo: "recebimento",
      });
      return;
    }

    if (nextStatus === "delivered") {
      finalizarAbertoEmRef.current = Date.now();
      setFinalizarLiberado(false);
      setPendingAdvance({
        orderId,
        status: nextStatus,
        statusOrigem: order.status,
        pagamentoOrigem: order.paymentStatus,
        motivo: "finalizar",
      });
      return;
    }

    handleStatusChange(orderId, nextStatus);
  };

  // Só avança a etapa; não altera o pagamento.
  const confirmPendingAdvance = () => {
    if (!pendingAdvance) return;
    const { orderId, status, statusOrigem } = pendingAdvance;
    setPendingAdvance(null);
    if (avancoDesatualizado) return;
    handleStatusChange(orderId, status, statusOrigem);
  };

  // "Recebi" da pergunta: tira a caixinha da tela e segue o mesmo caminho.
  const confirmarRecebimentoEAvancar = async () => {
    if (!pendingAdvance) return;
    const { orderId, status, statusOrigem } = pendingAdvance;
    setPendingAdvance(null);
    if (avancoDesatualizado) return;
    await registrarRecebimentoEAvancar(orderId, status, statusOrigem);
  };

  const confirmarFinalizacao = (evento?: { preventDefault: () => void }) => {
    if (!pendingAdvance) return;
    if (
      !finalizarLiberado &&
      Date.now() - finalizarAbertoEmRef.current < TRAVA_CONFIRMAR_FINALIZAR_MS
    ) {
      evento?.preventDefault();
      return;
    }
    if (pendingAdvance.receberAntes) {
      void confirmarRecebimentoEAvancar();
      return;
    }
    confirmPendingAdvance();
  };

  // Task 4b — botão "Marcar como recebido"/"Desfazer" DENTRO da ficha
  // (Consolidado Financeiro), independente da pergunta acima: em qualquer
  // momento, não só no instante de avançar para "delivered". Mesmo molde de
  // `AdminOrdersView.handleRegistrarPagamento` — engole o erro (o hook já
  // mostra o próprio toast) e trava o pedido por id durante a chamada.
  const handleRegistrarPagamento = async (
    orderId: string,
    recebido: boolean,
  ) => {
    if (!onRegistrarPagamento) return;
    if (operacaoEmVooRef.current.has(orderId)) return;
    operacaoEmVooRef.current.add(orderId);
    setRegistrandoPagamentoIds((prev) => adicionarId(prev, orderId));
    try {
      await onRegistrarPagamento(orderId, recebido);
    } catch (err) {
      console.error("[OrderDetail] Erro ao registrar pagamento recebido:", err);
    } finally {
      operacaoEmVooRef.current.delete(orderId);
      setRegistrandoPagamentoIds((prev) => removerId(prev, orderId));
    }
  };

  // O código salvo SEMPRE acompanha o pedido (ele chega ao vivo, inclusive o
  // que outro aparelho salvou). O texto que a lojista está DIGITANDO só é
  // trocado se ela não mexeu nele — e sempre quando a ficha passa a outro
  // pedido. O estado de agora vai num ref (escrito no render, como
  // `orderIdAtualRef`) para o efeito rodar só quando o pedido ou o código
  // mudam, sem reabrir o campo a cada tecla.
  const rastreioDaTelaRef = useRef({
    pedidoId: order.id,
    editando: false,
    digitado: "",
    salvo: "",
  });
  rastreioDaTelaRef.current = {
    pedidoId: rastreioDaTelaRef.current.pedidoId,
    editando: isEditingTracking,
    digitado: trackingValue,
    salvo: localTrackingCode,
  };
  // Com rascunho, o código "salvo" (referência da gravação condicionada) NÃO
  // acompanha o pedido: continua o que ela viu ao começar a digitar. Assim o
  // Salvar dela esbarra no código do outro aparelho, avisa e só então troca a
  // referência. O código de fora fica aqui até o rascunho acabar (cancelar);
  // se a referência já foi trocada por outro caminho (gravou, releu), vale o
  // que essa troca decidiu e o código retido é descartado.
  const codigoDeForaRetidoRef = useRef<{
    novo: string;
    referencia: string;
  } | null>(null);
  useEffect(() => {
    const novo = order.trackingCode || "";
    const tela = rastreioDaTelaRef.current;
    const mudouPedido = tela.pedidoId !== order.id;
    rastreioDaTelaRef.current.pedidoId = order.id;
    const rascunho =
      !mudouPedido && tela.editando && tela.digitado !== tela.salvo;
    const retido = rascunho && novo !== tela.digitado && novo !== tela.salvo;
    codigoDeForaRetidoRef.current = retido
      ? { novo, referencia: tela.salvo }
      : null;
    if (!retido) setLocalTrackingCode(novo);
    if (!rascunho) {
      setTrackingValue(novo);
      return;
    }
    if (novo !== tela.salvo) {
      toast.info(
        "O código de rastreio mudou em outro aparelho. O que você digitou foi mantido.",
      );
    }
  }, [order.id, order.trackingCode]);
  useEffect(() => {
    const retido = codigoDeForaRetidoRef.current;
    if (isEditingTracking || retido === null) return;
    codigoDeForaRetidoRef.current = null;
    if (rastreioDaTelaRef.current.salvo !== retido.referencia) return;
    setLocalTrackingCode(retido.novo);
    setTrackingValue(retido.novo);
  }, [isEditingTracking]);

  useEffect(() => {
    const pedidoId = order.id;
    const controlador = new AbortController();
    const { signal } = controlador;
    const consultaVigente = () =>
      !signal.aborted && orderIdAtualRef.current === pedidoId;
    setLeituraNotas({ pedidoId, estado: "loading" });
    // Um prazo só para a fila e a leitura. O aviso não cancela a gravação
    // nem libera a edição: a leitura ainda pode chegar e encerrar a espera.
    const prazo = setTimeout(() => {
      if (consultaVigente()) setLeituraNotas({ pedidoId, estado: "timeout" });
    }, PRAZO_DA_CONSULTA_DO_PAINEL_MS);
    const carregar = async () => {
      if (!consultaVigente()) return;
      try {
        const { note } = await lerNotaInterna(pedidoId, signal);
        if (!consultaVigente()) return;
        setLocalNotes(note);
        // Rascunho guardado deste pedido: o editor volta aberto com ele. O
        // carimbo antigo vale de novo, então o "Salvar" por cima de outro
        // aparelho dá o conflito de sempre antes de gravar.
        const rascunho = rascunhosDaNota.get(pedidoId);
        if (rascunho && rascunho.texto.trim() !== note) {
          versoesDasNotas.set(pedidoId, rascunho.versao);
          setNotesValue(rascunho.texto);
          setIsEditingNotes(true);
          if (note !== rascunho.base) {
            setNotaDeOutroAparelho(note);
            toast.info(
              "A anotação mudou em outro aparelho. O que você digitou foi mantido.",
            );
          }
        } else {
          rascunhosDaNota.delete(pedidoId);
          setNotesValue(note);
        }
        setLeituraNotas({ pedidoId, estado: "ready" });
      } catch {
        if (consultaVigente()) setLeituraNotas({ pedidoId, estado: "error" });
      } finally {
        clearTimeout(prazo);
      }
    };
    // A espera da tela é removível; a promessa da gravação continua na fila.
    const eventos = filaNotas.get(pedidoId)?.eventos;
    const iniciarLeitura = () => void carregar();
    if (eventos) {
      eventos.addEventListener(FIM_DA_FILA_DE_NOTAS, iniciarLeitura, {
        once: true,
      });
    } else {
      iniciarLeitura();
    }
    return () => {
      eventos?.removeEventListener(FIM_DA_FILA_DE_NOTAS, iniciarLeitura);
      controlador.abort();
      clearTimeout(prazo);
    };
  }, [order.id, tentativaNotas]);

  useEffect(() => {
    setIsEditingTracking(false);
    setIsSavingTracking(false);
    setIsEditingNotes(false);
    setNotaDeOutroAparelho(null);
    setIsSavingNotes(false);
    setAbrindoEdicao(false);
    if (copiedAddressTimerRef.current !== null) {
      clearTimeout(copiedAddressTimerRef.current);
      copiedAddressTimerRef.current = null;
    }
    if (copiedTrackingTimerRef.current !== null) {
      clearTimeout(copiedTrackingTimerRef.current);
      copiedTrackingTimerRef.current = null;
    }
    setCopiedAddress(false);
    setCopiedTracking(false);
    salvamentoNotasRef.current++;
    encerrarEsperaDaNotaRef.current?.();
    controladorEdicaoNotaRef.current?.controlador.abort();
    controladorEdicaoNotaRef.current = null;
    salvamentoRastreioRef.current++;
    salvamentoRastreioEmVooRef.current = null;
  }, [order.id]);

  // Depois do zeramento acima: devolve o código digitado e não salvo deste
  // pedido. A referência volta a ser o código que ela via; se outro aparelho
  // salvou um diferente, avisa (mesma regra do rascunho com a ficha aberta).
  const codigoDoPedidoRef = useRef(order.trackingCode);
  codigoDoPedidoRef.current = order.trackingCode;
  useEffect(() => {
    const rascunho = rascunhosDoRastreio.get(order.id);
    if (!rascunho) return;
    const salvo = codigoDoPedidoRef.current || "";
    if (normalizarCodigoDeRastreio(rascunho.texto) === salvo) {
      rascunhosDoRastreio.delete(order.id);
      return;
    }
    setLocalTrackingCode(rascunho.base);
    setTrackingValue(rascunho.texto);
    setIsEditingTracking(true);
    if (salvo !== rascunho.base) {
      codigoDeForaRetidoRef.current = {
        novo: salvo,
        referencia: rascunho.base,
      };
      toast.info(
        "O código de rastreio mudou em outro aparelho. O que você digitou foi mantido.",
      );
    }
    // Só na troca de pedido; o código que muda depois é do efeito de sincronia.
  }, [order.id]);

  const itemsSerialized = JSON.stringify(
    order.items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId || null,
      quantity: item.quantity,
    })),
  );

  useEffect(() => {
    // A ficha não desmonta ao trocar de pedido: uma resposta atrasada não
    // pode substituir tamanho/código nem encerrar o carregamento da nova.
    let consultaVigente = true;
    const fetchSkus = async () => {
      try {
        const itemsList = JSON.parse(itemsSerialized) as {
          productId: string;
          variantId: string | null;
        }[];
        // Itens antigos continuam no pedido; só IDs de catálogo vão ao banco.
        const productIds = itemsList
          .map((item) => item.productId)
          .filter(ehIdDoCatalogo);
        const variantIds = itemsList
          .map((item) => item.variantId)
          .filter(ehIdDoCatalogo);

        setFalhaNaLeitura(false);
        const missingProductIds = productIds.filter(
          (id) => !globalSkuCache[`prod-${id}`],
        );
        const missingVariantIds = variantIds.filter(
          (id) => !globalSkuCache[`var-${id}`] || !rotuloDaVariacaoEmDia(id),
        );
        const variacoesLidas = () =>
          Object.fromEntries(
            variantIds.flatMap((id) => {
              const copia = globalVariacaoCache.get(id);
              return copia?.rotulo ? [[id, copia] as const] : [];
            }),
          );

        if (missingProductIds.length === 0 && missingVariantIds.length === 0) {
          setCopiasDasVariacoes(variacoesLidas());
          const cachedSkus: Record<string, string> = {};
          productIds.forEach((id) => {
            cachedSkus[`prod-${id}`] = globalSkuCache[`prod-${id}`];
          });
          variantIds.forEach((id) => {
            cachedSkus[`var-${id}`] = globalSkuCache[`var-${id}`];
          });
          setSkus(cachedSkus);
          return;
        }

        setLoadingSkus(true);

        // As duas consultas correm sob UM prazo: rede que conecta e não
        // responde não pode deixar o Imprimir esperando para sempre. Estourou
        // = a falha comum (aviso, Imprimir desligado e "Tentar de novo"). Só
        // as leituras ficam sob o prazo; o cache só é gravado depois, e só se
        // esta consulta ainda for a vigente (resposta tardia é descartada).
        const lerOQueFalta = async () => {
          const produtos =
            missingProductIds.length > 0
              ? await supabase
                  .from("vw_produtos_admin")
                  .select("id, codigo")
                  .in("id", missingProductIds)
              : null;
          if (produtos?.error) throw produtos.error;
          const variantes =
            missingVariantIds.length > 0
              ? await supabase
                  .from("product_variants")
                  .select("id, sku, name, value")
                  .in("id", missingVariantIds)
              : null;
          if (variantes?.error) throw variantes.error;
          return {
            productsData: produtos?.data,
            variantsData: variantes?.data,
          };
        };
        const { productsData, variantsData } = await aguardarComPrazo(
          lerOQueFalta(),
          PRAZO_DA_LEITURA_DO_TAMANHO_E_COR_MS,
          () => erroDeConsultaSemResposta(),
        );
        if (!consultaVigente) return;
        productsData?.forEach((p) => {
          if (p.codigo) globalSkuCache[`prod-${p.id}`] = p.codigo;
        });
        // Leitura que deu certo e não achou a variação (apagada do catálogo):
        // a cópia vencida dela não volta a valer.
        missingVariantIds.forEach((id) => {
          if (!variantsData?.some((v) => v.id === id)) {
            globalVariacaoCache.delete(id);
          }
        });
        variantsData?.forEach((v) => {
          if (v.sku) globalSkuCache[`var-${v.id}`] = v.sku;
          globalVariacaoCache.set(v.id, {
            rotulo: rotuloDaVariacao(v.name, v.value),
            lidoEm: Date.now(),
          });
        });
        setCopiasDasVariacoes(variacoesLidas());

        const resultSkus: Record<string, string> = {};
        productIds.forEach((id) => {
          if (globalSkuCache[`prod-${id}`])
            resultSkus[`prod-${id}`] = globalSkuCache[`prod-${id}`];
        });
        variantIds.forEach((id) => {
          if (globalSkuCache[`var-${id}`])
            resultSkus[`var-${id}`] = globalSkuCache[`var-${id}`];
        });
        setSkus(resultSkus);
      } catch (err) {
        if (consultaVigente) {
          console.error("Error fetching SKUs:", err);
          setFalhaNaLeitura(true);
        }
      } finally {
        if (consultaVigente) setLoadingSkus(false);
      }
    };

    fetchSkus();
    return () => {
      consultaVigente = false;
    };
  }, [order.id, itemsSerialized, tentativaSkus]);

  const nextStatus = getNextStatus(order.status);

  // O papel espera a variação dos itens vinculados ao catálogo. Para itens
  // sem produto, a leitura ainda é tentada, mas o papel usa os dados salvos
  // se o rótulo não chegar.
  const variacoesEmDia: Record<string, string> = {};
  const variacoesVencidas: Record<string, string> = {};
  const agoraDasVariacoes = Date.now();
  let proximoVencimento = Number.POSITIVE_INFINITY;
  let faltaVariacaoNoPapel = false;
  let venceuVariacaoDoPapel = false;
  for (const item of order.items) {
    if (!ehIdDoCatalogo(item.variantId) || rotuloDaVariacaoGuardada(item)) {
      continue;
    }
    const copia = copiasDasVariacoes[item.variantId];
    const venceEm = copia
      ? copia.lidoEm + VALIDADE_DO_ROTULO_DA_VARIACAO_MS
      : 0;
    if (copia && venceEm > agoraDasVariacoes) {
      variacoesEmDia[item.variantId] = copia.rotulo;
      proximoVencimento = Math.min(proximoVencimento, venceEm);
    } else {
      if (copia) variacoesVencidas[item.variantId] = copia.rotulo;
      if (ehIdDoCatalogo(item.productId)) {
        faltaVariacaoNoPapel = true;
        if (copia) venceuVariacaoDoPapel = true;
      }
    }
  }
  useEffect(() => {
    if (!active || proximoVencimento === Number.POSITIVE_INFINITY) return;
    const atualizar = () => atualizarValidadeDasVariacoes((n) => n + 1);
    const relogio = setTimeout(atualizar, proximoVencimento - Date.now());
    // Ctrl+P pode chegar antes do relógio (ex.: aba que estava em segundo
    // plano). O navegador precisa do DOM atualizado antes de copiar o papel.
    const antesDeImprimir = () => {
      if (Date.now() >= proximoVencimento) flushSync(atualizar);
    };
    window.addEventListener("beforeprint", antesDeImprimir);
    return () => {
      clearTimeout(relogio);
      window.removeEventListener("beforeprint", antesDeImprimir);
    };
  }, [active, proximoVencimento]);

  const avisoDeLeitura = falhaNaLeitura
    ? "Não deu para carregar tamanho e cor desses itens. Toque em Tentar de novo antes de separar o pedido."
    : venceuVariacaoDoPapel && !loadingSkus
      ? "A cópia do tamanho e da cor venceu. Toque em Tentar de novo antes de separar o pedido."
      : null;
  let motivoDeNaoImprimir: string | null = null;
  // Pedido cancelado (e venda do balcão anulada) deixa de valer como
  // comprovante de compra: o papel não lê o status e sairia igual ao de uma
  // venda válida. O recibo nem é montado (ver o fim da ficha), para o Ctrl+P
  // do navegador não o trazer de volta.
  const pedidoCancelado = order.status === "cancelled";
  if (pedidoCancelado) {
    motivoDeNaoImprimir =
      "Pedido cancelado: o papel não sai, porque deixou de valer como comprovante de compra.";
  } else if (faltaVariacaoNoPapel && avisoDeLeitura) {
    motivoDeNaoImprimir =
      "Para imprimir, carregue antes o tamanho e a cor dos itens (use “Tentar de novo”).";
  } else if (faltaVariacaoNoPapel && loadingSkus) {
    motivoDeNaoImprimir =
      "Carregando o tamanho e a cor dos itens. Já dá para imprimir em instantes.";
  }

  const [rua, numero, complemento, bairro, cidade, uf, cep, referencia] = [
    order.customer.address,
    order.customer.number,
    order.customer.complement,
    order.customer.neighborhood,
    order.customer.city,
    order.customer.state,
    order.customer.cep,
    order.customer.reference,
  ].map((parte) => textoSemControlesDeDirecao(parte ?? ""));
  const displayAddress = [
    rua && numero ? `${rua}, ${numero}` : rua,
    complemento ? `Comp: ${complemento}` : "",
    bairro,
    [cidade, uf].filter(Boolean).join(" - "),
    cep ? `CEP: ${cep}` : "",
    referencia ? `Ref: ${referencia}` : "",
  ]
    .map((parte) => parte.trim())
    .filter(Boolean)
    .join(" - ");

  // A busca do mapa é a MESMA do cartão de endereço do Perfil: rua+número,
  // cidade e UF, sem o bairro quando o endereço é completo (o bairro faz o
  // Google listar comércios em vez de apontar a casa). Sem rua e sem CEP não
  // há o que apontar: sobra o que existe (bairro, cidade, UF), nunca uma
  // cidade inventada.
  const mapsUrlQuery =
    buscaDoMapaDoEndereco({
      street: order.customer.address,
      number: order.customer.number,
      neighborhood: order.customer.neighborhood,
      city: order.customer.city,
      state: order.customer.state,
      cep: order.customer.cep,
    }) ??
    [order.customer.neighborhood, order.customer.city, order.customer.state]
      .filter(Boolean)
      .join(", ");

  // Toda digitação guarda o rascunho NO PEDIDO que está na tela; voltar ao
  // texto salvo (inclusive pelo "Cancelar") apaga.
  const digitarNota = (texto: string) => {
    setNotesValue(texto);
    if (texto === localNotes) {
      rascunhosDaNota.delete(order.id);
      return;
    }
    rascunhosDaNota.set(order.id, {
      texto,
      base: localNotes,
      versao: versoesDasNotas.get(order.id) ?? null,
    });
  };

  const digitarRastreio = (texto: string) => {
    setTrackingValue(texto);
    if (texto === localTrackingCode) {
      rascunhosDoRastreio.delete(order.id);
      return;
    }
    rascunhosDoRastreio.set(order.id, { texto, base: localTrackingCode });
  };

  // Laudo 0109 (A-8): a cópia só comemora se DEU certo —
  // `copiarParaClipboard` devolve false quando a API recusa (permissão,
  // janela sem foco), e aí o aviso é de erro, não de sucesso.
  const handleCopyAddress = async () => {
    // Pedido sem nenhum texto de endereço: nada a copiar, nada a comemorar.
    if (displayAddress === "") {
      toast.error("Este pedido não tem endereço para copiar.");
      return;
    }
    const pedidoId = order.id;
    const ok = await copiarParaClipboard(displayAddress);
    if (
      !montadoRef.current ||
      !activeRef.current ||
      orderIdAtualRef.current !== pedidoId
    ) {
      return;
    }
    if (!ok) {
      toast.error("Não foi possível copiar.");
      return;
    }
    setCopiedAddress(true);
    toast.success("Endereço copiado para a área de transferência!");
    if (copiedAddressTimerRef.current !== null) {
      clearTimeout(copiedAddressTimerRef.current);
    }
    copiedAddressTimerRef.current = setTimeout(() => {
      copiedAddressTimerRef.current = null;
      setCopiedAddress(false);
    }, 2000);
  };

  const handleCopyTracking = async () => {
    const pedidoId = order.id;
    const ok = await copiarParaClipboard(localTrackingCode);
    if (
      !montadoRef.current ||
      !activeRef.current ||
      orderIdAtualRef.current !== pedidoId
    ) {
      return;
    }
    if (!ok) {
      toast.error("Não foi possível copiar.");
      return;
    }
    setCopiedTracking(true);
    toast.success("Código de rastreio copiado!");
    if (copiedTrackingTimerRef.current !== null) {
      clearTimeout(copiedTrackingTimerRef.current);
    }
    copiedTrackingTimerRef.current = setTimeout(() => {
      copiedTrackingTimerRef.current = null;
      setCopiedTracking(false);
    }, 2000);
  };

  // Laudo 0109 (A-7): número sem DDD+numero não abre conversa válida.
  // Sem link, o toque não abre janela nenhuma — e o botão nem renderiza
  // (ver OrderDeliveryCard abaixo).
  const whatsappUrl = linkWhatsappDoCliente(order.customer?.whatsapp);

  const abrirWhatsappDoPedido = (codigoDeRastreio = localTrackingCode) => {
    const rastreio = codigoDeRastreio || undefined;
    if (onWhatsApp) {
      onWhatsApp({ ...order, trackingCode: rastreio });
      return;
    }
    if (isOffline || !whatsappUrl) return;
    const message = mensagemDoStatusNoWhatsapp({
      nomeDoCliente: nomeDaClienteNoPedido(order),
      numeroDoPedido: numeroDoPedido(order.id),
      rotuloDoStatus: rotuloDoStatusParaACliente(
        order.status,
        order.retiradaNaLoja,
      ),
      nomeDaLoja: storeName || branding.appName,
      status: order.status,
      retiradaNaLoja: order.retiradaNaLoja,
      codigoDeRastreio: rastreio,
      enderecoDeRetirada: order.enderecoDeRetirada,
    });
    abrirWhatsapp(`${whatsappUrl}?text=${encodeURIComponent(message)}`);
  };

  const handleSaveTracking = async () => {
    const emVoo = salvamentoRastreioEmVooRef.current;
    if (
      emVoo !== null &&
      emVoo.pedidoId === order.id &&
      emVoo.salvamento === salvamentoRastreioRef.current
    ) {
      return;
    }
    const pedidoId = order.id;
    const codigo = normalizarCodigoDeRastreio(trackingValue);
    if (codigoDeRastreioPareceLink(codigo)) {
      toast.error("Cole só o código de rastreio, não o link");
      return;
    }
    if (codigo && !codigoDeRastreioTemLetraOuDigito(codigo)) {
      toast.error(
        "O código de rastreio precisa ter pelo menos uma letra ou número.",
      );
      return;
    }
    if (codigo.length > LIMITE_CODIGO_RASTREIO) {
      toast.error(
        "O código de rastreio passa de 60 caracteres. Cole só o código, sem texto em volta.",
      );
      return;
    }
    const salvamento = ++salvamentoRastreioRef.current;
    salvamentoRastreioEmVooRef.current = { pedidoId, salvamento };
    const vigente = () =>
      orderIdAtualRef.current === pedidoId &&
      salvamentoRastreioRef.current === salvamento;
    const esquecerRascunhoGravado = () => {
      const guardado = rascunhosDoRastreio.get(pedidoId)?.texto;
      if (normalizarCodigoDeRastreio(guardado ?? "") === codigo) {
        rascunhosDoRastreio.delete(pedidoId);
      }
    };
    try {
      setIsSavingTracking(true);
      // Código novo que já está em outro pedido: pergunta antes de gravar
      // (ver `outroPedidoComORastreio`). "Voltar" mantém o rascunho aberto.
      if (codigo && codigo !== localTrackingCode) {
        const outro = await outroPedidoComORastreio(pedidoId, codigo);
        if (!vigente()) return;
        if (outro) {
          const usar = await confirmar({
            titulo: "Código de rastreio repetido",
            texto: `Esse código já está no pedido #${numeroDoPedido(outro)}. Usar mesmo assim?`,
            verbo: "Usar mesmo assim",
          });
          if (!vigente() || !usar) return;
        }
      }
      // A gravação só vale se o código lido ainda for o mesmo no banco.
      const gravacao = supabase
        .from("marketplace_orders")
        .update({ tracking_code: codigo || null })
        .eq("id", pedidoId);
      // O mapper representa tanto null quanto texto vazio como sem rastreio.
      const condicionada = localTrackingCode
        ? gravacao.eq("tracking_code", localTrackingCode)
        : gravacao.or("tracking_code.is.null,tracking_code.eq.");
      // O prazo encerra só a espera; o catch relê sem apagar o rascunho.
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(condicionada.select("id")),
        PRAZO_DAS_ACOES_DO_PEDIDO_MS,
        () => erroDeConsultaSemResposta(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA),
      );

      // Gravou: o rascunho igual ao gravado acaba aqui, mesmo que a ficha já
      // tenha fechado.
      if (data?.length) esquecerRascunhoGravado();
      // Só o salvamento vigente pode alterar a ficha.
      if (!vigente()) return;
      if (error) throw error;
      // Zero linhas pode ser conflito, sessão sem permissão ou repetição de um
      // envio que já chegou ao servidor (resposta anterior perdida). Relê o
      // salvo: se já bate com o enviado, conclui como sucesso; caso contrário,
      // mantém o rascunho e avisa sem comemorar uma gravação que não ocorreu.
      if (!data?.length) {
        let jaSalvoNoServidor = false;
        let mensagem = MENSAGEM_RASTREIO_NAO_GRAVADO;
        try {
          const atual = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("marketplace_orders")
                .select("tracking_code")
                .eq("id", pedidoId)
                .maybeSingle(),
            ),
            PRAZO_DAS_ACOES_DO_PEDIDO_MS,
            () => erroDeConsultaSemResposta(),
          );
          // Já estava gravado: o rascunho acaba, com a ficha onde estiver.
          const gravado = atual.data?.tracking_code ?? "";
          if (
            !atual.error &&
            atual.data &&
            normalizarCodigoDeRastreio(gravado) === codigo
          ) {
            esquecerRascunhoGravado();
          }
          if (!vigente()) return;
          if (!atual.error && atual.data) {
            const salvo = atual.data.tracking_code ?? "";
            if (normalizarCodigoDeRastreio(salvo) === codigo) {
              jaSalvoNoServidor = true;
            } else {
              setLocalTrackingCode(salvo);
              onTrackingSaved?.(pedidoId, salvo);
              if (salvo !== localTrackingCode) {
                mensagem =
                  "O código de rastreio mudou em outro aparelho. O que você digitou foi mantido. Confira antes de salvar de novo.";
              }
            }
          }
        } catch {
          // Sem leitura confiável, mantém o aviso de gravação não confirmada.
        }
        if (!jaSalvoNoServidor) {
          if (vigente()) toast.error(mensagem);
          return;
        }
      }
      codigoDeForaRetidoRef.current = null;
      setLocalTrackingCode(codigo);
      setTrackingValue(codigo);
      setIsEditingTracking(false);
      onTrackingSaved?.(pedidoId, codigo);
      if (
        order.status === "shipping" &&
        !order.retiradaNaLoja &&
        Boolean(whatsappUrl) &&
        Boolean(linkDeRastreioDeCodigoValido(codigo))
      ) {
        toast.success("Código de rastreio salvo!", {
          action: {
            label: "WhatsApp",
            onClick: () => abrirWhatsappDoPedido(codigo),
          },
          duration: 8000,
        });
      } else {
        toast.success("Código de rastreio salvo!");
      }
    } catch (err) {
      if (!vigente()) return;
      console.error("Error saving tracking code:", err);
      if (ehConsultaSemResposta(err)) {
        // Sem resposta: o código pode ter sido gravado. NUNCA dizer que não
        // foi; a frase manda conferir. A resposta tardia da gravação original
        // é descartada (não vira aviso nem fecha o editor); o que corrige a
        // ficha é esta releitura, que só troca o valor SALVO, nunca o rascunho.
        toast.error(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA);
        void (async () => {
          try {
            const { data } = await aguardarComPrazo(
              Promise.resolve(
                supabase
                  .from("marketplace_orders")
                  .select("tracking_code")
                  .eq("id", pedidoId)
                  .maybeSingle(),
              ),
              PRAZO_DAS_ACOES_DO_PEDIDO_MS,
              () => erroDeConsultaSemResposta(),
            );
            const gravado = data?.tracking_code ?? "";
            if (data && normalizarCodigoDeRastreio(gravado) === codigo) {
              esquecerRascunhoGravado();
            }
            if (vigente() && data) {
              const salvo = data.tracking_code ?? "";
              setLocalTrackingCode(salvo);
              onTrackingSaved?.(pedidoId, salvo);
            }
          } catch {
            // Releitura em silêncio: a frase acima já mandou conferir.
          }
        })();
        return;
      }
      toast.error("Erro ao salvar código de rastreio.");
    } finally {
      if (salvamentoRastreioEmVooRef.current?.salvamento === salvamento) {
        salvamentoRastreioEmVooRef.current = null;
      }
      if (vigente()) setIsSavingTracking(false);
    }
  };

  // Abrir o editor relê a anotação: outra aba pode ter salvado depois que a
  // ficha abriu, e salvar por cima apagaria o que esta aba nunca viu.
  const handleEditNotes = async () => {
    const pedidoId = order.id;
    if (controladorEdicaoNotaRef.current?.pedidoId === pedidoId) return;
    const salvamento = salvamentoNotasRef.current;
    const controlador = new AbortController();
    controladorEdicaoNotaRef.current?.controlador.abort();
    const entrada = { pedidoId, controlador };
    controladorEdicaoNotaRef.current = entrada;
    const vigente = () =>
      montadoRef.current &&
      orderIdAtualRef.current === pedidoId &&
      salvamentoNotasRef.current === salvamento;
    const abortado = new Promise<null>((resolve) => {
      controlador.signal.addEventListener("abort", () => resolve(null), {
        once: true,
      });
    });
    setAbrindoEdicao(true);
    try {
      const leitura = await aguardarComPrazo(
        Promise.race([lerNotaInterna(pedidoId, controlador.signal), abortado]),
        PRAZO_DAS_ACOES_DO_PEDIDO_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (!vigente() || leitura === null) return;
      const { note, updatedAt } = leitura;
      versoesDasNotas.set(pedidoId, updatedAt);
      setLocalNotes(note);
      setNotesValue(note);
      setNotaDeOutroAparelho(null);
      setIsEditingNotes(true);
    } catch {
      controlador.abort();
      if (vigente()) {
        toast.error("Não consegui abrir a edição. Tente de novo.");
      }
    } finally {
      if (controladorEdicaoNotaRef.current === entrada) {
        controladorEdicaoNotaRef.current = null;
      }
      if (vigente()) setAbrindoEdicao(false);
    }
  };

  const handleSaveNotes = async () => {
    if (isOffline || isSavingNotes || notesStatus !== "ready") return;
    const note = notesValue.trim();
    if (note.length > 2000) {
      toast.error("A anotação interna pode ter até 2000 caracteres.");
      return;
    }
    const pedidoId = order.id;
    const salvamento = ++salvamentoNotasRef.current;
    const vigente = () =>
      orderIdAtualRef.current === pedidoId &&
      salvamentoNotasRef.current === salvamento;
    // O rascunho igual ao que já está gravado acaba, com a ficha onde estiver.
    const esquecerRascunhoGravado = () => {
      if (rascunhosDaNota.get(pedidoId)?.texto.trim() === note) {
        rascunhosDaNota.delete(pedidoId);
      }
    };
    try {
      setIsSavingNotes(true);
      const gravar = async () => {
        const gravada = await gravarNotaInterna(pedidoId, note);
        if (!gravada.error && !gravada.conflito) esquecerRascunhoGravado();
        return gravada;
      };
      const fila = filaNotas;
      const anterior = fila.get(pedidoId);
      const vez = (anterior?.pendente ?? Promise.resolve()).then(gravar);
      const pendente = vez.catch(() => undefined);
      const eventos = anterior?.eventos ?? new EventTarget();
      const entrada = { pendente, eventos };
      fila.set(pedidoId, entrada);
      void pendente.then(() => {
        if (fila.get(pedidoId) !== entrada) return;
        fila.delete(pedidoId);
        eventos.dispatchEvent(new Event(FIM_DA_FILA_DE_NOTAS));
      });
      // Prazo só da espera da TELA: o envio pendurado CONTINUA na fila acima
      // (um novo salvar não passa na frente, então nada duplica nem se
      // reordena). Estourou: o `catch` abaixo conta que NÃO se sabe se
      // gravou, solta o campo COM o texto digitado e relê a anotação gravada.
      let encerrarEspera!: () => void;
      const esperaEncerrada = new Promise<null>((resolve) => {
        encerrarEspera = () => resolve(null);
      });
      encerrarEsperaDaNotaRef.current = encerrarEspera;
      const resultado = await aguardarComPrazo(
        Promise.race([vez, esperaEncerrada]),
        PRAZO_DAS_ACOES_DO_PEDIDO_MS,
        () => erroDeConsultaSemResposta(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA),
      ).finally(() => {
        if (encerrarEsperaDaNotaRef.current === encerrarEspera) {
          encerrarEsperaDaNotaRef.current = null;
        }
      });

      // A resposta só pode alterar a ficha deste pedido E deste salvamento.
      if (!vigente() || !resultado) return;
      const { error, conflito } = resultado;
      if (error) throw error;
      if (conflito) {
        // Outro aparelho mexeu na anotação depois que o editor abriu: nada foi
        // gravado. O que ela digitou FICA no editor; a anotação como está
        // salva agora aparece junto para comparar, e o carimbo novo vale para
        // o próximo "Salvar" (que ela só dá depois de ver a nova).
        toast.error(
          "Esta anotação mudou em outro aparelho. O que você digitou continua aqui; compare com a anotação nova e salve de novo se quiser.",
        );
        try {
          const atual = await aguardarComPrazo(
            lerNotaInterna(pedidoId),
            PRAZO_DAS_ACOES_DO_PEDIDO_MS,
            () => erroDeConsultaSemResposta(),
          );
          if (atual.note === note) esquecerRascunhoGravado();
          if (vigente()) {
            versoesDasNotas.set(pedidoId, atual.updatedAt);
            setLocalNotes(atual.note);
            setNotaDeOutroAparelho(atual.note);
          }
        } catch {
          // Sem a leitura nova o carimbo antigo continua valendo: salvar de
          // novo dará o mesmo aviso (nunca sobrescreve em silêncio).
        }
        return;
      }
      setLocalNotes(note);
      setNotesValue(note);
      setIsEditingNotes(false);
      toast.success("Anotação interna salva!");
    } catch (err) {
      if (!vigente()) return;
      console.error("Error saving internal note:", err);
      if (ehConsultaSemResposta(err)) {
        // Sem resposta: a anotação pode ter sido gravada. NUNCA dizer que não
        // foi; a frase manda conferir. A resposta tardia é descartada; a
        // releitura só troca o texto SALVO, nunca o rascunho, e só atualiza o
        // carimbo se o texto relido for igual ao enviado (evita conflito falso
        // sem jamais calar uma edição feita em outro aparelho).
        toast.error(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA);
        void (async () => {
          try {
            const gravada = await aguardarComPrazo(
              lerNotaInterna(pedidoId),
              PRAZO_DAS_ACOES_DO_PEDIDO_MS,
              () => erroDeConsultaSemResposta(),
            );
            if (gravada.note === note) esquecerRascunhoGravado();
            if (vigente()) {
              setLocalNotes(gravada.note);
              if (gravada.note === note) {
                versoesDasNotas.set(pedidoId, gravada.updatedAt);
              }
            }
          } catch {
            // Releitura em silêncio: a frase acima já mandou conferir.
          }
        })();
        return;
      }
      toast.error("Erro ao salvar anotação interna.");
    } finally {
      if (vigente()) setIsSavingNotes(false);
    }
  };

  // Laudo #2 (L-1): cancelar pedido deixa de ser UM clique sem guarda — a
  // ação mais destrutiva do painel pede confirmação com texto por caso
  // (pago? em rota?), na mesma régua do cancelamento pelo cliente.
  // Depois do "sim" o "Cancelar pedido" fica desligado e some com o pedido
  // cancelado: o foco vai ao título da ficha, não ao body.
  // `antesDaGuarda: true`: com rascunho aberto na ficha, fechar esta
  // confirmação (pelo Voltar do celular ou pelos botões) não pode disparar
  // o "Descartar o que você digitou?" da ficha por baixo.
  const tituloDaFichaRef = useRef<HTMLHeadingElement>(null);
  const {
    confirmar,
    dialogo,
    fechar: fecharConfirmacao,
  } = useConfirmarAcao({ alvoDoFoco: tituloDaFichaRef, antesDaGuarda: true });
  // Abrir a ficha pela lista tira da tela o botão que tinha o foco: sem
  // destino, quem usa teclado ou leitor de tela recomeçava do topo da página.
  // Só age com o foco perdido no <body> (nunca rouba de quem está em outro
  // lugar) e, como o App, não puxa o foco de quem abriu o endereço direto.
  useEffect(() => {
    if (!active || navigator.userActivation?.hasBeenActive === false) return;
    const ativo = document.activeElement;
    if (ativo && ativo !== document.body) return;
    tituloDaFichaRef.current?.focus({ preventScroll: true });
  }, [active, order.id]);
  // Depois de "Avançar → Finalizado" a barra inteira some com o botão focado
  // dentro: o foco vai ao título da ficha, não ao <body>.
  useEffect(() => {
    const botao = botaoQueAvancouRef.current;
    if (!botao || botao.isConnected) return;
    const ativo = document.activeElement;
    if (ativo && ativo !== document.body) return;
    botaoQueAvancouRef.current = null;
    tituloDaFichaRef.current?.focus({ preventScroll: true });
  });
  // A foto dos campos que alimentam o texto da pergunta: "o app devolve
  // sozinho" só é verdade enquanto o pedido está como estava quando a janela
  // abriu. Pedido que muda com a janela aberta (cliente cancelou, pagamento
  // confirmou, outra aba avançou o pedido) tornaria o "sim" uma resposta a
  // outra pergunta. Inclui o id: trocar de ficha também invalida a janela.
  const chaveDoTextoDeCancelar = JSON.stringify([
    order.id,
    order.status,
    order.paymentStatus,
    order.cancelledAfterShipping,
    order.returnedToSellerAt,
    order.valorEstornado,
    order.shippingLabelId,
    order.retiradaNaLoja,
    !order.userId,
  ]);
  // Escrita no corpo do render (como `orderIdAtualRef`): a continuação do
  // "sim" roda em microtarefa e precisa ler o pedido de AGORA, não o da
  // renderização em que a janela abriu.
  const chaveAtualDoTextoRef = useRef(chaveDoTextoDeCancelar);
  chaveAtualDoTextoRef.current = chaveDoTextoDeCancelar;
  const cancelamentoEmConfirmacaoRef = useRef<{
    chave: string;
    avisado: boolean;
  } | null>(null);
  useEffect(() => {
    const aberto = cancelamentoEmConfirmacaoRef.current;
    if (!aberto || aberto.avisado || aberto.chave === chaveDoTextoDeCancelar) {
      return;
    }
    aberto.avisado = true;
    fecharConfirmacao();
    toast.warning("O pedido mudou de situação. Confira antes de cancelar.");
  }, [chaveDoTextoDeCancelar, fecharConfirmacao]);
  const handleCancelarComConfirmacao = async (id: string) => {
    if (operacaoEmVooRef.current.has(id)) return;
    // Pergunta já aberta: o clique repetido não pode trocar a foto da janela.
    if (cancelamentoEmConfirmacaoRef.current) return;
    const foto = { chave: chaveDoTextoDeCancelar, avisado: false };
    const statusDaFoto = order.status;
    // O pagamento que a ficha mostrava ao abrir a pergunta: vai junto com a
    // etapa. Pago no meio (webhook com a ficha velha) vira "mudou" na edge.
    const pagamentoDaFoto = order.paymentStatus ?? undefined;
    const texto = textoCancelamentoDoPainel({
      status: order.status,
      payment_status: order.paymentStatus,
      // L3e: pedido enviado e reativado não gera a devolução automática —
      // sem este campo o confirm prometeria um estorno que não vai existir.
      cancelledAfterShipping: order.cancelledAfterShipping,
      // Enviado, devolvido à loja e reativado: o texto fala da lista certa.
      returnedToSellerAt: order.returnedToSellerAt,
      // R11 (migration 20261198): devolução parcial já concluída — o banco abre
      // a linha só do que falta; o texto diz isso em vez de "devolva você".
      valorEstornado: order.valorEstornado,
      // Cancelar o pedido não cancela a etiqueta já paga no Melhor Envio.
      shipping_label_id: order.shippingLabelId,
      // Retirada pronta (gravada como `shipping`): o produto nunca saiu.
      retiradaNaLoja: order.retiradaNaLoja,
      // Convidado (sem conta): o cancelamento não manda aviso no aplicativo.
      clienteSemConta: !order.userId,
    });
    cancelamentoEmConfirmacaoRef.current = foto;
    let confirmado = false;
    try {
      confirmado = await confirmar({
        titulo: `Cancelar o pedido #${numeroDoPedido(order.id)}${order.customer?.name ? ` de ${order.customer.name}` : ""}?`,
        texto,
        verbo: "Cancelar pedido",
      });
    } finally {
      if (cancelamentoEmConfirmacaoRef.current === foto) {
        cancelamentoEmConfirmacaoRef.current = null;
      }
    }
    if (!confirmado) return;
    // O pedido mudou entre o toque no "sim" e agora (antes de o efeito acima
    // ter fechado a janela): o texto que o lojista confirmou já não vale.
    if (foto.chave !== chaveAtualDoTextoRef.current) {
      if (!foto.avisado) {
        toast.warning("O pedido mudou de situação. Confira antes de cancelar.");
      }
      return;
    }
    void handleStatusChange(id, "cancelled", statusDaFoto, pagamentoDaFoto);
  };

  // Laudo #2 (L-8): pedido pendente não expira nunca (decisão deliberada —
  // venda fechada por fora) — o que faltava era o SINAL de idade. Sem ele, o
  // fantasma afunda na lista e prende o estoque sobre a memória do lojista.
  const agora = useAgoraDoPainel();
  const avisoDoPixVencido = avisoDePixVencido(order, agora);
  // Os dois avisos nunca coincidem (Pix vencido só em pedido já andando,
  // espera só em pedido pendente); o do Pix tinha a vez, e continua tendo.
  const diasDeEspera = avisoDoPixVencido
    ? null
    : idadeDoPedidoPendente(order.createdAt, order.status);

  // Entregue + estornado: a devolução foi concluída por inteiro (selo neutro)
  // ou pode ser contestação perdida (selo de atenção)? Sem prova, atenção.
  const devolucaoConcluida = useDevolucaoConcluidaDoPedido(order);
  const leituraDeDevolucoes = useDevolucoesDoPedidoAdmin(
    order.id,
    order.status === "delivered" ||
      (!!onRegistrarPagamento &&
        !!order.pagamentoRecebidoEm &&
        podeRegistrarPagamento(order)),
    order.status === "delivered" && active,
  );
  // Enquanto o reembolso feito à mão ainda está sendo conferido, o papel
  // sairia com "não conferidos" mesmo num pedido sem devolução nenhuma.
  if (
    !motivoDeNaoImprimir &&
    leituraDeDevolucoes.valorReembolsadoManual === null &&
    (leituraDeDevolucoes.carregando ||
      leituraDeDevolucoes.conferindoReembolsoManual)
  ) {
    motivoDeNaoImprimir =
      "Conferindo os reembolsos feitos à mão. Já dá para imprimir em instantes.";
  }

  // Etiqueta é o último bloco da ficha: no celular, despachar exigia rolar
  // por pagamento, devolução, entrega e itens. O atalho do topo só aparece
  // enquanto ainda falta a etiqueta de um envio em andamento, e leva o foco
  // junto (quem usa teclado ou leitor de tela chega no mesmo lugar).
  const envioRef = useRef<HTMLElement>(null);
  const faltaEtiqueta =
    tipoDeEntregaDoPedido(order) === "envio" &&
    order.status !== "cancelled" &&
    order.status !== "delivered" &&
    !order.shippingLabelId &&
    localTrackingCode === "";
  const irParaAEtiqueta = () => {
    const envio = envioRef.current;
    if (!envio) return;
    envio.scrollIntoView({ behavior: "smooth", block: "start" });
    envio.focus({ preventScroll: true });
  };

  // Só cobrança pelo site passa pelo Mercado Pago e ganha o cartão de estorno.
  const temCartaoDeEstorno =
    order.paymentMethod === "online" &&
    (order.paymentStatus === "pago" ||
      order.paymentStatus === "pago_apos_expirar" ||
      order.paymentStatus === "estornado");

  const handleWhatsAppDirect = () => {
    abrirWhatsappDoPedido(localTrackingCode);
  };

  // pb-[calc(7rem+safe-area)]: com a ação no topo (sticky, pedido do dono
  // 20/09/2026), no celular o pé da folha cobre SÓ o menu inferior flutuante
  // (~68px + margens + safe-area do iPhone com notch) — o 11rem antigo
  // compensava a barra que morava no pé (achado 1 da revisão do PR 549) e
  // virou espaço morto. lg:pb-28 é o respiro final padrão do painel (a
  // mesma régua do dashboard).
  return (
    <div
      data-pedidos-ficha=""
      className="min-h-screen bg-admin-bg pb-[calc(7rem+var(--safe-area-bottom-fixed,env(safe-area-inset-bottom,0px)))] duration-500 animate-in fade-in lg:pb-28"
    >
      {/* Pedido do dono (20/09/2026): a barra de ação nasce aqui, no topo da
          ficha, e gruda sob a barra "ADMIN" ao rolar (sticky). O pb da folha
          agora cobre só o menu inferior flutuante — a ação não mora mais no
          pé. */}
      <OrderActionBar
        orderId={order.id}
        orderStatus={order.status}
        nextStatus={nextStatus}
        retiradaNaLoja={order.retiradaNaLoja}
        mensagemDeRastreio={
          nextStatus === "shipping" && tipoDeEntregaDoPedido(order) === "envio"
            ? avisoDeRastreio(localTrackingCode)
            : undefined
        }
        isOffline={isOffline}
        isUpdatingStatus={pedidoOcupado}
        onAdvance={requestStatusChange}
        onCancel={handleCancelarComConfirmacao}
      />
      {/* A ordem de leitura é a mesma em todas as larguras. A grade só junta
          blocos vizinhos quando cabem, sem separar pagamento dos avisos de
          devolução ou estorno. */}
      <div
        data-pedidos-corpo-ficha=""
        className="mx-auto w-full max-w-[600px] space-y-4 px-4 pt-5 md:px-6 md:pt-6 xl:grid xl:max-w-none xl:grid-cols-2 xl:items-start xl:gap-6 xl:space-y-0 xl:[&>*]:col-span-2 xl:[&>*]:min-w-0 xl:[&>[data-testid=bloco-dinheiro]+[data-testid=bloco-entrega]]:col-span-1 xl:[&>[data-testid=bloco-dinheiro]:has(+[data-testid=bloco-entrega])]:col-span-1"
      >
        <OrderHeader
          order={order}
          devolucaoConcluida={devolucaoConcluida}
          avisoDoPixVencido={avisoDoPixVencido}
          diasDeEspera={diasDeEspera}
          motivoDeNaoImprimir={motivoDeNaoImprimir}
          tituloRef={tituloDaFichaRef}
        />
        {onAbrirCancelados && !temCartaoDeEstorno && (
          <button
            type="button"
            data-testid="ficha-abrir-cancelados"
            onClick={() => onAbrirCancelados(order.id)}
            className="flex min-h-11 w-full items-center rounded-2xl border border-solid border-admin-border bg-admin-raised px-4 py-2 text-left text-sm font-semibold text-zinc-100 transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
          >
            Resolver nos pedidos cancelados
          </button>
        )}
        <DesistenciaNaFicha
          desistencia={desistencia}
          falha={falhaNaDesistencia}
          status={order.status}
          onTentarDeNovo={onConferirDesistenciaDeNovo}
          onAbrir={onAbrirDesistencia}
        />
        {faltaEtiqueta && (
          <button
            type="button"
            aria-label="Ir para a etiqueta de envio"
            onClick={irParaAEtiqueta}
            className="flex min-h-11 w-full items-center gap-2 rounded-2xl border border-solid border-admin-border bg-admin-raised px-4 py-2 text-left text-sm font-semibold text-zinc-100 transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
          >
            <Tag
              aria-hidden="true"
              className="size-4 shrink-0 text-amber-300"
            />
            <span className="flex-1">Etiqueta</span>
            <span className="text-xs font-normal text-zinc-400">
              ainda não gerada
            </span>
          </button>
        )}

        <OrderStepperPipeline
          orderStatus={order.status}
          retiradaNaLoja={order.retiradaNaLoja}
          vendaDeBalcao={tipoDeEntregaDoPedido(order) === "balcao"}
        />

        {active &&
          leituraDeDevolucoes.devolucoes.some(
            (d) => d.status === "concluida",
          ) && (
            <AvisoDeReembolsoEmDobro
              key={order.id}
              pedidoId={order.id}
              revisao={order.updatedAt}
            />
          )}
        <OrderFinanceCard
          order={order}
          active={active}
          devolucaoConcluida={devolucaoConcluida}
          leituraDeDevolucoes={leituraDeDevolucoes}
          onRegistrarPagamento={
            onRegistrarPagamento ? handleRegistrarPagamento : undefined
          }
          registrandoPagamento={pedidoOcupado}
        />
        {/* Devolução de PRODUTO (plano 2026-09-26, seção "Devoluções"):
            só existe para pedido entregue — e mora logo antes da devolução
            de DINHEIRO, que é outra coisa (estorno do pedido). */}
        {order.status === "delivered" && (
          <DevolucaoDoPedidoAdminCard
            key={`devolucao-do-produto-${order.id}`}
            leituraDeDevolucoes={leituraDeDevolucoes}
            onAbrirDevolucoes={onAbrirDevolucoes}
          />
        )}
        {/* T6 do plano de estorno pelo app (08/09/2026): só cobrança
            pelo site passa pelo Mercado Pago — dinheiro/cartão na
            entrega não tem estorno pelo app, e a tela nem oferece. Na
            comanda, a devolução mora logo abaixo da seção Pagamento, que
            é de quem ela trata. */}
        {temCartaoDeEstorno && (
          <EstornoCard
            key={`estorno-${order.id}`}
            order={order}
            isOffline={isOffline}
            onEstornado={onEstornado}
          />
        )}

        <OrderDeliveryCard
          storeName={storeName}
          order={order}
          isOffline={isOffline}
          copiedAddress={copiedAddress}
          mapsUrlQuery={mapsUrlQuery}
          onCopyAddress={handleCopyAddress}
          onWhatsAppDirect={handleWhatsAppDirect}
          whatsappUrl={whatsappUrl}
        />
        {/* A lojista registra a devolução do que foi pago na mão. Fica DEPOIS
            da entrega: entre ela e o pagamento, desfazia o lado a lado dos dois
            no computador. */}
        <RegistrarDevolucaoNaLoja
          key={`registrar-devolucao-${order.id}`}
          order={order}
          devolucoes={leituraDeDevolucoes.devolucoes}
          recarregarDevolucoes={leituraDeDevolucoes.recarregar}
          isOffline={isOffline}
          active={active}
          variacoes={variacoesEmDia}
        />
        <OrderItemsCard
          order={order}
          skus={skus}
          variacoes={variacoesEmDia}
          variacoesVencidas={variacoesVencidas}
          loadingSkus={loadingSkus}
          avisoDeLeitura={avisoDeLeitura}
          onTentarDeNovo={() => setTentativaSkus((n) => n + 1)}
        />

        {/* Envio em linhas simples, separadas por divisores: uma linha por
            assunto, e tocar abre/edita ali mesmo. */}
        <section
          ref={envioRef}
          // Destino do atalho "Etiqueta" (foco programático, fora do Tab).
          tabIndex={-1}
          data-testid="envio-lista"
          aria-label="Envio e anotações"
          className={cn(
            blocoDaFicha,
            "divide-y divide-admin-border",
            "scroll-mt-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60",
          )}
        >
          {/* Emissão da etiqueta de envio dentro da ficha do pedido — migrou de
              Admin > Frete (busca/seleção global) para o pedido já aberto.
              Venda de balcão (`canal === "presencial"`) não tem envio: a
              cliente leva o produto na hora, não existe etiqueta para gerar. */}
          {/* Só envio tem etiqueta. Exceção: pedido que JÁ tem código de
              rastreio (etiqueta gerada) continua mostrando o cartão. */}
          {(tipoDeEntregaDoPedido(order) === "envio" ||
            localTrackingCode !== "") && (
            <EtiquetaDoPedidoCard
              // `key={order.id}` aqui NÃO é o que impede o vazamento entre
              // pedidos — 2ª rodada da revisão Opus sobre aadbf4c corrigiu um
              // comentário anterior que dizia o contrário. O que protege é a
              // dupla checagem por `orderId` (dentro do card, via
              // `useEffect`+cleanup; e aqui embaixo, no `onTrackingAtualizado`)
              // — essa dupla checagem funciona COM ou SEM o `key`. Mantemos o
              // `key` só pelo ganho de UX: ele força o card a desmontar e
              // remontar ao trocar de pedido, então a troca já entra direto no
              // skeleton de "carregando" em vez de mostrar por um instante os
              // dados do pedido anterior antes do `useEffect` interno do card
              // zerar o estado.
              key={order.id}
              orderId={order.id}
              active={active}
              isOffline={isOffline}
              // Cancelar/concluir o pedido aqui na ficha refaz a leitura do
              // cartão: sem isto ele seguia oferecendo "Gerar etiqueta".
              status={order.status}
              paymentStatus={order.paymentStatus}
              // Etiqueta gerada em outro aparelho: o id/url novos chegam pela
              // lista ao vivo sem mexer em status nem pagamento.
              shippingLabelIdDaFicha={order.shippingLabelId}
              shippingLabelUrlDaFicha={order.shippingLabelUrl}
              trackingCodeDaFicha={localTrackingCode}
              onTrackingAtualizado={(orderIdDaResposta, codigo) => {
                // A resposta pode ser de um pedido que este componente não
                // mostra mais (card desmontado com a resposta ainda em voo, ou
                // clique antigo cuja resposta chegou depois da troca) —
                // ignora sem tocar no estado local se não bater com o pedido
                // ATUAL. Independe de o card ainda existir na árvore.
                if (orderIdDaResposta !== orderIdAtualRef.current) return;
                const tela = rastreioDaTelaRef.current;
                if (tela.editando && tela.digitado !== tela.salvo) {
                  if (codigo === tela.salvo) return;
                  if (codigo !== tela.digitado) {
                    codigoDeForaRetidoRef.current = {
                      novo: codigo,
                      referencia: tela.salvo,
                    };
                    return;
                  }
                }
                codigoDeForaRetidoRef.current = null;
                setLocalTrackingCode(codigo);
                setTrackingValue(codigo);
                onTrackingSaved?.(orderIdDaResposta, codigo);
              }}
            />
          )}
          {/* Código dos Correios só faz sentido no envio. Balcão, retirada e
              entrega local não pedem; mas código JÁ gravado nunca some. */}
          {(tipoDeEntregaDoPedido(order) === "envio" ||
            localTrackingCode !== "") && (
            <OrderLogisticsCard
              localTrackingCode={localTrackingCode}
              isEditingTracking={isEditingTracking}
              trackingValue={trackingValue}
              isSavingTracking={isSavingTracking}
              copiedTracking={copiedTracking}
              isOffline={isOffline}
              setTrackingValue={digitarRastreio}
              setIsEditingTracking={setIsEditingTracking}
              onSaveTracking={handleSaveTracking}
              onCopyTracking={handleCopyTracking}
            />
          )}
          {order.notes && (
            <div className="space-y-2 px-4 py-3.5">
              <h3 className="text-sm font-medium text-zinc-200">
                Observações do pedido
              </h3>
              <p className="whitespace-pre-line break-words text-sm leading-relaxed text-zinc-200">
                {order.notes.replace(/\(Prazo:\s*1 dias\)/g, "(Prazo: 1 dia)")}
              </p>
            </div>
          )}
          <OrderNotesCard
            localNotes={localNotes}
            isEditingNotes={isEditingNotes}
            notesValue={notesValue}
            notaDeOutroAparelho={notaDeOutroAparelho}
            isSavingNotes={isSavingNotes}
            isOffline={isOffline}
            notesStatus={notesStatus}
            abrindoEdicao={abrindoEdicao}
            onEditNotes={handleEditNotes}
            onRetry={() => setTentativaNotas((tentativa) => tentativa + 1)}
            setNotesValue={digitarNota}
            setIsEditingNotes={setIsEditingNotes}
            onSaveNotes={handleSaveNotes}
          />
        </section>
      </div>

      {/* Ctrl+P também espera a leitura das variações, sem recuperar papel incompleto. */}
      {!pedidoCancelado && !motivoDeNaoImprimir && active && (
        <OrderReceipt
          order={order}
          storeName={storeName}
          variacoes={variacoesEmDia}
          valorEstornado={order.valorEstornado}
          valorReembolsadoManual={leituraDeDevolucoes.valorReembolsadoManual}
        />
      )}

      <AlertDialog
        open={pendingAdvance !== null}
        onOpenChange={(open) => !open && setPendingAdvance(null)}
      >
        <AlertDialogContent
          className="max-w-md rounded-3xl border border-admin-border bg-zinc-950"
          onOpenAutoFocus={(event) => {
            // Na pergunta "Recebeu?" e "Finalizar?", o foco vai para a própria
            // janela (título e texto lidos), nunca para um botão: um Enter
            // distraído não grava dinheiro nem status.
            if (
              pendingAdvance?.motivo !== "recebimento" &&
              pendingAdvance?.motivo !== "finalizar"
            )
              return;
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          onCloseAutoFocus={(event) => {
            const botao = botaoDoAvancoForaDoFluxoRef.current;
            botaoDoAvancoForaDoFluxoRef.current = null;
            if (botao?.isConnected && !botao.disabled) {
              event.preventDefault();
              botao.focus();
              return;
            }
            if (
              botaoQueAvancouRef.current &&
              !botaoQueAvancouRef.current.isConnected
            ) {
              event.preventDefault();
              botaoQueAvancouRef.current = null;
              tituloDaFichaRef.current?.focus({ preventScroll: true });
            }
          }}
        >
          {pendingAdvance?.motivo === "recebimento" ? (
            <>
              {/* Task 4b — pedido de pagamento na entrega, avançando para
                  "delivered": o instante em que o dinheiro troca de mão.
                  "Recebi" grava o pagamento e SÓ DEPOIS avança (ver
                  `confirmarRecebimentoEAvancar`); "Ainda não" só avança. */}
              <AlertDialogHeader>
                <AlertDialogTitle className="text-lg font-black uppercase tracking-tight text-white">
                  Recebeu os R${" "}
                  {(order.total || 0).toLocaleString("pt-BR", {
                    minimumFractionDigits: 2,
                  })}{" "}
                  deste pedido?
                </AlertDialogTitle>
                <AlertDialogDescription className="text-xs text-zinc-400">
                  Pedido de pagamento na{" "}
                  {momentoDoPagamentoNaMao(order.retiradaNaLoja)}. Se você já
                  recebeu o dinheiro na mão, confirme abaixo — o registro fica
                  salvo no pedido.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {order.paymentMethod === "cash" && !avancoDesatualizado && (
                <AvisoDeCaixaNoRecebimento
                  key={order.id}
                  consultarCaixa={consultarSituacaoDoCaixa}
                />
              )}
              <AlertDialogFooter className="mt-4 gap-2 sm:flex-wrap">
                <AlertDialogCancel className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-white/10 hover:text-white">
                  Voltar
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={confirmPendingAdvance}
                  className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  Finalizar sem registrar recebimento
                </AlertDialogAction>
                <AlertDialogAction
                  onClick={confirmarRecebimentoEAvancar}
                  className="min-h-11 rounded-xl border-0 bg-emerald-500 px-4 py-2 text-xs font-bold text-black hover:bg-emerald-500/90"
                >
                  Recebi
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : pendingAdvance?.motivo === "finalizar" ? (
            <>
              <AlertDialogHeader className="min-w-0">
                <AlertDialogTitle className="text-lg font-bold tracking-tight text-white [overflow-wrap:anywhere]">
                  {tituloFinalizarPedido(
                    numeroDoPedido(order.id),
                    order.customer?.name,
                  )}
                </AlertDialogTitle>
                <AlertDialogDescription className="text-xs text-zinc-400">
                  {corpoFinalizarPedido(order.retiradaNaLoja, !order.userId)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="mt-4 gap-2">
                <AlertDialogCancel className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-white/10 hover:text-white">
                  Voltar
                </AlertDialogCancel>
                <AlertDialogAction
                  aria-disabled={!finalizarLiberado ? true : undefined}
                  onClick={confirmarFinalizacao}
                  className="min-h-11 rounded-xl border-0 bg-foreground px-4 py-2 text-xs font-bold text-background hover:opacity-90 aria-disabled:opacity-60"
                >
                  Sim, finalizar
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle className="text-lg font-black uppercase tracking-tight text-white">
                  {pendingAdvance?.motivo === "foraDoFluxo"
                    ? "Conferir pagamento"
                    : "Este pedido não está com o pagamento confirmado"}
                </AlertDialogTitle>
                <AlertDialogDescription className="text-xs text-zinc-400">
                  {pendingAdvance?.motivo === "foraDoFluxo"
                    ? "Este pedido está marcado como pago fora do fluxo. Confirme que o pagamento foi conferido antes de avançar."
                    : order.paymentStatus === "estornado"
                      ? "O pagamento deste pedido foi estornado. Se avançar, o pedido segue sem esse pagamento. Depois de finalizado, não dá mais para cancelar e devolver ao estoque."
                      : `${order.paymentStatus === "aguardando" ? "O pagamento ainda não foi confirmado. Não despache até aparecer “Pago”." : "O dinheiro deste pedido não entrou."} Se você avançar, a mercadoria caminha para sair mesmo assim — e, depois de finalizado, não dá mais para cancelar e devolver ao estoque. Se a cliente pagou na loja, feche este aviso, cancele o pedido (botão Cancelar pedido) e registre a venda em Vender.`}
                  {pendingAdvance?.motivo === "naoPago" &&
                    aguardaPixOnline(order) &&
                    ` ${AVISO_DE_RESERVA_AO_AVANCAR_PIX}`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="mt-4 gap-2">
                <AlertDialogCancel className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-white/10 hover:text-white">
                  Voltar
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={confirmPendingAdvance}
                  className="min-h-11 rounded-xl border-0 bg-foreground px-4 py-2 text-xs font-bold text-background hover:opacity-90"
                >
                  {pendingAdvance?.motivo === "foraDoFluxo"
                    ? "Avançar mesmo assim"
                    : "Avançar sem pagamento confirmado"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
      {dialogo}
    </div>
  );
});
