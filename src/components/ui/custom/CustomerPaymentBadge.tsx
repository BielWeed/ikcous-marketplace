import { paymentStatusKey } from "@/components/admin/orders/OrderStatusBadge";
import { cn } from "@/lib/utils";
import type { OrderStatus, PaymentStatus } from "@/types";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MinusCircle,
  XCircle,
} from "lucide-react";
import { memo } from "react";

type Tone =
  | "confirmado"
  | "aguardando"
  | "recusado"
  | "expirado"
  | "atencao"
  | "neutro";

interface CustomerPaymentEntry {
  label: string;
  tone: Tone;
}

/**
 * Vocabulário do COMPRADOR — distinto do `paymentStatusConfig` de
 * `OrderStatusBadge.tsx`, que fala a língua do lojista ("fluxo",
 * "reconciliação", "precisa de atenção"). Quem lê esta tela é quem comprou,
 * sem contexto nenhum de reconciliação.
 *
 * `sem_cobranca` (pedido em dinheiro ou PIX combinado à mão, nunca passou
 * por gateway) fica de fora do Record de propósito: não tem entrada aqui, e
 * `customerPaymentStatusEntry` devolve `null` para ele. Afirmar qualquer
 * coisa sobre o pagamento de um pedido que nunca teve cobrança online é o
 * defeito original ("Confirmado via Gateway" fixo) com outra roupa.
 */
const customerPaymentConfig: Record<
  Exclude<ReturnType<typeof paymentStatusKey>, "sem_cobranca">,
  CustomerPaymentEntry
> = {
  pago: { label: "Pagamento confirmado", tone: "confirmado" },
  // Diferente de `pago`: o dinheiro entrou após a reserva vencer OU após
  // o cancelamento pelo app, mesmo com o PIX ainda válido. O estoque voltou para a
  // prateleira e o pedido está morto — mas o valor está com a loja. Rastreado
  // no SQL (20260810000000_confirmar_pagamento_guarda_status.sql, ~118-120 e
  // ~173-176): `pago_apos_expirar` SEMPRE vem junto de `status='cancelled'`.
  // Continuar verde e igual a `pago` escondia isso do comprador.
  pago_apos_expirar: {
    label: "Pagamento recebido — pedido já encerrado",
    tone: "atencao",
  },
  aguardando: { label: "Aguardando pagamento", tone: "aguardando" },
  recusado: { label: "Pagamento recusado", tone: "recusado" },
  expirado: { label: "Pagamento expirado", tone: "expirado" },
  estornado: { label: "Pagamento estornado", tone: "recusado" },
  // A loja confirmou que recebeu o pagamento na entrega (dinheiro, PIX ou
  // cartão combinados na hora da entrega) — do ponto de vista do comprador
  // é o mesmo "confirmado" de `pago`, só que fora do gateway.
  recebido_na_entrega: { label: "Pagamento confirmado", tone: "confirmado" },
};

/**
 * O texto do selo era 9px (a versão sem `variant` subiu para 11px no lote 208) — bem abaixo do limiar de "texto grande" do WCAG —
 * então o mínimo AA é 4,5:1. Medido (Tailwind v3) contra o `bgColor` de cada
 * tom: só o texto mudou de tom aqui (um degrau mais escuro na mesma escala);
 * `bgColor`, `borderColor` e `dot` continuam os mesmos, porque o fundo claro
 * é o que faz a conta fechar.
 *   confirmado (emerald-600/emerald-50): 3,58 → emerald-700: 5,21
 *   aguardando (amber-600/amber-50):     3,07 → yellow-700:  4,75
 *   recusado   (rose-600/rose-50):       4,28 → rose-700:    5,72
 *   expirado   (zinc-500/zinc-100):      4,40 → zinc-600:    7,03
 *   atencao (orange-700/orange-50) já passava (4,88) e não muda.
 *
 * `aguardando` foi para `yellow-700`, não `amber-700`: o primeiro ajuste
 * (achado de revisão) tinha posto os dois tons — `aguardando` e `atencao` —
 * na MESMA família de laranja (amber-700 × orange-700), e a distância de cor
 * (ΔE00) entre eles caiu de 18,4 para 6,9. São justamente os dois estados que
 * este componente existe para separar, e podem aparecer lado a lado em dois
 * cards da mesma lista. `yellow-700` mantém o AA (4,75 sobre `amber-50`, que
 * não muda) e devolve a distância para ΔE00 16,3 — quase o original.
 */
