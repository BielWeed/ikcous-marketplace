import { Button } from "@/components/ui/button";
import { formatarInteiro } from "@/lib/crm";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * Paginação única do painel — Missão 06, C2 (aprovada pelo dono): substitui os
 * três desenhos inline (Pedidos "Perfil do Setor", Produtos "Exibindo...",
 * Clientes "Segmento X de Y") por um só, com o retorno honesto de total.
 * A linha "Exibindo X - Y de Z" aparece SEMPRE que houver item (é o contador
 * que faltava); os botões só nascem com mais de uma página.
 * `pagina` é 0-based como o estado das três telas.
 */
export function PaginacaoAdmin({
  pagina,
  totalPaginas,
  totalItens,
  itensPorPagina,
  aoMudar,
  ocupada = false,
  className,
  aparencia,
}: {
  pagina: number;
  totalPaginas: number;
  totalItens: number;
  itensPorPagina: number;
  aoMudar: (novaPagina: number) => void;
  ocupada?: boolean;
  className?: string;
  aparencia?: "clientes" | "produtos";
}) {
  const anteriorRef = useRef<HTMLButtonElement>(null);
  const proximoRef = useRef<HTMLButtonElement>(null);
  // Chegar na borda pelo botão o deixa `disabled` com o foco dentro (o Chrome
  // joga o foco no <body>): depois da troca, o foco vai ao botão do outro lado.
  const focarDepoisRef = useRef<HTMLButtonElement | null>(null);
  // Só a troca pelos botões é anunciada: filtro e busca mudam o contador
  // também, e anunciar cada um encheria o leitor de tela.
  const [aviso, setAviso] = useState("");
  const paginaPedida = Math.min(pagina, Math.max(0, totalPaginas - 1));
  useEffect(() => {
    const alvo = focarDepoisRef.current;
    focarDepoisRef.current = null;
    if (alvo && !alvo.disabled) alvo.focus();
  }, [paginaPedida]);

  if (totalItens <= 0) return null;

  // Defesa de 1 frame (achado 2, revisão 5.3): quando a lista encolhe e a
  // página salva passa do fim, o reset das views roda depois da pintura —
  // sem o clamp, o contador chega a pintar "Exibindo 25 - 12 de 12".
  const paginaEfetiva = Math.min(pagina, Math.max(0, totalPaginas - 1));
  const primeiro = paginaEfetiva * itensPorPagina + 1;
  const ultimo = Math.min((paginaEfetiva + 1) * itensPorPagina, totalItens);

  const irPara = (
    nova: number,
    botao: HTMLButtonElement,
    outroLado: HTMLButtonElement | null,
  ) => {
    if (ocupada || nova === paginaEfetiva) return;
    const naBorda = nova === 0 || nova >= totalPaginas - 1;
    focarDepoisRef.current =
      naBorda && document.activeElement === botao ? outroLado : null;
    const de = nova * itensPorPagina + 1;
    const ate = Math.min((nova + 1) * itensPorPagina, totalItens);
    setAviso(
      `Página ${nova + 1} de ${totalPaginas}. Exibindo ${formatarInteiro(de)} - ${formatarInteiro(ate)} de ${formatarInteiro(totalItens)}`,
    );
    aoMudar(nova);
  };

  return (
    <div
      data-testid="paginacao-admin"
      aria-busy={ocupada || undefined}
      className={cn(
        "mt-6 flex select-none items-center justify-between",
        aparencia === "clientes" &&
          "flex-col gap-2 text-center lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-x-4 lg:text-left",
        className,
      )}
    >
      <p
        className={
          aparencia === "clientes"
            ? "text-xs text-zinc-400"
            : "text-[11px] font-bold uppercase tracking-widest text-zinc-500"
        }
      >
        {ocupada ? (
          "Atualizando a lista…"
        ) : (
          <>
            Exibindo {formatarInteiro(primeiro)} - {formatarInteiro(ultimo)} de{" "}
            {formatarInteiro(totalItens)}
          </>
        )}
      </p>
      {totalPaginas > 1 && (
        <div
          className={cn(
            "flex gap-2",
            aparencia === "clientes" &&
              "w-full items-center justify-between lg:w-auto lg:gap-3",
          )}
        >
          <Button
            variant="outline"
            size="sm"
            ref={anteriorRef}
            onClick={(evento) =>
              irPara(
                Math.max(0, paginaEfetiva - 1),
                evento.currentTarget,
                proximoRef.current,
              )
            }
            aria-disabled={ocupada || undefined}
            disabled={!ocupada && paginaEfetiva === 0}
            className={cn(
              "h-11 rounded-xl border-solid border-admin-border bg-zinc-950/60 px-4 text-zinc-400 transition-all hover:bg-zinc-800 hover:text-white",
              aparencia === "clientes" &&
                "disabled:opacity-100 focus-visible:ring-sky-300",
            )}
          >
            <ChevronLeft className="mr-1.5 size-4" /> Anterior
          </Button>
          {aparencia && (
            <span
              className={cn(
                "text-xs font-semibold text-zinc-100",
                aparencia === "produtos" && "produtos-pagina",
              )}
            >
              {paginaEfetiva + 1} de {totalPaginas}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            ref={proximoRef}
            onClick={(evento) =>
              irPara(
                Math.min(totalPaginas - 1, paginaEfetiva + 1),
                evento.currentTarget,
                anteriorRef.current,
              )
            }
            aria-disabled={ocupada || undefined}
            disabled={!ocupada && paginaEfetiva >= totalPaginas - 1}
            className={cn(
              "h-11 rounded-xl border-solid border-admin-border bg-zinc-950/60 px-4 text-zinc-400 transition-all hover:bg-zinc-800 hover:text-white",
              aparencia === "clientes" &&
                "bg-admin-raised text-zinc-100 disabled:opacity-100 focus-visible:ring-sky-300",
            )}
          >
            Próximo <ChevronRight className="ml-1.5 size-4" />
          </Button>
        </div>
      )}
      {aparencia === "clientes" &&
        totalPaginas > 1 &&
        (paginaEfetiva === 0 || paginaEfetiva >= totalPaginas - 1) && (
          <p className="text-[11px] text-zinc-400 lg:col-start-2 lg:text-right">
            {paginaEfetiva === 0
              ? "Primeira página · Anterior indisponível"
              : "Última página · Próximo indisponível"}
          </p>
        )}
      <p role="status" aria-atomic="true" className="sr-only">
        {aviso}
      </p>
    </div>
  );
}
