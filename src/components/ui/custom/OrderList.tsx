import {
  CustomerPaymentBadge,
  customerPaymentStatusEntry,
} from "@/components/ui/custom/CustomerPaymentBadge";
import { PedidoQueNaoApareceAqui } from "@/components/ui/custom/PedidoQueNaoApareceAqui";
import { useLojaInformouADevolucao } from "@/hooks/useLojaInformouADevolucao";
import { avisoDeCartaoNoPedidoVencido } from "@/lib/aviso-de-cartao-no-pedido-vencido";
import { AVISO_DE_PEDIDOS_SALVOS } from "@/lib/aviso-de-pedidos-salvos";
import { canceladoPorFaltaDeConfirmacao } from "@/lib/cancelado-sem-confirmacao";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { dataNoFusoDaLoja } from "@/lib/data-da-loja";
import { ePixOnline, rotuloDaFormaDoPedido } from "@/lib/forma-de-pagamento";
import { usarImagemOriginal } from "@/lib/imageUrl";
import {
  codigoDeRastreioTemLetraOuDigito,
  normalizarCodigoDeRastreio,
} from "@/lib/link-de-rastreio";
import { miniaturaDeCompra } from "@/lib/miniatura-de-compra";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import {
  ROTULOS_DAS_ETAPAS,
  ROTULO_RETIRADA_FEITA,
  ROTULO_RETIRADA_PRONTA_CURTO,
} from "@/lib/rotulos-das-etapas";
import { cn } from "@/lib/utils";
import type { Order, OrderStatus, View } from "@/types";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  Copy,
  DollarSign,
  Package,
  ShieldCheck,
  Truck,
  WifiOff,
  X,
} from "lucide-react";
import { type ReactNode, memo, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

function FotoDaListaDePedidos({
  item,
}: {
  readonly item: Order["items"][number] | undefined;
}) {
  const [urlQueFalhou, setUrlQueFalhou] = useState<string | null>(null);
  const foto = item?.image;
  if (!foto || foto === urlQueFalhou)
    return <Package className="size-6 text-muted-foreground" />;
  return (
    <img
      src={miniaturaDeCompra(foto)}
      onError={(e) => {
        if (!usarImagemOriginal(e.currentTarget, foto)) setUrlQueFalhou(foto);
      }}
      alt={item.name || ""}
      loading="lazy"
      decoding="async"
      className="size-full object-cover"
    />
  );
}

// Cada situação é uma frase; o ponto colorido do cartão faz o papel do ícone.
const statusConfig: Record<OrderStatus, { desc: string }> = {
  pending: { desc: "A loja já recebeu seu pedido" },
  processing: { desc: "Preparando seu envio" },
  shipping: { desc: "A caminho do seu endereço" },
  delivered: { desc: "Pedido entregue" },
  cancelled: { desc: "Pedido cancelado" },
};

// Retirada na loja: nada é enviado nem entregue, a cliente busca.
const frasesDaRetirada = new Map<OrderStatus, string>([
  ["processing", "Separando seu pedido"],
  ["shipping", "Venha retirar na loja"],
  ["delivered", "Pedido retirado na loja"],
]);

const trailSteps: string[] = [
  ROTULOS_DAS_ETAPAS.recebido,
  ROTULOS_DAS_ETAPAS.separado,
  ROTULOS_DAS_ETAPAS.aCaminho,
  ROTULOS_DAS_ETAPAS.entregue,
];
// Retirada na loja: ninguém leva o pedido, a cliente busca (só texto).
const trailStepsRetirada: string[] = [
  ROTULOS_DAS_ETAPAS.recebido,
  ROTULOS_DAS_ETAPAS.separado,
  ROTULO_RETIRADA_PRONTA_CURTO,
  ROTULO_RETIRADA_FEITA,
];

// `Map.get` em vez de indexar o Record: mesma escolha de
// CustomerPaymentBadge.tsx, para o lint de injeção de objeto.
const statusStep = new Map<OrderStatus, number>([
  ["pending", 0],
  ["processing", 1],
  ["shipping", 2],
  ["delivered", 3],
  ["cancelled", -1],
]);

// Só a etapa atual ocupa uma pílula: os nomes deixam de cortar no celular.
// Entregue e cancelado não têm mais progresso a percorrer.
function OrderStatusTrail({
  status,
  retiradaNaLoja,
}: {
  status: OrderStatus;
  retiradaNaLoja?: boolean;
}) {
  const passos = retiradaNaLoja ? trailStepsRetirada : trailSteps;
  const currentStep = statusStep.get(status) ?? 0;
  if (currentStep < 0 || status === "delivered") return null;
  // eslint-disable-next-line security/detect-object-injection -- índice numérico vindo de statusStep (Map fixo), nunca de entrada externa
  const atual = passos[currentStep];
  const proxima = passos[currentStep + 1];

  return (
    <div
      className="mt-3"
      data-testid="order-status-trail"
      role="progressbar"
      aria-label="Andamento do pedido"
      aria-valuemin={1}
      aria-valuemax={4}
      aria-valuenow={currentStep + 1}
      aria-valuetext={`Etapa ${currentStep + 1} de 4: ${atual}. Próxima: ${proxima}`}
    >
      <div className="flex h-7 items-center" aria-hidden="true">
        {passos.map((step, idx) => (
          <div key={step} className="contents">
            {idx > 0 && (
              <span
                className={cn(
                  "h-0.5 min-w-0 flex-1",
                  idx <= currentStep
                    ? "bg-foreground"
                    : "bg-muted-foreground/40",
                )}
              />
            )}
            {idx === currentStep ? (
              <span
                className={cn(
                  "flex h-7 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-xs font-semibold",
                  retiradaNaLoja && status === "shipping"
                    ? "bg-emerald-700 text-white"
                    : "bg-foreground text-background",
                )}
              >
                {step}
              </span>
            ) : (
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  idx < currentStep
                    ? "bg-foreground text-background"
                    : "border-[1.5px] border-muted-foreground text-muted-foreground",
                )}
              >
                {idx < currentStep ? <Check className="size-3" /> : idx + 1}
              </span>
            )}
          </div>
        ))}
      </div>
      <span className="sr-only">{passos.join(", ")}</span>
    </div>
  );
}

