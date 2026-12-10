// A regra de "esta cliente ainda pode voltar a pagar este pedido?", num lugar
// só. Antes ela morava embutida no detalhe do pedido (OrderDetailsView) e o
// cartão "Pedidos em Andamento" do Perfil não a conhecia: o PIX ainda não
// pago aparecia como pedido "Recebido" qualquer, sem o botão de voltar a
// pagar. Detalhe, Perfil, aviso de pedido aguardando e retomada do checkout
// leem esta função, então não podem divergir.
//
// Espelha o que `criar-pagamento` (`podeCobrar`) aceita cobrar:
// - cliente logada — convidado não paga online (P6);
// - status diferente de `cancelled` (`pending`, `processing`, `shipping`,
//   `delivered` — a lojista pode adiantar o pedido antes da confirmação do
//   Pix, inclusive na retirada marcada como `delivered`, ver 20261349000000);
// - em `pending`, quem expira o pedido é o `pg_cron` (`expirar_pedidos_vencidos`,
//   que filtra `status = 'pending'`), então o relógio do aparelho não esconde
//   o atalho (L6-19) e `aguardando` ou `recusado` seguem elegíveis;
// - em status adiantado (`processing`, `shipping`, `delivered`), o `pg_cron`
//   não expira o pedido sozinho e `payment_status` fica `aguardando` mesmo
//   depois do vencimento, mas `podeCobrar` recusa quando `expires_at` é nulo
//   ou já venceu (e só aceita `payment_status = 'aguardando'`). Por isso,
//   fora de `pending` só oferece retomar com `aguardando` e `expiraEm` válido
//   e ainda no futuro.
//
// Pago, expirado, estornado, cancelado e adiantado com prazo vencido não têm
// o que retomar. O servidor é quem decide o que é seguro: devolve o mesmo QR
// se a cobrança vive, cria outra se morreu e recusa se não é mais cobrável.
import { paymentStatusKey } from "@/components/admin/orders/OrderStatusBadge";
import { lerPrazoDoPixEmMs, prazoDoPixPassou } from "@/lib/prazo-do-pix";
import type { OrderStatus, PaymentStatus } from "@/types";

export const STATUS_QUE_PODEM_RETOMAR_PAGAMENTO = [
  "pending",
  "processing",
  "shipping",
  "delivered",
] as const satisfies readonly OrderStatus[];

export function statusPodeRetomarPagamento(status: string): boolean {
  return (STATUS_QUE_PODEM_RETOMAR_PAGAMENTO as readonly string[]).includes(
    status,
  );
}

export function podeRetomarPagamento(pedido: {
  readonly status: string;
  readonly paymentStatus?: PaymentStatus | null;
  readonly logado: boolean;
  readonly expiraEm?: string | null;
  readonly agora?: number;
}): boolean {
  if (!pedido.logado || !statusPodeRetomarPagamento(pedido.status)) {
    return false;
  }
  const chave = paymentStatusKey(pedido.paymentStatus);
  if (pedido.status === "pending") {
    return chave === "aguardando" || chave === "recusado";
  }
  if (chave !== "aguardando") return false;
  const vencimento = lerPrazoDoPixEmMs(pedido.expiraEm);
  return (
    Number.isFinite(vencimento) &&
    !prazoDoPixPassou(vencimento, pedido.agora ?? Date.now())
  );
}