const toneStyles: Record<
  Tone,
  { color: string; bgColor: string; borderColor: string; dot: string }
> = {
  confirmado: {
    color: "text-emerald-700",
    bgColor: "bg-emerald-50",
    borderColor: "border-emerald-100",
    dot: "bg-emerald-500",
  },
  aguardando: {
    color: "text-yellow-700",
    bgColor: "bg-amber-50",
    borderColor: "border-amber-100",
    dot: "bg-amber-500",
  },
  recusado: {
    color: "text-rose-700",
    bgColor: "bg-rose-50",
    borderColor: "border-rose-100",
    dot: "bg-rose-500",
  },
  expirado: {
    color: "text-zinc-600",
    bgColor: "bg-zinc-100",
    borderColor: "border-zinc-200",
    dot: "bg-zinc-400",
  },
  // Tom próprio, distinto de `confirmado` (verde) e de `recusado` (rosa): o
  // dinheiro entrou, mas fora do fluxo — precisa da atenção do comprador, não
  // é uma boa notícia disfarçada de selo verde.
  atencao: {
    color: "text-orange-700",
    bgColor: "bg-orange-50",
    borderColor: "border-orange-200",
    dot: "bg-orange-600",
  },
  // Rodada 3 (laudo Opus PR#457, BLOQUEIA A/B): tom para o selo que não
  // afirma nada sobre o desfecho do dinheiro (ver `PAGO_CANCELADO_NEUTRO`) —
  // mesma paleta cinza de `expirado` (zinc-600/zinc-100, contraste 7,03,
  // já medido acima), de propósito: cinza é neutro, não "boa notícia" nem
  // "aja agora".
  neutro: {
    color: "text-zinc-600",
    bgColor: "bg-zinc-100",
    borderColor: "border-zinc-200",
    dot: "bg-zinc-400",
  },
};

/**
 * Mesmo conteúdo de `customerPaymentConfig`, como `Map` — a chave vem de uma
 * união fechada de literais e o Record acima já é exaustivo por construção,
 * mas o eslint-plugin-security não distingue isso de um dicionário arbitrário
 * e acusa `detect-object-injection` em toda indexação dinâmica. Mesmo padrão
 * de `OrderStatusBadge.tsx` (`paymentStatusConfigByKey`): gerado a partir do
 * Record em vez de duplicar os rótulos numa segunda fonte.
 */
const customerPaymentConfigByKey = new Map(
  Object.entries(customerPaymentConfig) as [
    Exclude<ReturnType<typeof paymentStatusKey>, "sem_cobranca">,
    CustomerPaymentEntry,
  ][],
);

// Rótulo que sobrepõe `customerPaymentConfig.pago` quando o pedido morreu
// (`status='cancelled'`) com o dinheiro já dentro da loja. Não existe caminho
// de estorno automático neste app — o cliente cancelou um PIX que já pagou,
// o estoque voltou, e o selo verde "confirmado" escondia isso dele.
//
// NÃO se aplica a `pago_apos_expirar`, e a razão mudou depois que este
// rótulo passou a orientar. Uma revisão apontou, com bom argumento, que os
// dois são operacionalmente idênticos (dinheiro na loja, estoque devolvido,
// sem estorno) e que a ficha os trata como UM caso em
// `cancelledDescription` — logo o selo deveria unificar também.
//
// Tentei unificar e MEDI que é pior: a descrição da ficha é genérica
// ("...mas o seu pagamento foi recebido"), então "após o vencimento" não é
// dito em NENHUM outro lugar do app. Unificar o rótulo apagaria a causa das
// duas telas para ganhar uma orientação que o comprador já alcança — na
// ficha pela própria descrição, na lista pelo botão "Ver Detalhes".
//
// E não são a mesma decisão duplicada: a DESCRIÇÃO unifica porque a frase
// serve aos dois; o RÓTULO separa porque ele é o único portador da causa.
//
// Rótulo original era "Pago — pedido cancelado" (185,2px): quebra em duas
// linhas a 375px de viewport (180,6px disponíveis no card — faltam 4,6px, e
// o em-dash sozinho custa exatamente isso). "Pago — fale com a loja"
// (171,2px, 9,4px de folga) também ORIENTA — o rótulo antigo só informava —
// e repete o vocabulário que `cancelledDescription` já usa mais abaixo
// ("Fale com a loja para resolver."), então as duas telas dizem a mesma
// coisa.
//
// SE APLICA a `recebido_na_entrega` (Task 3b de
// docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md), diferente
// de `pago_apos_expirar` acima: não existe rótulo próprio para "recebido na
// entrega, cancelado depois" em lugar nenhum do app — sem essa entrada aqui,
// o selo mostraria "Pagamento confirmado" verde para um pedido morto.
// `recebido_na_entrega` fica FORA do Mercado Pago (brief T7): a devolução
// sempre depende da loja, enviado ou não — por isso este rótulo continua
// valendo pra ele em qualquer estado de envio (ver `customerPaymentStatusEntry`).
const PAGO_MAS_CANCELADO: CustomerPaymentEntry = {
  label: "Pago — fale com a loja",
  tone: "atencao",
};

