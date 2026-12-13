import { ChevronRight, RotateCcw } from "lucide-react";

import {
  SeloDoStatus,
  SeloDoTipo,
} from "@/components/admin/devolucoes/SelosDaDevolucao";
import type { useDevolucoesDoPedidoAdmin } from "@/hooks/useDevolucoesDoPedidoAdmin";
import {
  ehStatusAberto,
  formatarDia,
  formatarReais,
  rotuloMetodoNaLoja,
  rotuloResolucao,
} from "@/lib/devolucao";
import { cn } from "@/lib/utils";

export function AvisoFalhaNaLeituraDasDevolucoes({
  carregando,
  recarregar,
}: Readonly<{
  carregando: boolean;
  recarregar: () => void;
}>) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-admin-border bg-admin-surface p-4 text-white">
      <p role="status" className="text-xs font-medium text-zinc-400">
        {carregando
          ? "Consultando devoluções…"
          : "Não consegui conferir as devoluções deste pedido."}
      </p>
      <button
        type="button"
        onClick={recarregar}
        disabled={carregando}
        className="min-h-11 shrink-0 rounded-xl border border-solid border-admin-border bg-white/5 px-3 text-xs font-medium text-zinc-200 disabled:opacity-60"
      >
        {carregando ? "Tentando…" : "Tentar de novo"}
      </button>
    </div>
  );
}

/**
 * Devolução de PRODUTO deste pedido, na ficha do lojista (logo antes da
 * devolução de dinheiro — `EstornoCard`). Só resume: quem decide e age é a
 * tela de Devoluções, para onde o botão leva com a devolução já aberta.
 * Sem devolução, o card não existe.
 */
export function DevolucaoDoPedidoAdminCard({
  leituraDeDevolucoes,
  onAbrirDevolucoes,
}: Readonly<{
  leituraDeDevolucoes: ReturnType<typeof useDevolucoesDoPedidoAdmin>;
  /** Navega para `admin-devolucoes` (sem ele, o card só informa). */
  onAbrirDevolucoes?: (id: string) => void;
}>) {
  const { devolucoes, carregando, erro, recarregar } = leituraDeDevolucoes;

  if (erro) {
    return (
      <AvisoFalhaNaLeituraDasDevolucoes
        carregando={carregando}
        recarregar={recarregar}
      />
    );
  }

  if (devolucoes.length === 0) return null;

  function abrir(id: string) {
    if (!onAbrirDevolucoes) return;
    onAbrirDevolucoes(id);
  }

  return (
    <section
      data-testid="devolucao-do-pedido-admin"
      className="space-y-3 rounded-2xl border border-admin-border bg-admin-surface p-4 text-white sm:p-5"
    >
      <h3 className="flex items-center gap-2 text-sm font-medium text-zinc-200">
        <RotateCcw className="size-4" />
        Devolução do produto
      </h3>
      <ul className="space-y-2">
        {devolucoes.map((d) => {
          const aberta = ehStatusAberto(d.status);
          return (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => abrir(d.id)}
                disabled={!onAbrirDevolucoes}
                className={cn(
                  "group flex min-h-11 w-full items-center gap-3 rounded-xl border border-solid p-3 text-left transition-colors disabled:cursor-default",
                  d.status === "solicitada"
                    ? "border-amber-500/30 bg-amber-500/[0.06]"
                    : "border-admin-border bg-zinc-950/40 hover:border-admin-border-strong",
                )}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-black tracking-wide">
                      {d.protocolo}
                    </span>
                    <SeloDoStatus
                      status={d.status}
                      desfeita={d.desfeita_pela_loja}
                    />
                    <SeloDoTipo tipo={d.tipo} />
                  </div>
                  <p className="text-xs text-zinc-400">
                    {rotuloResolucao(d.resolucao_desejada)} ·{" "}
                    {rotuloMetodoNaLoja(d.metodo_retorno)} ·{" "}
                    <span className="tabular-nums">
                      Valor dos itens: {formatarReais(d.valor_itens)}
                    </span>{" "}
                    · {formatarDia(d.created_at)}
                  </p>
                  {d.status === "solicitada" && (
                    <p className="text-xs font-medium text-amber-300">
                      Aguardando a sua resposta
                    </p>
                  )}
                </div>
                {onAbrirDevolucoes && (
                  <ChevronRight
                    className={cn(
                      "size-4 shrink-0 transition-colors group-hover:text-admin-gold",
                      aberta ? "text-admin-gold" : "text-zinc-500",
                    )}
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
