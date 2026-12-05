import { useEffect, useState } from "react";

import { supabase } from "@/lib/supabase";
import type { Order } from "@/types";

/** A nota que `expirar_pedidos_vencidos` grava (migration 20261681000000). */
const NOTA_DO_VISITANTE_SEM_ACEITE = "visitante_sem_confirmacao_72h";

interface Prova {
  orderId: string;
  sozinho: boolean;
}

/**
 * Na ficha do pedido da lojista (lote-792): este pedido CANCELADO foi
 * cancelado sozinho pelo banco porque ninguém o aceitou a tempo (72 h se é de
 * visitante, 7 dias se é de conta; a nota é a mesma, e o prazo da frase sai do
 * `userId` do pedido, na ficha)? A regra é a mesma da tela da cliente
 * (`get_orders_by_otp_v2`): vale a ÚLTIMA linha 'cancelled' do histórico, sem
 * autor e com a nota do sistema — reativado e cancelado de novo pela loja é
 * cancelamento da loja.
 *
 * Lê só o histórico DESTE pedido, uma vez, e só se ele está cancelado. Na
 * dúvida (lendo, erro, outro pedido) devolve `false`: a ficha mantém o aviso
 * genérico em vez de inventar um motivo. A ficha não desmonta ao trocar de
 * pedido, então a prova guarda de QUEM é.
 */
export function useCanceladoSozinhoDoPedido(
  order: Pick<Order, "id" | "status">,
): boolean {
  const { id, status } = order;
  const habilitado = status === "cancelled";
  const [prova, setProva] = useState<Prova | null>(null);

  useEffect(() => {
    if (!habilitado) return;
    let vivo = true;
    (async () => {
      let sozinho = false;
      try {
        const { data, error } = await supabase
          .from("marketplace_order_history")
          .select("created_by, notes")
          .eq("order_id", id)
          .eq("new_status", "cancelled")
          // A mesma ordem da RPC: DESC NULLS LAST, desempate pelo id.
          .order("created_at", { ascending: false, nullsFirst: false })
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle();
        sozinho =
          !error &&
          !!data &&
          data.created_by === null &&
          data.notes === NOTA_DO_VISITANTE_SEM_ACEITE;
      } catch {
        sozinho = false;
      }
      if (vivo) setProva({ orderId: id, sozinho });
    })();
    return () => {
      vivo = false;
    };
  }, [habilitado, id]);

  return habilitado && prova !== null && prova.orderId === id && prova.sozinho;
}