// Rodada 3 (laudo Opus PR#457, BLOQUEIA A/B): o selo NÃO tem a linha de
// devolução (`linhasDevolucao`, só o card e a linha abaixo dele lêem o
// hook) — logo não pode prometer nada sobre o desfecho do dinheiro. O rótulo
// anterior ("Pago — devolução automática", tom `confirmado`) foi a rodada 2
// inferindo a mesma condição da RPC a partir de `payment_status` +
// `cancelledAfterShipping`, e essa inferência mentia em dois estados
// alcançáveis (`pago_apos_expirar` e convidado por rastreio — ver o
// comentário de `cancelledDescription` em OrderDetailsView.tsx). Este rótulo
// é NEUTRO — não afirma "fale com a loja" nem "volta sozinho" — e vale para
// `pago`+cancelado em QUALQUER estado de envio; quem decide qual das duas
// frases é verdade é o card e `textoDevolucao`, que leem a linha de verdade.
// Também corrige o estouro de largura: "Pago — devolução automática" (27
// caracteres) passava do limite documentado acima (~180,6px disponíveis a
// 375px) — medido em 217,3px (185,3px de texto + 32px de moldura da pill:
// dot + gap + padding + borda). Este rótulo (16 caracteres) mede 143,0px,
// 37,6px de folga.
const PAGO_CANCELADO_NEUTRO: CustomerPaymentEntry = {
  label: "Pago — cancelado",
  tone: "neutro",
};

// Caso oposto de `PAGO_MAS_CANCELADO`: o cliente cancelou um PIX que ainda
// NÃO pagou (`payment_status` continua 'aguardando'). `update_order_status_atomic`
// grava `status='cancelled'` e devolve o estoque, mas não toca em
// `payment_status` — rastreado em
// `20260812000000_reconciliar_pedido_cancelado.sql` (linhas 6-17), que
// descreve exatamente esse estado: "o pedido fica 'aguardando' +
// 'cancelled' … Dinheiro parado no MP, app mostrando 'Aguardando
// pagamento'". Sem esta entrada, o selo dinâmico ficava preso ao verbete
// `aguardando` do Record acima e CONVIDAVA o cliente a pagar um pedido morto
// — o QR do PIX continua válido no app do banco dele, e este app não tem
// estorno automático. Tom `atencao` (laranja), não o `aguardando` (âmbar):
// aqui a mensagem é o oposto de "aguarde", é "não pague".
const AGUARDANDO_MAS_CANCELADO: CustomerPaymentEntry = {
  label: "Cancelado — não pague",
  tone: "atencao",
};

// Pedido cancelado OU entregue cujo dinheiro já foi devolvido (reembolso
// concluído, chargeback ou "Já estornei" da loja): é o desfecho que a cliente
// espera, não um erro. No entregue, é a devolução por inteiro que ela pediu e
// a loja concluiu. Mesmo rótulo de `estornado`, em tom neutro em vez do
// vermelho de "recusado".
const ESTORNADO_RESOLVIDO: CustomerPaymentEntry = {
  label: "Pagamento estornado",
  tone: "neutro",
};

// A anulação no balcão não devolve dinheiro pelo app.
const VENDA_ANULADA_BALCAO: CustomerPaymentEntry = {
  ...ESTORNADO_RESOLVIDO,
  label: "Venda anulada",
};

