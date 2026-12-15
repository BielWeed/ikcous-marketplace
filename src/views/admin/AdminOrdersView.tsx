import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import type { KpiCardConfig } from "@/components/admin/AdminKpiCarousel";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { BarraDeBusca, OpcoesDaBusca } from "@/components/admin/BarraDeBusca";
import { MetricasDoPainel } from "@/components/admin/MetricasDoPainel";
import { PaginacaoAdmin } from "@/components/admin/PaginacaoAdmin";
import { PontoDeOperacao } from "@/components/admin/PontoDeOperacao";
import { FolhaDaOrigemDoReembolso } from "@/components/admin/devolucoes/FolhaDaOrigemDoReembolso";
import {
  AdminOrderCard,
  AdminOrderCardSkeleton,
} from "@/components/admin/orders/AdminOrderCard";
import { FalhaAoConferirDesistencia } from "@/components/admin/orders/AvisoDeDesistencia";
import { GuiaDoPagamentoQueNaoFechou } from "@/components/admin/orders/GuiaDoPagamentoQueNaoFechou";
import { OrderDetail } from "@/components/admin/orders/OrderDetail";
import {
  type PaymentStatusKey,
  getPaymentStatusConfig,
  paymentStatusKey,
  rotuloDoStatus,
  statusConfig,
} from "@/components/admin/orders/OrderStatusBadge";
import { esquecerRascunhosDoPedido } from "@/components/admin/orders/rascunhos-da-ficha";
import { AjudaRecolhivel } from "@/components/admin/primitivos/AjudaRecolhivel";
import { SeloDeStatus } from "@/components/admin/primitivos/SeloDeStatus";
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
import { LocalErrorBoundary } from "@/components/ui/custom/LocalErrorBoundary";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { branding } from "@/config/branding";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useAgoraDoPainel } from "@/hooks/useAgoraDoPainel";
import { useAnularVendaDoBalcao } from "@/hooks/useAnularVendaDoBalcao";
import { useAuth } from "@/hooks/useAuth";
import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import { useDesistenciasDosPedidos } from "@/hooks/useDesistenciasDosPedidos";
import { useDevolucoesAbertas } from "@/hooks/useDevolucoesAdmin";
import {
  type EstornoEmCurso,
  useEstornosEmCursoDosPedidos,
} from "@/hooks/useEstornosEmCursoDosPedidos";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useNumerosDosPedidos } from "@/hooks/useNumerosDosPedidos";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import {
  ErroCancelamentoNaoConcluido,
  ErroCancelamentoOfflineRecusado,
  ErroFilaOfflineSemSessao,
  ErroPedidoMudou,
  ErroReleituraDeStatusFalhou,
  ErroStatusEsperadoDesconhecido,
  mensagemAmigavelErroAtualizacaoStatus,
  useOrders,
} from "@/hooks/useOrders";
import { useRotulosDasVariacoes } from "@/hooks/useRotulosDasVariacoes";
import { useScrollRestoration } from "@/hooks/useScrollRestoration";
import { useViewTransition } from "@/hooks/useViewTransition";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { eAcaoPropriaDoPedido } from "@/lib/acao-propria-do-painel";
import {
  FRASE_DO_ESTOQUE_NA_ANULACAO,
  orientacaoDeDevolucao,
} from "@/lib/anulacao-do-balcao";
import { consumirPedidoDePedidosSemFiltroAntigo } from "@/lib/atalho-do-inicio-para-pedidos";
import {
  avisoDeNumeroRepetido,
  ehBuscaPorNumeroDoPedido,
  statusDaBuscaDePedidos,
} from "@/lib/aviso-de-numero-repetido";
import {
  deveAvisarPedidoNovo,
  tipoDoAvisoDoPedido,
} from "@/lib/aviso-de-pedido-atualizado";
import { avisarOClienteDoStatus } from "@/lib/aviso-de-status-ao-cliente";
import {
  type ChamadoDoPainelDeCancelados,
  consumirPedidoDoPainelDeCancelados,
} from "@/lib/aviso-leva-aos-cancelados";
import { derivarCancelledAfterShipping } from "@/lib/cancelamento-apos-envio";
import { formatarInteiro } from "@/lib/crm";
import { carimboLocalParaNomeDeArquivo } from "@/lib/data-local-csv";
import {
  type DesistenciaNoPedido,
  pedirDesistenciasConferidas,
} from "@/lib/desistencias-do-painel";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import {
  instanteDentroDoPeriodo,
  periodoDaListaEmTexto,
  periodoInvertido,
  recorteDaListaDePedidos,
} from "@/lib/filtro-da-lista-de-pedidos";
import {
  enderecoDeRetiradaDoCustomerData,
  mapOrderFromDB,
} from "@/lib/mappers";
import {
  mensagemDoStatusNoWhatsapp,
  rotuloDoStatusParaACliente,
} from "@/lib/mensagem-do-status-no-whatsapp";
import { nomeDaClienteNoPedido } from "@/lib/nome-da-cliente-no-balcao";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { pedidosParaCsv } from "@/lib/pedidos-csv";
import { STATUS_PARA_PREPARAR } from "@/lib/pedidos-para-preparar";
import {
  MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA,
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConexaoCaiuSemResposta,
  ehConsultaSemResposta,
  ehGravacaoIncerta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  rotuloDaVariacao,
  rotuloDaVariacaoGuardada,
} from "@/lib/rotulo-da-variacao";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import { consultarSituacaoDoCaixa } from "@/lib/situacao-do-caixa";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import {
  LIMITE_DE_VAGAS_DE_VISITANTE,
  avisarVagasDeVisitante,
  contarVagasDeVisitante,
  primeiraPaginaCobreVagasDeVisitante,
} from "@/lib/vagas-de-visitante";
import {
  valorDevolverAgora,
  valorDevolverAgoraDescontandoLedger,
} from "@/lib/valor-devolver-agora";
import { linkWhatsappDoCliente } from "@/lib/whatsapp-do-cliente";
import type {
  CanalDaVenda,
  Order,
  OrderStatus,
  PaymentStatus,
  View,
} from "@/types";
import type { OrigemDaSaida } from "@/types/devolucao";
import { comPrazo } from "@/utils/com-prazo";
import { haptic } from "@/utils/haptic";
import { AlertasCancelados } from "@/views/admin/AlertasCancelados";
import {
  AlertCircle,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Filter,
  HelpCircle,
  Loader2,
  Package,
  RefreshCw,
  Store,
  Truck,
  Undo2,
  WifiOff,
  X,
} from "lucide-react";
import {
  type FocusEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import "./pedidos-desktop.css";

const CSV_SEM_TAMANHO_E_COR = "CSV_SEM_TAMANHO_E_COR";
const lerHistoricoDoCaixa = () =>
  supabase.rpc("fin_caixa_historico", { p_limite: 1 });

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

/** Só as linhas sem retrato precisam reler tamanho e cor do catálogo.
 * Se essa leitura falhar ou demorar, não baixa uma planilha incompleta.
 * Consulta em fatias: 5000 pedidos estouram o tamanho do endereço. */
async function lerRotulosDasVariacoes(
  pedidos: Order[],
): Promise<Record<string, string>> {
  const ids = [
    ...new Set(
      pedidos.flatMap((p) =>
        p.items.flatMap((i) =>
          rotuloDaVariacaoGuardada(i) ? [] : (i.variantId ?? []),
        ),
      ),
    ),
  ];
  const rotulos: Record<string, string> = {};
  const leituras: PromiseLike<unknown>[] = [];
  for (let ini = 0; ini < ids.length; ini += 100) {
    leituras.push(
      supabase
        .from("product_variants")
        .select("id, name, value")
        .in("id", ids.slice(ini, ini + 100))
        .then(({ data, error }) => {
          if (error) throw error;
          for (const v of data ?? []) {
            const rotulo = rotuloDaVariacao(v.name, v.value);
            if (rotulo) rotulos[v.id] = rotulo;
          }
        }),
    );
  }
  try {
    await aguardarComPrazo(
      Promise.all(leituras),
      20_000,
      () => new Error("A leitura do tamanho e da cor não respondeu a tempo."),
    );
  } catch (erro) {
    throw Object.assign(new Error("Falha ao ler tamanho e cor."), {
      code: CSV_SEM_TAMANHO_E_COR,
      cause: erro,
    });
  }
  return rotulos;
}

const STATUS_ORDER_COLORS = new Map(
  Object.entries({
    pending: "bg-blue-500",
    processing: "bg-violet-300",
    shipping: "bg-cyan-300",
    delivered: "bg-emerald-500",
    cancelled: "bg-red-400",
  }),
);

const FOCO_PEDIDOS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300";
const BOTAO_PEDIDOS = `flex min-h-11 items-center justify-center gap-2 whitespace-normal rounded-2xl border border-solid border-admin-border bg-admin-raised px-3 py-2 text-sm font-semibold text-zinc-100 hover:bg-admin-hover disabled:text-zinc-400 ${FOCO_PEDIDOS}`;
const OPCAO_PEDIDOS = `${BOTAO_PEDIDOS} w-full rounded-full text-left`;
const SELECIONADO_PEDIDOS =
  "border-solid border-foreground bg-admin-hover ring-1 ring-foreground";

/** Nome acessível do botão "Devoluções" no cabeçalho de Pedidos. */
export function rotuloBotaoDevolucoes(
  abertas: number | null | undefined,
  desistencias: number | null | undefined,
): string {
  const emAndamento = Math.max(0, abertas ?? 0);
  const aConferir = Math.max(0, desistencias ?? 0);
  const partes: string[] = [];
  if (emAndamento > 0) {
    partes.push(`${emAndamento} em andamento`);
  }
  if (aConferir > 0) {
    partes.push(
      `${aConferir} ${aConferir === 1 ? "desistência por contato a conferir" : "desistências por contato a conferir"}`,
    );
  }
  return partes.length > 0 ? `Devoluções, ${partes.join(" e ")}` : "Devoluções";
}

/**
 * Subtítulo do cartão "Para preparar" — achado 10 da auditoria de
 * 20/08/2026. O cartão antigo ("Ações Pendentes") alternava entre "Urgente"
 * e "Limpo" conforme o número, e um pedido parado em "Em Separação" desde
 * 24/03/2026 deixou "Urgente" aceso por cinco meses seguidos: um alarme que
 * nunca apaga deixa de ser lido no dia em que significar alguma coisa.
 *
 * Em vez de julgar o número, o subtítulo descreve o que ele conta — e isso
 * é verdade sempre, então não precisa mudar. Derivado de
 * `STATUS_PARA_PREPARAR` (a regra única do selo da aba e do Início, onda F)
 * para as contagens nunca voltarem a divergir. `"new"` não tem rótulo em
 * `statusConfig` (valor histórico do banco, nunca modelado no front) e é
 * descartado aqui.
 */
const SUBTITULO_PARA_PREPARAR = STATUS_PARA_PREPARAR.map(
  (status) => statusConfig[status as OrderStatus]?.label,
)
  .filter((label): label is string => Boolean(label))
  .join(" · ");

/**
 * Lista vazia com canal/pagamento ligado enquanto o status é "Em Aberto": o
 * "Em Aberto" esconde os finalizados e a venda do balcão já nasce finalizada,
 * então limpar só o canal/pagamento não traz nada de volta.
 */
const textoDoEmAbertoTambemLigado =
  'O status "Em Aberto" também está ligado e não mostra pedidos finalizados (vendas do balcão já nascem finalizadas). Escolha "Todos" no status para ver esses pedidos.';

/**
 * `mapOrderFromDB` (src/lib/mappers.ts) já copia `payment_status` para
 * `Order.paymentStatus` — `null` nos 64 pedidos históricos, tratado pelo
 * filtro/badge exatamente como "Sem cobrança online".
 */
type PaymentStatusFilter = PaymentStatusKey | "all";

/**
 * Valores do filtro de pagamento, na ordem em que aparecem no dropdown.
 * Exportada para o teste não montar a tela inteira (mesmo motivo de
 * `filterOrdersByPaymentStatus`, abaixo).
 *
 * `recebido_na_entrega` acrescentado na Task 3b do plano
 * docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md — lacuna de
 * funcionalidade (não é um dos sete pontos de dinheiro daquele plano, mas
 * foi medida junto): sem esta linha o lojista não tinha como filtrar a
 * lista por "recebido na entrega".
 */
export const PAYMENT_STATUS_FILTER_VALUES: PaymentStatusKey[] = [
  "aguardando",
  "pago",
  "recusado",
  "expirado",
  "estornado",
  "pago_apos_expirar",
  "recebido_na_entrega",
  "sem_cobranca",
];

/**
 * Restringe uma lista de pedidos por `payment_status`, seguindo o mesmo
 * tratamento de `NULL`/`undefined` do badge: caem em "sem_cobranca", nunca
 * quebram o filtro. Exportada para o teste exercitar a regra sem montar a
 * tela inteira (que arrasta useAuth, useOrders, canal realtime etc.).
 */
export function filterOrdersByPaymentStatus<
  T extends { paymentStatus?: PaymentStatus | null },
>(orders: readonly T[], paymentFilter: PaymentStatusFilter): T[] {
  if (paymentFilter === "all") return [...orders];
  // paymentStatusKey() é o único lugar que decide "null/undefined vira
  // sem_cobranca" (ver OrderStatusBadge.tsx) — reusar aqui em vez de
  // reescrever a regra evita a mesma divergência silenciosa do #53.
  return orders.filter(
    (order) => paymentStatusKey(order.paymentStatus) === paymentFilter,
  );
}

/**
 * Balde de estorno devido — Task 5 do plano de cancelamento-com-estorno
 * (docs/superpowers/plans/2026-08-24-cancelamento-com-estorno.md).
 *
 * A LISTA É DERIVADA, NUNCA GRAVADA: nenhuma coluna nova, nenhuma escrita.
 * `null` cobre os DOIS casos que impedem esta lista de virar ruído
 * permanente: pedido que nunca recebeu pagamento (nada a estornar) e
 * pedido com `payment_status = 'estornado'` (a lojista já resolveu pelo
 * painel do Mercado Pago — é assim que o item sai do balde de DINHEIRO
 * sozinho, quando o webhook atualiza esse campo).
 *
 * ⚠️ Isso não quer dizer que o pedido some da TELA inteira: o balde de
 * MERCADORIA (`precisaConfirmarRetornoDoProduto`, abaixo) é independente e
 * pode continuar mostrando o mesmo pedido — em outro container, com outro
 * título — até o produto voltar de verdade, pago, estornado ou nunca
 * cobrado (achado da revisão de 26/08/2026: a versão anterior deste
 * comentário lia "é assim que o item SAI da lista sozinho" sem dizer DE
 * QUAL lista, e isso deixou de ser verdade para a de mercadoria).
 */
export type BaldeDeEstorno = "devolver_agora" | "esperando_o_produto" | null;

/**
 * `pedido.cancelledAfterShipping && !pedido.returnedToSellerAt` é a mesma
 * regra que a migration `20260970000000` (ainda não aplicada — ver o
 * plano) grava no servidor: só espera o produto voltar quando ele
 * realmente SAIU e ainda não voltou. Fora disso (não enviado, ou já
 * enviado e devolvido), a lojista já pode devolver o dinheiro.
 *
 * ⚠️ Item 3 da revisão de 27/08/2026: uma versão anterior deste comentário
 * dizia que o ramo `"esperando_o_produto"` abaixo "NÃO tem consumidor em
 * produção" e sobrevivia só como "resíduo… fora do escopo". Isso é falso, e
 * foi medido por mutação: trocar aquele `return` por `"devolver_agora"` põe
 * o pedido cancelado-após-envio, pago, com a mercadoria ainda fora, DENTRO
 * de `pedidosParaDevolverAgora` (o balde "Devolver agora" da tela) — porque
 * esse balde filtra exatamente por `baldeDeEstorno(o) === "devolver_agora"`.
 * O VALOR da string `"esperando_o_produto"` não é lido em lugar nenhum fora
 * dos testes; o RAMO é a guarda que impede esse pedido de cair no balde de
 * dinheiro antes da hora — é ele quem sustenta a regra do Gabriel de
 * 24/08/2026 (só se estorna depois do produto voltar). Quem decide se o
 * CARD de mercadoria aparece continua sendo `precisaConfirmarRetornoDoProduto`,
 * abaixo — as duas funções coexistem de propósito: uma guarda dinheiro, a
 * outra guarda mercadoria. Apagar o ramo sem entender isso move pedidos para
 * o balde errado.
 */
export function baldeDeEstorno(pedido: Order): BaldeDeEstorno {
  if (pedido.status !== "cancelled") return null;
  // Terceira porta do balde, acrescentada na Task 3b do plano
  // docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md: dinheiro
  // recebido na entrega e depois cancelado é dinheiro que entrou, igual a
  // `pago`/`pago_apos_expirar` — sem esta porta, o aviso âmbar do servidor
  // ("N pedidos receberam pagamento e estão cancelados") contava o pedido e
  // esta lista não mostrava nenhum cartão para ele.
  const entrou =
    pedido.paymentStatus === "pago" ||
    pedido.paymentStatus === "pago_apos_expirar" ||
    pedido.paymentStatus === "recebido_na_entrega";
  if (!entrou) return null;
  // Retirada na loja pronta (`shipping` + `retiradaNaLoja`) cai aqui TAMBÉM, de
  // propósito: o banco carimba `cancelled_after_shipping` sem olhar se é
  // retirada, não repõe o estoque, e `solicitar_estorno` recusa a devolução até
  // a loja tocar em "O produto voltou". Mandá-la para "devolver_agora" daria um
  // cartão cujo botão o servidor recusa. Só os TEXTOS dizem a verdade da
  // retirada (texto-cancelamento-do-painel, EstornoCard, avisos do sino).
  if (pedido.cancelledAfterShipping && !pedido.returnedToSellerAt) {
    return "esperando_o_produto";
  }
  // Achado 1 (rodada 2): nada resta para devolver — uma devolução deste
  // pedido já devolveu tudo por fora (reembolso manual concluído). O pedido
  // some do balde de dinheiro sem precisar de nenhum clique.
  if (valorDevolverAgora(pedido) <= 0) return null;
  return "devolver_agora";
}

/**
 * Achado da revisão (26/08/2026): a alavanca de MERCADORIA — o botão "O
 * produto voltou" que devolve o item ao estoque — estava embutida dentro
 * de `baldeDeEstorno`, atrás do `entrou` (pagamento). Pedido fechado "na
 * entrega" (PIX/cartão/dinheiro na mão) usa a RPC v23, que decrementa
 * estoque na criação e NUNCA grava `payment_status` — fica NULL. Cancelado
 * depois de enviado, esse pedido tinha `entrou = false` e `baldeDeEstorno`
 * devolvia `null`: a peça saía do catálogo para sempre, sem nenhum sinal
 * na tela e sem chamador nenhum de `confirmarRetornoDoProduto` além deste.
 *
 * "Onde está a minha mercadoria?" é uma pergunta independente de "quanto
 * eu devo de dinheiro?" — a primeira não depende de pagamento nenhum, só
 * de o produto ter SAÍDO (`cancelledAfterShipping`) e ainda não ter
 * voltado (`!returnedToSellerAt`). Pago ou não.
 */
export function precisaConfirmarRetornoDoProduto(pedido: Order): boolean {
  return (
    pedido.status === "cancelled" &&
    Boolean(pedido.cancelledAfterShipping) &&
    !pedido.returnedToSellerAt
  );
}

/**
 * Um cancelamento que falhou deixou o pedido FORA de "cancelado" com certeza?
 * Só então a marca do último avanço volta (ver o `catch` de
 * `handleStatusChange`). "Não sei" fica em "cancelado": devolver a marca de
 * um pedido que o servidor cancelou ofereceria o WhatsApp da etapa abandonada.
 */
function cancelamentoComCertezaNaoAconteceu(err: unknown): boolean {
  // O servidor releu o pedido: a etapa de verdade decide.
  if (err instanceof ErroPedidoMudou) {
    return err.statusVerdadeiro !== "cancelled";
  }
  if (err instanceof ErroCancelamentoNaoConcluido) {
    const etapaRelida = err.pedido?.status;
    if (typeof etapaRelida === "string") return etapaRelida !== "cancelled";
    // `recuperavel` também é a resposta que não veio (prazo, rede caída,
    // corpo ilegível): a edge pode ter cancelado. Os outros desfechos são a
    // recusa dita pelo servidor.
    return err.desfecho !== "recuperavel";
  }
  // Recusados ANTES de qualquer gravação.
  if (
    err instanceof ErroReleituraDeStatusFalhou ||
    err instanceof ErroStatusEsperadoDesconhecido ||
    err instanceof ErroCancelamentoOfflineRecusado ||
    err instanceof ErroFilaOfflineSemSessao
  ) {
    return true;
  }
  // RPC: só a recusa com código do banco é certeza. Prazo estourado, rede
  // caída e erro sem código podem ter gravado.
  if (typeof err !== "object" || err === null) return false;
  return !ehGravacaoIncerta(err);
}

/** O botão "Ver detalhes do pedido #N" do cartão daquele pedido, se estiver na tela. */
function botaoDeAbrirPedido(
  raiz: HTMLElement | null,
  id: string,
): HTMLElement | null {
  return (
    [
      ...(raiz?.querySelectorAll<HTMLElement>("[data-abrir-pedido]") ?? []),
    ].find((botao) => botao.dataset.abrirPedido === id) ?? null
  );
}

function AvisoDeVagasDeVisitante({
  pedidos,
  total,
  inicio,
}: {
  pedidos: readonly Order[];
  total: number;
  inicio?: string;
}) {
  const agora = useAgoraDoPainel();
  if (!primeiraPaginaCobreVagasDeVisitante({ pedidos, total, inicio, agora })) {
    return null;
  }
  const vagas = contarVagasDeVisitante(pedidos, agora);
  return avisarVagasDeVisitante(vagas) ? (
    <p
      role="status"
      className="mb-3 rounded-xl border border-admin-border bg-admin-raised px-3 py-2 text-sm text-zinc-200"
    >
      Cerca de {vagas} de {LIMITE_DE_VAGAS_DE_VISITANTE} vagas de compra sem
      conta parecem ocupadas pelos pedidos carregados; ao chegar em{" "}
      {LIMITE_DE_VAGAS_DE_VISITANTE}, quem compra sem conta precisa entrar na
      conta. Confira os pedidos que vai atender e cancele os demais.
    </p>
  ) : null;
}

interface AdminOrdersViewProps {
  onNavigate: (view: View, id?: string) => void;
  active?: boolean;
  selectedOrderId?: string | null;
  onSetBackOverride?: (fn: (() => void) | null) => void;
  setRascunhoDePedidoPendente?: (pendente: boolean) => void;
}

export const AdminOrdersView = memo(function AdminOrdersView({
  onNavigate,
  active,
  selectedOrderId,
  onSetBackOverride,
  setRascunhoDePedidoPendente,
}: Readonly<AdminOrdersViewProps>) {
  const { isSupported: isTransitionSupported } = useViewTransition();
  const isOffline = useOnlineStatus();
  // A-3 (laudo varredura 01/09): o nome da LOJA para o recibo impresso.
  // Este é o ancestral mais alto da cadeia do recibo (AdminOrdersView ->
  // OrderDetail -> OrderReceipt): o nome configurado tem prioridade, desde
  // que apareça no papel e na mensagem de WhatsApp.
  const { config } = useStore();
  const nomeConfigurado = config.storeName?.trim() ?? "";
  const storeNameDaLoja = nomeTemConteudoVisivel(nomeConfigurado)
    ? nomeConfigurado
    : branding.appName;
  const [recentOrderChanges, setRecentOrderChanges] = useState<
    Record<string, "INSERT" | "UPDATE">
  >({});
  const onRealtimeEventRef = useRef<(payload: any) => void>(() => {});
  // Timers de 3 s que apagam o destaque de pedido novo/atualizado. Sem
  // cancelar ao desmontar, o timer disparava com a tela já desmontada (no CI,
  // `window is not defined` solto depois do fim do teste).
  const timersDoDestaqueRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = timersDoDestaqueRef.current;
    return () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  const pedidosPagosAvisadosForaDoPeriodoRef = useRef(new Set<string>());
  // Cartões com a janela de ação aberta agora (o próprio cartão avisa). O
  // pedido novo que entra no topo da página 1 não os empurra para fora: a
  // janela é estado do cartão e sumiria com ele, levando o que foi digitado.
  const pedidosComJanelaAbertaRef = useRef(new Set<string>());
  const marcarJanelaDoCartao = useCallback(
    (orderId: string, aberta: boolean) => {
      if (aberta) pedidosComJanelaAbertaRef.current.add(orderId);
      else pedidosComJanelaAbertaRef.current.delete(orderId);
    },
    [],
  );
  // Após a reconexão, o topo e a ficha aberta por link precisam conferir os
  // eventos perdidos. Os callbacks só existem depois de chamar useOrders.
  const aoReconciliarRef = useRef<() => void>(() => {});
  const {
    orders,
    loadOrders,
    buscarPedidosDoFiltroParaExportar,
    updateOrderStatus,
    atualizarRastreioLocal,
    marcarPedidoEstornadoLocal,
    confirmarRetornoDoProduto,
    registrarPagamentoRecebido,
    totalOrders,
    isLoaded,
    loading,
    erroDaListagem,
    // Defaults: vários testes existentes (fora do escopo desta tarefa)
    // mocam `useOrders` com um retorno menor, anterior a estes campos —
    // sem o default, `pedidosCancelados.filter(...)` explode com
    // "Cannot read properties of undefined" para quem não sabe que este
    // campo passou a existir. O hook real (useOrders.ts) nunca devolve
    // `undefined` aqui; isto só protege dublê incompleto de teste.
    pedidosCancelados = [],
    fetchPedidosCancelados = async () => [],
    // Achados B/D da revisão de 26/08/2026 (rodada 4) — mesma razão do
    // default acima, campo mais novo ainda.
    pedidosCanceladosIncompleto = false,
    // pedidos-4 (20261164000000) — mesma razão dos defaults acima: quem
    // mocou o hook antes deste campo não o conhece; 0 = nada fora da janela.
    canceladosForaDaJanela = 0,
    buscarTambemCanceladosAntigos = async () => [],
  } = useOrders(active ?? false, true, {
    onRealtimeEvent: (payload) => onRealtimeEventRef.current(payload),
    onReconciliar: () => aoReconciliarRef.current(),
    pedidosQueNaoSaemDaPagina: () => pedidosComJanelaAbertaRef.current,
  });
  const devolucoesBotaoRef = useRef<HTMLButtonElement>(null);
  // Os três números do fluxo no topo (onda F, F3); `null` = "—". O hook
  // carrega sozinho ao ficar ativo; daqui só se pede recarga (coalescida na
  // janela de 1 s) por tempo real, ação na tela ou volta da conexão — nunca
  // por filtro.
  const {
    paraPreparar,
    aguardandoPagamento,
    aCaminho,
    abertosComPagamentoAConferir,
    finalizados,
    pagoECancelado,
    falhou: falhouNosNumeros,
    recarregar: recarregarOsNumeros,
    pedirRecarga: pedirRecargaDosNumeros,
  } = useNumerosDosPedidos(active ?? false);
  // Revisão da onda F (S3): pedido aberto com pagamento recusado/estornado
  // saiu de todo contador; este aviso (só leitura) o mantém à vista. `null`
  // (consulta falhou) e 0 escondem o aviso — nunca "0 pedidos".
  const avisoPagamentoAConferir =
    abertosComPagamentoAConferir === null || abertosComPagamentoAConferir <= 0
      ? null
      : `${abertosComPagamentoAConferir} ${
          abertosComPagamentoAConferir === 1 ? "pedido" : "pedidos"
        } em aberto com pagamento recusado ou estornado — confira no filtro Status de Pagamento.`;
  const { abertas: devolucoesAbertas, desistencias: desistenciasPorContato } =
    useDevolucoesAbertas(active);
  const totalSeloDevolucoes =
    Math.max(0, devolucoesAbertas ?? 0) +
    Math.max(0, desistenciasPorContato ?? 0);

  const [searchQuery, setSearchQuery] = useLocalStorage<string>(
    "admin_orders_search_query",
    "",
  );
  const [isTyping, setIsTyping] = useState(false);
  const [gerandoCsv, setGerandoCsv] = useState(false);
  const exportacaoCsvEmCursoRef = useRef<AbortController | null>(null);
  const { user, isAdmin, contaAindaTemAcessoAdmin } = useAuth();
  const contaDoCsv = isAdmin ? user?.id : undefined;
  useLayoutEffect(() => {
    if (contaDoCsv) return () => exportacaoCsvEmCursoRef.current?.abort();
  }, [contaDoCsv]);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [painelDeFiltros, setPainelDeFiltros] = useState<
    "ferramentas" | "filtros" | null
  >(null);
  useVoltarFechaAFolha((active ?? false) && painelDeFiltros !== null, () =>
    setPainelDeFiltros(null),
  );
  const { anular } = useAnularVendaDoBalcao();
  const [avisoDaAnulacao, setAvisoDaAnulacao] = useState<{
    numero: string;
    total: number;
    forma: string;
    jaAnulada: boolean;
  } | null>(null);
  const anularVendaDaLista = async (id: string, motivo: string) => {
    // O realtime pode tirar o cartão do filtro Finalizado antes da resposta.
    // O resultado e a orientação de devolver o dinheiro pertencem à tela.
    const pedido = orders.find((item) => item.id === id);
    const resultado = await anular(id, motivo);
    if (pedido) {
      setAvisoDaAnulacao({
        numero: numeroDoPedido(id),
        total: pedido.total,
        forma: pedido.paymentMethod,
        jaAnulada: resultado.jaAnulada,
      });
    }
    return resultado;
  };

  const [showVisualLoading, setShowVisualLoading] = useState(false);
  useEffect(() => {
    if (loading) {
      const timer = setTimeout(() => setShowVisualLoading(true), 180);
      return () => clearTimeout(timer);
    }
    setShowVisualLoading(false);
  }, [loading]);
  const [dateRange, setDateRange] = useLocalStorage<{
    start: string;
    end: string;
  }>("admin_orders_date_range", {
    start: "",
    end: "",
  });
  // Fim antes do início: o banco devolve lista vazia. A tela avisa (painel de
  // filtros e lista vazia) sem bloquear a digitação nem trocar as datas.
  const periodoEstaInvertido = periodoInvertido(dateRange.start, dateRange.end);
  // Chave NOVA (v2): quem já tinha "all" salvo da versão antiga
  // ("admin_orders_filter") não fica preso nele — a chave antiga é ignorada
  // e o novo padrão ("open") vale uma vez para todo mundo, sem código de
  // migração de dado. Aprovado pelo Gabriel em 20/08/2026: 83 pedidos, 72
  // cancelados (86,7%); "Todos Ativos" não filtrava nada.
  const [filter, setFilter] = useLocalStorage<OrderStatus | "all" | "open">(
    "admin_orders_filter_v2",
    "open",
  );
  // Filtro de payment_status: filtra NO BANCO (migration 20261028000000 —
  // p_payment_status na get_admin_orders_paged): a lista inteira e o total
  // da paginação respeitam o filtro. O recorte em memória
  // (filterOrdersByPaymentStatus, abaixo) é defesa, não a regra.
  const [paymentFilter, setPaymentFilter] =
    useLocalStorage<PaymentStatusFilter>("admin_orders_payment_filter", "all");
  // Filtro de canal (C4.4): filtra NO BANCO (`p_canal` em
  // `get_admin_orders_paged`, migration 20261163000000 — C1.4), mesmo
  // contrato do filtro de pagamento acima. A chave começa com "admin_" e por
  // isso FICA FORA da whitelist do purge de localStorage (src/lib/
  // localStoragePurgeWhitelist.ts) de propósito: é conveniência de tela, não
  // escrita pendente — a purga pode levá-la sem perda nenhuma.
  const [canalFilter, setCanalFilter] = useLocalStorage<
    "all" | "online" | "presencial"
  >("admin_orders_canal_filter", "all");
  // Texto cru ("detailed"/"compact"), o formato que a lojista já tem salvo:
  // por isso não é `useLocalStorage` (ele grava JSON e descartaria o valor
  // cru). Storage cheio ou bloqueado só deixa de lembrar a escolha.
  const [viewMode, setViewMode] = useState<"detailed" | "compact">(() => {
    try {
      const saved = localStorage.getItem("admin_orders_view_mode");
      return saved === "detailed" || saved === "compact" ? saved : "compact";
    } catch {
      return "compact";
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("admin_orders_view_mode", viewMode);
    } catch {
      /* storage cheio ou bloqueado: a escolha vale só nesta sessão */
    }
  }, [viewMode]);

  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const fichaRef = useRef(selectedOrder);
  fichaRef.current = selectedOrder;
  const [loadingDetail, setLoadingDetail] = useState(false);
  // B1 da 2a revisao: inferir erro de !selectedOrder mostrava a tela de
  // erro NO PRIMEIRO QUADRO de toda abertura de pedido (efeito passivo
  // roda depois do paint). detailError so e true quando o catch rodou.
  const [detailError, setDetailError] = useState(false);
  // Com `detailError`: o servidor respondeu que o pedido NÃO EXISTE (link
  // truncado ou de pedido apagado) — não é falha de conexão.
  const [detailNaoExiste, setDetailNaoExiste] = useState(false);
  const prevSelectedOrderRef = useRef<Order | null>(null);
  const {
    ref: viewRef,
    saveScroll,
    resetRestored,
    reiniciarScroll,
  } = useScrollRestoration(
    "admin-orders",
    active ?? false,
    !selectedOrder && orders.length > 0,
  );
  const [currentPage, setCurrentPage] = useLocalStorage<number>(
    "admin_orders_current_page",
    0,
  );
  const itemsPerPage = 12;
  /** O "Limpar Datas": tira o período e volta à primeira página. */
  const limparDatas = useCallback(() => {
    setDateRange({ start: "", end: "" });
    setCurrentPage(0);
  }, [setDateRange, setCurrentPage]);
  const [paginaLidaParaVagas, setPaginaLidaParaVagas] = useState<string>();
  const chaveDosFiltrosParaVagas = JSON.stringify([
    filter,
    searchQuery,
    dateRange.start,
    dateRange.end,
    paymentFilter,
    canalFilter,
  ]);
  const recorteParaVagas = recorteDaListaDePedidos({ searchQuery, dateRange });
  // Não use a lista em cache (ou a do filtro anterior enquanto a nova lê).
  const podeConferirVagas =
    active &&
    !loading &&
    !erroDaListagem &&
    !isOffline &&
    currentPage === 0 &&
    paginaLidaParaVagas === `0:${chaveDosFiltrosParaVagas}` &&
    (filter === "all" || filter === "open" || filter === "pending") &&
    paymentFilter === "all" &&
    canalFilter === "all" &&
    !recorteParaVagas.searchQuery &&
    !recorteParaVagas.endDate;

  // Um aviso de cancelado: o painel abre no pedido citado (`AlertasCancelados`
  // consome). Só ele tem os botões que o aviso manda tocar.
  const [chamadoDoPainel, setChamadoDoPainel] =
    useState<ChamadoDoPainelDeCancelados | null>(null);
  const atenderChamadoDoPainel = useCallback(
    () => setChamadoDoPainel(null),
    [],
  );
  useEffect(() => {
    if (!active) {
      setChamadoDoPainel(null);
      return;
    }
    const recado = consumirPedidoDoPainelDeCancelados();
    if (recado) setChamadoDoPainel(recado);
  }, [active]);
  // O mesmo chamado, vindo da ficha (a tela já está à vista). Relê a lista:
  // quem chega pelo push pode ter um cancelamento de agora há pouco.
  const abrirCanceladosDaFicha = useCallback(
    (pedidoId: string) => {
      void fetchPedidosCancelados(true).catch(() => {});
      setChamadoDoPainel({ pedidoId });
      onNavigate("admin-orders");
    },
    [fetchPedidosCancelados, onNavigate],
  );

  // Atalho do Início ("Ver pedidos em aberto"): abre Pedidos LIMPO. O filtro,
  // a busca, o período, o pagamento, o canal e a página da última visita ficam
  // salvos no aparelho (conveniência de quem abre pelo menu), mas quem toca
  // num atalho para ver os pedidos em aberto e cai numa lista de
  // outro assunto acha que os pedidos sumiram. O recado é de uma vez só e tem
  // validade (src/lib/atalho-do-inicio-para-pedidos.ts); abrir pelo menu só o
  // gera quando o selo de Pedidos está positivo (o menu então abre a lista que
  // o selo conta); sem selo, a preferência salva não é tocada. Como a
  // tela fica montada atrás das outras abas, o gancho é `active` virar `true`
  // (vale também para a primeira abertura). As trocas abaixo cancelam a carga
  // com o filtro antigo que o efeito de carga já agendou (espera de 320 ms).
  useEffect(() => {
    if (!active) return;
    const filtroDoAtalho = consumirPedidoDePedidosSemFiltroAntigo();
    if (!filtroDoAtalho) return;
    setFilter(filtroDoAtalho);
    setPaymentFilter("all");
    setCanalFilter("all");
    setSearchQuery("");
    setDateRange({ start: "", end: "" });
    setCurrentPage(0);
    // A rolagem da última visita (devolvida antes deste efeito) também sai:
    // a lista do atalho abre no topo.
    reiniciarScroll();
  }, [
    active,
    reiniciarScroll,
    setFilter,
    setPaymentFilter,
    setCanalFilter,
    setSearchQuery,
    setDateRange,
    setCurrentPage,
  ]);

  const ordersLengthRef = useRef(orders.length);
  useEffect(() => {
    ordersLengthRef.current = orders.length;
  }, [orders.length]);

  // Removed ref tracking for filter changes in favor of direct state resets

  // Onda F (F3): "Receita Hoje" e "Valor médio por venda" saíram do topo —
  // a receita do dia vive no Início (`painel_inicio`, pelo dia do pagamento)
  // e em Relatórios; o valor médio por venda, em Clientes e Relatórios. O
  // `today_pending` da RPC também saiu: contava o PIX que espera a cliente
  // (ver `useNumerosDosPedidos`).
  //
  // "Finalizados" é `finalizados` do mesmo hook (status='delivered'); veio
  // pra substituir `month.count`, que contava TODOS os pedidos não cancelados
  // dos últimos 30 dias — inclusive os que nunca saíram de "Novo Pedido". É
  // uma contagem de cabeçalho, não mais o `deliveredTotal` da
  // `get_admin_analytics_v2` (a RPC varre pedidos e itens inteiros: rodava a
  // cada página/filtro só para devolver esta contagem e a de pago-e-cancelado).
  // `null`, não `?? 0`: um `0` visível AFIRMA um fato falso ("zero
  // entregues") quando o dado simplesmente não chegou; o travessão não afirma
  // nada. É essa a razão — e NÃO que o travessão sirva de aviso de "dado
  // velho": este é o 4º de 4 cartões de um carrossel com autoplay, então no
  // celular ele aparece ~4 s a cada 16 s, e sinal que passa voando não guarda
  // nada (achado da 2ª revisão, que derrubou a justificativa da 1ª).

  // Pedidos com dinheiro recebido em pedido cancelado. A migration que
  // alimenta este contador conta TRÊS portas desde a `20261021000000`
  // (Task 2 do plano docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md):
  //   payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
  //   AND status = 'cancelled'
  // O texto precisa valer para as três — "pago depois de cancelado" só é
  // verdade na segunda, e "recebido na entrega" é a loja confirmando na
  // mão, sem gateway nenhum (achado 1 da revisão original, achado 2 da
  // Task 3c). O único sinal disso antes era a etiqueta no cartão da lista,
  // que rola para fora de vista conforme chegam pedidos novos — daqui vem
  // o aviso fixo logo abaixo dos cartões de métrica.
  const paidOnCancelledCount = pagoECancelado;
  const alertasNaoConferidos =
    paidOnCancelledCount === null && falhouNosNumeros.pagoECancelado;
  const avisoPagoAposCancelado =
    paidOnCancelledCount === 1
      ? "1 pedido recebeu pagamento e está cancelado"
      : `${paidOnCancelledCount} pedidos receberam pagamento e estão cancelados`;

  // Os dois baldes de mercadoria/estorno devido (Task 5). Achado BLOQUEIA 1
  // da revisão de 26/08/2026: antes derivavam de `orders` — a página já
  // FILTRADA/paginada da tela principal — e com o filtro padrão "Em
  // Aberto" (que exclui `cancelled` no servidor, ver `filter` acima), os
  // dois baldes ficavam SEMPRE vazios, mesmo com pedido cancelado esperando
  // confirmação de retorno. Agora derivam de `pedidosCancelados`: uma
  // consulta PRÓPRIA do hook (`useOrders.fetchPedidosCancelados`), com
  // filtro fixo em `cancelled`, sem busca e sem período — carregada uma vez
  // quando a tela fica ativa (ver o efeito logo abaixo, junto de
  // `loadAllData`) e imune a filtro, busca, período e paginação da tela.
  //
  // `pedidosEsperandoRetorno` usa `precisaConfirmarRetornoDoProduto`, NÃO
  // `baldeDeEstorno`: a alavanca de mercadoria tem que aparecer para todo
  // pedido cancelado-após-envio sem retorno confirmado, pago ou não (achado
  // da revisão de 26/08/2026 — ver o comentário da função). O balde de
  // DINHEIRO (`pedidosParaDevolverAgora`, abaixo) continua exigindo
  // pagamento: `baldeDeEstorno` só devolve `"devolver_agora"` quando
  // `entrou` é verdadeiro, então um pedido nunca pago nunca entra nele.
  const pedidosEsperandoRetorno = useMemo(
    () => pedidosCancelados.filter((o) => precisaConfirmarRetornoDoProduto(o)),
    [pedidosCancelados],
  );
  const pedidosParaDevolverAgora = useMemo(
    () =>
      pedidosCancelados.filter((o) => baldeDeEstorno(o) === "devolver_agora"),
    [pedidosCancelados],
  );
  // L3e' (lacunas de pagamento, 02/10/2026): o estorno que o Mercado Pago
  // JÁ está fazendo em cada pedido do balde (linhas solicitado/
  // em_processamento de order_refunds). Sem isto, "Devolver agora" pedia o
  // total enquanto o app já devolvia — e quem devolvia por fora pagava duas
  // vezes. Só leitura; ver o hook. Rodada 4: o hook recebe os PEDIDOS (id
  // + valorEstornado) — a leitura vale só para o retrato da lista em que foi
  // feita, e expõe `recarregar` (abrir o painel) e `conferirAgora` (o
  // "Já estornei" decide com leitura fresca).
  const estornos = useEstornosEmCursoDosPedidos(pedidosParaDevolverAgora, {
    // G1 (rodada 2): a releitura periódica só com a tela de pedidos ativa.
    ativo: Boolean(active),
  });
  const estornosEmCurso = estornos.porPedido;
  const [confirmandoRetornoIds, setConfirmandoRetornoIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const confirmandoRetornoRef = useRef(new Set<string>());
  const handleConfirmarRetorno = useCallback(
    async (orderId: string) => {
      if (confirmandoRetornoRef.current.has(orderId)) return;
      confirmandoRetornoRef.current.add(orderId);
      setConfirmandoRetornoIds((prev) => adicionarId(prev, orderId));
      try {
        await confirmarRetornoDoProduto(orderId);
      } catch (err) {
        // O hook (`useOrders.confirmarRetornoDoProduto`) já mostra o
        // próprio toast de erro traduzido — não duplicar aviso aqui (mesmo
        // motivo do catch de `handleStatusChange`, acima).
        console.error(
          "[handleConfirmarRetorno] Erro ao confirmar retorno:",
          err,
        );
      } finally {
        confirmandoRetornoRef.current.delete(orderId);
        setConfirmandoRetornoIds((prev) => removerId(prev, orderId));
      }
    },
    [confirmarRetornoDoProduto],
  );

  /**
   * Task 4 do plano docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md
   * — botão no cartão do pedido. Mesmo molde de `handleConfirmarRetorno`
   * acima: `try/catch/finally` com conjunto por pedido para desabilitar cada
   * botão durante a sua chamada. O hook (`useOrders.registrarPagamentoRecebido`)
   * já mostra o próprio toast de erro traduzido — não duplicar aviso aqui
   * (mesmo motivo do catch de `handleConfirmarRetorno`, acima).
   */
  const [registrandoPagamentoIds, setRegistrandoPagamentoIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const registrandoPagamentoRef = useRef(new Set<string>());
  const handleRegistrarPagamento = useCallback(
    async (orderId: string, recebido: boolean) => {
      if (registrandoPagamentoRef.current.has(orderId)) return;
      registrandoPagamentoRef.current.add(orderId);
      setRegistrandoPagamentoIds((prev) => adicionarId(prev, orderId));
      try {
        await registrarPagamentoRecebido(orderId, recebido);
      } catch (err) {
        console.error(
          "[handleRegistrarPagamento] Erro ao registrar pagamento recebido:",
          err,
        );
      } finally {
        registrandoPagamentoRef.current.delete(orderId);
        setRegistrandoPagamentoIds((prev) => removerId(prev, orderId));
      }
    },
    [registrarPagamentoRecebido],
  );

  // A função do hook atualiza só os pedidos que estão em `orders`; a ficha
  // aberta por link/sino de um pedido fora da página carregada vive em
  // `selectedOrder`, um estado à parte que só o evento ao vivo atualizava. Sem
  // o tempo real a lojista registrava o "Recebi" e a ficha seguia oferecendo
  // "Marcar como recebido". Aqui a resposta da gravação (a verdade do banco)
  // é copiada para a ficha — mesmos campos que o hook copia para `orders`, e
  // atualização funcional para não apagar um status que mudou no meio.
  // Falha lança e deixa a ficha como está.
  const registrarPagamentoNaFicha = useCallback(
    async (orderId: string, recebido: boolean) => {
      // Versão da ficha quando o toque partiu: se chegou uma mais nova no
      // meio (evento ao vivo, outro aparelho), a resposta lenta não a apaga.
      const versaoDoToque = Date.parse(fichaRef.current?.updatedAt ?? "");
      const data = await registrarPagamentoRecebido(orderId, recebido);
      setSelectedOrder((prev) =>
        prev?.id === orderId && !(Date.parse(prev.updatedAt) > versaoDoToque)
          ? {
              ...prev,
              // Desfazer: a RPC devolve `payment_status` NULO. Manter o valor
              // anterior deixaria o selo "Recebido na entrega" (e o texto de
              // cancelar "está PAGO") com o recebimento já desfeito.
              paymentStatus: data?.payment_status ?? null,
              pagamentoRecebidoEm: data?.pagamento_recebido_em ?? null,
              pagamentoRecebidoPor: data?.pagamento_recebido_por ?? null,
            }
          : prev,
      );
      return data;
    },
    [registrarPagamentoRecebido],
  );

  // PAINEL-05: número que não se sabe é "—", nunca "0" — um `0` afirma
  // "nenhum pedido" quando a consulta simplesmente falhou.
  const kpiCards = useMemo<readonly KpiCardConfig[]>(
    () => [
      {
        label: "Para preparar",
        value: formatarInteiro(paraPreparar),
        icon: Package,
        accent: "text-violet-300",
        subValue: SUBTITULO_PARA_PREPARAR,
      },
      {
        label: "Aguardando pagamento",
        value: formatarInteiro(aguardandoPagamento),
        icon: Clock,
        accent: "text-orange-300",
        subValue: "PIX ou cartão ainda não pago",
      },
      {
        // A contagem é `status = 'shipping'`, que na retirada na loja se lê
        // "Pronto para retirar" (`rotuloDoStatus`): o cartão diz as duas coisas.
        // Até ~22 caracteres: o rótulo do cartão é `line-clamp-2` e, a 360 px,
        // um texto maior perdia o final cortado pelo clamp.
        label: "A caminho ou retirada",
        value: formatarInteiro(aCaminho),
        icon: Truck,
        accent: "text-cyan-300",
        subValue: "Entrega ou retirada pronta",
      },
      {
        label: "Finalizados",
        value: formatarInteiro(finalizados),
        icon: CheckCircle2,
        accent: "text-emerald-300",
        subValue: "Desde o início · app e balcão",
      },
    ],
    [paraPreparar, aguardandoPagamento, aCaminho, finalizados],
  );

  // Região de aviso do status que a lojista acabou de gravar (ver
  // `handleStatusChange`). Fica montada na lista e na ficha.
  const [avisoDoStatus, setAvisoDoStatus] = useState("");
  // Pedido cuja ficha foi aberta pela lista: na volta, o foco retorna ao
  // botão dele, não ao começo da página.
  const pedidoDaFichaRef = useRef<string | null>(null);
  // Último elemento focado dentro de um cartão da lista, com a ordem dos
  // cartões naquele instante: se ele some (o cartão saiu da lista, ou o
  // "Avançar" virou "Ver detalhes"), o foco vai ao cartão seguinte.
  const focoNaListaRef = useRef<{
    elemento: HTMLElement;
    id: string;
    ordem: string[];
  } | null>(null);
  const tituloDaListaRef = useRef<HTMLHeadingElement>(null);

  const handleSelectOrder = useCallback(
    // Só o id é lido: o "Já estornei" de pedido em dúvida (LOTE-769) abre a
    // ficha com o pedido da lista de cancelados, que não é um `Order` inteiro.
    (order: Pick<Order, "id">) => {
      saveScroll();
      resetRestored();
      pedidoDaFichaRef.current = order.id;
      focoNaListaRef.current = null;
      onNavigate("admin-orders", order.id);
    },
    [onNavigate, saveScroll, resetRestored],
  );

  // Clean back override on order detail to prevent intercepting url popstates
  useEffect(() => {
    if (onSetBackOverride) {
      onSetBackOverride(null);
    }
    return () => {
      if (onSetBackOverride) {
        onSetBackOverride(null);
      }
    };
  }, [onSetBackOverride]);

  // Anotação ou código de rastreio digitados e ainda não salvos (a ficha avisa
  // por `onRascunhoPendente`): o Voltar pergunta antes de jogar o texto fora.
  // Dois caminhos, porque o Voltar chega de dois jeitos:
  //  - seta do cabeçalho: chama o desvio abaixo, e a entrada da ficha no
  //    histórico continua no topo;
  //  - botão/gesto do aparelho: o navegador já consumiu uma entrada, e sem
  //    outra no lugar o App trocaria para a lista ANTES de qualquer pergunta
  //    (o texto iria embora com ou sem aviso). `useVoltarFechaAFolha` empurra
  //    essa entrada ao surgir o rascunho, pergunta no Voltar e a devolve.
  const [rascunhoDaFicha, setRascunhoDaFicha] = useState(false);
  const [perguntandoDescarte, setPerguntandoDescarte] = useState(false);
  // A tela de Pedidos fica montada, inativa, atrás das outras abas do painel:
  // com a aba trocada o Voltar já é da outra aba (nada de engolir o Voltar nem
  // de perguntar por cima dela). Se a ficha fechar sem perguntar (toque em
  // "Pedidos"), o texto fica em `rascunhos-da-ficha` e volta ao reabrir.
  const fichaProtegida = active !== false && rascunhoDaFicha;
  const aoMudarRascunhoDaFicha = useCallback(
    (pendente: boolean) => {
      setRascunhoDaFicha(pendente);
      setRascunhoDePedidoPendente?.(pendente);
      if (!pendente) setPerguntandoDescarte(false);
    },
    [setRascunhoDePedidoPendente],
  );
  // O Voltar do aparelho com a pergunta já na tela vale "continuar digitando".
  useVoltarFechaAFolha(fichaProtegida, () => {
    setPerguntandoDescarte((aberta) => !aberta);
    return false;
  });
  useEffect(() => {
    if (!onSetBackOverride || !fichaProtegida) return;
    onSetBackOverride(() => () => {
      // No Voltar do aparelho este desvio também roda (o App o chama no
      // popstate), mas aí a entrada já foi consumida e quem pergunta é o
      // `useVoltarFechaAFolha`: perguntar aqui de novo desfaria a pergunta.
      if (globalThis.history.state?.folhaDePolitica !== true) return;
      setPerguntandoDescarte(true);
    });
    return () => onSetBackOverride(null);
  }, [fichaProtegida, onSetBackOverride]);

  // Sync selectedOrder with selectedOrderId prop driven by URL
  const lastSelectedOrderIdRef = useRef<string | null | undefined>(undefined);
  // AdminOrdersView-648: guarda o id do pedido já RESOLVIDO (achado em
  // `orders` OU trazido por `fetchSingleOrder`, abaixo). Antes, este efeito
  // reentrava em `fetchSingleOrder` — e acendia o spinner de tela cheia por
  // cima da ficha — toda vez que `orders` ganhava NOVA REFERÊNCIA (recarga
  // silenciosa por visibilidade/reconexão, realtime INSERT/UPDATE de OUTRO
  // pedido), mesmo com `selectedOrderId` intacto. Como a ficha aberta por
  // deep link (pedido fora da página/filtro carregado) nunca aparece em
  // `orders`, isso remontava `<OrderDetail>` do zero a cada mudança alheia,
  // apagando anotação em edição e o diálogo "Recebeu?" (useState local de
  // OrderDetail.tsx). Comparando contra este ref, só refazemos a busca de
  // rede quando o ID realmente muda — `orders` continua na dependência para
  // pegar o pedido assim que ele aparecer na página carregada.
  const resolvedOrderIdRef = useRef<string | null | undefined>(undefined);
  // Revalidação SILENCIOSA da ficha de deep link (ressalva da revisão de
  // 648): como esse pedido não está em `orders`, um UPDATE de realtime
  // sobre ele não chega pela lista — sem isto a ficha congelaria no retrato
  // da primeira busca. O handler de realtime (abaixo) bumpa o contador; o
  // efeito refaz a busca SEM acender o spinner (a ficha continua montada).
  const [revalidacaoDaFicha, setRevalidacaoDaFicha] = useState(0);
  const revalidacaoSilenciosaRef = useRef(false);
  // Id da ficha cuja revalidação silenciosa está NO AR. Quando a lista de
  // pedidos recarrega junto (reconexão), `orders` ganha nova referência, o
  // efeito abaixo roda de novo e a limpeza descarta a busca em andamento; sem
  // isto o efeito, vendo o id já resolvido, voltaria sem refazê-la e a ficha
  // ficaria no retrato antigo. Com isto ele a refaz, também em silêncio.
  const revalidacaoNoArRef = useRef<string | null>(null);
  // O pedido aberto estava em `orders` no passe anterior. Se a lista recarrega
  // sem ele (cancelado em outro aparelho, empurrado para a pagina 2), a ficha
  // o rebusca em silencio em vez de ficar congelada no retrato antigo.
  const estavaNaListaRef = useRef(false);
  const ordersAtualRef = useRef(orders);
  ordersAtualRef.current = orders;
  // Código de rastreio salvo na ficha (usado quando o pedido está fora da
  // lista carregada ou quando o hook da lista ainda não refletiu a escrita).
  const rastreioSalvoNaFichaRef = useRef<
    Map<string, { codigo: string; baseDaLista: string | undefined }>
  >(new Map());
  const aplicarRastreioSalvo = useCallback((pedido: Order): Order => {
    const salvo = rastreioSalvoNaFichaRef.current.get(pedido.id);
    if (!salvo) return pedido;
    const atual = pedido.trackingCode || undefined;
    const codigo = salvo.codigo || undefined;
    if (atual === codigo || atual !== salvo.baseDaLista) {
      rastreioSalvoNaFichaRef.current.delete(pedido.id);
      return pedido;
    }
    return { ...pedido, trackingCode: codigo };
  }, []);
  const aoSalvarRastreioNaFicha = useCallback(
    (orderId: string, trackingCode: string) => {
      const codigo = trackingCode || undefined;
      const naLista = ordersAtualRef.current.find((o) => o.id === orderId);
      const atualizouLista = typeof atualizarRastreioLocal === "function";
      if (atualizouLista) {
        atualizarRastreioLocal(orderId, trackingCode);
      }
      if (atualizouLista && naLista) {
        rastreioSalvoNaFichaRef.current.delete(orderId);
      } else {
        const anterior = rastreioSalvoNaFichaRef.current.get(orderId);
        const baseDaLista = anterior
          ? anterior.baseDaLista
          : (naLista?.trackingCode ??
              (fichaRef.current?.id === orderId
                ? fichaRef.current.trackingCode
                : undefined)) ||
            undefined;
        rastreioSalvoNaFichaRef.current.set(orderId, {
          codigo: trackingCode,
          baseDaLista,
        });
      }
      setSelectedOrder((prev) =>
        prev?.id === orderId ? { ...prev, trackingCode: codigo } : prev,
      );
    },
    [atualizarRastreioLocal],
  );
  useEffect(() => {
    if (!active) return;

    const nextOrder = selectedOrderId
      ? orders.find((o) => o.id === selectedOrderId) || null
      : null;
    const isIdChanged = lastSelectedOrderIdRef.current !== selectedOrderId;
    lastSelectedOrderIdRef.current = selectedOrderId;
    if (isIdChanged) {
      revalidacaoNoArRef.current = null;
      estavaNaListaRef.current = false;
    }

    const updateState = (order: Order | null) => {
      setSelectedOrder(order);
    };

    const triggerUpdate = (order: Order | null) => {
      if (
        isIdChanged &&
        isTransitionSupported &&
        typeof document !== "undefined" &&
        "startViewTransition" in document
      ) {
        document.startViewTransition(() => {
          flushSync(() => {
            updateState(order);
          });
        });
      } else {
        updateState(order);
      }
    };

    // B1+B2 da 3a revisao: limpar AMBOS os estados de detalhe no TOPO do
    // efeito, ANTES dos retornos rapidos — senao "Voltar aos pedidos",
    // "clicar noutro pedido da lista" e o retorno antecipado de um id ja
    // resolvido (linha abaixo) deixavam detailError=true ou loadingDetail=true
    // presos de uma busca ANTERIOR de OUTRO id, e o painel morria ate o F5
    // (a view nunca desmonta por causa do DeferredTabContent).
    setDetailError(false);
    setDetailNaoExiste(false);
    setLoadingDetail(false);

    if (!selectedOrderId) {
      resolvedOrderIdRef.current = null;
      triggerUpdate(null);
      return;
    }

    if (nextOrder) {
      revalidacaoNoArRef.current = null;
      estavaNaListaRef.current = true;
      resolvedOrderIdRef.current = selectedOrderId;
      triggerUpdate(aplicarRastreioSalvo(nextOrder));
      return;
    }

    // Pedido fora da página/filtro carregado (deep link, vindo do sino ou
    // da ficha do cliente). Se ESTE MESMO id já foi resolvido antes (por
    // uma busca anterior que teve sucesso), não refaz a busca nem acende o
    // spinner só porque `orders` mudou de referência por causa de OUTRO
    // pedido — é exatamente isso que desmontava a ficha em edição.
    const revalidar =
      revalidacaoSilenciosaRef.current ||
      revalidacaoNoArRef.current === selectedOrderId ||
      estavaNaListaRef.current;
    revalidacaoSilenciosaRef.current = false;
    estavaNaListaRef.current = false;
    if (resolvedOrderIdRef.current === selectedOrderId && !revalidar) return;

    // Fetch from Supabase if not found locally (e.g., deep link or pagination)
    let isCurrent = true;
    const fetchSingleOrder = async () => {
      // Na revalidação a ficha já está na tela: nada de spinner de tela
      // cheia (era ele que desmontava o OrderDetail em edição).
      if (revalidar) revalidacaoNoArRef.current = selectedOrderId;
      else setLoadingDetail(true);
      setDetailError(false);
      setDetailNaoExiste(false);
      try {
        // Com 15 s sem resposta (conexão pendurada) a busca cai no catch
        // abaixo: aviso + tela de erro com "Voltar". Sem prazo, o spinner de
        // "Carregando Pedido" ficava para sempre, sem saída.
        const { data, error } = await comPrazo(
          Promise.resolve(
            supabase
              .from("marketplace_orders")
              .select(`
            *,
            items:marketplace_order_items(*, product:produtos(imagem_url, imagem_urls)),
            address:user_addresses(*)
          `)
              .eq("id", selectedOrderId)
              .single(),
          ),
          15_000,
        );

        if (error) throw error;
        if (data && isCurrent) {
          const mapped = mapOrderFromDB(data as any);
          resolvedOrderIdRef.current = selectedOrderId;
          rastreioSalvoNaFichaRef.current.delete(selectedOrderId);
          triggerUpdate(mapped);
        }
      } catch (err) {
        console.error("Error fetching single order:", err);
        // Revalidação silenciosa que falhou (rede que acabou de voltar, por
        // exemplo): a ficha que já está na tela fica como está. Trocá-la pela
        // tela de erro apagaria a anotação que a lojista estiver digitando.
        if (isCurrent && !revalidar) {
          // PGRST116 = `.single()` não achou linha; 22P02 = o id do link nem
          // é um uuid (link truncado). Os dois: o pedido não existe.
          const codigoDoErro = (err as { code?: string } | null)?.code;
          const naoExiste =
            codigoDoErro === "PGRST116" || codigoDoErro === "22P02";
          toast.error(
            naoExiste
              ? "Pedido não encontrado"
              : "Erro ao carregar detalhes do pedido",
          );
          setDetailNaoExiste(naoExiste);
          setDetailError(true);
        }
      } finally {
        if (isCurrent) {
          revalidacaoNoArRef.current = null;
          setLoadingDetail(false);
        }
      }
    };

    fetchSingleOrder();
    return () => {
      isCurrent = false;
    };
  }, [
    selectedOrderId,
    orders,
    active,
    revalidacaoDaFicha,
    aplicarRastreioSalvo,
  ]);

  // Ficha de deep link (pedido fora de `orders`): o evento ao vivo é a única
  // atualização dela, e ele se perde com a rede fora ou a aba em segundo plano.
  // Ao a rede voltar e ao a aba voltar a ficar visível, revalida em silêncio
  // pelo mesmo caminho do evento ao vivo (sem spinner, sem desmontar a ficha).
  const revalidarFichaDeLink = useCallback(() => {
    if (!active || !selectedOrderId) return;
    if (resolvedOrderIdRef.current !== selectedOrderId) return;
    if (orders.some((o) => o.id === selectedOrderId)) return;
    revalidacaoSilenciosaRef.current = true;
    setRevalidacaoDaFicha((n) => n + 1);
  }, [active, selectedOrderId, orders]);

  useEffect(() => {
    if (!active || !selectedOrderId) return;
    const aoMudarAVisibilidade = () => {
      if (document.visibilityState === "visible") revalidarFichaDeLink();
    };
    globalThis.addEventListener("online", revalidarFichaDeLink);
    document.addEventListener("visibilitychange", aoMudarAVisibilidade);
    return () => {
      globalThis.removeEventListener("online", revalidarFichaDeLink);
      document.removeEventListener("visibilitychange", aoMudarAVisibilidade);
    };
  }, [active, selectedOrderId, revalidarFichaDeLink]);

  useEffect(() => {
    const container =
      viewRef.current?.closest(".admin-scroll-container") ||
      document.querySelector(".active-scroll-container") ||
      document.querySelector("main");
    if (!container) return;

    const prev = prevSelectedOrderRef.current;
    prevSelectedOrderRef.current = selectedOrder;

    if (selectedOrder && !prev) {
      // Opened details page: scroll container to top
      container.scrollTo({ top: 0, behavior: "smooth" });
      resetRestored();
    }
  }, [selectedOrder, viewRef, resetRestored]);

  // Volta da ficha aberta pela lista: o foco retorna ao botão do pedido. Não
  // tira o foco de quem está digitando ou numa janela aberta.
  useEffect(() => {
    if (selectedOrder) return;
    const id = pedidoDaFichaRef.current;
    if (!id) return;
    pedidoDaFichaRef.current = null;
    const botao = botaoDeAbrirPedido(viewRef.current, id);
    const ativo = document.activeElement;
    if (
      !botao ||
      (ativo instanceof HTMLElement &&
        (ativo.isContentEditable ||
          ativo.closest(
            "input,textarea,select,[role=dialog],[role=alertdialog]",
          )))
    )
      return;
    botao.focus({ preventScroll: true });
  }, [selectedOrder, viewRef]);

  // Ficha aberta por link (aviso no celular, sino), não pela lista: na volta,
  // a lista salva da última visita (outra página, outro filtro, uma busca)
  // podia não ter o pedido, e ele parecia ter sumido. Se ele não está na lista
  // carregada, a volta cai em Todos, página 1, sem busca nem período — como o
  // atalho do Início faz. Aberta pela lista, nada muda: a lojista escolheu
  // aqueles filtros.
  const fichaAbertaPorLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedOrderId) {
      fichaAbertaPorLinkRef.current =
        pedidoDaFichaRef.current === selectedOrderId ? null : selectedOrderId;
      return;
    }
    const id = fichaAbertaPorLinkRef.current;
    fichaAbertaPorLinkRef.current = null;
    if (!id || orders.some((o) => o.id === id)) return;
    setFilter("all");
    setPaymentFilter("all");
    setCanalFilter("all");
    setSearchQuery("");
    setDateRange({ start: "", end: "" });
    setCurrentPage(0);
    reiniciarScroll();
  }, [
    selectedOrderId,
    orders,
    setFilter,
    setPaymentFilter,
    setCanalFilter,
    setSearchQuery,
    setDateRange,
    setCurrentPage,
    reiniciarScroll,
  ]);

  // Scroll position is handled by useScrollRestoration hook

  // Removidas funções bulk status e toggle selecionados para evitar erros de compilação.

  const loadAllData = useCallback(
    (pageToFetch: number, silent = false) => {
      // Mesmo recorte da planilha (exportarCsv): a data vira início/fim do
      // DIA DE BRASÍLIA (o banco roda em UTC e lia "14/10" como 21h de 13/10)
      // e a busca perde o "#" que o app mostra antes do número do pedido.
      const recorte = recorteDaListaDePedidos({ searchQuery, dateRange });
      void loadOrders(
        pageToFetch,
        itemsPerPage,
        // Busca pelo número do pedido procura em TODOS os status (o banco
        // filtra status antes da busca); o filtro da lojista não muda.
        statusDaBuscaDePedidos(filter, searchQuery),
        recorte.searchQuery,
        recorte.startDate,
        recorte.endDate,
        silent,
        // Achado 10 do laudo (29/08): o filtro de pagamento filtra NO BANCO
        // (migration 20261028000000) — a lista inteira e o total da
        // paginação passam a respeitar o filtro, não só a página aberta. O
        // recorte em memória (filterOrdersByPaymentStatus, abaixo) fica
        // como defesa.
        paymentFilter,
        // C4.4: o chip "Balcão" também filtra NO BANCO — mesmo contrato do
        // filtro de pagamento acima.
        canalFilter,
      )?.then((pagina) => {
        // Aborto/erro também retornam vazio; vazio não é prova de cobertura.
        if (pagina?.orders?.length) {
          setPaginaLidaParaVagas(`${pageToFetch}:${chaveDosFiltrosParaVagas}`);
        }
      });
    },
    [
      loadOrders,
      chaveDosFiltrosParaVagas,
      itemsPerPage,
      filter,
      searchQuery,
      dateRange,
      paymentFilter,
      canalFilter,
    ],
  );

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      loadAllData(currentPage, false);
    }, 320);
    return () => clearTimeout(timer);
  }, [currentPage, filter, searchQuery, dateRange, active, loadAllData]);

  // Carrega o painel de mercadoria/estorno (`pedidosCancelados`, acima) UMA
  // VEZ quando a tela fica ativa. As dependências são só `active` e a
  // referência (estável, ver `useOrders.fetchPedidosCancelados`) da própria
  // função — NUNCA `filter`/`searchQuery`/`dateRange`/`currentPage`, que são
  // exatamente as quatro coisas que faziam o painel sumir sozinho (BLOQUEIA
  // 1 da revisão de 26/08/2026). `.catch(() => {})` é defesa redundante: o
  // hook já engole o próprio erro e nunca rejeita esta Promise, mas uma
  // falha aqui não pode, em hipótese nenhuma, derrubar a lista principal de
  // pedidos — o trabalho do dia da lojista.
  useEffect(() => {
    if (!active) return;
    fetchPedidosCancelados().catch(() => {});
  }, [active, fetchPedidosCancelados]);

  // Laudo #2 (L-2): a saída MANUAL do balde de estorno. O item some sozinho
  // só quando o webhook do Mercado Pago atualiza `payment_status` — e o
  // próprio webhook documenta que ninguém jamais observou essa notificação
  // chegar (issue #212). Sem uma porta manual, o card ficava na tela para
  // sempre. A RPC no servidor é guarda de admin; o confirm aqui evita
  // registrar por engano um estorno que ainda não aconteceu.
  const { confirmar, dialogo } = useConfirmarAcao();
  const [estornandoIds, setEstornandoIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const estornandoRef = useRef(new Set<string>());
  const [estornoPorRegistrar, setEstornoPorRegistrar] = useState<{
    id: string;
    valor: number;
    cliente?: string | null;
    abandonou: () => boolean;
  } | null>(null);
  // Rodada 4 (F2c): enquanto a leitura FRESCA do pedido não volta, o botão
  // mostra "Conferindo…" e fica desligado. O ref barra o clique duplo no
  // mesmo tick (o estado só chega ao DOM no próximo render).
  const [conferindoEstornoId, setConferindoEstornoId] = useState<string | null>(
    null,
  );
  const conferindoEstornoRef = useRef(false);
  // B1c (revisão do front): quantas vezes a tela DEIXOU de estar ativa (ou
  // desmontou). O "Já estornei" guarda o número no clique; se mudou durante
  // a leitura fresca, a pergunta não abre — o lojista saiu da tela, e um
  // `confirm` sobre outra tela registraria às cegas. Ele toca de novo.
  const desativacoesDaTelaRef = useRef(0);
  useEffect(() => {
    if (!active) {
      desativacoesDaTelaRef.current += 1;
      setEstornoPorRegistrar(null);
    }
  }, [active]);
  useEffect(
    () => () => {
      desativacoesDaTelaRef.current += 1;
    },
    [],
  );
  const registrarEstornoFeito = async (pedido: {
    id: string;
    total?: number | null;
    customer?: { name?: string | null } | null;
    // D1 (lote C4): venda de balcão nunca passou por gateway nenhum — o
    // `confirm` não pode mandar o lojista abrir o painel do Mercado Pago
    // para um dinheiro que ele recebeu na mão. Opcional: os chamadores de
    // hoje (pedido de canal online) continuam sem passar o campo.
    canal?: CanalDaVenda;
    // Achado 6 (rodada 6): pedido pago na entrega (dinheiro, PIX da loja,
    // maquininha) e depois cancelado também cai em "Devolver agora", mas nunca
    // passou pelo Mercado Pago — a pergunta não pode mandar conferir lá.
    // Opcional: sem o campo, vale a pergunta do Mercado Pago de sempre.
    paymentMethod?: Order["paymentMethod"];
    // Achado A4 (revisão 26/09/2026, rodada 3): o confirm mostrava o TOTAL
    // do pedido, mesmo com parte já devolvida (manual ou pelo ledger do MP)
    // — o lojista confirmava um valor maior do que o que realmente falta.
    valorDevolvidoPorDevolucao?: number;
    valorEstornado?: number;
  }) => {
    if (
      conferindoEstornoRef.current ||
      estornoPorRegistrar ||
      estornandoRef.current.has(pedido.id)
    )
      return;
    const reais = (v: number) =>
      v.toLocaleString("pt-BR", { minimumFractionDigits: 2 });
    // Rodada 4 (F2c): o ponto de DECISÃO nunca usa a leitura da lista —
    // uma devolução que começou depois dela (card "Devolver", outro admin)
    // não muda marketplace_orders e não teria como aparecer. Leitura fresca
    // deste pedido; falha ou prazo estourado = "não conferido", que cai na
    // pergunta do estado desconhecido (rodada 3).
    conferindoEstornoRef.current = true;
    setConferindoEstornoId(pedido.id);
    const desativacoesNoClique = desativacoesDaTelaRef.current;
    // Revisão Opus do #2298: o retrato da LISTA no clique (o que a tela
    // mostrava quando a lojista tocou), só como reserva da dúvida (abaixo).
    const retratoDaLista = estornos.porPedido.get(pedido.id);
    let ledger: EstornoEmCurso;
    try {
      ledger = await estornos.conferirAgora(pedido.id);
    } finally {
      conferindoEstornoRef.current = false;
      setConferindoEstornoId(null);
    }
    // B1c: a tela deixou de estar ativa durante a leitura — abandona sem
    // perguntar e sem registrar. B2b: e AVISA — o toque não pode sumir em
    // silêncio. O <Toaster /> é global (App.tsx), então o aviso aparece na
    // tela para onde ele foi; por isso nomeia "Pedidos". 10 s porque ele
    // está lendo outra coisa; o sonner pausa o tempo com a aba do navegador
    // escondida.
    const abandonou = () => {
      if (desativacoesDaTelaRef.current === desativacoesNoClique) return false;
      toast.info(
        "Conferência interrompida: nada foi registrado. Para registrar o estorno, volte em “Pedidos” e toque de novo em “Já estornei no Mercado Pago”.",
        { duration: 10_000 },
      );
      return true;
    };
    if (abandonou()) return;
    // A lista acompanha o que acabou de ser lido.
    estornos.recarregar();
    const conferido = ledger.tipo === "conferido" ? ledger : null;
    // Leitura fresca que falhou ou estourou o prazo ("não conferido"): a
    // pergunta do estado desconhecido pede o TOTAL e registra. Se a lista já
    // sabia que o pedido estava em dúvida, isso não pode ser esquecido por uma
    // rede ruim: vale o retrato dela. Com a leitura fresca em mãos, só ela
    // decide (o servidor pode ter tirado a dúvida depois do retrato).
    const emDuvida = conferido
      ? conferido.emDuvida
      : retratoDaLista?.tipo === "conferido" && retratoDaLista.emDuvida;
    // LOTE-769: pedido EM DÚVIDA (LOTE-753c, leitura fresca acima) — uma
    // devolução pode já ter saído e só a ficha sabe quanto falta (o
    // `disponivel` de `pedido__saldo_a_estornar`, servidor). As perguntas
    // abaixo afirmam o TOTAL ("JÁ devolveu R$ 100,00"), e o "sim" marca o
    // pedido INTEIRO como devolvido: quem seguia a frase devolvia por fora
    // mais do que faltava, ou fechava o pedido com a dúvida em aberto. Aqui a
    // pergunta não diz valor e a ação ABRE a ficha (o saldo do servidor e as
    // saídas próprias da linha em dúvida); nada é registrado. Sem dúvida, nada
    // muda: as perguntas e o registro de sempre.
    if (emDuvida) {
      const numero = numeroDoPedido(pedido.id);
      const aQuem = pedido.customer?.name
        ? `a ${pedido.customer.name}`
        : "ao cliente";
      const abrir = await confirmar({
        titulo: "Confira o pedido antes de registrar",
        texto: `ATENÇÃO: Uma devolução do pedido #${numero} pode já ter saído (o Mercado Pago não confirmou, ou parte foi devolvida por fora). Esta lista não sabe quanto ainda falta devolver ${aQuem}.\n\nAbra o pedido e confira na ficha quanto ainda falta antes de devolver qualquer valor por fora.\n\nEste botão só abre o pedido: nada é registrado agora.`,
        verbo: "Abrir o pedido",
        voltar: "Cancelar",
      });
      if (!abrir || abandonou()) return;
      handleSelectOrder(pedido);
      return;
    }
    // O que falta devolver SEM descontar o que está em curso (mas já sem o
    // que o MP concluiu depois do retrato da lista, rodada 2/R2): é o valor
    // que o lojista precisa ter devolvido por fora para "Já estornei" ser
    // verdade, porque o registro marca o pedido INTEIRO como devolvido.
    const devidoSemDescontarEmCurso = conferido
      ? valorDevolverAgoraDescontandoLedger(pedido, {
          emCurso: 0,
          concluido: conferido.concluido,
        })
      : valorDevolverAgora(pedido);
    const valor = reais(devidoSemDescontarEmCurso);
    const cliente = pedido.customer?.name || "o cliente";
    // L3e' rodada 2 (R1, revisão do front): com devolução em curso pelo MP,
    // "Já estornei" marca o pedido INTEIRO como estornado. Antes da
    // migration C-S (20261189) o servidor aceita e a linha `solicitado` é
    // recusada pela guarda do executor — um pedido de R$100 com R$30 em
    // curso, confirmado por quem só devolveu R$70 por fora, deixava o
    // cliente com R$70. Depois da C-S, `solicitado` vira `recusado` e
    // `em_processamento` faz o servidor RECUSAR o registro. O texto abaixo é
    // verdadeiro nos dois mundos: "pode ser cancelada", "pode recusar", "ou o
    // cliente pode receber as duas" (POST já saído antes da C-S).
    //
    // Achado 6 (rodada 6): quem recebeu o dinheiro na mão (balcão, ou pedido
    // do site pago na entrega: `paymentMethod` diferente de "online") devolve
    // direto ao cliente — a pergunta (e a leitura do ledger do Mercado Pago
    // que falhou) não tem o que ver com o painel do Mercado Pago. A devolução
    // que o MP já está fazendo (`emCurso`, abaixo) prova que o MP participou e
    // mantém o texto dele.
    const devolucaoDireta =
      pedido.canal === "presencial" ||
      (pedido.paymentMethod !== undefined && pedido.paymentMethod !== "online");
    const perguntaDaDevolucaoDireta = `Confirma que você JÁ devolveu R$ ${valor} para ${cliente} ${
      pedido.canal === "presencial"
        ? "no balcão"
        : "(dinheiro, PIX ou maquininha)"
    }?\n\nIsso marca o pedido como estornado e o remove da lista "Devolver agora".`;
    let pergunta: string;
    if (conferido && conferido.emCurso > 0) {
      const emCurso = reais(conferido.emCurso);
      const descontado = valorDevolverAgoraDescontandoLedger(pedido, conferido);
      // "o app pediu" só quando nenhuma parte veio do próprio MP
      // (`solicitado_por = 'sistema'`, contestação): aí só o genérico é
      // verdade.
      const quemPediu =
        conferido.sistema > 0
          ? `O Mercado Pago tem uma devolução ou disputa em andamento de R$ ${emCurso} neste pedido.`
          : `O app já pediu ao Mercado Pago a devolução de R$ ${emCurso} deste pedido.`;
      // Rodada 4 (F1, revisão financeira): linha TRAVADA (5+ tentativas) não
      // é "dinheiro voltando" — o próprio cron grava "não consegui confirmar
      // … confira no painel do MP". Mandar "esperar terminar" deixava o
      // cliente sem nada quando o MP nunca recebeu o pedido.
      const seDevolveuMenos =
        conferido.semConfirmacao > 0
          ? `Não consegui confirmar a devolução de R$ ${reais(conferido.semConfirmacao)} pelo Mercado Pago. Confira no painel do Mercado Pago antes de confirmar ou de devolver por outro meio.`
          : descontado > 0
            ? `Se você devolveu só R$ ${reais(descontado)} (ou nada), toque em Cancelar e espere a devolução do Mercado Pago terminar; depois confirme.`
            : "Se você não devolveu nada por fora, toque em Cancelar: o dinheiro já está voltando pelo Mercado Pago.";
      pergunta = `ATENÇÃO: ${quemPediu}\n\nSe você confirmar e o registro for aceito, o pedido inteiro passa a contar como devolvido, e essa devolução do Mercado Pago pode ser cancelada. Se ela já estiver saindo, o app pode recusar o registro — ou o cliente pode receber as duas.\n\nConfirme só se você já devolveu a ${cliente}, por fora (PIX, dinheiro ou painel do Mercado Pago), o valor TOTAL de R$ ${valor}. ${seDevolveuMenos}`;
    } else if (devolucaoDireta) {
      pergunta = perguntaDaDevolucaoDireta;
    } else if (!conferido) {
      // Rodada 3: estado DESCONHECIDO (leitura pendente ou falha) — é
      // exatamente quando o lojista não tem como saber se o MP já está
      // devolvendo. Nada de promessa: só o que não deu para conferir, onde
      // conferir, e o valor TOTAL que o registro marca como devolvido.
      pergunta = `ATENÇÃO: Não consegui conferir agora se o Mercado Pago já está devolvendo parte deste pedido. Antes de confirmar, abra o painel do Mercado Pago e veja se há devolução em andamento — se houver, toque em Cancelar.\n\nConfirme só se você já devolveu a ${cliente}, por fora (PIX, dinheiro ou painel do Mercado Pago), o valor TOTAL de R$ ${valor}.\n\nIsso marca o pedido como estornado e o remove da lista "Devolver agora".`;
    } else {
      pergunta = `Confirma que você JÁ devolveu R$ ${valor} para ${cliente} por fora do app?\n\nIsso marca o pedido como estornado e o remove da lista "Devolver agora".`;
    }
    const confirmado = await confirmar({
      titulo: "Registrar que o dinheiro já foi devolvido?",
      texto: pergunta,
      verbo: "Registrar estorno",
      valor: `R$ ${valor}`,
      // As perguntas mandam "tocar em Cancelar" para desistir.
      voltar: "Cancelar",
    });
    // A janela pode ficar aberta um tempo: se a lojista saiu da tela nesse
    // meio-tempo, nada é registrado às cegas (mesma regra da leitura acima).
    if (!confirmado || abandonou()) return;
    if (estornandoRef.current.has(pedido.id)) return;
    setEstornoPorRegistrar({
      id: pedido.id,
      valor: devidoSemDescontarEmCurso,
      cliente: pedido.customer?.name,
      abandonou,
    });
  };

  const gravarEstornoComOrigem = async (origem: OrigemDaSaida) => {
    const alvo = estornoPorRegistrar;
    if (!alvo || alvo.abandonou()) return;
    const pedidoId = alvo.id;
    if (estornandoRef.current.has(pedidoId)) return;
    estornandoRef.current.add(pedidoId);
    setEstornandoIds((prev) => adicionarId(prev, pedidoId));
    // Fecha a folha de escolha assim que o envio parte: o botão deste pedido
    // em AlertasCancelados fica travado em "Registrando..." por `estornandoIds`,
    // permitindo iniciar o estorno de outro pedido em paralelo.
    setEstornoPorRegistrar((atual) => (atual?.id === pedidoId ? null : atual));
    void (async () => {
      try {
        // Prazo só da espera da tela (rede "pendurada"). Estourou: o `catch`
        // abaixo conta que NÃO se sabe se registrou e relê os cancelados. Tocar
        // de novo é seguro: a RPC é idempotente (pedido já estornado devolve ok
        // sem gravar nada de novo).
        const { error } = await aguardarComPrazo(
          // `rpc` devolve um "thenable", não uma Promise: sem isto o tipo do
          // retorno vira `unknown`.
          Promise.resolve(
            supabase.rpc("registrar_estorno_manual_com_origem", {
              p_order_id: pedidoId,
              p_origem_saida: origem,
            }),
          ),
          PRAZO_DAS_ACOES_DO_PEDIDO_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA),
        );
        if (error) {
          // R4 (B1b): a recusa de NEGÓCIO do servidor (SQLSTATE 22023) chega
          // com texto leigo escrito para o lojista — "o Mercado Pago já está
          // devolvendo… faça-a pelo painel do Mercado Pago, nunca por outro
          // caminho" (C-S, 20261189) ou "não tem mais nada a devolver"
          // (20261176). Trocar isso por "Tente de novo" empurrava o lojista
          // a pagar por fora.
          if (
            (error as { code?: string }).code === "22023" &&
            typeof error.message === "string" &&
            error.message.trim() !== ""
          ) {
            console.error("Estorno manual recusado pelo servidor:", error);
            toast.error(error.message);
            void fetchPedidosCancelados(true).catch(() => {});
            pedirRecargaDosNumeros();
            return;
          }
          throw error;
        }
        setSelectedOrder((prev) =>
          prev?.id === pedidoId
            ? { ...prev, paymentStatus: "estornado" }
            : prev,
        );
        marcarPedidoEstornadoLocal?.(pedidoId);
        toast.success(
          "Estorno registrado. Se o pedido ainda aparecer em “Devolver agora”, atualize a lista.",
        );
        void fetchPedidosCancelados(true).catch(() => {});
        pedirRecargaDosNumeros();
      } catch (e) {
        console.error("Erro ao registrar estorno manual:", e);
        if (ehConsultaSemResposta(e) || ehConexaoCaiuSemResposta(e)) {
          // Sem resposta: o estorno pode ter sido registrado. NUNCA dizer que
          // não foi feito; a frase manda conferir e a lista de cancelados é
          // relida SEM esperar (a releitura também pode pendurar e o botão
          // tem de soltar já); a resposta tardia é descartada, nunca vira aviso.
          toast.error(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA);
          void fetchPedidosCancelados(true).catch(() => {});
          pedirRecargaDosNumeros();
        } else {
          toast.error(
            mensagemDeErroDeSessaoDoPainel(e)
              ? "Sua sessão expirou ou você não tem permissão para registrar o estorno. Saia da conta, entre de novo e tente registrar outra vez."
              : "Não consegui registrar o estorno. Tente de novo.",
          );
        }
      } finally {
        estornandoRef.current.delete(pedidoId);
        setEstornandoIds((prev) => removerId(prev, pedidoId));
      }
    })();
  };

  // Estável de propósito: vai para o `<OrderDetail>` (memo) e para o botão
  // do cabeçalho; o id opcional abre uma ficha específica de Devoluções.
  const abrirDevolucoes = useCallback(
    (id?: string) => onNavigate("admin-devolucoes", id),
    [onNavigate],
  );
  // Pedido já conferido abre Devoluções direto na lista das conferidas.
  const abrirDesistencia = useCallback(
    (desistencia?: DesistenciaNoPedido) => {
      if (desistencia?.status === "conferida") pedirDesistenciasConferidas();
      abrirDevolucoes();
    },
    [abrirDevolucoes],
  );

  // Quando o estorno manual (ou a saída total dos 7 dias) é confirmado pela
  // ficha (`EstornoCard`), reflete `estornado` imediatamente na ficha, na
  // lista, nos alertas de cancelados (furando o cache de 5 s) e nos contadores.
  const aoEstornarNaFicha = useCallback(
    (orderId: string) => {
      setSelectedOrder((prev) =>
        prev?.id === orderId ? { ...prev, paymentStatus: "estornado" } : prev,
      );
      marcarPedidoEstornadoLocal?.(orderId);
      void fetchPedidosCancelados(true).catch(() => {});
      pedirRecargaDosNumeros();
    },
    [
      marcarPedidoEstornadoLocal,
      fetchPedidosCancelados,
      pedirRecargaDosNumeros,
    ],
  );

  /**
   * O botão "Ver pedidos" do dropdown de alertas (na pílula antiga era
   * igual — só o contêiner mudou). O botão leva aos
   * CANCELADOS, não a um payment_status específico: a contagem larga cobre
   * as TRÊS portas do contrato ampliado ('pago', 'pago_apos_expirar' e,
   * desde a `20261021000000`, 'recebido_na_entrega' — com status=
   * 'cancelled'), e filtrar por um valor só deixava parte dos pedidos
   * "presos" fora da lista — a etiqueta de cada cartão já marca qual porta é
   * cada um (achado 1 da revisão). Busca e período também são zerados: sem
   * isso um filtro de uma sessão anterior sobrevivia e a lista vinha vazia
   * sem o lojista perceber por quê (achado 2 da revisão).
   *
   * E rola até a lista: sem o scroll, o clique mudava filtros invisíveis e
   * o lojista lia "botão que não funciona" (relato do Gabriel, 02/09).
   */
  const scrollCanceladosTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  useEffect(
    () => () => {
      if (scrollCanceladosTimerRef.current !== null) {
        clearTimeout(scrollCanceladosTimerRef.current);
        scrollCanceladosTimerRef.current = null;
      }
    },
    [],
  );
  const irParaPedidosCancelados = () => {
    setFilter("cancelled");
    setPaymentFilter("all");
    // C4.4: o canal também precisa voltar a "all" aqui — senão um chip
    // "Balcão" deixado ligado numa sessão anterior filtra no banco e some
    // com o pedido de estorno do SITE, recriando o mesmo achado 2 acima
    // (lista vazia sem pista visível do porquê).
    setCanalFilter("all");
    setSearchQuery("");
    setDateRange({ start: "", end: "" });
    setCurrentPage(0);
    if (scrollCanceladosTimerRef.current !== null) {
      clearTimeout(scrollCanceladosTimerRef.current);
    }
    scrollCanceladosTimerRef.current = setTimeout(() => {
      scrollCanceladosTimerRef.current = null;
      document
        .getElementById("admin-pedidos-lista")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  };

  // Reset dialog/modals when view becomes inactive
  useEffect(() => {
    if (!active) {
      if (scrollCanceladosTimerRef.current !== null) {
        clearTimeout(scrollCanceladosTimerRef.current);
        scrollCanceladosTimerRef.current = null;
      }
      setShowHelpModal(false);
      setPainelDeFiltros(null);
      setIsTyping(false);
      setShowVisualLoading(false);
    }
  }, [active]);

  // Auto-refresh when coming back online
  const wasOfflineRef = useRef(isOffline);
  useEffect(() => {
    if (wasOfflineRef.current && !isOffline && active) {
      toast.success("Conexão restabelecida. Atualizando pedidos...", {
        icon: "⚡",
      });
      loadAllData(currentPage);
      // Eventos perdidos enquanto estava sem conexão: confere o topo de novo.
      pedirRecargaDosNumeros();
      setTotalAbsolutoNaLoja((atual) => (atual === 0 ? null : atual));
    }
    wasOfflineRef.current = isOffline;
  }, [isOffline, active, currentPage, loadAllData, pedirRecargaDosNumeros]);

  useEffect(() => {
    aoReconciliarRef.current = () => {
      pedirRecargaDosNumeros();
      revalidarFichaDeLink();
      setTotalAbsolutoNaLoja((atual) => (atual === 0 ? null : atual));
    };
  }, [pedirRecargaDosNumeros, revalidarFichaDeLink]);

  useEffect(() => {
    // Mesma régua de datas da lista. O período só sai se a pessoa clicar.
    function avisarSeForaDoPeriodo(
      aviso: string,
      criadoEm: unknown,
      pedidoPagoId?: string,
    ) {
      const periodo = periodoDaListaEmTexto(dateRange.start, dateRange.end);
      if (!periodo || typeof criadoEm !== "string") return false;

      const recorte = recorteDaListaDePedidos({ searchQuery: "", dateRange });
      if (
        instanteDentroDoPeriodo(criadoEm, recorte.startDate, recorte.endDate)
      ) {
        return false;
      }

      if (pedidoPagoId) {
        const avisados = pedidosPagosAvisadosForaDoPeriodoRef.current;
        if (avisados.has(pedidoPagoId)) return true;
        avisados.add(pedidoPagoId);
      }

      toast.info(
        `${aviso}. Ele não aparece na lista porque você está vendo só os pedidos ${periodo}.`,
        {
          duration: 10_000,
          action: { label: "Ver todos", onClick: limparDatas },
        },
      );
      return true;
    }

    onRealtimeEventRef.current = (payload) => {
      const targetId = payload.new?.id;
      const pagamento = payload.new?.payment_status;
      const pedidoPagoId =
        pagamento === "pago" || pagamento === "pago_apos_expirar"
          ? targetId
          : undefined;
      if (
        targetId &&
        (payload.eventType === "INSERT" || payload.eventType === "UPDATE")
      ) {
        setRecentOrderChanges((prev) => ({
          ...prev,
          [targetId]: payload.eventType,
        }));
        const timerDoDestaque = setTimeout(() => {
          timersDoDestaqueRef.current.delete(timerDoDestaque);
          setRecentOrderChanges((prev) => {
            const next = { ...prev };
            delete next[targetId];
            return next;
          });
        }, 3000);
        timersDoDestaqueRef.current.add(timerDoDestaque);
      }

      // Chegou pedido novo: a loja deixou de ser "vazia". A contagem absoluta
      // (medida só quando a lista aparece vazia) volta a ser medida, senão a
      // tela de loja nova seguia dizendo "Seus pedidos vão aparecer aqui"
      // depois da primeira venda — que nasce "Finalizado" no balcão e não
      // aparece no filtro "Em aberto".
      if (payload.eventType === "INSERT") {
        setTotalAbsolutoNaLoja((atual) => (atual === 0 ? null : atual));
        // Medição que ainda estava no ar foi pedida ANTES do pedido existir:
        // a rodada nova a descarta e mede de novo.
        setRodadaDaMedicaoAbsoluta((n) => n + 1);
      }

      // Reserva online só ganha aviso na confirmação do pagamento (UPDATE).
      if (payload.eventType === "INSERT") {
        if (deveAvisarPedidoNovo(payload.new)) {
          const newId = payload.new?.id;
          const aviso = `Novo pedido recebido! #${numeroDoPedido(newId)}`;
          if (
            !avisarSeForaDoPeriodo(aviso, payload.new?.created_at, pedidoPagoId)
          ) {
            toast.info(aviso, {
              duration: 10_000,
              action: {
                label: "Ver",
                onClick: () => {
                  if (payload.new) handleSelectOrder(payload.new as Order);
                },
              },
            });
          }
        }
      } else if (payload.eventType === "UPDATE") {
        const updatedId = payload.new?.id;
        const newStatus = payload.new?.status as OrderStatus;
        if (updatedId && newStatus === "cancelled") {
          ultimoAvancoRef.current.set(updatedId, "cancelled");
          // O eco do próprio cancelamento não pode apagar a confirmação dele.
          if (
            !eAcaoPropriaDoPedido(updatedId, "cancelled") &&
            typeof toast.dismiss === "function"
          ) {
            toast.dismiss(`status-do-pedido-${updatedId}`);
          }
        }
        // Ficha de deep link aberta para ESTE pedido: revalida em silêncio
        // (ver revalidacaoDaFicha, acima).
        if (
          updatedId &&
          updatedId === selectedOrderId &&
          resolvedOrderIdRef.current === selectedOrderId
        ) {
          revalidacaoSilenciosaRef.current = true;
          setRevalidacaoDaFicha((n) => n + 1);
        }
        // Retirada na loja: "Em Trânsito" se lê "Pronto para retirar". A linha
        // do realtime é crua (snake_case): a regra é a MESMA do mapper.
        const retirada =
          enderecoDeRetiradaDoCustomerData(payload.new?.customer_data) !== "";
        // Só avisa o que a lojista ainda não sabe (ver tipoDoAvisoDoPedido):
        // status igual ao que a tela tinha não é novidade, o que ela mesma
        // acabou de avançar já ganhou o "Status atualizado com sucesso", e
        // sem o "antes" avisa sem afirmar mudança de status.
        const tipoDoAviso = tipoDoAvisoDoPedido(payload);
        if (tipoDoAviso === "pagamento") {
          const aviso = `Pagamento do pedido #${numeroDoPedido(updatedId)} confirmado`;
          if (
            !avisarSeForaDoPeriodo(aviso, payload.new?.created_at, pedidoPagoId)
          ) {
            toast.info(aviso);
          }
        } else if (tipoDoAviso === "generico") {
          // Um UPDATE de rastreio também chega como "pago". Compare as duas
          // horas do servidor; o relógio do aparelho pode estar fora de hora.
          // Sem uma hora válida da transação, use o relógio local sem
          // ampliar a janela: um rastreio tardio não é um novo pagamento.
          const pagoEm = payload.new?.paid_at;
          const commit = payload.commit_timestamp;
          const horaDoServidor =
            typeof commit === "string" ? Date.parse(commit) : Number.NaN;
          const referencia = Number.isFinite(horaDoServidor)
            ? horaDoServidor
            : Date.now();
          const idadeDoPagamento =
            typeof pagoEm === "string"
              ? referencia - Date.parse(pagoEm)
              : Number.NaN;
          const pagamentoRecente =
            idadeDoPagamento >= 0 && idadeDoPagamento <= 2 * 60_000;
          if (
            !pedidoPagoId ||
            payload.old?.payment_status !== undefined ||
            !avisarSeForaDoPeriodo(
              pagamentoRecente
                ? `Pagamento do pedido #${numeroDoPedido(updatedId)} confirmado`
                : "Um pedido fora do período foi atualizado",
              payload.new?.created_at,
              pedidoPagoId,
            )
          ) {
            toast.info(`Pedido #${numeroDoPedido(updatedId)} foi atualizado`);
          }
        } else if (tipoDoAviso === "status") {
          toast.info(
            `Pedido #${numeroDoPedido(updatedId)} atualizado para ${statusConfig[newStatus] ? rotuloDoStatus(newStatus, retirada) : `Status: ${newStatus}`}`,
          );
        }
      }

      // Atualiza apenas os KPIs (listagem já é atualizada reativamente em memória)
      pedirRecargaDosNumeros();
    };
  }, [
    pedirRecargaDosNumeros,
    handleSelectOrder,
    selectedOrderId,
    dateRange,
    limparDatas,
  ]);

  const totalPages = Math.ceil(totalOrders / itemsPerPage);
  const paginatedOrders = useMemo(
    () => filterOrdersByPaymentStatus(orders, paymentFilter),
    [orders, paymentFilter],
  );
  // Desistência dos pedidos na tela (lista e ficha): a lojista não pode
  // enviar o que a cliente já desistiu de receber.
  const {
    porPedido: desistenciasDosPedidos,
    falha: falhaNasDesistencias,
    tentarDeNovo: conferirDesistenciasDeNovo,
  } = useDesistenciasDosPedidos(
    selectedOrder
      ? [selectedOrder.id]
      : paginatedOrders.map((pedido) => pedido.id),
    active !== false,
    selectedOrder?.id ?? null,
  );
  // Cor/tamanho do que separar: uma leitura só para a página inteira.
  const itensDaPagina = useMemo(
    () => paginatedOrders.flatMap((o) => o.items ?? []),
    [paginatedOrders],
  );
  const rotulosDasVariacoes = useRotulosDasVariacoes(itensDaPagina);

  const aoFocarNaLista = (evento: FocusEvent<HTMLElement>) => {
    // O evento do React atravessa portais: foco numa janela do cartão (que
    // mora fora do <article>) não conta, só o que está dentro do cartão.
    const id = evento.target
      .closest("article")
      ?.querySelector<HTMLElement>("[data-abrir-pedido]")?.dataset.abrirPedido;
    if (!id) return;
    focoNaListaRef.current = {
      elemento: evento.target,
      id,
      ordem: paginatedOrders.map((o) => o.id),
    };
  };
  // Sem lista de dependências de propósito: confere a cada desenho da tela se
  // o elemento focado num cartão sumiu e deixou o foco no <body>. Só age
  // nesse caso — nunca rouba o foco de quem está em outro lugar.
  useEffect(() => {
    const foco = focoNaListaRef.current;
    if (!foco || foco.elemento.isConnected || selectedOrder) return;
    const ativo = document.activeElement;
    if (ativo && ativo !== document.body) return;
    focoNaListaRef.current = null;
    const posicao = foco.ordem.indexOf(foco.id);
    const candidatos = [
      foco.id,
      ...foco.ordem.slice(posicao + 1),
      ...foco.ordem.slice(0, Math.max(posicao, 0)).reverse(),
    ];
    const alvo =
      candidatos
        .map((id) => botaoDeAbrirPedido(viewRef.current, id))
        .find((botao) => botao !== null) ?? tituloDaListaRef.current;
    alvo?.focus({ preventScroll: true });
  });

  /** Nome do botão de exportar. O CSV consulta o FILTRO INTEIRO, e a contagem
   *  acompanha esse recorte — nunca o total da página. Desde 12/09/2026 este
   *  texto é o nome ACESSÍVEL do botão (o visível é só "CSV", para o controle
   *  caber na linha da busca), então ele é a única coisa que diz ao lojista
   *  quantos pedidos o arquivo vai trazer. */
  const rotuloExportarCsv = gerandoCsv
    ? "Gerando CSV..."
    : totalOrders > 0
      ? `Exportar CSV (${totalOrders} no filtro)`
      : "Exportar CSV";

  const exportarCsv = async () => {
    if (!contaDoCsv || totalOrders === 0 || exportacaoCsvEmCursoRef.current)
      return;
    const controle = new AbortController();
    exportacaoCsvEmCursoRef.current = controle;
    setGerandoCsv(true);
    try {
      // O MESMO recorte da lista (loadAllData): a planilha não pode exportar
      // um período ou uma busca diferente do que está na tela.
      const recorte = recorteDaListaDePedidos({ searchQuery, dateRange });
      const pedidosDoFiltro = await buscarPedidosDoFiltroParaExportar({
        statusFilter: statusDaBuscaDePedidos(filter, searchQuery),
        searchQuery: recorte.searchQuery,
        startDate: recorte.startDate,
        endDate: recorte.endDate,
        paymentStatus: paymentFilter,
        // C4.4: sem isto, o CSV exportaria um filtro diferente do que está
        // na tela quando o chip "Balcão" está ligado.
        canal: canalFilter,
      });
      if (controle.signal.aborted) return;
      if (pedidosDoFiltro.length === 0) {
        toast.info("Nenhum pedido neste filtro para exportar.");
        return;
      }
      const rotulos = await lerRotulosDasVariacoes(pedidosDoFiltro);
      const carimbo = carimboLocalParaNomeDeArquivo(new Date());
      const arquivo = new Blob([pedidosParaCsv(pedidosDoFiltro, rotulos)], {
        type: "text/csv;charset=utf-8;",
      });
      if (controle.signal.aborted) return;
      const sessaoValida = await aguardarComPrazo(
        sessaoAindaEhDoDono(contaDoCsv),
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        () => erroDeConsultaSemResposta("A sessão não respondeu."),
      );
      if (controle.signal.aborted) return;
      if (!sessaoValida || !contaAindaTemAcessoAdmin(contaDoCsv)) {
        toast.error(
          "A sessão mudou ou você perdeu o acesso ao painel. O CSV não foi baixado.",
        );
        return;
      }
      const url = URL.createObjectURL(arquivo);
      const link = document.createElement("a");
      link.href = url;
      link.download = `pedidos-${carimbo}.csv`;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        // Aguarda o navegador iniciar o download antes de liberar o endereço.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch (erro) {
      if (controle.signal.aborted) return;
      const codigo = (erro as { code?: string } | null)?.code;
      toast.error(
        codigo === "CSV_PEDIDOS_DEMAIS"
          ? "O CSV permite até 5000 pedidos. Reduza o período do filtro."
          : codigo === CSV_SEM_TAMANHO_E_COR
            ? "Não deu para ler o tamanho e a cor das peças, então a planilha não foi gerada. Tente de novo."
            : ehConsultaSemResposta(erro)
              ? "A conexão está lenta. Tente exportar de novo."
              : "Não foi possível gerar o CSV. Tente de novo.",
      );
    } finally {
      exportacaoCsvEmCursoRef.current = null;
      setGerandoCsv(false);
    }
  };

  // Achado 2 do lote 1 (caça-defeitos): `currentPage` vem do localStorage e
  // sobrevive entre sessões. Se a lojista estava na última página e os
  // pedidos dela saíram do filtro (entregues, cancelados, separados),
  // `totalPages` encolhe e a página salva fica fora do intervalo — volta para
  // a última página existente em vez de jogar para a página 1. Espera
  // `isLoaded` (carregamento assentado) antes de agir: durante a busca,
  // `totalPages` pode valer 0 ou 1 momentaneamente com o valor provisório do
  // cache, e corrigir ali derrubaria uma navegação legítima.
  useEffect(() => {
    if (!isLoaded) return;
    if (currentPage > 0 && currentPage >= totalPages) {
      setCurrentPage(Math.max(0, totalPages - 1));
    }
  }, [isLoaded, currentPage, totalPages, setCurrentPage]);

  // O último pedido da última página sai do filtro (finalizado/cancelado):
  // o tempo real o tira da lista na hora, mas o total só encolhe quando a
  // releitura volta — e, nesse intervalo, a página existente aparecia vazia
  // com "Nenhum pedido neste recorte". Quando a página que TINHA pedidos fica
  // sem nenhum, volta uma página já e liga o carregando (consulta imediata).
  // Só olha `orders` (antes do filtro de pagamento em memória): página que o
  // filtro esvaziou continua sendo o vazio honesto. `currentPage >= totalPages`
  // é do efeito acima. Uma página por vez: nunca sobe até a 0 sem necessidade.
  const ultimaPaginaComPedidosRef = useRef(-1);
  useEffect(() => {
    if (orders.length > 0) {
      ultimaPaginaComPedidosRef.current = currentPage;
      return;
    }
    if (
      !isLoaded ||
      erroDaListagem ||
      currentPage === 0 ||
      totalOrders === 0 ||
      currentPage >= totalPages ||
      ultimaPaginaComPedidosRef.current !== currentPage
    ) {
      return;
    }
    setCurrentPage(currentPage - 1);
    loadAllData(currentPage - 1, false);
  }, [
    orders.length,
    isLoaded,
    erroDaListagem,
    currentPage,
    totalOrders,
    totalPages,
    setCurrentPage,
    loadAllData,
  ]);

  // ── A loja tem pedido NENHUM, ou o filtro é que está vazio? ─────────────
  // `totalOrders` do hook é o total da consulta FILTRADA — numa loja vazia
  // com o filtro padrão "Em Aberto" ele é 0, mas o MESMO 0 acontece numa
  // loja cheia de pedidos antigos cujo "Em Aberto" está vazio. Sem essa
  // distinção, o lojista da loja nova recebia "pode ser o filtro..." para
  // uma loja que sequer tem venda (relato do Gabriel, 02/09). Quando a
  // lista aparece vazia, medimos o ABSOLUTO: um COUNT sem filtro nenhum
  // (head count: não baixa linha nenhuma), uma vez por vida do card.
  const [totalAbsolutoNaLoja, setTotalAbsolutoNaLoja] = useState<number | null>(
    null,
  );
  const [falhaNaMedicaoAbsoluta, setFalhaNaMedicaoAbsoluta] = useState(false);
  const [rodadaDaMedicaoAbsoluta, setRodadaDaMedicaoAbsoluta] = useState(0);
  const listaVazia = active && isLoaded && paginatedOrders.length === 0;
  const medicaoAbsolutaPendente =
    listaVazia && totalAbsolutoNaLoja === null && !falhaNaMedicaoAbsoluta;
  useEffect(() => {
    if (!listaVazia || totalAbsolutoNaLoja !== null) return;
    let cancelado = false;
    setFalhaNaMedicaoAbsoluta(false);

    async function medirTotalAbsoluto() {
      try {
        const resultado = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("marketplace_orders")
              .select("*", { count: "exact", head: true }),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          () =>
            erroDeConsultaSemResposta("A contagem de pedidos não respondeu."),
        );
        if (cancelado) return;
        if (!resultado?.error && typeof resultado?.count === "number") {
          setTotalAbsolutoNaLoja(resultado.count);
        } else {
          setFalhaNaMedicaoAbsoluta(true);
        }
      } catch {
        if (!cancelado) setFalhaNaMedicaoAbsoluta(true);
      }
    }

    void medirTotalAbsoluto();
    return () => {
      cancelado = true;
    };
  }, [listaVazia, totalAbsolutoNaLoja, rodadaDaMedicaoAbsoluta]);
  // Lista que passou a ter pedidos desmente o "0": solta a medição velha, e a
  // próxima lista vazia mede de novo (a loja já tem pedido).
  const listaTemPedidos = active && isLoaded && paginatedOrders.length > 0;
  useEffect(() => {
    if (listaTemPedidos && totalAbsolutoNaLoja === 0) {
      setTotalAbsolutoNaLoja(null);
    }
  }, [listaTemPedidos, totalAbsolutoNaLoja]);
  // Aba inativa não recebe eventos ao vivo: solta o 0 para remedir quando a
  // aba voltar a ficar ativa (ex.: primeira venda feita no balcão).
  const remedicaoPorTopoRef = useRef(0);
  useEffect(() => {
    if (!active && totalAbsolutoNaLoja === 0) {
      remedicaoPorTopoRef.current = 0;
      setTotalAbsolutoNaLoja(null);
    }
  }, [active, totalAbsolutoNaLoja]);
  // Contadores do topo mostrando algum pedido também desmentem o 0 quando a
  // venda não caiu no filtro atual nem disparou evento ao vivo. A assinatura
  // evita remedir em laço caso a contagem absoluta continue 0.
  const totalConhecidoNoTopo = [
    paraPreparar,
    aguardandoPagamento,
    aCaminho,
    abertosComPagamentoAConferir,
    finalizados,
    pagoECancelado,
  ].reduce<number>(
    (soma, n) => soma + (typeof n === "number" && n > 0 ? n : 0),
    0,
  );
  useEffect(() => {
    if (totalConhecidoNoTopo === 0) {
      remedicaoPorTopoRef.current = 0;
      return;
    }
    if (
      active &&
      totalAbsolutoNaLoja === 0 &&
      remedicaoPorTopoRef.current !== totalConhecidoNoTopo
    ) {
      remedicaoPorTopoRef.current = totalConhecidoNoTopo;
      setTotalAbsolutoNaLoja(null);
    }
  }, [active, totalConhecidoNoTopo, totalAbsolutoNaLoja]);

  // Abre a conversa com a mensagem da etapa NOVA a partir da confirmação do
  // avanço (ver `handleStatusChange`). O toque pode vir segundos depois:
  // lê a versão mais nova do pedido (código de rastreio salvo no meio) e, se
  // ele já saiu da lista e da ficha, usa a que a confirmação guardou.
  const whatsappDaEtapaRef = useRef<
    (pedido: Order, status: OrderStatus) => void
  >(() => {});
  // Último avanço confirmado de cada pedido. A resposta do envio do aviso
  // pode chegar fora de ordem (A→B e logo B→C): a de B não reescreve a
  // confirmação de C nem monta o WhatsApp com a etapa velha. O cancelamento
  // também grava aqui ("cancelled"), para a resposta de um avanço anterior
  // não oferecer o WhatsApp da etapa abandonada.
  const ultimoAvancoRef = useRef<Map<string, OrderStatus>>(new Map());

  // `silent` é código morto HOJE: o único chamador real é `OrderDetail`
  // (`onStatusChange={pedirMudancaDeStatus}`, abaixo, que o chama com
  // `silent` falso), e `OrderDetailProps.
  // onStatusChange` (OrderDetail.tsx) recebe a origem no 3º argumento, sem
  // `silent` — nenhum clique de verdade passa `true` aqui. Mantido mesmo
  // assim (não removido) porque `updateOrderStatus` do hook já aceita e usa
  // esse parâmetro para outros chamadores (ex.: CheckoutView, no cancelamento
  // automático). Rodada 3 (achado 2 do laudo): a frase antiga aqui prometia
  // que "o guard do catch abaixo já cobre o caso sem precisar lembrar de
  // adicioná-lo depois" — deixou de ser verdade com o `return` do
  // tratamento de `ErroPedidoMudou` (abaixo): quando esse erro tipado é
  // lançado, o `catch` relança ANTES de chegar no `if (silent)
  // toast.error(...)`, então um eventual caminho silencioso próprio que
  // colidisse com `ErroPedidoMudou` NÃO geraria aviso nenhum ali. Isso está
  // certo por desenho (silent = "não incomode a pessoa") e não muda nada
  // hoje — o caminho é código morto, como já dito acima —, mas fica
  // registrado para quem for ligar um caminho silencioso de verdade: não
  // dá pra contar com este guard sem checar o `catch` inteiro primeiro.
  const handleStatusChange = async (
    orderId: string,
    newStatus: OrderStatus,
    statusEsperado?: OrderStatus,
    silent = false,
    // O pagamento que a ficha/cartão mostrava ao abrir a confirmação de
    // CANCELAR (só ela o fotografa). Vai à edge junto com a etapa: o webhook
    // pode ter gravado `pago` enquanto a tela velha dizia "aguardando", e sem
    // esta conferência o cancelamento derrubava uma venda já paga e abria
    // estorno. Ausente (sem foto, pedido sem pagamento) = como sempre.
    pagamentoEsperado?: string,
  ) => {
    // Etapa que a ficha tinha quando o toque partiu: o resultado só é aplicado
    // se ela ainda está nela (ver o `setSelectedOrder` abaixo).
    const etapaDePartida =
      selectedOrder?.id === orderId ? selectedOrder.status : undefined;
    // A mudança foi para a fila offline? Lido do resultado de
    // `updateOrderStatus`, nunca do `isOffline` deste render: a internet pode
    // cair com a pergunta "Cancelar o pedido?" aberta, e o valor capturado
    // ainda diria "online" — o push falhava e a ficha afirmava que a cliente
    // não seria avisada, quando a fila avisa ao sincronizar.
    let guardadoNaFila = false;
    // Hora em que o BANCO gravou a mudança (devolvida por `updateOrderStatus`):
    // é o carimbo de ordem do aviso à cliente, não o relógio deste aparelho.
    // No cancelamento pela edge ela chega DEPOIS (promessa): a ficha não a
    // espera, só o aviso.
    let gravadoNoBancoEm: string | null | Promise<string | null> = null;
    let jaEstavaCancelado = false;
    // Cancelar também é o último passo do pedido, e conta ANTES da gravação:
    // o envio do aviso de um avanço feito logo antes pode responder durante o
    // cancelamento ou depois dele, e não pode reabrir a confirmação com o
    // WhatsApp da etapa abandonada (ver `ultimoAvancoRef`). O valor de antes
    // fica guardado: se o cancelamento falhar, ele volta (ver o `catch`).
    const marcaAntesDoCancelamento = ultimoAvancoRef.current.get(orderId);
    if (newStatus === "cancelled") {
      ultimoAvancoRef.current.set(orderId, newStatus);
    }
    // A RPC VEM PRIMEIRO (PEDIDO-090, #87).
    //
    // Até aqui o push saía ANTES da gravação. Se a RPC falhasse — 401, sessão
    // expirada, pedido já cancelado — o cliente já tinha recebido "seu pedido
    // agora está: Em Trânsito" de uma mudança que não aconteceu, e a tela do
    // admin fazia rollback. Notificação não tem desfazer.
    try {
      // A origem capturada pelo diálogo prevalece sobre o estado atualizado.
      // Sem diálogo, usa a ficha selecionada apenas se for do MESMO pedido.
      const resultado = await updateOrderStatus(
        orderId,
        newStatus,
        undefined,
        silent,
        statusEsperado ??
          (selectedOrder?.id === orderId ? selectedOrder.status : undefined),
        // O "Status atualizado" do avanço sai daqui de baixo, que sabe se a
        // cliente vai ser avisada. `pagamentoEsperado` só segue no cancelamento
        // (o hook só o usa quando o cancelamento vai pela edge).
        {
          avancoConfirmadoPorQuemChamou: true,
          ...(newStatus === "cancelled" && pagamentoEsperado
            ? { pagamentoEsperado }
            : {}),
        },
      );
      guardadoNaFila = resultado === "guardado-na-fila";
      if (typeof resultado === "object" && resultado !== null) {
        gravadoNoBancoEm = resultado.gravadoNoBancoEm;
        jaEstavaCancelado =
          "jaEstava" in resultado && resultado.jaEstava === true;
      }
      haptic.success();

      // Achado 1 (caça-defeitos, Task 4c) — `handleStatusChange` é função
      // comum, não `useCallback`: fecha sobre o `selectedOrder` do render em
      // que foi criada. Desde a Task 4b, `onRegistrarPagamento` (chamado
      // ANTES desta função pelo `OrderDetail.confirmarRecebimentoEAvancar`,
      // com um `await` real de RPC no meio) já pode ter atualizado
      // `pagamentoRecebidoEm` no estado por fora deste fecho; reescrever o
      // objeto a partir do `selectedOrder` CAPTURADO (o de antes daquele
      // `await`) apagava de volta o recebimento que acabou de ser gravado —
      // a ficha voltava a oferecer "Marcar como recebido" como se o
      // dinheiro não tivesse entrado, mesmo com o banco certo. Atualização
      // funcional lê o estado CORRENTE, nunca o capturado, e imuniza este
      // ponto contra qualquer `await` que venha a ser inserido antes dele
      // no futuro.
      // Só se a ficha ainda está na etapa de onde o toque partiu: durante a
      // espera pode ter chegado versão mais nova (outro aparelho avançou ou
      // cancelou; ou o eco deste mesmo toque), e a resposta antiga a desfaria.
      setSelectedOrder((prev) =>
        prev?.id === orderId && prev.status === etapaDePartida
          ? {
              ...prev,
              status: newStatus,
              cancelledAfterShipping: derivarCancelledAfterShipping(
                prev.status,
                newStatus,
                prev.cancelledAfterShipping,
                {
                  retiradaNaLoja: prev.retiradaNaLoja,
                  isAdmin: true,
                  canal: prev.canal,
                },
              ),
            }
          : prev,
      );

      if (newStatus === "cancelled" && typeof toast.dismiss === "function") {
        toast.dismiss(`status-do-pedido-${orderId}`);
      }

      // Coalescida com o eco de tempo real desta mesma ação: uma recarga só.
      pedirRecargaDosNumeros();
    } catch (err: any) {
      haptic.error();
      console.error("[handleStatusChange] Erro ao avançar status:", err);
      // O cancelamento não aconteceu (pago no meio, outro aparelho mexeu): o
      // pedido segue na etapa do avanço, e a resposta do aviso dele volta a
      // valer. Só se a marca ainda é deste cancelamento, e só com CERTEZA:
      // sem resposta o servidor pode ter cancelado (ver
      // `cancelamentoComCertezaNaoAconteceu`).
      if (
        newStatus === "cancelled" &&
        ultimoAvancoRef.current.get(orderId) === "cancelled" &&
        cancelamentoComCertezaNaoAconteceu(err)
      ) {
        if (marcaAntesDoCancelamento === undefined) {
          ultimoAvancoRef.current.delete(orderId);
        } else {
          ultimoAvancoRef.current.set(orderId, marcaAntesDoCancelamento);
        }
      }
      // Rodada 2 (achado 1/3 do laudo, deep link): quando o pedido não
      // está em `orders` (deep link/paginação), a correção que o hook faz
      // em `orders`/`cachedAdminOrders` é um no-op — a ficha aberta é
      // `selectedOrder`, um estado À PARTE que não vem de `orders` nesse
      // caminho. `ErroPedidoMudou` já carrega o status VERDADEIRO
      // (`err.statusVerdadeiro`) e o hook já mostrou o ÚNICO toast — aqui
      // só corrigimos a ficha, SEM toast nenhum (existe teste na casa
      // contra o segundo aviso: admin-orders-status-erro-cru-nao-duplica-
      // toast.test.tsx). Continua relançando o erro, como antes.
      if (err instanceof ErroPedidoMudou) {
        if (err.statusVerdadeiro === "cancelled") {
          ultimoAvancoRef.current.set(orderId, "cancelled");
          if (typeof toast.dismiss === "function") {
            toast.dismiss(`status-do-pedido-${orderId}`);
          }
        }
        // Só se a ficha ainda está na etapa de onde o toque partiu: o status
        // do erro é o da releitura, e durante ela pode ter chegado versão mais
        // nova (outro aparelho avançou, finalizou ou cancelou) — aplicá-lo
        // faria a ficha regredir. Mesma regra do caminho de sucesso acima.
        setSelectedOrder((prev) =>
          prev?.id === orderId && prev.status === etapaDePartida
            ? {
                ...prev,
                status: err.statusVerdadeiro,
                cancelledAfterShipping: derivarCancelledAfterShipping(
                  prev.status,
                  err.statusVerdadeiro,
                  prev.cancelledAfterShipping,
                  {
                    retiradaNaLoja: prev.retiradaNaLoja,
                    // Não sabemos quem cancelou (outro admin ou a cliente):
                    // na dúvida sobre dinheiro, preserva a trava de retorno.
                    isAdmin: false,
                    canal: prev.canal,
                  },
                ),
              }
            : prev,
        );
        throw err;
      }
      // S1 (04/10/2026): o cancelamento pela edge NÃO aconteceu (o hook já
      // mostrou o desfecho). Quando a edge relê o pedido (pago no meio, a
      // cobrança mudou), a ficha passa a mostrar o estado de verdade — sem
      // toast extra. Nunca marca cancelado: isso só vem da resposta da edge.
      if (err instanceof ErroCancelamentoNaoConcluido && err.pedido) {
        const relido = err.pedido;
        const statusRelido =
          typeof relido.status === "string"
            ? (relido.status as OrderStatus)
            : undefined;
        if (statusRelido === "cancelled") {
          ultimoAvancoRef.current.set(orderId, "cancelled");
          if (typeof toast.dismiss === "function") {
            toast.dismiss(`status-do-pedido-${orderId}`);
          }
        }
        setSelectedOrder((prev) =>
          prev?.id === orderId
            ? {
                ...prev,
                ...(statusRelido
                  ? {
                      status: statusRelido,
                      cancelledAfterShipping: derivarCancelledAfterShipping(
                        prev.status,
                        statusRelido,
                        prev.cancelledAfterShipping,
                        {
                          retiradaNaLoja: prev.retiradaNaLoja,
                          isAdmin: false,
                          canal: prev.canal,
                        },
                      ),
                    }
                  : {}),
                ...(typeof relido.paymentStatus === "string"
                  ? {
                      paymentStatus:
                        relido.paymentStatus as Order["paymentStatus"],
                    }
                  : {}),
              }
            : prev,
        );
      }
      // `useOrders.updateOrderStatus` (catch de useOrders.ts, por volta da
      // linha 1115) já mostra o PRÓPRIO toast traduzido via
      // `mensagemAmigavelErroAtualizacaoStatus` sempre que `!silent` — mostrar
      // de novo aqui, mesmo traduzido, empilharia um SEGUNDO aviso para o
      // mesmo clique. Antes deste conserto o segundo aviso lia `err?.message`
      // cru (achado 1 da revisão do commit ec4cbdd): a lojista via a frase
      // amigável e, por cima, o texto bruto do Postgres/RPC (ex.:
      // "duplicate key value violates unique constraint
      // \"marketplace_order_history_pkey\"").
      //
      // O toast AQUI só dispara quando `silent` é `true` — a única situação
      // em que o hook ficou CALADO de propósito, e por isso este seria o
      // ÚNICO aviso visível. Sem esta ressalva, o caminho `silent` ficaria
      // sem nenhum aviso de erro.
      if (silent) {
        toast.error("Erro ao atualizar status do pedido", {
          description: mensagemAmigavelErroAtualizacaoStatus(err),
        });
      }
      throw err;
    }

    if (silent || guardadoNaFila) return;

    // O pedido pode não estar na página carregada: quando o admin chega por
    // deep link, `orders` traz só a página atual e o `find` devolve undefined.
    // Antes disso significava "nenhum push, sem aviso nenhum" — o lojista
    // achava que o cliente tinha sido avisado.
    const alvo =
      orders?.find((o) => o.id === orderId) ??
      (selectedOrder?.id === orderId ? selectedOrder : undefined);

    // O cartão pode sair da lista ("Em Aberto" sem finalizados) e a barra da
    // ficha some ao finalizar: quem usa leitor de tela ouve o status novo.
    setAvisoDoStatus(
      `Pedido #${numeroDoPedido(orderId)} agora está ${rotuloDoStatus(newStatus, alvo?.retiradaNaLoja)}.`,
    );

    if (!alvo) {
      toast.warning("Status atualizado, mas o cliente não foi avisado", {
        description:
          "Não foi possível identificar o dono deste pedido nesta tela. Abra o pedido pela lista e avise pelo WhatsApp.",
      });
      return;
    }

    // Confirmação da mudança de status (avanço ou cancelamento). Diz se a
    // cliente recebe o aviso automático e oferece o WhatsApp com a mensagem da
    // etapa nova: o cartão sai da lista logo depois da mudança num filtro de
    // status. Um id por pedido: quando a resposta do envio mostra que a
    // cliente não ativou os avisos, a MESMA confirmação passa a dizer isso, em
    // vez de empilhar outra.
    const ehAvanco = newStatus !== "cancelled";
    const tituloDaConfirmacao = ehAvanco
      ? "Status atualizado com sucesso"
      : jaEstavaCancelado
        ? "Este pedido já estava cancelado."
        : "Pedido cancelado.";
    const tituloSemAviso = ehAvanco
      ? "Status atualizado."
      : jaEstavaCancelado
        ? "Este pedido já estava cancelado."
        : "Pedido cancelado.";
    const idDaConfirmacao = `status-do-pedido-${orderId}`;
    const temWhatsapp = !!linkWhatsappDoCliente(alvo.customer?.whatsapp);
    const acaoDoWhatsapp = (label: string) =>
      temWhatsapp
        ? {
            label,
            onClick: () => whatsappDaEtapaRef.current(alvo, newStatus),
          }
        : undefined;
    const semAvisoAutomatico = (motivo: string, semTelefone: string) =>
      toast.success(tituloSemAviso, {
        id: idDaConfirmacao,
        description: temWhatsapp
          ? `${motivo}: mande pelo WhatsApp.`
          : semTelefone,
        action: acaoDoWhatsapp("WhatsApp"),
        ...(temWhatsapp ? { duration: 8000 } : {}),
      });

    // Pedido de convidado não tem para quem mandar push: o canal dele é o
    // WhatsApp, e a confirmação diz isso (no avanço e no cancelamento).
    if (!alvo.userId) {
      ultimoAvancoRef.current.set(orderId, newStatus);
      semAvisoAutomatico(
        "A cliente não recebe aviso automático",
        "A cliente não recebe aviso automático deste pedido.",
      );
      return;
    }

    // Rótulo curto, o mesmo da outra confirmação: o Sonner não deixa o botão
    // encolher, e "Avisar pelo WhatsApp" deixava ~5 px para o título num
    // celular pequeno com letra grande (uma coluna de letras, ~490 px).
    toast.success(tituloDaConfirmacao, {
      id: idDaConfirmacao,
      action: acaoDoWhatsapp("WhatsApp"),
      ...(temWhatsapp ? { duration: 8000 } : {}),
    });
    ultimoAvancoRef.current.set(orderId, newStatus);
    // O status JÁ está gravado e o aviso ao cliente é secundário: não o
    // esperamos aqui, senão o botão do pedido ficava em "Processando..." pelo
    // tempo do envio (sem limite, com sinal ruim). A falha segue dando o aviso
    // amarelo, dentro da própria função.
    void avisarOClienteDoStatus(
      orderId,
      newStatus,
      alvo,
      gravadoNoBancoEm,
      () => {
        if (ultimoAvancoRef.current.get(orderId) !== newStatus) return;
        semAvisoAutomatico(
          "A cliente não ativou os avisos no celular",
          "A cliente não ativou os avisos no celular.",
        );
      },
    );
  };

  // A porta de entrada da ficha e dos cartões. O 4º argumento deles é o
  // pagamento fotografado ao abrir a confirmação de cancelar; o 4º de
  // `handleStatusChange` é o `silent` (sempre falso aqui, ver o comentário
  // acima dela) — por isso a ponte, em vez de passar a função direto.
  const pedirMudancaDeStatus = (
    orderId: string,
    newStatus: OrderStatus,
    statusEsperado?: OrderStatus,
    pagamentoEsperado?: string,
  ) =>
    handleStatusChange(
      orderId,
      newStatus,
      statusEsperado,
      false,
      pagamentoEsperado,
    );

  const handleWhatsApp = useCallback(
    (order: Order) => {
      if (isOffline) {
        toast.error("Operação não permitida offline.", {
          description: "Contatos via WhatsApp exigem conexão com a internet.",
        });
        return;
      }
      // O CHECK do banco aceita SEIS status (inclui 'new', histórico —
      // migrado para 'pending' pela 20260327000003, 0 pedidos hoje), o
      // `OrderStatus` só conhece os CINCO. `rotuloDoStatusParaACliente` cai em
      // "Recebido" para o que não conhece, e NUNCA devolve o valor cru do
      // banco, em inglês, dentro da mensagem que a lojista manda para a
      // cliente. O nome é o do app da cliente, não o do painel.
      const message = mensagemDoStatusNoWhatsapp({
        // Venda de balcão gravada com o literal de "sem nome": o mesmo nome
        // que o recibo mostra, nunca "Olá Venda no balcão!".
        nomeDoCliente: nomeDaClienteNoPedido(order),
        numeroDoPedido: numeroDoPedido(order.id),
        rotuloDoStatus: rotuloDoStatusParaACliente(
          order.status,
          order.retiradaNaLoja,
        ),
        nomeDaLoja: storeNameDaLoja,
        status: order.status,
        retiradaNaLoja: order.retiradaNaLoja,
        codigoDeRastreio: order.trackingCode,
        enderecoDeRetirada: order.enderecoDeRetirada,
        horarioDeAtendimento: config.businessHours,
      });

      // Laudo 0109 (A-7): número sem DDD+numero não abre conversa válida.
      // O util decide: sem link, o toque não abre janela nenhuma.
      const link = linkWhatsappDoCliente(order.customer?.whatsapp);
      if (!link) return;
      const url = `${link}?text=${encodeURIComponent(message)}`;
      abrirWhatsapp(url);
    },
    [config.businessHours, isOffline, storeNameDaLoja],
  );
  useEffect(() => {
    whatsappDaEtapaRef.current = (pedido, status) => {
      const naLista = orders.find((o) => o.id === pedido.id);
      const naFicha =
        selectedOrder?.id === pedido.id ? selectedOrder : undefined;
      const nosCancelados = pedidosCancelados.find((o) => o.id === pedido.id);
      const maisNovo = naLista ?? naFicha ?? nosCancelados ?? pedido;
      const ultimoGravado = ultimoAvancoRef.current.get(pedido.id);

      // O clique pode chegar segundos depois, quando o pedido já foi cancelado
      // ou avançou de novo (nesta tela, em outro aparelho ou pela cliente):
      // nunca sobrescreve a situação mais nova com a etapa antiga do toast.
      const statusAtual: OrderStatus =
        naLista?.status === "cancelled" ||
        naFicha?.status === "cancelled" ||
        nosCancelados?.status === "cancelled" ||
        ultimoGravado === "cancelled"
          ? "cancelled"
          : naFicha &&
              naFicha.status !== pedido.status &&
              naFicha.status !== status
            ? naFicha.status
            : naLista &&
                naLista.status !== pedido.status &&
                naLista.status !== status
              ? naLista.status
              : ultimoGravado && ultimoGravado !== status
                ? ultimoGravado
                : status;

      if (statusAtual === "cancelled" && status !== "cancelled") {
        toast.info(
          "Este pedido foi cancelado. Abra o pedido para conferir antes de avisar a cliente.",
        );
        return;
      }

      handleWhatsApp({
        ...aplicarRastreioSalvo(maisNovo),
        status: statusAtual,
      });
    };
  });

  // Removed early return loading block to prevent visual layout shifts

  // PAINEL-03: a guarda antiga `(loadingDetail || !selectedOrder)` mantinha o
  // spinner PARA SEMPRE quando o fetch falhava — `selectedOrder` ficava null e
  // `loadingDetail` já tinha voltado a false. Agora: loading = spinner; fetch
  // concluído sem resultado = tela de erro com botão de voltar.
  if (selectedOrderId && loadingDetail) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center bg-admin-bg text-white">
        <div className="relative size-16">
          <div className="absolute inset-0 animate-ping rounded-full border-2 border-amber-500/10 duration-1000" />
          <div className="size-16 animate-spin rounded-full border-2 border-amber-500/10 border-t-amber-500" />
          <div className="absolute inset-4 flex items-center justify-center rounded-full border border-admin-border bg-zinc-900">
            <span className="size-2.5 animate-pulse rounded-full bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.8)]" />
          </div>
        </div>
        <div className="mt-6 flex flex-col items-center gap-1.5 text-center">
          <p className="animate-pulse text-[11px] font-black uppercase tracking-[0.2em] text-amber-500">
            Carregando Pedido
          </p>
          <p className="text-[11px] font-bold uppercase leading-none tracking-widest text-zinc-500">
            Aguarde um instante
          </p>
        </div>
        {dialogo}
      </div>
    );
  }

  if (selectedOrderId && !loadingDetail && detailError) {
    // PAINEL-03: fetch concluiu sem resultado — erro de rede, id inválido,
    // ou sessão expirou. Antes: spinner eterno; agora: erro + voltar.
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center bg-admin-bg text-white">
        <div className="flex size-16 items-center justify-center rounded-full border border-red-500/20 bg-red-500/10">
          <svg
            className="size-8 text-red-400"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={1.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
            />
          </svg>
        </div>
        <div className="mt-6 flex flex-col items-center gap-1.5 text-center">
          <p className="text-[11px] font-black uppercase tracking-[0.2em] text-red-400">
            {detailNaoExiste
              ? "Pedido não encontrado"
              : "Não foi possível carregar"}
          </p>
          <p className="max-w-[240px] text-[11px] font-bold uppercase leading-none tracking-widest text-zinc-500">
            {detailNaoExiste
              ? "Este pedido não existe ou o link está incompleto"
              : "Verifique a conexão e tente novamente"}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {!detailNaoExiste && (
              <button
                type="button"
                onClick={() => setRevalidacaoDaFicha((n) => n + 1)}
                className="min-h-11 rounded-lg bg-amber-500 px-4 py-2 text-[11px] font-black uppercase tracking-widest text-zinc-950 transition-colors hover:bg-amber-400"
              >
                Tentar de novo
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate("admin-orders")}
              className="min-h-11 rounded-lg border border-solid border-admin-border bg-white/5 px-4 py-2 text-[11px] font-black uppercase tracking-widest text-white transition-colors hover:border-amber-500/30 hover:bg-amber-500/10"
            >
              Voltar aos pedidos
            </button>
          </div>
        </div>
        {dialogo}
      </div>
    );
  }

  const regiaoDoAvisoDoStatus = (
    <p
      id="aviso-do-status-do-pedido"
      role="status"
      aria-atomic="true"
      className="sr-only"
    >
      {avisoDoStatus}
    </p>
  );

  if (selectedOrder) {
    return (
      <LocalErrorBoundary>
        <div className="duration-300 animate-in fade-in slide-in-from-bottom-2">
          <OrderDetail
            active={active}
            order={selectedOrder}
            onStatusChange={pedirMudancaDeStatus}
            isOffline={isOffline}
            onRegistrarPagamento={registrarPagamentoNaFicha}
            storeName={storeNameDaLoja}
            onAbrirDevolucoes={abrirDevolucoes}
            onAbrirCancelados={
              precisaConfirmarRetornoDoProduto(selectedOrder) ||
              baldeDeEstorno(selectedOrder) === "devolver_agora"
                ? abrirCanceladosDaFicha
                : undefined
            }
            onRascunhoPendente={aoMudarRascunhoDaFicha}
            onEstornado={aoEstornarNaFicha}
            onTrackingSaved={aoSalvarRastreioNaFicha}
            onWhatsApp={handleWhatsApp}
            desistencia={desistenciasDosPedidos.get(selectedOrder.id)}
            falhaNaDesistencia={falhaNasDesistencias}
            onConferirDesistenciaDeNovo={conferirDesistenciasDeNovo}
            onAbrirDesistencia={abrirDesistencia}
          />
        </div>
        {regiaoDoAvisoDoStatus}
        {dialogo}
        <AlertDialog
          open={perguntandoDescarte && fichaProtegida}
          onOpenChange={(aberta) => !aberta && setPerguntandoDescarte(false)}
        >
          <AlertDialogContent
            data-testid="descartar-rascunho-da-ficha"
            overlayClassName="z-[130]"
            className="z-[130] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-3xl border border-admin-border bg-zinc-950"
          >
            <AlertDialogHeader>
              <AlertDialogTitle className="text-lg font-black tracking-tight text-white">
                Descartar o que você digitou?
              </AlertDialogTitle>
              <AlertDialogDescription className="text-sm leading-relaxed text-zinc-300">
                A anotação ou o código de rastreio que você digitou ainda não
                foi salvo. Se sair agora, o texto se perde.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="mt-2 gap-2">
              <AlertDialogCancel className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-sm font-semibold text-white hover:bg-white/10">
                Continuar digitando
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  esquecerRascunhosDoPedido(selectedOrder.id);
                  onNavigate("admin-orders");
                }}
                className="min-h-11 rounded-xl border border-solid border-red-900/60 bg-transparent px-4 text-sm font-semibold text-red-300 hover:bg-red-950/40"
              >
                Descartar e sair
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </LocalErrorBoundary>
    );
  }

  const opcoesDeStatus = [
    { status: "open", label: "Em Aberto" },
    { status: "all", label: "Todos" },
    ...Object.entries(statusConfig).map(([status, cfg]) => ({
      status,
      label: cfg.label,
    })),
  ].map(({ status, label }) => ({
    valor: status,
    rotulo: label,
    ariaLabel: `Status do pedido: ${label}`,
    selecionada: filter === status,
    cor: STATUS_ORDER_COLORS.get(status),
    // O total é do recorte atual, nunca uma contagem global de cada status.
    // Na busca pelo número a lista vem de todos os status: o total não é
    // deste chip, então não aparece nele.
    quantidade:
      filter === status && !ehBuscaPorNumeroDoPedido(searchQuery)
        ? totalOrders
        : undefined,
    onClick: () => {
      setFilter(status as typeof filter);
      setCurrentPage(0);
    },
  }));

  return (
    <div
      ref={viewRef}
      className="pedidos-tela pb-admin h-auto bg-admin-bg font-sans text-white lg:pb-12"
    >
      <header className="pedidos-cabecalho admin-topo-cabecalho flex h-[76px] items-center justify-between gap-3 px-5 max-[360px]:grid max-[360px]:h-auto max-[360px]:grid-cols-[minmax(0,1fr)_44px_44px] max-[360px]:gap-2 max-[360px]:py-4 min-[361px]:max-[390px]:gap-2 min-[361px]:max-[390px]:px-3">
        <div className="min-w-0">
          <AdminPageHeader
            titulo={NOMES_DO_PAINEL["admin-orders"]}
            propsDoTitulo={{ ref: tituloDaListaRef, tabIndex: -1 }}
          />
          <div className="mt-1 flex items-center gap-2">
            <PontoDeOperacao sincronizando={!isLoaded} />
            <span className="text-xs text-zinc-400">
              {isOffline
                ? "Sem conexão"
                : !isLoaded
                  ? "Sincronizando pedidos…"
                  : "Pedidos da loja"}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 max-[360px]:contents min-[361px]:max-[390px]:gap-1">
          <button
            type="button"
            ref={devolucoesBotaoRef}
            aria-label={rotuloBotaoDevolucoes(
              devolucoesAbertas,
              desistenciasPorContato,
            )}
            title="Devoluções"
            onClick={() => abrirDevolucoes()}
            className={cn(
              BOTAO_PEDIDOS,
              "relative h-11 shrink-0 gap-1.5 rounded-full px-3.5 text-[13px] max-[360px]:order-1 max-[360px]:col-span-3 max-[360px]:justify-self-end",
            )}
          >
            <Undo2 aria-hidden="true" className="size-[18px]" />
            <span>Devoluções</span>
            {totalSeloDevolucoes > 0 && (
              <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-zinc-950">
                {totalSeloDevolucoes}
              </span>
            )}
          </button>
          <div className="[&_.text-amber-500]:text-orange-300 [&_.text-zinc-500]:text-zinc-400 [&_.tracking-widest]:tracking-normal [&_.truncate]:overflow-visible [&_.truncate]:text-clip [&_.truncate]:whitespace-normal [&_.uppercase]:normal-case [&_[data-testid=alertas-cancelados-alavanca]]:size-11 [&_[data-testid=alertas-cancelados-alavanca]]:rounded-2xl [&_[data-testid=alertas-cancelados-alavanca]]:border-admin-border-strong [&_[data-testid=alertas-cancelados-alavanca]]:bg-admin-raised [&_[data-testid=alertas-cancelados-alavanca]]:text-red-300 [&_[data-testid=alertas-cancelados-badge]]:bg-red-300 [&_[id=alertas-cancelados-conteudo]]:rounded-[24px] [&_[id=alertas-cancelados-conteudo]]:bg-admin-raised [&_button]:min-h-11">
            <AlertasCancelados
              active={active}
              chamado={chamadoDoPainel}
              onChamadoAtendido={atenderChamadoDoPainel}
              pagoCanceladoCount={paidOnCancelledCount ?? 0}
              avisoPagoAposCancelado={avisoPagoAposCancelado}
              onTentarConferirAlertas={
                alertasNaoConferidos ? recarregarOsNumeros : undefined
              }
              focoSemAlertasRef={devolucoesBotaoRef}
              pedidosEsperandoRetorno={pedidosEsperandoRetorno}
              pedidosParaDevolverAgora={pedidosParaDevolverAgora}
              estornosEmCurso={estornosEmCurso}
              incompleto={pedidosCanceladosIncompleto}
              foraDaJanela={canceladosForaDaJanela}
              onIncluirAntigos={() => {
                void buscarTambemCanceladosAntigos();
              }}
              confirmandoRetornoId={confirmandoRetornoIds}
              onConfirmarRetorno={handleConfirmarRetorno}
              estornandoId={estornandoIds}
              conferindoEstornoId={conferindoEstornoId}
              onAbrir={estornos.recarregar}
              onRegistrarEstorno={registrarEstornoFeito}
              onVerPedidos={irParaPedidosCancelados}
            />
          </div>
          <button
            type="button"
            aria-label="Guia de Ajuda e Explicações"
            title="Guia de Ajuda e Explicações"
            onClick={() => setShowHelpModal(true)}
            className={`${BOTAO_PEDIDOS} size-11 min-h-11 min-w-11 p-0`}
          >
            <HelpCircle aria-hidden="true" className="size-5" />
          </button>
        </div>
      </header>

      <div className="admin-topo-conteudo px-5">
        {active && (
          <div className="admin-topo-resumo">
            <LocalErrorBoundary>
              <MetricasDoPainel
                titulo="Métricas de Pedidos"
                nota={
                  avisoPagamentoAConferir ? (
                    <span
                      role="status"
                      data-aviso="pagamento-a-conferir"
                      title={avisoPagamentoAConferir}
                    >
                      <SeloDeStatus
                        tom="atencao"
                        className="max-w-full py-0 align-middle text-[11px] leading-5 text-amber-400"
                      >
                        {avisoPagamentoAConferir}
                      </SeloDeStatus>
                    </span>
                  ) : (
                    "Para preparar: só pedidos com pagamento liberado."
                  )
                }
                onEntender={() => setShowHelpModal(true)}
                legendasDoResumo={[
                  "Para preparar",
                  "Aguardando pagamento",
                  "A caminho ou retirada",
                  "Finalizados",
                ]}
                cards={kpiCards}
              />
            </LocalErrorBoundary>
            {filter === "open" && (
              // LOTE-783: recolhida numa linha discreta (antes eram 3 linhas
              // grandes entre o cartão e a busca).
              <AjudaRecolhivel rotulo="O que aparece em Em Aberto">
                Em Aberto também mostra pedidos aguardando pagamento, a caminho
                ou prontos para retirada. O número Para preparar não inclui
                esses pedidos.
              </AjudaRecolhivel>
            )}
          </div>
        )}
        <BarraDeBusca
          id="orders-search"
          rotulo="Buscar pedidos"
          placeholder="Buscar pedido, cliente…"
          value={searchQuery}
          onChange={(val) => {
            setSearchQuery(val);
            setCurrentPage(0);
          }}
          onTyping={setIsTyping}
          carregando={!isLoaded || isTyping}
          modo={viewMode}
          onMudarModo={setViewMode}
          nomeFiltros="Filtros e ferramentas"
          filtrosAbertos={painelDeFiltros !== null}
          onAbrirFiltros={() => setPainelDeFiltros("ferramentas")}
          filtrosAtivos={
            Number(Boolean(dateRange.start || dateRange.end)) +
            Number(canalFilter !== "all") +
            Number(paymentFilter !== "all")
          }
          grupo="Status do pedido"
          opcoes={opcoesDeStatus}
        >
          {(dateRange.start ||
            dateRange.end ||
            canalFilter !== "all" ||
            paymentFilter !== "all") && (
            <div className="flex shrink-0 gap-2">
              {[
                {
                  ativo: Boolean(dateRange.start || dateRange.end),
                  nome: "Limpar Datas",
                  rotulo: `${dateRange.start ? dateRange.start.split("-").reverse().join("/") : "Início"} – ${dateRange.end ? dateRange.end.split("-").reverse().join("/") : "Fim"}`,
                  limpar: () => setDateRange({ start: "", end: "" }),
                },
                {
                  ativo: canalFilter !== "all",
                  nome: "Limpar Canal da Venda",
                  rotulo: canalFilter === "online" ? "Site" : "Balcão",
                  limpar: () => setCanalFilter("all"),
                },
                {
                  ativo: paymentFilter !== "all",
                  nome: "Limpar Status de Pagamento",
                  rotulo:
                    paymentFilter === "all"
                      ? ""
                      : getPaymentStatusConfig(paymentFilter).label,
                  limpar: () => setPaymentFilter("all"),
                },
              ]
                .filter((chip) => chip.ativo)
                .map((chip) => (
                  <button
                    key={chip.nome}
                    type="button"
                    aria-label={chip.nome}
                    className={`${BOTAO_PEDIDOS} max-w-full rounded-full text-xs`}
                    onClick={() => {
                      chip.limpar();
                      setCurrentPage(0);
                    }}
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {chip.rotulo}
                    </span>
                    <X aria-hidden="true" className="size-4 shrink-0" />
                  </button>
                ))}
            </div>
          )}
        </BarraDeBusca>
        {/* Dois pedidos podem terminar com o mesmo número (#A1B2C3 = 6 últimos
            do id): a busca exata pelo número avisa o gêmeo. Região sempre
            montada (anúncio confiável); vazia, some do layout. */}
        <p
          role="status"
          aria-live="polite"
          className="mt-2 text-xs text-orange-300 empty:hidden"
        >
          {avisoDeNumeroRepetido(searchQuery, orders)}
        </p>
        <p
          role="status"
          aria-live="polite"
          className="mt-2 text-xs text-zinc-400 empty:hidden"
        >
          {ehBuscaPorNumeroDoPedido(searchQuery) && filter !== "all"
            ? "Buscando o número em todos os pedidos, de qualquer situação."
            : null}
        </p>
        <Dialog
          open={painelDeFiltros !== null}
          onOpenChange={(aberto) => {
            if (!aberto) setPainelDeFiltros(null);
          }}
        >
          <DialogContent
            showCloseButton={false}
            data-pedidos-filtros=""
            className="bottom-0 left-1/2 top-auto z-[80] max-h-[90dvh] max-w-full -translate-x-1/2 translate-y-0 gap-5 overflow-y-auto rounded-b-none rounded-t-[28px] border-admin-border-strong bg-admin-raised p-5 pb-[max(20px,env(safe-area-inset-bottom))] text-zinc-100 data-[state=closed]:slide-out-to-left-1/2 data-[state=open]:slide-in-from-left-1/2 sm:bottom-auto sm:top-1/2 sm:max-w-lg sm:-translate-y-1/2 sm:rounded-[28px] sm:data-[state=closed]:slide-out-to-top-1/2 sm:data-[state=open]:slide-in-from-top-1/2"
          >
            <div className="flex items-center justify-between gap-3">
              <DialogTitle className="text-xl font-bold">
                {painelDeFiltros === "ferramentas"
                  ? "Filtros e ferramentas"
                  : "Filtros"}
              </DialogTitle>
              <button
                type="button"
                aria-label="Fechar filtros e ferramentas"
                className={`${BOTAO_PEDIDOS} size-11 p-0`}
                onClick={() => setPainelDeFiltros(null)}
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>
            <DialogDescription className="text-sm text-zinc-400">
              Buscar por ID, nome, telefone ou #número.
            </DialogDescription>
            {(searchQuery ||
              filter !== "all" ||
              dateRange.start ||
              dateRange.end ||
              canalFilter !== "all" ||
              paymentFilter !== "all") && (
              <button
                type="button"
                className={BOTAO_PEDIDOS}
                onClick={() => {
                  setFilter("all");
                  setPaymentFilter("all");
                  setCanalFilter("all");
                  setSearchQuery("");
                  setDateRange({ start: "", end: "" });
                  setCurrentPage(0);
                }}
              >
                Limpar tudo
              </button>
            )}
            {painelDeFiltros === "ferramentas" ? (
              <div className="space-y-7">
                <button
                  type="button"
                  onClick={() => setPainelDeFiltros("filtros")}
                  className={`${BOTAO_PEDIDOS} w-full`}
                >
                  <Filter
                    aria-hidden="true"
                    className="size-5 text-violet-300"
                  />
                  Abrir filtros
                </button>
                <fieldset className="space-y-3 border-t border-admin-border pt-4">
                  <legend className="text-xs font-bold uppercase tracking-wide text-zinc-400">
                    Visualização
                  </legend>
                  {(["compact", "detailed"] as const).map((modo) => (
                    <button
                      key={modo}
                      type="button"
                      aria-pressed={viewMode === modo}
                      onClick={() => setViewMode(modo)}
                      className={cn(
                        OPCAO_PEDIDOS,
                        viewMode === modo && SELECIONADO_PEDIDOS,
                      )}
                    >
                      {modo === "compact"
                        ? "Visualização Compacta"
                        : "Visualização Detalhada"}
                      {viewMode === modo && (
                        <Check
                          aria-hidden="true"
                          data-marca="selecionado"
                          className="size-4 shrink-0"
                        />
                      )}
                    </button>
                  ))}
                </fieldset>
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-400">
                    Exportação
                  </h3>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={exportarCsv}
                    disabled={totalOrders === 0 || gerandoCsv}
                    aria-label={rotuloExportarCsv}
                    title={rotuloExportarCsv}
                    className={`${BOTAO_PEDIDOS} min-h-14 w-full`}
                  >
                    {gerandoCsv ? (
                      <Loader2
                        aria-hidden="true"
                        className="size-5 animate-spin text-sky-300"
                      />
                    ) : (
                      <Download aria-hidden="true" className="size-5" />
                    )}
                    CSV
                  </Button>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    Exporta todos os pedidos do recorte, incluindo as demais
                    páginas.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-7">
                <fieldset className="space-y-2">
                  <legend className="mb-3 text-xs font-bold uppercase tracking-wide text-zinc-400">
                    Status do pedido
                  </legend>
                  <OpcoesDaBusca opcoes={opcoesDeStatus} folha />
                </fieldset>
                <fieldset className="space-y-3">
                  <legend className="mb-3 flex items-center gap-2 text-sm font-bold">
                    <CalendarDays
                      aria-hidden="true"
                      className="size-5 text-cyan-300"
                    />
                    Filtro Temporal
                  </legend>
                  <div className="grid grid-cols-2 gap-3">
                    {(["start", "end"] as const).map((limite) => (
                      <label
                        key={limite}
                        className="min-w-0 rounded-2xl border border-admin-border bg-admin-surface p-3 text-xs text-zinc-400"
                        htmlFor={`filter-date-${limite}`}
                      >
                        {limite === "start" ? "Início" : "Fim"}
                        <Input
                          id={`filter-date-${limite}`}
                          name={`${limite}-date`}
                          type="date"
                          autoComplete="off"
                          className="mt-1 h-11 w-full min-w-0 border-0 bg-transparent p-0 text-xs text-zinc-100"
                          value={
                            limite === "start" ? dateRange.start : dateRange.end
                          }
                          onChange={(e) => {
                            setDateRange((prev) => ({
                              ...prev,
                              [limite]: e.target.value,
                            }));
                            setCurrentPage(0);
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  {periodoEstaInvertido && (
                    <p role="alert" className="text-xs text-orange-300">
                      O fim precisa ser depois do início.
                    </p>
                  )}
                  {(dateRange.start || dateRange.end) && (
                    <button
                      type="button"
                      onClick={limparDatas}
                      className={BOTAO_PEDIDOS}
                    >
                      Limpar Datas
                    </button>
                  )}
                </fieldset>
                <fieldset className="space-y-3">
                  <legend className="mb-3 flex items-center gap-2 text-sm font-bold">
                    <Store
                      aria-hidden="true"
                      className="size-5 text-pink-300"
                    />
                    Canal da venda
                  </legend>
                  <div className="flex gap-2">
                    {(
                      [
                        { valor: "all", label: "Todos" },
                        { valor: "online", label: "Site" },
                        { valor: "presencial", label: "Balcão" },
                      ] as const
                    ).map(({ valor, label }) => (
                      <button
                        key={valor}
                        type="button"
                        aria-pressed={canalFilter === valor}
                        onClick={() => {
                          setCanalFilter(valor);
                          setCurrentPage(0);
                        }}
                        className={cn(
                          OPCAO_PEDIDOS,
                          "flex-1",
                          canalFilter === valor && SELECIONADO_PEDIDOS,
                        )}
                      >
                        {label}
                        {canalFilter === valor && (
                          <Check
                            aria-hidden="true"
                            data-marca="selecionado"
                            className="size-4 shrink-0"
                          />
                        )}
                      </button>
                    ))}
                  </div>
                  {canalFilter !== "all" && (
                    <button
                      type="button"
                      onClick={() => {
                        setCanalFilter("all");
                        setCurrentPage(0);
                      }}
                      className={BOTAO_PEDIDOS}
                    >
                      Limpar Canal da Venda
                    </button>
                  )}
                </fieldset>
                <fieldset>
                  <legend className="mb-3 flex items-center gap-2 text-sm font-bold">
                    <CreditCard
                      aria-hidden="true"
                      className="size-5 text-emerald-300"
                    />
                    Status de Pagamento
                  </legend>
                  <div className="overflow-hidden rounded-2xl border border-admin-border bg-admin-surface">
                    {(["all", ...PAYMENT_STATUS_FILTER_VALUES] as const).map(
                      (valor) => (
                        <button
                          key={valor}
                          type="button"
                          aria-pressed={paymentFilter === valor}
                          onClick={() => {
                            setPaymentFilter(valor);
                            setCurrentPage(0);
                          }}
                          className={cn(
                            "flex min-h-11 w-full items-center gap-2 border-0 border-b border-solid border-admin-border px-3 py-3 text-left text-sm text-zinc-200",
                            FOCO_PEDIDOS,
                            paymentFilter === valor && "bg-admin-hover",
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              "size-1.5 shrink-0 rounded-full bg-current",
                              valor === "all"
                                ? "text-zinc-300"
                                : getPaymentStatusConfig(valor).color,
                            )}
                          />
                          <span className="flex-1">
                            {valor === "all"
                              ? "Todos"
                              : getPaymentStatusConfig(valor).label}
                          </span>
                          {paymentFilter === valor && (
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-5 shrink-0 text-foreground"
                            />
                          )}
                        </button>
                      ),
                    )}
                  </div>
                  {paymentFilter !== "all" && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentFilter("all");
                        setCurrentPage(0);
                      }}
                      className={`${BOTAO_PEDIDOS} mt-3`}
                    >
                      Limpar Status de Pagamento
                    </button>
                  )}
                </fieldset>
                <button
                  type="button"
                  onClick={() => setPainelDeFiltros(null)}
                  className={`${BOTAO_PEDIDOS} min-h-14 w-full`}
                >
                  Fechar
                </button>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Orders List */}
        <div id="admin-pedidos-lista" className="admin-topo-lista relative">
          {podeConferirVagas && (
            <AvisoDeVagasDeVisitante
              pedidos={orders}
              total={totalOrders}
              inicio={recorteParaVagas.startDate}
            />
          )}
          {avisoDaAnulacao && (
            <div
              role="status"
              className="mb-4 flex items-start gap-3 rounded-2xl border border-emerald-300/20 bg-emerald-300/10 p-4"
            >
              <CheckCircle2
                aria-hidden="true"
                className="mt-1 size-5 shrink-0 text-emerald-300"
              />
              <div className="min-w-0 flex-1 text-sm leading-relaxed text-zinc-200">
                <p className="font-bold text-emerald-300">
                  Venda #{avisoDaAnulacao.numero}
                </p>
                <p>
                  {avisoDaAnulacao.jaAnulada
                    ? "Esta venda já estava anulada. Nada foi mexido de novo. O app não devolve o dinheiro."
                    : `Venda anulada: o Financeiro já descontou. ${FRASE_DO_ESTOQUE_NA_ANULACAO} O app não devolve o dinheiro.`}{" "}
                  {orientacaoDeDevolucao(
                    avisoDaAnulacao.forma,
                    avisoDaAnulacao.total,
                    avisoDaAnulacao.jaAnulada,
                  )}
                </p>
              </div>
              <button
                type="button"
                aria-label="Dispensar resultado da anulação"
                onClick={() => setAvisoDaAnulacao(null)}
                className={`${BOTAO_PEDIDOS} size-11 shrink-0 p-0`}
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>
          )}
          {erroDaListagem ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-red-300"
            >
              <AlertCircle className="size-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-red-300">
                  Não foi possível carregar
                </p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                  {erroDaListagem}
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadAllData(currentPage, false)}
                disabled={loading}
                className="flex min-h-11 shrink-0 items-center rounded-xl border border-solid border-red-500/20 px-3 text-[11px] font-black uppercase tracking-wider transition-colors hover:bg-red-500/10 disabled:opacity-50"
              >
                <RefreshCw aria-hidden="true" className="mr-2 size-4" />
                Tentar de novo
              </button>
            </div>
          ) : null}
          {isOffline && paginatedOrders.length === 0 && (
            <p
              role="status"
              className="mb-4 flex gap-2 rounded-2xl border border-orange-300/15 bg-orange-300/10 p-4 text-sm text-orange-300"
            >
              <WifiOff aria-hidden="true" className="size-5 shrink-0" />
              Sem internet agora. Avançar, cancelar e editar ficam indisponíveis
              até a conexão voltar.
            </p>
          )}
          {!isLoaded && (
            <p role="status" className="sr-only">
              Carregando pedidos...
            </p>
          )}
          {falhaNasDesistencias && paginatedOrders.length > 0 && (
            <FalhaAoConferirDesistencia
              onde="nos pedidos desta lista"
              onTentarDeNovo={conferirDesistenciasDeNovo}
              onAbrir={() => abrirDesistencia()}
              className="mb-4"
            />
          )}
          <LocalErrorBoundary>
            <div
              onFocus={aoFocarNaLista}
              className={cn(
                "relative min-h-[220px] transition-opacity duration-300",
                !isLoaded && "opacity-50 pointer-events-none",
              )}
            >
              {(!isLoaded || showVisualLoading) && (
                <div className="admin-sync-progress-bar" />
              )}
              {!isLoaded && paginatedOrders.length === 0 ? (
                viewMode === "detailed" ? (
                  <div
                    data-pedidos-cartoes=""
                    className="grid grid-cols-1 gap-4 sm:[grid-template-columns:repeat(auto-fill,minmax(22rem,1fr))]"
                  >
                    {Array.from({ length: 6 }).map((_, i) => (
                      <AdminOrderCardSkeleton key={i} viewMode="detailed" />
                    ))}
                  </div>
                ) : (
                  <div className="pedidos-lista-compacta grid grid-cols-1 gap-6 sm:[grid-template-columns:repeat(auto-fill,minmax(20rem,1fr))]">
                    {Array.from({ length: 10 }).map((_, i) => (
                      <AdminOrderCardSkeleton key={i} viewMode="compact" />
                    ))}
                  </div>
                )
              ) : paginatedOrders.length === 0 && !erroDaListagem ? (
                <div className="flex flex-col items-center justify-center rounded-[24px] border border-admin-border bg-admin-surface px-5 py-8 text-center">
                  <div className="mb-4 rounded-2xl border border-indigo-300/20 bg-indigo-300/10 p-3 text-indigo-300">
                    <Package aria-hidden="true" className="size-6" />
                  </div>
                  {medicaoAbsolutaPendente ? (
                    <p role="status" className="text-sm text-zinc-400">
                      Verificando se já há pedidos…
                    </p>
                  ) : totalAbsolutoNaLoja === 0 ? (
                    // O COUNT sem filtro nenhum voltou ZERO: a loja não tem
                    // venda nenhuma. Falar de filtro/busca para quem ainda
                    // não tem o primeiro pedido é receita de confusão (relato
                    // do Gabriel, 02/09 — a foto mostrava a loja vazia com a
                    // orientação de "limpar o filtro").
                    <>
                      <h3 className="text-lg font-bold leading-snug text-zinc-100">
                        Seus pedidos vão aparecer aqui
                      </h3>
                      <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">
                        Quando chegar a primeira venda do site ou do balcão,
                        acompanhe tudo por esta lista.
                      </p>
                    </>
                  ) : paymentFilter !== "all" &&
                    searchQuery.trim() === "" &&
                    !dateRange.start &&
                    !dateRange.end ? (
                    // O filtro de payment_status roda NO BANCO (lista E
                    // contagem). Lista vazia aqui é "não existe nenhum pedido
                    // com este status" — a saída honesta é limpar o filtro.
                    // SÓ sem busca nem período: com eles a causa pode ser a
                    // busca/as datas, e cai no texto de recorte lá embaixo.
                    // Laudo 0109 (A-5): o texto antigo mandava paginar por um
                    // filtro client-side que morreu.
                    <>
                      <h3 className="text-lg font-bold leading-snug text-zinc-100">
                        Nenhum pedido com esse filtro de pagamento
                      </h3>
                      <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">
                        Nenhum pedido com esse status de pagamento. Limpe o
                        filtro para ver todos os pedidos.
                        {filter === "open" && ` ${textoDoEmAbertoTambemLigado}`}
                      </p>
                    </>
                  ) : canalFilter !== "all" &&
                    searchQuery.trim() === "" &&
                    !dateRange.start &&
                    !dateRange.end ? (
                    // Mesmo contrato do ramo de pagamento acima: o filtro de
                    // canal também roda NO BANCO (lista E contagem), então
                    // lista vazia aqui é "não existe pedido nesse canal" —
                    // não "loja sem pedido nenhum" (achado 4 da rodada de
                    // correção: sem este ramo, uma loja com dezenas de
                    // pedidos ouvia "ainda não tem nenhum pedido" só por ter
                    // ligado o chip "Balcão").
                    <>
                      <h3 className="text-lg font-bold leading-snug text-zinc-100">
                        Nenhum pedido nesse canal
                      </h3>
                      <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">
                        {filter === "open"
                          ? textoDoEmAbertoTambemLigado
                          : "Limpe o filtro de canal da venda para ver todos os pedidos."}
                      </p>
                    </>
                  ) : periodoEstaInvertido ? (
                    // Fim antes do início nunca casa com pedido nenhum: o
                    // banco devolve vazio. Culpar "status, busca ou período"
                    // esconde a causa — aqui a saída é acertar as datas.
                    <>
                      <h3 className="text-lg font-bold leading-snug text-zinc-100">
                        O período está invertido
                      </h3>
                      <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">
                        A data de fim vem antes da data de início. Acerte as
                        datas ou limpe o período para ver os pedidos.
                      </p>
                    </>
                  ) : filter === "open" &&
                    searchQuery.trim() === "" &&
                    !dateRange.start &&
                    !dateRange.end ? (
                    <>
                      <h3 className="text-lg font-bold leading-snug text-zinc-100">
                        Nada para preparar agora
                      </h3>
                      {totalAbsolutoNaLoja !== null &&
                        totalAbsolutoNaLoja > 0 && (
                          <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">
                            Todos os pedidos em aberto já foram atendidos. Os
                            finalizados e cancelados continuam em Todos.
                          </p>
                        )}
                    </>
                  ) : filter !== "all" ||
                    searchQuery.trim() !== "" ||
                    dateRange.start ||
                    dateRange.end ? (
                    // O padrão da tela virou "Em Aberto" — um resultado já
                    // FILTRADO no servidor — e a busca/período são ANDados com
                    // esse filtro. Lista vazia aqui não prova "loja sem
                    // pedido nenhum", só que nada bate com o que está sendo
                    // pedido agora. Achado da revisão desta tarefa: 75 dos 83
                    // pedidos do banco caem aqui se buscados pelo número na
                    // tela padrão — dizer o absoluto manda a lojista desistir
                    // de um pedido que existe.
                    <>
                      <h3 className="text-lg font-bold leading-snug text-zinc-100">
                        Nenhum pedido neste recorte
                      </h3>
                      <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">
                        Pode ser o filtro de status, a busca ou o período
                        aplicado. Limpe a busca e os filtros para ver Todos os
                        pedidos.
                      </p>
                    </>
                  ) : (
                    // Sem filtro de status, sem busca e sem período: aqui a
                    // lista vazia é mesmo "loja sem pedido nenhum".
                    <h3 className="text-lg font-bold leading-snug text-zinc-100">
                      Seus pedidos vão aparecer aqui
                    </h3>
                  )}
                  {!medicaoAbsolutaPendente && totalAbsolutoNaLoja !== 0 && (
                    <div className="mt-4 flex w-full max-w-sm flex-col gap-3">
                      {(dateRange.start || dateRange.end) && (
                        <button
                          type="button"
                          className={BOTAO_PEDIDOS}
                          onClick={limparDatas}
                        >
                          <CalendarDays
                            aria-hidden="true"
                            className="size-4 text-cyan-300"
                          />
                          Limpar Datas
                        </button>
                      )}
                      <button
                        type="button"
                        className={BOTAO_PEDIDOS}
                        onClick={() => {
                          setFilter("all");
                          setPaymentFilter("all");
                          setCanalFilter("all");
                          setSearchQuery("");
                          setDateRange({ start: "", end: "" });
                          setCurrentPage(0);
                        }}
                      >
                        <X aria-hidden="true" className="size-4" />
                        {filter === "open" &&
                        paymentFilter === "all" &&
                        canalFilter === "all" &&
                        searchQuery.trim() === "" &&
                        !dateRange.start &&
                        !dateRange.end
                          ? // Só o status padrão está ligado: não há busca nem
                            // filtro para limpar, só o recorte "Em Aberto" a
                            // trocar por Todos.
                            "Ver todos os pedidos"
                          : "Limpar busca e filtros"}
                      </button>
                    </div>
                  )}
                </div>
              ) : viewMode === "detailed" ? (
                <div
                  data-pedidos-cartoes=""
                  className="grid grid-cols-1 gap-4 sm:[grid-template-columns:repeat(auto-fill,minmax(22rem,1fr))]"
                >
                  {paginatedOrders.map((order, indice) => (
                    <AdminOrderCard
                      key={order.id}
                      order={order}
                      active={active !== false}
                      onStatusChange={pedirMudancaDeStatus}
                      onReceberAntesDeAvancar={registrarPagamentoRecebido}
                      consultarCaixa={consultarSituacaoDoCaixa}
                      onAnularVenda={anularVendaDaLista}
                      isOffline={isOffline}
                      destaquePrimario={indice === 0}
                      rotulosDasVariacoes={rotulosDasVariacoes}
                      viewMode="detailed"
                      onSelect={handleSelectOrder}
                      onWhatsApp={handleWhatsApp}
                      changeType={recentOrderChanges[order.id]}
                      onRegistrarPagamento={handleRegistrarPagamento}
                      registrandoPagamento={registrandoPagamentoIds.has(
                        order.id,
                      )}
                      onJanelaDeAcaoAberta={marcarJanelaDoCartao}
                      desistencia={desistenciasDosPedidos.get(order.id)}
                      onAbrirDesistencia={abrirDesistencia}
                    />
                  ))}
                </div>
              ) : (
                <div className="pedidos-lista-compacta grid grid-cols-1 gap-6 sm:[grid-template-columns:repeat(auto-fill,minmax(20rem,1fr))]">
                  {paginatedOrders.length > 0 && (
                    <div className="pedidos-colunas hidden" aria-hidden="true">
                      <span>Pedido</span>
                      <span>Cliente e itens</span>
                      <span>Pagamento</span>
                      <span>Status</span>
                      <span>Valor</span>
                      <span>Ações</span>
                    </div>
                  )}
                  {paginatedOrders.map((order, indice) => (
                    <AdminOrderCard
                      key={order.id}
                      order={order}
                      active={active !== false}
                      onStatusChange={pedirMudancaDeStatus}
                      onReceberAntesDeAvancar={registrarPagamentoRecebido}
                      consultarCaixa={consultarSituacaoDoCaixa}
                      onAnularVenda={anularVendaDaLista}
                      isOffline={isOffline}
                      destaquePrimario={indice === 0}
                      rotulosDasVariacoes={rotulosDasVariacoes}
                      viewMode="compact"
                      onSelect={handleSelectOrder}
                      onWhatsApp={handleWhatsApp}
                      changeType={recentOrderChanges[order.id]}
                      onRegistrarPagamento={handleRegistrarPagamento}
                      registrandoPagamento={registrandoPagamentoIds.has(
                        order.id,
                      )}
                      onJanelaDeAcaoAberta={marcarJanelaDoCartao}
                      desistencia={desistenciasDosPedidos.get(order.id)}
                      onAbrirDesistencia={abrirDesistencia}
                    />
                  ))}
                </div>
              )}
            </div>
          </LocalErrorBoundary>
        </div>

        {/* Missão 06 (C2): paginação única do painel. "Perfil do Setor" morre;
            o contador "Exibindo X - Y de Z" é o retorno de total que faltava
            (com 8 pedidos a tela nunca dizia quantos existem). */}
        <PaginacaoAdmin
          className="pedidos-paginacao"
          pagina={currentPage}
          totalPaginas={totalPages}
          totalItens={totalOrders}
          itensPorPagina={itemsPerPage}
          aoMudar={(nova) => {
            setCurrentPage(nova);
            const mainEl =
              viewRef.current?.closest(".admin-scroll-container") ||
              document.querySelector(".active-scroll-container") ||
              document.querySelector("main");
            if (mainEl) mainEl.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      </div>
      {regiaoDoAvisoDoStatus}
      <AdminHelpModal
        fecharAoVoltar
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title="Guia de Controle de Pedidos"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-zinc-400">
            Esta tela mostra os pedidos da sua loja em tempo real. Aqui você
            acompanha cada pedido, do começo até a entrega, e atualiza o
            andamento.
          </p>

          <div className="space-y-3">
            <h4 className="border-l-2 border-violet-300 pl-2 text-sm font-bold text-zinc-100">
              Ciclo de Vida do Pedido
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 rounded-2xl border border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <span
                    className={cn(
                      "size-2.5 rounded-full",
                      STATUS_ORDER_COLORS.get("pending"),
                    )}
                  />
                  Novo Pedido
                </div>
                <p className="text-xs text-zinc-400">
                  O pedido acabou de chegar. Pode estar pago ou ainda aguardando
                  o pagamento: confira o selo de pagamento do pedido antes de
                  separar.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <span
                    className={cn(
                      "size-2.5 rounded-full",
                      STATUS_ORDER_COLORS.get("processing"),
                    )}
                  />
                  Em Separação
                </div>
                <p className="text-xs text-zinc-400">
                  Você está separando e embalando os produtos do pedido.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <span
                    className={cn(
                      "size-2.5 rounded-full",
                      STATUS_ORDER_COLORS.get("shipping"),
                    )}
                  />
                  Em Trânsito ou Pronto para retirar
                </div>
                <p className="text-xs text-zinc-400">
                  O pedido já saiu para entrega. Na retirada na loja, aparece
                  como Pronto para retirar: o cliente vem buscar.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <span
                    className={cn(
                      "size-2.5 rounded-full",
                      STATUS_ORDER_COLORS.get("delivered"),
                    )}
                  />
                  Finalizado
                </div>
                <p className="text-xs text-zinc-400">
                  O cliente recebeu ou retirou o pedido. A compra foi concluída.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <span
                    className={cn(
                      "size-2.5 rounded-full",
                      STATUS_ORDER_COLORS.get("cancelled"),
                    )}
                  />
                  Cancelado
                </div>
                <p className="text-xs text-zinc-400">
                  O pedido foi cancelado e não segue adiante. Se já estava pago
                  e ainda não tinha saído, ele vai para a lista "Devolver
                  agora". Se já tinha saído para entrega, primeiro fica em
                  "Esperando o produto voltar" e só passa para "Devolver agora"
                  quando você confirma que o produto voltou.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h4 className="border-l-2 border-violet-300 pl-2 text-sm font-bold text-zinc-100">
              Recursos e Ações Rápidas
            </h4>
            <ul className="list-inside list-disc space-y-2 text-xs text-zinc-400">
              <li>
                <strong className="text-white">Busca Dinâmica:</strong> Pesquise
                pedidos instantaneamente por ID, nome do cliente ou telefone.
              </li>
              <li>
                <strong className="text-white">Filtro por Status:</strong>{" "}
                Filtre a lista principal de acordo com o estado do pedido.
              </li>
              <li>
                <strong className="text-white">Detalhes do Pedido:</strong>{" "}
                Clique em qualquer linha para abrir a ficha completa do pedido
                com lista de itens, valores, meio de pagamento e endereço de
                entrega.
              </li>
              <li>
                <strong className="text-white">
                  Contato Direto (WhatsApp):
                </strong>{" "}
                Clique no botão do WhatsApp nos detalhes do pedido para iniciar
                uma conversa direta com o cliente já com mensagem pré-formatada.
              </li>
            </ul>
          </div>

          <GuiaDoPagamentoQueNaoFechou />
        </div>
      </AdminHelpModal>
      {dialogo}
      <FolhaDaOrigemDoReembolso
        aberta={estornoPorRegistrar !== null}
        valor={estornoPorRegistrar?.valor ?? 0}
        pedidoId={estornoPorRegistrar?.id ?? ""}
        cliente={estornoPorRegistrar?.cliente}
        lerHistoricoDoCaixa={lerHistoricoDoCaixa}
        onFechar={() => {
          const idAtual = estornoPorRegistrar?.id;
          setEstornoPorRegistrar((atual) =>
            atual?.id === idAtual ? null : atual,
          );
        }}
        onEscolher={gravarEstornoComOrigem}
      />
    </div>
  );
});
