import { formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import type { DesistenciaNoPedido } from "@/lib/desistencias-do-painel";
import { classeDoTexto } from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import type { OrderStatus } from "@/types";
import { TriangleAlert } from "lucide-react";

// `relative z-10`: no cartão da lista, o toque em qualquer lugar abre a ficha
// por uma camada por cima; o botão precisa ficar acima dela.
const BOTAO =
  "relative z-10 min-h-11 rounded-xl border border-solid border-admin-border bg-admin-raised px-3 py-2 text-sm font-semibold text-zinc-100 hover:bg-admin-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300";
const CAIXA =
  "flex flex-col items-start gap-2 rounded-2xl border border-solid border-admin-border p-3 text-sm leading-relaxed [overflow-wrap:anywhere]";

/** A cliente desistiu deste pedido: dito antes de a mercadoria sair. */
export function AvisoDeDesistencia({
  desistencia,
  status,
  onAbrir,
  className,
}: {
  desistencia: DesistenciaNoPedido;
  status: OrderStatus;
  onAbrir?: (desistencia: DesistenciaNoPedido) => void;
  className?: string;
}) {
  const conferida = desistencia.status === "conferida";
  const antesDeSair =
    status !== "shipping" && status !== "delivered" && status !== "cancelled";
  return (
    <div data-testid="aviso-de-desistencia" className={cn(CAIXA, className)}>
      <p className={cn("flex items-start gap-1.5", classeDoTexto("atencao"))}>
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        <span className="font-bold">
          A cliente pediu para desistir deste pedido
          {conferida ? " (já conferida)" : ""}
        </span>
      </p>
      <p className="text-xs text-zinc-300">
        {desistencia.protocolo} ·{" "}
        {formatarDataHoraBrasilia(desistencia.recebida_em)}
      </p>
      {antesDeSair && (
        <p className="text-xs text-zinc-200">
          {conferida
            ? "Confira o que ficou combinado antes de enviar ou entregar."
            : "Não envie nem entregue antes de falar com ela."}
        </p>
      )}
      {onAbrir && (
        <button
          type="button"
          className={BOTAO}
          onClick={() => onAbrir(desistencia)}
        >
          Ver em Devoluções
        </button>
      )}
    </div>
  );
}

/** A leitura caiu: a falta do aviso não quer dizer que não houve desistência. */
export function FalhaAoConferirDesistencia({
  onde,
  onTentarDeNovo,
  onAbrir,
  className,
}: {
  onde: "neste pedido" | "nos pedidos desta lista";
  onTentarDeNovo?: () => void;
  onAbrir?: () => void;
  className?: string;
}) {
  return (
    <div
      role="status"
      data-testid="falha-ao-conferir-desistencia"
      className={cn(CAIXA, className)}
    >
      <p className={classeDoTexto("atencao")}>
        Não consegui conferir se há desistência {onde}. Antes de enviar, olhe em
        Devoluções.
      </p>
      <div className="flex flex-wrap gap-2">
        {onTentarDeNovo && (
          <button type="button" className={BOTAO} onClick={onTentarDeNovo}>
            Tentar de novo
          </button>
        )}
        {onAbrir && (
          <button type="button" className={BOTAO} onClick={onAbrir}>
            Ver em Devoluções
          </button>
        )}
      </div>
    </div>
  );
}

/** O lugar da desistência na ficha: o aviso, ou a falha em conferir. */
export function DesistenciaNaFicha({
  desistencia,
  falha,
  status,
  onTentarDeNovo,
  onAbrir,
}: {
  desistencia?: DesistenciaNoPedido;
  falha: boolean;
  status: OrderStatus;
  onTentarDeNovo?: () => void;
  onAbrir?: (desistencia?: DesistenciaNoPedido) => void;
}) {
  if (desistencia) {
    return (
      <AvisoDeDesistencia
        desistencia={desistencia}
        status={status}
        onAbrir={onAbrir}
      />
    );
  }
  if (!falha || status === "cancelled") return null;
  return (
    <FalhaAoConferirDesistencia
      onde="neste pedido"
      onTentarDeNovo={onTentarDeNovo}
      onAbrir={onAbrir ? () => onAbrir() : undefined}
    />
  );
}
