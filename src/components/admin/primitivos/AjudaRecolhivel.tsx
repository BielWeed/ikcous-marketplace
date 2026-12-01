import { cn } from "@/lib/utils";
import { AlertTriangle, ChevronDown, Info } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

/**
 * Explicação recolhível do painel (LOTE-783, pedido do dono em 29/11): texto
 * de ajuda que ocupava várias linhas e empurrava os números vira UMA linha
 * discreta — ícone, rótulo curto e seta — e só abre no toque.
 *
 * - Começa SEMPRE recolhida e não lembra o estado (nada de localStorage):
 *   cada visita mostra a tela limpa.
 * - O texto nunca desmonta; fechado leva só `hidden`. Assim o `id` serve de
 *   alvo de `aria-describedby` de um campo mesmo com a ajuda fechada (o leitor
 *   de tela lê a descrição referenciada estando ela visível ou não).
 * - A região não pode levar classe de display (`block`, `flex`…): o utilitário
 *   viria depois do `[hidden]` do preflight e mostraria o texto fechado.
 * - Sem animação de abrir; só a seta gira, e nem isso com
 *   `prefers-reduced-motion`.
 *
 * Erro e validação NÃO usam isto: continuam visíveis. O tom `atencao` é para
 * aviso que não bloqueia nada (ex.: o frete com medidas padrão na barra fixa
 * do produto). A irmã `products/DicaExpansivel` é a nota azul do formulário de
 * produto que mostra um número no rótulo; esta é a explicação neutra do painel.
 */
export function AjudaRecolhivel({
  rotulo,
  children,
  idDoTexto,
  tom = "neutro",
  className,
}: {
  /** Frase curta da linha recolhida (o texto completo vai em `children`). */
  readonly rotulo: string;
  readonly children: ReactNode;
  /** `id` da região com o texto (alvo de `aria-describedby`). */
  readonly idDoTexto?: string;
  readonly tom?: "neutro" | "atencao";
  readonly className?: string;
}) {
  const idAutomatico = useId();
  const idDaRegiao = idDoTexto ?? idAutomatico;
  const [aberta, setAberta] = useState(false);
  const atencao = tom === "atencao";
  const Icone = atencao ? AlertTriangle : Info;
  return (
    <div className={cn("min-w-0", className)}>
      <button
        type="button"
        aria-expanded={aberta}
        aria-controls={idDaRegiao}
        onClick={() => setAberta((v) => !v)}
        className={cn(
          "-mx-1 flex min-h-11 max-w-full items-center gap-1.5 rounded-lg border-0 bg-transparent px-1 text-left text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300",
          atencao
            ? "text-amber-300 hover:text-amber-200"
            : "text-zinc-400 hover:text-zinc-200",
        )}
      >
        <Icone aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0">{rotulo}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
            aberta && "rotate-180",
          )}
        />
      </button>
      <div
        id={idDaRegiao}
        hidden={!aberta}
        className={cn(
          "pb-1 text-xs leading-relaxed",
          atencao ? "text-amber-300" : "text-zinc-400",
        )}
      >
        {children}
      </div>
    </div>
  );
}