function fraseDoCancelado(
  paymentStatus: Order["paymentStatus"],
  metodoOnline: Order["metodoOnline"],
  noBalcao = false,
  pagoNoPix = false,
  lojaInformouDevolucao = false,
  consultaSemFormaCompleta = false,
) {
  switch (paymentStatus) {
    case "expirado":
      return (
        avisoDeCartaoNoPedidoVencido(metodoOnline) ??
        "O prazo para pagar terminou. Se não pagou, é só comprar de novo."
      );
    case "aguardando":
      return "Se o pagamento ainda estiver aberto no seu banco, não pague.";
    case "pago":
      return "Seu pagamento foi recebido. Toque para ver o que acontece com ele.";
    case "recebido_na_entrega":
      return "Seu pagamento foi recebido. Fale com a loja para resolver.";
    // Pago depois de o pedido já estar cancelado (decisão do sócio,
    // 28/11/2026): a loja devolve pelo app, como diz a ficha do pedido.
    case "pago_apos_expirar":
      return "Seu pagamento foi recebido. A loja vai devolver o valor.";
    case "recusado":
      return "O pagamento não foi aprovado e o pedido foi cancelado.";
    case "estornado":
      // Venda do balcão anulada: o app não devolve nada, a loja combina com a
      // cliente. Não afirma que o dinheiro voltou.
      if (noBalcao) {
        return "Esta compra foi anulada pela loja. A devolução do valor é combinada com a loja.";
      }
      // `estornado` vale tanto para a devolução da loja quanto para a
      // contestação no cartão (chargeback), inclusive a que a loja venceu e o
      // dinheiro ficou com ela. A lista não lê o livro de devoluções, então
      // não afirma que o dinheiro voltou: a ficha, que lê, decide.
      // Mesmo critério da ficha (29/11/2026): o "Já estornei" avisado no sino
      // é a palavra da loja ("informou"), e PIX não tem contestação no cartão.
      if (lojaInformouDevolucao) {
        return "A loja informou que devolveu o seu dinheiro. Toque para ver os detalhes.";
      }
      if (
        pagoNoPix ||
        (consultaSemFormaCompleta &&
          metodoOnline !== "credito" &&
          metodoOnline !== "debito")
      ) {
        return "Pagamento estornado. Toque para ver os detalhes.";
      }
      return "Pagamento estornado ou contestado no cartão. Toque para ver os detalhes.";
    default:
      return "Toque para ver os detalhes do pedido.";
  }
}

