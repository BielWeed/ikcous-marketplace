import { supabase } from "@/lib/supabase";
import type { PagoDepoisDoCancelamento } from "@/utils/avisos-do-lojista";

/**
 * "Pago depois do cancelamento" — pedido CANCELADO cujo pagamento chegou
 * depois (`payment_status = 'pago_apos_expirar'`, gravado por
 * `confirmar_pagamento`). Caso típico: o PIX vence, a varredura cancela o
 * pedido e a cliente paga depois. A varredura não grava histórico com autor,
 * então a fonte de cancelamentos do sino (`marketplace_order_history`) nunca
 * via este pedido, e o dinheiro ficava parado sem nenhum aviso.
 *
 * Nada é devolvido sozinho aqui: a lojista devolve pelo "Devolver R$ …" da
 * ficha (`GuiaDoPagamentoQueNaoFechou`). Quando a devolução sai, o pagamento
 * vira `estornado` e o pedido deixa de entrar nesta leitura.
 *
 * UMA regra só, lida pela lista de Notificações (`useAvisosDoLojista`) e pela
 * bolinha do sino (`AdminLayout`): duas contagens diferentes para a mesma
 * pergunta seria pior que nenhuma.
 */

/** Teto da leitura: a tela é "o que falta fazer", não um relatório. */
export const TETO_DE_PAGOS_DEPOIS = 100;

export async function buscarPagosDepoisDoCancelamento(): Promise<{
  pedidos: PagoDepoisDoCancelamento[];
  truncou: boolean;
}> {
  // Os mais antigos primeiro: é o dinheiro que espera há mais tempo.
  const { data, error, count } = await supabase
    .from("marketplace_orders")
    .select(
      "id, customer_name, total, paid_at, updated_at, status, payment_status",
      { count: "exact" },
    )
    .eq("status", "cancelled")
    .eq("payment_status", "pago_apos_expirar")
    .order("paid_at", { ascending: true, nullsFirst: false })
    .limit(TETO_DE_PAGOS_DEPOIS);
  if (error) throw error;

  const linhas = (data ?? []) as Array<
    PagoDepoisDoCancelamento & {
      status: string | null;
      payment_status: string | null;
    }
  >;
  // A tela confere a mesma regra do filtro: linha fora dela não vira aviso.
  const pedidos = linhas
    .filter(
      (linha) =>
        linha.status === "cancelled" &&
        linha.payment_status === "pago_apos_expirar",
    )
    .map(({ id, customer_name, total, paid_at, updated_at }) => ({
      id,
      customer_name,
      total,
      paid_at,
      updated_at,
    }));
  return {
    pedidos,
    // Só lista cheia pode estar cortada. Sem número na resposta, lista cheia
    // conta como cortada: é dinheiro a devolver, e omissão custa mais que uma
    // linha a mais.
    truncou:
      linhas.length >= TETO_DE_PAGOS_DEPOIS &&
      (typeof count !== "number" || count > linhas.length),
  };
}

/**
 * Quantos pedidos estão nesta situação, para a bolinha do sino. A mesma regra
 * da lista, só a contagem (`head`, sem trazer linha). Resposta sem número é
 * FALHA, nunca "zero": há dinheiro a devolver.
 */
export async function contarPagosDepoisDoCancelamento(): Promise<number> {
  const { count, error } = await supabase
    .from("marketplace_orders")
    .select("id", { count: "exact", head: true })
    .eq("status", "cancelled")
    .eq("payment_status", "pago_apos_expirar");
  if (error) throw error;
  if (typeof count !== "number") {
    throw new Error(
      "Contagem de pagamentos depois do cancelamento indisponível",
    );
  }
  return count;
}