/**
 * Traduz `payment_status` (e, quando o pedido morreu com o dinheiro dentro,
 * também `status`) para o texto que o comprador vê. `null` para
 * `sem_cobranca` — quem renderiza não desenha nada nesse caso.
 *
 * Rodada 3 (laudo Opus PR#457, BLOQUEIA A/B): `pago` + cancelado sempre
 * devolve `PAGO_CANCELADO_NEUTRO`, em QUALQUER estado de envio — este selo
 * não lê `linhasDevolucao` (só o card e a linha de devolução em
 * `OrderDetailsView` fazem isso), então não tem como saber se a devolução é
 * automática ou depende da loja. Antes desta rodada a função recebia um
 * terceiro parâmetro (`cancelledAfterShipping`) para tentar adivinhar —
 * removido junto com a promessa.
 */
export function customerPaymentStatusEntry(
  paymentStatus: PaymentStatus | null | undefined,
  orderStatus?: OrderStatus | null,
  noBalcao = false,
): CustomerPaymentEntry | null {
  const key = paymentStatusKey(paymentStatus);
  if (key === "sem_cobranca") return null;
  if (key === "recebido_na_entrega" && orderStatus === "cancelled")
    return PAGO_MAS_CANCELADO;
  if (key === "pago" && orderStatus === "cancelled")
    return PAGO_CANCELADO_NEUTRO;
  if (
    key === "estornado" &&
    (orderStatus === "cancelled" || orderStatus === "delivered")
  ) {
    return noBalcao && orderStatus === "cancelled"
      ? VENDA_ANULADA_BALCAO
      : ESTORNADO_RESOLVIDO;
  }
  if (key === "aguardando" && orderStatus === "cancelled")
    return AGUARDANDO_MAS_CANCELADO;
  // `Map.get` não é indexação dinâmica para o eslint, e o Record acima é
  // exaustivo para toda chave que não seja `sem_cobranca` — o `?? null` só
  // existe para o tipo, nunca deveria disparar em runtime.
  return customerPaymentConfigByKey.get(key) ?? null;
}

interface CustomerPaymentBadgeProps {
  paymentStatus: PaymentStatus | null | undefined;
  // Opcional para não quebrar chamador nenhum: sem ela, o comportamento é
  // idêntico ao de antes desta correção.
  orderStatus?: OrderStatus | null;
  noBalcao?: boolean;
  className?: string;
  /** `perfil`: mesmo selo da lista, com texto de 12 px (cartão do Perfil). */
  variant?: "lista" | "perfil";
}

/**
 * Selo de pagamento para as telas do CLIENTE (`OrderDetailsView`,
 * `OrderList`). Segue a mesma convenção visual dos selos vizinhos nos dois
 * arquivos: pill arredondada com bolinha + texto minúsculo em maiúsculas.
 */
export const CustomerPaymentBadge = memo(function CustomerPaymentBadge({
  paymentStatus,
  orderStatus,
  noBalcao = false,
  className,
  variant,
}: Readonly<CustomerPaymentBadgeProps>) {
  const entry = customerPaymentStatusEntry(
    paymentStatus,
    orderStatus,
    noBalcao,
  );
  if (!entry) return null;
  const styles = toneStyles[entry.tone];
  const Icon =
    entry.tone === "confirmado"
      ? CheckCircle2
      : entry.tone === "atencao"
        ? AlertTriangle
        : entry.tone === "recusado"
          ? XCircle
          : entry.tone === "neutro"
            ? MinusCircle
            : Clock;

  return (
    <div
      data-testid="customer-payment-badge"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5",
        variant === "lista" ? "h-6" : variant === "perfil" ? "h-7" : "py-1",
        styles.bgColor,
        styles.borderColor,
        className,
      )}
    >
      {variant ? (
        <Icon
          aria-hidden="true"
          className={cn("size-3 shrink-0", styles.color)}
        />
      ) : (
        <div className={cn("size-1 rounded-full", styles.dot)} />
      )}
      <span
        className={cn(
          variant === "lista"
            ? "text-[11px] font-semibold"
            : variant === "perfil"
              ? "text-xs font-semibold"
              : "text-[11px] font-black uppercase tracking-wider",
          styles.color,
        )}
      >
        {entry.label}
      </span>
    </div>
  );
});