type TomDoCancelado = "nao_pague" | "dinheiro" | "neutro";

const ESTILO_CANCELADO_NEUTRO = {
  bloco: "bg-muted",
  circulo: "bg-red-600 dark:bg-red-500",
  titulo: "text-foreground",
} as const;

const estilosDoCancelado = new Map<
  TomDoCancelado,
  { bloco: string; circulo: string; titulo: string }
>([
  [
    "nao_pague",
    {
      bloco: "bg-amber-50 dark:bg-amber-950/40",
      circulo: "bg-amber-700 dark:bg-amber-600",
      titulo: "text-amber-900 dark:text-amber-200",
    },
  ],
  [
    "dinheiro",
    {
      bloco: "bg-sky-50 dark:bg-sky-950/40",
      circulo: "bg-sky-700 dark:bg-sky-600",
      titulo: "text-sky-900 dark:text-sky-200",
    },
  ],
  ["neutro", ESTILO_CANCELADO_NEUTRO],
]);

const SUFIXO_CANCELADO = " — cancelado";

function rotuloSemRepetirCancelado(label: string): string {
  return label.endsWith(SUFIXO_CANCELADO)
    ? label.slice(0, -SUFIXO_CANCELADO.length)
    : label;
}

function cabecalhoDoCancelado(
  order: Order,
  noBalcao: boolean,
): { tom: TomDoCancelado; titulo: string } {
  const entry = customerPaymentStatusEntry(
    order.paymentStatus,
    order.status,
    noBalcao,
  );
  if (entry?.tone === "atencao" && entry.label === "Cancelado — não pague") {
    return { tom: "nao_pague", titulo: "Pedido cancelado — não pague" };
  }
  if (
    entry &&
    (entry.tone === "atencao" ||
      entry.tone === "neutro" ||
      entry.tone === "confirmado")
  ) {
    return {
      tom: "dinheiro",
      titulo: `Pedido cancelado · ${rotuloSemRepetirCancelado(entry.label)}`,
    };
  }
  return {
    tom: "neutro",
    titulo: canceladoPorFaltaDeConfirmacao(order)
      ? "Cancelado: a loja não confirmou a tempo"
      : "Pedido cancelado",
  };
}

// Componente só para poder ler o sino por pedido (hook não roda dentro do
// `map`): o aviso do "Já estornei" vem da lista que o sino JÁ carregou, sem
// consulta nova; fora do provedor do sino a resposta é `false`.
function AvisoDoCancelado({
  order,
  noBalcao,
  consultaSemFormaCompleta = false,
}: Readonly<{
  order: Order;
  noBalcao: boolean;
  consultaSemFormaCompleta?: boolean;
}>) {
  const lojaInformouDevolucao = useLojaInformouADevolucao(order.id);
  const { tom, titulo } = cabecalhoDoCancelado(order, noBalcao);
  const estilo = estilosDoCancelado.get(tom) ?? ESTILO_CANCELADO_NEUTRO;
  const Icone =
    tom === "nao_pague" ? AlertTriangle : tom === "dinheiro" ? DollarSign : X;
  const frase = fraseDoCancelado(
    order.paymentStatus,
    order.metodoOnline,
    noBalcao,
    ePixOnline(order),
    lojaInformouDevolucao,
    consultaSemFormaCompleta,
  );

  return (
    <div
      data-testid="cancelled-order-notice"
      data-cancelado-tom={tom}
      className={cn(
        "flex items-start gap-2.5 rounded-[14px] p-3",
        estilo.bloco,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-full",
          estilo.circulo,
        )}
      >
        <Icone className="size-3 text-white" />
      </span>
      <div className="min-w-0 flex-1">
        <p
          data-testid="cancelled-order-title"
          className={cn("text-[15px] font-semibold leading-5", estilo.titulo)}
        >
          {titulo}
        </p>
        <p
          data-testid="cancelled-order-phrase"
          className="mt-1 text-[13px] leading-4 text-foreground/80"
        >
          {frase}
        </p>
      </div>
    </div>
  );
}

