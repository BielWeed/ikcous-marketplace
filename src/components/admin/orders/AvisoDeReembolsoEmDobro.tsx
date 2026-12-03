import { TriangleAlert } from "lucide-react";

import { useReembolsoEmDobro } from "@/hooks/useReembolsoEmDobro";
import { formatarDiaCurto, formatarReais } from "@/lib/devolucao";

/** A suspeita vem do aviso persistido pelo banco, nunca da igualdade de valores. */
export function AvisoDeReembolsoEmDobro({
  pedidoId,
  revisao,
}: Readonly<{ pedidoId: string; revisao?: string }>) {
  const { manuais, mercadoPago } = useReembolsoEmDobro(pedidoId, revisao);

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
