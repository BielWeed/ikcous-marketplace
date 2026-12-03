import { useEffect, useState } from "react";

import { rotuloDaOrigemDoReembolso } from "@/components/admin/devolucoes/FolhaDaOrigemDoReembolso";
import { supabase } from "@/lib/supabase";

export type ReembolsoExibido = {
  id: string;
  rotulo: string;
  valor: number | null;
  data: string | null;
};

/** As colunas novas chegam pelo detalhe; o SELECT direto é por coluna. */
async function completarReembolso(pedidoId: string, manual: ReembolsoExibido) {
  try {
    const { data, error } = await supabase.rpc("devolucao_detalhe", {
      p_id: manual.id,
    });
    if (
      error ||
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      data.id !== manual.id ||
      data.order_id !== pedidoId
    )
      return manual;
    return {
      ...manual,
      rotulo: rotuloDaOrigemDoReembolso(
        typeof data.origem_saida === "string" ? data.origem_saida : null,
      ),
      data:
        typeof data.saida_registrada_em === "string"
          ? data.saida_registrada_em
          : null,
    };
  } catch {
    return manual;
  }
}

/** Lê os reembolsos manuais suspeitos de pagamento em dobro e os estornos do MP no pedido. */
export function useReembolsoEmDobro(pedidoId: string, revisao?: string) {
  const [manuais, setManuais] = useState<ReembolsoExibido[]>([]);
  const [mercadoPago, setMercadoPago] = useState<ReembolsoExibido[] | null>(
    null,
  );

  useEffect(() => {
    let vale = true;
    async function carregar() {
      try {
        const avisadas = await supabase
          .from("devolucoes")
          .select("id, valor_reembolso, devolucao_conferencia_mp!inner(aviso)")
          .eq("order_id", pedidoId)
          .eq("devolucao_conferencia_mp.aviso", "possivel_pagamento_em_dobro");
        if (!vale || avisadas.error || !avisadas.data) return;
        const confirmadas = avisadas.data.map((d) => ({
          id: d.id,
          rotulo: rotuloDaOrigemDoReembolso(null),
          valor: d.valor_reembolso,
          data: null,
        }));
        if (confirmadas.length === 0) {
          setManuais([]);
          setMercadoPago(null);
          return;
        }
        setManuais(confirmadas);
        void Promise.all(
          confirmadas.map((r) => completarReembolso(pedidoId, r)),
        ).then((completas) => {
          if (vale) setManuais(completas);
        });
        const estornos = await supabase
          .from("order_refunds")
          .select(
            "id, amount, status, solicitado_por, mp_refund_id, mp_chargeback_id, motivo, concluido_em",
          )
          .eq("order_id", pedidoId);
        if (!vale || estornos.error || !estornos.data) return;
        setMercadoPago(
          estornos.data
            .filter(
              (r) =>
                r.status === "concluido" &&
                r.solicitado_por === "sistema" &&
                r.mp_refund_id !== null &&
                r.mp_chargeback_id === null &&
                r.motivo === "estorno feito fora do app (Mercado Pago)",
            )
            .map((r) => ({
              id: r.id,
              rotulo: "Mercado Pago",
              valor: r.amount,
              data: r.concluido_em,
            })),
        );
      } catch {
        // Uma falha na consulta ao Mercado Pago não apaga o aviso já lido.
      }
    }
    void carregar();
    return () => {
      vale = false;
    };
  }, [pedidoId, revisao]);

  return { manuais, mercadoPago };
}