function OrderCardSkeleton() {
  return (
    <div
      data-testid="order-card-skeleton"
      data-pedidos-cartao="reserva"
      aria-hidden="true"
      className="min-h-[278px] rounded-[18px] border border-border bg-background p-4 lg:grid lg:min-h-[251px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-x-8 lg:rounded-3xl lg:p-6"
    >
      <div className="flex h-14 items-center gap-3 lg:h-20">
        <div className="size-14 shrink-0 rounded-xl bg-muted lg:size-20" />
        <div className="flex-1 space-y-2">
          <div className="h-3 w-3/4 rounded bg-muted" />
          <div className="h-3 w-1/2 rounded bg-muted" />
        </div>
      </div>
      <div
        data-pedidos-situacao=""
        className="mt-3 min-h-[136px] border-t border-border pt-3 lg:mt-0 lg:min-h-[124px] lg:border-l lg:border-t-0 lg:py-0 lg:pl-8"
      >
        <div className="h-[18px] w-3/4 rounded bg-muted" />
        <div className="mt-2 h-6 w-40 rounded-full bg-muted" />
        <div className="mt-3 flex h-7 items-center justify-between">
          <div className="h-7 w-24 rounded-full bg-muted" />
          <div className="size-6 rounded-full bg-muted" />
          <div className="size-6 rounded-full bg-muted" />
          <div className="size-6 rounded-full bg-muted" />
        </div>
        <div className="mt-2 h-3.5 w-1/2 rounded bg-muted" />
      </div>
      <div
        data-pedidos-cartao-rodape=""
        className="mt-3 flex items-center justify-between border-t border-border pt-3 lg:col-span-2 lg:mt-5"
      >
        <div className="h-3 w-24 rounded bg-muted" />
        <div className="h-11 w-28 rounded-2xl bg-muted" />
      </div>
    </div>
  );
}

// Estado sem lista (vazio, convidado, falha): o mesmo desenho — ladrilho com o
// glifo, título, frase e, se houver, a ação. `compacto` é o uso dentro de
// painéis estreitos.
function EstadoDaLista({
  compacto,
  alerta,
  glifo,
  titulo,
  children,
  aviso,
}: Readonly<{
  compacto?: boolean;
  alerta?: boolean;
  glifo: ReactNode;
  titulo: string;
  children: ReactNode;
  aviso?: ReactNode;
}>) {
  return (
    <div
      role={alerta ? "alert" : undefined}
      data-pedidos-estado=""
      className={cn("text-center px-6", compacto ? "py-2" : "py-8 xs:py-16")}
    >
      {aviso}
      <motion.div
        data-pedidos-estado-glifo=""
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className={cn(
          "mx-auto flex items-center justify-center bg-muted/40 text-muted-foreground",
          compacto
            ? "mb-2 size-10 rounded-[14px]"
            : "mb-6 size-20 rounded-[22px]",
        )}
      >
        {glifo}
      </motion.div>
      <h3
        className={cn(
          "font-bold tracking-tight text-foreground",
          compacto ? "mb-1 text-base" : "mb-2 text-[22px] leading-7",
        )}
      >
        {titulo}
      </h3>
      <p
        className={cn(
          "mx-auto leading-relaxed text-muted-foreground",
          compacto ? "max-w-[220px] text-xs" : "max-w-[300px] text-base",
        )}
      >
        {children}
      </p>
    </div>
  );
}

interface OrderListProps {
  orders: Order[];
  isLoadingOrders?: boolean;
  onNavigate: (view: View, id?: string) => void;
  isGuest?: boolean;
  /** Lista vinda da consulta por código (sem `metodo_online` no retrato). */
  consultaPorCodigo?: boolean;
  compact?: boolean;
  guestMessage?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: { label: string; onClick: () => void };
  /**
   * A consulta dos pedidos FALHOU (rede/servidor) e ainda não foi refeita com
   * sucesso. Falha não é lista vazia: sem pedido nenhum em memória a lista
   * diz que não conseguiu carregar (com "Tentar de novo"); com pedidos em
   * memória mantém tudo e só avisa, sem alarde.
   */
  loadError?: string | null;
  /** Refaz a leitura. Sem ele, o erro aparece sem botão. */
  onRetry?: () => void;
  /**
   * Há pedidos em memória, mesmo que `orders` (a lista da aba já filtrada)
   * esteja vazia. Aba "Em andamento" sem pedidos NÃO é falha de carregamento.
   * Padrão: `orders.length > 0`.
   */
  hasAnyOrders?: boolean;
  /**
   * Abre, dentro da conta, a consulta por e-mail + código (a mesma de quem
   * está fora dela): o caminho do pedido feito em OUTRA conta. Sem ele, a
   * conta sem pedidos não mostra o botão.
   */
  onConsultarSemConta?: () => void;
  /** WhatsApp da loja, para quem comprou sem conta (o pedido não aparece aqui). */
  whatsappDaLoja?: string | null;
  /** No Perfil o cartão é estreito, mesmo no desktop, e tem ações próprias. */
  acoesDoPerfil?: (order: Order) => {
    retomarPagamento?: ReactNode;
    contato?: ReactNode;
  };
}

