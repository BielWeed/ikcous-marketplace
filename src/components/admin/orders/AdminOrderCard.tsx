import { LazyImage } from "@/components/LazyImage";
import { AvisoDeDesistencia } from "@/components/admin/orders/AvisoDeDesistencia";
import {
  AvisoDeCaixaNoRecebimento,
  PerguntaDoRecebimento,
} from "@/components/admin/orders/ConfirmarRecebimento";
import { DesfazerRecebimento } from "@/components/admin/orders/DesfazerRecebimento";
import {
  OrderStatusBadge,
  PaymentStatusBadge,
  rotuloDoStatus,
} from "@/components/admin/orders/OrderStatusBadge";
import {
  AVISO_DE_RESERVA_AO_AVANCAR_PIX,
  aguardaPixOnline,
  avisoDePixVencido,
} from "@/components/admin/orders/aviso-de-pix-vencido";
import { avisoDeRastreio } from "@/components/admin/orders/aviso-de-rastreio";
import { podeRegistrarPagamento } from "@/components/admin/orders/podeRegistrarPagamento";
import {
  corpoFinalizarPedido,
  tituloFinalizarPedido,
} from "@/components/admin/orders/texto-de-finalizar-pedido";
import { AnularVendaDoBalcao } from "@/components/admin/pdv/AnularVendaDoBalcao";
import { AlcaDaFolha } from "@/components/admin/primitivos/AlcaDaFolha";
import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AVISO_DA_LISTA_QUE_MUDOU,
  useAcabouDeMexer,
} from "@/hooks/useAcabouDeMexer";
import { useAgoraDoPainel } from "@/hooks/useAgoraDoPainel";
import type { ResultadoDaAnulacao } from "@/hooks/useAnularVendaDoBalcao";
import {
  toqueAtravessouJanela,
  useAvisarQueFechou,
  useCarenciaDeToque,
} from "@/hooks/useCarenciaDeToque";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  DEPOIS_DO_DIA_COM_CLIENTE,
  DEPOIS_DO_DIA_SEM_CLIENTE,
  FRASE_ANULAR_SO_NO_MESMO_DIA,
  anulacaoDoBalcaoPassouDoDia,
  podeAnularVendaDoBalcao,
} from "@/lib/anulacao-do-balcao";
import { anoNoFusoDaLoja, dataNoFusoDaLoja } from "@/lib/data-da-loja";
import type { DesistenciaNoPedido } from "@/lib/desistencias-do-painel";
import { podeRegistrarDevolucaoNaLoja } from "@/lib/devolucao-na-loja";
import {
  momentoDoPagamentoNaMao,
  pedidoSemValorAPagar,
} from "@/lib/forma-de-pagamento";
import { horarioRelativo } from "@/lib/horario-relativo";
import {
  fraseDeEsperaDoPedido,
  idadeDoPedidoPendente,
} from "@/lib/idade-do-pedido-pendente";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { rotuloDaFormaDePagamento } from "@/lib/pedidos-csv";
import { chaveDoRotuloDaVariacao } from "@/lib/rotulo-da-variacao";
import { textoCancelamentoDoPainel } from "@/lib/texto-cancelamento-do-painel";
import { tipoDeEntregaDoPedido } from "@/lib/tipo-de-entrega-do-pedido";
import { classeDoTexto } from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import {
  prazoParaAceitarConta,
  prazoParaAceitarVisitante,
  tempoSegurandoEstoque,
} from "@/lib/vagas-de-visitante";
import { linkWhatsappDoCliente } from "@/lib/whatsapp-do-cliente";
import type { Order, OrderStatus } from "@/types";
import type { SituacaoDoCaixa } from "@/types/financeiro";
import {
  Check,
  ChevronRight,
  CircleDollarSign,
  LockKeyhole,
  MoreHorizontal,
  Package,
  Store,
  TriangleAlert,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import { type MouseEvent, memo, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

interface AdminOrderCardProps {
  readonly order: Order;
  readonly active?: boolean;
  readonly viewMode: "detailed" | "compact";
  readonly onSelect: (order: Order) => void;
  readonly onWhatsApp: (order: Order) => void;
  readonly changeType?: "INSERT" | "UPDATE";
  readonly onRegistrarPagamento: (orderId: string, recebido: boolean) => void;
  readonly consultarCaixa?: () => Promise<SituacaoDoCaixa>;
  readonly registrandoPagamento: boolean;
  readonly onStatusChange?: (
    orderId: string,
    status: OrderStatus,
    statusEsperado?: OrderStatus,
    /** Só no cancelamento: o `payment_status` que o cartão mostrava ao abrir
     *  a confirmação. A edge recusa se o gravado já é outro (webhook). */
    pagamentoEsperado?: string,
  ) => Promise<void>;
  /** A mesma gravação da ficha: deve rejeitar para impedir o avanço se falhar. */
  readonly onReceberAntesDeAvancar?: (
    orderId: string,
    recebido: boolean,
  ) => Promise<unknown>;
  readonly onAnularVenda?: (
    orderId: string,
    motivo: string,
  ) => Promise<ResultadoDaAnulacao>;
  readonly isOffline?: boolean;
  readonly destaquePrimario?: boolean;
  /** Cor/tamanho por linha da compra, lidos pela tela para a lista inteira
   *  (`useRotulosDasVariacoes`): o cartão não consulta o catálogo sozinho. */
  readonly rotulosDasVariacoes?: Readonly<Record<string, string>>;
  /**
   * A janela de ação deste cartão abriu (`true`) ou fechou (`false`). A tela
   * usa isso para o pedido novo não empurrar o cartão para fora da página
   * enquanto a janela está aberta (ela é estado do cartão e sumiria com ele).
   */
  readonly onJanelaDeAcaoAberta?: (orderId: string, aberta: boolean) => void;
  /** Desistência localizada neste pedido (a conferir ou já conferida). */
  readonly desistencia?: DesistenciaNoPedido;
  readonly onAbrirDesistencia?: (desistencia: DesistenciaNoPedido) => void;
}

// "Anular venda" só existe para venda do balcão: para pedido online entregue a
// frase mandaria para uma ação que nunca estará disponível. "Registrar
// devolução" só é citado quando o botão existe na ficha.
function motivoDeNaoCancelarEntregue(order: Order): string {
  if (order.canal !== "presencial") return "Pedido finalizado não se cancela.";
  const registraNaFicha = podeRegistrarDevolucaoNaLoja({
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    gatewayPaymentId: order.gatewayPaymentId,
  });
  return registraNaFicha
    ? "Venda finalizada: no mesmo dia, use Anular venda. Depois, se a peça voltou, abra a ficha e toque em Registrar devolução."
    : "Venda finalizada: use Anular venda quando disponível.";
}

const FOCO =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300";
// A cor do texto fica FORA da base: o tema remapeia `.text-zinc-100` e esse remapeado
// ganharia do texto escuro do dourado, que o botão principal não pode herdar.
const BASE_DO_BOTAO = `relative z-10 flex min-h-11 items-center justify-center gap-2 whitespace-normal rounded-2xl border border-solid border-admin-border bg-admin-raised px-3 py-2 text-sm font-semibold hover:bg-admin-hover disabled:cursor-not-allowed disabled:text-zinc-400 ${FOCO}`;
const SECUNDARIO = `${BASE_DO_BOTAO} text-zinc-100`;
const PRINCIPAL = `${BASE_DO_BOTAO} min-h-14 border-[#F6D365]/50 bg-gradient-to-b from-[#F6D365] to-[#E4AD18] text-[#211A05] hover:brightness-105`;
const PERIGO = `${SECUNDARIO} border-red-300/15 bg-red-400/10 text-red-300 hover:bg-red-400/20`;
const ETAPAS: readonly OrderStatus[] = [
  "pending",
  "processing",
  "shipping",
  "delivered",
];
const TRAVA_CONFIRMAR_FINALIZAR_MS = 500;
const PAGAMENTOS_RECEBIDOS = new Set<Order["paymentStatus"]>([
  "pago_apos_expirar",
  "pago",
  "recebido_na_entrega",
]);

/** Menu e confirmações são apresentação: as escritas continuam nos callbacks da tela. */
export const AdminOrderCard = memo(function AdminOrderCard({
  order,
  active = true,
  viewMode,
  onSelect,
  onWhatsApp,
  changeType,
  onRegistrarPagamento,
  consultarCaixa,
  registrandoPagamento,
  onStatusChange,
  onReceberAntesDeAvancar,
  onAnularVenda,
  isOffline = false,
  destaquePrimario = false,
  rotulosDasVariacoes,
  onJanelaDeAcaoAberta,
  desistencia,
  onAbrirDesistencia,
}: AdminOrderCardProps) {
  const [painel, setPainel] = useState<
    | "acoes"
    | "cancelar"
    | "receber"
    | "avancar"
    | "entregar"
    | "finalizar"
    | null
  >(null);
  // O Voltar do aparelho fecha só a pergunta de dinheiro/cancelar e a lista de
  // Pedidos fica. O menu "Ações do pedido" fica de fora: "Ver detalhes" navega
  // para a ficha de dentro dele, e a entrada de histórico da janela sobraria
  // atrás da ficha (histórico [lista, folha, ficha]: o Voltar da ficha cairia
  // na entrada da folha e o seguinte não faria nada visível — o roteador só faz
  // replaceState para carrinho -> address-form, não para admin-orders).
  useVoltarFechaAFolha(painel !== null && painel !== "acoes", () =>
    setPainel(null),
  );
  const janelaAberta = painel !== null;
  useAvisarQueFechou(janelaAberta);
  useEffect(() => {
    if (!janelaAberta || !onJanelaDeAcaoAberta) return;
    onJanelaDeAcaoAberta(order.id, true);
    return () => onJanelaDeAcaoAberta(order.id, false);
  }, [janelaAberta, onJanelaDeAcaoAberta, order.id]);
  const [processando, setProcessando] = useState(false);
  const [finalizarLiberado, setFinalizarLiberado] = useState(false);
  const finalizarAbertoEmRef = useRef(0);
  const [destinoConfirmado, setDestinoConfirmado] = useState<{
    status: OrderStatus;
    statusOrigem: OrderStatus;
    pagamentoOrigem: Order["paymentStatus"];
    receberAntes?: boolean;
  }>();
  const [cancelamentoFoto, setCancelamentoFoto] = useState<{
    status: OrderStatus;
    /** O pagamento que o cartão mostrava ao abrir a janela (`null` = sem). */
    pagamento: Order["paymentStatus"];
    chave: string;
  }>();
  const chaveDoTextoDeCancelar = JSON.stringify([
    order.id,
    order.status,
    order.paymentStatus,
    order.cancelledAfterShipping,
    order.returnedToSellerAt,
    order.valorEstornado,
    order.shippingLabelId,
    order.retiradaNaLoja,
  ]);
  const [anulando, setAnulando] = useState(false);
  const [anulada, setAnulada] = useState(false);
  const emVoo = useRef(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const botaoQueAbriuRef = useRef<HTMLButtonElement>(null);
  const cartaoRef = useRef<HTMLElement>(null);
  const acabouDeMexer = useAcabouDeMexer(cartaoRef);
  // Os botões que confirmam trocam no lugar dentro da mesma janela.
  const toqueCedoNaJanela = useCarenciaDeToque(painel);
  const grande = viewMode === "detailed";
  const itens = order.items ?? [];
  const unidades = itens.reduce((soma, item) => soma + (item.quantity || 1), 0);
  const nome = order.customer?.name || "Cliente";
  const numero = numeroDoPedido(order.id);
  const agora = useAgoraDoPainel();
  const agoraData = new Date(agora);
  const anoAtual = anoNoFusoDaLoja(agoraData);
  const tempo = horarioRelativo(order.createdAt, agoraData);
  const tempoDeEstoque = tempoSegurandoEstoque(order, agora);
  // Visitante (72 h) ou conta (7 dias): no máximo um dos dois vale.
  const prazoDeAceite =
    prazoParaAceitarVisitante(order) ?? prazoParaAceitarConta(order);
  const formatarNoCartao = (iso: string): string | null => {
    const data = new Date(iso);
    if (Number.isNaN(data.getTime())) return null;
    const outroAno = anoNoFusoDaLoja(data) !== anoAtual;
    return dataNoFusoDaLoja(data, {
      // Mesmo calendário de Brasília da ficha e do filtro da lista.
      day: "2-digit",
      month: "2-digit",
      ...(outroAno ? { year: "2-digit" } : {}),
      hour: "2-digit",
      minute: "2-digit",
    });
  };
  const criadoEm = formatarNoCartao(order.createdAt);
  const recebidoEm = order.pagamentoRecebidoEm
    ? formatarNoCartao(order.pagamentoRecebidoEm)
    : null;
  const total = (order.total || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
  });
  const forma = rotuloDaFormaDePagamento(order);
  const linkWhatsapp = linkWhatsappDoCliente(order.customer?.whatsapp);
  const registra = podeRegistrarPagamento(order);
  const faltaReceber = registra && !order.pagamentoRecebidoEm;
  const podeCancelar =
    order.status !== "cancelled" && order.status !== "delivered";
  const proximo =
    order.status === "cancelled"
      ? undefined
      : ETAPAS[ETAPAS.indexOf(order.status) + 1];
  // Mesmos três valores da confirmação da ficha. Expirado não acrescenta regra nova.
  const pagamentoNaoConfirmado = [
    "aguardando",
    "recusado",
    "estornado",
  ].includes(order.paymentStatus ?? "");
  const avisoDeEspera = fraseDeEsperaDoPedido(
    idadeDoPedidoPendente(order.createdAt, order.status, agora),
  );
  const bloqueado = isOffline || processando || registrandoPagamento;
  const nomeDoItem = (nome: string | null | undefined) =>
    nome?.trim() || "Produto";
  const variacaoDoItem = (item: Order["items"][number]) =>
    rotulosDasVariacoes?.[chaveDoRotuloDaVariacao(item)];
  const primeiroItem = nomeDoItem(itens[0]?.name);
  const variacaoDoPrimeiro = itens[0] && variacaoDoItem(itens[0]);
  const primeiroNoResumo = variacaoDoPrimeiro
    ? `${primeiroItem} (${variacaoDoPrimeiro})`
    : primeiroItem;
  const sufixoDosItens = itens.length === 2 ? "item" : "itens";
  const resumo =
    itens.length === 0
      ? "Pedido vazio"
      : itens.length === 1
        ? primeiroNoResumo
        : `${primeiroNoResumo} + ${itens.length - 1} ${sufixoDosItens}`;
  const canceladoComPagamento =
    order.status === "cancelled" &&
    PAGAMENTOS_RECEBIDOS.has(order.paymentStatus) &&
    !pedidoSemValorAPagar(order);
  const canceladoSemPagamento =
    order.status === "cancelled" && !canceladoComPagamento;
  // Pagamento online devolve-se pela ficha (estorno); o recebido na entrega ou
  // no balcão não tem devolução pelo app: a lojista combina com o cliente.
  const aviso = canceladoComPagamento
    ? order.paymentMethod === "online"
      ? "Pago e cancelado — devolva o valor pela ficha."
      : "Pago e cancelado — combine a devolução do valor com o cliente."
    : order.status === "cancelled"
      ? "Pedido cancelado"
      : order.paymentStatus === "pago_apos_expirar"
        ? "Pago fora do fluxo — precisa de atenção. Confira o pagamento na ficha antes de avançar."
        : order.paymentStatus === "recusado"
          ? "Pagamento recusado · pedido aberto"
          : order.paymentStatus === "estornado"
            ? order.status === "delivered"
              ? "Pagamento estornado · pedido finalizado"
              : "Pagamento estornado · pedido aberto"
            : order.paymentStatus === "expirado"
              ? "Pagamento expirado · pagamento não recebido"
              : (avisoDePixVencido(order, agora) ?? avisoDeEspera);

  const avancoDesatualizado =
    (painel === "avancar" || painel === "entregar" || painel === "finalizar") &&
    destinoConfirmado !== undefined &&
    (destinoConfirmado.statusOrigem !== order.status ||
      destinoConfirmado.pagamentoOrigem !== order.paymentStatus);

  useEffect(() => {
    if (painel !== "finalizar") {
      setFinalizarLiberado(false);
      return;
    }
    const timer = setTimeout(() => {
      setFinalizarLiberado(true);
    }, TRAVA_CONFIRMAR_FINALIZAR_MS);
    return () => clearTimeout(timer);
  }, [painel]);

  useEffect(() => {
    if (avancoDesatualizado) {
      setPainel(null);
      toast.warning("O pedido mudou de situação. Confira antes de avançar.");
    }
  }, [avancoDesatualizado]);

  useEffect(() => {
    if (
      painel === "cancelar" &&
      cancelamentoFoto &&
      cancelamentoFoto.chave !== chaveDoTextoDeCancelar
    ) {
      setPainel(null);
      toast.warning("O pedido mudou de situação. Confira antes de cancelar.");
    }
  }, [painel, cancelamentoFoto, chaveDoTextoDeCancelar]);

  function abrirCancelamento() {
    if (bloqueado || emVoo.current) return;
    setCancelamentoFoto({
      status: order.status,
      pagamento: order.paymentStatus,
      chave: chaveDoTextoDeCancelar,
    });
    setPainel("cancelar");
  }

  function confirmarCancelamento() {
    if (!cancelamentoFoto) return;
    // Mesmo antes de o efeito fechar a janela, não confirma outra pergunta.
    if (cancelamentoFoto.chave !== chaveDoTextoDeCancelar) {
      setPainel(null);
      toast.warning("O pedido mudou de situação. Confira antes de cancelar.");
      return;
    }
    void executar(
      "cancelled",
      false,
      cancelamentoFoto.status,
      cancelamentoFoto.pagamento ?? undefined,
    );
  }

  async function executar(
    status?: OrderStatus,
    receber = false,
    statusEsperado = order.status,
    pagamentoEsperado?: string,
  ) {
    if (bloqueado || emVoo.current) return;
    if (status === "cancelled" && !podeCancelar) return;
    if (receber && !registra) return;
    emVoo.current = true;
    setProcessando(true);
    botaoQueAbriuRef.current = null;
    setPainel(null);
    try {
      // Mesma ordem da ficha: dinheiro primeiro; se rejeitar, não muda o status.
      if (receber && status) {
        if (!onReceberAntesDeAvancar) return;
        await onReceberAntesDeAvancar(order.id, true);
      } else if (receber) {
        await onRegistrarPagamento(order.id, true);
      }
      if (status) {
        // O 4º argumento só existe quando há pagamento fotografado (só o
        // cancelamento o passa): o avanço segue com as três de sempre.
        await (pagamentoEsperado
          ? onStatusChange?.(
              order.id,
              status,
              statusEsperado,
              pagamentoEsperado,
            )
          : onStatusChange?.(order.id, status, statusEsperado));
      }
    } catch {
      // O hook já traduziu e mostrou o erro. Não duplicar aviso.
    } finally {
      emVoo.current = false;
      setProcessando(false);
    }
  }

  async function desfazerRecebimento() {
    if (bloqueado || emVoo.current) return;
    emVoo.current = true;
    setProcessando(true);
    try {
      await onRegistrarPagamento(order.id, false);
    } catch {
      // O hook já traduziu e mostrou o erro. Não duplicar aviso.
    } finally {
      emVoo.current = false;
      setProcessando(false);
    }
  }

  function confirmarAvanco(receber: boolean) {
    if (!destinoConfirmado) return;
    if (avancoDesatualizado) {
      setPainel(null);
      return;
    }
    void executar(
      destinoConfirmado.status,
      receber,
      destinoConfirmado.statusOrigem,
    );
  }

  /**
   * Pedido novo entra no topo em tempo real e a lista desce sob o dedo: o
   * toque que mirava um pedido cai em outro. Botão de 1 toque que avisa a
   * cliente recusa o toque se o cartão mudou de lugar há pouco
   * (`useAcabouDeMexer`). `detail` 0 é teclado ou leitor de tela: agem no
   * botão em foco, que não troca de pedido quando a lista se mexe.
   */
  function toqueEmCartaoQueMexeu(evento: MouseEvent) {
    if (evento.detail === 0 || !acabouDeMexer()) return false;
    toast.warning(AVISO_DA_LISTA_QUE_MUDOU, { id: AVISO_DA_LISTA_QUE_MUDOU });
    return true;
  }

  function abrirFinalizacao(receberAntes: boolean) {
    finalizarAbertoEmRef.current = Date.now();
    setFinalizarLiberado(false);
    setDestinoConfirmado({
      status: "delivered",
      statusOrigem: order.status,
      pagamentoOrigem: order.paymentStatus,
      receberAntes,
    });
    setPainel("finalizar");
  }

  function confirmarFinalizacao() {
    if (
      !finalizarLiberado &&
      Date.now() - finalizarAbertoEmRef.current < TRAVA_CONFIRMAR_FINALIZAR_MS
    ) {
      return;
    }
    confirmarAvanco(Boolean(destinoConfirmado?.receberAntes));
  }

  function avancar() {
    if (!proximo || bloqueado || emVoo.current) return;
    setDestinoConfirmado({
      status: proximo,
      statusOrigem: order.status,
      pagamentoOrigem: order.paymentStatus,
    });
    if (pagamentoNaoConfirmado) {
      setPainel("avancar");
      return;
    }
    if (proximo === "delivered" && faltaReceber && onReceberAntesDeAvancar) {
      if (pedidoSemValorAPagar(order)) {
        abrirFinalizacao(true);
        return;
      }
      setPainel("entregar");
      return;
    }
    if (proximo === "delivered") {
      abrirFinalizacao(false);
      return;
    }
    void executar(proximo);
  }

  async function anularComMotivo(motivo: string) {
    if (!onAnularVenda) throw new Error("Anulação indisponível.");
    setAnulando(true);
    try {
      const resultado = await onAnularVenda(order.id, motivo);
      setAnulada(true);
      return resultado;
    } finally {
      setAnulando(false);
    }
  }

  const semValorAPagar = pedidoSemValorAPagar(order);
  const acaoPrincipal =
    faltaReceber && !semValorAPagar && !pagamentoNaoConfirmado;

  useEffect(() => {
    if (painel === "receber" && semValorAPagar) setPainel(null);
  }, [painel, semValorAPagar]);
  const pagoForaDoFluxo = order.paymentStatus === "pago_apos_expirar";
  const mensagemDeRastreio =
    proximo === "shipping" &&
    onStatusChange &&
    !pagoForaDoFluxo &&
    tipoDeEntregaDoPedido(order) === "envio"
      ? avisoDeRastreio(order.trackingCode)
      : "";
  const estiloPrincipal =
    destaquePrimario &&
    !pagamentoNaoConfirmado &&
    order.paymentStatus !== "pago_apos_expirar"
      ? PRINCIPAL
      : `${SECUNDARIO} min-h-14`;
  // Durante a saída da folha o painel já é null: sem lembrar o último, o conteúdo
  // sumia na hora e a janela encolhia ANTES de descer (medido no Chromium).
  const ultimoPainel = useRef(painel);
  if (painel !== null) ultimoPainel.current = painel;
  const painelExibido = painel ?? ultimoPainel.current;
  const mostraAnulacao = painelExibido === "acoes" && Boolean(onAnularVenda);
  useDiaDeSaoPaulo(
    painel === "acoes" && mostraAnulacao && order.canal === "presencial",
  );
  const dataDaAnulacao = mostraAnulacao ? new Date() : null;
  const podeAnular =
    dataDaAnulacao !== null && podeAnularVendaDoBalcao(order, dataDaAnulacao);
  const prazoEncerrado =
    dataDaAnulacao !== null &&
    anulacaoDoBalcaoPassouDoDia(order, dataDaAnulacao);
  const abrirFicha = () => onSelect(order);
  // Fechar de qualquer caminho (X, véu, Esc, alça): fica parado enquanto grava.
  const fecharPainel = () => {
    if (!emVoo.current && !anulando) setPainel(null);
  };
  const titulo =
    painelExibido === "acoes"
      ? "Ações do pedido"
      : painelExibido === "cancelar"
        ? "Cancelar pedido"
        : painelExibido === "avancar"
          ? "Avançar sem pagamento confirmado"
          : painelExibido === "finalizar"
            ? "Finalizar pedido"
            : "Confirmar recebimento";
  const textoCancelamento = textoCancelamentoDoPainel({
    status: order.status,
    payment_status: order.paymentStatus,
    cancelledAfterShipping: order.cancelledAfterShipping,
    returnedToSellerAt: order.returnedToSellerAt,
    valorEstornado: order.valorEstornado,
    shipping_label_id: order.shippingLabelId,
    retiradaNaLoja: order.retiradaNaLoja,
    clienteSemConta: !order.userId,
  });

  return (
    <article
      ref={cartaoRef}
      data-testid="pedido-card"
      className={cn(
        "relative flex h-full min-w-0 flex-col break-words rounded-[24px] border bg-admin-surface p-3 text-zinc-100",
        !grande && "pedido-linha",
        changeType
          ? "border-sky-300/60 ring-1 ring-sky-300/30"
          : "border-admin-border",
      )}
    >
      <div className="pedido-linha-cabecalho flex items-start justify-between gap-2">
        <div className="pedido-linha-identificador min-w-0 flex-1">
          <div className="pedido-linha-status flex flex-wrap items-center gap-1.5">
            <OrderStatusBadge
              status={order.status}
              retiradaNaLoja={order.retiradaNaLoja}
              tamanho="cartao"
              className="pedido-linha-selo-status"
            />
            {order.canal === "presencial" && (
              <span
                data-testid="selo-canal"
                className={`flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold ${classeDoTexto("info")}`}
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-current"
                />
                Balcão
              </span>
            )}
            {/* Sem conta não há aviso automático de status: o canal é o
                WhatsApp. A venda do balcão também não tem conta, mas ali não
                há aviso a dar. */}
            {!order.userId && order.canal !== "presencial" && (
              <span
                data-testid="selo-sem-conta"
                className={`flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold ${classeDoTexto("neutro")}`}
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-current"
                />
                sem conta
              </span>
            )}
          </div>
          <p className="pedido-linha-numero mt-1 text-xs tabular-nums text-zinc-400">
            <span className="pedido-linha-codigo">#{numero}</span>
            {criadoEm && (
              <>
                <span className="pedido-linha-separador"> · </span>
                <span className="pedido-linha-data">{criadoEm}</span>
              </>
            )}
          </p>
        </div>
        <span
          className="pedido-linha-tempo min-w-0 pt-1 text-right text-[11px] text-zinc-400"
          data-data-repetida={
            !changeType && criadoEm?.startsWith(`${tempo},`) ? "" : undefined
          }
        >
          {tempo}
          {changeType === "INSERT"
            ? " · novo"
            : changeType === "UPDATE"
              ? " · atualizado"
              : ""}
        </span>
        <button
          ref={menuRef}
          type="button"
          aria-label={`Ações do pedido #${numero}`}
          onClick={() => setPainel("acoes")}
          className={`${SECUNDARIO} pedido-linha-menu size-11 shrink-0 p-0`}
        >
          <MoreHorizontal aria-hidden="true" className="size-5" />
        </button>
      </div>
      <button
        type="button"
        // O id deixa a lista devolver o foco a ESTE cartão (volta da ficha)
        // ou achar o vizinho quando ele sai da lista.
        data-abrir-pedido={order.id}
        aria-label={`Ver detalhes do pedido #${numero}`}
        onClick={abrirFicha}
        className={`pedido-linha-cliente my-1 flex min-h-11 w-full items-center gap-2.5 rounded-xl py-1 text-left after:absolute after:inset-0 after:rounded-[24px] after:content-[''] ${FOCO}`}
      >
        {itens[0]?.image ? (
          <LazyImage
            src={itens[0].image}
            alt={primeiroItem}
            sizes="44px"
            className="size-11 shrink-0 rounded-2xl border border-admin-border object-cover"
          />
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-indigo-300/20 bg-indigo-300/10 text-indigo-300">
            <Package aria-hidden="true" className="size-6" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <h4 className="break-words text-base font-bold leading-snug text-white">
            {nome}
          </h4>
          {!grande && (
            <span className="block break-words text-sm leading-snug text-zinc-300">
              {resumo}
            </span>
          )}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-5 shrink-0 text-zinc-400"
        />
      </button>
      {grande && itens.length > 0 && (
        <ul className="mb-2 space-y-1.5 rounded-2xl border border-admin-border bg-admin-raised p-3 text-sm text-zinc-200">
          {itens.slice(0, 3).map((item, i) => (
            <li
              key={`${item.productId}-${item.variantId ?? ""}-${i}`}
              className="flex items-start gap-2"
            >
              <span className="shrink-0 font-semibold">
                {item.quantity || 1}×
              </span>
              <span className="min-w-0 break-words">
                {nomeDoItem(item.name)}
                {variacaoDoItem(item) && (
                  <span
                    data-testid="variacao-do-item"
                    className="block text-xs font-medium"
                  >
                    {variacaoDoItem(item)}
                  </span>
                )}
              </span>
            </li>
          ))}
          {itens.length > 3 && (
            <li className="text-xs text-zinc-400">e mais {itens.length - 3}</li>
          )}
        </ul>
      )}
      <div className="pedido-linha-valores mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="pedido-linha-total text-[22px] font-bold tabular-nums leading-tight text-white">
          R$ {total}{" "}
          <span className="text-xs font-normal text-zinc-400">
            {unidades} un.
          </span>
        </p>
        <div className="pedido-linha-pagamento flex max-w-full flex-wrap items-center gap-x-1 text-xs text-zinc-300">
          <span className="pedido-linha-forma">
            {forma}
            <span className="pedido-linha-separador"> ·</span>
          </span>
          <PaymentStatusBadge
            paymentStatus={order.paymentStatus}
            orderStatus={order.status}
            canal={order.canal}
            retiradaNaLoja={order.retiradaNaLoja}
            tamanho="cartao"
            compact={!grande}
          />
        </div>
      </div>
      {desistencia && (
        <AvisoDeDesistencia
          desistencia={desistencia}
          status={order.status}
          onAbrir={onAbrirDesistencia}
          className="mb-2"
        />
      )}
      {prazoDeAceite && (
        <p className="mb-2 text-xs text-zinc-300">
          Aceite até {prazoDeAceite}, ou o pedido é cancelado e as peças voltam
          para a loja.
        </p>
      )}
      {tempoDeEstoque && (
        <p className="mb-2 text-xs text-zinc-300">
          segurando estoque há {tempoDeEstoque}
        </p>
      )}
      {aviso && (
        <p
          className={cn(
            "pedido-linha-aviso mb-2 flex items-start gap-1.5 rounded-xl p-2 text-xs leading-relaxed",
            canceladoSemPagamento
              ? classeDoTexto("negativo")
              : classeDoTexto("atencao"),
          )}
        >
          {canceladoSemPagamento ? (
            <XCircle aria-hidden="true" className="size-4 shrink-0" />
          ) : (
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          )}
          <span>{aviso}</span>
        </p>
      )}
      {registra && order.pagamentoRecebidoEm && (
        <div className="pedido-linha-recebimento mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>{recebidoEm ? `Recebido em ${recebidoEm}` : "Recebido"}</span>
          <DesfazerRecebimento
            key={order.id}
            order={order}
            active={active}
            aoDesfazer={() => void desfazerRecebimento()}
            disabled={bloqueado}
            className={SECUNDARIO}
          />
        </div>
      )}
      {isOffline && (
        <p
          role="status"
          className={`mb-2 flex items-start gap-2 rounded-xl p-2 text-xs ${classeDoTexto("negativo")}`}
        >
          <WifiOff aria-hidden="true" className="size-4 shrink-0" />
          <span>
            Sem internet agora. Avançar, cancelar e editar ficam indisponíveis
            até a conexão voltar.
          </span>
        </p>
      )}
      <div className="pedido-linha-acoes mt-auto flex items-stretch gap-2">
        <button
          type="button"
          title="WhatsApp"
          aria-label={
            linkWhatsapp
              ? "Chamar o cliente no WhatsApp"
              : "WhatsApp indisponível: sem telefone válido"
          }
          disabled={!linkWhatsapp || isOffline}
          onClick={(evento) => {
            if (toqueEmCartaoQueMexeu(evento)) return;
            onWhatsApp(order);
          }}
          className={`${SECUNDARIO} min-h-14 w-11 shrink-0 border-emerald-300/15 bg-emerald-400/10 p-0 text-emerald-300`}
        >
          <IconeWhatsapp aria-hidden="true" className="size-5" />
        </button>
        {acaoPrincipal ? (
          <button
            key="receber"
            type="button"
            disabled={bloqueado}
            onClick={(evento) => {
              botaoQueAbriuRef.current = evento.currentTarget;
              setPainel("receber");
            }}
            className={`${estiloPrincipal} flex-1`}
          >
            {registrandoPagamento || processando
              ? "Registrando..."
              : "Marcar como recebido"}
          </button>
        ) : proximo && onStatusChange && !pagoForaDoFluxo ? (
          <button
            key="avancar"
            type="button"
            // Gravando é passageiro: `aria-disabled` mantém o foco no botão
            // (com `disabled` o Chrome o joga no <body>); o clique repetido
            // para na guarda de `avancar`. Sem internet continua `disabled`.
            disabled={isOffline}
            aria-disabled={bloqueado && !isOffline ? true : undefined}
            onClick={(evento) => {
              if (toqueEmCartaoQueMexeu(evento)) return;
              if (toqueAtravessouJanela(evento)) return;
              botaoQueAbriuRef.current = evento.currentTarget;
              avancar();
            }}
            className={`${estiloPrincipal} flex-1 aria-disabled:cursor-not-allowed aria-disabled:text-zinc-400`}
          >
            {processando
              ? "Processando..."
              : pagamentoNaoConfirmado
                ? "Avançar sem pagamento confirmado"
                : `Avançar → ${rotuloDoStatus(proximo, order.retiradaNaLoja)}`}
          </button>
        ) : (
          <button
            type="button"
            onClick={abrirFicha}
            className={`${SECUNDARIO} min-h-14 flex-1`}
          >
            Ver detalhes
          </button>
        )}
      </div>
      {mensagemDeRastreio && (
        <p className="mt-2 text-xs text-zinc-400">{mensagemDeRastreio}</p>
      )}
      {(pagamentoNaoConfirmado ||
        order.paymentStatus === "pago_apos_expirar") &&
        podeCancelar &&
        onStatusChange && (
          <button
            type="button"
            disabled={bloqueado}
            onClick={(evento) => {
              botaoQueAbriuRef.current = evento.currentTarget;
              abrirCancelamento();
            }}
            className={`${PERIGO} pedido-linha-cancelar mt-2 w-full`}
          >
            <XCircle aria-hidden="true" className="size-4" />
            Cancelar pedido
          </button>
        )}
      {!linkWhatsapp && (
        <p className="mt-2 text-xs text-zinc-400">
          WhatsApp indisponível. Este cliente não tem telefone válido. A ficha e
          as outras ações continuam disponíveis.
        </p>
      )}

      <Dialog
        open={janelaAberta}
        onOpenChange={(aberto) => {
          if (!aberto) fecharPainel();
        }}
      >
        <DialogContent
          showCloseButton={false}
          onCloseAutoFocus={(evento) => {
            evento.preventDefault();
            const botao = botaoQueAbriuRef.current;
            botaoQueAbriuRef.current = null;
            if (botao?.isConnected && !botao.disabled) {
              botao.focus();
            } else {
              menuRef.current?.focus();
            }
          }}
          className="fixed bottom-0 left-1/2 top-auto z-[80] max-h-[90dvh] w-full max-w-full -translate-x-1/2 translate-y-0 gap-5 overflow-y-auto rounded-b-none rounded-t-[28px] border-admin-border-strong bg-admin-raised p-5 pb-[max(20px,env(safe-area-inset-bottom))] text-zinc-100 data-[state=closed]:duration-200 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 data-[state=closed]:slide-out-to-bottom data-[state=closed]:slide-out-to-left-1/2 data-[state=open]:slide-in-from-bottom data-[state=open]:slide-in-from-left-1/2 data-[state=open]:[animation-duration:250ms] sm:bottom-auto sm:top-1/2 sm:max-w-lg sm:-translate-y-1/2 sm:rounded-[28px] sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-95 sm:data-[state=closed]:slide-out-to-top-1/2 sm:data-[state=open]:slide-in-from-top-1/2"
        >
          <AlcaDaFolha aoFechar={fecharPainel} className="-mb-4 sm:hidden" />
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="text-xl font-bold">{titulo}</DialogTitle>
            <button
              type="button"
              aria-label="Fechar ações do pedido"
              disabled={anulando}
              onClick={() => setPainel(null)}
              className={`${SECUNDARIO} size-11 shrink-0 p-0`}
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          <DialogDescription className="break-words text-sm text-zinc-400">
            {nome} · #{numero} · R$ {total}
          </DialogDescription>
          {(painel === "receber" || painel === "entregar") &&
            faltaReceber &&
            !semValorAPagar &&
            !avancoDesatualizado &&
            order.paymentMethod === "cash" &&
            consultarCaixa && (
              <AvisoDeCaixaNoRecebimento
                key={order.id}
                consultarCaixa={consultarCaixa}
                desabilitado={bloqueado}
              />
            )}
          {painelExibido === "acoes" ? (
            <div className="space-y-2 border-t border-admin-border pt-2">
              {[
                {
                  label: "Ver detalhes",
                  motivo: "Abre a ficha completa do pedido.",
                  Icone: Package,
                  cor: "text-indigo-300",
                  clicar: abrirFicha,
                  disabled: false,
                },
                {
                  label: "WhatsApp",
                  motivo: !linkWhatsapp
                    ? "Indisponível: sem telefone válido."
                    : isOffline
                      ? "Indisponível: sem conexão."
                      : "Chamar o cliente no WhatsApp.",
                  Icone: IconeWhatsapp,
                  cor: "text-emerald-300",
                  // Fecha a folha antes: a conversa abria com ela ainda
                  // aberta por baixo, e na volta era preciso fechá-la à mão.
                  clicar: () => {
                    setPainel(null);
                    onWhatsApp(order);
                  },
                  disabled: !linkWhatsapp || isOffline,
                },
                ...(!semValorAPagar
                  ? [
                      {
                        label: "Marcar como recebido",
                        motivo:
                          order.status === "cancelled"
                            ? "Indisponível: pedido cancelado."
                            : !registra
                              ? "Indisponível: este pagamento é online."
                              : order.pagamentoRecebidoEm
                                ? "Indisponível: o valor já foi recebido."
                                : isOffline
                                  ? "Indisponível: sem conexão."
                                  : "Confirme depois de receber o valor.",
                        Icone: CircleDollarSign,
                        cor: "text-emerald-300",
                        clicar: () => setPainel("receber"),
                        disabled: !faltaReceber || bloqueado,
                      },
                    ]
                  : []),
                {
                  label: "Cancelar pedido",
                  motivo: !podeCancelar
                    ? order.status === "delivered"
                      ? motivoDeNaoCancelarEntregue(order)
                      : "Indisponível: pedido cancelado."
                    : isOffline
                      ? "Indisponível: sem conexão."
                      : "Pede confirmação e explica o que acontece com o dinheiro.",
                  Icone: XCircle,
                  cor: "text-red-300",
                  clicar: abrirCancelamento,
                  disabled: !podeCancelar || bloqueado || !onStatusChange,
                },
                ...(acaoPrincipal && proximo && onStatusChange
                  ? [
                      {
                        label: `Avançar → ${rotuloDoStatus(proximo, order.retiradaNaLoja)}`,
                        motivo: "Mantém as confirmações de pagamento da ficha.",
                        Icone: ChevronRight,
                        cor: "text-cyan-300",
                        clicar: avancar,
                        disabled: bloqueado,
                      },
                    ]
                  : []),
              ].map(({ label, motivo, Icone, cor, clicar, disabled }) => (
                <button
                  key={label}
                  type="button"
                  aria-label={label}
                  disabled={disabled}
                  onClick={clicar}
                  className={`flex min-h-16 w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-white/5 disabled:text-zinc-400 ${FOCO}`}
                >
                  <span
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-xl border border-current/20 bg-white/5",
                      disabled ? "text-zinc-400" : cor,
                    )}
                  >
                    <Icone aria-hidden="true" className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{label}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-zinc-400">
                      {motivo}
                    </span>
                  </span>
                  {disabled ? (
                    <LockKeyhole
                      aria-hidden="true"
                      className="size-4 shrink-0"
                    />
                  ) : (
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0"
                    />
                  )}
                </button>
              ))}
              {(anulada || anulando || podeAnular || prazoEncerrado) &&
              onAnularVenda ? (
                <fieldset
                  disabled={isOffline}
                  className="space-y-2 rounded-2xl border border-admin-border p-3 [&_button]:min-h-11 [&_textarea]:text-sm"
                >
                  {podeAnular && !anulada && !anulando && (
                    <p className="text-xs text-zinc-400">
                      Venda do balcão não se cancela: se foi engano, anule hoje
                      — o estoque volta e o Financeiro desconta.
                    </p>
                  )}
                  {prazoEncerrado && !anulada && (
                    <p
                      role="status"
                      className="text-xs leading-relaxed text-zinc-400"
                    >
                      {FRASE_ANULAR_SO_NO_MESMO_DIA}{" "}
                      {order.userId
                        ? DEPOIS_DO_DIA_COM_CLIENTE
                        : DEPOIS_DO_DIA_SEM_CLIENTE}
                    </p>
                  )}
                  <AnularVendaDoBalcao
                    key={order.id}
                    total={order.total}
                    forma={order.paymentMethod}
                    clienteComConta={Boolean(order.userId)}
                    aoAnular={anularComMotivo}
                    prazoEncerrado={prazoEncerrado}
                  />
                </fieldset>
              ) : (
                <button
                  type="button"
                  disabled
                  className="flex min-h-16 w-full items-center gap-3 p-2 text-left text-zinc-400"
                >
                  <Store aria-hidden="true" className="size-5 shrink-0" />
                  <span className="flex-1">
                    <span className="block text-sm font-bold">
                      Anular venda
                    </span>
                    <span className="block text-xs">
                      Só para Balcão finalizado e recebido no mesmo dia.
                    </span>
                  </span>
                  <LockKeyhole aria-hidden="true" className="size-4" />
                </button>
              )}
            </div>
          ) : painelExibido === "receber" ? (
            <PerguntaDoRecebimento
              total={order.total || 0}
              disabled={bloqueado || !faltaReceber}
              retiradaNaLoja={order.retiradaNaLoja}
              aoCancelar={() => setPainel(null)}
              aoConfirmar={() => void executar(undefined, true)}
            />
          ) : (
            <>
              <h3 className="text-lg font-bold">
                {painelExibido === "cancelar"
                  ? `Cancelar o pedido #${numero}?`
                  : painelExibido === "avancar"
                    ? "Este pedido não está com o pagamento confirmado"
                    : painelExibido === "finalizar"
                      ? tituloFinalizarPedido(numero, order.customer?.name)
                      : `Recebeu os R$ ${total} deste pedido?`}
              </h3>
              <p
                className={cn(
                  "rounded-2xl border border-admin-border p-4 text-sm leading-relaxed",
                  classeDoTexto(
                    painelExibido === "cancelar"
                      ? "negativo"
                      : painelExibido === "avancar" ||
                          painelExibido === "finalizar"
                        ? "atencao"
                        : "positivo",
                  ),
                )}
              >
                <TriangleAlert
                  aria-hidden="true"
                  className="mr-2 inline size-4 align-text-bottom"
                />
                {painelExibido === "cancelar"
                  ? textoCancelamento
                  : painelExibido === "avancar"
                    ? order.paymentStatus === "estornado"
                      ? "O pagamento deste pedido foi estornado. Se avançar, o pedido segue sem esse pagamento. Depois de finalizado, não dá mais para cancelar e devolver ao estoque."
                      : `${order.paymentStatus === "aguardando" ? "O pagamento ainda não foi confirmado. Não despache até aparecer “Pago”." : "O dinheiro deste pedido não entrou."} Se você avançar, a mercadoria caminha para sair mesmo assim — e, depois de finalizado, não dá mais para cancelar e devolver ao estoque. Se a cliente pagou na loja, feche este aviso, cancele o pedido (botão Cancelar pedido) e registre a venda em Vender.`
                    : painelExibido === "finalizar"
                      ? corpoFinalizarPedido(
                          order.retiradaNaLoja,
                          !order.userId,
                        )
                      : `Pedido de pagamento na ${momentoDoPagamentoNaMao(order.retiradaNaLoja)}. Se você já recebeu o dinheiro na mão, confirme abaixo — o registro fica salvo no pedido.`}
                {painelExibido === "avancar" &&
                  aguardaPixOnline(order) &&
                  ` ${AVISO_DE_RESERVA_AO_AVANCAR_PIX}`}
              </p>
              <div
                className={
                  painelExibido === "finalizar"
                    ? "flex flex-col-reverse gap-3 sm:flex-row sm:justify-end"
                    : "flex flex-col gap-3"
                }
              >
                <button
                  type="button"
                  onClick={(evento) => {
                    // Só em "entregar" este botão confirma; nos outros painéis
                    // é a desistência, que continua imediata.
                    if (painelExibido !== "entregar") setPainel(null);
                    else if (!toqueCedoNaJanela(evento)) confirmarAvanco(false);
                  }}
                  className={SECUNDARIO}
                >
                  {painelExibido === "cancelar"
                    ? "Manter pedido"
                    : painelExibido === "avancar" ||
                        painelExibido === "finalizar"
                      ? "Voltar"
                      : "Finalizar sem registrar recebimento"}
                </button>
                <button
                  type="button"
                  disabled={
                    bloqueado || (painelExibido === "cancelar" && !podeCancelar)
                  }
                  aria-disabled={
                    painelExibido === "finalizar" && !finalizarLiberado
                      ? true
                      : undefined
                  }
                  onClick={(evento) => {
                    if (toqueCedoNaJanela(evento)) return;
                    if (painelExibido === "cancelar") confirmarCancelamento();
                    else if (painelExibido === "finalizar")
                      confirmarFinalizacao();
                    else confirmarAvanco(painelExibido === "entregar");
                  }}
                  className={
                    painelExibido === "cancelar"
                      ? `${PERIGO} min-h-14`
                      : painelExibido === "avancar"
                        ? `${SECUNDARIO} min-h-14`
                        : PRINCIPAL
                  }
                >
                  {painelExibido === "cancelar" ? (
                    "Cancelar pedido"
                  ) : painelExibido === "avancar" ? (
                    "Avançar sem pagamento confirmado"
                  ) : painelExibido === "finalizar" ? (
                    "Sim, finalizar"
                  ) : (
                    <>
                      <Check aria-hidden="true" className="size-5" />
                      Recebi
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </article>
  );
});

export function AdminOrderCardSkeleton({
  viewMode,
}: { readonly viewMode: "detailed" | "compact" }) {
  return (
    <div
      aria-hidden="true"
      className="pedido-linha-esqueleto space-y-3 rounded-[24px] border border-admin-border bg-admin-surface p-3"
    >
      <div className="flex justify-between">
        <Skeleton className="h-5 w-28 rounded-full" />
        <Skeleton className="size-11 rounded-2xl" />
      </div>
      <div className="flex gap-3">
        <Skeleton className="size-11 rounded-2xl" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      </div>
      {viewMode === "detailed" && <Skeleton className="h-20 rounded-2xl" />}
      <Skeleton className="h-7 w-32" />
      <Skeleton className="h-14 w-full rounded-2xl" />
    </div>
  );
}
