import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { rotuloDaOrigemDoReembolso } from "@/components/admin/devolucoes/FolhaDaOrigemDoReembolso";
import { formatarDiaCurto, formatarReais } from "@/lib/devolucao";
import { supabase } from "@/lib/supabase";

type ReembolsoExibido = {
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

/** A suspeita vem do aviso persistido pelo banco, nunca da igualdade de valores. */
export function AvisoDeReembolsoEmDobro({
  pedidoId,
  revisao,
}: Readonly<{ pedidoId: string; revisao?: string }>) {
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

  if (manuais.length === 0) return null;

  return (
    <section
      role="alert"
      className="space-y-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4 text-amber-200"
    >
      <h3 className="flex items-center gap-2 text-sm font-bold">
        <TriangleAlert
          aria-hidden="true"
          className="size-5 shrink-0 text-amber-300"
        />
        A cliente pode ter recebido duas vezes
      </h3>
      <ul
        aria-label="Reembolsos registrados no pedido"
        className="space-y-1.5 text-sm"
      >
        {[...(mercadoPago ?? []), ...manuais].map((r) => {
          const dia = formatarDiaCurto(r.data);
          return (
            <li key={r.id} className="flex justify-between gap-2">
              <span>
                {r.rotulo}
                {dia ? ` · ${dia}` : ""}
              </span>
              {r.valor != null && (
                <strong className="shrink-0">{formatarReais(r.valor)}</strong>
              )}
            </li>
          );
        })}
      </ul>
      {mercadoPago?.length === 0 && (
        <p className="text-sm">Confira os valores no painel do Mercado Pago.</p>
      )}
    </section>
  );
}