export const OrderList = memo(function OrderList({
  orders,
  isLoadingOrders,
  onNavigate,
  isGuest,
  consultaPorCodigo,
  compact,
  guestMessage,
  emptyTitle,
  emptyDescription,
  emptyAction,
  loadError,
  onRetry,
  hasAnyOrders,
  onConsultarSemConta,
  whatsappDaLoja,
  acoesDoPerfil,
}: Readonly<OrderListProps>) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const montadoRef = useRef(true);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  // Brief "o app não mente quando copia" (08/09/2026): copiava sem
  // await/catch e já comemorava ("Copiado!" + toast) mesmo quando a cópia
  // falhava — mesma família do laudo 0109 (A-8) que corrigiu OrderDetail.tsx
  // (painel). `copiarParaClipboard` devolve `false` quando a API recusa, e aí
  // o aviso é de erro, não de sucesso.
  //
  // UI-191 (G6): copia o que a tela ESCREVE (#3884BE, os 6 finais -- a mesma
  // coisa que o cliente fala no atendimento), não o id interno de 36
  // caracteres que ele nunca viu.
  const copyToClipboard = async (orderId: string) => {
    const ok = await copiarParaClipboard(numeroDoPedido(orderId));
    if (!montadoRef.current) return;
    if (!ok) {
      toast.error(
        "Não foi possível copiar. Selecione o texto e copie manualmente.",
      );
      return;
    }
    setCopiedId(orderId);
    toast.success("Número do pedido copiado");
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      if (montadoRef.current) {
        setCopiedId(null);
      }
    }, 2000);
  };

  // Falha de carregamento não é lista vazia. O convidado nunca tem erro aqui
  // (a lista dele vem da busca por OTP/WhatsApp, não desta consulta).
  const temPedidosEmMemoria = hasAnyOrders ?? orders.length > 0;
  // A falha continua na tela ENQUANTO a releitura roda (o botão fica montado,
  // desabilitado e dizendo "Carregando…"): se ele sumisse, o foco de quem
  // tocou — teclado, leitor de tela — cairia no corpo da página. Quem decide
  // se a releitura ainda corre é `isLoadingOrders`; o erro só sai quando o
  // hook recebe uma resposta ok.
  const falhou = Boolean(loadError) && !isGuest;
  const relendo = Boolean(isLoadingOrders);
  // Sem internet o conselho é a conexão; com internet (5xx, sessão vencida,
  // servidor fora) mandar "verificar a conexão" seria acusar quem não errou.
  const semInternet =
    typeof navigator !== "undefined" && navigator.onLine === false;
  // `aria-disabled`, não `disabled`: `disabled` tira o foco do botão em alguns
  // navegadores. O clique é ignorado aqui mesmo enquanto relê.
  const tentarDeNovo = () => {
    if (!relendo) onRetry?.();
  };
  const tamanhoDoGlifo = compact ? "size-5" : "size-9";

  if (falhou && !temPedidosEmMemoria && orders.length === 0) {
    return (
      <EstadoDaLista
        alerta
        compacto={compact}
        glifo={
          <WifiOff
            className={cn(tamanhoDoGlifo, "text-amber-700 dark:text-amber-400")}
          />
        }
        titulo={loadError ?? ""}
      >
        {semInternet
          ? "Verifique sua conexão e tente de novo."
          : "Tente de novo em instantes."}{" "}
        Se você acabou de pagar, o pedido não sumiu — ele só não apareceu aqui
        ainda.
        {onRetry && (
          <span className="mt-5 block">
            <button
              type="button"
              onClick={tentarDeNovo}
              aria-disabled={relendo}
              className="h-[52px] rounded-2xl bg-foreground px-6 text-[15px] font-semibold text-background transition-opacity active:scale-[0.98] aria-disabled:opacity-60"
            >
              {relendo ? "Carregando…" : "Tentar de novo"}
            </button>
          </span>
        )}
      </EstadoDaLista>
    );
  }

  // Pedidos já em memória + recarga que falhou: a lista fica como está e só
  // aparece um aviso discreto (nada de apagar o que a cliente já via).
  const avisoDeFalha =
    falhou && temPedidosEmMemoria ? (
      <div
        role="status"
        className="mb-3 flex items-center justify-between gap-3 rounded-[14px] border border-border px-3 py-2 text-left text-xs font-medium text-amber-700 dark:text-amber-400"
      >
        <span>{AVISO_DE_PEDIDOS_SALVOS}</span>
        {onRetry && (
          <button
            type="button"
            onClick={tentarDeNovo}
            aria-disabled={relendo}
            className="min-h-11 shrink-0 rounded-xl border border-solid border-border px-3 text-xs font-semibold text-foreground active:scale-95 aria-disabled:opacity-60"
          >
            {relendo ? "Carregando…" : "Tentar de novo"}
          </button>
        )}
      </div>
    ) : null;

  if (orders.length === 0 && !isLoadingOrders) {
    return (
      <EstadoDaLista
        compacto={compact}
        aviso={avisoDeFalha}
        glifo={
          isGuest ? (
            <ShieldCheck className={tamanhoDoGlifo} />
          ) : (
            <Package className={tamanhoDoGlifo} />
          )
        }
        titulo={
          emptyTitle || (isGuest ? "Histórico Protegido" : "Nenhum pedido")
        }
      >
        {emptyDescription ||
          (isGuest
            ? compact
              ? "Acesse para ver seu histórico."
              : guestMessage ||
                "Seus pedidos são vinculados à sua conta. Acesse para visualizar seu histórico completo."
            : "Nenhum pedido feito nesta conta.")}
        {/* Pedido feito sem entrar na conta não fica ligado a conta nenhuma,
            nem à criada depois com o mesmo e-mail: "você ainda não fez
            pedido" e "entre com o e-mail da compra" eram falsos para ela. */}
        {!isGuest && !temPedidosEmMemoria && !emptyDescription && (
          <>
            <br />
            <PedidoQueNaoApareceAqui
              whatsappDaLoja={compact ? null : whatsappDaLoja}
              onConsultarOutraConta={compact ? undefined : onConsultarSemConta}
            />
          </>
        )}
        {!compact && (emptyAction || !isGuest) && (
          <span className="mt-6 block">
            <button
              type="button"
              onClick={emptyAction?.onClick ?? (() => onNavigate("home"))}
              className="h-12 rounded-2xl border border-solid border-border px-6 text-[15px] font-semibold text-foreground transition-colors hover:bg-muted/40 active:scale-[0.98]"
            >
              {emptyAction?.label ?? "Ver produtos"}
            </button>
          </span>
        )}
      </EstadoDaLista>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1",
        acoesDoPerfil ? "gap-3" : "gap-4 md:grid-cols-2 lg:grid-cols-1",
      )}
      aria-busy={isLoadingOrders && orders.length === 0}
    >
      {avisoDeFalha && <div className="col-span-full">{avisoDeFalha}</div>}
      {isLoadingOrders && orders.length === 0 && (
        <>
          <span className="sr-only">Carregando pedidos</span>
          <OrderCardSkeleton />
          <OrderCardSkeleton />
        </>
      )}
      {orders.map((order, idx) => {
        const acoes = acoesDoPerfil?.(order);
        const TituloDoPedido = acoes ? "h3" : "h4";
        const statusBase = statusConfig[order.status] || statusConfig.pending;
        const retirada =
          order.retiradaNaLoja === true && order.status === "shipping";
        // Compra no balcão (canal presencial): nada foi enviado nem entregue.
        const noBalcao = order.canal === "presencial";
        const codigoDeRastreio = normalizarCodigoDeRastreio(
          order.trackingCode ?? "",
        );
        const desc =
          noBalcao && order.status === "delivered"
            ? "Compra na loja"
            : ((order.retiradaNaLoja === true
                ? frasesDaRetirada.get(order.status)
                : undefined) ?? statusBase.desc);
        // A MESMA frase da ficha do pedido (`rotuloDaFormaDoPedido`): inclui a
        // compra que fechou em R$ 0,00 e nunca chama de "PIX" um método que a
        // tela não conhece.
        const formaDePagamento = rotuloDaFormaDoPedido(order);
        // Unidades, como o carrinho e o painel contam: 1 produto x 3 = "3 itens".
        const unidades = order.items.reduce(
          (soma, item) => soma + (item.quantity || 1),
          0,
        );
        const total = order?.total || 0;
        const date = order?.createdAt ? new Date(order.createdAt) : new Date();
        // Cor só com significado: verde = entregue ou pronto para retirar;
        // o resto é tinta (cancelado usa o bloco próprio AvisoDoCancelado).
        const tom =
          order.status === "delivered" || retirada
            ? {
                ponto: "bg-emerald-600 dark:bg-emerald-400",
                texto: "text-emerald-700 dark:text-emerald-400",
              }
            : { ponto: "bg-foreground", texto: "text-foreground" };

        return (
          <motion.div
            key={order.id}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(idx, 8) * 0.05 }}
            className="group"
          >
            {/* O card inteiro abre o pedido: o `after:` do botão "Ver
                detalhes" se estica sobre o card (padrão "stretched link"),
                então teclado e leitor de tela seguem vendo UM botão só. O
                botão do #id fica acima dele (`relative z-10`) para copiar
                sem abrir. */}
            <div
              data-pedidos-cartao=""
              className={cn(
                "relative flex h-full flex-col overflow-hidden rounded-[18px] border border-border bg-background p-4 transition-colors duration-300 hover:border-foreground/30 active:scale-[0.99]",
                !acoes &&
                  "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-x-8 lg:rounded-3xl lg:p-6",
              )}
            >
              {/* Topo: foto, nome e resumo, e o valor. Uma foto só, com o
                  "+N" no canto: fotos lado a lado espremiam o nome e
                  quebravam o resumo em 3 linhas a 375px. */}
              <div
                data-pedidos-cartao-compra=""
                className={cn(
                  "flex min-w-0 items-start gap-3",
                  acoes && "flex-wrap",
                )}
              >
                <div
                  className={
                    acoes
                      ? "flex min-w-[min(100%,11rem)] flex-1 items-start gap-3"
                      : "contents"
                  }
                >
                  <div
                    className={cn(
                      "relative size-14 shrink-0",
                      !acoes && "lg:size-20",
                    )}
                  >
                    <div className="flex size-full items-center justify-center overflow-hidden rounded-xl bg-muted">
                      <FotoDaListaDePedidos item={order.items[0]} />
                    </div>
                    {order.items.length > 1 && (
                      <span className="absolute -bottom-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-background bg-foreground px-1 text-xs font-bold text-background">
                        +{order.items.length - 1}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <TituloDoPedido className="line-clamp-2 break-words text-base font-semibold leading-5 text-foreground">
                      {order.items[0]?.name || "Pedido"}
                    </TituloDoPedido>
                    <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">
                      {unidades} {unidades === 1 ? "item" : "itens"} ·{" "}
                      {formaDePagamento}
                      {!order.retiradaNaLoja &&
                      !order.enderecoDoCadastroAtual &&
                      order.customer.neighborhood
                        ? ` · ${order.customer.neighborhood}`
                        : ""}
                    </p>
                  </div>
                </div>

                <div
                  className={cn("flex-shrink-0 text-right", acoes && "ml-auto")}
                >
                  <span className="block font-mono text-xs uppercase tracking-[0.12em] text-muted-foreground">
                    Total do pedido
                  </span>
                  <span className="mt-0.5 block text-lg font-bold leading-6 tracking-tight text-foreground">
                    R${" "}
                    {total.toLocaleString("pt-BR", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
              </div>

              {/* Meio: onde o pedido está — no cancelado, UM bloco reúne
                  título, aviso de pagamento e frase; nos demais, a frase, a
                  trilha das etapas e o selo de pagamento. */}
              <div
                data-testid="order-status-panel"
                data-pedidos-situacao=""
                role="group"
                aria-label="Situação do pedido"
                className={cn(
                  "mt-3 border-t border-border py-3",
                  !acoes &&
                    "lg:mt-0 lg:min-h-0 lg:border-l lg:border-t-0 lg:py-0 lg:pl-8",
                  order.status === "delivered"
                    ? "min-h-[74px]"
                    : order.status === "cancelled"
                      ? "min-h-[78px]"
                      : order.paymentStatus
                        ? "min-h-[136px]"
                        : "min-h-[104px]",
                )}
              >
                {order.status === "cancelled" ? (
                  <AvisoDoCancelado
                    order={order}
                    noBalcao={noBalcao}
                    consultaSemFormaCompleta={Boolean(
                      isGuest || consultaPorCodigo,
                    )}
                  />
                ) : (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-2.5 shrink-0 rounded-full",
                          tom.ponto,
                        )}
                      />
                      <span
                        className={cn(
                          "text-base font-semibold leading-6",
                          tom.texto,
                        )}
                      >
                        {desc}
                      </span>
                    </div>
                    <CustomerPaymentBadge
                      paymentStatus={order.paymentStatus}
                      orderStatus={order.status}
                      noBalcao={noBalcao}
                      variant="perfil"
                      className="mt-2"
                    />

                    {!noBalcao && (
                      <OrderStatusTrail
                        status={order.status}
                        retiradaNaLoja={order.retiradaNaLoja}
                      />
                    )}
                  </>
                )}

                {/* Código válido nunca é cortado; substitui a próxima etapa,
                    sem esconder rastreio já existente no histórico. */}
                {codigoDeRastreioTemLetraOuDigito(codigoDeRastreio) ? (
                  <div className="mt-2 flex min-w-0 items-start gap-1 text-xs leading-4 text-muted-foreground">
                    <Truck
                      aria-hidden="true"
                      className="mt-px size-3 shrink-0"
                    />
                    <span className="break-all font-mono font-semibold">
                      Rastreio {codigoDeRastreio}
                    </span>
                  </div>
                ) : order.status !== "cancelled" &&
                  order.status !== "delivered" &&
                  !noBalcao ? (
                  <p
                    aria-hidden="true"
                    className="mt-2 text-xs leading-4 text-muted-foreground"
                  >
                    Próxima etapa:{" "}
                    {
                      (order.retiradaNaLoja ? trailStepsRetirada : trailSteps)[
                        (statusStep.get(order.status) ?? 0) + 1
                      ]
                    }
                  </p>
                ) : null}
              </div>

              {acoes?.retomarPagamento && (
                <div className="pb-3">{acoes.retomarPagamento}</div>
              )}

              {/* Rodapé: número (toque copia), data e ações. */}
              <div
                data-pedidos-cartao-rodape=""
                className={cn(
                  "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-3",
                  !acoes && "lg:col-span-2 lg:mt-5",
                )}
              >
                <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      copyToClipboard(order?.id || "");
                    }}
                    aria-label="Copiar número do pedido"
                    className={cn(
                      "relative z-10 -ml-1 flex min-h-11 items-center gap-1 rounded-lg px-1 transition-colors",
                      copiedId === order.id
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "hover:text-foreground",
                    )}
                  >
                    {copiedId === order.id ? (
                      <>
                        <span className="text-xs font-semibold">Copiado!</span>
                        <Check className="size-3" />
                      </>
                    ) : (
                      <>
                        <span className="uppercase">
                          #{numeroDoPedido(order?.id) || "......."}
                        </span>
                        <Copy className="size-3" />
                      </>
                    )}
                  </button>
                  <span aria-hidden="true">·</span>
                  <span>{dataNoFusoDaLoja(date)}</span>
                </div>

                <div
                  className={
                    acoes
                      ? "ml-auto flex gap-2 max-sm:w-full max-sm:min-w-0"
                      : "contents"
                  }
                >
                  {acoes?.contato}
                  <button
                    onClick={() => onNavigate("order-details", order.id)}
                    data-testid="order-card-open"
                    aria-label={`Ver detalhes do pedido #${numeroDoPedido(order.id)}`}
                    className={cn(
                      "ml-auto flex h-11 flex-shrink-0 items-center justify-center rounded-2xl bg-foreground px-5 text-[15px] font-semibold text-background transition-opacity after:absolute after:inset-0 after:rounded-[18px] after:content-[''] hover:opacity-90",
                      // No Perfil, só o cartão encolhe. Transformar o botão
                      // recolhe seu ::after durante o toque fora do rodapé.
                      acoes
                        ? "max-sm:h-auto max-sm:min-h-11 max-sm:min-w-0 max-sm:flex-1 max-sm:whitespace-normal max-sm:px-3 max-sm:py-2"
                        : "active:scale-[0.97]",
                    )}
                  >
                    Ver detalhes
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        );
      })}
    </div>
  );
});
